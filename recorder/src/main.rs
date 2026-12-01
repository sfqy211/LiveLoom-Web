mod bilibili;
mod capture;
mod store;

use anyhow::{bail, ensure, Context, Result};
use capture::Capture;
use clap::{Parser, Subcommand};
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
        #[arg(long)]
        room: u64,
        #[arg(long)]
        server: Option<String>,
    },
    /// Replay raw Bilibili commands and connection evidence from a JSONL file.
    Replay {
        #[arg(long)]
        input: PathBuf,
    },
    /// Upload queued data with LIVELOOM_NODE_TOKEN. Successful batches stay in the local archive.
    Flush {
        #[arg(long)]
        server: String,
    },
    /// Print queue counts as JSON.
    Status,
}

fn writer_lock(state: &Path) -> Result<File> {
    fs::create_dir_all(state)?;
    let lock = File::options()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(state.join("capture.lock"))?;
    lock.try_lock()
        .context("another capture/replay process is using this state directory")?;
    Ok(lock)
}

fn client() -> Result<Client> {
    Ok(Client::builder()
        .timeout(Duration::from_secs(20))
        .redirect(reqwest::redirect::Policy::none())
        .user_agent("Mozilla/5.0 LiveLoom-Recorder/0.1")
        .build()?)
}

struct Uploader {
    client: Client,
    url: Url,
    token: String,
}

impl Uploader {
    fn new(server: &str) -> Result<Self> {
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
        let token = std::env::var("LIVELOOM_NODE_TOKEN")
            .context("set LIVELOOM_NODE_TOKEN before uploading")?;
        ensure!(!token.trim().is_empty(), "LIVELOOM_NODE_TOKEN is empty");
        Ok(Self {
            client: client()?,
            url,
            token,
        })
    }

    async fn flush(&self, store: &mut Store) -> Result<usize> {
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
                .await?
                .status();
            if status.is_success() {
                store.acknowledged(&id)?;
                sent += 1;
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
        Action::Status => println!("{}", store.status()?),
        Action::Replay { input } => {
            let _lock = writer_lock(&cli.state)?;
            let mut capture = Capture::new(store);
            capture::replay(&mut capture, &input)?;
            println!("{}", capture.store.status()?);
        }
        Action::Flush { server } => {
            let mut store = store;
            println!(
                "uploaded {} batches",
                Uploader::new(&server)?.flush(&mut store).await?
            );
        }
        Action::Capture { room, server } => {
            let _lock = writer_lock(&cli.state)?;
            ensure!(room > 0, "room ID must be positive");
            if let Some(server) = server {
                let uploader = Uploader::new(&server)?;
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
            let client = client()?;
            let mut capture = Capture::new(store);
            let running = async {
                let mut consecutive_failures = 0_u32;
                loop {
                    let heartbeats = capture.heartbeat_count;
                    let result = bilibili::session(&client, &mut capture, room).await;
                    if result.is_ok() || capture.heartbeat_count != heartbeats {
                        consecutive_failures = 0;
                    }
                    capture.disconnected();
                    let delay = reconnect_delay(consecutive_failures);
                    if let Err(error) = result {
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
                _ = running => {},
                signal = tokio::signal::ctrl_c() => signal?,
            }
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
