use liveloom_web::{router, Archive, Settings, LOCAL_REDIS};
use std::{process::Stdio, time::Duration};
use tokio::sync::watch;
use tokio::{
    net::TcpStream,
    process::{Child, Command},
    time::sleep,
};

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

// Compose 自行管理 Redis。原生启动只接管默认地址且端口空闲的情况。
async fn local_redis(port: u16) -> Option<Child> {
    let address = std::net::SocketAddr::from(([127, 0, 0, 1], port));
    if tokio::net::TcpListener::bind(address).await.is_err() {
        return None;
    }
    // Windows 的 WinGet 链接旁没有 MSYS2 运行库，必须从实际安装位置启动。
    #[cfg(windows)]
    let executable = std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default())
        .find_map(|dir| dir.join("redis-server.exe").canonicalize().ok())
        .unwrap_or_else(|| "redis-server.exe".into());
    #[cfg(not(windows))]
    let executable = "redis-server";
    let mut command = Command::new(executable);
    #[cfg(windows)]
    command.creation_flags(0x08000000); // CREATE_NO_WINDOW
    let mut child = match command
        .args([
            "--bind",
            "127.0.0.1",
            "--port",
            &port.to_string(),
            "--save",
            "",
            "--appendonly",
            "no",
            "--dbfilename",
            "liveloom-cache.rdb",
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .kill_on_drop(true)
        .spawn()
    {
        Ok(child) => child,
        Err(error) => {
            eprintln!("cannot start local redis-server: {error}");
            return None;
        }
    };
    for _ in 0..40 {
        sleep(Duration::from_millis(50)).await;
        if let Ok(Some(status)) = child.try_wait() {
            eprintln!("local redis-server exited: {status}");
            return None;
        }
        if matches!(
            tokio::time::timeout(Duration::from_millis(50), TcpStream::connect(address)).await,
            Ok(Ok(_))
        ) {
            eprintln!("started local Redis on {address}");
            return Some(child);
        }
    }
    eprintln!("local Redis startup timed out");
    None
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    if let Err(error) = dotenvy::from_path(".env") {
        if !error.not_found() {
            anyhow::bail!("cannot load .env, check its syntax and permissions");
        }
    }
    let settings = Settings::from_env()?;
    let _local_redis = if settings.redis_url.as_deref() == Some(LOCAL_REDIS) {
        local_redis(6379).await
    } else {
        None
    };
    let addr = std::env::var("LIVELOOM_BIND").unwrap_or_else(|_| "127.0.0.1:8080".into());
    let state = Archive::open(settings).await?;
    let listener = tokio::net::TcpListener::bind(&addr).await?;
    #[cfg(unix)]
    let ingest = ingest_listener().await?;
    #[cfg(not(unix))]
    anyhow::ensure!(
        std::env::var_os("LIVELOOM_INGEST_SOCKET").is_none(),
        "LIVELOOM_INGEST_SOCKET requires a Unix runtime"
    );
    eprintln!("LiveLoom API listening on {}", listener.local_addr()?);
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
    result?;
    Ok(())
}

#[tokio::test]
#[ignore = "requires redis-server on PATH"]
async fn starts_local_redis_once_and_reuses_existing_listener() {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    drop(listener);
    let mut child = local_redis(port).await.expect("local Redis did not start");
    assert!(local_redis(port).await.is_none());
    let client = redis::Client::open(format!("redis://127.0.0.1:{port}")).unwrap();
    let mut conn = client.get_multiplexed_async_connection().await.unwrap();
    let response: String = redis::cmd("PING").query_async(&mut conn).await.unwrap();
    assert_eq!(response, "PONG");
    child.kill().await.unwrap();
}
