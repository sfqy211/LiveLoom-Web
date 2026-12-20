use crate::{ApiError, Archive};
use axum::{
    extract::{Path, State},
    http::{header::CACHE_CONTROL, StatusCode},
    response::IntoResponse,
    Json,
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::sync::Arc;
use tokio_postgres::{GenericClient, Row};
use uuid::Uuid;

const TOKEN_PREFIX: &str = "lln_";

#[derive(Clone, Copy)]
pub(crate) struct NodeDigest([u8; 32]);

impl NodeDigest {
    pub(crate) fn parse(token: &str) -> Option<Self> {
        let secret = token.strip_prefix(TOKEN_PREFIX)?;
        (secret.len() == 64 && secret.bytes().all(|byte| byte.is_ascii_hexdigit()))
            .then(|| Self(Sha256::digest(token).into()))
    }
}

pub(crate) async fn active_node(
    db: &impl GenericClient,
    credential: NodeDigest,
) -> Result<Uuid, ApiError> {
    let digest = credential.0.as_slice();
    db.query_opt(
        "SELECT id FROM ll_nodes WHERE token_digest=$1 AND revoked_at_ms IS NULL",
        &[&digest],
    )
    .await?
    .map(|row| row.get("id"))
    .ok_or_else(ApiError::unauthorized)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct NodeRequest {
    name: String,
}

#[derive(Serialize)]
pub(crate) struct Node {
    pub(crate) id: Uuid,
    name: String,
    created_at_ms: i64,
    revoked_at_ms: Option<i64>,
}

impl From<Row> for Node {
    fn from(row: Row) -> Self {
        Self {
            id: row.get("id"),
            name: row.get("name"),
            created_at_ms: row.get("created_at_ms"),
            revoked_at_ms: row.get("revoked_at_ms"),
        }
    }
}

#[derive(Serialize)]
pub(crate) struct IssuedNode {
    #[serde(flatten)]
    pub(crate) node: Node,
    token: String,
}

pub(crate) async fn issue(
    State(state): State<Arc<Archive>>,
    Json(request): Json<NodeRequest>,
) -> Result<impl IntoResponse, ApiError> {
    let db = state.connect().await?;
    let issued = issue_device(&*db, &request.name, None).await?;
    Ok((
        StatusCode::CREATED,
        [(CACHE_CONTROL, "no-store")],
        Json(issued),
    ))
}

pub(crate) async fn issue_device(
    db: &impl GenericClient,
    name: &str,
    owner: Option<Uuid>,
) -> Result<IssuedNode, ApiError> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 80 || name.chars().any(char::is_control) {
        return Err(ApiError::invalid(
            "node name must contain 1 to 80 characters without control characters",
        ));
    }
    let id = Uuid::new_v4();
    let token = format!(
        "{TOKEN_PREFIX}{}{}",
        Uuid::new_v4().simple(),
        Uuid::new_v4().simple()
    );
    let token_digest = Sha256::digest(token.as_bytes());
    let node = Node::from(
        db.query_one(
            "INSERT INTO ll_nodes (id, name, token_digest, account_id) VALUES ($1,$2,$3,$4)
             RETURNING id, name, created_at_ms, revoked_at_ms",
            &[&id, &name, &token_digest.as_slice(), &owner],
        )
        .await?,
    );
    Ok(IssuedNode { node, token })
}

pub(crate) async fn list(State(state): State<Arc<Archive>>) -> Result<impl IntoResponse, ApiError> {
    let db = state.connect().await?;
    let nodes: Vec<Node> = db
        .query(
            "SELECT id, name, created_at_ms, revoked_at_ms FROM ll_nodes ORDER BY created_at_ms, id",
            &[],
        )
        .await?
        .into_iter()
        .map(Node::from)
        .collect();
    Ok((
        [(CACHE_CONTROL, "no-store")],
        Json(json!({ "nodes": nodes })),
    ))
}

pub(crate) async fn revoke(
    State(state): State<Arc<Archive>>,
    Path(id): Path<Uuid>,
) -> Result<StatusCode, ApiError> {
    let mut db = state.connect().await?;
    let tx = db.transaction().await?;
    // 不需要额外的全局锁：`active_node` 每次上传都会在事务内重查
    // `revoked_at_ms IS NULL`，吊销后新批次自然被拒；已经在途的批次由
    // 事务隔离保证要么看到旧状态、要么看到新状态，不存在中间态。
    let count = tx
        .execute(
            "UPDATE ll_nodes
             SET revoked_at_ms = COALESCE(revoked_at_ms, (EXTRACT(EPOCH FROM clock_timestamp()) * 1000)::bigint)
             WHERE id=$1",
            &[&id],
        )
        .await?;
    if count == 0 {
        return Err(ApiError::not_found("unknown node"));
    }
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}
