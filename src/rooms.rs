use crate::{
    auth::{audit, Account},
    nodes, ApiError, Archive,
};
use axum::{extract::State, http::StatusCode, Extension, Json};
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use tokio_postgres::Client;

#[derive(Deserialize, Serialize)]
pub(crate) struct DefaultRoom {
    room_id: String,
    remark: Option<String>,
    enabled: bool,
}

#[derive(Serialize)]
pub(crate) struct RoomList {
    rooms: Vec<DefaultRoom>,
}

async fn list(db: &Client) -> Result<Json<RoomList>, ApiError> {
    let rooms = db
        .query(
            "SELECT room_id, remark, enabled FROM ll_default_rooms ORDER BY length(room_id), room_id",
            &[],
        )
        .await?
        .into_iter()
        .map(|row| DefaultRoom {
            room_id: row.get(0),
            remark: row.get(1),
            enabled: row.get(2),
        })
        .collect();
    Ok(Json(RoomList { rooms }))
}

pub(crate) async fn for_node(
    State(state): State<Arc<Archive>>,
    Extension(credential): Extension<nodes::NodeDigest>,
) -> Result<Json<RoomList>, ApiError> {
    let db = state.connect().await?;
    nodes::active_node(&*db, credential).await?;
    list(&db).await
}

pub(crate) async fn for_admin(
    State(state): State<Arc<Archive>>,
    Extension(actor): Extension<Account>,
) -> Result<Json<RoomList>, ApiError> {
    actor.require_super()?;
    let db = state.connect().await?;
    list(&db).await
}

pub(crate) async fn save(
    State(state): State<Arc<Archive>>,
    Extension(actor): Extension<Account>,
    Json(room): Json<DefaultRoom>,
) -> Result<StatusCode, ApiError> {
    actor.require_super()?;
    let id = room.room_id.trim();
    if !crate::subtitles::valid_decimal_id(id) || id.parse::<i64>().is_err() {
        return Err(ApiError::invalid("invalid room_id"));
    }
    let remark = room
        .remark
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    if remark.is_some_and(|s| s.chars().count() > 128 || s.chars().any(char::is_control)) {
        return Err(ApiError::invalid("invalid room remark"));
    }

    let mut db = state.connect().await?;
    let tx = db.transaction().await?;
    tx.execute(
        "INSERT INTO ll_default_rooms (room_id, remark, enabled) VALUES ($1,$2,$3)
         ON CONFLICT (room_id) DO UPDATE SET remark=excluded.remark, enabled=excluded.enabled",
        &[&id, &remark, &room.enabled],
    )
    .await?;
    let action = if room.enabled {
        "enable_default_room"
    } else {
        "disable_default_room"
    };
    audit(&tx, actor.id, action, id).await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}
