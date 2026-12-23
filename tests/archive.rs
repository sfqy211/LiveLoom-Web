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
        redis_url: None,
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
/// 隔离测试库首次创建管理员，返回会话 cookie。
///
/// 管理端改成浏览器会话之后，本机测试没有 https，所以 cookie 名是不带
/// `__Host-` 前缀的那个（见 `auth::cookie_name`）。
async fn admin_cookie(client: &Client, base: &str, setup_key: &str) -> String {
    let response = client
        .post(format!("{base}/api/v1/admin/setup"))
        .json(&json!({"setup_key": setup_key,"username":"owner","password":"test-password-for-owner"}))
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK, "admin login should succeed");
    let raw = response.headers()["set-cookie"].to_str().unwrap();
    raw.split(';').next().unwrap().to_string()
}

/// 带会话 cookie 的 GET。
async fn get_json_with_cookie(client: &Client, url: &str, cookie: &str) -> Value {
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

    let delete_url = format!("{}/api/v1/admin/sessions/{id}", restarted.base);
    // 没有会话就是 401
    let anonymous = client.delete(&delete_url).send().await.unwrap();
    assert_eq!(anonymous.status(), StatusCode::UNAUTHORIZED);
    // 节点令牌不能当管理员用
    let wrong_role = client
        .delete(&delete_url)
        .bearer_auth(&token_b)
        .send()
        .await
        .unwrap();
    assert_eq!(wrong_role.status(), StatusCode::UNAUTHORIZED);
    let cookie = admin_cookie(&client, &restarted.base, ADMIN).await;
    let delete = client
        .delete(&delete_url)
        .header(reqwest::header::COOKIE, &cookie)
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
    assert_eq!(detail["heat"][0]["first_ms"], START + 1_000);
    assert_eq!(detail["heat"][0]["category"], "chat");
    assert_eq!(detail["heat"][0]["count"], 3);
    let start = (START + 2_000).to_string();
    let seek = get_events(
        &client,
        &server.base,
        id,
        &[("category", "chat"), ("from_ms", &start), ("limit", "1")],
    )
    .await;
    assert_eq!(seek["total"], 2);
    assert_eq!(seek["events"][0]["id"], "p2");
    assert_eq!(seek["next"], next);
    test_db.drop_schema().await;
}

#[tokio::test]
#[ignore = "requires LIVELOOM_TEST_DATABASE_URL pointing to PostgreSQL"]
async fn seeks_and_filters_events_in_both_directions() {
    let test_db = TestDb::new().await;
    let server = serve(&test_db.url).await;
    let client = Client::new();
    let (_, token) = issue_node(&client, &format!("{}/api/v1/nodes", server.base), "定位").await;
    let id = session_id("42", START, 0);
    let mut gift = event_at(START, "gift", "gift", 5_000, "礼物");
    gift["price"] = json!(2500);
    gift["count"] = json!(3);
    let mut free = gift.clone();
    free["id"] = json!("free");
    free["coinType"] = json!("silver");
    let mut likes = event_at(START, "like", "like", 6_000, "点赞");
    likes["count"] = json!(8);
    let mut other = event("other", 4_000, "100% off");
    other["uid"] = json!(99);
    other["username"] = json!("路人");
    let events = vec![
        event("a", 1_000, "开始"),
        event("b", 2_000, "100% OFF"),
        event("c", 2_000, "100X off"),
        event("d", 3_000, "100% off"),
        other,
        gift,
        free,
        likes,
        event_at(START, "entry", "in", 7_000, "进场"),
    ];
    upload(&client, &server, &token, &batch(events))
        .await
        .error_for_status()
        .unwrap();
    let at = (START + 3_000).to_string();
    let page = get_events(&client, &server.base, id, &[("at_ms", &at), ("limit", "4")]).await;
    assert_eq!(page["total"], 9);
    assert_eq!(page["events"][0]["id"], "b");
    assert_eq!(page["events"][2]["id"], "d");
    let before = page["previous"].as_str().unwrap();
    let earlier = get_events(&client, &server.base, id, &[("before", before)]).await;
    assert_eq!(earlier["events"][0]["id"], "a");
    assert_eq!(earlier["events"].as_array().unwrap().len(), 1);
    let after = page["next"].as_str().unwrap();
    let later = get_events(&client, &server.base, id, &[("after", after)]).await;
    assert_eq!(later["events"].as_array().unwrap().len(), 4);

    let from = (START + 2_000).to_string();
    let matches = get_events(
        &client,
        &server.base,
        id,
        &[
            ("from_ms", &from),
            ("to_ms", &at),
            ("author", "观众"),
            ("keyword", "100% off"),
        ],
    )
    .await;
    assert_eq!(matches["total"], 1);
    assert_eq!(matches["events"][0]["id"], "b");
    let named = get_events(&client, &server.base, id, &[("author", "路")]).await;
    assert_eq!(named["total"], 1);
    // 只匹配数字昵称或正文，忽略 UID 为 99 的那条记录。同一条事件只计一次。
    let mut by_name = event("name", 8_000, "99");
    by_name["username"] = json!("游客99");
    let by_text = event("text", 9_000, "99% OFF");
    upload(&client, &server, &token, &batch(vec![by_name, by_text]))
        .await.error_for_status().unwrap();
    let numeric_name = get_events(&client, &server.base, id, &[("author", "99")]).await;
    assert_eq!(numeric_name["total"], 1);
    assert_eq!(numeric_name["events"][0]["id"], "name");
    let unified = get_events(&client, &server.base, id, &[("q", "99"), ("limit", "1")]).await;
    assert_eq!(unified["total"], 2);
    assert_eq!(unified["events"][0]["id"], "name");
    let tail = get_events(&client, &server.base, id, &[
        ("q", "99"), ("after", unified["next"].as_str().unwrap()),
    ]).await;
    assert_eq!(tail["events"][0]["id"], "text");
    let heat = get_json(&client, &format!("{}/api/v1/sessions/{id}?q=99", server.base)).await;
    assert_eq!(heat["event_count"], 2);
    assert_eq!(heat["heat"][0]["count"], 2);
    let literal = get_events(&client, &server.base, id, &[("q", "99% off")]).await;
    assert_eq!(literal["total"], 1);
    let scoped = get_events(&client, &server.base, id, &[("q", "99"), ("to_ms", &(START + 9_000).to_string())]).await;
    assert_eq!(scoped["total"], 1);
    let filtered = get_json(
        &client,
        &format!("{}/api/v1/sessions/{id}?author=观众&keyword=100%25", server.base),
    )
    .await;
    assert_eq!(filtered["event_count"], 2);
    assert_eq!(filtered["heat"][0]["count"], 2);
    let detail = get_detail(&client, &server.base, id).await;
    let sum = |key: &str| {
        detail["heat"]
            .as_array()
            .unwrap()
            .iter()
            .map(|point| point[key].as_i64().unwrap())
            .sum::<i64>()
    };
    assert_eq!(sum("chats"), 7);
    assert_eq!(sum("entries"), 1);
    assert_eq!(sum("likes"), 8);
    assert_eq!(sum("spend_milli_yuan"), 7500);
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

/// 主播名录：一位主播一行，统计他的场次与事件；搜索词同时匹配名字、UID 与直播间号。
#[tokio::test]
#[ignore = "requires LIVELOOM_TEST_DATABASE_URL pointing to PostgreSQL"]
async fn lists_streamers_with_session_counts() {
    let test_db = TestDb::new().await;
    let server = serve(&test_db.url).await;
    let client = Client::new();
    let nodes = format!("{}/api/v1/nodes", server.base);
    let (_, token) = issue_node(&client, &nodes, "名录节点").await;

    // 同一主播两场（一场在第一天、一场在第二天），另一位主播一场。
    for source in [
        batch_with("42", "测试主播甲", START, vec![event_at(START, "danmaku", "a1", 1_000, "甲")]),
        batch_with(
            "42",
            "测试主播甲",
            START + DAY_MS,
            vec![event_at(START + DAY_MS, "danmaku", "a2", 1_000, "甲")],
        ),
        batch_with("43", "测试主播乙", START, vec![event_at(START, "danmaku", "b1", 1_000, "乙")]),
    ] {
        assert_eq!(
            upload(&client, &server, &token, &source).await.status(),
            StatusCode::OK
        );
    }

    let roster = get_json(&client, &format!("{}/api/v1/streamers", server.base)).await;
    let streamers = roster["streamers"].as_array().unwrap();
    assert_eq!(streamers.len(), 2);
    // 最近开播的在前：42 的第二场在第二天，排第一
    assert_eq!(streamers[0]["streamer_uid"], "42");
    assert_eq!(streamers[0]["session_count"], 2);
    assert_eq!(streamers[0]["event_count"], 2);
    assert_eq!(streamers[1]["streamer_name"], "测试主播乙");
    // 名录只带主播头像，不带场次封面——封面只描述单场，不是主播的属性
    assert!(streamers[0].get("avatar_url").is_some());
    assert!(streamers[0].get("cover_url").is_none());

    // 名字子串
    let by_name = get_json(&client, &format!("{}/api/v1/streamers?q=主播乙", server.base)).await;
    assert_eq!(by_name["streamers"].as_array().unwrap().len(), 1);
    // 精确 UID
    let by_uid = get_json(&client, &format!("{}/api/v1/streamers?q=43", server.base)).await;
    assert_eq!(by_uid["streamers"][0]["streamer_uid"], "43");
    // 精确直播间号（batch_with 里房间号都是 100，两位主播都能命中，这不是错误——房间号确实相同）
    let by_room = get_json(&client, &format!("{}/api/v1/streamers?q=100", server.base)).await;
    assert_eq!(by_room["streamers"].as_array().unwrap().len(), 2);
    // 搜不到时不编造结果
    let none = get_json(&client, &format!("{}/api/v1/streamers?q=查无此人", server.base)).await;
    assert_eq!(none["streamers"].as_array().unwrap().len(), 0);

    // 拼音检索：输入拼音字母能命中中文名（「测试主播甲」→ ceshi…）
    let by_pinyin = get_json(&client, &format!("{}/api/v1/streamers?q=ceshi", server.base)).await;
    assert_eq!(by_pinyin["streamers"].as_array().unwrap().len(), 2);
    // 首字母缩写也能命中
    let by_initials = get_json(&client, &format!("{}/api/v1/streamers?q=cszb", server.base)).await;
    assert_eq!(by_initials["streamers"].as_array().unwrap().len(), 2);
    // 单个拼音字母（如 y）只在名字或拼音里含 y 时命中
    let by_letter = get_json(&client, &format!("{}/api/v1/streamers?q=c", server.base)).await;
    assert_eq!(by_letter["streamers"].as_array().unwrap().len(), 2);
    test_db.drop_schema().await;
}

/// 首页统计：累计数字、在录场次与 24 小时桶；桶的总和等于窗口内事件数。
#[tokio::test]
#[ignore = "requires LIVELOOM_TEST_DATABASE_URL pointing to PostgreSQL"]
async fn overview_totals_and_window() {
    let test_db = TestDb::new().await;
    let server = serve(&test_db.url).await;
    let client = Client::new();
    let nodes = format!("{}/api/v1/nodes", server.base);
    let (_, token) = issue_node(&client, &nodes, "统计节点").await;

    // 两场相差一小时：都落在以最近事件为终点的 24 小时窗口里
    for source in [
        batch_with("42", "测试主播甲", START, vec![event_at(START, "danmaku", "a1", 1_000, "甲")]),
        batch_with(
            "43",
            "测试主播乙",
            START + 3_600_000,
            vec![event_at(START + 3_600_000, "danmaku", "b1", 1_000, "乙")],
        ),
    ] {
        assert_eq!(
            upload(&client, &server, &token, &source).await.status(),
            StatusCode::OK
        );
    }

    let overview = get_json(&client, &format!("{}/api/v1/overview", server.base)).await;
    let totals = &overview["totals"];
    assert_eq!(totals["sessions"], 2);
    assert_eq!(totals["streamers"], 2);
    assert_eq!(totals["events"], 2);
    // 没采到观看的场次不参与累计，也不当作 0 把覆盖率算满
    assert_eq!(totals["watched"], 0);
    assert_eq!(totals["watched_sessions"], 0);
    // 两场都没有下播事件（这里只上传了弹幕），所以都算在录
    assert_eq!(totals["live_sessions"], 2);

    let window = &overview["window"];
    assert_eq!(window["hours"], 24);
    let buckets = window["buckets"].as_array().unwrap();
    assert_eq!(buckets.len(), 24);
    let sum: i64 = buckets
        .iter()
        .map(|bucket| bucket["events"].as_i64().unwrap())
        .sum();
    assert_eq!(sum, window["events"].as_i64().unwrap());
    assert_eq!(sum, 2);
    // 窗口终点是「最近一条事件所在小时的下一小时」，所以窗口里一定包含最近的事件
    let end = window["end_ms"].as_i64().unwrap();
    let start = window["start_ms"].as_i64().unwrap();
    assert_eq!(end - start, 24 * 3_600_000);
    // 峰值就是有事件的那一小时
    assert_eq!(window["peak"]["events"], 1);
    test_db.drop_schema().await;
}

#[tokio::test]
#[ignore = "requires LIVELOOM_TEST_DATABASE_URL pointing to PostgreSQL"]
async fn overview_backfill_and_overlapping_batches_count_each_event_once() {
    let db = TestDb::new().await;
    let server = serve(&db.url).await;
    let client = Client::new();
    let (_, token) = issue_node(&client, &format!("{}/api/v1/nodes", server.base), "回填").await;
    let first = event("a", 1000, "旧事件");
    let source = batch(vec![first.clone()]);
    assert_eq!(upload(&client, &server, &token, &source).await.status(), StatusCode::OK);
    drop(server);

    // 模拟只有历史明细的旧库，重新启动完成回填。
    db.db.batch_execute(&format!("DROP TABLE {}.ll_overview_hours", db.schema))
        .await.unwrap();
    let server = serve(&db.url).await;
    let overlap = batch(vec![first, event("b", DAY_MS + 1000, "新事件")]);
    assert_eq!(upload(&client, &server, &token, &overlap).await.status(), StatusCode::OK);
    drop(server);
    let server = serve(&db.url).await;
    let url = format!("{}/api/v1/overview", server.base);
    let overview = get_json(&client, &url).await;
    assert_eq!(overview["totals"]["events"], 2);
    assert_eq!(overview["totals"]["chats"], 2);
    assert_eq!(overview["window"]["events"], 1);
    assert_eq!(overview["window"]["previous_events"], 1);
    db.drop_schema().await;
}

/// 空归档：统计全 0，窗口为空，不拿本机时钟编一个窗口出来。
#[tokio::test]
#[ignore = "requires LIVELOOM_TEST_DATABASE_URL pointing to PostgreSQL"]
async fn overview_on_empty_archive_has_no_window() {
    let test_db = TestDb::new().await;
    let server = serve(&test_db.url).await;
    let client = Client::new();

    let overview = get_json(&client, &format!("{}/api/v1/overview", server.base)).await;
    assert_eq!(overview["totals"]["sessions"], 0);
    assert_eq!(overview["totals"]["first_live_start_ms"], Value::Null);
    assert_eq!(overview["window"]["buckets"].as_array().unwrap().len(), 0);
    assert_eq!(overview["window"]["peak"], Value::Null);
    test_db.drop_schema().await;
}

/// `uid` 参数按精确 UID 过滤，不会连带匹配名字里含这串数字的其他主播。
#[tokio::test]
#[ignore = "requires LIVELOOM_TEST_DATABASE_URL pointing to PostgreSQL"]
async fn filters_sessions_by_exact_uid() {
    let test_db = TestDb::new().await;
    let server = serve(&test_db.url).await;
    let client = Client::new();
    let nodes = format!("{}/api/v1/nodes", server.base);
    let (_, token) = issue_node(&client, &nodes, "UID 节点").await;

    for source in [
        // 名字里正好含有「42」，但 UID 不是 42
        batch_with("990001", "42号直播间", START, vec![event_at(START, "danmaku", "x1", 1_000, "甲")]),
        batch_with("42", "测试主播", START, vec![event_at(START, "danmaku", "y1", 1_000, "乙")]),
    ] {
        assert_eq!(
            upload(&client, &server, &token, &source).await.status(),
            StatusCode::OK
        );
    }

    let matched = get_sessions(&client, &server.base, &[("uid", "42")]).await;
    assert_eq!(matched.len(), 1);
    assert_eq!(matched[0]["streamer_uid"], "42");

    // 旧的 streamer 参数仍然按「UID 或名字子串」匹配，两种写法不能互相挤掉
    let loose = get_sessions(&client, &server.base, &[("streamer", "42")]).await;
    assert_eq!(loose.len(), 2);
    test_db.drop_schema().await;
}

/// 毫秒时间戳 → 北京时间的 `YYYY-MM-DD`。测试自己算，不借服务端的私有 helper。
fn beijing_date(ms: i64) -> String {
    let days = (ms + 8 * 3_600_000).div_euclid(86_400_000);
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = y + i64::from(month <= 2);
    format!("{year:04}-{month:02}-{day:02}")
}

/// `YYYY-MM-DD` → 距 1970-01-01 的天数，用来量区间长度。
fn day_number(day: &str) -> i64 {
    let ms = chrono_free_day_ms(day);
    ms.div_euclid(86_400_000)
}

fn chrono_free_day_ms(day: &str) -> i64 {
    let mut parts = day.split('-');
    let year: i64 = parts.next().unwrap().parse().unwrap();
    let month: i64 = parts.next().unwrap().parse().unwrap();
    let date: i64 = parts.next().unwrap().parse().unwrap();
    let y = year - i64::from(month <= 2);
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = (month + 9) % 12;
    let doy = (153 * mp + 2) / 5 + date - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    (era * 146_097 + doe - 719_468) * 86_400_000
}

/// 主播详情：累计数字 + 按北京时间的每日活跃度；点阵锚在最后一场开播那天。
#[tokio::test]
#[ignore = "requires LIVELOOM_TEST_DATABASE_URL pointing to PostgreSQL"]
async fn streamer_profile_reports_daily_activity() {
    let test_db = TestDb::new().await;
    let server = serve(&test_db.url).await;
    let client = Client::new();
    let nodes = format!("{}/api/v1/nodes", server.base);
    let (_, token) = issue_node(&client, &nodes, "详情节点").await;

    // 同一主播：第一天一场、第二天两场（同一天不同时刻，场次 ID 才不会撞），第三天再一场
    for (offset_ms, tag) in [
        (0_i64, "a"),
        (DAY_MS, "b1"),
        // START 是北京时间 23:06，加半小时仍在同一天；加 6 小时会跨到次日，分组就对不上了
        (DAY_MS + 30 * 60_000, "b2"),
        (2 * DAY_MS, "c"),
    ] {
        let start = START + offset_ms;
        assert_eq!(
            upload(
                &client,
                &server,
                &token,
                &batch_with(
                    "42",
                    "测试主播",
                    start,
                    vec![event_at(start, "danmaku", tag, 1_000, tag)]
                )
            )
            .await
            .status(),
            StatusCode::OK
        );
    }

    let profile = get_json(&client, &format!("{}/api/v1/streamers/42", server.base)).await;
    assert_eq!(profile["streamer"]["streamer_uid"], "42");
    assert_eq!(profile["streamer"]["session_count"], 4);
    assert_eq!(profile["streamer"]["event_count"], 4);
    assert_eq!(profile["days"], 365);

    // 有直播的三天各一条，按日期升序；第二天两场
    let activity = profile["activity"].as_array().unwrap();
    assert_eq!(activity.len(), 3);
    assert_eq!(activity[1]["sessions"], 2);
    let days: Vec<&str> = activity.iter().map(|day| day["day"].as_str().unwrap()).collect();
    let mut sorted = days.clone();
    sorted.sort_unstable();
    assert_eq!(days, sorted);

    // 点阵右端锚在最后一场开播那天，不是服务器今天
    assert_eq!(profile["end_day"], days[2]);
    // 365 天的窗口：起点和终点相隔 364 天
    let span = day_number(profile["start_day"].as_str().unwrap())
        ..=day_number(profile["end_day"].as_str().unwrap());
    assert_eq!(span.count(), 365);

    // 天数可调
    let week = get_json(&client, &format!("{}/api/v1/streamers/42?days=7", server.base)).await;
    assert_eq!(week["days"], 7);
    assert_eq!(week["activity"].as_array().unwrap().len(), 3);

    let missing = client
        .get(format!("{}/api/v1/streamers/999", server.base))
        .send()
        .await
        .unwrap();
    assert_eq!(missing.status(), StatusCode::NOT_FOUND);
    test_db.drop_schema().await;
}

/// 场次列表的日期区间、分页与总数，以及封面字段。
#[tokio::test]
#[ignore = "requires LIVELOOM_TEST_DATABASE_URL pointing to PostgreSQL"]
async fn session_list_ranges_pagination_and_cover() {
    let test_db = TestDb::new().await;
    let server = serve(&test_db.url).await;
    let client = Client::new();
    let nodes = format!("{}/api/v1/nodes", server.base);
    let (_, token) = issue_node(&client, &nodes, "区间节点").await;

    // 连续五天各一场
    for offset_days in 0..5_i64 {
        let start = START + offset_days * DAY_MS;
        let mut payload = batch_with(
            "42",
            "测试主播",
            start,
            vec![event_at(start, "danmaku", &format!("d{offset_days}"), 1_000, "x")],
        );
        // 第三场带封面，验证 cover_url 直通
        if offset_days == 2 {
            payload["cover_url"] = json!("https://example.com/cover.jpg");
        }
        assert_eq!(
            upload(&client, &server, &token, &payload).await.status(),
            StatusCode::OK
        );
    }

    let all = get_json(&client, &format!("{}/api/v1/sessions?uid=42", server.base)).await;
    assert_eq!(all["total"], 5);
    assert_eq!(all["sessions"].as_array().unwrap().len(), 5);

    // 区间是闭区间：从第 2 天到第 4 天 = 3 场
    let from = beijing_date(START + DAY_MS);
    let to = beijing_date(START + 3 * DAY_MS);
    let ranged = get_json(
        &client,
        &format!("{}/api/v1/sessions?uid=42&from={from}&to={to}", server.base),
    )
    .await;
    assert_eq!(ranged["total"], 3);
    assert_eq!(ranged["sessions"].as_array().unwrap().len(), 3);

    // 分页：limit + offset，total 始终是总数
    let page = get_json(
        &client,
        &format!("{}/api/v1/sessions?uid=42&limit=2&offset=2", server.base),
    )
    .await;
    assert_eq!(page["total"], 5);
    assert_eq!(page["sessions"].as_array().unwrap().len(), 2);

    // 封面：带的那一场有值，其余为 null
    let covers: Vec<&str> = all["sessions"]
        .as_array()
        .unwrap()
        .iter()
        .map(|session| session["cover_url"].as_str().unwrap_or(""))
        .collect();
    assert_eq!(covers.iter().filter(|cover| **cover == "https://example.com/cover.jpg").count(), 1);

    // 非法日期给出 422，而不是静默当作没有筛选
    let bad = client
        .get(format!("{}/api/v1/sessions?uid=42&from=2025-13-01", server.base))
        .send()
        .await
        .unwrap();
    assert_eq!(bad.status(), StatusCode::UNPROCESSABLE_ENTITY);
    test_db.drop_schema().await;
}

/// 归属：社团 + 分区，未分类的主播也能有分区；名录、详情与筛选都要一致。
#[tokio::test]
#[ignore = "requires LIVELOOM_TEST_DATABASE_URL pointing to PostgreSQL"]
async fn streamer_org_and_division() {
    let test_db = TestDb::new().await;
    let server = serve(&test_db.url).await;
    let client = Client::new();
    let nodes = format!("{}/api/v1/nodes", server.base);
    let (_, token) = issue_node(&client, &nodes, "归属节点").await;

    // 三位主播：一位属于社团 A 的分区甲，一位属于社团 A 的分区乙，一位未分类但有分区
    for (uid, name) in [("101", "甲主播"), ("102", "乙主播"), ("103", "丙主播")] {
        let payload = batch_with(uid, name, START, vec![event_at(START, "danmaku", uid, 1_000, "x")]);
        assert_eq!(
            upload(&client, &server, &token, &payload).await.status(),
            StatusCode::OK
        );
    }

    let cookie = admin_cookie(&client, &server.base, ADMIN).await;
    let put = |uid: &str, body: Value| {
        let client = client.clone();
        let cookie = cookie.clone();
        let url = format!("{}/api/v1/admin/streamers/{uid}/profile", server.base);
        async move {
            client
                .put(url)
                .header(reqwest::header::COOKIE, cookie)
                .json(&body)
                .send()
                .await
                .unwrap()
        }
    };
    for (uid, org, division) in [
        ("101", Some("社团A"), Some("分区甲")),
        ("102", Some("社团A"), Some("分区乙")),
        ("103", None, Some("独立分区")),
    ] {
        let response = put(uid, json!({"org": org, "division": division})).await;
        assert_eq!(response.status(), StatusCode::OK);
        let body: Value = response.json().await.unwrap();
        assert_eq!(body["org"], json!(org));
    }

    // 名录里带上归属
    let roster = get_json(&client, &format!("{}/api/v1/streamers", server.base)).await;
    let by_uid = |uid: &str| {
        roster["streamers"]
            .as_array()
            .unwrap()
            .iter()
            .find(|item| item["streamer_uid"] == uid)
            .unwrap()
            .clone()
    };
    assert_eq!(by_uid("101")["org"], "社团A");
    assert_eq!(by_uid("101")["division"], "分区甲");
    assert_eq!(by_uid("103")["org"], Value::Null);
    assert_eq!(by_uid("103")["division"], "独立分区");

    // 按社团筛
    let org_a = get_json(&client, &format!("{}/api/v1/streamers?org=社团A", server.base)).await;
    assert_eq!(org_a["streamers"].as_array().unwrap().len(), 2);
    // 按分区筛
    let division = get_json(&client, &format!("{}/api/v1/streamers?division=分区甲", server.base)).await;
    assert_eq!(division["streamers"].as_array().unwrap().len(), 1);
    assert_eq!(division["streamers"][0]["streamer_uid"], "101");
    // 只看未分类
    let unclassified = get_json(&client, &format!("{}/api/v1/streamers?scope=unclassified", server.base)).await;
    assert_eq!(unclassified["streamers"].as_array().unwrap().len(), 1);
    assert_eq!(unclassified["streamers"][0]["streamer_uid"], "103");

    // 分类汇总：社团 A 有两个分区；未分类 1 位
    let taxonomy = get_json(&client, &format!("{}/api/v1/streamers/taxonomy", server.base)).await;
    let orgs = taxonomy["orgs"].as_array().unwrap();
    assert_eq!(orgs.len(), 1);
    assert_eq!(orgs[0]["name"], "社团A");
    assert_eq!(orgs[0]["streamers"], 2);
    let mut divisions: Vec<&str> = orgs[0]["divisions"]
        .as_array()
        .unwrap()
        .iter()
        .map(|value| value.as_str().unwrap())
        .collect();
    divisions.sort_unstable();
    assert_eq!(divisions, vec!["分区乙", "分区甲"]);
    assert_eq!(taxonomy["unclassified"], 1);

    // 详情页也带归属
    let profile = get_json(&client, &format!("{}/api/v1/streamers/101", server.base)).await;
    assert_eq!(profile["streamer"]["org"], "社团A");
    assert_eq!(profile["streamer"]["division"], "分区甲");

    // 清空归属 = 回到未分类，记录被删掉
    let cleared = put("101", json!({"org": null, "division": null})).await;
    assert_eq!(cleared.status(), StatusCode::OK);
    let after = get_json(&client, &format!("{}/api/v1/streamers?scope=unclassified", server.base)).await;
    let uids: Vec<&str> = after["streamers"]
        .as_array()
        .unwrap()
        .iter()
        .map(|item| item["streamer_uid"].as_str().unwrap())
        .collect();
    assert_eq!(uids.len(), 2);
    assert!(uids.contains(&"101"));

    // 空白标签按「没填」处理，不会写出一个叫 "  " 的社团
    let blank = put("102", json!({"org": "   ", "division": "  "})).await;
    assert_eq!(blank.status(), StatusCode::OK);
    let body: Value = blank.json().await.unwrap();
    assert_eq!(body["org"], Value::Null);
    assert_eq!(body["division"], Value::Null);

    // 给没收录的主播打标签：404，不留孤立记录
    assert_eq!(
        put("999999", json!({"org": "社团B"})).await.status(),
        StatusCode::NOT_FOUND
    );
    // 超长标签被拒
    assert_eq!(
        put("102", json!({"org": "x".repeat(61)})).await.status(),
        StatusCode::UNPROCESSABLE_ENTITY
    );
    test_db.drop_schema().await;
}

/// 管理员登录：密码对了才发会话；错密码不泄露任何东西；会话能保护管理接口。
#[tokio::test]
#[ignore = "requires LIVELOOM_TEST_DATABASE_URL pointing to PostgreSQL"]
async fn admin_login_and_session_guard() {
    let test_db = TestDb::new().await;
    let server = serve(&test_db.url).await;
    let client = Client::new();
    let nodes = format!("{}/api/v1/nodes", server.base);
    let (_, token) = issue_node(&client, &nodes, "登录节点").await;
    let payload = batch_with("42", "主播", START, vec![event_at(START, "danmaku", "a1", 1_000, "x")]);
    assert_eq!(
        upload(&client, &server, &token, &payload).await.status(),
        StatusCode::OK
    );

    // 未登录：自检说未登录，管理接口 401
    let me = get_json(&client, &format!("{}/api/v1/admin/me", server.base)).await;
    assert_eq!(me["authenticated"], false);
    assert_eq!(
        client
            .put(format!("{}/api/v1/admin/streamers/42/profile", server.base))
            .json(&json!({"org": "x"}))
            .send()
            .await
            .unwrap()
            .status(),
        StatusCode::UNAUTHORIZED
    );

    admin_cookie(&client,&server.base,ADMIN).await;
    // 错密码：401，且不返回会话 cookie
    let wrong = client
        .post(format!("{}/api/v1/admin/login", server.base))
        .json(&json!({"username":"owner","password": "not-the-password"}))
        .send()
        .await
        .unwrap();
    assert_eq!(wrong.status(), StatusCode::UNAUTHORIZED);
    assert!(wrong.headers().get(reqwest::header::SET_COOKIE).is_none());

    // 对密码：200 + HttpOnly 会话 cookie，响应体里没有令牌
    let login = client
        .post(format!("{}/api/v1/admin/login", server.base))
        .json(&json!({"username":"owner","password": "test-password-for-owner"}))
        .send()
        .await
        .unwrap();
    assert_eq!(login.status(), StatusCode::OK);
    let cookie = login.headers()["set-cookie"].to_str().unwrap().to_string();
    assert!(cookie.contains("HttpOnly"));
    assert!(cookie.contains("SameSite=Strict"));
    let body: Value = login.json().await.unwrap();
    assert_eq!(body["authenticated"], true);
    assert!(body.get("token").is_none(), "令牌不应出现在响应体里");
    let cookie = cookie.split(';').next().unwrap().to_string();

    // 带会话：自检为 true，管理接口可用
    let me = get_json_with_cookie(&client, &format!("{}/api/v1/admin/me", server.base), &cookie).await;
    assert_eq!(me["authenticated"], true);
    assert_eq!(
        client
            .put(format!("{}/api/v1/admin/streamers/42/profile", server.base))
            .header(reqwest::header::COOKIE, &cookie)
            .json(&json!({"org": "社团", "division": "分区"}))
            .send()
            .await
            .unwrap()
            .status(),
        StatusCode::OK
    );

    // 登出之后会话失效
    let logout = client
        .post(format!("{}/api/v1/admin/logout", server.base))
        .header(reqwest::header::COOKIE, &cookie)
        .send()
        .await
        .unwrap();
    assert_eq!(logout.status(), StatusCode::NO_CONTENT);
    let me = get_json_with_cookie(&client, &format!("{}/api/v1/admin/me", server.base), &cookie).await;
    assert_eq!(me["authenticated"], false);
    test_db.drop_schema().await;
}

/// 管理端的场次列表能看到撤回的场次；撤回是软删，公开看不到、能恢复。
#[tokio::test]
#[ignore = "requires LIVELOOM_TEST_DATABASE_URL pointing to PostgreSQL"]
async fn admin_sees_and_restores_withdrawn_sessions() {
    let test_db = TestDb::new().await;
    let server = serve(&test_db.url).await;
    let client = Client::new();
    let nodes = format!("{}/api/v1/nodes", server.base);
    let (_, token) = issue_node(&client, &nodes, "撤回节点").await;
    let id = session_id("42", START, 0);
    let payload = batch_with("42", "主播", START, vec![event_at(START, "danmaku", "a1", 1_000, "x")]);
    assert_eq!(
        upload(&client, &server, &token, &payload).await.status(),
        StatusCode::OK
    );
    let cookie = admin_cookie(&client, &server.base, ADMIN).await;

    // 撤回
    let delete = client
        .delete(format!("{}/api/v1/admin/sessions/{id}", server.base))
        .header(reqwest::header::COOKIE, &cookie)
        .send()
        .await
        .unwrap();
    assert_eq!(delete.status(), StatusCode::NO_CONTENT);

    // 公开：没了
    assert_eq!(
        client
            .get(format!("{}/api/v1/sessions/{id}", server.base))
            .send()
            .await
            .unwrap()
            .status(),
        StatusCode::NOT_FOUND
    );
    let public_list = get_json(&client, &format!("{}/api/v1/sessions", server.base)).await;
    assert_eq!(public_list["total"], 0);

    // 只剩已撤回场次时，仍能从管理名录定位主播，公开名录保持隐藏。
    let directory = format!("{}/api/v1/admin/streamers?q=42", server.base);
    let public = get_json(&client, &format!("{}/api/v1/streamers?q=42", server.base)).await;
    assert_eq!(public["streamers"], json!([]));
    assert_eq!(
        client.get(&directory).send().await.unwrap().status(),
        StatusCode::UNAUTHORIZED
    );
    let admin = get_json_with_cookie(&client, &directory, &cookie).await;
    assert_eq!(admin["streamers"][0]["streamer_uid"], "42");
    assert_eq!(admin["streamers"][0]["session_count"], 1);
    assert_eq!(admin["streamers"][0]["event_count"], 1);

    // 管理端：还在，而且标了撤回时间
    let admin_list = get_json_with_cookie(
        &client,
        &format!("{}/api/v1/admin/sessions", server.base),
        &cookie,
    )
    .await;
    assert_eq!(admin_list["total"], 1);
    assert_eq!(admin_list["withdrawn"], 1);
    assert!(admin_list["sessions"][0]["withdrawn_at_ms"].as_i64().is_some());
    // 场次数据没被删掉（事件计数还在）
    assert_eq!(admin_list["sessions"][0]["event_count"], 1);

    // 恢复
    let restore = client
        .post(format!("{}/api/v1/admin/sessions/{id}/restore", server.base))
        .header(reqwest::header::COOKIE, &cookie)
        .send()
        .await
        .unwrap();
    assert_eq!(restore.status(), StatusCode::NO_CONTENT);
    assert_eq!(
        client
            .get(format!("{}/api/v1/sessions/{id}", server.base))
            .send()
            .await
            .unwrap()
            .status(),
        StatusCode::OK
    );
    let admin_list = get_json_with_cookie(
        &client,
        &format!("{}/api/v1/admin/sessions", server.base),
        &cookie,
    )
    .await;
    assert_eq!(admin_list["withdrawn"], 0);
    test_db.drop_schema().await;
}

/// 撤回之后节点再上传同一场会被拒绝（墓碑仍然有效）。
#[tokio::test]
#[ignore = "requires LIVELOOM_TEST_DATABASE_URL pointing to PostgreSQL"]
async fn withdrawn_session_rejects_further_uploads() {
    let test_db = TestDb::new().await;
    let server = serve(&test_db.url).await;
    let client = Client::new();
    let nodes = format!("{}/api/v1/nodes", server.base);
    let (_, token) = issue_node(&client, &nodes, "墓碑节点").await;
    let payload = batch_with("42", "主播", START, vec![event_at(START, "danmaku", "a1", 1_000, "x")]);
    assert_eq!(
        upload(&client, &server, &token, &payload).await.status(),
        StatusCode::OK
    );
    let id = session_id("42", START, 0);
    let cookie = admin_cookie(&client, &server.base, ADMIN).await;
    client
        .delete(format!("{}/api/v1/admin/sessions/{id}", server.base))
        .header(reqwest::header::COOKIE, &cookie)
        .send()
        .await
        .unwrap();

    // 换个批次 ID 再传同一场：应该被 tombstone 拒绝
    let mut again = payload.clone();
    again["batch_id"] = json!(Uuid::new_v4());
    assert_eq!(
        upload(&client, &server, &token, &again).await.status(),
        StatusCode::GONE
    );
    test_db.drop_schema().await;
}

/// 首页曲线：每个小时桶里按事件类型分列，并且带平均在线人数。
///
/// 这里曾经整页 500：`avg(bigint)` 在 PostgreSQL 里是 numeric，
/// 直接读成 f64 会反序列化失败。断言 `online_avg` 有值即可防止回归。
#[tokio::test]
#[ignore = "requires LIVELOOM_TEST_DATABASE_URL pointing to PostgreSQL"]
async fn overview_buckets_split_events_by_kind_and_online() {
    let test_db = TestDb::new().await;
    let server = serve(&test_db.url).await;
    let client = Client::new();
    let nodes = format!("{}/api/v1/nodes", server.base);
    let (_, token) = issue_node(&client, &nodes, "分列节点").await;

    let mut body = batch(vec![
        event_at(START, "danmaku", "c1", 1_000, "弹幕"),
        event_at(START, "entry", "e1", 2_000, "进场"),
        event_at(START, "gift", "g1", 3_000, "礼物"),
    ]);
    body["summary"] = json!({
        "online": [
            {"at_ms": START + 1_000, "online": 4000, "count": 100},
            {"at_ms": START + 2_000, "online": 6000, "count": 100},
        ]
    });
    assert_eq!(
        upload(&client, &server, &token, &body).await.status(),
        StatusCode::OK
    );

    let overview = get_json(&client, &format!("{}/api/v1/overview", server.base)).await;
    let buckets = overview["window"]["buckets"].as_array().unwrap();
    let bucket = buckets
        .iter()
        .find(|bucket| bucket["events"].as_i64().unwrap() > 0)
        .expect("窗口里应该有事件");

    assert_eq!(bucket["chats"], 1);
    assert_eq!(bucket["entries"], 1);
    assert_eq!(bucket["gifts"], 1);
    // 两个采样点的平均：(4000 + 6000) / 2
    assert_eq!(bucket["online_avg"], 5000);
    test_db.drop_schema().await;
}

/// 首页曲线支持 24h / 7d / 30d 三种跨度；非法值退回 24h。
#[tokio::test]
#[ignore = "requires LIVELOOM_TEST_DATABASE_URL pointing to PostgreSQL"]
async fn overview_supports_multiple_ranges() {
    let test_db = TestDb::new().await;
    let server = serve(&test_db.url).await;
    let client = Client::new();
    let nodes = format!("{}/api/v1/nodes", server.base);
    let (_, token) = issue_node(&client, &nodes, "跨度节点").await;
    assert_eq!(
        upload(
            &client,
            &server,
            &token,
            &batch(vec![event("a", 1_000, "x")])
        )
        .await
        .status(),
        StatusCode::OK
    );

    for (range, label, buckets, bucket_ms) in [
        ("24h", "24h", 24, 3_600_000_i64),
        ("7d", "7d", 28, 21_600_000),
        ("30d", "30d", 30, 86_400_000),
    ] {
        let window = get_json(
            &client,
            &format!("{}/api/v1/overview?range={range}", server.base),
        )
        .await["window"]
            .clone();
        assert_eq!(window["range"], label);
        assert_eq!(window["buckets"].as_array().unwrap().len(), buckets);
        assert_eq!(window["bucket_ms"], bucket_ms);
        assert_eq!(
            window["end_ms"].as_i64().unwrap() - window["start_ms"].as_i64().unwrap(),
            buckets as i64 * bucket_ms
        );
    }

    // 非法跨度退回 24h，不报错
    let fallback = get_json(&client, &format!("{}/api/v1/overview?range=nope", server.base)).await;
    assert_eq!(fallback["window"]["range"], "24h");
    test_db.drop_schema().await;
}

/// 节点状态：服务可用时返回 online 与耗时。
#[tokio::test]
#[ignore = "requires LIVELOOM_TEST_DATABASE_URL pointing to PostgreSQL"]
async fn status_reports_online_with_latency() {
    let test_db = TestDb::new().await;
    let server = serve(&test_db.url).await;
    let client = Client::new();
    let ping = client.get(format!("{}/api/v1/ping", server.base)).send().await.unwrap();
    assert_eq!(ping.status(), StatusCode::NO_CONTENT);
    assert_eq!(ping.headers()[CACHE_CONTROL], "no-store");
    let body = get_json(&client, &format!("{}/api/v1/status", server.base)).await;
    assert_eq!(body["online"], true);
    assert!(body["latency_ms"].as_i64().unwrap() >= 0);
    test_db.drop_schema().await;
}

/// 批次带上主播头像与场次封面：封面写在该场次的 cover_url，头像写进主播档案，
/// 并且老节点不带这两个字段时不会清掉已有的值。
#[tokio::test]
#[ignore = "requires LIVELOOM_TEST_DATABASE_URL pointing to PostgreSQL"]
async fn batch_carries_cover_and_streamer_avatar() {
    let test_db = TestDb::new().await;
    let server = serve(&test_db.url).await;
    let client = Client::new();
    let nodes = format!("{}/api/v1/nodes", server.base);
    let (_, token) = issue_node(&client, &nodes, "封面头像节点").await;

    // 第一场带封面和头像
    let mut first = batch_with(
        "51",
        "头像主播",
        START,
        vec![event_at(START, "danmaku", "m1", 1_000, "第一场")],
    );
    first["cover_url"] = json!("https://example.com/cover-51.jpg");
    first["avatar_url"] = json!("https://example.com/avatar-51.jpg");
    assert_eq!(
        upload(&client, &server, &token, &first).await.status(),
        StatusCode::OK
    );

    // 第二场不带封面和头像（模拟老节点）：不能把头一场的封面或头像清掉
    let second = batch_with(
        "51",
        "头像主播",
        START + DAY_MS,
        vec![event_at(START + DAY_MS, "danmaku", "m2", 1_000, "第二场")],
    );
    assert_eq!(
        upload(&client, &server, &token, &second).await.status(),
        StatusCode::OK
    );

    // 场次接口：第一场有封面，第二场是 null
    let all = get_json(&client, &format!("{}/api/v1/sessions?uid=51", server.base)).await;
    let sessions = all["sessions"].as_array().unwrap();
    assert_eq!(sessions.len(), 2);
    // 两场标题都是 batch_with 的「测试」，用开播时间区分
    let by_start = |start: i64| {
        sessions
            .iter()
            .find(|item| item["live_start_ms"].as_i64() == Some(start))
            .unwrap()
            .clone()
    };
    assert_eq!(
        by_start(START)["cover_url"],
        "https://example.com/cover-51.jpg"
    );
    assert_eq!(by_start(START + DAY_MS)["cover_url"], Value::Null);

    // 名录与详情：头像保留在主播档案上
    let roster = get_json(&client, &format!("{}/api/v1/streamers?q=51", server.base)).await;
    let streamer = &roster["streamers"].as_array().unwrap()[0];
    assert_eq!(streamer["avatar_url"], "https://example.com/avatar-51.jpg");
    let profile = get_json(&client, &format!("{}/api/v1/streamers/51", server.base)).await;
    assert_eq!(
        profile["streamer"]["avatar_url"],
        "https://example.com/avatar-51.jpg"
    );

    // 管理端编辑归属（不传 avatar_url）：头像不被抹掉
    let cookie = admin_cookie(&client, &server.base, ADMIN).await;
    let saved = client
        .put(format!("{}/api/v1/admin/streamers/51/profile", server.base))
        .header(reqwest::header::COOKIE, &cookie)
        .json(&json!({"org": "社团A", "division": "歌势"}))
        .send()
        .await
        .unwrap();
    assert_eq!(saved.status(), StatusCode::OK);
    let saved_body: Value = saved.json().await.unwrap();
    assert_eq!(
        saved_body["avatar_url"],
        "https://example.com/avatar-51.jpg"
    );
    let profile = get_json(&client, &format!("{}/api/v1/streamers/51", server.base)).await;
    assert_eq!(profile["streamer"]["org"], "社团A");
    assert_eq!(
        profile["streamer"]["avatar_url"],
        "https://example.com/avatar-51.jpg"
    );

    // 显式传 null 才清空头像
    let cleared = client
        .put(format!("{}/api/v1/admin/streamers/51/profile", server.base))
        .header(reqwest::header::COOKIE, &cookie)
        .json(&json!({"org": "社团A", "division": "歌势", "avatar_url": null}))
        .send()
        .await
        .unwrap();
    assert_eq!(cleared.status(), StatusCode::OK);
    let cleared_body: Value = cleared.json().await.unwrap();
    assert_eq!(cleared_body["avatar_url"], Value::Null);
    let profile = get_json(&client, &format!("{}/api/v1/streamers/51", server.base)).await;
    assert_eq!(profile["streamer"]["avatar_url"], Value::Null);

    // 新批次再带头像：重新写回
    let mut third = batch_with(
        "51",
        "头像主播",
        START + 2 * DAY_MS,
        vec![event_at(
            START + 2 * DAY_MS,
            "danmaku",
            "m3",
            1_000,
            "第三场",
        )],
    );
    third["avatar_url"] = json!("https://example.com/avatar-51-new.jpg");
    assert_eq!(
        upload(&client, &server, &token, &third).await.status(),
        StatusCode::OK
    );
    let profile = get_json(&client, &format!("{}/api/v1/streamers/51", server.base)).await;
    assert_eq!(
        profile["streamer"]["avatar_url"],
        "https://example.com/avatar-51-new.jpg"
    );

    // 非法头像地址被拒（422），不写坏数据
    let mut bad = batch_with(
        "51",
        "头像主播",
        START + 3 * DAY_MS,
        vec![event_at(
            START + 3 * DAY_MS,
            "danmaku",
            "m4",
            1_000,
            "第四场",
        )],
    );
    bad["avatar_url"] = json!("javascript:alert(1)");
    assert_eq!(
        upload(&client, &server, &token, &bad).await.status(),
        StatusCode::UNPROCESSABLE_ENTITY
    );

    test_db.drop_schema().await;
}

/// 批次带上主播所属公会：自动写进主播档案的 org；没带或查无公会时保留已有社团；
/// 管理员手动改过的 org 不会被后续批次的自动值覆盖；非法公会名被拒。
#[tokio::test]
#[ignore = "requires LIVELOOM_TEST_DATABASE_URL pointing to PostgreSQL"]
async fn batch_carries_streamer_guild() {
    let test_db = TestDb::new().await;
    let server = serve(&test_db.url).await;
    let client = Client::new();
    let nodes = format!("{}/api/v1/nodes", server.base);
    let (_, token) = issue_node(&client, &nodes, "公会节点").await;

    // 第一场带公会：org 自动填成公会名
    let mut first = batch_with(
        "52",
        "公会主播",
        START,
        vec![event_at(START, "danmaku", "g1", 1_000, "第一场")],
    );
    first["avatar_url"] = json!("https://example.com/avatar-52.jpg");
    first["guild"] = json!("八木百货");
    assert_eq!(
        upload(&client, &server, &token, &first).await.status(),
        StatusCode::OK
    );
    let roster = get_json(&client, &format!("{}/api/v1/streamers?q=52", server.base)).await;
    assert_eq!(roster["streamers"][0]["org"], "八木百货");

    // 第二场带新的公会（换公会）：自动值可以更新
    let mut second = batch_with(
        "52",
        "公会主播",
        START + DAY_MS,
        vec![event_at(START + DAY_MS, "danmaku", "g2", 1_000, "第二场")],
    );
    second["guild"] = json!("九天星光");
    assert_eq!(
        upload(&client, &server, &token, &second).await.status(),
        StatusCode::OK
    );
    let roster = get_json(&client, &format!("{}/api/v1/streamers?q=52", server.base)).await;
    assert_eq!(roster["streamers"][0]["org"], "九天星光");

    // 第三场不带公会（老节点或查询失败）：保留已有社团，不会清空
    let third = batch_with(
        "52",
        "公会主播",
        START + 2 * DAY_MS,
        vec![event_at(START + 2 * DAY_MS, "danmaku", "g3", 1_000, "第三场")],
    );
    assert_eq!(
        upload(&client, &server, &token, &third).await.status(),
        StatusCode::OK
    );
    let roster = get_json(&client, &format!("{}/api/v1/streamers?q=52", server.base)).await;
    assert_eq!(roster["streamers"][0]["org"], "九天星光");

    // 显式 null = 查到了、主播已无公会：自动归属清回「个人势/其他社团」
    let mut left_guild = batch_with(
        "52",
        "公会主播",
        START + 2 * DAY_MS + 1,
        vec![event_at(
            START + 2 * DAY_MS + 1,
            "danmaku",
            "g3b",
            1_000,
            "第三场后",
        )],
    );
    left_guild["guild"] = Value::Null;
    assert_eq!(
        upload(&client, &server, &token, &left_guild).await.status(),
        StatusCode::OK
    );
    let roster = get_json(&client, &format!("{}/api/v1/streamers?q=52", server.base)).await;
    assert_eq!(roster["streamers"][0]["org"], Value::Null);

    // 重新加入公会：自动归属还能再写回
    let mut rejoined = batch_with(
        "52",
        "公会主播",
        START + 2 * DAY_MS + 2,
        vec![event_at(
            START + 2 * DAY_MS + 2,
            "danmaku",
            "g3c",
            1_000,
            "回公会",
        )],
    );
    rejoined["guild"] = json!("九天星光");
    assert_eq!(
        upload(&client, &server, &token, &rejoined).await.status(),
        StatusCode::OK
    );
    let roster = get_json(&client, &format!("{}/api/v1/streamers?q=52", server.base)).await;
    assert_eq!(roster["streamers"][0]["org"], "九天星光");

    // 管理员把公会改成别的名字：后续批次的自动公会不能覆盖手动值
    let cookie = admin_cookie(&client, &server.base, ADMIN).await;
    let saved = client
        .put(format!("{}/api/v1/admin/streamers/52/profile", server.base))
        .header(reqwest::header::COOKIE, &cookie)
        .json(&json!({"org": "手动社团", "division": "歌势"}))
        .send()
        .await
        .unwrap();
    assert_eq!(saved.status(), StatusCode::OK);
    let mut fourth = batch_with(
        "52",
        "公会主播",
        START + 3 * DAY_MS,
        vec![event_at(START + 3 * DAY_MS, "danmaku", "g4", 1_000, "第四场")],
    );
    fourth["guild"] = json!("八木百货");
    assert_eq!(
        upload(&client, &server, &token, &fourth).await.status(),
        StatusCode::OK
    );
    let profile = get_json(&client, &format!("{}/api/v1/streamers/52", server.base)).await;
    assert_eq!(profile["streamer"]["org"], "手动社团");

    // 管理员把公会清空（归到个人势/其他社团）：自动公会也不能再写回来
    let cleared = client
        .put(format!("{}/api/v1/admin/streamers/52/profile", server.base))
        .header(reqwest::header::COOKIE, &cookie)
        .json(&json!({"org": null, "division": null}))
        .send()
        .await
        .unwrap();
    assert_eq!(cleared.status(), StatusCode::OK);
    let mut fifth = batch_with(
        "52",
        "公会主播",
        START + 4 * DAY_MS,
        vec![event_at(START + 4 * DAY_MS, "danmaku", "g5", 1_000, "第五场")],
    );
    fifth["guild"] = json!("八木百货");
    assert_eq!(
        upload(&client, &server, &token, &fifth).await.status(),
        StatusCode::OK
    );
    let profile = get_json(&client, &format!("{}/api/v1/streamers/52", server.base)).await;
    assert_eq!(profile["streamer"]["org"], Value::Null);
    assert_eq!(profile["streamer"]["avatar_url"], "https://example.com/avatar-52.jpg");

    // 非法公会名被拒（422），不写坏数据
    let mut bad = batch_with(
        "52",
        "公会主播",
        START + 5 * DAY_MS,
        vec![event_at(START + 5 * DAY_MS, "danmaku", "g6", 1_000, "第六场")],
    );
    bad["guild"] = json!("x".repeat(61));
    assert_eq!(
        upload(&client, &server, &token, &bad).await.status(),
        StatusCode::UNPROCESSABLE_ENTITY
    );

    test_db.drop_schema().await;
}

#[tokio::test]
#[ignore = "requires LIVELOOM_TEST_DATABASE_URL pointing to PostgreSQL"]
async fn account_devices_and_reversible_merges() {
    let db = TestDb::new().await;
    let server = serve(&db.url).await;
    let client = Client::new();
    let owner = admin_cookie(&client, &server.base, ADMIN).await;
    let admin = format!("{}/api/v1/admin", server.base);
    let invite = client
        .post(format!("{admin}/invitations"))
        .header("cookie", &owner)
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap()
        .json::<Value>()
        .await
        .unwrap();
    let login = json!({"username":"helper","password":"test-device-password"});
    let mut credentials = login.clone();
    credentials["invitation"] = invite["code"].clone();
    let mut tokens = Vec::new();
    for device in ["desk", "laptop"] {
        credentials["device_name"] = json!(device);
        let result = client
            .post(format!("{}/api/v1/recorder/login", server.base))
            .json(&credentials)
            .send()
            .await
            .unwrap()
            .error_for_status()
            .unwrap()
            .json::<Value>()
            .await
            .unwrap();
        tokens.push(result["token"].as_str().unwrap().to_string());
        credentials = login.clone();
    }
    assert_ne!(tokens[0], tokens[1]);
    let response = client
        .post(format!("{admin}/login"))
        .json(&login)
        .send()
        .await
        .unwrap();
    let cookie = response.headers()["set-cookie"]
        .to_str()
        .unwrap()
        .split(';')
        .next()
        .unwrap()
        .to_string();
    let devices = get_json_with_cookie(&client, &format!("{admin}/devices"), &cookie).await;
    assert_eq!(devices["devices"].as_array().unwrap().len(), 2);
    for path in ["accounts", "sessions", "audit", "streamers"] {
        assert_eq!(
            client
                .get(format!("{admin}/{path}"))
                .header("cookie", &cookie)
                .send()
                .await
                .unwrap()
                .status(),
            StatusCode::FORBIDDEN
        );
    }

    let shared = event("both", 1000, "shared");
    let mut first = batch(vec![shared.clone(), event("one", 2000, "only one")]);
    first["summary"] = json!({"watched":120,"likes":90});
    first["guild"] = json!("first");
    let mut second = batch(vec![shared, event("two", 3000, "only two")]);
    second["summary"] = json!({"watched":12,"likes":9});
    second["title"] = json!("second title");
    second["guild"] = json!("second");
    for (token, body) in tokens.iter().zip([&first, &second]) {
        upload(&client, &server, token, body)
            .await
            .error_for_status()
            .unwrap();
    }
    let source = get_json_with_cookie(&client, &format!("{admin}/submissions"), &cookie).await;
    assert_eq!(source["items"].as_array().unwrap().len(), 2);
    assert_eq!(source["items"][0]["username"], "helper");
    let path = |batch: &Value| {
        format!(
            "{admin}/submissions/{}",
            batch["batch_id"].as_str().unwrap()
        )
    };
    let set = |batch: &Value, included: bool| {
        client
            .put(path(batch))
            .header("cookie", &owner)
            .json(&json!({"included":included}))
    };
    assert_eq!(
        client
            .put(path(&first))
            .header("cookie", &cookie)
            .json(&json!({"included":false}))
            .send()
            .await
            .unwrap()
            .status(),
        StatusCode::FORBIDDEN
    );
    let overview = format!("{}/api/v1/overview", server.base);
    assert_eq!(get_json(&client, &overview).await["totals"]["events"], 3);
    set(&first, false)
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap();
    upload(&client, &server, &tokens[0], &first)
        .await
        .error_for_status()
        .unwrap();
    let totals = &get_json(&client, &overview).await["totals"];
    assert_eq!(totals["events"], 2);
    assert_eq!(totals["watched"], 12);
    assert_eq!(totals["likes"], 9);
    let public = format!("{}/api/v1/streamers", server.base);
    let summary = get_json(&client, &public).await;
    assert_eq!(summary["streamers"][0]["title"], "second title");
    assert_eq!(summary["streamers"][0]["org"], "second");
    set(&second, false)
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap();
    assert_eq!(get_json(&client, &overview).await["totals"]["sessions"], 0);
    set(&first, true)
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap();
    assert_eq!(
        get_json(&client, &public).await["streamers"][0]["org"],
        "first"
    );
    set(&second, true)
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap();
    assert_eq!(get_json(&client, &overview).await["totals"]["events"], 3);
    let again = serve(&db.url).await;
    assert_eq!(
        get_json_with_cookie(&client, &format!("{}/api/v1/admin/me", again.base), &owner).await
            ["account"]["role"],
        "super_admin"
    );
    db.drop_schema().await;
}

#[tokio::test]
#[ignore = "requires LIVELOOM_TEST_DATABASE_URL pointing to PostgreSQL"]
async fn excluding_new_sources_preserves_legacy_sessions() {
    let db = TestDb::new().await;
    let server = serve(&db.url).await;
    let client = Client::new();
    let owner = admin_cookie(&client, &server.base, ADMIN).await;
    let (_, token) = issue_node(&client, &format!("{}/api/v1/nodes", server.base), "node").await;
    let mut old = batch(vec![event("old", 1000, "original")]);
    old["summary"] = json!({"watched":45,"online":[{"at_ms":START+1000,"online":8,"count":4}],
        "room_changes":[{"title":"old","area":null,"parent_area":null}]});
    let body = upload(&client, &server, &token, &old)
        .await
        .error_for_status()
        .unwrap()
        .json::<Value>()
        .await
        .unwrap();
    let id = body["session_id"].as_str().unwrap();
    // 模拟升级前的库，只留下旧批次摘要和已合并的事件。
    db.db
        .batch_execute(&format!(
            "DELETE FROM {0}.ll_submissions; UPDATE {0}.ll_events SET from_submission=false",
            db.schema
        ))
        .await
        .unwrap();
    let paths = [
        "overview",
        "sessions",
        &format!("sessions/{id}"),
        &format!("sessions/{id}/online"),
        &format!("sessions/{id}/room-changes"),
    ];
    let mut expected = Vec::new();
    for path in paths {
        expected.push(get_json(&client, &format!("{}/api/v1/{path}", server.base)).await);
    }
    let mut new = batch(vec![
        event("old", 1000, "original"),
        event("new", 2000, "new"),
    ]);
    new["summary"] = json!({"watched":900,"online":[{"at_ms":START+2000,"online":100,"count":3}]});
    upload(&client, &server, &token, &new)
        .await
        .error_for_status()
        .unwrap();
    let path = format!(
        "{}/api/v1/admin/submissions/{}",
        server.base,
        new["batch_id"].as_str().unwrap()
    );
    for included in [false, true, false] {
        client
            .put(&path)
            .header("cookie", &owner)
            .json(&json!({"included":included}))
            .send()
            .await
            .unwrap()
            .error_for_status()
            .unwrap();
    }
    for (path, original) in paths.into_iter().zip(expected) {
        assert_eq!(
            get_json(&client, &format!("{}/api/v1/{path}", server.base)).await,
            original
        );
    }
    db.drop_schema().await;
}

#[tokio::test]
#[ignore = "requires LIVELOOM_TEST_DATABASE_URL pointing to PostgreSQL"]
async fn setup_is_one_time_and_role_change_ends_active_sessions() {
    let db = TestDb::new().await;
    let server = serve(&db.url).await;
    let client = Client::new();
    let admin = format!("{}/api/v1/admin", server.base);
    let owner = admin_cookie(&client, &server.base, ADMIN).await;
    let setup = client
        .post(format!("{admin}/setup"))
        .json(&json!({"setup_key":ADMIN,"username":"other","password":"other-account-password"}))
        .send()
        .await
        .unwrap();
    assert_eq!(setup.status(), StatusCode::CONFLICT);
    let account = client
        .post(format!("{admin}/accounts"))
        .header("cookie", &owner)
        .json(&json!({"username":"staff","password":"staff-account-password","role":"admin"}))
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap()
        .json::<Value>()
        .await
        .unwrap();
    let login = client
        .post(format!("{admin}/login"))
        .json(&json!({"username":"staff","password":"staff-account-password"}))
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap();
    let cookie = login.headers()["set-cookie"]
        .to_str()
        .unwrap()
        .split(';')
        .next()
        .unwrap();
    let url = format!("{admin}/accounts/{}/role", account["id"].as_str().unwrap());
    let attempt = client
        .put(&url)
        .header("cookie", cookie)
        .json(&json!({"role":"super_admin"}))
        .send()
        .await
        .unwrap();
    assert_eq!(attempt.status(), StatusCode::FORBIDDEN);
    client
        .put(&url)
        .header("cookie", &owner)
        .json(&json!({"role":"contributor"}))
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap();
    let me = get_json_with_cookie(&client, &format!("{admin}/me"), cookie).await;
    assert_eq!(me["authenticated"], false);
    db.drop_schema().await;
}

/// 阶段二：字幕批次与 AI 分析报告的上传、幂等去重、公开查询、撤回与设备归属。
#[tokio::test]
#[ignore = "requires LIVELOOM_TEST_DATABASE_URL pointing to PostgreSQL"]
async fn subtitles_and_analysis_reports_ingest_and_query() {
    let db = TestDb::new().await;
    let server = serve(&db.url).await;
    let client = Client::new();
    let admin = format!("{}/api/v1/admin", server.base);
    let owner = admin_cookie(&client, &server.base, ADMIN).await;

    // 用邀请码走录制端账号登录，设备绑定到贡献者账号。
    let invite = client
        .post(format!("{admin}/invitations"))
        .header("cookie", &owner)
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap()
        .json::<Value>()
        .await
        .unwrap();
    let login = client
        .post(format!("{}/api/v1/recorder/login", server.base))
        .json(&json!({
            "username": "subtitler",
            "password": "test-device-password",
            "device_name": "字幕节点",
            "invitation": invite["code"]
        }))
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap()
        .json::<Value>()
        .await
        .unwrap();
    let token = login["token"].as_str().unwrap().to_string();
    let device_id = login["id"].as_str().unwrap();

    let me = client
        .get(format!("{}/api/v1/recorder/me", server.base))
        .bearer_auth(&token)
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap()
        .json::<Value>()
        .await
        .unwrap();
    assert_eq!(me["id"], device_id);
    assert_eq!(me["name"], "字幕节点");
    assert_eq!(me["account"]["username"], "subtitler");
    assert_eq!(me["account"]["role"], "contributor");
    assert_eq!(me["batches"], 0);
    assert_eq!(me["subtitle_batches"], 0);
    assert_eq!(me["analysis_reports"], 0);

    let defaults = format!("{admin}/default-rooms");
    let feed = format!("{}/api/v1/node/rooms", server.base);
    assert_eq!(
        client.get(&feed).send().await.unwrap().status(),
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        get_json_with_cookie(&client, &defaults, &owner).await["rooms"],
        json!([])
    );
    for enabled in [true, false] {
        let room = json!({"room_id": "100", "remark": "测试房间", "enabled": enabled});
        client
            .put(&defaults)
            .header("cookie", &owner)
            .json(&room)
            .send()
            .await
            .unwrap()
            .error_for_status()
            .unwrap();
        let fetched = client
            .get(&feed)
            .bearer_auth(&token)
            .send()
            .await
            .unwrap()
            .error_for_status()
            .unwrap()
            .json::<Value>()
            .await
            .unwrap();
        assert_eq!(fetched["rooms"], json!([room]));
    }
    let invalid = client
        .put(&defaults)
        .header("cookie", &owner)
        .json(&json!({"room_id": "0", "enabled": true}))
        .send()
        .await
        .unwrap();
    assert_eq!(invalid.status(), StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(
        client
            .get(format!("{}/api/v1/recorder/me", server.base))
            .send()
            .await
            .unwrap()
            .status(),
        StatusCode::UNAUTHORIZED
    );

    let id = session_id("42", START, 0);
    let subtitle_batch = json!({
        "protocol_version": 1,
        "batch_id": Uuid::new_v4(),
        "room_id": "100",
        "streamer_uid": "42",
        "streamer_name": "主播",
        "title": "字幕测试场",
        "live_start_ms": START,
        "window_start_ms": START,
        "window_end_ms": START + 60_000,
        "segments": [
            {"start_ms": START + 1_000, "end_ms": START + 3_000, "text": "大家好", "language": "zh", "speaker": null, "confidence": 0.9, "source": "asr"},
            {"start_ms": START + 4_000, "end_ms": START + 8_000, "text": "欢迎来到直播间", "source": "asr"}
        ]
    });
    let post_sub = |body: &Value| {
        client
            .post(format!("{}/api/v1/subtitles", server.base))
            .bearer_auth(&token)
            .json(body)
            .send()
    };
    let first = post_sub(&subtitle_batch).await.unwrap();
    assert_eq!(first.status(), StatusCode::OK);
    let first_body = first.json::<Value>().await.unwrap();
    assert_eq!(first_body["session_id"], id.to_string());
    assert_eq!(first_body["duplicate"], false);
    let duplicate = post_sub(&subtitle_batch)
        .await
        .unwrap()
        .json::<Value>()
        .await
        .unwrap();
    assert_eq!(duplicate["duplicate"], true);

    let song = json!({
        "song_id": Uuid::new_v4(),
        "protocol_version": liveloom_contract::PROTOCOL_VERSION,
        "room_id": subtitle_batch["room_id"],
        "streamer_uid": subtitle_batch["streamer_uid"],
        "streamer_name": subtitle_batch["streamer_name"],
        "title": subtitle_batch["title"],
        "live_start_ms": START,
        "start_ms": START + 2_000,
        "end_ms": START + 78_000,
        "singing_ms": 64_000,
        "needs_review": true
    });
    let post_song = |body: &Value| {
        client
            .post(format!("{}/api/v1/songs", server.base))
            .bearer_auth(&token)
            .json(body)
            .send()
    };
    for duplicate in [false, true] {
        let result = post_song(&song).await.unwrap().json::<Value>().await.unwrap();
        assert_eq!(result["session_id"], id.to_string());
        assert_eq!(result["duplicate"], duplicate);
    }
    let mut invalid = song.clone();
    invalid["singing_ms"] = json!(70_000);
    assert_eq!(post_song(&invalid).await.unwrap().status(), StatusCode::CONFLICT);
    invalid["singing_ms"] = json!(77_000);
    assert_eq!(post_song(&invalid).await.unwrap().status(), StatusCode::UNPROCESSABLE_ENTITY);
    let detail = get_detail(&client, &server.base, id).await;
    assert_eq!(detail["songs"].as_array().unwrap().len(), 1);
    assert_eq!(detail["songs"][0]["needs_review"], true);

    // batch_id 相同但正文变化：409；夹带凭据或空分段：422。
    let mut changed = subtitle_batch.clone();
    changed["segments"][0]["text"] = json!("改过的字幕");
    assert_eq!(
        post_sub(&changed).await.unwrap().status(),
        StatusCode::CONFLICT
    );
    let mut with_credential = subtitle_batch.clone();
    with_credential["batch_id"] = json!(Uuid::new_v4());
    with_credential["api_key"] = json!("sk-not-allowed");
    assert_eq!(
        post_sub(&with_credential).await.unwrap().status(),
        StatusCode::UNPROCESSABLE_ENTITY
    );
    let mut empty = subtitle_batch.clone();
    empty["batch_id"] = json!(Uuid::new_v4());
    empty["segments"] = json!([]);
    assert_eq!(
        post_sub(&empty).await.unwrap().status(),
        StatusCode::UNPROCESSABLE_ENTITY
    );

    let subtitles = get_json(
        &client,
        &format!("{}/api/v1/sessions/{id}/subtitles", server.base),
    )
    .await;
    assert_eq!(subtitles["batch_count"], 1);
    let segments = subtitles["segments"].as_array().unwrap();
    assert_eq!(segments.len(), 2);
    assert_eq!(segments[0]["text"], "大家好");
    assert_eq!(segments[0]["start_ms"], START + 1_000);
    assert_eq!(segments[0]["confidence"], json!(0.9f32));
    assert_eq!(segments[1]["language"], Value::Null);
    assert_eq!(
        client
            .get(format!(
                "{}/api/v1/sessions/{}/subtitles",
                server.base,
                Uuid::new_v4()
            ))
            .send()
            .await
            .unwrap()
            .status(),
        StatusCode::NOT_FOUND
    );

    let report = json!({
        "room_id": "100",
        "streamer_uid": "42",
        "live_start_ms": START,
        "window_start_ms": START,
        "window_end_ms": START + 60_000,
        "provider": "openai_compatible",
        "model": "gpt-4o-mini",
        "generated_at_ms": START + 61_000,
        "summary": "主播和观众打招呼。",
        "highlights": [{"at_ms": START + 2_000, "title": "开场问候", "detail": "向观众问好"}],
        "topics": ["杂谈"],
        "keywords": ["开场"],
        "danmaku_context_included": true,
        "chat_tokens_used": 1234
    });
    let post_report = |body: &Value| {
        client
            .post(format!("{}/api/v1/analyses", server.base))
            .bearer_auth(&token)
            .json(body)
            .send()
    };
    let first = post_report(&report).await.unwrap();
    assert_eq!(first.status(), StatusCode::OK);
    let first_body = first.json::<Value>().await.unwrap();
    assert_eq!(first_body["session_id"], id.to_string());
    assert_eq!(first_body["duplicate"], false);
    assert_eq!(
        post_report(&report)
            .await
            .unwrap()
            .json::<Value>()
            .await
            .unwrap()["duplicate"],
        true
    );
    let mut conflicting = report.clone();
    conflicting["summary"] = json!("不同的总结");
    assert_eq!(
        post_report(&conflicting).await.unwrap().status(),
        StatusCode::CONFLICT
    );

    let root = format!("{}/api/v1/sessions/{id}", server.base);
    let selected = get_json(&client, &format!("{root}/subtitles?q=欢迎")).await;
    assert_eq!(selected["segments"].as_array().unwrap().len(), 1);
    assert_eq!(selected["segments"][0]["text"], "欢迎来到直播间");
    for term in ["打招呼", "问候", "向观众", "杂谈", "开场"] {
        let found = get_json(&client, &format!("{root}/analyses?q={term}")).await;
        assert_eq!(found["reports"].as_array().unwrap().len(), 1);
    }
    for (path, key) in [("analyses","reports"), ("subtitles","segments")] {
        let missing = get_json(&client, &format!("{root}/{path}?q=不存在")).await;
        assert_eq!(missing[key], json!([]));
    }
    let reports = get_json(
        &client,
        &format!("{}/api/v1/sessions/{id}/analyses", server.base),
    )
    .await;
    let list = reports["reports"].as_array().unwrap();
    assert_eq!(list.len(), 1);
    assert_eq!(list[0]["summary"], "主播和观众打招呼。");
    assert_eq!(list[0]["highlights"][0]["title"], "开场问候");
    assert_eq!(list[0]["topics"], json!(["杂谈"]));
    assert_eq!(list[0]["danmaku_context_included"], true);
    assert_eq!(list[0]["chat_tokens_used"], 1234);

    // 设备统计更新：能按账号归到这台设备。
    let me = client
        .get(format!("{}/api/v1/recorder/me", server.base))
        .bearer_auth(&token)
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap()
        .json::<Value>()
        .await
        .unwrap();
    assert_eq!(me["subtitle_batches"], 1);
    assert_eq!(me["analysis_reports"], 1);
    let detail = get_detail(&client, &server.base, id).await;
    let devices = get_json_with_cookie(&client, &format!("{admin}/devices"), &owner).await;
    for field in ["batches", "subtitle_batches", "analysis_reports"] {
        assert_eq!(devices["devices"][0][field], me[field]);
    }
    assert_eq!(detail["subtitle_batches"], 1);
    assert_eq!(detail["analysis_reports"], 1);

    // 撤回后公开查询 404、上传 410；恢复后重新可见。
    let withdraw = client
        .delete(format!("{admin}/sessions/{id}"))
        .header("cookie", &owner)
        .send()
        .await
        .unwrap();
    assert_eq!(withdraw.status(), StatusCode::NO_CONTENT);
    assert_eq!(post_song(&song).await.unwrap().status(), StatusCode::GONE);
    assert_eq!(
        client
            .get(format!("{}/api/v1/sessions/{id}/subtitles", server.base))
            .send()
            .await
            .unwrap()
            .status(),
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        client
            .get(format!("{}/api/v1/sessions/{id}/analyses", server.base))
            .send()
            .await
            .unwrap()
            .status(),
        StatusCode::NOT_FOUND
    );
    let mut later = subtitle_batch.clone();
    later["batch_id"] = json!(Uuid::new_v4());
    assert_eq!(post_sub(&later).await.unwrap().status(), StatusCode::GONE);
    let mut later_report = report.clone();
    later_report["generated_at_ms"] = json!(START + 122_000);
    assert_eq!(
        post_report(&later_report).await.unwrap().status(),
        StatusCode::GONE
    );
    assert_eq!(
        client
            .post(format!("{admin}/sessions/{id}/restore"))
            .header("cookie", &owner)
            .send()
            .await
            .unwrap()
            .status(),
        StatusCode::NO_CONTENT
    );
    let subtitles = get_json(
        &client,
        &format!("{}/api/v1/sessions/{id}/subtitles", server.base),
    )
    .await;
    assert_eq!(subtitles["segments"].as_array().unwrap().len(), 2);

    // 匿名或错误令牌不能上传。
    assert_eq!(
        client
            .post(format!("{}/api/v1/subtitles", server.base))
            .json(&subtitle_batch)
            .send()
            .await
            .unwrap()
            .status(),
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        client
            .post(format!("{}/api/v1/analyses", server.base))
            .bearer_auth("lln_0000000000000000000000000000000000000000000000000000000000000000")
            .json(&report)
            .send()
            .await
            .unwrap()
            .status(),
        StatusCode::UNAUTHORIZED
    );

    db.drop_schema().await;
}

#[tokio::test]
#[ignore = "requires LIVELOOM_TEST_DATABASE_URL pointing to PostgreSQL"]
async fn recognition_versions_are_isolated() {
    let db = TestDb::new().await;
    let server = serve(&db.url).await;
    let client = Client::new();
    let root = format!("{}/api/v1",server.base);
    let admin = admin_cookie(&client,&server.base,ADMIN).await;
    let id = session_id("42",START,0);
    let url = format!("{root}/sessions/{id}");
    let mut tokens = Vec::new();
    for name in ["private-device-alpha","private-device-beta"] {
        tokens.push(issue_node(&client,&format!("{root}/nodes"),name).await.1);
    }
    let input = Uuid::new_v4();
    for (i,token) in tokens.iter().enumerate() {
        let mut meta = json!({"run_id":input,"model":"Tiny","model_version":"1",
            "recorder_version":"1","pipeline_version":"2","config_digest":"test","revision":1});
        let end = START + 30_000 * (1+i as i64);
        let subtitle = json!({"batch_id":Uuid::new_v4(),"streamer_uid":"42","room_id":"100",
            "streamer_name":"主播","title":"演唱测试","live_start_ms":START,
            "window_start_ms":START,"window_end_ms":end,"recognition":meta,
            "coverage":{"start_ms":START,"end_ms":end},
            "segments":[{"start_ms":START,"end_ms":end,"text":format!("版本{i}"),"source":"asr"}]});
        meta["run_id"]=json!(Uuid::new_v4());
        meta["input_subtitle_run_id"]=json!(input);
        let report=json!({"room_id":"100","streamer_uid":"42","live_start_ms":START,
            "window_start_ms":START,"window_end_ms":end,"provider":"local","model":"Tiny",
            "generated_at_ms":START+65_000,"summary":format!("摘要{i}"),"recognition":meta});
        for (kind,payload) in [("analyses",report),("subtitles",subtitle)] {
            client.post(format!("{root}/{kind}")).bearer_auth(token).json(&payload)
                .send().await.unwrap().error_for_status().unwrap();
        }
    }
    let guest=get_json(&client,&format!("{url}/subtitles")).await;
    assert_eq!(guest["segments"].as_array().unwrap().len(),1);
    assert_eq!(guest["segments"][0]["text"],"版本1");
    let sources=get_json_with_cookie(&client,&format!("{url}/sources"),&admin).await;
    assert!(!sources.to_string().contains("private-device"));
    let runs=sources["runs"].as_array().unwrap();
    assert_eq!(runs.len(),4);
    let other=runs.iter().find(|r|r["kind"]=="subtitle"&&r["run_id"]!=guest["run_id"]).unwrap()["run_id"].as_str().unwrap();
    let query=format!("{url}/subtitles?run_id={other}");
    assert_eq!(client.get(&query).send().await.unwrap().status(),StatusCode::UNAUTHORIZED);
    assert_eq!(get_json_with_cookie(&client,&query,&admin).await["segments"][0]["text"],"版本0");
    let reports=get_json_with_cookie(&client,&format!("{url}/analyses?subtitle_run_id={other}"),&admin).await;
    assert_eq!(reports["reports"][0]["summary"],"摘要0");
    for choice in ["a", "b"] {
        let vote=client.put(format!("{url}/votes")).header("cookie",&admin)
            .json(&json!({"first":other,"second":guest["run_id"],"choice":choice,"start_ms":START/30000*30000}))
            .send().await.unwrap().error_for_status().unwrap().json::<Value>().await.unwrap();
        assert_eq!(vote["windows"],1);
        assert_eq!(vote["reviewers"],1);
        assert!(vote.get("preferences").is_none());
    }
    for action in ["pin","withdraw"] {
        client.put(format!("{url}/sources/{other}")).header("cookie",&admin)
            .json(&json!({"action":action,"reason":"复核"})).send().await.unwrap().error_for_status().unwrap();
        let visible=get_json(&client,&format!("{url}/subtitles")).await;
        assert_eq!(visible["segments"][0]["text"],if action=="pin" {"版本0"} else {"版本1"});
    }
    assert_eq!(client.get(query).header("cookie",&admin).send().await.unwrap().status(),StatusCode::NOT_FOUND);
    db.drop_schema().await;
}

#[tokio::test]
#[ignore = "requires LIVELOOM_TEST_DATABASE_URL pointing to PostgreSQL"]
async fn super_chat_translation_does_not_reject_neighboring_messages() {
    let db = TestDb::new().await;
    let server = serve(&db.url).await;
    let client = Client::new();
    let (_, token) = issue_node(&client, &format!("{}/api/v1/nodes", server.base), "SC").await;
    let mut original = event_at(START, "superChat", "123", 1000, "同一条醒目留言");
    original["scId"] = json!(123);
    original["duration"] = json!(5);
    original["messageFontColor"] = json!("#ffffff");
    original["transMark"] = json!(0);
    original["isAudited"] = json!(0);
    let mut translated = original.clone();
    translated["duration"] = json!(4);
    translated["messageFontColor"] = Value::Null;
    translated["contentTrans"] = json!("translation");
    translated["token"] = json!("variant");
    translated.as_object_mut().unwrap().remove("transMark");
    translated.as_object_mut().unwrap().remove("isAudited");
    let together = batch(vec![original, translated.clone(), event("chat", 2000, "普通弹幕")]);
    assert_eq!(upload(&client, &server, &token, &together).await.status(), StatusCode::OK);
    let later = batch(vec![translated.clone()]);
    assert_eq!(upload(&client, &server, &token, &later).await.status(), StatusCode::OK);
    let events = get_events(&client, &server.base, session_id("42", START, 0), &[]).await;
    assert_eq!(events["total"], 2);
    translated["content"] = json!("正文变化");
    let changed = batch(vec![translated]);
    assert_eq!(upload(&client, &server, &token, &changed).await.status(), StatusCode::CONFLICT);
    db.drop_schema().await;
}

#[tokio::test]
#[ignore = "requires LIVELOOM_TEST_DATABASE_URL pointing to PostgreSQL"]
async fn announcements_are_public_to_read_but_only_super_admins_can_manage_them() {
    let db = TestDb::new().await;
    let server = serve(&db.url).await;
    let client = Client::new();
    let owner = admin_cookie(&client, &server.base, ADMIN).await;
    let admin = format!("{}/api/v1/admin", server.base);
    let manage = format!("{admin}/announcements");
    let public = format!("{}/api/v1/announcements", server.base);
    let content = json!({"title":" 开播提醒 ", "body":"第一行\n第二行"});
    assert_eq!(get_json(&client, &public).await, json!([]));
    for invalid in [
        json!({"title":" ", "body":"内容"}),
        json!({"title":"标题", "body":"  "}),
        json!({"title":"a".repeat(101), "body":"内容"}),
        json!({"title":"标题", "body":"文".repeat(5001)}),
    ] {
        let response = client.post(&manage).header("cookie", &owner)
            .json(&invalid).send().await.unwrap();
        assert_eq!(response.status(), StatusCode::UNPROCESSABLE_ENTITY);
    }
    let created = client.post(&manage).header("cookie", &owner)
        .json(&content).send().await.unwrap();
    assert_eq!(created.status(), StatusCode::CREATED);
    let feed = get_json(&client, &public).await;
    assert_eq!(feed[0]["title"], "开播提醒");
    assert_eq!(feed[0]["body"], content["body"]);
    assert_eq!(feed[0]["revision"], 1);
    let id = feed[0]["id"].as_str().unwrap();
    let url = format!("{manage}/{id}?revision=1");

    for role in ["guest", "admin", "contributor"] {
        let cookie = if role == "guest" {
            String::new()
        } else {
            let credentials = json!({"username":role,"password":"test-only-password"});
            let mut account = credentials.clone();
            account["role"] = json!(role);
            client.post(format!("{admin}/accounts")).header("cookie", &owner)
                .json(&account).send().await.unwrap().error_for_status().unwrap();
            let login = client.post(format!("{admin}/login")).json(&credentials)
                .send().await.unwrap().error_for_status().unwrap();
            login.headers()["set-cookie"].to_str().unwrap().split(';').next().unwrap().to_owned()
        };
        let expected = if role == "guest" { StatusCode::UNAUTHORIZED } else { StatusCode::FORBIDDEN };
        for request in [
            client.get(&manage), client.post(&manage).json(&content),
            client.put(&url).json(&content), client.delete(&url),
        ] {
            let response = request.header("cookie", &cookie).send().await.unwrap();
            assert_eq!(response.status(), expected, "role {role}");
        }
    }

    let updated = json!({"title":"更正", "body":"已更新"});
    client.put(&url).header("cookie", &owner).json(&updated)
        .send().await.unwrap().error_for_status().unwrap();
    for stale in [client.put(&url).json(&content), client.delete(&url)] {
        let response = stale.header("cookie", &owner).send().await.unwrap();
        assert_eq!(response.status(), StatusCode::CONFLICT);
    }
    let edited = get_json_with_cookie(&client, &manage, &owner).await;
    assert_eq!(edited[0]["id"], id);
    assert_eq!(edited[0]["revision"], 2);
    assert_eq!(edited[0]["body"], updated["body"]);
    assert_eq!(edited, get_json(&client, &public).await);
    client.delete(format!("{manage}/{id}?revision=2")).header("cookie", &owner)
        .send().await.unwrap().error_for_status().unwrap();
    assert_eq!(get_json(&client, &public).await, json!([]));
    let log = get_json_with_cookie(&client, &format!("{admin}/audit"), &owner).await;
    let entries: Vec<_> = log["items"].as_array().unwrap().iter()
        .filter(|item| item["target"] == id).collect();
    assert_eq!(entries.len(), 3);
    for action in ["publish_announcement", "edit_announcement", "delete_announcement"] {
        assert!(entries.iter().any(|item| item["action"] == action));
    }
    db.drop_schema().await;
}
