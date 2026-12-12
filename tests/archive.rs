use liveloom_contract::session_id;
use liveloom_web::{router, Archive, Settings};
use reqwest::{header::CACHE_CONTROL, Client, Method, StatusCode};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{path::Path, sync::Arc, time::Duration};
use tempfile::TempDir;
use tokio::{fs, net::TcpListener, task::JoinHandle};
use tokio_postgres::NoTls;
use uuid::Uuid;

const START: i64 = 1_750_000_000_000;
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

async fn serve(url: &str, dir: &Path) -> Server {
    let state = Archive::open(Settings {
        database_url: url.into(),
        public_dir: dir.into(),
        admin_token: ADMIN.into(),
    })
    .await
    .unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let retry = tokio::spawn(Arc::clone(&state).retry_publication());
    let http = tokio::spawn(async move {
        axum::serve(listener, router(state)).await.unwrap();
    });
    Server {
        base,
        _tasks: vec![retry, http],
    }
}

/// 构造一条与共享内核 `DanmakuEvent` 完全同形的归档事件。
///
/// `timestamp` 是 Unix 秒，与客户端 `danmaku-received` 收到的一致。
/// `offset_ms` 必须是 1000 的整数倍：事件时间只有秒精度，非整秒的偏移
/// 会被截断，调用方要按整秒来表达。
fn event(id: &str, offset_ms: i64, text: &str) -> Value {
    assert_eq!(
        offset_ms % 1000,
        0,
        "共享事件的时间单位是秒，偏移必须是整秒"
    );
    json!({
        "id": id,
        "roomId": 100,
        "type": "danmaku",
        "username": "观众",
        "content": text,
        "timestamp": (START + offset_ms) / 1000,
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

fn batch(events: Vec<Value>) -> Value {
    json!({"batch_id":Uuid::new_v4(),"streamer_uid":"42","room_id":"100","streamer_name":"主播",
           "title":"测试","live_start_ms":START,"events":events})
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

async fn read_json(file: &Path) -> Value {
    serde_json::from_slice(&fs::read(file).await.unwrap()).unwrap()
}

// Uses an isolated schema inside the supplied PostgreSQL database.
// Run with LIVELOOM_TEST_DATABASE_URL=postgres://... cargo test -p liveloom-web -- --include-ignored.
#[tokio::test]
#[ignore = "requires LIVELOOM_TEST_DATABASE_URL pointing to PostgreSQL"]
async fn concurrent_archive_and_recovery() {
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
    let temp = TempDir::new().unwrap();
    let dir = temp.path();
    let server = serve(url.as_str(), dir).await;
    let other = serve(url.as_str(), dir).await;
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
    let id = session_id("42", START, 0);
    let detail_path = dir.join(format!("sessions/{id}.json"));
    let index_path = dir.join("index.json");
    assert_eq!(read_json(&index_path).await, json!({"sessions":[]}));
    let a = batch(vec![event("same", 6_000, "你好")]);
    let b = batch(vec![
        event("same", 6_000, "你好"),
        event("second", 21_000, "好"),
    ]);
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
    let (first, second, replay) = tokio::join!(
        upload(&client, &server, &token_a, &a),
        upload(&client, &other, &token_b, &b),
        upload(&client, &server, &token_a, &a)
    );
    assert_eq!(first.status(), StatusCode::OK);
    assert_eq!(second.status(), StatusCode::OK);
    assert_eq!(replay.status(), StatusCode::OK);
    assert_ne!(
        first.json::<Value>().await.unwrap()["duplicate"],
        replay.json::<Value>().await.unwrap()["duplicate"]
    );
    let detail = read_json(&detail_path).await;
    assert_eq!(detail["session_id"], id.to_string());
    assert_eq!(detail["event_count"], 2);
    // 归档终点由最晚一条 B 站事件决定：`second` 落在 21 秒，因此是 21 秒 +1ms。
    assert_eq!(detail["observed_until_ms"], START + 21_001);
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
    assert_eq!(read_json(&detail_path).await, detail);

    // Database commit survives a failed filesystem write; periodic retry publishes without a new upload.
    let sessions_dir = dir.join("sessions");
    let old_dir = dir.join("old");
    fs::rename(&sessions_dir, &old_dir).await.unwrap();
    fs::write(&sessions_dir, b"occupied").await.unwrap();
    let event_only = batch(vec![event("latest", 29_000, "晚到")]);
    assert_eq!(
        upload(&client, &server, &token_a, &event_only)
            .await
            .status(),
        StatusCode::SERVICE_UNAVAILABLE
    );
    let health = client
        .get(format!("{}/health", server.base))
        .send()
        .await
        .unwrap()
        .json::<Value>()
        .await
        .unwrap();
    assert_eq!(health["publication_pending"], true);
    fs::remove_file(&sessions_dir).await.unwrap();
    fs::rename(&old_dir, &sessions_dir).await.unwrap();
    tokio::time::timeout(Duration::from_secs(12), async {
        loop {
            if read_json(&detail_path).await["event_count"] == 3 {
                break;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    })
    .await
    .unwrap();
    let recovered = read_json(&detail_path).await;
    // 晚到的事件落在 29 秒，把归档终点推到 29 秒 +1ms。
    assert_eq!(recovered["observed_until_ms"], START + 29_001);
    let retry = upload(&client, &server, &token_a, &event_only)
        .await
        .json::<Value>()
        .await
        .unwrap();
    assert_eq!(retry["duplicate"], true);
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
    assert_eq!(read_json(&detail_path).await, recovered);
    assert_eq!(
        upload(&client, &other, &token_b, &after_revoke)
            .await
            .status(),
        StatusCode::OK
    );
    let continued = read_json(&detail_path).await;
    assert_eq!(continued["event_count"], 4);
    for event in recovered["events"].as_array().unwrap() {
        assert!(continued["events"].as_array().unwrap().contains(event));
    }
    drop(other);
    drop(server);
    fs::remove_file(&detail_path).await.unwrap();
    let restarted = serve(url.as_str(), dir).await;
    assert_eq!(read_json(&detail_path).await, continued);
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
    assert!(!detail_path.exists());
    assert_eq!(read_json(&index_path).await, json!({"sessions":[]}));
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
    db.batch_execute(&format!("DROP SCHEMA {schema} CASCADE"))
        .await
        .unwrap();
}
