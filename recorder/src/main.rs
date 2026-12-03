mod bilibili;
mod capture;
mod store;

use anyhow::{bail, ensure, Context, Result};
use capture::{Capture, Phase};
use clap::{Args, Parser, Subcommand};
use reqwest::{Client, Url};
use std::{
    fs::{self, File},
    path::{Path, PathBuf},
    time::Duration,
};
use store::Store;

fn reconnect_delay(consecutive_failures: u32) -> Duration {
    let delay_seconds = 5 * 2_u64.pow(consecutive_failures.min(4));
    Duration::from_secs(delay_seconds.min(60))
}

#[derive(Parser)]
#[command(about = "LiveLoom headless Bilibili text recorder")]
struct Cli {
    /// Directory for the local text archive, unresolved records and durable upload queue.
    #[arg(long, default_value = "recorder-data", global = true)]
    state: PathBuf,
    #[command(subcommand)]
    action: Action,
}

#[derive(Subcommand)]
enum Action {
    /// Record public text anonymously until Ctrl+C.
    Capture {
        #[arg(long, env = "LIVELOOM_RECORDER_ROOM", value_parser = clap::value_parser!(u64).range(1..))]
        room: u64,
        #[command(flatten)]
        upload: UploadTarget,
    },
    /// Replay raw Bilibili commands and connection evidence from a JSONL file.
    Replay {
        #[arg(long)]
        input: PathBuf,
    },
    /// Upload queued data with LIVELOOM_NODE_TOKEN. Successful batches stay in the local archive.
    Flush {
        #[command(flatten)]
        upload: UploadTarget,
    },
    /// Print capture and upload status as JSON.
    Status,
}

#[derive(Args)]
struct UploadTarget {
    /// HTTPS server or loopback HTTP server.
    #[arg(long, conflicts_with = "socket")]
    server: Option<String>,
    /// Unix socket exposed by the LiveLoom API in a shared Docker volume.
    #[arg(long)]
    socket: Option<PathBuf>,
}

fn lock_file(state: &Path) -> Result<File> {
    Ok(File::options()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(state.join("capture.lock"))?)
}

fn writer_lock(state: &Path) -> Result<File> {
    fs::create_dir_all(state)?;
    let lock = lock_file(state)?;
    lock.try_lock()
        .context("another capture/replay process is using this state directory")?;
    Ok(lock)
}

fn client_builder() -> reqwest::ClientBuilder {
    Client::builder()
        .timeout(Duration::from_secs(20))
        .redirect(reqwest::redirect::Policy::none())
        .user_agent("Mozilla/5.0 LiveLoom-Recorder/0.1")
}

fn read_status(store: &Store, state: &Path) -> Result<serde_json::Value> {
    let lock = lock_file(state)?;
    let inactive = match lock.try_lock() {
        Ok(()) => true,
        Err(fs::TryLockError::WouldBlock) => false,
        Err(fs::TryLockError::Error(error)) => return Err(error.into()),
    };
    let mut status = store.status()?;
    if inactive && status["capture"].is_object() {
        status["capture"]["phase"] = "stopped".into();
        status["capture"]["next_retry_at_ms"] = serde_json::Value::Null;
    }
    Ok(status)
}

struct Uploader {
    client: Client,
    url: Url,
    token: String,
}

impl Uploader {
    fn new(target: UploadTarget) -> Result<Option<Self>> {
        let (client, url) = if let Some(server) = target.server {
            (client_builder().build()?, Self::server_url(&server)?)
        } else if let Some(socket) = target.socket {
            Self::socket_client(socket)?
        } else {
            return Ok(None);
        };
        let token = std::env::var("LIVELOOM_NODE_TOKEN")
            .context("set LIVELOOM_NODE_TOKEN to the credential issued for this node")?;
        ensure!(
            !token.trim().is_empty(),
            "set LIVELOOM_NODE_TOKEN to the credential issued for this node"
        );
        Ok(Some(Self { client, url, token }))
    }

    #[cfg(unix)]
    fn socket_client(path: PathBuf) -> Result<(Client, Url)> {
        Ok((
            client_builder().unix_socket(path).no_proxy().build()?,
            Url::parse("http://localhost/api/v1/batches")?,
        ))
    }

    #[cfg(not(unix))]
    fn socket_client(_path: PathBuf) -> Result<(Client, Url)> {
        bail!("--socket requires a Unix runtime")
    }

    fn server_url(server: &str) -> Result<Url> {
        let mut url = Url::parse(server)?;
        ensure!(
            url.username().is_empty()
                && url.password().is_none()
                && url.query().is_none()
                && url.fragment().is_none(),
            "expected a server base URL"
        );
        ensure!(
            url.scheme() == "https"
                || (url.scheme() == "http"
                    && matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"))),
            "use HTTPS or a loopback HTTP endpoint for node authentication"
        );
        url.set_path(&format!(
            "{}/api/v1/batches",
            url.path().trim_end_matches('/')
        ));
        Ok(url)
    }

    async fn flush(&self, store: &mut Store) -> Result<usize> {
        let result = self.send_batches(store).await;
        if let Err(error) = &result {
            store.upload_failed(&format!("{error:#}"))?;
        }
        result
    }

    async fn send_batches(&self, store: &mut Store) -> Result<usize> {
        let mut sent = 0;
        let mut rejected = 0;
        while let Some((id, body)) = store.next_batch()? {
            let status = self
                .client
                .post(self.url.clone())
                .bearer_auth(&self.token)
                .header("Content-Type", "application/json")
                .body(body)
                .send()
                .await
                .map_err(reqwest::Error::without_url)?
                .status();
            if status.is_success() {
                store.acknowledged(&id)?;
                sent += 1;
            } else if status == reqwest::StatusCode::UNAUTHORIZED {
                bail!("Node credential rejected (401). Batch {id} retained for retry");
            } else if matches!(status.as_u16(), 400 | 409 | 410 | 413 | 422) {
                store.rejected(&id, status.as_u16())?;
                eprintln!("batch {id} rejected ({status}); retained in local archive");
                rejected += 1;
            } else {
                bail!("batch {id} upload returned {status}; retained for retry");
            }
        }
        ensure!(
            rejected == 0,
            "{rejected} rejected batches retained locally"
        );
        Ok(sent)
    }
}

#[tokio::main]
async fn main() -> Result<()> {
    let cli = Cli::parse();
    let store = Store::open(&cli.state)?;
    match cli.action {
        Action::Status => println!("{}", read_status(&store, &cli.state)?),
        Action::Replay { input } => {
            let _lock = writer_lock(&cli.state)?;
            let mut capture = Capture::new(store);
            capture::replay(&mut capture, &input)?;
            println!("{}", capture.store.status()?);
        }
        Action::Flush { upload } => {
            let mut store = store;
            println!(
                "uploaded {} batches",
                Uploader::new(upload)?
                    .context("flush requires --server or --socket")?
                    .flush(&mut store)
                    .await?
            );
        }
        Action::Capture { room, upload } => {
            let _lock = writer_lock(&cli.state)?;
            let uploader = Uploader::new(upload)?;
            let client = client_builder().build()?;
            let mut capture = Capture::new(store);
            capture.monitor(room)?;
            if let Some(uploader) = uploader {
                let mut upload_store = Store::open(&cli.state)?;
                tokio::spawn(async move {
                    loop {
                        if let Err(e) = uploader.flush(&mut upload_store).await {
                            eprintln!("upload: {e}");
                        }
                        tokio::time::sleep(Duration::from_secs(15)).await;
                    }
                });
            }
            let running = async {
                let mut consecutive_failures = 0_u32;
                loop {
                    capture.phase(Phase::Connecting)?;
                    let heartbeats = capture.heartbeat_count;
                    let result = bilibili::session(&client, &mut capture, room).await;
                    if result.is_ok() || capture.heartbeat_count != heartbeats {
                        consecutive_failures = 0;
                    }
                    capture.disconnected();
                    let delay = reconnect_delay(consecutive_failures);
                    if let Err(error) = result {
                        let next_retry_at_ms =
                            chrono::Utc::now().timestamp_millis() + delay.as_millis() as i64;
                        capture.retrying(format!("{error:#}"), next_retry_at_ms)?;
                        eprintln!(
                            "Room {room}: {error:#}. Next retry in {}s.",
                            delay.as_secs()
                        );
                        consecutive_failures = consecutive_failures.saturating_add(1);
                    }
                    tokio::time::sleep(delay).await;
                }
            };
            tokio::select! {
                result = running => { let result: Result<()> = result; result?; },
                signal = tokio::signal::ctrl_c() => signal?,
            }
            capture.phase(Phase::Stopped)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reconnect_delays_increase_and_cap_at_one_minute() {
        assert_eq!(
            (0..6)
                .map(|attempt| reconnect_delay(attempt).as_secs())
                .collect::<Vec<_>>(),
            [5, 10, 20, 40, 60, 60],
        );
        assert_eq!(reconnect_delay(u32::MAX), Duration::from_secs(60));
    }
}
