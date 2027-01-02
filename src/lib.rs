mod accounts;
mod analyses;
mod announcements;
mod archive;
mod auth;
mod cache;
mod events;
mod nodes;
mod profiles;
mod query;
mod recognition;
mod repertoire;
mod rooms;
mod songbook;
mod songbook_lyrics;
mod songbook_match;
mod songbook_worker;
mod songs;
mod submissions;
mod subtitles;
mod timeline;

use anyhow::{ensure, Context};
use axum::{
    extract::{rejection::JsonRejection, DefaultBodyLimit, Path, Request, State},
    http::{
        header::{AUTHORIZATION, CACHE_CONTROL},
        HeaderMap, StatusCode,
    },
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{delete, get, post, put},
    Extension, Json, Router,
};
use bb8_postgres::PostgresConnectionManager;
use liveloom_contract::Batch;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{borrow::Cow, env, sync::Arc};
use subtle::ConstantTimeEq;
use tokio_postgres::{NoTls, Transaction};
use uuid::Uuid;

pub use songbook_lyrics::{LookupCandidate, LyricProvider, ProviderError};

pub const LOCAL_REDIS: &str = "redis://127.0.0.1:6379";
type PgManager = PostgresConnectionManager<NoTls>;

pub struct Settings {
    pub database_url: String,
    pub admin_token: String,
    /// 默认连接本机 Redis。显式留空可关闭缓存。
    pub redis_url: Option<String>,
    /// 是否启动演唱识别的后台 worker（`LIVELOOM_SONGBOOK_WORKER`，`off` / `0` / `false` 关闭）。
    /// 测试关闭它，由管理接口 `rescan` 同步驱动。
    pub songbook_worker: bool,
    /// 启用的歌词来源（`LIVELOOM_LYRIC_PROVIDERS`，逗号分隔的 `lrclib` / `qq`）；留空关闭全部。
    pub lyric_providers: Vec<String>,
}

impl Settings {
    pub fn from_env() -> anyhow::Result<Self> {
        let worker = env::var("LIVELOOM_SONGBOOK_WORKER").unwrap_or_default();
        Ok(Self {
            database_url: env::var("DATABASE_URL").context("DATABASE_URL is required")?,
            admin_token: env::var("LIVELOOM_ADMIN_TOKEN")
                .context("LIVELOOM_ADMIN_TOKEN is required")?,
            redis_url: Some(env::var("LIVELOOM_REDIS_URL").unwrap_or_else(|_| LOCAL_REDIS.into()))
                .filter(|url| !url.trim().is_empty()),
            songbook_worker: !matches!(
                worker.trim().to_ascii_lowercase().as_str(),
                "off" | "0" | "false"
            ),
            lyric_providers: env::var("LIVELOOM_LYRIC_PROVIDERS")
                .unwrap_or_else(|_| "lrclib,qq".into())
                .split(',')
                .map(|name| name.trim().to_string())
                .filter(|name| !name.is_empty())
                .collect(),
        })
    }
}

pub struct Archive {
    db: bb8::Pool<PgManager>,
    /// 初始化与运维 API 使用的密钥摘要。
    admin_token: [u8; 32],
    limits: auth::LoginLimits,
    /// 首页统计缓存与后台刷新通知。
    cache: cache::Cache,
    /// 演唱识别：曲库索引缓存、worker 互斥与歌词来源。
    songbook: songbook_worker::Songbook,
}

pub(crate) struct ApiError(StatusCode, Cow<'static, str>);

impl ApiError {
    fn invalid(reason: &'static str) -> Self {
        Self(StatusCode::UNPROCESSABLE_ENTITY, Cow::Borrowed(reason))
    }
    /// 校验错误可能带运行时细节（如 serde 的缺字段名），需要 owned 字符串。
    fn invalid_owned(reason: impl Into<String>) -> Self {
        Self(StatusCode::UNPROCESSABLE_ENTITY, Cow::Owned(reason.into()))
    }
    fn conflict(reason: &'static str) -> Self {
        Self(StatusCode::CONFLICT, Cow::Borrowed(reason))
    }
    fn unavailable() -> Self {
        Self(
            StatusCode::SERVICE_UNAVAILABLE,
            Cow::Borrowed("archive unavailable; retry"),
        )
    }
    fn forbidden() -> Self {
        Self(StatusCode::FORBIDDEN, Cow::Borrowed("forbidden"))
    }
    fn unauthorized() -> Self {
        Self(StatusCode::UNAUTHORIZED, Cow::Borrowed("unauthorized"))
    }
    fn not_found(reason: &'static str) -> Self {
        Self(StatusCode::NOT_FOUND, Cow::Borrowed(reason))
    }
    fn gone(reason: &'static str) -> Self {
        Self(StatusCode::GONE, Cow::Borrowed(reason))
    }
}

impl From<tokio_postgres::Error> for ApiError {
    fn from(error: tokio_postgres::Error) -> Self {
        // 数据库错误对外统一 503，但必须留下原始信息，否则线上只能看到
        // 「archive unavailable」而无从定位。
        // 打印完整错误链：tokio-postgres 的顶层 Display 常常只有一句
        // 「db error」，真正原因（SQL 语法、类型不匹配）在 source 里。
        eprintln!("database error: {error:?}");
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

// Shared across processes. Writers take this lock in a
// READ COMMITTED transaction before reading mutable archive state.
/// 进程级的 schema 迁移锁。只在 `open()` 建表/迁移时用，保护 DDL 串行执行。
async fn schema_lock(tx: &Transaction<'_>) -> Result<(), tokio_postgres::Error> {
    tx.query_one("SELECT pg_advisory_xact_lock(938421166024351)", &[])
        .await?;
    Ok(())
}

/// 按场次加锁：同一场次的上传串行，不同场次互不阻塞。
///
/// 之前用的是单把全局锁，导致一个节点上传 A 房间时 B 房间必须排队——多房间
/// 并发采集时这条路径会成为瓶颈。需要串行的只有「同一场次」的建会话与
/// 事件冲突检查，跨场次没有共享状态。
async fn session_lock(tx: &Transaction<'_>, id: &Uuid) -> Result<(), tokio_postgres::Error> {
    // 用 uuid 的 128 位哈希取一个 i64 作为 advisory lock 键。
    let digest = Sha256::digest(id.as_bytes());
    let key = i64::from_be_bytes(digest[..8].try_into().expect("sha256 is long enough"));
    tx.query_one("SELECT pg_advisory_xact_lock($1)", &[&key])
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
        let manager = PgManager::new_from_stringlike(settings.database_url, NoTls)
            .context("invalid database configuration")?;
        let db = bb8::Pool::builder()
            .max_size(16)
            .connection_timeout(std::time::Duration::from_secs(5))
            .build(manager)
            .await?;
        let mut client = db.get().await.context("database connection failed")?;
        let tx = client.transaction().await?;
        schema_lock(&tx).await?;
        tx.batch_execute(include_str!("schema.sql")).await?;
        // 把旧结构（payload 单列）的事件表迁移到提列结构。幂等，可重复执行。
        tx.batch_execute(include_str!("migrate-events.sql")).await?;
        tx.batch_execute(include_str!("migrate-summary.sql"))
            .await?;
        tx.batch_execute(include_str!("migrate-overview.sql"))
            .await?;
        tx.batch_execute(include_str!("accounts.sql")).await?;
        tx.batch_execute(include_str!("subtitles.sql")).await?;
        tx.batch_execute(include_str!("recognition.sql")).await?;
        tx.batch_execute(include_str!("songbook.sql")).await?;
        tx.batch_execute(include_str!("repertoire.sql")).await?;
        let namespace: String = tx
            .query_one(
                "SELECT current_database() || ':' || current_schema() || ':' ||
                        'll_overview_hours'::regclass::oid::text",
                &[],
            )
            .await?
            .get(0);
        tx.commit().await?;
        drop(client);
        let (cache, updates) =
            cache::Cache::connect(settings.redis_url.as_deref(), namespace).await?;
        let http = songbook_lyrics::http_client().context("HTTP client for lyric providers")?;
        let songbook = songbook_worker::Songbook::new(
            settings.songbook_worker,
            songbook_lyrics::from_config(&settings.lyric_providers, http),
        );
        let state = Arc::new(Self {
            db,
            admin_token: Sha256::digest(settings.admin_token).into(),
            limits: auth::LoginLimits::default(),
            cache,
            songbook,
        });
        state.start_overview_refresh(updates);
        state.start_songbook_worker();
        Ok(state)
    }

    pub(crate) async fn connect(&self) -> Result<bb8::PooledConnection<'_, PgManager>, ApiError> {
        self.db.get().await.map_err(|error| {
            eprintln!("database pool unavailable: {error}");
            ApiError::unavailable()
        })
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
                nodes::active_node(&*state.connect().await?, credential).await?;
                return Ok(ApiError::invalid_owned(reason).into_response());
            }
        },
        Err(rejection) => {
            nodes::active_node(&*state.connect().await?, credential).await?;
            return Ok(ApiError::invalid_owned(rejection.body_text()).into_response());
        }
    };
    let (id, duplicate) = state.ingest(batch, credential).await?;
    Ok(Json(json!({"session_id": id, "duplicate": duplicate})).into_response())
}

async fn withdraw(
    Extension(actor): Extension<auth::Account>,
    State(state): State<Arc<Archive>>,
    Path(id): Path<Uuid>,
) -> Result<StatusCode, ApiError> {
    state.withdraw(id, actor.id).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// 恢复一场被撤回的直播（管理端）。
async fn restore_session(
    Extension(actor): Extension<auth::Account>,
    State(state): State<Arc<Archive>>,
    Path(id): Path<Uuid>,
) -> Result<StatusCode, ApiError> {
    state.restore(id, actor.id).await?;
    Ok(StatusCode::NO_CONTENT)
}

// 浏览器只测到 API 的 HTTP 往返，避免轮询占用数据库连接。
async fn ping() -> impl IntoResponse {
    (StatusCode::NO_CONTENT, [(CACHE_CONTROL, "no-store")])
}

async fn health(State(state): State<Arc<Archive>>) -> Result<Json<Value>, ApiError> {
    // 探活同时验证数据库可达：查询接口全部依赖数据库，连不上就没有服务能力。
    let db = state.connect().await?;
    db.query_one("SELECT 1", &[]).await?;
    Ok(Json(json!({"status":"ok"})))
}

async fn private_response(mut response: Response) -> Response {
    response.headers_mut().insert(
        CACHE_CONTROL,
        axum::http::HeaderValue::from_static("no-store"),
    );
    response
}

pub fn router(state: Arc<Archive>) -> Router {
    let upload = Router::new()
        .route("/api/v1/batches", post(ingest))
        .route("/api/v1/subtitles", post(subtitles::ingest))
        .route("/api/v1/songs", post(songs::ingest))
        .route("/api/v1/analyses", post(analyses::ingest))
        .route("/api/v1/node/rooms", get(rooms::for_node))
        .route("/api/v1/recorder/me", get(accounts::device_me))
        // axum 默认 body 上限 2MB，一批 512KB 的事件加上 JSON 开销可能逼近它。
        // 提到 16MB 留足余量，同时仍然是一道防止超大载荷的闸门。
        .layer(DefaultBodyLimit::max(16 * 1024 * 1024))
        .route_layer(middleware::from_fn(require_node));
    // 运维接口：面向脚本，仍然用 LIVELOOM_ADMIN_TOKEN（bearer）。浏览器不碰这组。
    let ops = Router::new()
        .route("/api/v1/nodes", post(nodes::issue).get(nodes::list))
        .route("/api/v1/nodes/{id}", delete(nodes::revoke))
        .route_layer(middleware::from_fn_with_state(state.clone(), require_admin));
    // 管理员界面：浏览器会话。登录/登出/自检是公开的，其余都要 cookie。
    let session_admin = Router::new()
        .route("/api/v1/admin/streamers", get(query::admin_list_streamers))
        .route(
            "/api/v1/admin/streamers/{uid}/profile",
            put(profiles::set_profile),
        )
        .route("/api/v1/admin/sessions/{id}", delete(withdraw))
        .route("/api/v1/admin/sessions/{id}/restore", post(restore_session))
        .route("/api/v1/admin/sessions", get(query::admin_list_sessions))
        // 演唱识别管理：曲库维护、找词、复核、重算。需要会话 + admin 角色。
        .route(
            "/api/v1/admin/songbook/songs",
            get(songbook::library_list).post(songbook::library_create),
        )
        .route(
            "/api/v1/admin/songbook/songs/{library_song_id}",
            axum::routing::patch(songbook::library_edit).delete(songbook::library_delete),
        )
        .route("/api/v1/admin/songbook/stats", get(songbook::stats))
        .route("/api/v1/admin/songbook/lookup", post(songbook::lookup))
        .route("/api/v1/admin/songbook/reviews", get(songbook::reviews))
        .route("/api/v1/admin/songbook/rescan", post(songbook::rescan))
        .route(
            "/api/v1/admin/songbook/matches/{song_id}",
            put(songbook::decide),
        )
        .route(
            "/api/v1/admin/streamers/{uid}/repertoire",
            get(repertoire::admin_list).post(repertoire::admin_create),
        )
        .route(
            "/api/v1/admin/streamers/{uid}/repertoire/import",
            post(repertoire::admin_import).layer(DefaultBodyLimit::max(8 * 1024 * 1024)),
        )
        .route(
            "/api/v1/admin/streamers/{uid}/repertoire/sync",
            post(repertoire::admin_sync),
        )
        .route(
            "/api/v1/admin/streamers/{uid}/repertoire/settings",
            put(repertoire::admin_update_settings),
        )
        .route(
            "/api/v1/admin/streamers/{uid}/repertoire/{id}",
            axum::routing::patch(repertoire::admin_edit).delete(repertoire::admin_delete),
        )
        .route_layer(middleware::from_fn(auth::require_admin))
        .route("/api/v1/admin/submissions", get(submissions::list))
        .route(
            "/api/v1/admin/submissions/{id}",
            get(submissions::detail).put(submissions::moderate),
        )
        .route(
            "/api/v1/admin/accounts",
            get(accounts::list).post(accounts::create),
        )
        .route(
            "/api/v1/admin/accounts/{id}/role",
            put(accounts::change_role),
        )
        .route(
            "/api/v1/admin/default-rooms",
            get(rooms::for_admin).put(rooms::save),
        )
        .route(
            "/api/v1/admin/announcements",
            get(announcements::admin_list).post(announcements::publish),
        )
        .route(
            "/api/v1/admin/announcements/{id}",
            put(announcements::edit).delete(announcements::remove),
        )
        .route("/api/v1/admin/invitations", post(accounts::invite))
        .route("/api/v1/admin/audit", get(accounts::log))
        .route(
            "/api/v1/admin/devices",
            get(accounts::devices).post(accounts::pair_device),
        )
        .route("/api/v1/admin/devices/{id}", delete(accounts::revoke))
        .route("/api/v1/sessions/{id}/votes", put(recognition::vote))
        .route(
            "/api/v1/sessions/{id}/sources/{run}",
            put(recognition::moderate),
        )
        .route("/api/v1/admin/password", put(accounts::change_password))
        .route_layer(middleware::from_fn_with_state(
            state.clone(),
            auth::require_session,
        ));
    let session_entry = Router::new()
        .route("/api/v1/admin/setup", post(auth::setup))
        .route("/api/v1/recorder/login", post(accounts::device_login))
        .route("/api/v1/admin/login", post(auth::login))
        .route("/api/v1/admin/logout", post(auth::logout))
        .route("/api/v1/admin/me", get(auth::me));
    // 公开只读查询：不需要认证。
    let public = Router::new()
        .route("/api/v1/ping", get(ping))
        .route("/api/v1/status", get(query::status))
        .route("/api/v1/announcements", get(announcements::list))
        .route("/api/v1/overview", get(query::overview))
        .route("/api/v1/streamers", get(query::list_streamers))
        .route("/api/v1/streamers/taxonomy", get(query::streamer_taxonomy))
        .route("/api/v1/streamers/{uid}", get(query::streamer_profile))
        .route(
            "/api/v1/streamers/{uid}/repertoire",
            get(repertoire::public_list),
        )
        .route("/api/v1/sessions", get(query::list_sessions))
        .route("/api/v1/sessions/{id}", get(query::session_detail))
        .route(
            "/api/v1/sessions/{id}/sources",
            get(recognition::sources).layer(middleware::map_response(private_response)),
        )
        .route("/api/v1/sessions/{id}/events", get(query::session_events))
        .route("/api/v1/sessions/{id}/online", get(query::session_online))
        .route(
            "/api/v1/sessions/{id}/room-changes",
            get(query::session_room_changes),
        )
        .route(
            "/api/v1/sessions/{id}/subtitles",
            get(subtitles::session_subtitles).layer(middleware::map_response(private_response)),
        )
        .route(
            "/api/v1/sessions/{id}/analyses",
            get(analyses::session_analyses).layer(middleware::map_response(private_response)),
        )
        // 歌单与日程：只返回识别结果，绝不返回歌词正文。
        .route("/api/v1/songbook/songs", get(songbook::list_songs))
        .route(
            "/api/v1/songbook/songs/{library_song_id}",
            get(songbook::song_detail),
        )
        .route(
            "/api/v1/songbook/songs/{library_song_id}/occurrences",
            get(songbook::occurrences),
        )
        .route("/api/v1/songbook/calendar", get(songbook::calendar))
        .route(
            "/api/v1/songbook/sessions/{session_id}/songs",
            get(songbook::session_songs),
        );
    Router::new()
        .route("/health", get(health))
        .merge(public)
        .merge(upload)
        .merge(ops)
        .merge(
            session_admin
                .merge(session_entry)
                .layer(middleware::map_response(private_response)),
        )
        .with_state(state)
}
