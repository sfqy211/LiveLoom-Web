use liveloom_contract::session_id;
use liveloom_web::{router, Archive, Settings};
use reqwest::{Client, StatusCode};
use serde_json::{json, Value};
use std::{path::Path, sync::Arc, time::Duration};
use tempfile::TempDir;
use tokio::{fs, net::TcpListener, task::JoinHandle};
use tokio_postgres::NoTls;
use uuid::Uuid;

const START: i64 = 1_750_000_000_000;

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
        node_token: "node".into(),
        admin_token: "admin".into(),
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

fn event(id: &str, ts: i64, text: &str) -> Value {
    json!({"message_id": id, "event_ts_ms": START + ts, "kind": "danmaku", "text": text})
}

fn interval(from: i64, to: i64) -> Value {
    json!({"start_ms": START + from, "end_ms": START + to})
}

fn batch(coverage: Vec<Value>, events: Vec<Value>) -> Value {
    json!({"batch_id":Uuid::new_v4(),"streamer_uid":"42","room_id":"100","streamer_name":"主播",
           "title":"测试","live_start_ms":START,"coverage":coverage,"events":events})
}

async fn upload(client: &Client, server: &Server, batch: &Value) -> reqwest::Response {
    client
        .post(format!("{}/api/v1/batches", server.base))
        .bearer_auth("node")
        .json(batch)
        .send()
        .await
        .unwrap()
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
    let id = session_id("42", START, 0);
    let detail_path = dir.join(format!("sessions/{id}.json"));
    let index_path = dir.join("index.json");
    assert_eq!(read_json(&index_path).await, json!({"sessions":[]}));
    let a = batch(vec![interval(5, 10)], vec![event("same", 6, "你好")]);
    let b = batch(
        vec![interval(9, 15), interval(20, 22)],
        vec![event("same", 6, "你好"), event("second", 21, "好")],
    );
    let unauth = client
        .post(format!("{}/api/v1/batches", server.base))
        .json(&a)
        .send()
        .await
        .unwrap();
    assert_eq!(unauth.status(), StatusCode::UNAUTHORIZED);
    for pointer in ["", "/events/0", "/coverage/0"] {
        let mut forbidden = a.clone();
        forbidden.pointer_mut(pointer).unwrap()["cookie"] = json!("local-only");
        assert_eq!(
            upload(&client, &server, &forbidden).await.status(),
            StatusCode::UNPROCESSABLE_ENTITY
        );
    }
    let (first, second, replay) = tokio::join!(
        upload(&client, &server, &a),
        upload(&client, &other, &b),
        upload(&client, &server, &a)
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
    assert_eq!(
        detail["coverage"],
        json!([interval(5, 15), interval(20, 22)])
    );
    assert_eq!(detail["gaps"], json!([interval(0, 5), interval(15, 20)]));
    let conflicting = batch(
        vec![interval(0, 30)],
        vec![event("new", 1, "新"), event("same", 6, "不同")],
    );
    assert_eq!(
        upload(&client, &server, &conflicting).await.status(),
        StatusCode::CONFLICT
    );
    let mut reused = a.clone();
    reused["title"] = json!("changed");
    assert_eq!(
        upload(&client, &server, &reused).await.status(),
        StatusCode::CONFLICT
    );
    assert_eq!(read_json(&detail_path).await, detail);

    // Database commit survives a failed filesystem write; periodic retry publishes without a new upload.
    let sessions_dir = dir.join("sessions");
    let old_dir = dir.join("old");
    fs::rename(&sessions_dir, &old_dir).await.unwrap();
    fs::write(&sessions_dir, b"occupied").await.unwrap();
    let event_only = batch(vec![], vec![event("latest", 29, "晚到")]);
    assert_eq!(
        upload(&client, &server, &event_only).await.status(),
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
    assert_eq!(
        recovered["gaps"],
        json!([interval(0, 5), interval(15, 20), interval(22, 30)])
    );
    assert_eq!(recovered["observed_until_ms"], START + 30);
    let retry = upload(&client, &server, &event_only)
        .await
        .json::<Value>()
        .await
        .unwrap();
    assert_eq!(retry["duplicate"], true);
    drop(other);
    drop(server);
    fs::remove_file(&detail_path).await.unwrap();
    let restarted = serve(url.as_str(), dir).await;
    assert_eq!(read_json(&detail_path).await, recovered);

    let delete_url = format!("{}/api/v1/sessions/{id}", restarted.base);
    let wrong_role = client
        .delete(&delete_url)
        .bearer_auth("node")
        .send()
        .await
        .unwrap();
    assert_eq!(wrong_role.status(), StatusCode::UNAUTHORIZED);
    let delete = client
        .delete(&delete_url)
        .bearer_auth("admin")
        .send()
        .await
        .unwrap();
    assert_eq!(delete.status(), StatusCode::NO_CONTENT);
    assert!(!detail_path.exists());
    assert_eq!(read_json(&index_path).await, json!({"sessions":[]}));
    assert_eq!(
        upload(&client, &restarted, &a).await.status(),
        StatusCode::GONE
    );
    assert_eq!(
        upload(&client, &restarted, &conflicting).await.status(),
        StatusCode::GONE
    );
    drop(restarted);
    db.batch_execute(&format!("DROP SCHEMA {schema} CASCADE"))
        .await
        .unwrap();
}
