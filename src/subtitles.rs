//! 音频字幕批次：上传入库与公开查询。
//!
//! 载荷与 Recorder 的 `SubtitleBatch` 同形（时间一律 Unix 毫秒）。认证复用节点凭据，
//! 与弹幕批次分开去重、互不阻塞；场次按 `(streamer_uid, live_start_ms)` 与弹幕批次
//! 归到同一个 `session_id`。

use crate::{nodes, session_lock, ApiError, Archive};
use axum::{
    extract::{rejection::JsonRejection, Path, State},
    response::{IntoResponse, Response},
    Extension, Json,
};
use danmaku_kit::timeline as kit;
use liveloom_contract::session_id;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::sync::Arc;
use tokio_postgres::GenericClient;
use uuid::Uuid;

/// 一批字幕最多多少条分段（防止恶意大载荷把单批塞爆）。
const MAX_SEGMENTS: usize = 2000;
const MAX_SEGMENT_TEXT_BYTES: usize = 8192;
const MAX_LANGUAGE_BYTES: usize = 32;
const MAX_SPEAKER_BYTES: usize = 128;
const MAX_NAME_BYTES: usize = 512;
const MAX_TITLE_BYTES: usize = 2048;

/// 上传载荷里绝不允许出现的键名（全部小写比较），与 Recorder 侧保持一致。
const CREDENTIAL_KEYS: [&str; 13] = [
    "cookie",
    "cookies",
    "sessdata",
    "bili_jct",
    "authorization",
    "access_token",
    "refresh_token",
    "api_key",
    "apikey",
    "node_token",
    "password",
    "secret",
    "x-api-key",
];

pub(crate) fn reject_credentials(value: &Value) -> Result<(), ApiError> {
    match value {
        Value::Object(map) => {
            for (key, nested) in map {
                if CREDENTIAL_KEYS.contains(&key.to_ascii_lowercase().as_str()) {
                    return Err(ApiError::invalid_owned(format!(
                        "payload must not carry credentials (found `{key}`)"
                    )));
                }
                reject_credentials(nested)?;
            }
            Ok(())
        }
        Value::Array(items) => items.iter().try_for_each(reject_credentials),
        _ => Ok(()),
    }
}

pub(crate) fn valid_decimal_id(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 20
        && !value.starts_with('0')
        && value.bytes().all(|c| c.is_ascii_digit())
        && value.parse::<u64>().is_ok()
}

pub(crate) fn bounded_text(value: &str, max_bytes: usize) -> bool {
    let trimmed = value.trim();
    !trimmed.is_empty() && value.len() <= max_bytes && !value.contains('\0')
}

/// 确保场次行存在。
///
/// `complete = true`（字幕批次带完整的主播名与标题）：缺则创建，已存在但只是分析报告
/// 建的占位场次（`merge_empty = true`）就补全名称/标题并转为可见。
/// `complete = false`（分析报告本身没有主播名/标题）：缺则创建占位场次并保持隐藏，
/// 等后续弹幕或字幕批次带来真实元信息；已有场次不动。
#[allow(clippy::too_many_arguments)]
pub(crate) async fn ensure_session(
    db: &impl GenericClient,
    id: Uuid,
    streamer_uid: &str,
    room_id: &str,
    streamer_name: &str,
    title: &str,
    live_start_ms: i64,
    complete: bool,
) -> Result<(), ApiError> {
    if complete {
        db.execute(
            "INSERT INTO ll_sessions (session_id, streamer_uid, room_id, streamer_name, title, live_start_ms, observed_until_ms)
             VALUES ($1,$2,$3,$4,$5,$6,$6)
             ON CONFLICT (session_id) DO UPDATE
                SET merge_empty=false,
                    room_id=CASE WHEN ll_sessions.merge_empty THEN excluded.room_id ELSE ll_sessions.room_id END,
                    streamer_name=CASE WHEN ll_sessions.merge_empty THEN excluded.streamer_name ELSE ll_sessions.streamer_name END,
                    title=CASE WHEN ll_sessions.merge_empty THEN excluded.title ELSE ll_sessions.title END",
            &[&id, &streamer_uid, &room_id, &streamer_name, &title, &live_start_ms],
        )
        .await?;
    } else {
        db.execute(
            "INSERT INTO ll_sessions (session_id, streamer_uid, room_id, streamer_name, title, live_start_ms, observed_until_ms, merge_empty)
             VALUES ($1,$2,$3,'','',$4,$4,true)
             ON CONFLICT (session_id) DO NOTHING",
            &[&id, &streamer_uid, &room_id, &live_start_ms],
        )
        .await?;
    }
    Ok(())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct SubtitleSegment {
    pub start_ms: i64,
    pub end_ms: i64,
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub language: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub speaker: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub confidence: Option<f32>,
    pub source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct SubtitleBatch {
    #[serde(default = "default_protocol_version")]
    pub protocol_version: u32,
    pub batch_id: Uuid,
    pub room_id: String,
    pub streamer_uid: String,
    pub streamer_name: String,
    pub title: String,
    pub live_start_ms: i64,
    pub window_start_ms: i64,
    pub window_end_ms: i64,
    pub segments: Vec<SubtitleSegment>,
}

fn default_protocol_version() -> u32 {
    liveloom_contract::PROTOCOL_VERSION
}

fn valid_ts(value: i64) -> Result<(), ApiError> {
    if kit::is_valid_unix_millis(value) {
        Ok(())
    } else {
        Err(ApiError::invalid_owned(format!(
            "timestamp {value} is not a valid Unix millisecond value"
        )))
    }
}

pub(crate) fn validate(batch: &SubtitleBatch) -> Result<(), ApiError> {
    if batch.protocol_version > liveloom_contract::PROTOCOL_VERSION {
        return Err(ApiError::invalid_owned(format!(
            "unsupported protocol_version {} (this server accepts up to {}); upgrade the recorder",
            batch.protocol_version,
            liveloom_contract::PROTOCOL_VERSION
        )));
    }
    if !valid_decimal_id(&batch.streamer_uid) || !valid_decimal_id(&batch.room_id) {
        return Err(ApiError::invalid("invalid streamer_uid or room_id"));
    }
    if !bounded_text(&batch.streamer_name, MAX_NAME_BYTES)
        || !bounded_text(&batch.title, MAX_TITLE_BYTES)
    {
        return Err(ApiError::invalid("invalid streamer_name or title"));
    }
    valid_ts(batch.live_start_ms)?;
    valid_ts(batch.window_start_ms)?;
    valid_ts(batch.window_end_ms)?;
    if batch.window_end_ms <= batch.window_start_ms {
        return Err(ApiError::invalid(
            "subtitle batch window_end_ms must be greater than window_start_ms",
        ));
    }
    if batch.segments.is_empty() || batch.segments.len() > MAX_SEGMENTS {
        return Err(ApiError::invalid(
            "subtitle batch must contain between 1 and 2000 segments",
        ));
    }
    for segment in &batch.segments {
        valid_ts(segment.start_ms)?;
        valid_ts(segment.end_ms)?;
        if segment.end_ms <= segment.start_ms {
            return Err(ApiError::invalid(
                "subtitle segment end_ms must be greater than start_ms",
            ));
        }
        if !bounded_text(&segment.text, MAX_SEGMENT_TEXT_BYTES) {
            return Err(ApiError::invalid("invalid subtitle segment text"));
        }
        if segment
            .language
            .as_deref()
            .is_some_and(|language| language.len() > MAX_LANGUAGE_BYTES || language.contains('\0'))
        {
            return Err(ApiError::invalid("invalid subtitle segment language"));
        }
        if segment
            .speaker
            .as_deref()
            .is_some_and(|speaker| speaker.len() > MAX_SPEAKER_BYTES || speaker.contains('\0'))
        {
            return Err(ApiError::invalid("invalid subtitle segment speaker"));
        }
        if segment
            .confidence
            .is_some_and(|confidence| !confidence.is_finite() || !(0.0..=1.0).contains(&confidence))
        {
            return Err(ApiError::invalid(
                "subtitle segment confidence must be within 0-1",
            ));
        }
        if !bounded_text(&segment.source, 32) {
            return Err(ApiError::invalid("invalid subtitle segment source"));
        }
    }
    Ok(())
}

/// `POST /api/v1/subtitles`：接收一批字幕，按 `batch_id` 幂等去重。
pub(crate) async fn ingest(
    State(state): State<Arc<Archive>>,
    Extension(credential): Extension<nodes::NodeDigest>,
    payload: Result<Json<Value>, JsonRejection>,
) -> Result<Response, ApiError> {
    let value = match payload {
        Ok(Json(value)) => value,
        Err(rejection) => {
            nodes::active_node(&*state.connect().await?, credential).await?;
            return Err(ApiError::invalid_owned(rejection.body_text()));
        }
    };
    if let Err(error) = reject_credentials(&value) {
        nodes::active_node(&*state.connect().await?, credential).await?;
        return Err(error);
    }
    let batch: SubtitleBatch = serde_json::from_value(value.clone())
        .map_err(|error| ApiError::invalid_owned(format!("invalid subtitle batch: {error}")))?;
    if let Err(error) = validate(&batch) {
        nodes::active_node(&*state.connect().await?, credential).await?;
        return Err(error);
    }
    let id = session_id(&batch.streamer_uid, batch.live_start_ms, 0);
    let digest = Sha256::digest(serde_json::to_vec(&value)?).to_vec();

    let mut db = state.connect().await?;
    let tx = db.transaction().await?;
    let node_id = nodes::active_node(&tx, credential).await?;
    session_lock(&tx, &id).await?;
    if tx
        .query_opt("SELECT 1 FROM ll_withdrawals WHERE session_id=$1", &[&id])
        .await?
        .is_some()
    {
        return Err(ApiError::gone("session withdrawn"));
    }
    if let Some(row) = tx
        .query_opt(
            "SELECT digest FROM ll_subtitle_batches WHERE batch_id=$1",
            &[&batch.batch_id],
        )
        .await?
    {
        if row.get::<_, Vec<u8>>(0) != digest {
            return Err(ApiError::conflict(
                "batch_id reused for a different payload",
            ));
        }
        tx.commit().await?;
        return Ok(Json(json!({"session_id": id, "duplicate": true})).into_response());
    }
    ensure_session(
        &tx,
        id,
        &batch.streamer_uid,
        &batch.room_id,
        &batch.streamer_name,
        &batch.title,
        batch.live_start_ms,
        true,
    )
    .await?;
    let run = crate::recognition::register(&tx, id, node_id, "subtitle", &value).await?;
    tx.execute(
        "INSERT INTO ll_subtitle_batches (batch_id, session_id, digest, node_id, room_id, window_start_ms, window_end_ms, run_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
        &[
            &batch.batch_id,
            &id,
            &digest,
            &node_id,
            &batch.room_id,
            &batch.window_start_ms,
            &batch.window_end_ms,
            &run,
        ],
    )
    .await?;
    for (seq, segment) in batch.segments.iter().enumerate() {
        tx.execute(
            "INSERT INTO ll_subtitles (batch_id, seq, session_id, start_ms, end_ms, text, language, speaker, confidence, source)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",
            &[
                &batch.batch_id,
                &(seq as i32),
                &id,
                &segment.start_ms,
                &segment.end_ms,
                &segment.text,
                &segment.language,
                &segment.speaker,
                &segment.confidence,
                &segment.source,
            ],
        )
        .await?;
    }
    tx.commit().await?;
    Ok(Json(json!({"session_id": id, "duplicate": false})).into_response())
}

/// `GET /api/v1/sessions/{id}/subtitles`：公开读取该场次全部字幕（按时间排序）。
pub(crate) async fn session_subtitles(
    State(state): State<Arc<Archive>>,
    Path(id): Path<String>,
    headers: axum::http::HeaderMap,
    axum::extract::Query(selection): axum::extract::Query<crate::recognition::Selection>,
) -> Result<Json<Value>, ApiError> {
    let session_id = Uuid::parse_str(&id).map_err(|_| ApiError::not_found("unknown session"))?;
    let q = crate::query::search_term(selection.q.as_deref())?;
    let run = selection
        .select(&state, &headers, session_id, "subtitle")
        .await?;
    let db = state.connect().await?;
    let visible = db
        .query_opt(
            "SELECT 1 FROM ll_sessions
             WHERE session_id=$1 AND withdrawn_at_ms IS NULL AND NOT merge_empty",
            &[&session_id],
        )
        .await?;
    if visible.is_none() {
        return Err(ApiError::not_found("unknown session"));
    }
    let rows = db
        .query(
            "SELECT start_ms, end_ms, text, language, speaker, confidence, source, batch_id, seq
             FROM ll_subtitles
             WHERE session_id=$1 AND batch_id IN (
                 SELECT batch_id FROM ll_subtitle_batches b JOIN ll_recognition_runs r ON b.run_id=r.id
                 WHERE b.run_id=$2 AND NOT r.withdrawn
             )
             AND end_ms>coalesce($3::bigint,0) AND start_ms<coalesce($4::bigint,9223372036854775807)
             AND ($5::text IS NULL OR strpos(lower(text),lower($5))>0
                  OR strpos(lower(speaker),lower($5))>0)
             ORDER BY start_ms, end_ms, batch_id, seq",
            &[&session_id, &run, &selection.from_ms, &selection.to_ms, &q],
        )
        .await?;
    let segments: Vec<Value> = rows
        .iter()
        .map(|row| {
            json!({
                "start_ms": row.get::<_, i64>(0),
                "end_ms": row.get::<_, i64>(1),
                "text": row.get::<_, String>(2),
                "language": row.get::<_, Option<String>>(3),
                "speaker": row.get::<_, Option<String>>(4),
                "confidence": row.get::<_, Option<f32>>(5),
                "source": row.get::<_, String>(6),
                "segment_id": format!("{}:{}",row.get::<_,Uuid>(7),row.get::<_,i32>(8)),
            })
        })
        .collect();
    let batch_count: i64 = db
        .query_one(
            "SELECT count(*) FROM ll_subtitle_batches WHERE session_id=$1 AND run_id=$2",
            &[&session_id, &run],
        )
        .await?
        .get(0);
    Ok(Json(json!({
        "session_id": session_id,
        "batch_count": batch_count,
        "run_id":run,
        "segments": segments,
    })))
}
