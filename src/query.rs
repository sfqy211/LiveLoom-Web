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
    response::IntoResponse,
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
    /// 精确主播 UID。主播名录里锁定某位主播、只取他自己的场次时用，
    /// 不会连带匹配名字里恰好包含这串数字的其他主播。
    pub uid: Option<String>,
    /// 开播日期，`YYYY-MM-DD`（北京时间）。
    pub date: Option<String>,
    /// 开播日期下界，`YYYY-MM-DD`（北京时间，含当天）。
    pub from: Option<String>,
    /// 开播日期上界，`YYYY-MM-DD`（北京时间，含当天）。
    pub to: Option<String>,
    /// 跳过前多少条，用于分页。只在总条数超出单页上限时有意义。
    pub offset: Option<i64>,
    /// 返回条数上限，默认 50。
    pub limit: Option<i64>,
}

/// 首页统计的查询参数。
#[derive(Debug, Deserialize)]
pub struct OverviewQuery {
    /// 时间跨度：`24h`（默认）/ `7d` / `30d`。
    pub range: Option<String>,
}

/// 首页曲线的跨度与桶宽。
///
/// 24 小时按小时分桶，7 天按 6 小时，30 天按天——保持每张图 28~30 个点，
/// 再多横轴就挤成一团，再少曲线就看不出形状。
struct WindowSpec {
    label: &'static str,
    span_ms: i64,
    bucket_ms: i64,
    /// 桶的数量。
    buckets: i64,
}

impl WindowSpec {
    fn parse(range: Option<&str>) -> Self {
        match range {
            Some("7d") => Self {
                label: "7d",
                span_ms: 7 * 86_400_000,
                bucket_ms: 6 * 3_600_000,
                buckets: 28,
            },
            Some("30d") => Self {
                label: "30d",
                span_ms: 30 * 86_400_000,
                bucket_ms: 86_400_000,
                buckets: 30,
            },
            // 默认 24 小时；非法值也退回这里，不把访客挡在报错页外面
            _ => Self {
                label: "24h",
                span_ms: 24 * 3_600_000,
                bucket_ms: 3_600_000,
                buckets: 24,
            },
        }
    }
}

/// 主播详情的查询参数。
#[derive(Debug, Deserialize)]
pub struct StreamerProfileQuery {
    /// 活跃度点阵要覆盖的天数，默认 365（和 GitHub 的贡献图一致）。
    pub days: Option<i64>,
}

/// 主播名录的查询参数。
#[derive(Debug, Deserialize)]
pub struct StreamerListQuery {
    /// 搜索词：主播名子串、精确 UID，或精确直播间号。
    pub q: Option<String>,
    /// 只看这个社团的主播。
    pub org: Option<String>,
    /// 只看这个分区的主播。
    pub division: Option<String>,
    /// `unclassified` 只看个人势/其他社团（没有社团）的主播。给了 `org` 时它没有意义。
    pub scope: Option<String>,
    /// 返回条数上限，默认 100。
    pub limit: Option<i64>,
}

#[derive(Debug, Deserialize)]
pub struct EventSearch {
    /// 搜索框使用 q，保留 author 和 keyword 的独立筛选语义。
    pub q: Option<String>,
    pub author: Option<String>,
    pub keyword: Option<String>,
}

impl EventSearch {
    fn terms(&self) -> Result<(Option<&str>, Option<&str>, Option<&str>), ApiError> {
        let author = self
            .author
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let keyword = self
            .keyword
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        if author.is_some_and(|s| s.len() > 512) || keyword.is_some_and(|s| s.len() > 1024) {
            return Err(ApiError::invalid("search term too long"));
        }
        Ok((author, keyword, search_term(self.q.as_deref())?))
    }
}

pub(crate) fn search_term(term: Option<&str>) -> Result<Option<&str>, ApiError> {
    let term = term.map(str::trim).filter(|s| !s.is_empty());
    if term.is_some_and(|s| s.len() > 1024 || s.contains('\0')) {
        return Err(ApiError::invalid("invalid search term"));
    }
    Ok(term)
}

// 热度和列表共用字面匹配规则，纯数字也按普通文本处理。
const EVENT_SEARCH: &str = "session_id=$1
    AND ($2::text IS NULL OR strpos(lower(username),lower($2))>0)
    AND ($3::text IS NULL OR strpos(lower(payload->>'content'),lower($3))>0)
    AND ($4::text IS NULL
         OR strpos(lower(username),lower($4))>0
         OR strpos(lower(payload->>'content'),lower($4))>0)";

/// 场次事件列表的查询参数。
#[derive(Debug, Deserialize)]
pub struct EventListQuery {
    #[serde(flatten)]
    pub search: EventSearch,
    /// 栏目过滤：chat / gift / activity。缺省返回全部。
    pub category: Option<String>,
    /// 游标：上一页最后一条的 `<event_ts_ms>:<message_id>`。
    pub after: Option<String>,
    pub before: Option<String>,
    /// 仅定位首屏，不改变统计和翻页边界。
    pub at_ms: Option<i64>,
    /// 筛选区间为左闭右开。
    pub from_ms: Option<i64>,
    pub to_ms: Option<i64>,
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
    /// 开播时的直播间封面（B 站 `user_cover`）。老数据没有封面时为 null。
    pub cover_url: Option<String>,
    pub event_count: i64,
}

#[derive(Debug, Serialize)]
pub struct SessionListResponse {
    pub sessions: Vec<SessionSummary>,
    /// 符合筛选条件的总场次数，不受 limit 影响，分页用它算总页数。
    pub total: i64,
}

/// 主播详情页需要的累计数字。
#[derive(Debug, Serialize)]
pub struct StreamerProfile {
    pub streamer_uid: String,
    pub streamer_name: String,
    pub room_id: String,
    /// 最近一场的标题。
    pub title: String,
    pub session_count: i64,
    pub event_count: i64,
    pub watched: i64,
    pub likes: i64,
    pub first_live_start_ms: i64,
    pub last_live_start_ms: i64,
    /// 还有场次在录制中。
    pub live: bool,
    /// 所属社团。null 表示「个人势/其他社团」。
    pub org: Option<String>,
    /// 所属分区。
    pub division: Option<String>,
    /// 主播头像。
    pub avatar_url: Option<String>,
}

/// 点阵图里的一天。只回有直播的日子，没有直播的日子由前端留空。
#[derive(Debug, Serialize)]
pub struct StreamerDay {
    /// 北京时间的日期，`YYYY-MM-DD`。
    pub day: String,
    /// 这一天开了几场。
    pub sessions: i64,
    /// 这一天收录了多少条事件。
    pub events: i64,
    /// 这一天累计看过人数。
    pub watched: i64,
}

#[derive(Debug, Serialize)]
pub struct StreamerProfileResponse {
    pub streamer: StreamerProfile,
    /// 点阵要覆盖的天数。
    pub days: i64,
    /// 点阵的第一天和最后一天（北京时间日期）。
    pub start_day: String,
    pub end_day: String,
    /// 有直播的日子，按日期升序。
    pub activity: Vec<StreamerDay>,
}

#[derive(Debug, Serialize)]
pub struct SessionDetailResponse {
    #[serde(flatten)]
    pub summary: SessionSummary,
    /// 各栏目的事件总数，键为 chat / gift / activity。
    pub event_counts: EventCounts,
    pub heat: Vec<HeatPoint>,
    pub subtitle_batches: i64,
    pub analysis_reports: i64,
    pub songs: Value,
    pub recognition_version: u8,
}

#[derive(Debug, Default, Serialize)]
pub struct EventCounts {
    pub chat: i64,
    pub gift: i64,
    pub activity: i64,
}

#[derive(Debug, Serialize)]
pub struct HeatPoint {
    pub category: String,
    /// 分钟内的第一条记录，用于定位。
    pub first_ms: i64,
    pub count: i64,
    pub chats: i64,
    pub entries: i64,
    pub likes: i64,
    pub spend_milli_yuan: i64,
}

#[derive(Debug, Serialize)]
pub struct EventListResponse {
    /// 完整的 DanmakuEvent，前端直接渲染。
    pub events: Vec<Value>,
    /// 下一页游标；`None` 表示没有更多。
    pub next: Option<String>,
    pub previous: Option<String>,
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

/// 首页的全量统计。数字全部来自数据库，没有推算值。
#[derive(Debug, Serialize, Deserialize)]
pub struct OverviewTotals {
    /// 归档里的场次总数。
    pub sessions: i64,
    /// 收录过的主播数（按 UID 去重）。
    pub streamers: i64,
    /// 全部事件条数。
    pub events: i64,
    /// 全部弹幕事件条数（只数 `danmaku`，不含进场与礼物）。
    pub chats: i64,
    /// 累计看过人数，只累加真的采到值的场次（缺失的场次不当作 0）。
    pub watched: i64,
    /// 累计点赞数，口径同 `watched`。
    pub likes: i64,
    /// 当前仍在录制中的场次数。
    pub live_sessions: i64,
    /// 当前仍在录制中的主播数。
    pub live_streamers: i64,
    /// 采到过观看人数的场次数，用于说明累计值的样本量。
    pub watched_sessions: i64,
    /// 最早一场的开播时间；归档为空时为 null。
    pub first_live_start_ms: Option<i64>,
}

/// 统计窗口里的一个小时。
#[derive(Debug, Serialize, Deserialize)]
pub struct OverviewBucket {
    /// 这一小时的起点，Unix 毫秒。
    pub at_ms: i64,
    /// 这一小时内的事件条数（全部栏目）。
    pub events: i64,
    /// 这一小时内的进场事件数。
    pub entries: i64,
    /// 这一小时内的弹幕数。
    pub chats: i64,
    /// 这一小时内的礼物相关事件数（gift / superChat / guard）。
    pub gifts: i64,
    /// 这一小时内在线人数采样的平均值；这一小时没有采样时为 null。
    ///
    /// 用平均值而不是最大值：一小时里开播/下播的波动很大，峰值会把「平时的规模」夸大。
    pub online_avg: Option<i64>,
    /// 这一小时内处于录制状态的场次数（开始了但还没结束）。
    pub active_sessions: i64,
}

/// 统计窗口：以最近一条事件为终点往回数若干小时。
#[derive(Debug, Serialize, Deserialize)]
pub struct OverviewWindow {
    /// 当前跨度：`24h` / `7d` / `30d`。前端据此高亮切换按钮。
    pub range: String,
    /// 每桶的宽度（毫秒）。24h 是一小时，7d 是六小时，30d 是一天。
    pub bucket_ms: i64,
    /// 跨度换算成小时（24 / 168 / 720），前端写「最近 N 小时」时用。
    pub hours: i64,
    pub start_ms: i64,
    pub end_ms: i64,
    /// 窗口内的事件总数。
    pub events: i64,
    /// 紧邻的前一个等长窗口里的事件总数，用来算变化。
    pub previous_events: i64,
    /// 窗口内事件最多的那一格；窗口里一条事件都没有时为 null。
    pub peak: Option<OverviewBucket>,
    pub buckets: Vec<OverviewBucket>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct OverviewResponse {
    pub totals: OverviewTotals,
    pub window: OverviewWindow,
}

/// 名录里的一位主播。会话数、事件数是这一位的累计值，其余字段取自最近一场。
#[derive(Debug, Serialize)]
pub struct StreamerSummary {
    pub streamer_uid: String,
    /// 最近一场用的名字：主播改名时以最新为准。
    pub streamer_name: String,
    /// 最近一场的直播间号。
    pub room_id: String,
    /// 最近一场的标题。
    pub title: String,
    pub session_count: i64,
    pub event_count: i64,
    pub first_live_start_ms: i64,
    pub last_live_start_ms: i64,
    /// 还有场次在录制中。
    pub live: bool,
    /// 所属社团。null 表示「个人势/其他社团」（不属于任何社团）。
    pub org: Option<String>,
    /// 所属分区。个人势/其他社团的主播也可以有分区。
    pub division: Option<String>,
    /// 主播头像。没有头像时为 null，前端用名字首字兜底。
    pub avatar_url: Option<String>,
    /// 最近一场的开播时间。在播时前端拿它算已播时长。
    pub latest_live_start_ms: i64,
    /// 在播时：最近一场开始到现在多久（毫秒）；不在播时为 null。
    /// 由服务端算一次，前端只在本地往上加秒，不需要轮询。
    pub live_elapsed_ms: Option<i64>,
    /// 最近一场的在线人数峰值（有采样才有）；卡片上的「在线」用。
    pub online_peak: Option<i64>,
    /// 累计观看人数（最近一场采到的）。
    pub watched: Option<i64>,
}

#[derive(Debug, Serialize)]
pub struct StreamerListResponse {
    pub streamers: Vec<StreamerSummary>,
}

/// 名录里出现过的社团与分区，供筛选器使用。
#[derive(Debug, Serialize)]
pub struct StreamerTaxonomy {
    /// 社团名与它下面用到的分区。
    pub orgs: Vec<OrgEntry>,
    /// 还没有归属（或归属被清空）的主播数，对应界面上的「个人势/其他社团」。
    pub unclassified: i64,
}

#[derive(Debug, Serialize)]
pub struct OrgEntry {
    pub name: String,
    pub divisions: Vec<String>,
    /// 这个社团下一共有多少位主播。
    pub streamers: i64,
}

/// 把 `YYYY-MM-DD` 解析成北京时间当天的毫秒区间 `[start, end)`。
///
/// 不依赖数据库时区：直接按 UTC+8 偏移计算，避免服务器时区配置影响结果。
pub(crate) fn day_bounds_ms(day: &str) -> Option<(i64, i64)> {
    let days = civil_days(day)?;
    let start = days * 86_400_000 - 8 * 3_600_000;
    Some((start, start + 86_400_000))
}

/// `YYYY-MM-DD` → 距 1970-01-01 的天数（Howard Hinnant 的 days_from_civil）。
pub(crate) fn civil_days(day: &str) -> Option<i64> {
    let mut parts = day.split('-');
    let year: i64 = parts.next()?.parse().ok()?;
    let month: i64 = parts.next()?.parse().ok()?;
    let day_of_month: i64 = parts.next()?.parse().ok()?;
    if parts.next().is_some() || !(1..=12).contains(&month) || !(1..=31).contains(&day_of_month) {
        return None;
    }
    let y = year - i64::from(month <= 2);
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = (month + 9) % 12;
    let doy = (153 * mp + 2) / 5 + day_of_month - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    Some(era * 146_097 + doe - 719_468)
}

/// 天数 → `YYYY-MM-DD`（civil_from_days，和 [`civil_days`] 互逆）。
pub(crate) fn day_from_civil_days(days: i64) -> String {
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day_of_month = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = y + i64::from(month <= 2);
    format!("{year:04}-{month:02}-{day_of_month:02}")
}

/// 毫秒时间戳 → 北京时间的日期字符串 `YYYY-MM-DD`。
pub(crate) fn beijing_day(ms: i64) -> String {
    // 先把时刻挪到「北京时间的墙上时间」，再按 UTC 日历取日期
    day_from_civil_days((ms + 8 * 3_600_000).div_euclid(86_400_000))
}

/// 服务器当前时间（Unix 毫秒）。只有「在播多久」这类要跟真实时间赛跑的
/// 计算才用它——归档时间轴上的判断一律用数据里的事件时间。
pub(crate) fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis() as i64)
        .unwrap_or(0)
}

/// 把列表查询里的日期条件解析成毫秒区间（闭区间 → 半开区间）。
///
/// `date` 是「就这一天」，`from` / `to` 是「从哪天到哪天」；给了 `date` 就以它为准。
/// 只给了一端时另一端放开，用 `i64` 极值表示「不设限」。
fn session_bounds(query: &SessionListQuery) -> Result<Option<(i64, i64)>, ApiError> {
    if let Some(date) = query.date.as_deref() {
        return Ok(Some(
            day_bounds_ms(date).ok_or_else(|| ApiError::invalid("invalid date"))?,
        ));
    }
    // 上界取「to 那天 24 点」，所以用 end
    let start = match query.from.as_deref() {
        Some(day) => Some(
            day_bounds_ms(day)
                .ok_or_else(|| ApiError::invalid("invalid from"))?
                .0,
        ),
        None => None,
    };
    let end = match query.to.as_deref() {
        Some(day) => Some(
            day_bounds_ms(day)
                .ok_or_else(|| ApiError::invalid("invalid to"))?
                .1,
        ),
        None => None,
    };
    if start.is_none() && end.is_none() {
        return Ok(None);
    }
    Ok(Some((start.unwrap_or(i64::MIN), end.unwrap_or(i64::MAX))))
}

/// 解析游标 `<ts_ms>:<message_id>`。
///
/// message_id 里可能含冒号，所以只按第一个冒号切分。
fn parse_cursor(raw: &str) -> Option<(i64, String)> {
    let (ts, message_id) = raw.split_once(':')?;
    let ts: i64 = ts.parse().ok()?;
    (!message_id.is_empty()).then(|| (ts, message_id.to_string()))
}

async fn fetch_event_heat(
    db: &tokio_postgres::Client,
    session_id: Uuid,
    search: &EventSearch,
) -> Result<(EventCounts, Vec<HeatPoint>), ApiError> {
    let (author, keyword, q) = search.terms()?;
    // 与消息金额胶囊口径一致。礼物和上舰是千分之一元单价，醒目留言直接记元。
    // like 是单次互动数量，likes 是累计快照，不能逐条相加。
    let rows = db
        .query(
            &format!("SELECT category, count(*), min(event_ts_ms) AS first_ms,
                count(*) FILTER (WHERE event_type='danmaku'),
                count(*) FILTER (WHERE event_type='entry'),
                sum(CASE WHEN event_type='like' THEN COALESCE((payload->>'count')::bigint,1)
                         ELSE 0 END)::bigint,
                sum(CASE
                    WHEN event_type='superChat' THEN COALESCE((payload->>'price')::numeric,0)*1000
                    WHEN event_type IN ('gift','guard') AND COALESCE(payload->>'coinType','') <> 'silver'
                        THEN COALESCE((payload->>'price')::numeric,0)*COALESCE((payload->>'count')::numeric,1)
                    ELSE 0 END)::bigint
             FROM ll_events WHERE {EVENT_SEARCH}
             GROUP BY category, event_ts_ms / 60000 ORDER BY first_ms"),
            &[&session_id, &author, &keyword, &q],
        )
        .await?;
    let mut counts = EventCounts::default();
    let mut heat = Vec::with_capacity(rows.len());
    for row in rows {
        let category: String = row.get(0);
        let count: i64 = row.get(1);
        match category.as_str() {
            "chat" => counts.chat += count,
            "gift" => counts.gift += count,
            "activity" => counts.activity += count,
            _ => continue,
        }
        heat.push(HeatPoint {
            category,
            first_ms: row.get(2),
            count,
            chats: row.get(3),
            entries: row.get(4),
            likes: row.get(5),
            spend_milli_yuan: row.get(6),
        });
    }
    Ok((counts, heat))
}

async fn fetch_summary(
    db: &tokio_postgres::Client,
    session_id: Uuid,
) -> Result<Option<SessionSummary>, ApiError> {
    let row = db
        .query_opt(
            "SELECT s.session_id, s.streamer_uid, s.room_id, s.streamer_name, s.title,
                    s.live_start_ms, s.observed_until_ms, s.ended, s.live_end_ms,
                    s.end_source, s.watched, s.likes, s.cover_url,
                    (SELECT count(*) FROM ll_events e WHERE e.session_id=s.session_id) AS event_count
             FROM ll_sessions s WHERE s.session_id=$1 AND s.withdrawn_at_ms IS NULL AND NOT s.merge_empty",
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
        cover_url: row.get(12),
        event_count: row.get(13),
    }))
}

/// `GET /api/v1/sessions`
///
/// 筛选：主播（名字子串 / 精确 UID / 精确 `uid` 参数）、单日（`date`）、
/// 日期区间（`from` / `to`，都在北京时间，闭区间）。响应里的 `total` 是
/// 不受 limit 影响的总条数，分页靠它算页数。
pub async fn list_sessions(
    State(state): State<Arc<Archive>>,
    Query(query): Query<SessionListQuery>,
) -> Result<Json<SessionListResponse>, ApiError> {
    let limit = query.limit.unwrap_or(50).clamp(1, MAX_SESSIONS);
    let offset = query.offset.unwrap_or(0).max(0);
    let bounds = session_bounds(&query)?;
    let streamer = query
        .streamer
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    let uid = query
        .uid
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());

    let db = state.connect().await?;
    let (start, end) = bounds.unzip();
    // 同一条 WHERE 既给列表用，也给总数用：条件必须完全一致，否则页数会算错。
    const FILTER: &str = "s.withdrawn_at_ms IS NULL AND NOT s.merge_empty
               AND ($1::text IS NULL OR s.streamer_uid = $1 OR s.streamer_name ILIKE '%' || $1 || '%')
               AND ($2::text IS NULL OR s.streamer_uid = $2)
               AND ($3::bigint IS NULL OR s.live_start_ms >= $3)
               AND ($4::bigint IS NULL OR s.live_start_ms < $4)";
    let total: i64 = db
        .query_one(
            &format!("SELECT count(*) FROM ll_sessions s WHERE {FILTER}"),
            &[&streamer, &uid, &start, &end],
        )
        .await?
        .get(0);
    let rows = db
        .query(
            &format!(
                "SELECT s.session_id, s.streamer_uid, s.room_id, s.streamer_name, s.title,
                        s.live_start_ms, s.observed_until_ms, s.ended, s.live_end_ms,
                        s.end_source, s.watched, s.likes, s.cover_url,
                        (SELECT count(*) FROM ll_events e WHERE e.session_id=s.session_id) AS event_count
                 FROM ll_sessions s
                 WHERE {FILTER}
                 ORDER BY s.live_start_ms DESC, s.session_id
                 LIMIT $5 OFFSET $6"
            ),
            &[&streamer, &uid, &start, &end, &limit, &offset],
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
            cover_url: row.get(12),
            event_count: row.get(13),
        })
        .collect();
    Ok(Json(SessionListResponse { sessions, total }))
}

/// `GET /api/v1/overview?range=24h|7d|30d`
///
/// 首页的全量统计：累计数字 + 一段时间的采集热度曲线。
///
/// 时间窗口的终点取库里最近一条事件的时间、向上取整到桶宽，而不是服务器时钟：
/// 归档停摆时曲线会是「最后活跃的那 24 小时」，而不是一整段空白。
pub async fn overview(
    State(state): State<Arc<Archive>>,
    Query(query): Query<OverviewQuery>,
) -> Result<impl IntoResponse, ApiError> {
    let spec = WindowSpec::parse(query.range.as_deref());
    let (response, source) = state.overview(spec.label).await?;
    Ok((
        [("cache-control", "no-store"), ("x-overview-cache", source)],
        Json(response),
    ))
}

pub(crate) async fn load_overview(
    state: &Archive,
    range_label: &str,
) -> Result<OverviewResponse, ApiError> {
    let spec = WindowSpec::parse(Some(range_label));
    let mut client = state.connect().await?;
    // 多条查询使用同一个快照，采集批次不能只出现在累计值或曲线的一边。
    let db = client
        .build_transaction()
        .isolation_level(tokio_postgres::IsolationLevel::RepeatableRead)
        .read_only(true)
        .start()
        .await?;
    let row = db
        .query_one(
            "SELECT s.*, h.events, h.chats, (SELECT max(hour_ms) FROM ll_overview_hours)
             FROM (
                 SELECT count(*), count(DISTINCT streamer_uid),
                        coalesce(sum(watched),0)::bigint, count(watched),
                        coalesce(sum(likes),0)::bigint,
                        count(*) FILTER (WHERE NOT ended),
                        count(DISTINCT streamer_uid) FILTER (WHERE NOT ended),
                        min(live_start_ms)
                 FROM ll_sessions WHERE withdrawn_at_ms IS NULL AND NOT merge_empty
             ) s CROSS JOIN (
                 SELECT coalesce(sum(events),0)::bigint AS events,
                        coalesce(sum(chats),0)::bigint AS chats
                 FROM ll_overview_hours JOIN ll_sessions USING (session_id)
                 WHERE withdrawn_at_ms IS NULL AND NOT merge_empty
             ) h",
            &[],
        )
        .await?;
    let totals = OverviewTotals {
        sessions: row.get(0),
        streamers: row.get(1),
        events: row.get(8),
        chats: row.get(9),
        watched: row.get(2),
        watched_sessions: row.get(3),
        likes: row.get(4),
        live_sessions: row.get(5),
        live_streamers: row.get(6),
        first_live_start_ms: row.get(7),
    };
    let last_event_ms: Option<i64> = row.get(10);

    let Some(last_event_ms) = last_event_ms else {
        db.commit().await?;
        return Ok(OverviewResponse {
            totals,
            window: OverviewWindow {
                range: spec.label.to_string(),
                bucket_ms: spec.bucket_ms,
                hours: spec.span_ms / 3_600_000,
                start_ms: 0,
                end_ms: 0,
                events: 0,
                previous_events: 0,
                peak: None,
                buckets: Vec::new(),
            },
        });
    };

    // 窗口终点：最近一条事件所在桶的下一格整点，让最后一段是完整的一桶。
    let end_ms = (last_event_ms / spec.bucket_ms + 1) * spec.bucket_ms;
    let start_ms = end_ms - spec.buckets * spec.bucket_ms;

    // 三种跨度都按整小时对齐。上一周期只需要合计，归入 -1 桶。
    let event_rows = db
        .query(
            "SELECT CASE WHEN hour_ms < $1 THEN -1 ELSE (hour_ms - $1) / $2 END AS bucket,
                    sum(events)::bigint, sum(entries)::bigint, sum(chats)::bigint, sum(gifts)::bigint
             FROM ll_overview_hours JOIN ll_sessions USING (session_id)
             WHERE withdrawn_at_ms IS NULL AND NOT merge_empty AND hour_ms >= $3 AND hour_ms < $4
             GROUP BY bucket",
            &[&start_ms, &spec.bucket_ms, &(start_ms - spec.span_ms), &end_ms],
        )
        .await?;
    let mut previous_events = 0;
    let len = spec.buckets as usize;
    let mut events_per_bucket = vec![0i64; len];
    let mut entries_per_bucket = vec![0i64; len];
    let mut chats_per_bucket = vec![0i64; len];
    let mut gifts_per_bucket = vec![0i64; len];
    for row in event_rows {
        let bucket: i64 = row.get(0);
        if bucket == -1 {
            previous_events = row.get(1);
        } else if let Some(index) = usize::try_from(bucket).ok().filter(|index| *index < len) {
            events_per_bucket[index] = row.get(1);
            entries_per_bucket[index] = row.get(2);
            chats_per_bucket[index] = row.get(3);
            gifts_per_bucket[index] = row.get(4);
        }
    }

    // 每桶的平均在线人数。采样点的时间来自 B 站服务端事件，和事件在同一根时间轴上。
    let online_rows = db
        .query(
            // avg(bigint) 在 PostgreSQL 里是 numeric，tokio-postgres 不能直接读成 f64；
            // 显式转成 double precision，前端拿到的是一个整数人数。
            "SELECT ((o.at_ms - $1) / $2)::bigint AS bucket, avg(o.online)::float8
             FROM ll_online_samples o
             JOIN ll_sessions s ON s.session_id = o.session_id
             WHERE s.withdrawn_at_ms IS NULL AND NOT s.merge_empty
               AND o.at_ms >= $1 AND o.at_ms < $3
             GROUP BY bucket",
            &[&start_ms, &spec.bucket_ms, &end_ms],
        )
        .await?;
    let mut online_per_bucket: Vec<Option<i64>> = vec![None; len];
    for row in online_rows {
        let bucket: i64 = row.get(0);
        let average: f64 = row.get(1);
        if let Some(index) = usize::try_from(bucket).ok().filter(|index| *index < len) {
            online_per_bucket[index] = Some(average.round() as i64);
        }
    }

    // 每桶里处于「已开播、还没结束」状态的场次数。
    let session_rows = db
        .query(
            "SELECT live_start_ms, coalesce(live_end_ms, observed_until_ms)
             FROM ll_sessions
             WHERE withdrawn_at_ms IS NULL AND NOT merge_empty
               AND live_start_ms < $2 AND coalesce(live_end_ms, observed_until_ms) > $1",
            &[&start_ms, &end_ms],
        )
        .await?;
    db.commit().await?;
    let spans: Vec<(i64, i64)> = session_rows
        .iter()
        .map(|row| (row.get(0), row.get(1)))
        .collect();

    let mut buckets = Vec::with_capacity(len);
    let mut peak: Option<OverviewBucket> = None;
    for index in 0..spec.buckets {
        let bucket_start = start_ms + index * spec.bucket_ms;
        let bucket_end = bucket_start + spec.bucket_ms;
        let active = spans
            .iter()
            .filter(|(start, end)| *start < bucket_end && *end > bucket_start)
            .count() as i64;
        let bucket = OverviewBucket {
            at_ms: bucket_start,
            events: events_per_bucket[index as usize],
            entries: entries_per_bucket[index as usize],
            chats: chats_per_bucket[index as usize],
            gifts: gifts_per_bucket[index as usize],
            online_avg: online_per_bucket[index as usize],
            active_sessions: active,
        };
        if bucket.events > 0 && peak.as_ref().is_none_or(|best| bucket.events > best.events) {
            peak = Some(OverviewBucket {
                at_ms: bucket.at_ms,
                events: bucket.events,
                entries: bucket.entries,
                chats: bucket.chats,
                gifts: bucket.gifts,
                online_avg: bucket.online_avg,
                active_sessions: bucket.active_sessions,
            });
        }
        buckets.push(bucket);
    }

    let window_events: i64 = events_per_bucket.iter().sum();

    Ok(OverviewResponse {
        totals,
        window: OverviewWindow {
            range: spec.label.to_string(),
            bucket_ms: spec.bucket_ms,
            hours: spec.span_ms / 3_600_000,
            start_ms,
            end_ms,
            events: window_events,
            previous_events,
            peak,
            buckets,
        },
    })
}

/// 主播名的拼音检索键。
///
/// 把名字里的每个汉字转成全拼（如「鱼鸽鸽」→ `yugege`）与首字母串（`ygg`），
/// 英文/数字原样保留并小写。存成一列后可以走 `ILIKE '%' || lower(q) || '%'`，
/// 这样输入 `y` 就能同时命中「鱼鸽鸽」「莱妮娅_Rynia」（英文名）与所有拼音里带 y 的名字。
pub(crate) fn pinyin_key(name: &str) -> String {
    use pinyin::ToPinyin;
    let mut full = String::new();
    let mut initials = String::new();
    for ch in name.chars() {
        if let Some(py) = ch.to_pinyin() {
            let plain = py.plain();
            full.push_str(plain);
            initials.push_str(&plain[..1]);
        } else if ch.is_ascii_alphanumeric() {
            let lower = ch.to_ascii_lowercase();
            full.push(lower);
            initials.push(lower);
        }
    }
    // 两段用空格隔开：搜索「ygg」只该命中原名首字母串，不该跨段拼出假匹配
    format!("{full} {initials}")
}

/// 搜索词命中的主播 UID 集合。
///
/// 只在「唯一主播」这一层做匹配（几十到几千行，不随场次数量增长）：
/// - 主播 UID 或房间号精确匹配；
/// - 主播名子串（不区分大小写）；
/// - 主播名拼音的全拼 / 首字母子串（`pinyin_key`），输入任意一个拼音字母都能命中。
///
/// 返回 `None` 表示没有搜索词（不过滤）。
async fn match_streamer_uids(
    db: &tokio_postgres::Client,
    keyword: Option<&str>,
    include_withdrawn: bool,
) -> Result<Option<Vec<String>>, ApiError> {
    let Some(keyword) = keyword else {
        return Ok(None);
    };
    let lowered = keyword.to_lowercase();
    let rows = db
        .query(
            "SELECT s.streamer_uid,
                    (array_agg(s.streamer_name ORDER BY s.live_start_ms DESC))[1],
                    (array_agg(s.room_id ORDER BY s.live_start_ms DESC))[1]
             FROM ll_sessions s
             WHERE $1::boolean OR s.withdrawn_at_ms IS NULL AND NOT s.merge_empty
             GROUP BY s.streamer_uid",
            &[&include_withdrawn],
        )
        .await?;
    let mut matched = Vec::new();
    for row in rows {
        let uid: String = row.get(0);
        let name: String = row.get(1);
        let room_id: String = row.get(2);
        let pinyin = pinyin_key(&name);
        if uid == keyword
            || room_id == keyword
            || name.to_lowercase().contains(&lowered)
            || pinyin.contains(&lowered)
        {
            matched.push(uid);
        }
    }
    Ok(Some(matched))
}

/// `GET /api/v1/streamers`
///
/// 主播名录。一位主播一行，统计他有多少场、多少事件，其余字段取最近一场的。
/// 搜索词 `q` 同时匹配主播名子串、主播名拼音（全拼或首字母）、精确 UID 与精确直播间号。
pub async fn list_streamers(
    State(state): State<Arc<Archive>>,
    Query(query): Query<StreamerListQuery>,
) -> Result<Json<StreamerListResponse>, ApiError> {
    streamer_directory(&state, query, false).await
}

/// 管理员还需要找到全部场次均已撤回的主播，以便恢复。仅在会话中间件后注册。
pub async fn admin_list_streamers(
    State(state): State<Arc<Archive>>,
    Query(query): Query<StreamerListQuery>,
) -> Result<impl IntoResponse, ApiError> {
    let directory = streamer_directory(&state, query, true).await?;
    Ok(([("cache-control", "no-store")], directory))
}

async fn streamer_directory(
    state: &Archive,
    query: StreamerListQuery,
    include_withdrawn: bool,
) -> Result<Json<StreamerListResponse>, ApiError> {
    const MAX_STREAMERS: i64 = 500;
    let limit = query.limit.unwrap_or(100).clamp(1, MAX_STREAMERS);
    let keyword = query
        .q
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());

    let org = query
        .org
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    let division = query
        .division
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    // 「个人势/其他社团」是一种显式的筛选：只看没有社团的主播。
    // 它和 org 互斥——同时给了就按 org 走，org 更具体。
    let unclassified = query.scope.as_deref() == Some("unclassified") && org.is_none();

    let db = state.connect().await?;

    // 搜索词先在「唯一主播」这一层解析成命中的 UID 列表（含拼音匹配），
    // 再拿 UID 列表去收窄场次——不在上千万条事件或几十万条场次上逐行算拼音。
    let matched_uids = match_streamer_uids(&db, keyword, include_withdrawn).await?;
    if matched_uids.as_ref().is_some_and(Vec::is_empty) {
        return Ok(Json(StreamerListResponse {
            streamers: Vec::new(),
        }));
    }

    // 先按 UID 收窄场次，再按主播汇总；名字、房间号取最近一场的。
    // 归属从 ll_streamer_profiles 左连接：没有记录的主播就是「个人势/其他社团」。
    let rows = db
        .query(
            "SELECT s.streamer_uid,
                    (array_agg(s.streamer_name ORDER BY s.live_start_ms DESC))[1],
                    (array_agg(s.room_id ORDER BY s.live_start_ms DESC))[1],
                    (array_agg(s.title ORDER BY s.live_start_ms DESC))[1],
                    count(*),
                    sum(s.event_count)::bigint,
                    min(s.live_start_ms),
                    max(s.live_start_ms),
                    bool_or(NOT s.ended),
                    p.org,
                    p.division,
                    p.avatar_url,
                    max(s.live_start_ms),
                    (array_agg(s.watched ORDER BY s.live_start_ms DESC))[1],
                    (SELECT coalesce(max(o.online), 0) FROM ll_online_samples o
                     WHERE o.session_id = (SELECT session_id FROM ll_sessions
                                           WHERE streamer_uid = s.streamer_uid
                                             AND ($6::boolean OR withdrawn_at_ms IS NULL AND NOT merge_empty)
                                           ORDER BY live_start_ms DESC LIMIT 1))
             FROM (
                 SELECT s.*,
                        (SELECT coalesce(sum(h.events), 0)::bigint
                         FROM ll_overview_hours h WHERE h.session_id = s.session_id) AS event_count
                 FROM ll_sessions s
                 WHERE ($6::boolean OR s.withdrawn_at_ms IS NULL AND NOT s.merge_empty)
                   AND ($1::text[] IS NULL OR s.streamer_uid = ANY($1::text[]))
             ) s
             LEFT JOIN ll_streamer_profiles p ON p.streamer_uid = s.streamer_uid
             GROUP BY s.streamer_uid, p.org, p.division, p.avatar_url
             HAVING ($2::text IS NULL OR p.org = $2)
                AND ($3::text IS NULL OR p.division = $3)
                AND (NOT $4::boolean OR p.org IS NULL OR btrim(p.org) = '')
             ORDER BY max(s.live_start_ms) DESC, s.streamer_uid
             LIMIT $5",
            &[&matched_uids, &org, &division, &unclassified, &limit, &include_withdrawn],
        )
        .await?;
    let streamers = rows
        .into_iter()
        .map(|row| StreamerSummary {
            streamer_uid: row.get(0),
            streamer_name: row.get(1),
            room_id: row.get(2),
            title: row.get(3),
            session_count: row.get(4),
            event_count: row.get(5),
            first_live_start_ms: row.get(6),
            last_live_start_ms: row.get(7),
            live: row.get(8),
            org: normalize_label(row.get(9)),
            division: normalize_label(row.get(10)),
            avatar_url: row.get(11),
            latest_live_start_ms: row.get(12),
            // 在播的场次：从开播到现在多久。不在播就是 null——前端据此决定
            // 显示「开播时长」还是「距上次直播」。
            live_elapsed_ms: if row.get::<_, bool>(8) {
                Some((now_ms() - row.get::<_, i64>(12)).max(0))
            } else {
                None
            },
            online_peak: row.get(14),
            watched: row.get(13),
        })
        .collect();
    Ok(Json(StreamerListResponse { streamers }))
}

/// 空串和只有空白都当作「没有填写」，统一输出 null，前端只需要判断 null。
pub(crate) fn normalize_label(value: Option<String>) -> Option<String> {
    value
        .map(|text| text.trim().to_string())
        .filter(|text| !text.is_empty())
}

/// `GET /api/v1/streamers/taxonomy`
///
/// 名录里出现过的社团与分区。只列出「真的有主播」的组合：
/// 筛选项里出现一个点了之后空无一人的社团，比没有这个选项更糟。
pub async fn streamer_taxonomy(
    State(state): State<Arc<Archive>>,
) -> Result<Json<StreamerTaxonomy>, ApiError> {
    let db = state.connect().await?;
    let rows = db
        .query(
            "SELECT p.org, p.division, count(DISTINCT s.streamer_uid)
             FROM ll_sessions s
             LEFT JOIN ll_streamer_profiles p ON p.streamer_uid = s.streamer_uid
             WHERE s.withdrawn_at_ms IS NULL AND NOT s.merge_empty
             GROUP BY p.org, p.division
             ORDER BY p.org NULLS LAST, p.division NULLS LAST",
            &[],
        )
        .await?;

    let mut orgs: Vec<OrgEntry> = Vec::new();
    let mut unclassified = 0_i64;
    for row in rows {
        let org: Option<String> = normalize_label(row.get(0));
        let division: Option<String> = normalize_label(row.get(1));
        let count: i64 = row.get(2);
        match org {
            Some(name) => match orgs.iter_mut().find(|entry| entry.name == name) {
                Some(entry) => {
                    entry.streamers += count;
                    if let Some(division) = division {
                        if !entry.divisions.contains(&division) {
                            entry.divisions.push(division);
                        }
                    }
                }
                None => orgs.push(OrgEntry {
                    name,
                    divisions: division.into_iter().collect(),
                    streamers: count,
                }),
            },
            None => unclassified += count,
        }
    }
    for entry in &mut orgs {
        entry.divisions.sort();
    }
    orgs.sort_by(|a, b| a.name.cmp(&b.name));

    Ok(Json(StreamerTaxonomy { orgs, unclassified }))
}

/// `GET /api/v1/streamers/{uid}`
///
/// 主播详情：累计数字 + 按北京时间分日的直播活跃度。
///
/// 点阵只回有直播的日子，没有直播的日子由前端留空——365 天里绝大多数天都是空的，
/// 把空日子也塞进响应只是让载荷大 30 倍。
pub async fn streamer_profile(
    State(state): State<Arc<Archive>>,
    Path(uid): Path<String>,
    Query(query): Query<StreamerProfileQuery>,
) -> Result<Json<StreamerProfileResponse>, ApiError> {
    // 366 的上限和 GitHub 贡献图一致：一年加一个闰日
    let days = query.days.unwrap_or(365).clamp(1, 366);
    let uid = uid.trim();
    if uid.is_empty() {
        return Err(ApiError::not_found("unknown streamer"));
    }

    let db = state.connect().await?;
    let row = db
        .query_opt(
            "SELECT (array_agg(s.streamer_name ORDER BY s.live_start_ms DESC))[1],
                    (array_agg(s.room_id ORDER BY s.live_start_ms DESC))[1],
                    (array_agg(s.title ORDER BY s.live_start_ms DESC))[1],
                    count(*),
                    (SELECT count(*) FROM ll_events e
                     WHERE e.session_id IN (
                         SELECT session_id FROM ll_sessions
                         WHERE streamer_uid=$1 AND withdrawn_at_ms IS NULL AND NOT merge_empty
                     ))::bigint,
                    coalesce(sum(s.watched),0)::bigint,
                    coalesce(sum(s.likes),0)::bigint,
                    min(s.live_start_ms),
                    max(s.live_start_ms),
                    bool_or(NOT s.ended),
                    max(p.org),
                    max(p.division),
                    max(p.avatar_url)
             FROM ll_sessions s
             LEFT JOIN ll_streamer_profiles p ON p.streamer_uid = s.streamer_uid
             WHERE s.streamer_uid=$1 AND s.withdrawn_at_ms IS NULL AND NOT s.merge_empty",
            &[&uid],
        )
        .await?;
    // 聚合查询永远返回一行（没有匹配时各列是 NULL），所以「不存在」要靠 count 判断，
    // 不能靠 query_opt 是不是 None。
    let row = match row {
        Some(row) if row.get::<_, i64>(3) > 0 => row,
        _ => return Err(ApiError::not_found("unknown streamer")),
    };
    let last_live_start_ms: i64 = row.get(8);
    let streamer = StreamerProfile {
        streamer_uid: uid.to_string(),
        streamer_name: row.get(0),
        room_id: row.get(1),
        title: row.get(2),
        session_count: row.get(3),
        event_count: row.get(4),
        watched: row.get(5),
        likes: row.get(6),
        first_live_start_ms: row.get(7),
        last_live_start_ms,
        live: row.get(9),
        org: normalize_label(row.get(10)),
        division: normalize_label(row.get(11)),
        avatar_url: row.get(12),
    };

    // 点阵的右端锚在「最后一场开播那天」，不是服务器今天：归档停更时
    // 点阵不会变成一整块空白，访客看到的始终是这个主播真实活跃过的那段时间。
    let end_day = beijing_day(last_live_start_ms);
    let end_days = civil_days(&end_day).ok_or_else(ApiError::unavailable)?;
    let start_day = day_from_civil_days(end_days - (days - 1));
    let (start_ms, _) = day_bounds_ms(&start_day).ok_or_else(ApiError::unavailable)?;
    let (_, end_ms) = day_bounds_ms(&end_day).ok_or_else(ApiError::unavailable)?;

    // 按北京时间分日聚合。时区偏移写死在 SQL 里，和 day_bounds_ms 是同一个 +08:00。
    let rows = db
        .query(
            "SELECT to_char(to_timestamp((live_start_ms + 28800000) / 1000.0) AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
                    count(*),
                    coalesce(sum((SELECT count(*) FROM ll_events e WHERE e.session_id=s.session_id)),0)::bigint,
                    coalesce(sum(watched),0)::bigint
             FROM ll_sessions s
             WHERE streamer_uid=$1 AND withdrawn_at_ms IS NULL AND NOT merge_empty
               AND live_start_ms >= $2 AND live_start_ms < $3
             GROUP BY day
             ORDER BY day",
            &[&uid, &start_ms, &end_ms],
        )
        .await?;
    let activity = rows
        .into_iter()
        .map(|row| StreamerDay {
            day: row.get(0),
            sessions: row.get(1),
            events: row.get(2),
            watched: row.get(3),
        })
        .collect();

    Ok(Json(StreamerProfileResponse {
        streamer,
        days,
        start_day,
        end_day,
        activity,
    }))
}

/// `GET /api/v1/sessions/{id}`
pub async fn session_detail(
    State(state): State<Arc<Archive>>,
    Path(id): Path<String>,
    Query(search): Query<EventSearch>,
) -> Result<Json<SessionDetailResponse>, ApiError> {
    let session_id = Uuid::parse_str(&id).map_err(|_| ApiError::not_found("unknown session"))?;
    let db = state.connect().await?;
    let mut summary = fetch_summary(&db, session_id)
        .await?
        .ok_or_else(|| ApiError::not_found("unknown session"))?;
    let (event_counts, heat) = fetch_event_heat(&db, session_id, &search).await?;
    summary.event_count = event_counts.chat + event_counts.gift + event_counts.activity;
    let versions = crate::recognition::list(&*db, session_id).await?;
    let count = |kind: &str| {
        versions
            .iter()
            .filter(|r| r.kind == kind)
            .map(|r| r.count)
            .sum()
    };
    let songs = crate::songs::consensus(&*db, session_id, None).await?;
    Ok(Json(SessionDetailResponse {
        summary,
        event_counts,
        heat,
        subtitle_batches: count("subtitle"),
        analysis_reports: count("analysis"),
        songs: Value::Array(crate::songs::with_identification(&*db, &songs).await?),
        recognition_version: 1,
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
    if [
        query.before.is_some(),
        query.after.is_some(),
        query.at_ms.is_some(),
    ]
    .into_iter()
    .filter(|set| *set)
    .count()
        > 1
        || matches!((query.from_ms, query.to_ms), (Some(a), Some(b)) if a >= b)
    {
        return Err(ApiError::invalid("invalid event window"));
    }
    let cursor = query
        .before
        .as_deref()
        .or(query.after.as_deref())
        .map(|raw| parse_cursor(raw).ok_or_else(|| ApiError::invalid("invalid cursor")))
        .transpose()?;
    let (author, keyword, q) = query.search.terms()?;
    let db = state.connect().await?;
    if fetch_summary(&db, session_id).await?.is_none() {
        return Err(ApiError::not_found("unknown session"));
    }

    let filter = format!(
        "{EVENT_SEARCH}
        AND ($5::text IS NULL OR category=$5)
        AND ($6::bigint IS NULL OR event_ts_ms >= $6)
        AND ($7::bigint IS NULL OR event_ts_ms < $7)"
    );
    let params: &[&(dyn tokio_postgres::types::ToSql + Sync)] = &[
        &session_id,
        &author,
        &keyword,
        &q,
        &category,
        &query.from_ms,
        &query.to_ms,
    ];
    let total: i64 = db
        .query_one(
            &format!("SELECT count(*) FROM ll_events WHERE {filter}"),
            params,
        )
        .await?
        .get(0);

    // 定位时预取一段上文。向前翻页先倒序取相邻记录，再还原时间顺序。
    let select = format!("SELECT payload, event_ts_ms, message_id FROM ll_events WHERE {filter}");
    let mut rows = Vec::new();
    let mut has_earlier = false;
    if query.before.is_some() || query.at_ms.is_some() {
        let context = if query.before.is_some() {
            limit
        } else {
            limit / 2
        };
        let earlier_limit = context + 1;
        let mut args = params.to_vec();
        let condition = if let Some((time, id)) = &cursor {
            args.extend_from_slice(&[time, id, &earlier_limit]);
            "(event_ts_ms, message_id) < ($8, $9) ORDER BY event_ts_ms DESC, message_id DESC LIMIT $10"
        } else {
            args.extend_from_slice(&[&query.at_ms, &earlier_limit]);
            "event_ts_ms < $8 ORDER BY event_ts_ms DESC, message_id DESC LIMIT $9"
        };
        rows = db
            .query(&format!("{select} AND {condition}"), &args)
            .await?;
        has_earlier = rows.len() > context as usize;
        if has_earlier {
            rows.pop();
        }
        rows.reverse();
    }

    if query.before.is_none() {
        let remaining = limit - rows.len() as i64;
        let mut args = params.to_vec();
        let condition = if let Some((time, id)) = &cursor {
            args.extend_from_slice(&[time, id, &remaining]);
            "(event_ts_ms, message_id) > ($8, $9) ORDER BY event_ts_ms, message_id LIMIT $10"
        } else {
            args.extend_from_slice(&[&query.at_ms, &remaining]);
            "($8::bigint IS NULL OR event_ts_ms >= $8) ORDER BY event_ts_ms, message_id LIMIT $9"
        };
        rows.extend(
            db.query(&format!("{select} AND {condition}"), &args)
                .await?,
        );
    }

    let truncated = total > MAX_EVENTS_PER_CATEGORY;
    let previous = if has_earlier {
        rows.first()
            .map(|row| format!("{}:{}", row.get::<_, i64>(1), row.get::<_, String>(2)))
    } else {
        None
    };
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
    if query.before.is_none() && events.len() < limit as usize {
        next = None;
    }
    Ok(Json(EventListResponse {
        events,
        previous,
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

    #[test]
    fn pinyin_key_contains_full_pinyin_and_initials() {
        let key = pinyin_key("鱼鸽鸽");
        assert!(key.contains("yugege"), "{key}");
        assert!(key.contains("ygg"), "{key}");
    }

    #[test]
    fn pinyin_key_keeps_ascii_and_ignores_symbols() {
        let key = pinyin_key("-菫時-");
        assert!(key.contains("jin"), "{key}");
        assert!(key.contains("shi"), "{key}");
        assert!(!key.contains('-'), "{key}");
        let mixed = pinyin_key("莱妮娅_Rynia");
        assert!(mixed.contains("rynia"), "{mixed}");
        assert!(mixed.contains("lainiya"), "{mixed}");
    }

    #[test]
    fn pinyin_key_matches_single_letter_query() {
        assert!(pinyin_key("鱼鸽鸽").contains("y"));
        assert!(pinyin_key("阿梓从小就很可爱").contains("a"));
    }
}

/// 管理端的场次列表。
///
/// 和公开列表的区别只有两点：**包含已撤回的场次**、并且带 `withdrawn` 标志，
/// 让管理员能看到自己刚撤回了什么、可以点恢复。筛选口径保持一致（主播 / 日期）。
#[derive(Debug, Serialize)]
pub struct AdminSessionSummary {
    #[serde(flatten)]
    pub summary: SessionSummary,
    /// 撤回时间；null 表示正常可见。
    pub withdrawn_at_ms: Option<i64>,
    pub merge_empty: bool,
}

#[derive(Debug, Serialize)]
pub struct AdminSessionListResponse {
    pub sessions: Vec<AdminSessionSummary>,
    /// 符合筛选的总场次数（含已撤回）。
    pub total: i64,
    /// 其中已撤回的场次数，界面上单独提示。
    pub withdrawn: i64,
}

/// `GET /api/v1/admin/sessions`
pub async fn admin_list_sessions(
    State(state): State<Arc<Archive>>,
    Query(query): Query<SessionListQuery>,
) -> Result<Json<AdminSessionListResponse>, ApiError> {
    let limit = query.limit.unwrap_or(50).clamp(1, MAX_SESSIONS);
    let offset = query.offset.unwrap_or(0).max(0);
    let streamer = query
        .streamer
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    let uid = query
        .uid
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    let bounds = session_bounds(&query)?;
    let (start, end) = bounds.unzip();

    let db = state.connect().await?;
    // 管理端不按 withdrawn 过滤：撤回的场次正是要在这里看见并恢复的东西。
    const FILTER: &str =
        "($1::text IS NULL OR s.streamer_uid = $1 OR s.streamer_name ILIKE '%' || $1 || '%')
               AND ($2::text IS NULL OR s.streamer_uid = $2)
               AND ($3::bigint IS NULL OR s.live_start_ms >= $3)
               AND ($4::bigint IS NULL OR s.live_start_ms < $4)";
    let counts = db
        .query_one(
            &format!(
                "SELECT count(*), count(*) FILTER (WHERE s.withdrawn_at_ms IS NOT NULL)
                 FROM ll_sessions s WHERE {FILTER}"
            ),
            &[&streamer, &uid, &start, &end],
        )
        .await?;
    let rows = db
        .query(
            &format!(
                "SELECT s.session_id, s.streamer_uid, s.room_id, s.streamer_name, s.title,
                        s.live_start_ms, s.observed_until_ms, s.ended, s.live_end_ms,
                        s.end_source, s.watched, s.likes, s.cover_url,
                        (SELECT coalesce(sum(h.events), 0)::bigint
                         FROM ll_overview_hours h WHERE h.session_id = s.session_id) AS event_count,
                        s.withdrawn_at_ms, s.merge_empty
                 FROM ll_sessions s
                 WHERE {FILTER}
                 ORDER BY s.live_start_ms DESC, s.session_id
                 LIMIT $5 OFFSET $6"
            ),
            &[&streamer, &uid, &start, &end, &limit, &offset],
        )
        .await?;
    let sessions = rows
        .into_iter()
        .map(|row| AdminSessionSummary {
            summary: SessionSummary {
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
                cover_url: row.get(12),
                event_count: row.get(13),
            },
            withdrawn_at_ms: row.get(14),
            merge_empty: row.get(15),
        })
        .collect();
    Ok(Json(AdminSessionListResponse {
        sessions,
        total: counts.get(0),
        withdrawn: counts.get(1),
    }))
}

/// `GET /api/v1/status`
///
/// 保留原有数据库状态与统计接口供现有调用方使用。顶栏探活使用 /ping。
#[derive(Debug, Serialize)]
pub struct StatusResponse {
    /// 归档服务与数据库都可用。
    pub online: bool,
    /// 获取连接并查询数据库的耗时（毫秒）。
    pub latency_ms: i64,
    /// 当前仍在录制中的场次数。
    pub live_sessions: i64,
    /// 收录过的主播数。
    pub streamers: i64,
}

pub async fn status(State(state): State<Arc<Archive>>) -> Result<Json<StatusResponse>, ApiError> {
    let started = std::time::Instant::now();
    let db = state.connect().await?;
    let row = db
        .query_one(
            "SELECT (SELECT count(*) FROM ll_sessions WHERE NOT ended AND withdrawn_at_ms IS NULL AND NOT merge_empty),
                    (SELECT count(DISTINCT streamer_uid) FROM ll_sessions WHERE withdrawn_at_ms IS NULL AND NOT merge_empty)",
            &[],
        )
        .await?;
    Ok(Json(StatusResponse {
        online: true,
        latency_ms: started.elapsed().as_millis() as i64,
        live_sessions: row.get(0),
        streamers: row.get(1),
    }))
}
