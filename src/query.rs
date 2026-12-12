//! 公开只读查询接口。
//!
//! 归档不再发布静态文件，前端直接查数据库。这里提供三个接口：
//!
//! - 场次列表：按主播/日期筛选，供首页目录
//! - 场次详情：元数据 + 各栏目事件计数
//! - 场次事件：按栏目过滤 + 游标分页
//!
//! 全部公开、只读、无需认证。当前不考虑防爬与限流，后续再加。

use crate::{ApiError, Archive};
use axum::{
    extract::{Path, Query, State},
    Json,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::sync::Arc;
use uuid::Uuid;

/// 每个栏目单次查询的硬上限。
///
/// 三个栏目各自独立计数：chat 最多 2000、gift 最多 2000、activity 最多 2000。
/// 触到上限时响应带 `truncated: true`，前端提示"仅显示前 N 条"。
const MAX_EVENTS_PER_CATEGORY: i64 = 2000;
/// 场次列表一次返回的上限。
const MAX_SESSIONS: i64 = 200;

/// 场次列表的查询参数。
#[derive(Debug, Deserialize)]
pub struct SessionListQuery {
    /// 主播名称子串，或精确 UID。
    pub streamer: Option<String>,
    /// 开播日期，`YYYY-MM-DD`（北京时间）。
    pub date: Option<String>,
    /// 返回条数上限，默认 50。
    pub limit: Option<i64>,
}

/// 场次事件列表的查询参数。
#[derive(Debug, Deserialize)]
pub struct EventListQuery {
    /// 栏目过滤：chat / gift / activity。缺省返回全部。
    pub category: Option<String>,
    /// 游标：上一页最后一条的 `<event_ts_ms>:<message_id>`。
    pub after: Option<String>,
    /// 本页条数，上限见 [`MAX_EVENTS_PER_CATEGORY`]。
    pub limit: Option<i64>,
}

#[derive(Debug, Serialize)]
pub struct SessionSummary {
    pub session_id: Uuid,
    pub streamer_uid: String,
    pub room_id: String,
    pub streamer_name: String,
    pub title: String,
    pub live_start_ms: i64,
    /// 最晚一条事件时间 +1ms。表示「录到这里」，不是「主播几点下播」。
    pub observed_until_ms: i64,
    /// 本场是否已确认结束（收到下播或切断）。
    ///
    /// 未结束时，下面的汇总统计都不该展示——数据还在增长。
    pub ended: bool,
    /// 下播时间，Unix 毫秒。来自 B 站服务端；缺失时为 null，不用本机时钟顶替。
    pub live_end_ms: Option<i64>,
    /// 下播时间的来源：preparing_send_time / cutoff，便于排查。
    pub end_source: Option<String>,
    /// 累计看过人数。仅 ended 为 true 时有效。
    pub watched: Option<i64>,
    /// 点赞总数（累计值）。仅 ended 为 true 时有效。
    pub likes: Option<i64>,
    pub event_count: i64,
}

#[derive(Debug, Serialize)]
pub struct SessionListResponse {
    pub sessions: Vec<SessionSummary>,
}

#[derive(Debug, Serialize)]
pub struct SessionDetailResponse {
    #[serde(flatten)]
    pub summary: SessionSummary,
    /// 各栏目的事件总数，键为 chat / gift / activity。
    pub event_counts: EventCounts,
}

#[derive(Debug, Default, Serialize)]
pub struct EventCounts {
    pub chat: i64,
    pub gift: i64,
    pub activity: i64,
}

#[derive(Debug, Serialize)]
pub struct EventListResponse {
    /// 完整的 DanmakuEvent，前端直接渲染。
    pub events: Vec<Value>,
    /// 下一页游标；`None` 表示没有更多。
    pub next: Option<String>,
    /// 当前栏目的事件总数（不受分页影响）。
    pub total: i64,
    /// 是否因为达到 2000 条硬上限而截断。
    pub truncated: bool,
}

/// 在线人数采样点。
#[derive(Debug, Serialize)]
pub struct OnlineSampleResponse {
    /// Unix 毫秒。借用同场次最近一条服务端事件的时间，不是本机时钟。
    pub at_ms: i64,
    pub online: i64,
    pub high_energy: i64,
}

#[derive(Debug, Serialize)]
pub struct OnlineSamplesResponse {
    pub session_id: Uuid,
    pub samples: Vec<OnlineSampleResponse>,
}

/// 一次标题/分区变更。
///
/// B 站没有为这类变更下发时间，因此只有发生顺序，没有时间戳。
#[derive(Debug, Serialize)]
pub struct RoomChangeResponse {
    pub seq: i32,
    pub title: String,
    pub area: Option<String>,
    pub parent_area: Option<String>,
    pub area_id: Option<i64>,
    pub parent_area_id: Option<i64>,
}

#[derive(Debug, Serialize)]
pub struct RoomChangesResponse {
    pub session_id: Uuid,
    pub changes: Vec<RoomChangeResponse>,
}

/// 把 `YYYY-MM-DD` 解析成北京时间当天的毫秒区间 `[start, end)`。
///
/// 不依赖数据库时区：直接按 UTC+8 偏移计算，避免服务器时区配置影响结果。
fn day_bounds_ms(day: &str) -> Option<(i64, i64)> {
    let mut parts = day.split('-');
    let year: i64 = parts.next()?.parse().ok()?;
    let month: i64 = parts.next()?.parse().ok()?;
    let day_of_month: i64 = parts.next()?.parse().ok()?;
    if parts.next().is_some() || !(1..=12).contains(&month) || !(1..=31).contains(&day_of_month) {
        return None;
    }
    // 以 1970-01-01 为基准计算天数（Howard Hinnant 的 days_from_civil）。
    let y = year - i64::from(month <= 2);
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = (month + 9) % 12;
    let doy = (153 * mp + 2) / 5 + day_of_month - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    let start = days * 86_400_000 - 8 * 3_600_000;
    Some((start, start + 86_400_000))
}

/// 解析游标 `<ts_ms>:<message_id>`。
///
/// message_id 里可能含冒号，所以只按第一个冒号切分。
fn parse_cursor(raw: &str) -> Option<(i64, String)> {
    let (ts, message_id) = raw.split_once(':')?;
    let ts: i64 = ts.parse().ok()?;
    (!message_id.is_empty()).then(|| (ts, message_id.to_string()))
}

async fn fetch_event_counts(
    db: &tokio_postgres::Client,
    session_id: Uuid,
) -> Result<EventCounts, ApiError> {
    let rows = db
        .query(
            "SELECT category, count(*) FROM ll_events WHERE session_id=$1 GROUP BY category",
            &[&session_id],
        )
        .await?;
    let mut counts = EventCounts::default();
    for row in rows {
        let category: String = row.get(0);
        let count: i64 = row.get(1);
        match category.as_str() {
            "chat" => counts.chat = count,
            "gift" => counts.gift = count,
            "activity" => counts.activity = count,
            _ => {}
        }
    }
    Ok(counts)
}

async fn fetch_summary(
    db: &tokio_postgres::Client,
    session_id: Uuid,
) -> Result<Option<SessionSummary>, ApiError> {
    let row = db
        .query_opt(
            "SELECT s.session_id, s.streamer_uid, s.room_id, s.streamer_name, s.title,
                    s.live_start_ms, s.observed_until_ms, s.ended, s.live_end_ms,
                    s.end_source, s.watched, s.likes,
                    (SELECT count(*) FROM ll_events e WHERE e.session_id=s.session_id) AS event_count
             FROM ll_sessions s WHERE s.session_id=$1",
            &[&session_id],
        )
        .await?;
    Ok(row.map(|row| SessionSummary {
        session_id: row.get(0),
        streamer_uid: row.get(1),
        room_id: row.get(2),
        streamer_name: row.get(3),
        title: row.get(4),
        live_start_ms: row.get(5),
        observed_until_ms: row.get(6),
        ended: row.get(7),
        live_end_ms: row.get(8),
        end_source: row.get(9),
        watched: row.get(10),
        likes: row.get(11),
        event_count: row.get(12),
    }))
}

/// `GET /api/v1/sessions`
pub async fn list_sessions(
    State(state): State<Arc<Archive>>,
    Query(query): Query<SessionListQuery>,
) -> Result<Json<SessionListResponse>, ApiError> {
    let limit = query.limit.unwrap_or(50).clamp(1, MAX_SESSIONS);
    let bounds = match query.date.as_deref() {
        Some(date) => Some(day_bounds_ms(date).ok_or_else(|| ApiError::invalid("invalid date"))?),
        None => None,
    };
    let streamer = query
        .streamer
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());

    let db = state.connect().await?;
    // 用 ($2 IS NULL OR ...) 的形式让同一条 SQL 覆盖有/无筛选。
    let (start, end) = bounds.unzip();
    let rows = db
        .query(
            "SELECT s.session_id, s.streamer_uid, s.room_id, s.streamer_name, s.title,
                    s.live_start_ms, s.observed_until_ms, s.ended, s.live_end_ms,
                    s.end_source, s.watched, s.likes,
                    (SELECT count(*) FROM ll_events e WHERE e.session_id=s.session_id) AS event_count
             FROM ll_sessions s
             WHERE ($1::text IS NULL OR s.streamer_uid = $1 OR s.streamer_name ILIKE '%' || $1 || '%')
               AND ($2::bigint IS NULL OR (s.live_start_ms >= $2 AND s.live_start_ms < $3))
             ORDER BY s.live_start_ms DESC, s.session_id
             LIMIT $4",
            &[&streamer, &start, &end, &limit],
        )
        .await?;
    let sessions = rows
        .into_iter()
        .map(|row| SessionSummary {
            session_id: row.get(0),
            streamer_uid: row.get(1),
            room_id: row.get(2),
            streamer_name: row.get(3),
            title: row.get(4),
            live_start_ms: row.get(5),
            observed_until_ms: row.get(6),
            ended: row.get(7),
            live_end_ms: row.get(8),
            end_source: row.get(9),
            watched: row.get(10),
            likes: row.get(11),
            event_count: row.get(12),
        })
        .collect();
    Ok(Json(SessionListResponse { sessions }))
}

/// `GET /api/v1/sessions/{id}`
pub async fn session_detail(
    State(state): State<Arc<Archive>>,
    Path(id): Path<String>,
) -> Result<Json<SessionDetailResponse>, ApiError> {
    let session_id = Uuid::parse_str(&id).map_err(|_| ApiError::not_found("unknown session"))?;
    let db = state.connect().await?;
    let summary = fetch_summary(&db, session_id)
        .await?
        .ok_or_else(|| ApiError::not_found("unknown session"))?;
    let event_counts = fetch_event_counts(&db, session_id).await?;
    Ok(Json(SessionDetailResponse {
        summary,
        event_counts,
    }))
}

/// `GET /api/v1/sessions/{id}/online`
///
/// 在线人数曲线。B 站的下发数据里没有时间字段，采样点的 `at_ms` 借用同场次
/// 最近一条服务端事件的时间，所以多节点采集的数据仍落在同一条时间轴上。
pub async fn session_online(
    State(state): State<Arc<Archive>>,
    Path(id): Path<String>,
) -> Result<Json<OnlineSamplesResponse>, ApiError> {
    let session_id = Uuid::parse_str(&id).map_err(|_| ApiError::not_found("unknown session"))?;
    let db = state.connect().await?;
    if fetch_summary(&db, session_id).await?.is_none() {
        return Err(ApiError::not_found("unknown session"));
    }
    let rows = db
        .query(
            "SELECT at_ms, online, high_energy FROM ll_online_samples
             WHERE session_id=$1 ORDER BY at_ms",
            &[&session_id],
        )
        .await?;
    let samples = rows
        .into_iter()
        .map(|row| OnlineSampleResponse {
            at_ms: row.get(0),
            online: row.get(1),
            high_energy: row.get(2),
        })
        .collect();
    Ok(Json(OnlineSamplesResponse {
        session_id,
        samples,
    }))
}

/// `GET /api/v1/sessions/{id}/room-changes`
///
/// 标题/分区变更记录。没有时间戳：B 站的 `ROOM_CHANGE` 里
/// `sub_session_key` 的 `sub_time` 是本场开播时间，不是变更时刻。
pub async fn session_room_changes(
    State(state): State<Arc<Archive>>,
    Path(id): Path<String>,
) -> Result<Json<RoomChangesResponse>, ApiError> {
    let session_id = Uuid::parse_str(&id).map_err(|_| ApiError::not_found("unknown session"))?;
    let db = state.connect().await?;
    if fetch_summary(&db, session_id).await?.is_none() {
        return Err(ApiError::not_found("unknown session"));
    }
    let rows = db
        .query(
            "SELECT seq, title, area, parent_area, area_id, parent_area_id
             FROM ll_room_changes WHERE session_id=$1 ORDER BY seq",
            &[&session_id],
        )
        .await?;
    let changes = rows
        .into_iter()
        .map(|row| RoomChangeResponse {
            seq: row.get(0),
            title: row.get(1),
            area: row.get(2),
            parent_area: row.get(3),
            area_id: row.get(4),
            parent_area_id: row.get(5),
        })
        .collect();
    Ok(Json(RoomChangesResponse {
        session_id,
        changes,
    }))
}

/// `GET /api/v1/sessions/{id}/events`
///
/// 游标分页：用 `(event_ts_ms, message_id)` 元组比较，避免 OFFSET 扫描。
/// 索引 `(session_id, category, event_ts_ms, message_id)` 直接支撑这个顺序。
pub async fn session_events(
    State(state): State<Arc<Archive>>,
    Path(id): Path<String>,
    Query(query): Query<EventListQuery>,
) -> Result<Json<EventListResponse>, ApiError> {
    let session_id = Uuid::parse_str(&id).map_err(|_| ApiError::not_found("unknown session"))?;
    let limit = query
        .limit
        .unwrap_or(MAX_EVENTS_PER_CATEGORY)
        .clamp(1, MAX_EVENTS_PER_CATEGORY);
    let category = match query.category.as_deref() {
        Some(category) => {
            if !matches!(category, "chat" | "gift" | "activity") {
                return Err(ApiError::invalid("invalid category"));
            }
            Some(category.to_string())
        }
        None => None,
    };
    let cursor = match query.after.as_deref() {
        Some(raw) => Some(parse_cursor(raw).ok_or_else(|| ApiError::invalid("invalid cursor"))?),
        None => None,
    };

    let db = state.connect().await?;
    if fetch_summary(&db, session_id).await?.is_none() {
        return Err(ApiError::not_found("unknown session"));
    }

    let total: i64 = db
        .query_one(
            "SELECT count(*) FROM ll_events
             WHERE session_id=$1 AND ($2::text IS NULL OR category=$2)",
            &[&session_id, &category],
        )
        .await?
        .get(0);

    let (cursor_ts, cursor_id) = match &cursor {
        Some((ts, id)) => (Some(*ts), Some(id.clone())),
        None => (None, None),
    };
    let rows = db
        .query(
            "SELECT payload, event_ts_ms, message_id FROM ll_events
             WHERE session_id=$1
               AND ($2::text IS NULL OR category=$2)
               AND ($3::bigint IS NULL OR (event_ts_ms, message_id) > ($3, $4))
             ORDER BY event_ts_ms, message_id
             LIMIT $5",
            &[&session_id, &category, &cursor_ts, &cursor_id, &limit],
        )
        .await?;

    let truncated = total > MAX_EVENTS_PER_CATEGORY;
    let mut events = Vec::with_capacity(rows.len());
    let mut next = None;
    for row in rows {
        let payload: Value = row.get(0);
        let ts: i64 = row.get(1);
        let message_id: String = row.get(2);
        next = Some(format!("{ts}:{message_id}"));
        events.push(payload);
    }
    // 本页取满才可能有下一页；否则说明已经到底。
    if events.len() < limit as usize {
        next = None;
    }
    Ok(Json(EventListResponse {
        events,
        next,
        total,
        truncated,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_beijing_day_bounds() {
        // 2026-12-13 00:00 +08:00 == 2026-12-12T16:00:00Z == 1797091200000
        let (start, end) = day_bounds_ms("2026-12-13").unwrap();
        assert_eq!(start, 1_797_091_200_000);
        assert_eq!(end - start, 86_400_000);
    }

    #[test]
    fn rejects_malformed_date() {
        for bad in ["", "2026-13-01", "2026-12", "2026-12-13-1", "abc"] {
            assert!(day_bounds_ms(bad).is_none(), "{bad}");
        }
    }

    #[test]
    fn parses_cursor_with_colon_in_id() {
        let (ts, id) = parse_cursor("1700000000000:abc:def").unwrap();
        assert_eq!(ts, 1_700_000_000_000);
        assert_eq!(id, "abc:def");
    }

    #[test]
    fn rejects_malformed_cursor() {
        for bad in ["", "abc:1", "1700000000000:", "1700000000000"] {
            assert!(parse_cursor(bad).is_none(), "{bad}");
        }
    }
}
