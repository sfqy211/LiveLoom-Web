use liveloom_contract::session_id;
use liveloom_web::{router, Archive, Settings};
use reqwest::{header::CACHE_CONTROL, Client, Method, StatusCode};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tokio::{net::TcpListener, task::JoinHandle};
use tokio_postgres::NoTls;
use uuid::Uuid;

const START: i64 = 1_750_000_000_000;
/// 一天对应的毫秒数，用于构造次日开播的场次。
const DAY_MS: i64 = 86_400_000;
const ADMIN: &str = "admin";

struct Server {
    base: String,
    _tasks: Vec<JoinHandle<()>>,
}

impl Drop for Server {
    fn drop(&mut self) {
        for task in &self._tasks {
            task.abort();
        }
    }
}

async fn serve(url: &str) -> Server {
    let state = Archive::open(Settings {
        database_url: url.into(),
        admin_token: ADMIN.into(),
    })
    .await
    .unwrap();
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
fn event_at(base_ms: i64, kind: &str, id: &str, offset_ms: i64, text: &str) -> Value {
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
fn event(id: &str, offset_ms: i64, text: &str) -> Value {
    event_at(START, "danmaku", id, offset_ms, text)
}

fn batch_with(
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

fn batch(events: Vec<Value>) -> Value {
    batch_with("42", "主播", START, events)
}

async fn upload(client: &Client, server: &Server, token: &str, batch: &Value) -> reqwest::Response {
    client
        .post(format!("{}/api/v1/batches", server.base))
        .bearer_auth(token)
        .json(batch)
        .send()
        .await
        .unwrap()
}

async fn issue_node(client: &Client, nodes: &str, name: &str) -> (Value, String) {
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

async fn list_nodes(client: &Client, nodes: &str) -> Vec<Value> {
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
async fn get_json(client: &Client, url: &str) -> Value {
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
async fn get_sessions(client: &Client, base: &str, query: &[(&str, &str)]) -> Vec<Value> {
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
async fn get_detail(client: &Client, base: &str, id: Uuid) -> Value {
    get_json(client, &format!("{base}/api/v1/sessions/{id}")).await
}

/// `GET /api/v1/sessions/{id}/events`，`query` 是分类 / 游标 / 条数参数。
async fn get_events(client: &Client, base: &str, id: Uuid, query: &[(&str, &str)]) -> Value {
    let mut url = reqwest::Url::parse(&format!("{base}/api/v1/sessions/{id}/events")).unwrap();
    for (key, value) in query {
        url.query_pairs_mut().append_pair(key, value);
    }
    get_json(client, url.as_str()).await
}

/// 每个测试独占一个 schema，避免并行测试互相看到对方的数据。
struct TestDb {
    db: tokio_postgres::Client,
    schema: String,
    url: String,
}

impl TestDb {
    async fn new() -> Self {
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

    async fn drop_schema(&self) {
        self.db
            .batch_execute(&format!("DROP SCHEMA {} CASCADE", self.schema))
            .await
            .unwrap();
    }
}

// Uses an isolated schema inside the supplied PostgreSQL database.
// Run with LIVELOOM_TEST_DATABASE_URL=postgres://... cargo test -p liveloom-web -- --include-ignored.
#[tokio::test]
#[ignore = "requires LIVELOOM_TEST_DATABASE_URL pointing to PostgreSQL"]
async fn concurrent_archive_and_recovery() {
    let test_db = TestDb::new().await;
    let db = &test_db.db;
    let schema = &test_db.schema;
    let server = serve(&test_db.url).await;
    let other = serve(&test_db.url).await;
    let client = Client::new();
    let nodes_url = format!("{}/api/v1/nodes", server.base);
    let (mut node_a, token_a) = issue_node(&client, &nodes_url, "节点 A").await;
    let (node_b, token_b) = issue_node(&client, &nodes_url, "节点 B").await;
    assert_ne!(node_a["id"], node_b["id"]);
    assert!(token_a != token_b);
    assert!(token_a != ADMIN && token_b != ADMIN);
    let node_a_id = Uuid::parse_str(node_a["id"].as_str().unwrap()).unwrap();
    let row = db
        .query_one(
            &format!("SELECT token_digest FROM {schema}.ll_nodes WHERE id=$1"),
            &[&node_a_id],
        )
        .await
        .unwrap();
    assert_eq!(
        row.get::<_, Vec<u8>>("token_digest"),
        Sha256::digest(&token_a).to_vec()
    );
    let revoke_url = format!("{nodes_url}/{}", node_a["id"].as_str().unwrap());
    let listing = list_nodes(&client, &nodes_url).await;
    assert_eq!(listing.len(), 2);
    assert!(listing.contains(&node_a) && listing.contains(&node_b));
    for (method, url) in [
        (Method::GET, &nodes_url),
        (Method::POST, &nodes_url),
        (Method::DELETE, &revoke_url),
    ] {
        let response = client
            .request(method, url)
            .bearer_auth(&token_b)
            .json(&json!({"name":"unauthorized"}))
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
    }
    let unknown = client
        .delete(format!("{nodes_url}/{}", Uuid::new_v4()))
        .bearer_auth(ADMIN)
        .send()
        .await
        .unwrap();
    assert_eq!(unknown.status(), StatusCode::NOT_FOUND);
    // 空库时公开目录应为空：归档不再有静态索引，列表直接查数据库。
    assert!(get_sessions(&client, &server.base, &[]).await.is_empty());
    let id = session_id("42", START, 0);
    let same = event("same", 6_000, "你好");
    let second = event("second", 21_000, "好");
    let a = batch(vec![same.clone()]);
    let b = batch(vec![same.clone(), second.clone()]);
    let unauth = client
        .post(format!("{}/api/v1/batches", server.base))
        .json(&a)
        .send()
        .await
        .unwrap();
    assert_eq!(unauth.status(), StatusCode::UNAUTHORIZED);
    assert_eq!(
        upload(&client, &server, ADMIN, &a).await.status(),
        StatusCode::UNAUTHORIZED
    );
    for pointer in ["", "/events/0"] {
        let mut forbidden = a.clone();
        forbidden.pointer_mut(pointer).unwrap()["cookie"] = json!("local-only");
        assert_eq!(
            upload(&client, &server, &token_a, &forbidden)
                .await
                .status(),
            StatusCode::UNPROCESSABLE_ENTITY
        );
    }
    let (first, second_upload, replay) = tokio::join!(
        upload(&client, &server, &token_a, &a),
        upload(&client, &other, &token_b, &b),
        upload(&client, &server, &token_a, &a)
    );
    assert_eq!(first.status(), StatusCode::OK);
    assert_eq!(second_upload.status(), StatusCode::OK);
    assert_eq!(replay.status(), StatusCode::OK);
    assert_ne!(
        first.json::<Value>().await.unwrap()["duplicate"],
        replay.json::<Value>().await.unwrap()["duplicate"]
    );
    let sessions = get_sessions(&client, &server.base, &[]).await;
    assert_eq!(sessions.len(), 1);
    assert_eq!(sessions[0]["session_id"], id.to_string());
    assert_eq!(sessions[0]["event_count"], 2);
    let detail = get_detail(&client, &server.base, id).await;
    assert_eq!(detail["session_id"], id.to_string());
    assert_eq!(detail["event_count"], 2);
    assert_eq!(
        detail["event_counts"],
        json!({"chat": 2, "gift": 0, "activity": 0})
    );
    // 归档终点由最晚一条 B 站事件决定：`second` 落在 21 秒，因此是 21 秒 +1ms。
    assert_eq!(detail["observed_until_ms"], START + 21_001);
    let stored_events = get_events(&client, &server.base, id, &[]).await;
    assert_eq!(
        stored_events["events"],
        json!([same.clone(), second.clone()])
    );
    assert_eq!(stored_events["total"], 2);
    assert_eq!(stored_events["next"], Value::Null);
    assert_eq!(stored_events["truncated"], false);
    let conflicting = batch(vec![
        event("new", 1_000, "新"),
        event("same", 6_000, "不同"),
    ]);
    assert_eq!(
        upload(&client, &server, &token_a, &conflicting)
            .await
            .status(),
        StatusCode::CONFLICT
    );
    let mut reused = a.clone();
    reused["title"] = json!("changed");
    assert_eq!(
        upload(&client, &server, &token_a, &reused).await.status(),
        StatusCode::CONFLICT
    );
    // 冲突批次没有落库：场次详情与事件列表都应保持原样。
    assert_eq!(get_detail(&client, &server.base, id).await, detail);
    assert_eq!(
        get_events(&client, &server.base, id, &[]).await,
        stored_events
    );

    for _ in 0..2 {
        let response = client
            .delete(&revoke_url)
            .bearer_auth(ADMIN)
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::NO_CONTENT);
        let listing = list_nodes(&client, &nodes_url).await;
        let revoked = listing
            .iter()
            .find(|node| node["id"] == node_a["id"])
            .unwrap();
        assert!(revoked["revoked_at_ms"].is_i64());
        if node_a["revoked_at_ms"].is_null() {
            node_a["revoked_at_ms"] = revoked["revoked_at_ms"].clone();
        }
        assert_eq!(revoked, &node_a);
        assert!(listing.contains(&node_b));
    }
    let after_revoke = batch(vec![event("after-revoke", 21_000, "节点 B 继续上传")]);
    for blocked in [&a, &after_revoke] {
        assert_eq!(
            upload(&client, &other, &token_a, blocked).await.status(),
            StatusCode::UNAUTHORIZED
        );
    }
    assert_eq!(get_detail(&client, &server.base, id).await, detail);
    assert_eq!(
        upload(&client, &other, &token_b, &after_revoke)
            .await
            .status(),
        StatusCode::OK
    );
    let continued = get_detail(&client, &server.base, id).await;
    assert_eq!(continued["event_count"], 3);
    // 新事件仍在 21 秒内，归档终点不变。
    assert_eq!(continued["observed_until_ms"], START + 21_001);
    let continued_events = get_events(&client, &server.base, id, &[]).await;
    assert_eq!(continued_events["total"], 3);
    let stored = continued_events["events"].as_array().unwrap();
    for event in stored_events["events"].as_array().unwrap() {
        assert!(stored.contains(event));
    }
    assert!(stored.contains(&same) && stored.contains(&second));

    drop(other);
    drop(server);
    // 数据库就是唯一真相：重启服务后无需重试发布，直接能读到同一份归档。
    let restarted = serve(&test_db.url).await;
    assert_eq!(get_detail(&client, &restarted.base, id).await, continued);
    assert_eq!(
        get_events(&client, &restarted.base, id, &[]).await,
        continued_events
    );
    let listing = list_nodes(&client, &format!("{}/api/v1/nodes", restarted.base)).await;
    assert!(listing.contains(&node_a) && listing.contains(&node_b));
    assert_eq!(
        upload(&client, &restarted, &token_a, &after_revoke)
            .await
            .status(),
        StatusCode::UNAUTHORIZED
    );
    let replay = upload(&client, &restarted, &token_b, &a)
        .await
        .error_for_status()
        .unwrap()
        .json::<Value>()
        .await
        .unwrap();
    assert_eq!(replay["duplicate"], true);
    let a_batch_id = Uuid::parse_str(a["batch_id"].as_str().unwrap()).unwrap();
    let row = db
        .query_one(
            &format!("SELECT node_id FROM {schema}.ll_batches WHERE batch_id=$1"),
            &[&a_batch_id],
        )
        .await
        .unwrap();
    assert_eq!(row.get::<_, Uuid>("node_id"), node_a_id);

    let delete_url = format!("{}/api/v1/sessions/{id}", restarted.base);
    let wrong_role = client
        .delete(&delete_url)
        .bearer_auth(&token_b)
        .send()
        .await
        .unwrap();
    assert_eq!(wrong_role.status(), StatusCode::UNAUTHORIZED);
    let delete = client
        .delete(&delete_url)
        .bearer_auth(ADMIN)
        .send()
        .await
        .unwrap();
    assert_eq!(delete.status(), StatusCode::NO_CONTENT);
    // 撤回后公开查询立即看不到场次，也不需要等任何文件清理。
    let missing = client
        .get(format!("{}/api/v1/sessions/{id}", restarted.base))
        .send()
        .await
        .unwrap();
    assert_eq!(missing.status(), StatusCode::NOT_FOUND);
    let missing_events = client
        .get(format!("{}/api/v1/sessions/{id}/events", restarted.base))
        .send()
        .await
        .unwrap();
    assert_eq!(missing_events.status(), StatusCode::NOT_FOUND);
    assert!(get_sessions(&client, &restarted.base, &[]).await.is_empty());
    assert_eq!(
        upload(&client, &restarted, &token_b, &a).await.status(),
        StatusCode::GONE
    );
    assert_eq!(
        upload(&client, &restarted, &token_b, &conflicting)
            .await
            .status(),
        StatusCode::GONE
    );
    drop(restarted);
    test_db.drop_schema().await;
}

/// 游标分页：第一页取满时返回 `next`，第二页取完剩余事件后 `next` 为 null。
#[tokio::test]
#[ignore = "requires LIVELOOM_TEST_DATABASE_URL pointing to PostgreSQL"]
async fn paginates_session_events_with_cursor() {
    let test_db = TestDb::new().await;
    let server = serve(&test_db.url).await;
    let client = Client::new();
    let nodes_url = format!("{}/api/v1/nodes", server.base);
    let (_, token) = issue_node(&client, &nodes_url, "分页节点").await;
    let id = session_id("42", START, 0);
    let events = vec![
        event("p1", 1_000, "第一"),
        event("p2", 2_000, "第二"),
        event("p3", 3_000, "第三"),
    ];
    assert_eq!(
        upload(&client, &server, &token, &batch(events))
            .await
            .status(),
        StatusCode::OK
    );

    let first = get_events(&client, &server.base, id, &[("limit", "2")]).await;
    assert_eq!(first["events"].as_array().unwrap().len(), 2);
    assert_eq!(first["events"][0]["id"], "p1");
    assert_eq!(first["events"][1]["id"], "p2");
    // total 是栏目总数，不受游标影响。
    assert_eq!(first["total"], 3);
    assert_eq!(first["truncated"], false);
    let next = first["next"].as_str().expect("第一页应返回下一页游标");
    assert_eq!(next, format!("{}:p2", START + 2_000));

    let second = get_events(
        &client,
        &server.base,
        id,
        &[("limit", "2"), ("after", next)],
    )
    .await;
    assert_eq!(second["events"].as_array().unwrap().len(), 1);
    assert_eq!(second["events"][0]["id"], "p3");
    assert_eq!(second["total"], 3);
    assert_eq!(second["next"], Value::Null);

    let detail = get_detail(&client, &server.base, id).await;
    assert_eq!(detail["event_count"], 3);
    test_db.drop_schema().await;
}

/// `category` 按栏目过滤：danmaku → chat，gift → gift，entry → activity。
#[tokio::test]
#[ignore = "requires LIVELOOM_TEST_DATABASE_URL pointing to PostgreSQL"]
async fn filters_events_by_category() {
    let test_db = TestDb::new().await;
    let server = serve(&test_db.url).await;
    let client = Client::new();
    let nodes_url = format!("{}/api/v1/nodes", server.base);
    let (_, token) = issue_node(&client, &nodes_url, "分类节点").await;
    let id = session_id("42", START, 0);
    let events = vec![
        event_at(START, "danmaku", "chat-1", 1_000, "弹幕"),
        event_at(START, "gift", "gift-1", 2_000, "礼物"),
        event_at(START, "entry", "activity-1", 3_000, "进场"),
    ];
    assert_eq!(
        upload(&client, &server, &token, &batch(events))
            .await
            .status(),
        StatusCode::OK
    );

    let detail = get_detail(&client, &server.base, id).await;
    assert_eq!(detail["event_count"], 3);
    assert_eq!(
        detail["event_counts"],
        json!({"chat": 1, "gift": 1, "activity": 1})
    );

    for (category, expected) in [
        ("chat", "chat-1"),
        ("gift", "gift-1"),
        ("activity", "activity-1"),
    ] {
        let page = get_events(&client, &server.base, id, &[("category", category)]).await;
        assert_eq!(page["total"], 1, "{category}");
        let events = page["events"].as_array().unwrap();
        assert_eq!(events.len(), 1, "{category}");
        assert_eq!(events[0]["id"], expected, "{category}");
    }

    let all = get_events(&client, &server.base, id, &[]).await;
    assert_eq!(all["total"], 3);
    assert_eq!(all["events"].as_array().unwrap().len(), 3);

    let invalid = client
        .get(format!(
            "{}/api/v1/sessions/{id}/events?category=unknown",
            server.base
        ))
        .send()
        .await
        .unwrap();
    assert_eq!(invalid.status(), StatusCode::UNPROCESSABLE_ENTITY);
    test_db.drop_schema().await;
}

/// 场次列表按主播名子串、主播 UID 与开播日期筛选。
#[tokio::test]
#[ignore = "requires LIVELOOM_TEST_DATABASE_URL pointing to PostgreSQL"]
async fn filters_session_list() {
    let test_db = TestDb::new().await;
    let server = serve(&test_db.url).await;
    let client = Client::new();
    let nodes_url = format!("{}/api/v1/nodes", server.base);
    let (_, token) = issue_node(&client, &nodes_url, "目录节点").await;
    // START 是北京时间 2025-06-15 23:06，加一天后落在 2025-06-16。
    let first_start = START;
    let second_start = START + DAY_MS;
    let first_id = session_id("42", first_start, 0);
    let second_id = session_id("43", second_start, 0);
    for source in [
        batch_with(
            "42",
            "测试主播甲",
            first_start,
            vec![event_at(first_start, "danmaku", "a1", 1_000, "甲")],
        ),
        batch_with(
            "43",
            "测试主播乙",
            second_start,
            vec![event_at(second_start, "danmaku", "b1", 1_000, "乙")],
        ),
    ] {
        assert_eq!(
            upload(&client, &server, &token, &source).await.status(),
            StatusCode::OK
        );
    }

    // 默认按开播时间倒序，最近的场次在前。
    let all = get_sessions(&client, &server.base, &[]).await;
    assert_eq!(all.len(), 2);
    assert_eq!(all[0]["session_id"], second_id.to_string());
    assert_eq!(all[1]["session_id"], first_id.to_string());
    assert_eq!(all[0]["streamer_name"], "测试主播乙");

    let by_name = get_sessions(&client, &server.base, &[("streamer", "主播甲")]).await;
    assert_eq!(by_name.len(), 1);
    assert_eq!(by_name[0]["session_id"], first_id.to_string());

    let by_uid = get_sessions(&client, &server.base, &[("streamer", "42")]).await;
    assert_eq!(by_uid.len(), 1);
    assert_eq!(by_uid[0]["session_id"], first_id.to_string());

    let first_day = get_sessions(&client, &server.base, &[("date", "2025-06-15")]).await;
    assert_eq!(first_day.len(), 1);
    assert_eq!(first_day[0]["session_id"], first_id.to_string());

    let second_day = get_sessions(&client, &server.base, &[("date", "2025-06-16")]).await;
    assert_eq!(second_day.len(), 1);
    assert_eq!(second_day[0]["session_id"], second_id.to_string());

    let limited = get_sessions(&client, &server.base, &[("limit", "1")]).await;
    assert_eq!(limited.len(), 1);
    assert_eq!(limited[0]["session_id"], second_id.to_string());
    test_db.drop_schema().await;
}

/// 事件按 `(event_ts_ms, message_id)` 升序返回，与上传顺序无关。
#[tokio::test]
#[ignore = "requires LIVELOOM_TEST_DATABASE_URL pointing to PostgreSQL"]
async fn orders_events_by_time_then_message_id() {
    let test_db = TestDb::new().await;
    let server = serve(&test_db.url).await;
    let client = Client::new();
    let nodes_url = format!("{}/api/v1/nodes", server.base);
    let (_, token) = issue_node(&client, &nodes_url, "排序节点").await;
    let id = session_id("42", START, 0);
    // 故意打乱上传顺序：同一秒的两条事件按 message_id 决定先后。
    let events = vec![
        event("z", 3_000, "最晚"),
        event("b", 1_000, "同秒 b"),
        event("a", 1_000, "同秒 a"),
    ];
    assert_eq!(
        upload(&client, &server, &token, &batch(events))
            .await
            .status(),
        StatusCode::OK
    );

    let page = get_events(&client, &server.base, id, &[]).await;
    let ids: Vec<_> = page["events"]
        .as_array()
        .unwrap()
        .iter()
        .map(|event| event["id"].as_str().unwrap())
        .collect();
    assert_eq!(ids, ["a", "b", "z"]);
    assert_eq!(page["next"], Value::Null);
    test_db.drop_schema().await;
}

/// 下播时间来自 B 站服务端，并据此确认场次已结束。
///
/// `observed_until_ms` 只表示「录到这里」，不等于下播时间——主播可能在下播前
/// 沉默很久。真正的结束时刻来自 `PREPARING.send_time` 或 `CUT_OFF_V2.timestamp`。
#[tokio::test]
#[ignore = "requires LIVELOOM_TEST_DATABASE_URL pointing to PostgreSQL"]
async fn session_end_comes_from_server_time() {
    let test_db = TestDb::new().await;
    let server = serve(&test_db.url).await;
    let client = Client::new();
    let nodes = format!("{}/api/v1/nodes", server.base);
    let (_, token) = issue_node(&client, &nodes, "结束时间节点").await;

    let end_ts = START / 1000 + 3_600;
    let events = vec![
        event("a", 1_000, "直播中"),
        json!({
            "id": format!("preparing-100-{end_ts}"),
            "roomId": 100,
            "type": "preparing",
            "username": "",
            "content": "下播了",
            "timestamp": end_ts,
            "uid": 0,
            "color": 16_777_215,
            "guardLevel": 0,
            "isAdmin": false,
            "dmType": 0,
        }),
    ];
    let response = upload(&client, &server, &token, &batch(events)).await;
    let status = response.status();
    let body = response.text().await.unwrap();
    assert_eq!(status, StatusCode::OK, "upload failed: {body}");
    let id: serde_json::Value = serde_json::from_str(&body).unwrap();
    let id = id["session_id"].as_str().unwrap().to_string();

    let detail: Value = client
        .get(format!("{}/api/v1/sessions/{id}", server.base))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(detail["ended"], true);
    assert_eq!(detail["live_end_ms"], end_ts * 1000);
    assert_eq!(detail["end_source"], "preparing_send_time");
    test_db.drop_schema().await;
}

/// 场次汇总：看过人数与点赞数只保留最终值，在线人数保留时间序列，
/// 标题变更按发生顺序记录。
#[tokio::test]
#[ignore = "requires LIVELOOM_TEST_DATABASE_URL pointing to PostgreSQL"]
async fn summary_is_stored_per_session() {
    let test_db = TestDb::new().await;
    let server = serve(&test_db.url).await;
    let client = Client::new();
    let nodes = format!("{}/api/v1/nodes", server.base);
    let (_, token) = issue_node(&client, &nodes, "汇总节点").await;

    let mut body = batch(vec![event("a", 1_000, "直播中")]);
    body["summary"] = json!({
        "watched": 4515,
        "likes": 3227,
        "online": [
            {"at_ms": START + 1_000, "online": 5000, "count": 1084},
            {"at_ms": START + 31_000, "online": 4800, "count": 1002},
        ],
        "room_changes": [
            {"title": "新标题", "area": "虚拟主播", "parent_area": "虚拟主播",
             "area_id": 371, "parent_area_id": 9}
        ]
    });
    let response = upload(&client, &server, &token, &body).await;
    assert_eq!(response.status(), StatusCode::OK);
    let id = response.json::<Value>().await.unwrap()["session_id"]
        .as_str()
        .unwrap()
        .to_string();

    let detail: Value = client
        .get(format!("{}/api/v1/sessions/{id}", server.base))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(detail["watched"], 4515);
    assert_eq!(detail["likes"], 3227);
    // 未收到下播事件，场次仍是进行中
    assert_eq!(detail["ended"], false);
    assert_eq!(detail["live_end_ms"], Value::Null);

    let online: Value = client
        .get(format!("{}/api/v1/sessions/{id}/online", server.base))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(online["samples"].as_array().unwrap().len(), 2);
    assert_eq!(online["samples"][0]["online"], 5000);

    let changes: Value = client
        .get(format!("{}/api/v1/sessions/{id}/room-changes", server.base))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let changes = changes["changes"].as_array().unwrap();
    assert_eq!(changes.len(), 1);
    assert_eq!(changes[0]["title"], "新标题");
    assert_eq!(changes[0]["area_id"], 371);
    test_db.drop_schema().await;
}

/// 没有下播事件时不能靠「最后一条事件时间」推断结束，也不能拿本机时钟顶替。
#[tokio::test]
#[ignore = "requires LIVELOOM_TEST_DATABASE_URL pointing to PostgreSQL"]
async fn quiet_session_is_not_marked_ended() {
    let test_db = TestDb::new().await;
    let server = serve(&test_db.url).await;
    let client = Client::new();
    let nodes = format!("{}/api/v1/nodes", server.base);
    let (_, token) = issue_node(&client, &nodes, "静默节点").await;

    let response = upload(&client, &server, &token, &batch(vec![event("a", 1_000, "直播中")])).await;
    assert_eq!(response.status(), StatusCode::OK);
    let id = response.json::<Value>().await.unwrap()["session_id"]
        .as_str()
        .unwrap()
        .to_string();

    let detail: Value = client
        .get(format!("{}/api/v1/sessions/{id}", server.base))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(detail["ended"], false);
    assert_eq!(detail["live_end_ms"], Value::Null);
    // 没采到就是 null，不能是 0
    assert_eq!(detail["watched"], Value::Null);
    assert_eq!(detail["likes"], Value::Null);
    test_db.drop_schema().await;
}
