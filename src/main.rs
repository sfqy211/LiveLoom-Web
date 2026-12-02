use liveloom_web::{router, Archive, Settings};
use tokio::sync::watch;

#[cfg(unix)]
async fn ingest_listener() -> anyhow::Result<Option<tokio::net::UnixListener>> {
    use std::{io::ErrorKind, os::unix::fs::FileTypeExt, path::PathBuf};
    use tokio::{
        fs,
        net::{UnixListener, UnixStream},
    };

    let Some(path) = std::env::var_os("LIVELOOM_INGEST_SOCKET").map(PathBuf::from) else {
        return Ok(None);
    };
    match fs::symlink_metadata(&path).await {
        Ok(metadata) if metadata.file_type().is_socket() => {
            match UnixStream::connect(&path).await {
                Err(error) if error.kind() == ErrorKind::ConnectionRefused => {
                    fs::remove_file(&path).await?;
                }
                Err(error) => return Err(error.into()),
                Ok(_) => anyhow::bail!("LiveLoom ingest socket is already in use"),
            }
        }
        Ok(_) => anyhow::bail!("LiveLoom ingest socket path is occupied by another file"),
        Err(error) if error.kind() == ErrorKind::NotFound => {}
        Err(error) => return Err(error.into()),
    }
    Ok(Some(UnixListener::bind(path)?))
}

async fn wait_for_shutdown(mut stop: watch::Receiver<bool>) {
    let _ = stop.wait_for(|stopped| *stopped).await;
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let addr = std::env::var("LIVELOOM_BIND").unwrap_or_else(|_| "127.0.0.1:8080".into());
    let state = Archive::open(Settings::from_env()?).await?;
    let listener = tokio::net::TcpListener::bind(&addr).await?;
    #[cfg(unix)]
    let ingest = ingest_listener().await?;
    #[cfg(not(unix))]
    anyhow::ensure!(
        std::env::var_os("LIVELOOM_INGEST_SOCKET").is_none(),
        "LIVELOOM_INGEST_SOCKET requires a Unix runtime"
    );
    eprintln!("LiveLoom API listening on {}", listener.local_addr()?);
    let retries = tokio::spawn(state.clone().retry_publication());
    let app = router(state);
    let (stop, stopped) = watch::channel(false);
    let tcp_shutdown = stopped.clone();
    tokio::spawn(async move {
        let _ = tokio::signal::ctrl_c().await;
        let _ = stop.send(true);
    });
    let tcp_app = app.clone();
    let tcp = async move {
        axum::serve(listener, tcp_app)
            .with_graceful_shutdown(wait_for_shutdown(tcp_shutdown))
            .await
    };
    let unix = async {
        #[cfg(unix)]
        if let Some(ingest) = ingest {
            axum::serve(ingest, app)
                .with_graceful_shutdown(wait_for_shutdown(stopped))
                .await?;
        }
        #[cfg(not(unix))]
        drop(stopped);
        Ok(())
    };
    let result = tokio::try_join!(tcp, unix);
    retries.abort();
    result?;
    Ok(())
}
