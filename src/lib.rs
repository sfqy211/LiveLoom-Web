mod archive;
mod nodes;
mod publish;
mod timeline;

use anyhow::{ensure, Context};
use axum::{
    extract::{rejection::JsonRejection, Path, Request, State},
    http::{header::AUTHORIZATION, HeaderMap, StatusCode},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{delete, get, post},
    Extension, Json, Router,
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
    pub admin_token: String,
}

impl Settings {
    pub fn from_env() -> anyhow::Result<Self> {
        Ok(Self {
            database_url: env::var("DATABASE_URL").context("DATABASE_URL is required")?,
            public_dir: env::var_os("LIVELOOM_PUBLIC_DIR")
                .context("LIVELOOM_PUBLIC_DIR is required")?
                .into(),
            admin_token: env::var("LIVELOOM_ADMIN_TOKEN")
                .context("LIVELOOM_ADMIN_TOKEN is required")?,
        })
    }
}

pub struct Archive {
    db: tokio_postgres::Config,
    public_dir: PathBuf,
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
    fn unauthorized() -> Self {
        Self(StatusCode::UNAUTHORIZED, "unauthorized")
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
        ensure!(
            !settings.admin_token.is_empty()
                && settings.admin_token.bytes().all(|c| c.is_ascii_graphic()),
            "admin token must be nonempty printable ASCII without spaces"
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

fn bearer_token(headers: &HeaderMap) -> Option<&str> {
    headers
        .get(AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("Bearer "))
}

async fn require_node(mut request: Request, next: Next) -> Response {
    let Some(credential) = bearer_token(request.headers()).and_then(nodes::NodeDigest::parse)
    else {
        return ApiError::unauthorized().into_response();
    };
    request.extensions_mut().insert(credential);
    next.run(request).await
}

async fn require_admin(
    State(state): State<Arc<Archive>>,
    request: Request,
    next: Next,
) -> Response {
    if bearer_token(request.headers()).is_some_and(|token| {
        Sha256::digest(token)
            .as_slice()
            .ct_eq(&state.admin_token)
            .into()
    }) {
        next.run(request).await
    } else {
        ApiError::unauthorized().into_response()
    }
}

async fn ingest(
    State(state): State<Arc<Archive>>,
    Extension(credential): Extension<nodes::NodeDigest>,
    payload: Result<Json<Value>, JsonRejection>,
) -> Result<Response, ApiError> {
    // 先按原始 JSON 严格解析，再交给归档：共享事件的 `#[serde(flatten)]` 会
    // 静默丢弃未知键，这里要求载荷与共享契约的规范序列化逐值相等。
    let batch = match payload {
        Ok(Json(value)) => match Batch::from_value_checked(value) {
            Ok(batch) => batch,
            Err(reason) => {
                nodes::active_node(&state.connect().await?, credential).await?;
                return Ok((StatusCode::UNPROCESSABLE_ENTITY, reason).into_response());
            }
        },
        Err(rejection) => {
            nodes::active_node(&state.connect().await?, credential).await?;
            return Ok(rejection.into_response());
        }
    };
    let (id, duplicate) = state.ingest(batch, credential).await?;
    state.publish_after_write().await?;
    Ok(Json(json!({"session_id": id, "duplicate": duplicate})).into_response())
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
        .route_layer(middleware::from_fn(require_node));
    let admin = Router::new()
        .route("/api/v1/sessions/{id}", delete(withdraw))
        .route("/api/v1/nodes", post(nodes::issue).get(nodes::list))
        .route("/api/v1/nodes/{id}", delete(nodes::revoke))
        .route_layer(middleware::from_fn_with_state(state.clone(), require_admin));
    Router::new()
        .route("/health", get(health))
        .merge(upload)
        .merge(admin)
        .with_state(state)
}
