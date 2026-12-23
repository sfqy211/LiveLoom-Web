use crate::{
    auth::{audit, Account},
    ApiError, Archive,
};
use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    Extension, Json,
};
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use uuid::Uuid;

#[derive(Serialize)]
pub(crate) struct Announcement {
    id: Uuid,
    title: String,
    body: String,
    published_at_ms: i64,
    revision: i32,
}

#[derive(Deserialize)]
pub(crate) struct Content {
    title: String,
    body: String,
}

impl Content {
    fn validate(&self) -> Result<(&str, &str), ApiError> {
        let title = self.title.trim();
        let body = self.body.trim();
        if title.is_empty() || title.chars().count() > 100 || title.chars().any(char::is_control) {
            return Err(ApiError::invalid("invalid announcement title"));
        }
        if body.is_empty() || body.chars().count() > 5000 || body.contains('\0') {
            return Err(ApiError::invalid("invalid announcement body"));
        }
        Ok((title, body))
    }
}

#[derive(Deserialize)]
pub(crate) struct Revision {
    revision: i32,
}

pub(crate) async fn list(
    State(state): State<Arc<Archive>>,
) -> Result<Json<Vec<Announcement>>, ApiError> {
    let db = state.connect().await?;
    let rows = db
        .query(
            "SELECT id,title,body,published_at_ms,revision FROM ll_announcements
         ORDER BY published_at_ms DESC, id DESC",
            &[],
        )
        .await?;
    Ok(Json(
        rows.into_iter()
            .map(|row| Announcement {
                id: row.get(0),
                title: row.get(1),
                body: row.get(2),
                published_at_ms: row.get(3),
                revision: row.get(4),
            })
            .collect(),
    ))
}

pub(crate) async fn admin_list(
    state: State<Arc<Archive>>,
    Extension(actor): Extension<Account>,
) -> Result<Json<Vec<Announcement>>, ApiError> {
    actor.require_super()?;
    list(state).await
}

pub(crate) async fn publish(
    State(state): State<Arc<Archive>>,
    Extension(actor): Extension<Account>,
    Json(content): Json<Content>,
) -> Result<StatusCode, ApiError> {
    actor.require_super()?;
    let (title, body) = content.validate()?;
    let id = Uuid::new_v4();
    let mut db = state.connect().await?;
    let tx = db.transaction().await?;
    tx.execute(
        "INSERT INTO ll_announcements (id,title,body) VALUES ($1,$2,$3)",
        &[&id, &title, &body],
    )
    .await?;
    audit(&tx, actor.id, "publish_announcement", id).await?;
    tx.commit().await?;
    Ok(StatusCode::CREATED)
}

pub(crate) async fn edit(
    State(state): State<Arc<Archive>>,
    Extension(actor): Extension<Account>,
    Path(id): Path<Uuid>,
    Query(version): Query<Revision>,
    Json(content): Json<Content>,
) -> Result<StatusCode, ApiError> {
    actor.require_super()?;
    let (title, body) = content.validate()?;
    let mut db = state.connect().await?;
    let tx = db.transaction().await?;
    let count = tx.execute(
        "UPDATE ll_announcements SET title=$3,body=$4,revision=revision+1 WHERE id=$1 AND revision=$2",
        &[&id, &version.revision, &title, &body],
    ).await?;
    if count == 0 {
        return Err(ApiError::conflict("announcement changed or removed"));
    }
    audit(&tx, actor.id, "edit_announcement", id).await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

pub(crate) async fn remove(
    State(state): State<Arc<Archive>>,
    Extension(actor): Extension<Account>,
    Path(id): Path<Uuid>,
    Query(version): Query<Revision>,
) -> Result<StatusCode, ApiError> {
    actor.require_super()?;
    let mut db = state.connect().await?;
    let tx = db.transaction().await?;
    let count = tx
        .execute(
            "DELETE FROM ll_announcements WHERE id=$1 AND revision=$2",
            &[&id, &version.revision],
        )
        .await?;
    if count == 0 {
        return Err(ApiError::conflict("announcement changed or removed"));
    }
    audit(&tx, actor.id, "delete_announcement", id).await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}
