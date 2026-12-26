//! 集成测试共用的 helper：起真实服务、节点凭据、管理员会话、隔离 schema 的测试库。
//! 每个 `tests/*.rs` 通过 `mod common; use common::*;` 使用；不同测试二进制各编译一份。
#![allow(dead_code)]

use liveloom_web::{router, Archive, Settings};
use reqwest::{header::CACHE_CONTROL, Client, StatusCode};
use serde_json::{json, Value};
use tokio::{net::TcpListener, task::JoinHandle};
use tokio_postgres::NoTls;
use uuid::Uuid;

pub const START: i64 = 1_750_000_000_000;
/// 一天对应的毫秒数，用于构造次日开播的场次。
pub const DAY_MS: i64 = 86_400_000;
pub const ADMIN: &str = "admin";

pub struct Server {
    pub base: String,
    pub _tasks: Vec<JoinHandle<()>>,
}

impl Drop for Server {
    fn drop(&mut self) {
        for task in &self._tasks {
            task.abort();
        }
    }
}

pub async fn serve(url: &str) -> Server {
    start(url, false, |_| {}).await
}

/// 同 [`serve`]，但起服务前可以先配置 `Archive`（比如注入假的歌词来源）。
pub async fn serve_with(url: &str, configure: impl FnOnce(&std::sync::Arc<Archive>)) -> Server {
    start(url, false, configure).await
}

/// 同 [`serve`]，但开启演唱识别后台 worker（其余测试都关闭它，由 rescan 同步驱动）。
pub async fn serve_with_worker(url: &str) -> Server {
    start(url, true, |_| {}).await
}

async fn start(
    url: &str,
    worker: bool,
    configure: impl FnOnce(&std::sync::Arc<Archive>),
) -> Server {
    let state = Archive::open(Settings {
        database_url: url.into(),
        admin_token: ADMIN.into(),
        redis_url: None,
        songbook_worker: worker,
        lyric_providers: Vec::new(),
    })
    .await
    .unwrap();
    configure(&state);
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let http = tokio::spawn(async move {
        axum::serve(listener, router(state)).await.unwrap();
    });
    Server {
        base,
        _tasks: vec![http],
    }
}

/// 构造一条与共享内核 `DanmakuEvent` 完全同形的归档事件。
///
/// `base_ms` 是场次开播锚点，`offset_ms` 是相对开播的偏移。
/// 事件时间只有秒精度，非整秒的偏移会被截断，调用方要按整秒来表达。
pub fn event_at(base_ms: i64, kind: &str, id: &str, offset_ms: i64, text: &str) -> Value {
    assert_eq!(
        offset_ms % 1000,
        0,
        "共享事件的时间单位是秒，偏移必须是整秒"
    );
    json!({
        "id": id,
        "roomId": 100,
        "type": kind,
        "username": "观众",
        "content": text,
        "timestamp": (base_ms + offset_ms) / 1000,
        "avatar": null,
        "medal": null,
        "wealthLevel": null,
        "uid": 42,
        "color": 16777215,
        "guardLevel": 0,
        "isAdmin": false,
        "dmType": 0,
        "price": null,
        "giftName": null,
        "count": null,
        "backgroundColor": null,
        "backgroundBottomColor": null,
        "backgroundPriceColor": null,
        "messageFontColor": null,
        "backgroundImage": null,
        "emots": null,
        "emoticonOptions": null,
        "replyUid": null,
        "replyUsername": null,
    })
}

/// 默认场次（主播 42、开播锚点 START）里的弹幕事件。
pub fn event(id: &str, offset_ms: i64, text: &str) -> Value {
    event_at(START, "danmaku", id, offset_ms, text)
}

pub fn batch_with(
    streamer_uid: &str,
    streamer_name: &str,
    live_start_ms: i64,
    events: Vec<Value>,
) -> Value {
    json!({
        "batch_id": Uuid::new_v4(),
        "streamer_uid": streamer_uid,
        "room_id": "100",
        "streamer_name": streamer_name,
        "title": "测试",
        "live_start_ms": live_start_ms,
        "events": events
    })
}

pub fn batch(events: Vec<Value>) -> Value {
    batch_with("42", "主播", START, events)
}

pub async fn upload(
    client: &Client,
    server: &Server,
    token: &str,
    batch: &Value,
) -> reqwest::Response {
    client
        .post(format!("{}/api/v1/batches", server.base))
        .bearer_auth(token)
        .json(batch)
        .send()
        .await
        .unwrap()
}

pub async fn issue_node(client: &Client, nodes: &str, name: &str) -> (Value, String) {
    let response = client
        .post(nodes)
        .bearer_auth(ADMIN)
        .json(&json!({"name": name}))
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::CREATED);
    assert_eq!(response.headers()[CACHE_CONTROL], "no-store");
    let mut node = response.json::<Value>().await.unwrap();
    let token = node
        .as_object_mut()
        .unwrap()
        .remove("token")
        .unwrap()
        .as_str()
        .unwrap()
        .to_owned();
    assert_eq!(node["name"], name);
    assert!(node["created_at_ms"].is_i64());
    assert!(node["revoked_at_ms"].is_null());
    (node, token)
}

pub async fn list_nodes(client: &Client, nodes: &str) -> Vec<Value> {
    client
        .get(nodes)
        .bearer_auth(ADMIN)
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap()
        .json::<Value>()
        .await
        .unwrap()["nodes"]
        .as_array()
        .unwrap()
        .clone()
}

/// 调公开查询接口并解析 JSON；非 2xx 直接失败，便于定位。
/// 隔离测试库首次创建管理员，返回会话 cookie。
///
/// 管理端改成浏览器会话之后，本机测试没有 https，所以 cookie 名是不带
/// `__Host-` 前缀的那个（见 `auth::cookie_name`）。
pub async fn admin_cookie(client: &Client, base: &str, setup_key: &str) -> String {
    let response = client
        .post(format!("{base}/api/v1/admin/setup"))
        .json(&json!({"setup_key": setup_key,"username":"owner","password":"test-password-for-owner"}))
        .send()
        .await
        .unwrap();
    assert_eq!(
        response.status(),
        StatusCode::OK,
        "admin login should succeed"
    );
    let raw = response.headers()["set-cookie"].to_str().unwrap();
    raw.split(';').next().unwrap().to_string()
}

/// 带会话 cookie 的 GET。
pub async fn get_json_with_cookie(client: &Client, url: &str, cookie: &str) -> Value {
    client
        .get(url)
        .header(reqwest::header::COOKIE, cookie)
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap()
        .json::<Value>()
        .await
        .unwrap()
}

pub async fn get_json(client: &Client, url: &str) -> Value {
    client
        .get(url)
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap()
        .json::<Value>()
        .await
        .unwrap()
}

/// `GET /api/v1/sessions`，`query` 是附加的筛选参数。
pub async fn get_sessions(client: &Client, base: &str, query: &[(&str, &str)]) -> Vec<Value> {
    let mut url = reqwest::Url::parse(&format!("{base}/api/v1/sessions")).unwrap();
    for (key, value) in query {
        url.query_pairs_mut().append_pair(key, value);
    }
    get_json(client, url.as_str()).await["sessions"]
        .as_array()
        .unwrap()
        .clone()
}

/// `GET /api/v1/sessions/{id}` 的场次元数据。
pub async fn get_detail(client: &Client, base: &str, id: Uuid) -> Value {
    get_json(client, &format!("{base}/api/v1/sessions/{id}")).await
}

/// `GET /api/v1/sessions/{id}/events`，`query` 是分类 / 游标 / 条数参数。
pub async fn get_events(client: &Client, base: &str, id: Uuid, query: &[(&str, &str)]) -> Value {
    let mut url = reqwest::Url::parse(&format!("{base}/api/v1/sessions/{id}/events")).unwrap();
    for (key, value) in query {
        url.query_pairs_mut().append_pair(key, value);
    }
    get_json(client, url.as_str()).await
}

/// 每个测试独占一个 schema，避免并行测试互相看到对方的数据。
pub struct TestDb {
    pub db: tokio_postgres::Client,
    pub schema: String,
    pub url: String,
}

impl TestDb {
    pub async fn new() -> Self {
        let root_url = std::env::var("LIVELOOM_TEST_DATABASE_URL").expect("Postgres test URL");
        let (db, connection) = tokio_postgres::connect(&root_url, NoTls).await.unwrap();
        tokio::spawn(async move {
            connection.await.unwrap();
        });
        let schema = format!("ll_test_{}", Uuid::new_v4().simple());
        db.batch_execute(&format!("CREATE SCHEMA {schema}"))
            .await
            .unwrap();
        let mut url = reqwest::Url::parse(&root_url).unwrap();
        url.query_pairs_mut()
            .append_pair("options", &format!("-csearch_path={schema}"));
        Self {
            db,
            schema,
            url: url.to_string(),
        }
    }

    pub async fn drop_schema(&self) {
        self.db
            .batch_execute(&format!("DROP SCHEMA {} CASCADE", self.schema))
            .await
            .unwrap();
    }
}
