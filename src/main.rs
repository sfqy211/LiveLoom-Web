use liveloom_web::{router, Archive, Settings};

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let addr = std::env::var("LIVELOOM_BIND").unwrap_or_else(|_| "127.0.0.1:8080".into());
    let state = Archive::open(Settings::from_env()?).await?;
    let listener = tokio::net::TcpListener::bind(&addr).await?;
    eprintln!("LiveLoom API listening on {}", listener.local_addr()?);
    let retries = tokio::spawn(state.clone().retry_publication());
    axum::serve(listener, router(state))
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await?;
    retries.abort();
    Ok(())
}
