//! 同一运行内按生成时刻去重，来源和模型不同的报告各自归档。
use crate::{
    nodes, session_lock,
    subtitles::{bounded_text, ensure_session, reject_credentials, valid_decimal_id},
    ApiError, Archive,
};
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
use uuid::Uuid;

const MAX_HIGHLIGHTS: usize = 100;
const MAX_TOPICS: usize = 64;
const MAX_KEYWORDS: usize = 64;
const MAX_SUMMARY_BYTES: usize = 8192;
const MAX_LABEL_BYTES: usize = 256;
const MAX_HIGHLIGHT_TITLE_BYTES: usize = 512;
const MAX_HIGHLIGHT_DETAIL_BYTES: usize = 4096;
/// 单场对话 token 的合理上限（防止异常大数写入）。
const MAX_CHAT_TOKENS: u64 = 100_000_000;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct AnalysisHighlight {
    pub at_ms: i64,
    pub title: String,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct AiAnalysisReport {
    pub room_id: String,
    pub streamer_uid: String,
    pub live_start_ms: i64,
    pub window_start_ms: i64,
    pub window_end_ms: i64,
    pub provider: String,
    pub model: String,
    pub generated_at_ms: i64,
    pub summary: String,
    #[serde(default)]
    pub highlights: Vec<AnalysisHighlight>,
    #[serde(default)]
    pub topics: Vec<String>,
    #[serde(default)]
    pub keywords: Vec<String>,
    #[serde(default)]
    pub danmaku_context_included: bool,
    #[serde(default)]
    pub chat_tokens_used: u64,
}

fn valid_ts(value: i64, name: &str) -> Result<(), ApiError> {
    if kit::is_valid_unix_millis(value) {
        Ok(())
    } else {
        Err(ApiError::invalid_owned(format!(
            "analysis report {name} {value} is not a valid Unix millisecond timestamp"
        )))
    }
}

fn validate_labels(items: &[String], limit: usize, field: &str) -> Result<(), ApiError> {
    if items.len() > limit {
        return Err(ApiError::invalid_owned(format!(
            "analysis report {field} has too many items (max {limit})"
        )));
    }
    for item in items {
        if !bounded_text(item, MAX_LABEL_BYTES) {
            return Err(ApiError::invalid_owned(format!(
                "analysis report {field} contains an invalid item"
            )));
        }
    }
    Ok(())
}

pub(crate) fn validate(report: &AiAnalysisReport) -> Result<(), ApiError> {
    if !valid_decimal_id(&report.streamer_uid) || !valid_decimal_id(&report.room_id) {
        return Err(ApiError::invalid("invalid streamer_uid or room_id"));
    }
    valid_ts(report.live_start_ms, "live_start_ms")?;
    valid_ts(report.window_start_ms, "window_start_ms")?;
    valid_ts(report.window_end_ms, "window_end_ms")?;
    valid_ts(report.generated_at_ms, "generated_at_ms")?;
    if report.window_end_ms <= report.window_start_ms {
        return Err(ApiError::invalid(
            "analysis report window_end_ms must be greater than window_start_ms",
        ));
    }
    if !bounded_text(&report.provider, 64)
        || !bounded_text(&report.model, MAX_LABEL_BYTES)
        || !bounded_text(&report.summary, MAX_SUMMARY_BYTES)
    {
        return Err(ApiError::invalid(
            "analysis report needs a provider, model and summary",
        ));
    }
    if report.highlights.len() > MAX_HIGHLIGHTS {
        return Err(ApiError::invalid_owned(format!(
            "analysis report has too many highlights (max {MAX_HIGHLIGHTS})"
        )));
    }
    for highlight in &report.highlights {
        valid_ts(highlight.at_ms, "highlight.at_ms")?;
        if highlight.at_ms < report.live_start_ms || highlight.at_ms > report.window_end_ms {
            return Err(ApiError::invalid(
                "analysis highlight at_ms must fall within the analyzed window",
            ));
        }
        if highlight.title.len() > MAX_HIGHLIGHT_TITLE_BYTES
            || highlight.detail.len() > MAX_HIGHLIGHT_DETAIL_BYTES
            || (highlight.title.trim().is_empty() && highlight.detail.trim().is_empty())
            || highlight.title.contains('\0')
            || highlight.detail.contains('\0')
        {
            return Err(ApiError::invalid("invalid analysis highlight"));
        }
    }
    validate_labels(&report.topics, MAX_TOPICS, "topics")?;
    validate_labels(&report.keywords, MAX_KEYWORDS, "keywords")?;
    if report.chat_tokens_used > MAX_CHAT_TOKENS {
        return Err(ApiError::invalid(
            "analysis report chat_tokens_used is too large",
        ));
    }
    Ok(())
}

/// `POST /api/v1/analyses`：接收一份 AI 分析报告。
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
    let report: AiAnalysisReport = serde_json::from_value(value.clone())
        .map_err(|error| ApiError::invalid_owned(format!("invalid analysis report: {error}")))?;
    if let Err(error) = validate(&report) {
        nodes::active_node(&*state.connect().await?, credential).await?;
        return Err(error);
    }
    let id = session_id(&report.streamer_uid, report.live_start_ms, 0);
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
    ensure_session(
        &tx,
        id,
        &report.streamer_uid,
        &report.room_id,
        "",
        "",
        report.live_start_ms,
        false,
    )
    .await?;
    let run = crate::recognition::register(&tx, id, node_id, "analysis", &value).await?;
    if let Some(row) = tx
        .query_opt(
            "SELECT digest FROM ll_analysis_reports WHERE run_id=$1 AND generated_at_ms=$2",
            &[&run, &report.generated_at_ms],
        )
        .await?
    {
        if row.get::<_, Vec<u8>>(0) != digest {
            return Err(ApiError::conflict(
                "analysis report conflicts with an existing report for the same generated_at_ms",
            ));
        }
        tx.commit().await?;
        return Ok(Json(json!({"session_id": id, "duplicate": true})).into_response());
    }
    tx.execute(
        "INSERT INTO ll_analysis_reports
            (id, session_id, node_id, digest, room_id, window_start_ms, window_end_ms,
             provider, model, generated_at_ms, summary, highlights, topics, keywords,
             danmaku_context_included, chat_tokens_used,run_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)",
        &[
            &Uuid::new_v4(),
            &id,
            &node_id,
            &digest,
            &report.room_id,
            &report.window_start_ms,
            &report.window_end_ms,
            &report.provider,
            &report.model,
            &report.generated_at_ms,
            &report.summary,
            &serde_json::to_value(&report.highlights)?,
            &serde_json::to_value(&report.topics)?,
            &serde_json::to_value(&report.keywords)?,
            &report.danmaku_context_included,
            &(report.chat_tokens_used as i64),
            &run,
        ],
    )
    .await?;
    tx.commit().await?;
    Ok(Json(json!({"session_id": id, "duplicate": false})).into_response())
}

/// `GET /api/v1/sessions/{id}/analyses`：公开读取该场次全部分析报告（按窗口与时间排序）。
pub(crate) async fn session_analyses(
    State(state): State<Arc<Archive>>,
    Path(id): Path<String>,
    headers: axum::http::HeaderMap,
    axum::extract::Query(selection): axum::extract::Query<crate::recognition::Selection>,
) -> Result<Json<Value>, ApiError> {
    let session_id = Uuid::parse_str(&id).map_err(|_| ApiError::not_found("unknown session"))?;
    let q = crate::query::search_term(selection.q.as_deref())?;
    let run = selection
        .select(&state, &headers, session_id, "analysis")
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
            "SELECT a.room_id, s.streamer_uid, s.live_start_ms, a.window_start_ms, a.window_end_ms,
                    a.provider, a.model, a.generated_at_ms, a.summary, a.highlights, a.topics,
                    a.keywords, a.danmaku_context_included, a.chat_tokens_used,a.id
             FROM ll_analysis_reports a JOIN ll_sessions s USING (session_id)
             JOIN ll_recognition_runs r ON r.id=a.run_id
             WHERE a.session_id=$1 AND a.run_id=$2 AND NOT r.withdrawn
               AND s.withdrawn_at_ms IS NULL AND NOT s.merge_empty
               AND a.window_end_ms>coalesce($3::bigint,0) AND a.window_start_ms<coalesce($4::bigint,9223372036854775807)
               AND ($5::text IS NULL OR strpos(lower(a.summary),lower($5))>0
                  OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(a.topics || a.keywords) AS tag
                             WHERE strpos(lower(tag),lower($5))>0)
                  OR EXISTS (SELECT 1 FROM jsonb_array_elements(a.highlights) AS h
                             WHERE strpos(lower(h->>'title'),lower($5))>0
                                OR strpos(lower(h->>'detail'),lower($5))>0))
             ORDER BY a.window_start_ms, a.generated_at_ms, a.id",
            &[&session_id, &run, &selection.from_ms, &selection.to_ms, &q],
        )
        .await?;
    let reports: Vec<Value> = rows
        .iter()
        .map(|row| {
            json!({
                "room_id": row.get::<_, String>(0),
                "streamer_uid": row.get::<_, String>(1),
                "live_start_ms": row.get::<_, i64>(2),
                "window_start_ms": row.get::<_, i64>(3),
                "window_end_ms": row.get::<_, i64>(4),
                "provider": row.get::<_, String>(5),
                "model": row.get::<_, String>(6),
                "generated_at_ms": row.get::<_, i64>(7),
                "summary": row.get::<_, String>(8),
                "highlights": row.get::<_, Value>(9),
                "topics": row.get::<_, Value>(10),
                "keywords": row.get::<_, Value>(11),
                "danmaku_context_included": row.get::<_, bool>(12),
                "report_id":row.get::<_,Uuid>(14),
                "chat_tokens_used": row.get::<_, i64>(13),
            })
        })
        .collect();
    Ok(Json(json!({
        "session_id": session_id,
        "reports": reports,
        "run_id":run,
    })))
}
