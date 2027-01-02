//! 主播「会唱歌单」（可点曲目）的公开查询与管理端维护接口。
//!
//! - 公开接口 `GET /api/v1/streamers/{uid}/repertoire` 带适合 CDN 缓存的响应头，
//!   同时附上每首已关联曲库歌曲在该主播历史直播里的真实演唱统计。
//! - 管理接口支持手工增删改、批量导入（merge / overwrite）、从历史识别同步、
//!   以及已识别曲目的软隐藏（避免下次识别或同步又把它加回来）。

use std::collections::{BTreeSet, HashMap, HashSet};
use std::sync::Arc;

use axum::{
    body::Bytes,
    extract::{rejection::JsonRejection, Path, Query, State},
    http::{header::CACHE_CONTROL, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    Extension, Json,
};
use serde::{Deserialize, Deserializer};
use serde_json::{json, Value};
use tokio_postgres::{GenericClient, Row, Transaction};
use uuid::Uuid;

use crate::{
    auth::{audit, Account},
    songbook::{self, StreamerSongStat},
    songbook_match::normalize,
    ApiError, Archive,
};

const MAX_UID_CHARS: usize = 64;
const MAX_TITLE_CHARS: usize = 200;
const MAX_ARTIST_CHARS: usize = 200;
const MAX_LANGUAGE_CHARS: usize = 16;
const MAX_TAG_CHARS: usize = 40;
const MAX_TAGS: usize = 10;
const MAX_REMARK_CHARS: usize = 300;
const MAX_CLIP_URL_CHARS: usize = 500;
const MAX_IMPORT_ITEMS: usize = 5000;
const MAX_REPERTOIRE_PER_STREAMER: i64 = 5000;
const MAX_IMPORT_ERRORS: usize = 20;
const DEFAULT_PAGE_SIZE: i32 = 30;
const MIN_PAGE_SIZE: i32 = 10;
const MAX_PAGE_SIZE: i32 = 200;

#[derive(Debug, Clone)]
struct RepertoireSettings {
    display_mode: String,
    page_size: i32,
}

impl Default for RepertoireSettings {
    fn default() -> Self {
        Self {
            display_mode: "all".to_string(),
            page_size: DEFAULT_PAGE_SIZE,
        }
    }
}

impl RepertoireSettings {
    fn json(&self) -> Value {
        json!({
            "display_mode": self.display_mode,
            "page_size": self.page_size,
        })
    }
}

async fn load_settings(
    db: &impl GenericClient,
    uid: &str,
) -> Result<RepertoireSettings, ApiError> {
    let row = db
        .query_opt(
            "SELECT display_mode, page_size FROM ll_streamer_repertoire_settings WHERE streamer_uid=$1",
            &[&uid],
        )
        .await?;
    Ok(match row {
        Some(r) => RepertoireSettings {
            display_mode: r.get(0),
            page_size: r.get(1),
        },
        None => RepertoireSettings::default(),
    })
}

const PUBLIC_CACHE_CONTROL: &str = "public, max-age=60, stale-while-revalidate=300";

fn double_option_uuid<'de, D>(deserializer: D) -> Result<Option<Option<Uuid>>, D::Error>
where
    D: Deserializer<'de>,
{
    Option::<Uuid>::deserialize(deserializer).map(Some)
}

fn is_unique_violation(error: &tokio_postgres::Error) -> bool {
    error.code() == Some(&tokio_postgres::error::SqlState::UNIQUE_VIOLATION)
}

fn valid_uid(raw: &str) -> Result<String, ApiError> {
    let uid = raw.trim();
    if uid.is_empty() || uid.chars().count() > MAX_UID_CHARS || uid.chars().any(char::is_control) {
        return Err(ApiError::invalid("invalid streamer uid"));
    }
    Ok(uid.to_string())
}

fn parse_uuid(raw: &str, error: &'static str) -> Result<Uuid, ApiError> {
    Uuid::parse_str(raw).map_err(|_| ApiError::not_found(error))
}

fn parse_body<T: serde::de::DeserializeOwned>(
    payload: Result<Json<Value>, JsonRejection>,
) -> Result<T, ApiError> {
    let Json(value) =
        payload.map_err(|rejection| ApiError::invalid_owned(rejection.body_text()))?;
    serde_json::from_value(value).map_err(|error| ApiError::invalid_owned(error.to_string()))
}

fn clean_tags(tags: &[String]) -> Result<Vec<String>, ApiError> {
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    for raw in tags {
        let tag = raw.trim();
        if tag.is_empty() {
            continue;
        }
        if tag.chars().count() > MAX_TAG_CHARS || tag.chars().any(char::is_control) {
            return Err(ApiError::invalid("invalid tags"));
        }
        if seen.insert(tag.to_string()) {
            out.push(tag.to_string());
        }
        if out.len() > MAX_TAGS {
            return Err(ApiError::invalid("invalid tags"));
        }
    }
    Ok(out)
}

fn clean_remark(raw: &str) -> Result<String, ApiError> {
    let remark = raw.trim();
    if remark.chars().count() > MAX_REMARK_CHARS || remark.chars().any(char::is_control) {
        return Err(ApiError::invalid("invalid remark"));
    }
    Ok(remark.to_string())
}

fn clean_clip_url(raw: Option<&str>) -> Result<Option<String>, ApiError> {
    let Some(text) = raw else {
        return Ok(None);
    };
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    if trimmed.chars().count() > MAX_CLIP_URL_CHARS || trimmed.chars().any(char::is_control) {
        return Err(ApiError::invalid("invalid clip_url"));
    }
    if (trimmed.starts_with("BV") || trimmed.starts_with("bv"))
        && trimmed.len() >= 12
        && trimmed.bytes().all(|b| b.is_ascii_alphanumeric())
    {
        return Ok(Some(format!("https://www.bilibili.com/video/{trimmed}")));
    }
    if trimmed.starts_with("https://") || trimmed.starts_with("http://") {
        return Ok(Some(trimmed.to_string()));
    }
    Err(ApiError::invalid("invalid clip_url"))
}

fn clean_language(raw: Option<&str>) -> Result<Option<String>, ApiError> {
    let Some(text) = raw else {
        return Ok(None);
    };
    let lang = text.trim();
    if lang.is_empty() {
        return Ok(None);
    }
    if lang.chars().count() > MAX_LANGUAGE_CHARS || lang.chars().any(char::is_control) {
        return Err(ApiError::invalid("invalid language"));
    }
    Ok(Some(lang.to_string()))
}

fn clean_title(raw: &str) -> Result<(String, String), ApiError> {
    let title = raw.trim();
    if title.is_empty()
        || title.chars().count() > MAX_TITLE_CHARS
        || title.chars().any(char::is_control)
    {
        return Err(ApiError::invalid("invalid title"));
    }
    let norm = normalize(title);
    if norm.is_empty() {
        return Err(ApiError::invalid("invalid title"));
    }
    Ok((title.to_string(), norm))
}

fn clean_artist(raw: &str) -> Result<(String, String), ApiError> {
    let artist = raw.trim();
    if artist.chars().count() > MAX_ARTIST_CHARS || artist.chars().any(char::is_control) {
        return Err(ApiError::invalid("invalid artist"));
    }
    Ok((artist.to_string(), normalize(artist)))
}

struct RepertoireFields {
    title: String,
    artist: String,
    normalized_title: String,
    normalized_artist: String,
    language: Option<String>,
    tags: Vec<String>,
    remark: String,
    clip_url: Option<String>,
    featured: bool,
    library_song_id: Option<Uuid>,
}

async fn resolve_library_song(
    db: &impl GenericClient,
    explicit: Option<Uuid>,
    norm_title: &str,
    norm_artist: &str,
) -> Result<Option<Uuid>, ApiError> {
    if let Some(id) = explicit {
        let ok = db
            .query_opt(
                "SELECT 1 FROM ll_library_songs WHERE id=$1 AND NOT disabled",
                &[&id],
            )
            .await?
            .is_some();
        if !ok {
            return Err(ApiError::not_found("unknown library song"));
        }
        return Ok(Some(id));
    }
    if let Some(row) = db
        .query_opt(
            "SELECT id FROM ll_library_songs
             WHERE NOT disabled AND normalized_title=$1 AND normalized_artist=$2
             LIMIT 1",
            &[&norm_title, &norm_artist],
        )
        .await?
    {
        return Ok(Some(row.get(0)));
    }
    if norm_artist.is_empty() {
        let rows = db
            .query(
                "SELECT id FROM ll_library_songs
                 WHERE NOT disabled AND normalized_title=$1
                 LIMIT 2",
                &[&norm_title],
            )
            .await?;
        if rows.len() == 1 {
            return Ok(Some(rows[0].get(0)));
        }
    }
    Ok(None)
}

/// 曲库新增或编辑后，把未关联的同名同歌手歌单项自动关联上。
pub(crate) async fn link_library_song(
    tx: &Transaction<'_>,
    library_song_id: Uuid,
    title: &str,
    artist: &str,
) -> Result<(), ApiError> {
    let norm_title = normalize(title);
    if norm_title.is_empty() {
        return Ok(());
    }
    let norm_artist = normalize(artist);
    tx.execute(
        "UPDATE ll_streamer_repertoire
         SET library_song_id=$1, updated_at=now()
         WHERE library_song_id IS NULL
           AND normalized_title=$2
           AND (normalized_artist=$3 OR normalized_artist='')",
        &[&library_song_id, &norm_title, &norm_artist],
    )
    .await?;
    Ok(())
}

/// 演唱识别结果为 `auto` 或人工 `confirmed` 后，自动收录进对应主播的会唱歌单。
/// 冲突时不改动既有行的 `hidden`、`source`、`title`、`artist`、`tags`、`remark`、`featured`，
/// 仅补全原本缺失的 `library_song_id` / `language`。
pub(crate) async fn sync_recognized_song_ids(
    db: &impl GenericClient,
    song_ids: &[Uuid],
) -> Result<(), ApiError> {
    if song_ids.is_empty() {
        return Ok(());
    }
    db.execute(
        "INSERT INTO ll_streamer_repertoire
             (streamer_uid, library_song_id, title, artist, normalized_title, normalized_artist,
              language, source, hidden)
         SELECT DISTINCT ON (ss.streamer_uid, l.normalized_title, l.normalized_artist)
                ss.streamer_uid, l.id, l.title, l.artist, l.normalized_title, l.normalized_artist,
                l.language, 'recognized', false
         FROM ll_song_matches m
         JOIN ll_songs s ON s.song_id = m.song_id
         JOIN ll_sessions ss ON ss.session_id = s.session_id
         JOIN ll_library_songs l ON l.id = m.library_song_id
         WHERE m.song_id = ANY($1)
           AND m.status IN ('auto', 'confirmed')
           AND ss.withdrawn_at_ms IS NULL
           AND NOT ss.merge_empty
           AND NOT l.disabled
         ORDER BY ss.streamer_uid, l.normalized_title, l.normalized_artist
         ON CONFLICT (streamer_uid, normalized_title, normalized_artist) DO UPDATE
            SET library_song_id = COALESCE(ll_streamer_repertoire.library_song_id, EXCLUDED.library_song_id),
                language = COALESCE(ll_streamer_repertoire.language, EXCLUDED.language),
                updated_at = CASE
                    WHEN ll_streamer_repertoire.library_song_id IS NULL AND EXCLUDED.library_song_id IS NOT NULL
                    THEN now()
                    ELSE ll_streamer_repertoire.updated_at
                END",
        &[&song_ids],
    )
    .await?;
    Ok(())
}

struct RepertoireRow {
    id: Uuid,
    streamer_uid: String,
    library_song_id: Option<Uuid>,
    title: String,
    artist: String,
    normalized_title: String,
    normalized_artist: String,
    language: Option<String>,
    tags: Vec<String>,
    remark: String,
    clip_url: Option<String>,
    featured: bool,
    source: String,
    hidden: bool,
    created_at_ms: i64,
    updated_at_ms: i64,
}

const ROW_COLUMNS: &str =
    "r.id, r.streamer_uid,
     CASE WHEN l.id IS NOT NULL AND NOT l.disabled THEN r.library_song_id ELSE NULL END,
     r.title, r.artist, r.normalized_title, r.normalized_artist,
     r.language, r.tags, r.remark, r.clip_url, r.featured, r.source, r.hidden,
     (extract(epoch FROM r.created_at) * 1000)::bigint,
     (extract(epoch FROM r.updated_at) * 1000)::bigint";

impl RepertoireRow {
    fn from_row(row: &Row) -> Self {
        Self {
            id: row.get(0),
            streamer_uid: row.get(1),
            library_song_id: row.get(2),
            title: row.get(3),
            artist: row.get(4),
            normalized_title: row.get(5),
            normalized_artist: row.get(6),
            language: row.get(7),
            tags: row.get(8),
            remark: row.get(9),
            clip_url: row.get(10),
            featured: row.get(11),
            source: row.get(12),
            hidden: row.get(13),
            created_at_ms: row.get(14),
            updated_at_ms: row.get(15),
        }
    }

    fn json(&self, stat: Option<&StreamerSongStat>, include_admin_fields: bool) -> Value {
        let mut obj = json!({
            "id": self.id,
            "streamer_uid": self.streamer_uid,
            "library_song_id": self.library_song_id,
            "title": self.title,
            "artist": self.artist,
            "language": self.language,
            "tags": self.tags,
            "remark": self.remark,
            "clip_url": self.clip_url,
            "featured": self.featured,
            "source": self.source,
            "sing_count": stat.map_or(0, |s| s.sing_count),
            "session_count": stat.map_or(0, |s| s.session_count),
            "first_sung_at_ms": stat.map(|s| s.first_sung_at_ms),
            "last_sung_at_ms": stat.map(|s| s.last_sung_at_ms),
            "created_at_ms": self.created_at_ms,
            "updated_at_ms": self.updated_at_ms,
        });
        if include_admin_fields {
            obj["hidden"] = json!(self.hidden);
        }
        obj
    }
}

async fn load_rows(
    db: &impl GenericClient,
    uid: &str,
    include_hidden: bool,
) -> Result<Vec<RepertoireRow>, ApiError> {
    let sql = format!(
        "SELECT {ROW_COLUMNS}
         FROM ll_streamer_repertoire r
         LEFT JOIN ll_library_songs l ON l.id = r.library_song_id
         WHERE r.streamer_uid = $1 AND ($2::boolean OR NOT r.hidden)
         ORDER BY r.featured DESC, r.updated_at DESC, r.id"
    );
    Ok(db
        .query(&sql, &[&uid, &include_hidden])
        .await?
        .iter()
        .map(RepertoireRow::from_row)
        .collect())
}

async fn load_row(db: &impl GenericClient, uid: &str, id: Uuid) -> Result<Option<RepertoireRow>, ApiError> {
    let sql = format!(
        "SELECT {ROW_COLUMNS}
         FROM ll_streamer_repertoire r
         LEFT JOIN ll_library_songs l ON l.id = r.library_song_id
         WHERE r.streamer_uid = $1 AND r.id = $2"
    );
    Ok(db
        .query_opt(&sql, &[&uid, &id])
        .await?
        .as_ref()
        .map(RepertoireRow::from_row))
}

fn matches_q(row: &RepertoireRow, q_lower: &str) -> bool {
    row.title.to_lowercase().contains(q_lower)
        || row.artist.to_lowercase().contains(q_lower)
        || row.remark.to_lowercase().contains(q_lower)
        || row.tags.iter().any(|t| t.to_lowercase().contains(q_lower))
}

// ---- 公开接口 ----

#[derive(Deserialize)]
pub(crate) struct PublicListQuery {
    q: Option<String>,
    tag: Option<String>,
    language: Option<String>,
    source: Option<String>,
    featured: Option<bool>,
    sort: Option<String>,
}

/// `GET /api/v1/streamers/{uid}/repertoire`：公开读取主播的「会唱歌单」。
pub(crate) async fn public_list(
    State(state): State<Arc<Archive>>,
    Path(uid): Path<String>,
    Query(query): Query<PublicListQuery>,
) -> Result<Response, ApiError> {
    let uid = valid_uid(&uid)?;
    let sort = query.sort.as_deref().unwrap_or("default");
    if !matches!(sort, "default" | "count" | "recent" | "title") {
        return Err(ApiError::invalid("invalid sort"));
    }
    if let Some(source) = query.source.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        if !matches!(source, "manual" | "import" | "recognized") {
            return Err(ApiError::invalid("invalid source"));
        }
    }
    let db = state.connect().await?;
    let all_rows = load_rows(&*db, &uid, false).await?;
    let stats = songbook::streamer_song_stats(&*db, &uid).await?;
    let settings = load_settings(&*db, &uid).await?;

    let mut tags = BTreeSet::new();
    let mut languages = BTreeSet::new();
    let mut max_updated_at_ms: Option<i64> = None;
    for row in &all_rows {
        for tag in &row.tags {
            tags.insert(tag.clone());
        }
        if let Some(lang) = &row.language {
            languages.insert(lang.clone());
        }
        max_updated_at_ms = Some(max_updated_at_ms.map_or(row.updated_at_ms, |m| m.max(row.updated_at_ms)));
    }

    let q_lower = query
        .q
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_lowercase());
    let tag_filter = query.tag.as_deref().map(str::trim).filter(|s| !s.is_empty());
    let lang_filter = query
        .language
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_lowercase());
    let source_filter = query
        .source
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let mut rows: Vec<&RepertoireRow> = all_rows
        .iter()
        .filter(|row| {
            if let Some(q) = &q_lower {
                if !matches_q(row, q) {
                    return false;
                }
            }
            if let Some(tag) = tag_filter {
                if !row.tags.iter().any(|t| t == tag) {
                    return false;
                }
            }
            if let Some(lang) = &lang_filter {
                if !row
                    .language
                    .as_deref()
                    .is_some_and(|l| l.to_lowercase() == *lang)
                {
                    return false;
                }
            }
            if let Some(src) = source_filter {
                if row.source != src {
                    return false;
                }
            }
            if let Some(featured) = query.featured {
                if row.featured != featured {
                    return false;
                }
            }
            true
        })
        .collect();

    let stat_of = |row: &RepertoireRow| row.library_song_id.and_then(|id| stats.get(&id));
    match sort {
        "count" => rows.sort_by_key(|row| {
            let st = stat_of(row);
            (
                -st.map_or(0, |s| s.sing_count),
                !row.featured,
                -st.map_or(i64::MIN, |s| s.last_sung_at_ms),
                row.normalized_title.as_str(),
                row.id,
            )
        }),
        "recent" => rows.sort_by_key(|row| {
            let st = stat_of(row);
            (
                -st.map_or(i64::MIN, |s| s.last_sung_at_ms),
                -st.map_or(0, |s| s.sing_count),
                !row.featured,
                -row.updated_at_ms,
                row.id,
            )
        }),
        "title" => rows.sort_by_key(|row| {
            (
                row.normalized_title.as_str(),
                row.normalized_artist.as_str(),
                row.id,
            )
        }),
        _ => rows.sort_by_key(|row| {
            let st = stat_of(row);
            (
                !row.featured,
                -st.map_or(0, |s| s.sing_count),
                -row.updated_at_ms,
                row.normalized_title.as_str(),
                row.id,
            )
        }),
    }

    let items: Vec<Value> = rows
        .iter()
        .map(|row| row.json(stat_of(row), false))
        .collect();
    let body = json!({
        "streamer_uid": uid,
        "total": items.len(),
        "tags": tags.into_iter().collect::<Vec<_>>(),
        "languages": languages.into_iter().collect::<Vec<_>>(),
        "updated_at_ms": max_updated_at_ms,
        "settings": settings.json(),
        "items": items,
    });
    let mut response = Json(body).into_response();
    response.headers_mut().insert(
        CACHE_CONTROL,
        HeaderValue::from_static(PUBLIC_CACHE_CONTROL),
    );
    Ok(response)
}

// ---- 管理接口 ----

#[derive(Deserialize)]
pub(crate) struct AdminListQuery {
    q: Option<String>,
    source: Option<String>,
    include_hidden: Option<bool>,
}

/// `GET /api/v1/admin/streamers/{uid}/repertoire`
pub(crate) async fn admin_list(
    State(state): State<Arc<Archive>>,
    Extension(_actor): Extension<Account>,
    Path(uid): Path<String>,
    Query(query): Query<AdminListQuery>,
) -> Result<Json<Value>, ApiError> {
    let uid = valid_uid(&uid)?;
    if let Some(source) = query.source.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        if !matches!(source, "manual" | "import" | "recognized") {
            return Err(ApiError::invalid("invalid source"));
        }
    }
    let include_hidden = query.include_hidden.unwrap_or(false);
    let db = state.connect().await?;
    let all_rows = load_rows(&*db, &uid, true).await?;
    let stats = songbook::streamer_song_stats(&*db, &uid).await?;
    let settings = load_settings(&*db, &uid).await?;

    let mut active_count = 0i64;
    let mut hidden_count = 0i64;
    let mut recognized_count = 0i64;
    let mut manual_count = 0i64;
    let mut import_count = 0i64;
    let mut tags = BTreeSet::new();
    for row in &all_rows {
        if row.hidden {
            hidden_count += 1;
        } else {
            active_count += 1;
            match row.source.as_str() {
                "recognized" => recognized_count += 1,
                "import" => import_count += 1,
                _ => manual_count += 1,
            }
            for tag in &row.tags {
                tags.insert(tag.clone());
            }
        }
    }

    let q_lower = query
        .q
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_lowercase());
    let source_filter = query
        .source
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let items: Vec<Value> = all_rows
        .iter()
        .filter(|row| {
            if !include_hidden && row.hidden {
                return false;
            }
            if let Some(src) = source_filter {
                if row.source != src {
                    return false;
                }
            }
            if let Some(q) = &q_lower {
                if !matches_q(row, q) {
                    return false;
                }
            }
            true
        })
        .map(|row| {
            let st = row.library_song_id.and_then(|id| stats.get(&id));
            row.json(st, true)
        })
        .collect();

    Ok(Json(json!({
        "streamer_uid": uid,
        "total": items.len(),
        "active_count": active_count,
        "hidden_count": hidden_count,
        "recognized_count": recognized_count,
        "manual_count": manual_count,
        "import_count": import_count,
        "tags": tags.into_iter().collect::<Vec<_>>(),
        "settings": settings.json(),
        "items": items,
    })))
}

#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct CreateBody {
    title: String,
    #[serde(default)]
    artist: String,
    language: Option<String>,
    #[serde(default)]
    tags: Vec<String>,
    #[serde(default)]
    remark: String,
    clip_url: Option<String>,
    #[serde(default)]
    featured: bool,
    library_song_id: Option<Uuid>,
}

/// `POST /api/v1/admin/streamers/{uid}/repertoire`
pub(crate) async fn admin_create(
    State(state): State<Arc<Archive>>,
    Extension(actor): Extension<Account>,
    Path(uid): Path<String>,
    payload: Result<Json<Value>, JsonRejection>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let uid = valid_uid(&uid)?;
    let body: CreateBody = parse_body(payload)?;
    let (title, norm_title) = clean_title(&body.title)?;
    let (artist, norm_artist) = clean_artist(&body.artist)?;
    let language = clean_language(body.language.as_deref())?;
    let tags = clean_tags(&body.tags)?;
    let remark = clean_remark(&body.remark)?;
    let clip_url = clean_clip_url(body.clip_url.as_deref())?;

    let mut db = state.connect().await?;
    let tx = db.transaction().await?;
    let library_song_id =
        resolve_library_song(&tx, body.library_song_id, &norm_title, &norm_artist).await?;

    let existing = tx
        .query_opt(
            "SELECT id, hidden FROM ll_streamer_repertoire
             WHERE streamer_uid=$1 AND normalized_title=$2 AND normalized_artist=$3
             FOR UPDATE",
            &[&uid, &norm_title, &norm_artist],
        )
        .await?;

    let id = if let Some(row) = existing {
        let existing_id: Uuid = row.get(0);
        let hidden: bool = row.get(1);
        if !hidden {
            return Err(ApiError::conflict("song already in repertoire"));
        }
        tx.execute(
            "UPDATE ll_streamer_repertoire
             SET title=$2, artist=$3, library_song_id=$4, language=$5, tags=$6,
                 remark=$7, clip_url=$8, featured=$9, source='manual', hidden=false,
                 created_by=$10, updated_at=now()
             WHERE id=$1",
            &[
                &existing_id,
                &title,
                &artist,
                &library_song_id,
                &language,
                &tags,
                &remark,
                &clip_url,
                &body.featured,
                &actor.id,
            ],
        )
        .await?;
        existing_id
    } else {
        let count: i64 = tx
            .query_one(
                "SELECT count(*) FROM ll_streamer_repertoire WHERE streamer_uid=$1 AND NOT hidden",
                &[&uid],
            )
            .await?
            .get(0);
        if count >= MAX_REPERTOIRE_PER_STREAMER {
            return Err(ApiError::invalid("repertoire limit reached"));
        }
        let new_id = Uuid::new_v4();
        tx.execute(
            "INSERT INTO ll_streamer_repertoire
                 (id, streamer_uid, library_song_id, title, artist, normalized_title,
                  normalized_artist, language, tags, remark, clip_url, featured, source, hidden, created_by)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'manual',false,$13)",
            &[
                &new_id,
                &uid,
                &library_song_id,
                &title,
                &artist,
                &norm_title,
                &norm_artist,
                &language,
                &tags,
                &remark,
                &clip_url,
                &body.featured,
                &actor.id,
            ],
        )
        .await?;
        new_id
    };

    audit(&tx, actor.id, "add_repertoire_song", format!("{uid}:{id}")).await?;
    let row = load_row(&tx, &uid, id)
        .await?
        .ok_or_else(ApiError::unavailable)?;
    let stats = songbook::streamer_song_stats(&tx, &uid).await?;
    tx.commit().await?;
    let st = row.library_song_id.and_then(|sid| stats.get(&sid));
    Ok((StatusCode::CREATED, Json(row.json(st, true))))
}

#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct EditBody {
    title: Option<String>,
    artist: Option<String>,
    language: Option<String>,
    tags: Option<Vec<String>>,
    remark: Option<String>,
    clip_url: Option<String>,
    featured: Option<bool>,
    hidden: Option<bool>,
    #[serde(default, deserialize_with = "double_option_uuid")]
    library_song_id: Option<Option<Uuid>>,
}

/// `PATCH /api/v1/admin/streamers/{uid}/repertoire/{id}`
pub(crate) async fn admin_edit(
    State(state): State<Arc<Archive>>,
    Extension(actor): Extension<Account>,
    Path((uid, raw_id)): Path<(String, String)>,
    payload: Result<Json<Value>, JsonRejection>,
) -> Result<Json<Value>, ApiError> {
    let uid = valid_uid(&uid)?;
    let id = parse_uuid(&raw_id, "unknown repertoire song")?;
    let body: EditBody = parse_body(payload)?;

    let mut db = state.connect().await?;
    let tx = db.transaction().await?;
    let current = tx
        .query_opt(
            "SELECT title, artist, language, tags, remark, clip_url, featured, hidden, library_song_id
             FROM ll_streamer_repertoire WHERE id=$1 AND streamer_uid=$2 FOR UPDATE",
            &[&id, &uid],
        )
        .await?
        .ok_or_else(|| ApiError::not_found("unknown repertoire song"))?;

    let raw_title = body.title.unwrap_or_else(|| current.get(0));
    let (title, normalized_title) = clean_title(&raw_title)?;
    let raw_artist = body.artist.unwrap_or_else(|| current.get(1));
    let (artist, normalized_artist) = clean_artist(&raw_artist)?;
    let language = match body.language {
        Some(raw) => clean_language(Some(&raw))?,
        None => current.get(2),
    };
    let tags = match body.tags {
        Some(raw) => clean_tags(&raw)?,
        None => current.get(3),
    };
    let remark = match body.remark {
        Some(raw) => clean_remark(&raw)?,
        None => current.get(4),
    };
    let clip_url = match body.clip_url {
        Some(raw) => clean_clip_url(Some(&raw))?,
        None => current.get(5),
    };
    let featured = body.featured.unwrap_or_else(|| current.get(6));
    let hidden = body.hidden.unwrap_or_else(|| current.get(7));
    let library_song_id = match body.library_song_id {
        Some(None) => None,
        Some(Some(explicit)) => resolve_library_song(&tx, Some(explicit), &normalized_title, &normalized_artist).await?,
        None => current.get(8),
    };

    let result = tx
        .execute(
            "UPDATE ll_streamer_repertoire
             SET title=$2, artist=$3, normalized_title=$4, normalized_artist=$5,
                 language=$6, tags=$7, remark=$8, clip_url=$9, featured=$10, hidden=$11,
                 library_song_id=$12, updated_at=now()
             WHERE id=$1",
            &[
                &id,
                &title,
                &artist,
                &normalized_title,
                &normalized_artist,
                &language,
                &tags,
                &remark,
                &clip_url,
                &featured,
                &hidden,
                &library_song_id,
            ],
        )
        .await;
    match result {
        Ok(_) => {}
        Err(error) if is_unique_violation(&error) => {
            return Err(ApiError::conflict("song already in repertoire"))
        }
        Err(error) => return Err(error.into()),
    }

    audit(&tx, actor.id, "edit_repertoire_song", format!("{uid}:{id}")).await?;
    let row = load_row(&tx, &uid, id)
        .await?
        .ok_or_else(ApiError::unavailable)?;
    let stats = songbook::streamer_song_stats(&tx, &uid).await?;
    tx.commit().await?;
    let st = row.library_song_id.and_then(|sid| stats.get(&sid));
    Ok(Json(row.json(st, true)))
}

#[derive(Deserialize)]
pub(crate) struct DeleteQuery {
    hard: Option<bool>,
}

/// `DELETE /api/v1/admin/streamers/{uid}/repertoire/{id}`
/// 已识别收录的曲目默认软隐藏（`hidden = true`），防止下次识别或同步又自动加回。
pub(crate) async fn admin_delete(
    State(state): State<Arc<Archive>>,
    Extension(actor): Extension<Account>,
    Path((uid, raw_id)): Path<(String, String)>,
    Query(query): Query<DeleteQuery>,
) -> Result<StatusCode, ApiError> {
    let uid = valid_uid(&uid)?;
    let id = parse_uuid(&raw_id, "unknown repertoire song")?;
    let hard = query.hard.unwrap_or(false);

    let mut db = state.connect().await?;
    let tx = db.transaction().await?;
    let row = tx
        .query_opt(
            "SELECT source FROM ll_streamer_repertoire WHERE id=$1 AND streamer_uid=$2 FOR UPDATE",
            &[&id, &uid],
        )
        .await?
        .ok_or_else(|| ApiError::not_found("unknown repertoire song"))?;
    let source: String = row.get(0);

    if source == "recognized" && !hard {
        tx.execute(
            "UPDATE ll_streamer_repertoire SET hidden=true, updated_at=now() WHERE id=$1",
            &[&id],
        )
        .await?;
    } else {
        tx.execute("DELETE FROM ll_streamer_repertoire WHERE id=$1", &[&id])
            .await?;
    }

    audit(&tx, actor.id, "remove_repertoire_song", format!("{uid}:{id}")).await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct ImportItem {
    #[serde(default)]
    title: String,
    #[serde(default)]
    artist: String,
    language: Option<String>,
    #[serde(default)]
    tags: Vec<String>,
    #[serde(default)]
    remark: String,
    clip_url: Option<String>,
    #[serde(default)]
    featured: bool,
}

#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct ImportBody {
    mode: Option<String>,
    #[serde(default)]
    items: Vec<ImportItem>,
}

/// `POST /api/v1/admin/streamers/{uid}/repertoire/import`
pub(crate) async fn admin_import(
    State(state): State<Arc<Archive>>,
    Extension(actor): Extension<Account>,
    Path(uid): Path<String>,
    payload: Result<Json<Value>, JsonRejection>,
) -> Result<Json<Value>, ApiError> {
    let uid = valid_uid(&uid)?;
    let body: ImportBody = parse_body(payload)?;
    let mode = body.mode.as_deref().unwrap_or("merge");
    if !matches!(mode, "merge" | "overwrite") {
        return Err(ApiError::invalid("invalid import mode"));
    }
    if body.items.is_empty() || body.items.len() > MAX_IMPORT_ITEMS {
        return Err(ApiError::invalid("invalid import items"));
    }

    let mut db = state.connect().await?;
    let tx = db.transaction().await?;

    // 预载启用中的曲库索引，避免逐条查表。
    let lib_rows = tx
        .query(
            "SELECT id, normalized_title, normalized_artist FROM ll_library_songs WHERE NOT disabled",
            &[],
        )
        .await?;
    let mut lib_exact: HashMap<(String, String), Uuid> = HashMap::with_capacity(lib_rows.len());
    let mut lib_by_title: HashMap<String, Option<Uuid>> = HashMap::new();
    for row in &lib_rows {
        let lid: Uuid = row.get(0);
        let nt: String = row.get(1);
        let na: String = row.get(2);
        lib_exact.insert((nt.clone(), na), lid);
        lib_by_title
            .entry(nt)
            .and_modify(|slot| *slot = None)
            .or_insert(Some(lid));
    }

    let existing_rows = tx
        .query(
            "SELECT id, normalized_title, normalized_artist, hidden, library_song_id, clip_url
             FROM ll_streamer_repertoire WHERE streamer_uid=$1",
            &[&uid],
        )
        .await?;
    let mut existing: HashMap<(String, String), (Uuid, bool, Option<Uuid>, Option<String>)> =
        HashMap::with_capacity(existing_rows.len());
    let mut active_count = 0i64;
    for row in &existing_rows {
        let id: Uuid = row.get(0);
        let nt: String = row.get(1);
        let na: String = row.get(2);
        let hidden: bool = row.get(3);
        let lid: Option<Uuid> = row.get(4);
        let clip: Option<String> = row.get(5);
        if !hidden {
            active_count += 1;
        }
        existing.insert((nt, na), (id, hidden, lid, clip));
    }

    let mut seen_in_batch: HashSet<(String, String)> = HashSet::new();
    let mut imported = 0i64;
    let mut updated = 0i64;
    let mut skipped = 0i64;
    let mut invalid = 0i64;
    let mut errors: Vec<String> = Vec::new();

    for (index, raw) in body.items.into_iter().enumerate() {
        let parsed: Result<RepertoireFields, ApiError> = (|| {
            let (title, normalized_title) = clean_title(&raw.title)?;
            let (artist, normalized_artist) = clean_artist(&raw.artist)?;
            let language = clean_language(raw.language.as_deref())?;
            let tags = clean_tags(&raw.tags)?;
            let remark = clean_remark(&raw.remark)?;
            let clip_url = clean_clip_url(raw.clip_url.as_deref())?;
            let library_song_id = lib_exact
                .get(&(normalized_title.clone(), normalized_artist.clone()))
                .copied()
                .or_else(|| {
                    if normalized_artist.is_empty() {
                        lib_by_title.get(&normalized_title).copied().flatten()
                    } else {
                        None
                    }
                });
            Ok(RepertoireFields {
                title,
                artist,
                normalized_title,
                normalized_artist,
                language,
                tags,
                remark,
                clip_url,
                featured: raw.featured,
                library_song_id,
            })
        })();
        let fields = match parsed {
            Ok(f) => f,
            Err(err) => {
                invalid += 1;
                if errors.len() < MAX_IMPORT_ERRORS {
                    errors.push(format!("第 {} 行：{}", index + 1, err.1));
                }
                continue;
            }
        };

        let key = (fields.normalized_title.clone(), fields.normalized_artist.clone());
        if !seen_in_batch.insert(key.clone()) {
            skipped += 1;
            continue;
        }

        if let Some((row_id, hidden, current_lid, current_clip)) = existing.get(&key).cloned() {
            let merged_lid = current_lid.or(fields.library_song_id);
            if mode == "overwrite" || hidden {
                let next_clip = fields.clip_url.clone().or(current_clip.clone());
                tx.execute(
                    "UPDATE ll_streamer_repertoire
                     SET title=$2, artist=$3, library_song_id=$4, language=$5,
                         tags=$6, remark=$7, clip_url=$8, featured=$9, hidden=false, updated_at=now()
                     WHERE id=$1",
                    &[
                        &row_id,
                        &fields.title,
                        &fields.artist,
                        &merged_lid,
                        &fields.language,
                        &fields.tags,
                        &fields.remark,
                        &next_clip,
                        &fields.featured,
                    ],
                )
                .await?;
                if hidden {
                    active_count += 1;
                    imported += 1;
                } else {
                    updated += 1;
                }
                existing.insert(key, (row_id, false, merged_lid, next_clip));
            } else {
                let fill_lid = current_lid.is_none() && fields.library_song_id.is_some();
                let fill_clip = current_clip.is_none() && fields.clip_url.is_some();
                if fill_lid || fill_clip {
                    let next_lid = current_lid.or(fields.library_song_id);
                    let next_clip = current_clip.or(fields.clip_url.clone());
                    tx.execute(
                        "UPDATE ll_streamer_repertoire
                         SET library_song_id=$2, clip_url=$3, updated_at=now()
                         WHERE id=$1",
                        &[&row_id, &next_lid, &next_clip],
                    )
                    .await?;
                    existing.insert(key, (row_id, hidden, next_lid, next_clip));
                }
                skipped += 1;
            }
        } else {
            if active_count >= MAX_REPERTOIRE_PER_STREAMER {
                invalid += 1;
                if errors.len() < MAX_IMPORT_ERRORS {
                    errors.push(format!("第 {} 行：已达到单主播歌单上限 {MAX_REPERTOIRE_PER_STREAMER}", index + 1));
                }
                continue;
            }
            let new_id = Uuid::new_v4();
            tx.execute(
                "INSERT INTO ll_streamer_repertoire
                     (id, streamer_uid, library_song_id, title, artist, normalized_title,
                      normalized_artist, language, tags, remark, clip_url, featured, source, hidden, created_by)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'import',false,$13)",
                &[
                    &new_id,
                    &uid,
                    &fields.library_song_id,
                    &fields.title,
                    &fields.artist,
                    &fields.normalized_title,
                    &fields.normalized_artist,
                    &fields.language,
                    &fields.tags,
                    &fields.remark,
                    &fields.clip_url,
                    &fields.featured,
                    &actor.id,
                ],
            )
            .await?;
            existing.insert(key, (new_id, false, fields.library_song_id, fields.clip_url));
            active_count += 1;
            imported += 1;
        }
    }

    audit(
        &tx,
        actor.id,
        "import_repertoire",
        format!("{uid} +{imported} ~{updated} ={skipped} !{invalid}"),
    )
    .await?;
    tx.commit().await?;

    Ok(Json(json!({
        "imported": imported,
        "updated": updated,
        "skipped": skipped,
        "invalid": invalid,
        "errors": errors,
        "total": active_count,
    })))
}

#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct SyncBody {
    #[serde(default)]
    restore_hidden: bool,
}

/// `POST /api/v1/admin/streamers/{uid}/repertoire/sync`：从历史识别结果补录进主播歌单。
pub(crate) async fn admin_sync(
    State(state): State<Arc<Archive>>,
    Extension(actor): Extension<Account>,
    Path(uid): Path<String>,
    body_bytes: Bytes,
) -> Result<Json<Value>, ApiError> {
    let uid = valid_uid(&uid)?;
    let body: SyncBody = if body_bytes.iter().all(|b| b.is_ascii_whitespace()) {
        SyncBody::default()
    } else {
        serde_json::from_slice(&body_bytes)
            .map_err(|error| ApiError::invalid_owned(error.to_string()))?
    };

    let mut db = state.connect().await?;
    let tx = db.transaction().await?;
    let stats = songbook::streamer_song_stats(&tx, &uid).await?;
    let ids: Vec<Uuid> = stats.keys().copied().collect();

    let mut added = 0i64;
    let mut linked = 0i64;
    if !ids.is_empty() {
        let songs = tx
            .query(
                "SELECT id, title, artist, normalized_title, normalized_artist, language
                 FROM ll_library_songs WHERE NOT disabled AND id = ANY($1)",
                &[&ids],
            )
            .await?;
        for song in &songs {
            let lid: Uuid = song.get(0);
            let title: String = song.get(1);
            let artist: String = song.get(2);
            let nt: String = song.get(3);
            let na: String = song.get(4);
            let language: Option<String> = song.get(5);

            let existing = tx
                .query_opt(
                    "SELECT id, library_song_id, hidden, source FROM ll_streamer_repertoire
                     WHERE streamer_uid=$1 AND normalized_title=$2 AND normalized_artist=$3
                     FOR UPDATE",
                    &[&uid, &nt, &na],
                )
                .await?;
            if let Some(row) = existing {
                let row_id: Uuid = row.get(0);
                let cur_lid: Option<Uuid> = row.get(1);
                let hidden: bool = row.get(2);
                let source: String = row.get(3);
                let should_restore = body.restore_hidden && hidden && source == "recognized";
                let should_link = cur_lid.is_none();
                if should_restore || should_link {
                    tx.execute(
                        "UPDATE ll_streamer_repertoire
                         SET library_song_id = COALESCE(library_song_id, $2),
                             language = COALESCE(language, $3),
                             hidden = CASE WHEN $4::boolean THEN false ELSE hidden END,
                             updated_at = now()
                         WHERE id=$1",
                        &[&row_id, &lid, &language, &should_restore],
                    )
                    .await?;
                    if should_restore {
                        added += 1;
                    }
                    if should_link {
                        linked += 1;
                    }
                }
            } else {
                let new_id = Uuid::new_v4();
                tx.execute(
                    "INSERT INTO ll_streamer_repertoire
                         (id, streamer_uid, library_song_id, title, artist, normalized_title,
                          normalized_artist, language, source, hidden, created_by)
                     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'recognized',false,$9)",
                    &[&new_id, &uid, &lid, &title, &artist, &nt, &na, &language, &actor.id],
                )
                .await?;
                added += 1;
            }
        }
    }

    let total: i64 = tx
        .query_one(
            "SELECT count(*) FROM ll_streamer_repertoire WHERE streamer_uid=$1 AND NOT hidden",
            &[&uid],
        )
        .await?
        .get(0);
    audit(&tx, actor.id, "sync_repertoire", format!("{uid} +{added} link:{linked}")).await?;
    tx.commit().await?;

    Ok(Json(json!({
        "added": added,
        "linked": linked,
        "total": total,
    })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SettingsBody {
    display_mode: String,
    page_size: Option<i32>,
}

/// `PUT /api/v1/admin/streamers/{uid}/repertoire/settings`：配置公开页歌单的展示方式与每页数量。
pub(crate) async fn admin_update_settings(
    State(state): State<Arc<Archive>>,
    Extension(actor): Extension<Account>,
    Path(uid): Path<String>,
    payload: Result<Json<Value>, JsonRejection>,
) -> Result<Json<Value>, ApiError> {
    let uid = valid_uid(&uid)?;
    let body: SettingsBody = parse_body(payload)?;
    let display_mode = body.display_mode.trim();
    if !matches!(display_mode, "all" | "paginated") {
        return Err(ApiError::invalid("invalid display_mode"));
    }
    if let Some(size) = body.page_size {
        if !(MIN_PAGE_SIZE..=MAX_PAGE_SIZE).contains(&size) {
            return Err(ApiError::invalid("invalid page_size"));
        }
    }

    let mut db = state.connect().await?;
    let tx = db.transaction().await?;
    let existing = load_settings(&tx, &uid).await?;
    let page_size = body.page_size.unwrap_or(existing.page_size);

    tx.execute(
        "INSERT INTO ll_streamer_repertoire_settings (streamer_uid, display_mode, page_size, updated_by, updated_at)
         VALUES ($1, $2, $3, $4, now())
         ON CONFLICT (streamer_uid) DO UPDATE
            SET display_mode = EXCLUDED.display_mode,
                page_size = EXCLUDED.page_size,
                updated_by = EXCLUDED.updated_by,
                updated_at = now()",
        &[&uid, &display_mode, &page_size, &actor.id],
    )
    .await?;

    audit(
        &tx,
        actor.id,
        "update_repertoire_settings",
        format!("{uid} {display_mode}:{page_size}"),
    )
    .await?;
    tx.commit().await?;

    Ok(Json(json!({
        "streamer_uid": uid,
        "display_mode": display_mode,
        "page_size": page_size,
    })))
}
