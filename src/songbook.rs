//! 演唱识别（定歌名）的 HTTP 接口：公开歌单 / 日程 + 管理端曲库维护与人工复核。
//!
//! - 公开接口只返回识别结果（状态 / 歌名 / 歌手 / 分数），绝不返回歌词正文；
//!   只统计公开场次（`withdrawn_at_ms IS NULL AND NOT merge_empty`）。
//! - 管理接口需要管理员会话（角色 admin / super_admin），写操作都写审计日志。
//! - 「合并区间」由 `songs::merge` 得出：同一场多节点的重叠区间只算一次；
//!   区间的识别结果取组内代表行（confirmed > auto > review > none/rejected > pending，再按分数）。

use std::collections::{HashMap, HashSet};
use std::sync::Arc;

use axum::{
    extract::{rejection::JsonRejection, Path, Query, State},
    http::StatusCode,
    Extension, Json,
};
use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio_postgres::{types::ToSql, GenericClient, Row, Transaction};
use uuid::Uuid;

use crate::{
    auth::{audit, Account},
    query::{beijing_day, civil_days, day_bounds_ms, now_ms},
    songbook_match::{normalize, round3, SCORE_PAD_MS},
    songbook_worker::{
        self, sources_cte, Decision, Source, CHOSEN_CTE, RESCAN_LIMIT, SOURCE_COLUMNS_CTE,
    },
    songs, ApiError, Archive,
};

/// 歌单 / 出现记录 / 复核列表每页上限。
const MAX_PAGE: usize = 100;
/// 日历单月最多返回的场次数。
const MAX_CALENDAR_SESSIONS: usize = 1000;
/// 复核项 ASR 文本上限（字符）。
const MAX_ASR_TEXT: usize = 2000;
/// 不带主播筛选时，歌单里列出的前几位主播。
const TOP_STREAMERS: usize = 5;
/// 公开场次的可见性条件（每个公开查询都内联）。
const VISIBLE: &str = "ss.withdrawn_at_ms IS NULL AND NOT ss.merge_empty";
/// 自动采信的状态：只有这些计入歌单与日程的「已识别」。
const TRUSTED: [&str; 2] = ["auto", "confirmed"];
/// 复核列表可筛的状态。
const STATUSES: [&str; 7] = [
    "review",
    "none",
    "pending",
    "auto",
    "confirmed",
    "rejected",
    "any",
];

// ---- 识别结果 ----

/// 识别结果。所有出现识别结果的地方都是这个形状。
#[derive(Debug, Clone, Serialize, PartialEq)]
pub(crate) struct Identification {
    pub status: &'static str,
    pub library_song_id: Option<Uuid>,
    pub title: Option<String>,
    pub artist: Option<String>,
    pub score: f64,
}

impl Identification {
    fn pending() -> Self {
        Self {
            status: "pending",
            library_song_id: None,
            title: None,
            artist: None,
            score: 0.0,
        }
    }

    /// 由一条源行的结果生成；`none` / `rejected` / `pending` 不带歌名。
    fn of(
        status: &str,
        library_song_id: Option<Uuid>,
        title: Option<String>,
        artist: Option<String>,
        score: f32,
    ) -> Self {
        let known = matches!(status, "auto" | "confirmed" | "review");
        Self {
            status: match status {
                "auto" => "auto",
                "confirmed" => "confirmed",
                "review" => "review",
                "none" => "none",
                "rejected" => "rejected",
                _ => "pending",
            },
            library_song_id: if known { library_song_id } else { None },
            title: if known { title } else { None },
            artist: if known { artist } else { None },
            score: if known { round3(score) } else { 0.0 },
        }
    }

    pub(crate) fn json(&self) -> Value {
        serde_json::to_value(self).expect("plain struct")
    }
}

/// 一条源行的识别结果（含曲库歌曲的标题 / 歌手）。
#[derive(Clone)]
pub(crate) struct MatchRow {
    pub song_id: Uuid,
    pub status: String,
    pub library_song_id: Option<Uuid>,
    pub title: Option<String>,
    pub artist: Option<String>,
    pub score: f32,
    pub candidates: Value,
}

pub(crate) async fn load_matches(
    db: &impl GenericClient,
    ids: &[Uuid],
) -> Result<HashMap<Uuid, MatchRow>, ApiError> {
    if ids.is_empty() {
        return Ok(HashMap::new());
    }
    let rows = db
        .query(
            "SELECT m.song_id,m.status,m.library_song_id,l.title,l.artist,m.score,m.candidates
             FROM ll_song_matches m LEFT JOIN ll_library_songs l ON l.id=m.library_song_id
             WHERE m.song_id=ANY($1)",
            &[&ids],
        )
        .await?;
    Ok(rows
        .iter()
        .map(|r| {
            (
                r.get(0),
                MatchRow {
                    song_id: r.get(0),
                    status: r.get(1),
                    library_song_id: r.get(2),
                    title: r.get(3),
                    artist: r.get(4),
                    score: r.get(5),
                    candidates: r.get(6),
                },
            )
        })
        .collect())
}

/// 代表行排序：confirmed > auto > review > none/rejected > pending（没有行）。
fn rank(status: Option<&str>) -> u8 {
    match status {
        Some("confirmed") => 0,
        Some("auto") => 1,
        Some("review") => 2,
        Some("none") | Some("rejected") => 3,
        _ => 4,
    }
}

/// 合并区间的识别结果：组内各源行取代表行。
pub(crate) fn identify_group(ids: &[Uuid], matches: &HashMap<Uuid, MatchRow>) -> Identification {
    let best = ids.iter().filter_map(|id| matches.get(id)).min_by(|a, b| {
        rank(Some(a.status.as_str()))
            .cmp(&rank(Some(b.status.as_str())))
            .then_with(|| b.score.total_cmp(&a.score))
            .then_with(|| a.song_id.cmp(&b.song_id))
    });
    match best {
        None => Identification::pending(),
        Some(row) => Identification::of(
            &row.status,
            row.library_song_id,
            row.title.clone(),
            row.artist.clone(),
            row.score,
        ),
    }
}

// ---- 区间装载与聚合 ----

/// 场次的公开信息。
#[derive(Clone)]
pub(crate) struct SessionRow {
    pub session_id: Uuid,
    pub streamer_uid: String,
    pub room_id: String,
    pub streamer_name: String,
    pub title: String,
    pub live_start_ms: i64,
    pub live_end_ms: Option<i64>,
    pub cover_url: Option<String>,
}

impl SessionRow {
    /// 列序：session_id,streamer_uid,room_id,streamer_name,title,live_start_ms,live_end_ms,cover_url。
    fn from_row(row: &Row) -> Self {
        Self {
            session_id: row.get(0),
            streamer_uid: row.get(1),
            room_id: row.get(2),
            streamer_name: row.get(3),
            title: row.get(4),
            live_start_ms: row.get(5),
            live_end_ms: row.get(6),
            cover_url: row.get(7),
        }
    }

    /// `CalendarSession` / `session` 对象里除歌曲统计外的字段。
    fn json(&self) -> Value {
        json!({
            "session_id": self.session_id,
            "streamer_uid": self.streamer_uid,
            "streamer_name": self.streamer_name,
            "room_id": self.room_id,
            "title": self.title,
            "live_start_ms": self.live_start_ms,
            "live_end_ms": self.live_end_ms,
            "cover_url": self.cover_url,
        })
    }
}

/// 一条源行的轻量识别结果（聚合用，不含标题）。
#[derive(Clone)]
struct MatchLite {
    song_id: Uuid,
    /// `None` = 还没有结果（pending）。
    status: Option<String>,
    library_song_id: Option<Uuid>,
    score: f32,
}

/// 一个合并区间 + 所在场次 + 组内源行的识别结果。
struct IntervalItem {
    group: songs::Merged,
    session: SessionRow,
    matches: Vec<MatchLite>,
}

impl IntervalItem {
    fn representative(&self) -> Option<&MatchLite> {
        self.matches.iter().min_by(|a, b| {
            rank(a.status.as_deref())
                .cmp(&rank(b.status.as_deref()))
                .then_with(|| b.score.total_cmp(&a.score))
                .then_with(|| a.song_id.cmp(&b.song_id))
        })
    }

    /// 代表行的状态；组内没有任何结果时为 `pending`。
    fn status(&self) -> &str {
        self.representative()
            .and_then(|r| r.status.as_deref())
            .unwrap_or("pending")
    }

    fn trusted(&self) -> bool {
        TRUSTED.contains(&self.status())
    }
}

/// 聚合查询：被选用版本下的源行 × 场次 × 识别结果。
/// 列序：[`SOURCE_COLUMNS`]、contributor_id、场次八列（见 [`SessionRow::from_row`]）、status、library_song_id、score。
fn intervals_sql(filter: &str) -> String {
    format!(
        "{} SELECT {SOURCE_COLUMNS_CTE},s.contributor_id,
               ss.session_id,ss.streamer_uid,ss.room_id,ss.streamer_name,ss.title,ss.live_start_ms,ss.live_end_ms,ss.cover_url,
               m.status,m.library_song_id,coalesce(m.score,0)
        FROM sources s
        JOIN ll_sessions ss ON ss.session_id=s.session_id
        LEFT JOIN ll_song_matches m ON m.song_id=s.song_id
        WHERE {filter}
        ORDER BY s.session_id,s.start_ms,s.end_ms,s.song_id",
        sources_cte()
    )
}

/// 装载一个范围内的全部合并区间（按场次升序、start_ms 升序）。
async fn load_intervals(
    db: &impl GenericClient,
    filter: &str,
    params: &[&(dyn ToSql + Sync)],
) -> Result<Vec<IntervalItem>, ApiError> {
    let rows = db.query(&intervals_sql(filter), params).await?;
    let mut items: Vec<IntervalItem> = Vec::new();
    let mut start = 0;
    while start < rows.len() {
        let session: Uuid = rows[start].get(1);
        let end = start + rows[start..].partition_point(|r| r.get::<_, Uuid>(1) <= session);
        items.extend(merge_session(&rows[start..end]));
        start = end;
    }
    Ok(items)
}

fn merge_session(rows: &[Row]) -> Vec<IntervalItem> {
    // 列序见 intervals_sql：源行 9 列、contributor_id、场次 8 列、status、library_song_id、score。
    let session = SessionRow {
        session_id: rows[0].get(10),
        streamer_uid: rows[0].get(11),
        room_id: rows[0].get(12),
        streamer_name: rows[0].get(13),
        title: rows[0].get(14),
        live_start_ms: rows[0].get(15),
        live_end_ms: rows[0].get(16),
        cover_url: rows[0].get(17),
    };
    let by_id: HashMap<Uuid, &Row> = rows.iter().map(|r| (r.get::<_, Uuid>(0), r)).collect();
    let intervals = rows
        .iter()
        .map(|r| {
            songs::Interval::new(
                r.get(0),
                r.get(9),
                r.get(2),
                r.get(3),
                r.get(4),
                r.get(5),
                r.get(6),
            )
        })
        .collect();
    songs::merge(intervals)
        .into_iter()
        .map(|group| {
            let matches = group
                .song_ids
                .iter()
                .filter_map(|id| by_id.get(id))
                .map(|r| MatchLite {
                    song_id: r.get(0),
                    status: r.get(18),
                    library_song_id: r.get(19),
                    score: r.get(20),
                })
                .collect();
            IntervalItem {
                group,
                session: session.clone(),
                matches,
            }
        })
        .collect()
}

/// 公开且至少有一行结果为 `status`（可再限定歌曲）的场次。
fn identified_sessions(status: &str, song: Option<&str>) -> String {
    let song = song.map_or(String::new(), |s| format!(" AND m2.library_song_id={s}"));
    format!(
        "ss.session_id IN (SELECT s2.session_id FROM ll_songs s2 JOIN ll_song_matches m2 ON m2.song_id=s2.song_id
           WHERE m2.status='{status}'{song})"
    )
}

async fn public_session(db: &impl GenericClient, id: Uuid) -> Result<Option<SessionRow>, ApiError> {
    Ok(db
        .query_opt(
            "SELECT session_id,streamer_uid,room_id,streamer_name,title,live_start_ms,live_end_ms,cover_url
             FROM ll_sessions WHERE session_id=$1 AND withdrawn_at_ms IS NULL AND NOT merge_empty",
            &[&id],
        )
        .await?
        .as_ref()
        .map(SessionRow::from_row))
}

fn parse_uuid(raw: &str, error: &'static str) -> Result<Uuid, ApiError> {
    Uuid::parse_str(raw).map_err(|_| ApiError::not_found(error))
}

fn search(value: Option<&String>, max_chars: usize) -> Result<Option<&str>, ApiError> {
    let term = value
        .map(|s| s.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty());
    if term.is_some_and(|s| s.chars().count() > max_chars || s.contains('\0')) {
        return Err(ApiError::invalid("search term too long"));
    }
    Ok(term)
}

// ---- 游标 ----

/// 游标是不透明字符串：排序键的 base64（字段用冒号分隔，UUID 在最后）。
fn encode_cursor(key: &str) -> String {
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(key.as_bytes())
}

fn decode_cursor(raw: &str) -> Result<String, ApiError> {
    let bytes = base64::engine::general_purpose::URL_SAFE_NO_PAD
        .decode(raw)
        .map_err(|_| ApiError::invalid("invalid cursor"))?;
    let text = String::from_utf8(bytes).map_err(|_| ApiError::invalid("invalid cursor"))?;
    if text.is_empty() {
        return Err(ApiError::invalid("invalid cursor"));
    }
    Ok(text)
}

/// `<a>:<b>:<uuid>` 形式的键。
fn cursor_triple(text: &str) -> Option<(i64, i64, Uuid)> {
    let (left, id) = text.rsplit_once(':')?;
    let (a, b) = left.rsplit_once(':')?;
    Some((a.parse().ok()?, b.parse().ok()?, Uuid::parse_str(id).ok()?))
}

/// 已排好序的列表按游标切片：返回 (起始下标, 是否还有更多)。
fn page_from<T, K: Ord>(
    items: &[T],
    cursor: Option<K>,
    limit: usize,
    key: impl Fn(&T) -> K,
) -> (usize, bool) {
    let from = match cursor {
        Some(cursor) => items.partition_point(|item| key(item) <= cursor),
        None => 0,
    };
    (from, from + limit < items.len())
}

fn limit_of(limit: Option<i64>, default: i64) -> usize {
    limit.unwrap_or(default).clamp(1, MAX_PAGE as i64) as usize
}

// ---- 公开接口 ----

#[derive(Deserialize)]
pub(crate) struct SongListQuery {
    streamer_uid: Option<String>,
    q: Option<String>,
    sort: Option<String>,
    limit: Option<i64>,
    cursor: Option<String>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Sort {
    Count,
    Recent,
    Title,
}

/// 歌单的排序键。同一次请求里所有条目同一种变体，派生的 Ord 即排序规则。
#[derive(PartialEq, Eq, PartialOrd, Ord)]
enum Key {
    Count(i64, i64, Uuid),
    Recent(i64, Uuid),
    Title(String, Uuid),
}

#[derive(Default)]
struct SongStat {
    sing_count: i64,
    sessions: HashSet<Uuid>,
    first_ms: i64,
    last_ms: i64,
    /// streamer_uid → (最新一场的名字, 最新一场开播时间, 演唱次数)。
    streamers: HashMap<String, (String, i64, i64)>,
}

struct SongEntry {
    id: Uuid,
    title: String,
    artist: String,
    language: Option<String>,
    normalized_title: String,
    stat: SongStat,
}

/// `GET /api/v1/songbook/songs`：歌单。只统计 `auto` / `confirmed` 的合并区间。
pub(crate) async fn list_songs(
    State(state): State<Arc<Archive>>,
    Query(query): Query<SongListQuery>,
) -> Result<Json<Value>, ApiError> {
    let q = search(query.q.as_ref(), 100)?;
    let sort = match query.sort.as_deref().unwrap_or("count") {
        "count" => Sort::Count,
        "recent" => Sort::Recent,
        "title" => Sort::Title,
        _ => return Err(ApiError::invalid("invalid sort")),
    };
    let limit = limit_of(query.limit, 30);
    let streamer = query
        .streamer_uid
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let db = state.connect().await?;
    let filter = format!(
        "{VISIBLE} AND ({} OR {})",
        identified_sessions("auto", None),
        identified_sessions("confirmed", None)
    );
    let items = match streamer {
        Some(uid) => {
            let filter = format!("{filter} AND ss.streamer_uid=$1");
            load_intervals(&*db, &filter, &[&uid]).await?
        }
        None => load_intervals(&*db, &filter, &[]).await?,
    };
    let mut stats: HashMap<Uuid, SongStat> = HashMap::new();
    for item in &items {
        let Some(rep) = item.representative() else {
            continue;
        };
        if !item.trusted() {
            continue;
        }
        let Some(id) = rep.library_song_id else {
            continue;
        };
        let stat = stats.entry(id).or_insert_with(|| SongStat {
            first_ms: i64::MAX,
            last_ms: i64::MIN,
            ..Default::default()
        });
        stat.sing_count += 1;
        stat.sessions.insert(item.session.session_id);
        stat.first_ms = stat.first_ms.min(item.group.start_ms);
        stat.last_ms = stat.last_ms.max(item.group.start_ms);
        let entry = stat
            .streamers
            .entry(item.session.streamer_uid.clone())
            .or_insert_with(|| (String::new(), i64::MIN, 0));
        entry.2 += 1;
        if item.session.live_start_ms >= entry.1 {
            entry.1 = item.session.live_start_ms;
            entry.0 = item.session.streamer_name.clone();
        }
    }
    let ids: Vec<Uuid> = stats.keys().copied().collect();
    let rows = db
        .query(
            "SELECT id,title,artist,language,normalized_title FROM ll_library_songs
             WHERE NOT disabled AND id=ANY($1)
               AND ($2::text IS NULL OR strpos(lower(title),lower($2))>0 OR strpos(lower(artist),lower($2))>0
                    OR EXISTS (SELECT 1 FROM unnest(aliases) a WHERE strpos(lower(a),lower($2))>0))",
            &[&ids, &q],
        )
        .await?;
    let mut entries: Vec<SongEntry> = rows
        .iter()
        .filter_map(|r| {
            let id: Uuid = r.get(0);
            Some(SongEntry {
                id,
                title: r.get(1),
                artist: r.get(2),
                language: r.get(3),
                normalized_title: r.get(4),
                stat: stats.remove(&id)?,
            })
        })
        .collect();
    let key = |entry: &SongEntry| match sort {
        Sort::Count => Key::Count(-entry.stat.sing_count, -entry.stat.last_ms, entry.id),
        Sort::Recent => Key::Recent(-entry.stat.last_ms, entry.id),
        Sort::Title => Key::Title(entry.normalized_title.clone(), entry.id),
    };
    entries.sort_by_key(key);
    let total = entries.len();
    let cursor = match query.cursor.as_deref() {
        Some(raw) => {
            let text = decode_cursor(raw)?;
            let invalid = || ApiError::invalid("invalid cursor");
            Some(match sort {
                Sort::Count => {
                    let (count, last, id) = cursor_triple(&text).ok_or_else(invalid)?;
                    Key::Count(-count, -last, id)
                }
                Sort::Recent => {
                    let (last, id) = text.rsplit_once(':').ok_or_else(invalid)?;
                    Key::Recent(
                        -last.parse::<i64>().map_err(|_| invalid())?,
                        parse_uuid(id, "invalid cursor")?,
                    )
                }
                Sort::Title => {
                    let (title, id) = text.rsplit_once(':').ok_or_else(invalid)?;
                    Key::Title(title.to_string(), parse_uuid(id, "invalid cursor")?)
                }
            })
        }
        None => None,
    };
    let (from, more) = page_from(&entries, cursor, limit, key);
    let page = &entries[from..(from + limit).min(entries.len())];
    let next_cursor = more.then(|| {
        let last = page.last().expect("more implies non-empty");
        match sort {
            Sort::Count => encode_cursor(&format!(
                "{}:{}:{}",
                last.stat.sing_count, last.stat.last_ms, last.id
            )),
            Sort::Recent => encode_cursor(&format!("{}:{}", last.stat.last_ms, last.id)),
            Sort::Title => encode_cursor(&format!("{}:{}", last.normalized_title, last.id)),
        }
    });
    let items: Vec<Value> = page
        .iter()
        .map(|entry| {
            let mut streamers: Vec<(&String, &(String, i64, i64))> =
                entry.stat.streamers.iter().collect();
            streamers.sort_by(|a, b| b.1 .2.cmp(&a.1 .2).then_with(|| a.0.cmp(b.0)));
            json!({
                "library_song_id": entry.id,
                "title": entry.title,
                "artist": entry.artist,
                "language": entry.language,
                "sing_count": entry.stat.sing_count,
                "session_count": entry.stat.sessions.len(),
                "first_sung_at_ms": entry.stat.first_ms,
                "last_sung_at_ms": entry.stat.last_ms,
                "streamers": streamers
                    .iter()
                    .take(TOP_STREAMERS)
                    .map(|(uid, (name, _, count))| json!({
                        "streamer_uid": uid,
                        "streamer_name": name,
                        "sing_count": count,
                    }))
                    .collect::<Vec<_>>(),
            })
        })
        .collect();
    Ok(Json(json!({
        "items": items,
        "next_cursor": next_cursor,
        "total": total,
    })))
}

fn occurrence_summary(items: &[IntervalItem]) -> (Option<i64>, Option<i64>, usize) {
    let sessions: HashSet<Uuid> = items.iter().map(|i| i.session.session_id).collect();
    (
        items.iter().map(|i| i.group.start_ms).min(),
        items.iter().map(|i| i.group.start_ms).max(),
        sessions.len(),
    )
}

/// 某位主播在公开场次里对一首曲库歌曲的演唱汇总。
#[derive(Debug, Clone)]
pub(crate) struct StreamerSongStat {
    pub sing_count: i64,
    pub session_count: usize,
    pub first_sung_at_ms: i64,
    pub last_sung_at_ms: i64,
}

/// 计算某位主播在所有公开场次里，每首已识别（auto / confirmed）曲库歌曲的演唱汇总。
pub(crate) async fn streamer_song_stats(
    db: &impl GenericClient,
    streamer_uid: &str,
) -> Result<HashMap<Uuid, StreamerSongStat>, ApiError> {
    let filter = format!(
        "{VISIBLE} AND ss.streamer_uid=$1 AND ({} OR {})",
        identified_sessions("auto", None),
        identified_sessions("confirmed", None)
    );
    let items = load_intervals(db, &filter, &[&streamer_uid]).await?;
    let mut sessions_by_song: HashMap<Uuid, HashSet<Uuid>> = HashMap::new();
    let mut stats: HashMap<Uuid, StreamerSongStat> = HashMap::new();
    for item in &items {
        let Some(rep) = item.representative() else {
            continue;
        };
        if !item.trusted() {
            continue;
        }
        let Some(id) = rep.library_song_id else {
            continue;
        };
        let stat = stats.entry(id).or_insert(StreamerSongStat {
            sing_count: 0,
            session_count: 0,
            first_sung_at_ms: i64::MAX,
            last_sung_at_ms: i64::MIN,
        });
        stat.sing_count += 1;
        stat.first_sung_at_ms = stat.first_sung_at_ms.min(item.group.start_ms);
        stat.last_sung_at_ms = stat.last_sung_at_ms.max(item.group.start_ms);
        sessions_by_song
            .entry(id)
            .or_default()
            .insert(item.session.session_id);
    }
    for (id, stat) in &mut stats {
        stat.session_count = sessions_by_song.get(id).map_or(0, HashSet::len);
    }
    Ok(stats)
}

/// 某首歌的全部出现记录：代表行为 `auto` / `confirmed` 且指向这首歌的公开合并区间，
/// 按 `live_start_ms` 降序、`start_ms` 升序。
async fn occurrences_of(
    db: &impl GenericClient,
    id: Uuid,
    streamer_uid: Option<&str>,
) -> Result<Vec<IntervalItem>, ApiError> {
    let base = format!(
        "({VISIBLE} AND {}) OR ({VISIBLE} AND {})",
        identified_sessions("auto", Some("$1")),
        identified_sessions("confirmed", Some("$1"))
    );
    let mut items: Vec<IntervalItem> = match streamer_uid {
        Some(uid) => {
            let filter = format!("({base}) AND ss.streamer_uid=$2");
            load_intervals(db, &filter, &[&id, &uid]).await?
        }
        None => load_intervals(db, &base, &[&id]).await?,
    }
    .into_iter()
    .filter(|item| {
        item.trusted()
            && item
                .representative()
                .is_some_and(|r| r.library_song_id == Some(id))
    })
    .collect();
    items.sort_by(|a, b| {
        b.session
            .live_start_ms
            .cmp(&a.session.live_start_ms)
            .then_with(|| a.group.start_ms.cmp(&b.group.start_ms))
            .then_with(|| a.session.session_id.cmp(&b.session.session_id))
    });
    Ok(items)
}

#[derive(Deserialize)]
pub(crate) struct SongDetailQuery {
    streamer_uid: Option<String>,
}

/// `GET /api/v1/songbook/songs/{library_song_id}`：一首歌的演唱统计。不含歌词。
pub(crate) async fn song_detail(
    State(state): State<Arc<Archive>>,
    Path(id): Path<String>,
    Query(query): Query<SongDetailQuery>,
) -> Result<Json<Value>, ApiError> {
    let id = parse_uuid(&id, "unknown song")?;
    let streamer = query
        .streamer_uid
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let db = state.connect().await?;
    let row = db
        .query_opt(
            "SELECT title,artist,language FROM ll_library_songs WHERE id=$1 AND NOT disabled",
            &[&id],
        )
        .await?
        .ok_or_else(|| ApiError::not_found("unknown song"))?;
    let items = occurrences_of(&*db, id, streamer).await?;
    let (first_ms, last_ms, sessions) = occurrence_summary(&items);
    Ok(Json(json!({
        "library_song_id": id,
        "title": row.get::<_, String>(0),
        "artist": row.get::<_, String>(1),
        "language": row.get::<_, Option<String>>(2),
        "sing_count": items.len(),
        "session_count": sessions,
        "first_sung_at_ms": first_ms,
        "last_sung_at_ms": last_ms,
    })))
}

#[derive(Deserialize)]
pub(crate) struct PageQuery {
    limit: Option<i64>,
    cursor: Option<String>,
    streamer_uid: Option<String>,
}

fn occurrence_key(item: &IntervalItem) -> (i64, i64, Uuid) {
    (
        -item.session.live_start_ms,
        item.group.start_ms,
        item.session.session_id,
    )
}

/// `GET /api/v1/songbook/songs/{library_song_id}/occurrences`：某首歌在哪些场次被唱过。
pub(crate) async fn occurrences(
    State(state): State<Arc<Archive>>,
    Path(id): Path<String>,
    Query(page): Query<PageQuery>,
) -> Result<Json<Value>, ApiError> {
    let id = parse_uuid(&id, "unknown song")?;
    let limit = limit_of(page.limit, 30);
    let streamer = page
        .streamer_uid
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let db = state.connect().await?;
    let known = db
        .query_opt(
            "SELECT 1 FROM ll_library_songs WHERE id=$1 AND NOT disabled",
            &[&id],
        )
        .await?
        .is_some();
    if !known {
        return Err(ApiError::not_found("unknown song"));
    }
    let items = occurrences_of(&*db, id, streamer).await?;
    let cursor = match page.cursor.as_deref() {
        Some(raw) => {
            let text = decode_cursor(raw)?;
            let (live, start, session) =
                cursor_triple(&text).ok_or_else(|| ApiError::invalid("invalid cursor"))?;
            Some((-live, start, session))
        }
        None => None,
    };
    let (from, more) = page_from(&items, cursor, limit, occurrence_key);
    let page = &items[from..(from + limit).min(items.len())];
    let next_cursor = more.then(|| {
        let last = page.last().expect("more implies non-empty");
        encode_cursor(&format!(
            "{}:{}:{}",
            last.session.live_start_ms, last.group.start_ms, last.session.session_id
        ))
    });
    let items: Vec<Value> = page
        .iter()
        .map(|item| {
            let rep = item.representative().expect("trusted");
            json!({
                "session_id": item.session.session_id,
                "streamer_uid": item.session.streamer_uid,
                "streamer_name": item.session.streamer_name,
                "session_title": item.session.title,
                "live_start_ms": item.session.live_start_ms,
                "start_ms": item.group.start_ms,
                "end_ms": item.group.end_ms,
                "status": item.status(),
                "score": round3(rep.score),
            })
        })
        .collect();
    Ok(Json(json!({"items": items, "next_cursor": next_cursor})))
}

#[derive(Deserialize)]
pub(crate) struct CalendarQuery {
    month: Option<String>,
    streamer_uid: Option<String>,
}

/// `YYYY-MM` → 当月第一天与下月第一天的北京时间零点（毫秒）。
fn month_bounds(month: &str) -> Option<(i64, i64)> {
    let bytes = month.as_bytes();
    if bytes.len() != 7
        || bytes[4] != b'-'
        || !bytes[..4].iter().all(u8::is_ascii_digit)
        || !bytes[5..].iter().all(u8::is_ascii_digit)
    {
        return None;
    }
    let (year, mon) = (
        month[..4].parse::<i64>().ok()?,
        month[5..].parse::<i64>().ok()?,
    );
    if !(1..=12).contains(&mon) {
        return None;
    }
    let first = day_bounds_ms(&format!("{month}-01"))?;
    let (next_year, next_mon) = if mon == 12 {
        (year + 1, 1)
    } else {
        (year, mon + 1)
    };
    let next = civil_days(&format!("{next_year:04}-{next_mon:02}-01"))?;
    let start = civil_days(&format!("{month}-01"))?;
    Some((first.0, first.0 + (next - start) * 86_400_000))
}

/// `GET /api/v1/songbook/calendar`：某月每天的场次与演唱统计。
pub(crate) async fn calendar(
    State(state): State<Arc<Archive>>,
    Query(query): Query<CalendarQuery>,
) -> Result<Json<Value>, ApiError> {
    let month = match query.month.as_deref() {
        Some(month) => month.trim().to_string(),
        None => beijing_day(now_ms())[..7].to_string(),
    };
    let (start_ms, end_ms) =
        month_bounds(&month).ok_or_else(|| ApiError::invalid("invalid month"))?;
    let streamer = query
        .streamer_uid
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let db = state.connect().await?;
    let sql = format!(
        "SELECT session_id,streamer_uid,room_id,streamer_name,title,live_start_ms,live_end_ms,cover_url
         FROM ll_sessions WHERE withdrawn_at_ms IS NULL AND NOT merge_empty
           AND live_start_ms>=$1 AND live_start_ms<$2 {}
         ORDER BY live_start_ms,session_id LIMIT {}",
        if streamer.is_some() { "AND streamer_uid=$3" } else { "" },
        MAX_CALENDAR_SESSIONS + 1
    );
    let rows = match streamer {
        Some(uid) => db.query(&sql, &[&start_ms, &end_ms, &uid]).await?,
        None => db.query(&sql, &[&start_ms, &end_ms]).await?,
    };
    let truncated = rows.len() > MAX_CALENDAR_SESSIONS;
    let sessions: Vec<SessionRow> = rows
        .iter()
        .take(MAX_CALENDAR_SESSIONS)
        .map(SessionRow::from_row)
        .collect();
    let ids: Vec<Uuid> = sessions.iter().map(|s| s.session_id).collect();
    let items = load_intervals(&*db, "s.session_id=ANY($1)", &[&ids]).await?;
    let mut counts: HashMap<Uuid, (usize, usize)> = HashMap::new();
    for item in &items {
        let entry = counts.entry(item.session.session_id).or_default();
        entry.0 += 1;
        if item.trusted() {
            entry.1 += 1;
        }
    }
    let mut days: Vec<(String, Vec<Value>)> = Vec::new();
    for session in &sessions {
        let date = beijing_day(session.live_start_ms);
        let (song_count, identified_count) =
            counts.get(&session.session_id).copied().unwrap_or_default();
        let mut value = session.json();
        value["song_count"] = json!(song_count);
        value["identified_count"] = json!(identified_count);
        match days.last_mut() {
            Some((day, list)) if *day == date => list.push(value),
            _ => days.push((date, vec![value])),
        }
    }
    Ok(Json(json!({
        "month": month,
        "days": days
            .into_iter()
            .map(|(date, sessions)| json!({"date": date, "sessions": sessions}))
            .collect::<Vec<_>>(),
        "truncated": truncated,
    })))
}

/// `GET /api/v1/songbook/sessions/{session_id}/songs`：一场直播唱了什么。
pub(crate) async fn session_songs(
    State(state): State<Arc<Archive>>,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let id = parse_uuid(&id, "unknown session")?;
    let db = state.connect().await?;
    let session = public_session(&*db, id)
        .await?
        .ok_or_else(|| ApiError::not_found("unknown session"))?;
    let groups = songs::consensus(&*db, id, None).await?;
    let rows = songs::with_identification(&*db, &groups).await?;
    let songs: Vec<Value> = rows
        .into_iter()
        .map(|mut row| {
            // 对外字段名是 announced_title，不是节点上传时的 title_guess。
            if let Some(object) = row.as_object_mut() {
                let announced = object.remove("title_guess").unwrap_or(Value::Null);
                object.insert("announced_title".into(), announced);
            }
            row
        })
        .collect();
    Ok(Json(json!({"session": session.json(), "songs": songs})))
}

// ---- 管理接口 ----

fn parse_body<T: serde::de::DeserializeOwned>(
    payload: Result<Json<Value>, JsonRejection>,
) -> Result<T, ApiError> {
    let Json(value) =
        payload.map_err(|rejection| ApiError::invalid_owned(rejection.body_text()))?;
    serde_json::from_value(value).map_err(|error| ApiError::invalid_owned(error.to_string()))
}

/// `GET /api/v1/admin/songbook/stats`
pub(crate) async fn stats(
    State(state): State<Arc<Archive>>,
    Extension(_actor): Extension<Account>,
) -> Result<Json<Value>, ApiError> {
    let db = state.connect().await?;
    let totals = db
        .query_one(
            "SELECT count(*),count(*) FILTER (WHERE disabled) FROM ll_library_songs",
            &[],
        )
        .await?;
    let revision = songbook_worker::revision(&*db).await?;
    // 过期的自动结果（曲库版本落后）算作 pending：它代表「worker 还有多少要处理」。
    let row = db
        .query_one(
            &format!(
                "{} SELECT
                   count(*) FILTER (WHERE st='pending'),count(*) FILTER (WHERE st='auto'),
                   count(*) FILTER (WHERE st='confirmed'),count(*) FILTER (WHERE st='review'),
                   count(*) FILTER (WHERE st='none'),count(*) FILTER (WHERE st='rejected')
                 FROM (SELECT CASE WHEN m.song_id IS NULL THEN 'pending'
                                   WHEN m.status IN ('auto','review','none') AND m.library_revision<$1 THEN 'pending'
                                   ELSE m.status END AS st
                       FROM sources s LEFT JOIN ll_song_matches m ON m.song_id=s.song_id) x",
                sources_cte()
            ),
            &[&revision],
        )
        .await?;
    Ok(Json(json!({
        "library_count": totals.get::<_, i64>(0),
        "disabled_count": totals.get::<_, i64>(1),
        "pending_count": row.get::<_, i64>(0),
        "auto_count": row.get::<_, i64>(1),
        "confirmed_count": row.get::<_, i64>(2),
        "review_count": row.get::<_, i64>(3),
        "none_count": row.get::<_, i64>(4),
        "rejected_count": row.get::<_, i64>(5),
        "library_revision": revision,
        "worker_enabled": state.songbook_enabled(),
    })))
}

/// 校验后的曲库歌曲字段。
struct LibraryFields {
    title: String,
    artist: String,
    language: Option<String>,
    aliases: Vec<String>,
    lyrics: String,
    source: String,
    source_key: Option<String>,
}

#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct LibraryInput {
    title: Option<String>,
    artist: Option<String>,
    language: Option<String>,
    aliases: Option<Vec<String>>,
    lyrics: Option<String>,
    source: Option<String>,
    source_key: Option<String>,
    disabled: Option<bool>,
}

fn is_unique_violation(error: &tokio_postgres::Error) -> bool {
    error.code() == Some(&tokio_postgres::error::SqlState::UNIQUE_VIOLATION)
}

impl LibraryInput {
    /// 把请求里的字段合并到现有字段上再整体校验；新建时标题与歌词必填。
    fn validated(
        self,
        current: Option<&LibraryFields>,
    ) -> Result<(LibraryFields, Option<bool>), ApiError> {
        // 缺的字段沿用现有值；新建时标题与歌词必填。
        let pick = |given: Option<String>,
                    existing: Option<&String>,
                    required: Option<&'static str>|
         -> Result<String, ApiError> {
            match (given, existing) {
                (Some(value), _) => Ok(value),
                (None, Some(current)) => Ok(current.clone()),
                (None, None) => {
                    required.map_or(Ok(String::new()), |reason| Err(ApiError::invalid(reason)))
                }
            }
        };
        let title = pick(self.title, current.map(|c| &c.title), Some("invalid title"))?
            .trim()
            .to_string();
        if title.is_empty()
            || title.chars().count() > 200
            || title.chars().any(char::is_control)
            || normalize(&title).is_empty()
        {
            return Err(ApiError::invalid("invalid title"));
        }
        let artist = pick(self.artist, current.map(|c| &c.artist), None)?
            .trim()
            .to_string();
        if artist.chars().count() > 200 || artist.chars().any(char::is_control) {
            return Err(ApiError::invalid("invalid artist"));
        }
        let lyrics = pick(
            self.lyrics,
            current.map(|c| &c.lyrics),
            Some("invalid lyrics"),
        )?
        .trim()
        .to_string();
        if !(20..=50_000).contains(&lyrics.chars().count()) || lyrics.contains('\0') {
            return Err(ApiError::invalid("invalid lyrics"));
        }
        let aliases = match (self.aliases, current) {
            (Some(aliases), _) => aliases,
            (None, Some(existing)) => existing.aliases.clone(),
            (None, None) => Vec::new(),
        };
        if aliases.len() > 20
            || aliases
                .iter()
                .any(|a| a.chars().count() > 200 || a.chars().any(char::is_control))
        {
            return Err(ApiError::invalid("invalid aliases"));
        }
        let aliases: Vec<String> = aliases
            .iter()
            .map(|a| a.trim().to_string())
            .filter(|a| !a.is_empty())
            .collect();
        let language = match (self.language, current) {
            (Some(language), _) => Some(language),
            (None, existing) => existing.and_then(|f| f.language.clone()),
        };
        let language = language
            .map(|l| l.trim().to_string())
            .filter(|l| !l.is_empty());
        if language
            .as_ref()
            .is_some_and(|l| l.chars().count() > 16 || l.chars().any(char::is_control))
        {
            return Err(ApiError::invalid("invalid language"));
        }
        let source = pick(self.source, current.map(|c| &c.source), None)?;
        let source = if source.is_empty() {
            "manual".to_string()
        } else {
            source
        };
        if !matches!(source.as_str(), "manual" | "lrclib" | "qq") {
            return Err(ApiError::invalid("invalid source"));
        }
        let source_key = match (self.source_key, current) {
            (Some(key), _) => Some(key),
            (None, existing) => existing.and_then(|f| f.source_key.clone()),
        };
        let source_key = source_key
            .map(|k| k.trim().to_string())
            .filter(|k| !k.is_empty());
        if source_key
            .as_ref()
            .is_some_and(|k| k.chars().count() > 200 || k.contains('\0'))
        {
            return Err(ApiError::invalid("invalid source key"));
        }
        Ok((
            LibraryFields {
                title,
                artist,
                language,
                aliases,
                lyrics,
                source,
                source_key,
            },
            self.disabled,
        ))
    }
}

/// 管理端曲库查询的公共列表：歌曲字段 + 更新时间（毫秒 / 微秒）+ 被选用版本里的匹配计数。
const LIBRARY_COLUMNS: &str =
    "l.id,l.title,l.artist,l.aliases,l.language,l.lyrics,l.source,l.source_key,l.disabled,
       (extract(epoch FROM l.created_at)*1000)::bigint AS created_ms,
       (extract(epoch FROM l.updated_at)*1000)::bigint AS updated_ms,
       (extract(epoch FROM l.updated_at)*1000000)::bigint AS updated_us,
       coalesce(mc.auto,0),coalesce(mc.confirmed,0),coalesce(mc.review,0),coalesce(mc.total,0)";
const LIBRARY_FROM: &str = "FROM ll_library_songs l
       LEFT JOIN LATERAL (
           SELECT count(*) FILTER (WHERE m.status='auto') AS auto,
                  count(*) FILTER (WHERE m.status='confirmed') AS confirmed,
                  count(*) FILTER (WHERE m.status='review') AS review,
                  count(*) AS total
           FROM ll_song_matches m JOIN ll_songs s ON s.song_id=m.song_id JOIN chosen c ON c.id=s.run_id
           WHERE m.library_song_id=l.id) mc ON true";

fn library_json(row: &Row) -> Value {
    let lyrics: String = row.get(5);
    json!({
        "library_song_id": row.get::<_, Uuid>(0),
        "title": row.get::<_, String>(1),
        "artist": row.get::<_, String>(2),
        "aliases": row.get::<_, Vec<String>>(3),
        "language": row.get::<_, Option<String>>(4),
        "lyrics": lyrics,
        "lyrics_preview": lyrics.chars().take(120).collect::<String>(),
        "source": row.get::<_, String>(6),
        "source_key": row.get::<_, Option<String>>(7),
        "disabled": row.get::<_, bool>(8),
        "match_counts": {
            "auto": row.get::<_, i64>(12),
            "confirmed": row.get::<_, i64>(13),
            "review": row.get::<_, i64>(14),
            "total": row.get::<_, i64>(15),
        },
        "created_at_ms": row.get::<_, i64>(9),
        "updated_at_ms": row.get::<_, i64>(10),
    })
}

#[derive(Deserialize)]
pub(crate) struct LibraryListQuery {
    q: Option<String>,
    limit: Option<i64>,
    cursor: Option<String>,
    include_disabled: Option<bool>,
}

/// `GET /api/v1/admin/songbook/songs`：按更新时间降序。
pub(crate) async fn library_list(
    State(state): State<Arc<Archive>>,
    Extension(_actor): Extension<Account>,
    Query(query): Query<LibraryListQuery>,
) -> Result<Json<Value>, ApiError> {
    let q = search(query.q.as_ref(), 100)?;
    let limit = limit_of(query.limit, 30);
    let include_disabled = query.include_disabled.unwrap_or(false);
    let cursor = match query.cursor.as_deref() {
        Some(raw) => {
            let text = decode_cursor(raw)?;
            let (micros, id) = text
                .rsplit_once(':')
                .ok_or_else(|| ApiError::invalid("invalid cursor"))?;
            Some((
                micros
                    .parse::<i64>()
                    .map_err(|_| ApiError::invalid("invalid cursor"))?,
                parse_uuid(id, "invalid cursor")?,
            ))
        }
        None => None,
    };
    let db = state.connect().await?;
    let rows = db
        .query(
            &format!(
                "WITH {CHOSEN_CTE} SELECT {LIBRARY_COLUMNS} {LIBRARY_FROM}
                 WHERE ($1::text IS NULL OR strpos(lower(l.title),lower($1))>0 OR strpos(lower(l.artist),lower($1))>0
                        OR EXISTS (SELECT 1 FROM unnest(l.aliases) a WHERE strpos(lower(a),lower($1))>0))
                   AND ($2::boolean OR NOT l.disabled)
                   AND ($3::bigint IS NULL
                        OR (extract(epoch FROM l.updated_at)*1000000)::bigint < $3
                        OR ((extract(epoch FROM l.updated_at)*1000000)::bigint = $3 AND l.id < $4::uuid))
                 ORDER BY l.updated_at DESC,l.id DESC LIMIT $5"
            ),
            &[
                &q,
                &include_disabled,
                &cursor.map(|c| c.0),
                &cursor.map(|c| c.1),
                &((limit + 1) as i64),
            ],
        )
        .await?;
    let more = rows.len() > limit;
    let page = &rows[..rows.len().min(limit)];
    let next_cursor = more.then(|| {
        let last = page.last().expect("more implies non-empty");
        encode_cursor(&format!(
            "{}:{}",
            last.get::<_, i64>(11),
            last.get::<_, Uuid>(0)
        ))
    });
    Ok(Json(json!({
        "items": page.iter().map(library_json).collect::<Vec<_>>(),
        "next_cursor": next_cursor,
    })))
}

async fn library_row(db: &impl GenericClient, id: Uuid) -> Result<Row, ApiError> {
    Ok(db
        .query_one(
            &format!("WITH {CHOSEN_CTE} SELECT {LIBRARY_COLUMNS} {LIBRARY_FROM} WHERE l.id=$1"),
            &[&id],
        )
        .await?)
}

async fn insert_library(
    tx: &Transaction<'_>,
    id: Uuid,
    fields: &LibraryFields,
    disabled: bool,
    actor: Uuid,
) -> Result<(), ApiError> {
    let result = tx
        .execute(
            "INSERT INTO ll_library_songs(id,title,artist,normalized_title,normalized_artist,aliases,language,lyrics,
                                          source,source_key,disabled,created_by)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)",
            &[
                &id,
                &fields.title,
                &fields.artist,
                &normalize(&fields.title),
                &normalize(&fields.artist),
                &fields.aliases,
                &fields.language,
                &fields.lyrics,
                &fields.source,
                &fields.source_key,
                &disabled,
                &actor,
            ],
        )
        .await;
    match result {
        Ok(_) => Ok(()),
        Err(error) if is_unique_violation(&error) => Err(ApiError::conflict("song already exists")),
        Err(error) => Err(error.into()),
    }
}

/// `POST /api/v1/admin/songbook/songs`
pub(crate) async fn library_create(
    State(state): State<Arc<Archive>>,
    Extension(actor): Extension<Account>,
    payload: Result<Json<Value>, JsonRejection>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let input: LibraryInput = parse_body(payload)?;
    let (fields, disabled) = input.validated(None)?;
    let id = Uuid::new_v4();
    let mut db = state.connect().await?;
    let tx = db.transaction().await?;
    insert_library(&tx, id, &fields, disabled.unwrap_or(false), actor.id).await?;
    if !disabled.unwrap_or(false) {
        crate::repertoire::link_library_song(&tx, id, &fields.title, &fields.artist).await?;
    }
    songbook_worker::bump_revision(&tx).await?;
    audit(&tx, actor.id, "create_library_song", id).await?;
    let row = library_row(&tx, id).await?;
    tx.commit().await?;
    Ok((StatusCode::CREATED, Json(library_json(&row))))
}

/// `PATCH /api/v1/admin/songbook/songs/{library_song_id}`：body 为任意字段的子集。
pub(crate) async fn library_edit(
    State(state): State<Arc<Archive>>,
    Extension(actor): Extension<Account>,
    Path(id): Path<String>,
    payload: Result<Json<Value>, JsonRejection>,
) -> Result<Json<Value>, ApiError> {
    let id = parse_uuid(&id, "unknown song")?;
    let input: LibraryInput = parse_body(payload)?;
    let mut db = state.connect().await?;
    let tx = db.transaction().await?;
    let current = tx
        .query_opt(
            "SELECT title,artist,aliases,language,lyrics,source,source_key,disabled
             FROM ll_library_songs WHERE id=$1 FOR UPDATE",
            &[&id],
        )
        .await?
        .ok_or_else(|| ApiError::not_found("unknown song"))?;
    let existing = LibraryFields {
        title: current.get(0),
        artist: current.get(1),
        aliases: current.get(2),
        language: current.get(3),
        lyrics: current.get(4),
        source: current.get(5),
        source_key: current.get(6),
    };
    let (fields, disabled) = input.validated(Some(&existing))?;
    let disabled = disabled.unwrap_or_else(|| current.get(7));
    let result = tx
        .execute(
            "UPDATE ll_library_songs SET title=$2,artist=$3,normalized_title=$4,normalized_artist=$5,aliases=$6,
                   language=$7,lyrics=$8,source=$9,source_key=$10,disabled=$11,updated_at=now()
             WHERE id=$1",
            &[
                &id,
                &fields.title,
                &fields.artist,
                &normalize(&fields.title),
                &normalize(&fields.artist),
                &fields.aliases,
                &fields.language,
                &fields.lyrics,
                &fields.source,
                &fields.source_key,
                &disabled,
            ],
        )
        .await;
    match result {
        Ok(_) => {}
        Err(error) if is_unique_violation(&error) => {
            return Err(ApiError::conflict("song already exists"))
        }
        Err(error) => return Err(error.into()),
    }
    if !disabled {
        crate::repertoire::link_library_song(&tx, id, &fields.title, &fields.artist).await?;
    }
    songbook_worker::bump_revision(&tx).await?;
    audit(&tx, actor.id, "edit_library_song", id).await?;
    let row = library_row(&tx, id).await?;
    tx.commit().await?;
    Ok(Json(library_json(&row)))
}

/// `DELETE /api/v1/admin/songbook/songs/{library_song_id}`
pub(crate) async fn library_delete(
    State(state): State<Arc<Archive>>,
    Extension(actor): Extension<Account>,
    Path(id): Path<String>,
) -> Result<StatusCode, ApiError> {
    let id = parse_uuid(&id, "unknown song")?;
    let mut db = state.connect().await?;
    let tx = db.transaction().await?;
    if tx
        .execute("DELETE FROM ll_library_songs WHERE id=$1", &[&id])
        .await?
        == 0
    {
        return Err(ApiError::not_found("unknown song"));
    }
    songbook_worker::bump_revision(&tx).await?;
    audit(&tx, actor.id, "delete_library_song", id).await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields)]
pub(crate) struct LookupBody {
    #[serde(default)]
    provider: String,
    #[serde(default)]
    title: String,
    artist: Option<String>,
}

/// `POST /api/v1/admin/songbook/lookup`：在线找词。上游失败统一 502。
pub(crate) async fn lookup(
    State(state): State<Arc<Archive>>,
    Extension(_actor): Extension<Account>,
    payload: Result<Json<Value>, JsonRejection>,
) -> Result<Json<Value>, ApiError> {
    let body: LookupBody = parse_body(payload)?;
    let title = body.title.trim().to_string();
    let artist = body
        .artist
        .map(|a| a.trim().to_string())
        .filter(|a| !a.is_empty());
    if !matches!(body.provider.as_str(), "lrclib" | "qq")
        || title.is_empty()
        || title.chars().count() > 200
        || artist.as_ref().is_some_and(|a| a.chars().count() > 200)
    {
        return Err(ApiError::invalid("invalid lookup"));
    }
    let Some(provider) = state.lyric_provider(&body.provider) else {
        return Err(ApiError::invalid("provider disabled"));
    };
    let candidates = provider
        .search(&title, artist.as_deref())
        .await
        .map_err(|error| {
            eprintln!("lyric provider {} failed: {error}", body.provider);
            ApiError(StatusCode::BAD_GATEWAY, "lyric provider unavailable".into())
        })?;
    Ok(Json(json!({
        "provider": body.provider,
        "candidates": candidates
            .iter()
            .map(|c| json!({
                "title": c.title,
                "artist": c.artist,
                "album": c.album,
                "language": c.language,
                "source_key": c.source_key,
                "lyrics": c.lyrics,
            }))
            .collect::<Vec<_>>(),
    })))
}

#[derive(Deserialize)]
pub(crate) struct ReviewQuery {
    status: Option<String>,
    streamer_uid: Option<String>,
    q: Option<String>,
    limit: Option<i64>,
    cursor: Option<String>,
}

fn review_key(item: &IntervalItem) -> (i64, i64, Uuid) {
    occurrence_key(item)
}

/// `GET /api/v1/admin/songbook/reviews`：人工复核列表（含已撤回场次）。
pub(crate) async fn reviews(
    State(state): State<Arc<Archive>>,
    Extension(_actor): Extension<Account>,
    Query(query): Query<ReviewQuery>,
) -> Result<Json<Value>, ApiError> {
    let status = query.status.as_deref().unwrap_or("review");
    if !STATUSES.contains(&status) {
        return Err(ApiError::invalid("invalid status"));
    }
    let q = search(query.q.as_ref(), 100)?;
    let limit = limit_of(query.limit, 30);
    let streamer = query
        .streamer_uid
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let db = state.connect().await?;
    // 场次级预过滤：至少有一行符合状态的源行；q 先按场次标题 / 主播名 / 候选歌名收窄。
    let status_filter = if status == "any" {
        "true".to_string()
    } else if status == "pending" {
        "ss.session_id IN (SELECT s3.session_id FROM sources s3
              LEFT JOIN ll_song_matches m3 ON m3.song_id=s3.song_id WHERE m3.song_id IS NULL)"
            .to_string()
    } else {
        format!(
            "ss.session_id IN (SELECT s2.session_id FROM sources s2
              JOIN ll_song_matches m2 ON m2.song_id=s2.song_id WHERE m2.status='{status}')"
        )
    };
    let filter = format!(
        "{status_filter}
         AND ($1::text IS NULL OR ss.streamer_uid=$1)
         AND ($2::text IS NULL OR strpos(lower(ss.title),lower($2))>0 OR strpos(lower(ss.streamer_name),lower($2))>0
              OR EXISTS (SELECT 1 FROM sources s4 JOIN ll_song_matches m4 ON m4.song_id=s4.song_id
                         WHERE s4.session_id=ss.session_id AND (
                           EXISTS (SELECT 1 FROM jsonb_array_elements(m4.candidates) c
                                   WHERE strpos(lower(c->>'title'),lower($2))>0)
                           OR EXISTS (SELECT 1 FROM ll_library_songs l4 WHERE l4.id=m4.library_song_id
                                      AND strpos(lower(l4.title),lower($2))>0))))"
    );
    let items = load_intervals(&*db, &filter, &[&streamer, &q]).await?;
    let mut items: Vec<IntervalItem> = items
        .into_iter()
        .filter(|item| item.status() == status)
        .collect();
    // 全部结果（含候选歌名）一次读出：Identification、候选列表与 q 的候选匹配都用它。
    let ids: Vec<Uuid> = items
        .iter()
        .flat_map(|i| i.group.song_ids.iter().copied())
        .collect();
    let matches = load_matches(&*db, &ids).await?;
    if let Some(q) = q {
        let lowered = q.to_lowercase();
        items.retain(|item| {
            item.session.title.to_lowercase().contains(&lowered)
                || item.session.streamer_name.to_lowercase().contains(&lowered)
                || item.group.song_ids.iter().any(|id| {
                    matches.get(id).is_some_and(|m| {
                        m.title
                            .as_ref()
                            .is_some_and(|t| t.to_lowercase().contains(&lowered))
                            || m.candidates.as_array().is_some_and(|list| {
                                list.iter().any(|c| {
                                    c["title"]
                                        .as_str()
                                        .is_some_and(|t| t.to_lowercase().contains(&lowered))
                                })
                            })
                    })
                })
        });
    }
    items.sort_by_key(review_key);
    let cursor = match query.cursor.as_deref() {
        Some(raw) => {
            let text = decode_cursor(raw)?;
            let (live, start, session) =
                cursor_triple(&text).ok_or_else(|| ApiError::invalid("invalid cursor"))?;
            Some((-live, start, session))
        }
        None => None,
    };
    let (from, more) = page_from(&items, cursor, limit, review_key);
    let page = &items[from..(from + limit).min(items.len())];
    let next_cursor = more.then(|| {
        let last = page.last().expect("more implies non-empty");
        encode_cursor(&format!(
            "{}:{}:{}",
            last.session.live_start_ms, last.group.start_ms, last.session.session_id
        ))
    });
    // 区间内字幕：按代表行（没有结果时取组内第一行）的字幕版本偏好装载。
    let anchors: Vec<Uuid> = page
        .iter()
        .map(|item| {
            item.representative()
                .map_or(item.group.song_ids[0], |r| r.song_id)
        })
        .collect();
    let sources = songbook_worker::load_sources(&*db, &anchors).await?;
    let sessions: Vec<Uuid> = page.iter().map(|i| i.session.session_id).collect();
    let defaults = crate::recognition::default_subtitle_runs(&*db, &sessions).await?;
    let mut list = Vec::with_capacity(page.len());
    for item in page {
        let anchor = item
            .representative()
            .map_or(item.group.song_ids[0], |r| r.song_id);
        let (asr_text, asr_chars) = match sources.iter().find(|s| s.song_id == anchor) {
            Some(source) => {
                let (segments, _) = songbook_worker::subtitle_window(
                    &*db,
                    source,
                    defaults.get(&item.session.session_id).copied(),
                    source.start_ms.saturating_sub(SCORE_PAD_MS),
                    source.end_ms.saturating_add(SCORE_PAD_MS),
                )
                .await?;
                let text: String = segments
                    .iter()
                    .map(|s| s.text.as_str())
                    .collect::<Vec<_>>()
                    .join(" ");
                let chars = text.chars().count();
                (text.chars().take(MAX_ASR_TEXT).collect::<String>(), chars)
            }
            None => (String::new(), 0),
        };
        let row = matches.get(&anchor);
        let identification = identify_group(&item.group.song_ids, &matches);
        let session_title = item.session.title.clone();
        list.push(json!({
            "song_id": anchor,
            "song_ids": item.group.song_ids,
            "session_id": item.session.session_id,
            "streamer_uid": item.session.streamer_uid,
            "streamer_name": item.session.streamer_name,
            "session_title": session_title,
            "live_start_ms": item.session.live_start_ms,
            "start_ms": item.group.start_ms,
            "end_ms": item.group.end_ms,
            "singing_ms": item.group.singing_ms,
            "performance_type": item.group.performance_type,
            "announced_title": item.group.title_guess,
            "needs_review": item.group.needs_review,
            "source_count": item.group.source_count,
            "identification": identification.json(),
            "candidates": row.map(|r| r.candidates.clone()).unwrap_or_else(|| json!([])),
            "asr_text": asr_text,
            "asr_chars": asr_chars,
        }));
    }
    Ok(Json(json!({"items": list, "next_cursor": next_cursor})))
}

#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields)]
pub(crate) struct DecisionBody {
    #[serde(default)]
    action: String,
    library_song_id: Option<Uuid>,
}

/// `PUT /api/v1/admin/songbook/matches/{song_id}`：confirm / correct / reject / reset。
pub(crate) async fn decide(
    State(state): State<Arc<Archive>>,
    Extension(actor): Extension<Account>,
    Path(song_id): Path<String>,
    payload: Result<Json<Value>, JsonRejection>,
) -> Result<Json<Value>, ApiError> {
    let song_id = parse_uuid(&song_id, "unknown song")?;
    let DecisionBody {
        action,
        library_song_id,
    }: DecisionBody = parse_body(payload)?;
    let decision = match action.as_str() {
        "confirm" => Decision::Confirm,
        "correct" => {
            Decision::Correct(library_song_id.ok_or_else(|| ApiError::invalid("invalid action"))?)
        }
        "reject" => Decision::Reject,
        "reset" => Decision::Reset,
        _ => return Err(ApiError::invalid("invalid action")),
    };
    let mut db = state.connect().await?;
    let tx = db.transaction().await?;
    let session = tx
        .query_opt(
            "SELECT session_id FROM ll_songs WHERE song_id=$1",
            &[&song_id],
        )
        .await?
        .ok_or_else(|| ApiError::not_found("unknown song"))?
        .get::<_, Uuid>(0);
    crate::session_lock(&tx, &session).await?;
    let affected = state
        .decide_song_match(&tx, actor.id, song_id, decision)
        .await?;
    let audit_action = match action.as_str() {
        "confirm" => "confirm_song_match",
        "correct" => "correct_song_match",
        "reject" => "reject_song_match",
        _ => "reset_song_match",
    };
    let target = match library_song_id {
        Some(id) => format!("{song_id} -> {id}"),
        None => song_id.to_string(),
    };
    audit(&tx, actor.id, audit_action, target).await?;
    tx.commit().await?;
    let matches = load_matches(&*db, &affected).await?;
    Ok(Json(json!({
        "affected_song_ids": affected,
        "identification": identify_group(&affected, &matches).json(),
    })))
}

#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields)]
pub(crate) struct RescanBody {
    #[serde(default)]
    scope: String,
    session_id: Option<Uuid>,
    streamer_uid: Option<String>,
}

/// `POST /api/v1/admin/songbook/rescan`：同步重算最多 500 条，其余标记为过期留给 worker。
pub(crate) async fn rescan(
    State(state): State<Arc<Archive>>,
    Extension(actor): Extension<Account>,
    payload: Result<Json<Value>, JsonRejection>,
) -> Result<Json<Value>, ApiError> {
    let body: RescanBody = parse_body(payload)?;
    let base = format!(
        "{} SELECT {SOURCE_COLUMNS_CTE} FROM sources s
         LEFT JOIN ll_song_matches m ON m.song_id=s.song_id
         WHERE (m.song_id IS NULL OR m.status NOT IN ('confirmed','rejected'))",
        sources_cte()
    );
    let db = state.connect().await?;
    let (sources, target) = match body.scope.as_str() {
        "session" => {
            let session = body
                .session_id
                .ok_or_else(|| ApiError::invalid("invalid scope"))?;
            let rows = db
                .query(
                    &format!(
                        "{base} AND s.session_id=$1 ORDER BY s.session_id,s.start_ms,s.song_id"
                    ),
                    &[&session],
                )
                .await?;
            (sources(rows), format!("session:{session}"))
        }
        "streamer" => {
            let uid = body
                .streamer_uid
                .ok_or_else(|| ApiError::invalid("invalid scope"))?;
            let rows = db
                .query(
                    &format!(
                        "{base} AND s.session_id IN (SELECT session_id FROM ll_sessions WHERE streamer_uid=$1)
                         ORDER BY s.session_id,s.start_ms,s.song_id"
                    ),
                    &[&uid],
                )
                .await?;
            (sources(rows), format!("streamer:{uid}"))
        }
        "all" => (
            sources(
                db.query(
                    &format!("{base} ORDER BY s.session_id,s.start_ms,s.song_id"),
                    &[],
                )
                .await?,
            ),
            "all".to_string(),
        ),
        _ => return Err(ApiError::invalid("invalid scope")),
    };
    let queued = sources.len();
    let (batch, rest) = sources.split_at(queued.min(RESCAN_LIMIT));
    let processed = {
        let _guard = state.songbook_gate().lock().await;
        state.rematch(&*db, batch).await?;
        batch.len()
    };
    let rest_ids: Vec<Uuid> = rest.iter().map(|s| s.song_id).collect();
    // 留给 worker 的行标成过期（版本号落后于任何真实版本）。
    db.execute(
        "UPDATE ll_song_matches SET library_revision=-1
         WHERE song_id=ANY($1) AND status NOT IN ('confirmed','rejected')",
        &[&rest_ids],
    )
    .await?;
    let mut audit_db = state.connect().await?;
    let tx = audit_db.transaction().await?;
    audit(
        &tx,
        actor.id,
        "rescan_songbook",
        format!("{target} · {queued}"),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(json!({
        "queued": queued,
        "processed": processed,
        "remaining": rest.len(),
    })))
}

fn sources(rows: Vec<Row>) -> Vec<Source> {
    rows.iter().map(Source::from_row).collect()
}
