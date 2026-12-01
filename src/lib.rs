mod archive;
mod publish;
mod timeline;

use anyhow::{ensure, Context};
use axum::{
    extract::{Path, Request, State},
    http::{header::AUTHORIZATION, StatusCode},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{delete, get, post},
    Json, Router,
};
use liveloom_contract::Batch;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{env, path::PathBuf, sync::Arc, time::Duration};
use subtle::ConstantTimeEq;
use tokio_postgres::{Client, NoTls, Transaction};
use uuid::Uuid;

pub struct Settings {
    pub database_url: String,
    pub public_dir: PathBuf,
    pub node_token: String,
    pub admin_token: String,
}

impl Settings {
    pub fn from_env() -> anyhow::Result<Self> {
        Ok(Self {
            database_url: env::var("DATABASE_URL").context("DATABASE_URL is required")?,
            public_dir: env::var_os("LIVELOOM_PUBLIC_DIR")
                .context("LIVELOOM_PUBLIC_DIR is required")?
                .into(),
            node_token: env::var("LIVELOOM_NODE_TOKEN")
                .context("LIVELOOM_NODE_TOKEN is required")?,
            admin_token: env::var("LIVELOOM_ADMIN_TOKEN")
                .context("LIVELOOM_ADMIN_TOKEN is required")?,
        })
    }
}

pub struct Archive {
    db: tokio_postgres::Config,
    public_dir: PathBuf,
    node_token: [u8; 32],
    admin_token: [u8; 32],
}

pub(crate) struct ApiError(StatusCode, &'static str);

impl ApiError {
    fn invalid(reason: &'static str) -> Self {
        Self(StatusCode::UNPROCESSABLE_ENTITY, reason)
    }
    fn conflict(reason: &'static str) -> Self {
        Self(StatusCode::CONFLICT, reason)
    }
    fn unavailable() -> Self {
        Self(
            StatusCode::SERVICE_UNAVAILABLE,
            "archive unavailable; retry",
        )
    }
}

impl From<tokio_postgres::Error> for ApiError {
    fn from(_: tokio_postgres::Error) -> Self {
        Self::unavailable()
    }
}

impl From<serde_json::Error> for ApiError {
    fn from(_: serde_json::Error) -> Self {
        Self::unavailable()
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (self.0, Json(json!({"error": self.1}))).into_response()
    }
}

// Shared across processes. Writers and static publishers take this lock in a
// READ COMMITTED transaction before reading mutable archive state.
async fn archive_lock(tx: &Transaction<'_>) -> Result<(), tokio_postgres::Error> {
    tx.query_one("SELECT pg_advisory_xact_lock(938421166024351)", &[])
        .await?;
    Ok(())
}

impl Archive {
    pub async fn open(settings: Settings) -> anyhow::Result<Arc<Self>> {
        for token in [&settings.node_token, &settings.admin_token] {
            ensure!(
                !token.is_empty() && token.bytes().all(|c| c.is_ascii_graphic()),
                "tokens must be nonempty printable ASCII without spaces"
            );
        }
        ensure!(
            settings.admin_token != settings.node_token,
            "node and admin tokens must differ"
        );
        ensure!(
            !settings.public_dir.as_os_str().is_empty(),
            "public directory must be configured"
        );
        let state = Arc::new(Self {
            db: settings
                .database_url
                .parse()
                .context("invalid database configuration")?,
            public_dir: settings.public_dir,
            node_token: Sha256::digest(settings.node_token).into(),
            admin_token: Sha256::digest(settings.admin_token).into(),
        });
        let mut client = state
            .connect()
            .await
            .context("database connection failed")?;
        let tx = client.transaction().await?;
        archive_lock(&tx).await?;
        tx.batch_execute(include_str!("schema.sql")).await?;
        // Rebuild the projection even when a deployment starts with an empty
        // static volume. Tombstones also repair files left by an older snapshot.
        tx.batch_execute(
            "INSERT INTO ll_dirty_sessions SELECT session_id FROM ll_sessions ON CONFLICT DO NOTHING;
             INSERT INTO ll_dirty_sessions SELECT session_id FROM ll_withdrawals ON CONFLICT DO NOTHING;
             UPDATE ll_publication SET index_dirty = TRUE;"
        ).await?;
        tx.commit().await?;
        if state.publish().await.is_err() {
            eprintln!("Initial static publication pending; will retry.");
        }
        Ok(state)
    }

    async fn connect(&self) -> Result<Client, tokio_postgres::Error> {
        let (client, connection) = self.db.connect(NoTls).await?;
        tokio::spawn(async move {
            if connection.await.is_err() {
                eprintln!("Archive database connection ended unexpectedly.");
            }
        });
        Ok(client)
    }

    pub async fn retry_publication(self: Arc<Self>) {
        loop {
            tokio::time::sleep(Duration::from_secs(5)).await;
            if self.publish().await.is_err() {
                eprintln!("Static publication pending; will retry.");
            }
        }
    }

    async fn publish_after_write(self: Arc<Self>) -> Result<(), ApiError> {
        // Dropping the HTTP response must not cancel the filesystem update mid-write.
        tokio::spawn(async move { self.publish().await })
            .await
            .map_err(|_| ApiError::unavailable())?
            .map_err(|_| ApiError::unavailable())
    }
}

async fn authorize(request: Request, next: Next, expected: &[u8; 32]) -> Response {
    let provided = request
        .headers()
        .get(AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("Bearer "));
    if provided.is_some_and(|token| Sha256::digest(token).as_slice().ct_eq(expected).into()) {
        next.run(request).await
    } else {
        ApiError(StatusCode::UNAUTHORIZED, "unauthorized").into_response()
    }
}

async fn require_node(State(state): State<Arc<Archive>>, request: Request, next: Next) -> Response {
    authorize(request, next, &state.node_token).await
}

async fn require_admin(
    State(state): State<Arc<Archive>>,
    request: Request,
    next: Next,
) -> Response {
    authorize(request, next, &state.admin_token).await
}

async fn ingest(
    State(state): State<Arc<Archive>>,
    Json(batch): Json<Batch>,
) -> Result<Json<Value>, ApiError> {
    let (id, duplicate) = state.ingest(batch).await?;
    state.publish_after_write().await?;
    Ok(Json(json!({"session_id": id, "duplicate": duplicate})))
}

async fn withdraw(
    State(state): State<Arc<Archive>>,
    Path(id): Path<Uuid>,
) -> Result<StatusCode, ApiError> {
    state.withdraw(id).await?;
    state.publish_after_write().await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn health(State(state): State<Arc<Archive>>) -> Result<Json<Value>, ApiError> {
    let db = state.connect().await?;
    let row = db
        .query_one(
            "SELECT index_dirty FROM ll_publication WHERE singleton",
            &[],
        )
        .await?;
    Ok(Json(
        json!({"status":"ok", "publication_pending": row.get::<_, bool>(0)}),
    ))
}

pub fn router(state: Arc<Archive>) -> Router {
    let upload = Router::new()
        .route("/api/v1/batches", post(ingest))
        .route_layer(middleware::from_fn_with_state(state.clone(), require_node));
    let admin = Router::new()
        .route("/api/v1/sessions/{id}", delete(withdraw))
        .route_layer(middleware::from_fn_with_state(state.clone(), require_admin));
    Router::new()
        .route("/health", get(health))
        .merge(upload)
        .merge(admin)
        .with_state(state)
}
