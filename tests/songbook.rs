mod common;

use common::*;
use liveloom_contract::{session_id, PROTOCOL_VERSION};
use liveloom_web::{LookupCandidate, LyricProvider, ProviderError};
use reqwest::{Client, StatusCode};
use serde_json::{json, Value};
use std::{future::Future, pin::Pin, sync::Arc};
use uuid::Uuid;

// 以下全部是自行编造的合成歌词，不对应任何真实作品。
const STARSHIP_LINES: [&str; 14] = [
    "把信折成纸船放进夜里",
    "沿着屋顶的银河慢慢漂去",
    "风把路灯一盏一盏点亮",
    "替我问一问远方的天气",
    "我爱你的世界有一点点甜",
    "请它捎回一句轻轻的回音",
    "星河信使别怕路太长",
    "每颗星子都为你亮着窗",
    "我把心事写进流光的信上",
    "等它落进你梦里的池塘",
    "星河信使请慢慢飞翔",
    "穿过安静的夜和温柔的巷",
    "第二天醒来窗台上有一道光",
    "那是你送来的一整个夏天的糖",
];
const STARSHIP: &str = "[00:12.34]作词：测试甲
[00:13.00]作曲：测试乙
[00:14.00]【合成测试歌词 请勿当作真实歌词】
[00:16.00]把信折成纸船放进夜里
[00:21.00]沿着屋顶的银河慢慢漂去
[00:26.00]风把路灯一盏一盏点亮
[00:31.00]替我问一问远方的天气
[00:36.00]我爱你的世界有一点点甜
[00:41.00]请它捎回一句轻轻的回音
[00:46.00]星河信使别怕路太长
[00:51.00]每颗星子都为你亮着窗
[00:56.00]我把心事写进流光的信上
[01:01.00]等它落进你梦里的池塘
[01:06.00]星河信使请慢慢飞翔
[01:11.00]穿过安静的夜和温柔的巷
[01:16.00]第二天醒来窗台上有一道光
[01:21.00]那是你送来的一整个夏天的糖
";
/// 副歌与 STARSHIP 相同、主歌不同：只唱副歌时两首分不出，应落到 review。
const SAME_CHORUS: &str = "旧车票压在抽屉最底层
车站的钟走了一圈又一圈
妈妈说门口的树又长高了
夏天在蝉鸣里慢慢过去
课桌上刻着谁的名字
黑板擦过一半的算式
操场上有人在跑步
单车铃铛响了一路
星河信使别怕路太长
每颗星子都为你亮着窗
我把心事写进流光的信上
等它落进你梦里的池塘
星河信使请慢慢飞翔
穿过安静的夜和温柔的巷
第二天醒来窗台上有一道光
那是你送来的一整个夏天的糖
";
const RAIN_LINES: [&str; 9] = [
    "我爱你的世界安静了",
    "咖啡凉了以后只剩苦涩",
    "的季节里没有人经过",
    "候鸟飞过天空不留痕迹",
    "把回忆折成书签夹进日记",
    "的世界忽然变得辽阔",
    "我们在地图上画一条河",
    "这杯奶茶加了两勺蜂蜜",
    "电影散场以后路灯亮起",
];
const RAIN: &str = "我爱你的世界安静了
咖啡凉了以后只剩苦涩
的季节里没有人经过
候鸟飞过天空不留痕迹
把回忆折成书签夹进日记
的世界忽然变得辽阔
我们在地图上画一条河
这杯奶茶加了两勺蜂蜜
电影散场以后路灯亮起
";
const CHAT_LINES: [&str; 6] = [
    "今天天气不错呀",
    "大家吃过晚饭了吗",
    "谢谢大家送出来的礼物",
    "这个周末去了海边",
    "等会儿还要再唱几首",
    "先把伴奏找一找",
];

/// 一场直播的锚点信息。
struct Live {
    uid: &'static str,
    name: &'static str,
    start_ms: i64,
}

impl Live {
    fn id(&self) -> Uuid {
        session_id(self.uid, self.start_ms, 0)
    }
}

fn segments(lines: &[&str], from_ms: i64) -> Vec<Value> {
    lines
        .iter()
        .enumerate()
        .map(|(i, text)| {
            json!({
                "start_ms": from_ms + i as i64 * 4_000,
                "end_ms": from_ms + (i as i64 + 1) * 4_000,
                "text": text,
                "source": "asr",
            })
        })
        .collect()
}

async fn upload_subtitles(
    client: &Client,
    base: &str,
    token: &str,
    live: &Live,
    segments: Vec<Value>,
) {
    let first = segments[0]["start_ms"].as_i64().unwrap();
    let last = segments.last().unwrap()["end_ms"].as_i64().unwrap();
    let body = json!({
        "protocol_version": PROTOCOL_VERSION,
        "batch_id": Uuid::new_v4(),
        "room_id": "100",
        "streamer_uid": live.uid,
        "streamer_name": live.name,
        "title": "歌回测试",
        "live_start_ms": live.start_ms,
        "window_start_ms": first,
        "window_end_ms": last,
        "segments": segments,
    });
    let response = client
        .post(format!("{base}/api/v1/subtitles"))
        .bearer_auth(token)
        .json(&body)
        .send()
        .await
        .unwrap();
    assert_eq!(
        response.status(),
        StatusCode::OK,
        "{}",
        response.text().await.unwrap()
    );
}

async fn upload_song(
    client: &Client,
    base: &str,
    token: &str,
    live: &Live,
    // (start_ms, end_ms, singing_ms)
    span: (i64, i64, i64),
    title_guess: Option<&str>,
) -> Uuid {
    let song_id = Uuid::new_v4();
    let body = json!({
        "song_id": song_id,
        "protocol_version": PROTOCOL_VERSION,
        "room_id": "100",
        "streamer_uid": live.uid,
        "streamer_name": live.name,
        "title": "歌回测试",
        "live_start_ms": live.start_ms,
        "start_ms": span.0,
        "end_ms": span.1,
        "singing_ms": span.2,
        "needs_review": false,
        "title_guess": title_guess,
        "performance_type": "live_cover",
    });
    let response = client
        .post(format!("{base}/api/v1/songs"))
        .bearer_auth(token)
        .json(&body)
        .send()
        .await
        .unwrap();
    assert_eq!(
        response.status(),
        StatusCode::OK,
        "{}",
        response.text().await.unwrap()
    );
    song_id
}

async fn login_cookie(client: &Client, base: &str, username: &str, password: &str) -> String {
    let response = client
        .post(format!("{base}/api/v1/admin/login"))
        .json(&json!({"username": username, "password": password}))
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    response.headers()["set-cookie"]
        .to_str()
        .unwrap()
        .split(';')
        .next()
        .unwrap()
        .to_string()
}

/// 用会话 cookie 发管理请求，返回 (状态码, JSON)。
async fn admin_call(
    client: &Client,
    cookie: &str,
    method: reqwest::Method,
    url: &str,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let mut request = client
        .request(method, url)
        .header(reqwest::header::COOKIE, cookie);
    if let Some(body) = body {
        request = request.json(&body);
    }
    let response = request.send().await.unwrap();
    let status = response.status();
    let text = response.text().await.unwrap();
    let value = if text.is_empty() {
        Value::Null
    } else {
        serde_json::from_str(&text).unwrap_or_else(|e| panic!("non-JSON body {text:?}: {e}"))
    };
    (status, value)
}

async fn create_song(
    client: &Client,
    cookie: &str,
    base: &str,
    title: &str,
    artist: &str,
    lyrics: &str,
) -> Value {
    let (status, body) = admin_call(
        client,
        cookie,
        reqwest::Method::POST,
        &format!("{base}/api/v1/admin/songbook/songs"),
        Some(json!({"title": title, "artist": artist, "lyrics": lyrics, "language": "zh"})),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    body
}

async fn rescan(client: &Client, cookie: &str, base: &str, body: Value) -> Value {
    let (status, result) = admin_call(
        client,
        cookie,
        reqwest::Method::POST,
        &format!("{base}/api/v1/admin/songbook/rescan"),
        Some(body),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{result}");
    result
}

async fn public(client: &Client, url: &str) -> (StatusCode, Value) {
    let response = client.get(url).send().await.unwrap();
    let status = response.status();
    let text = response.text().await.unwrap();
    (
        status,
        serde_json::from_str(&text).unwrap_or_else(|e| panic!("non-JSON body {text:?}: {e}")),
    )
}

fn identification(song: &Value) -> &Value {
    &song["identification"]
}

/// 鉴权 + 曲库 CRUD + 校验 + 审计。
#[tokio::test]
#[ignore = "requires LIVELOOM_TEST_DATABASE_URL pointing to PostgreSQL"]
async fn songbook_admin_auth_and_library_crud() {
    let db = TestDb::new().await;
    let server = serve(&db.url).await;
    let base = &server.base;
    let client = Client::new();
    let root = format!("{base}/api/v1/admin/songbook");
    let stats_url = format!("{root}/stats");

    // 匿名 401
    let response = client.get(&stats_url).send().await.unwrap();
    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);

    let owner = admin_cookie(&client, base, ADMIN).await;
    // 贡献者：邀请码注册 → 网页登录 → 403
    let invite = client
        .post(format!("{base}/api/v1/admin/invitations"))
        .header("cookie", &owner)
        .send()
        .await
        .unwrap()
        .json::<Value>()
        .await
        .unwrap()["code"]
        .as_str()
        .unwrap()
        .to_string();
    let password = "test-device-password";
    client
        .post(format!("{base}/api/v1/recorder/login"))
        .json(&json!({"username": "helper", "password": password, "device_name": "desk", "invitation": invite}))
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap();
    let contributor = login_cookie(&client, base, "helper", password).await;
    assert_eq!(
        client
            .get(&stats_url)
            .header("cookie", &contributor)
            .send()
            .await
            .unwrap()
            .status(),
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        client
            .post(format!("{root}/songs"))
            .header("cookie", &contributor)
            .json(&json!({"title": "x", "lyrics": STARSHIP}))
            .send()
            .await
            .unwrap()
            .status(),
        StatusCode::FORBIDDEN
    );
    // 管理员（非超管）账号可用
    let (status, _) = admin_call(
        &client,
        &owner,
        reqwest::Method::POST,
        &format!("{base}/api/v1/admin/accounts"),
        Some(json!({"username": "editor", "password": "another-long-password", "role": "admin"})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let admin = login_cookie(&client, base, "editor", "another-long-password").await;
    let stats = get_json_with_cookie(&client, &stats_url, &admin).await;
    for key in [
        "library_count",
        "disabled_count",
        "pending_count",
        "auto_count",
        "confirmed_count",
        "review_count",
        "none_count",
        "rejected_count",
        "library_revision",
        "worker_enabled",
    ] {
        assert!(stats.get(key).is_some(), "stats.{key}");
    }
    assert_eq!(stats["library_count"], 0);
    assert_eq!(stats["worker_enabled"], false);

    // 新建
    let created = create_song(&client, &admin, base, "星河信使", "测试歌手", STARSHIP).await;
    let id = created["library_song_id"].as_str().unwrap().to_string();
    assert_eq!(created["title"], "星河信使");
    assert_eq!(created["artist"], "测试歌手");
    assert_eq!(created["language"], "zh");
    assert_eq!(created["aliases"], json!([]));
    assert_eq!(created["lyrics"], STARSHIP.trim());
    assert_eq!(
        created["lyrics_preview"].as_str().unwrap().chars().count(),
        120
    );
    assert_eq!(created["source"], "manual");
    assert_eq!(created["source_key"], Value::Null);
    assert_eq!(created["disabled"], false);
    assert_eq!(
        created["match_counts"],
        json!({"auto": 0, "confirmed": 0, "review": 0, "total": 0})
    );
    assert!(created["created_at_ms"].is_i64() && created["updated_at_ms"].is_i64());
    let revision = stats["library_revision"].as_i64().unwrap();

    // 重复（归一化后同名同歌手）→ 409
    let (status, body) = admin_call(
        &client,
        &admin,
        reqwest::Method::POST,
        &format!("{root}/songs"),
        Some(json!({"title": " 星河 信使！", "artist": "测试歌手", "lyrics": STARSHIP})),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["error"], "song already exists");
    // 不同歌手可以同名
    create_song(&client, &admin, base, "星河信使", "别人", STARSHIP).await;

    // 校验 422
    for (body, error) in [
        (
            json!({"title": "   ", "artist": "", "lyrics": STARSHIP}),
            "invalid title",
        ),
        (
            json!({"title": "？！。", "artist": "", "lyrics": STARSHIP}),
            "invalid title",
        ),
        (json!({"artist": "", "lyrics": STARSHIP}), "invalid title"),
        (
            json!({"title": "x".repeat(201), "artist": "", "lyrics": STARSHIP}),
            "invalid title",
        ),
        (
            json!({"title": "甲", "artist": "a".repeat(201), "lyrics": STARSHIP}),
            "invalid artist",
        ),
        (
            json!({"title": "甲", "artist": "", "lyrics": "太短的歌词"}),
            "invalid lyrics",
        ),
        (json!({"title": "甲", "artist": ""}), "invalid lyrics"),
        (
            json!({"title": "甲", "artist": "", "aliases": vec!["别名"; 21], "lyrics": STARSHIP}),
            "invalid aliases",
        ),
        (
            json!({"title": "甲", "artist": "", "aliases": ["a".repeat(201)], "lyrics": STARSHIP}),
            "invalid aliases",
        ),
        (
            json!({"title": "甲", "artist": "", "language": "x".repeat(17), "lyrics": STARSHIP}),
            "invalid language",
        ),
        (
            json!({"title": "甲", "artist": "", "source": "bogus", "lyrics": STARSHIP}),
            "invalid source",
        ),
    ] {
        let (status, result) = admin_call(
            &client,
            &admin,
            reqwest::Method::POST,
            &format!("{root}/songs"),
            Some(body.clone()),
        )
        .await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
        assert_eq!(result["error"], error, "{body}");
    }

    // 列表：按更新时间降序，带匹配计数
    let list = get_json_with_cookie(&client, &format!("{root}/songs"), &admin).await;
    assert_eq!(list["items"].as_array().unwrap().len(), 2);
    assert_eq!(list["next_cursor"], Value::Null);
    let one_page = get_json_with_cookie(&client, &format!("{root}/songs?limit=1"), &admin).await;
    assert_eq!(one_page["items"].as_array().unwrap().len(), 1);
    let cursor = one_page["next_cursor"].as_str().unwrap().to_string();
    let second = get_json_with_cookie(
        &client,
        &format!("{root}/songs?limit=1&cursor={cursor}"),
        &admin,
    )
    .await;
    assert_eq!(second["items"].as_array().unwrap().len(), 1);
    assert_eq!(second["next_cursor"], Value::Null);
    assert_ne!(
        one_page["items"][0]["library_song_id"],
        second["items"][0]["library_song_id"]
    );
    let searched = get_json_with_cookie(&client, &format!("{root}/songs?q=别人"), &admin).await;
    assert_eq!(searched["items"].as_array().unwrap().len(), 1);
    assert_eq!(searched["items"][0]["artist"], "别人");
    assert_eq!(
        client
            .get(format!("{root}/songs?cursor=%%%"))
            .header("cookie", &admin)
            .send()
            .await
            .unwrap()
            .status(),
        StatusCode::UNPROCESSABLE_ENTITY
    );

    // PATCH：任意字段子集
    let song_url = format!("{root}/songs/{id}");
    let (status, edited) = admin_call(
        &client,
        &admin,
        reqwest::Method::PATCH,
        &song_url,
        Some(json!({"artist": "新歌手", "aliases": ["星河的信使", "Ｓｔａｒｓｈｉｐ"], "source": "lrclib", "source_key": "42"})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{edited}");
    assert_eq!(edited["title"], "星河信使");
    assert_eq!(edited["artist"], "新歌手");
    assert_eq!(edited["aliases"], json!(["星河的信使", "Ｓｔａｒｓｈｉｐ"]));
    assert_eq!(edited["source"], "lrclib");
    assert_eq!(edited["source_key"], "42");
    assert_eq!(edited["lyrics"], STARSHIP.trim());
    // 改成与另一首重复 → 409
    let (status, body) = admin_call(
        &client,
        &admin,
        reqwest::Method::PATCH,
        &song_url,
        Some(json!({"artist": "别人"})),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["error"], "song already exists");
    // 停用
    let (_, edited) = admin_call(
        &client,
        &admin,
        reqwest::Method::PATCH,
        &song_url,
        Some(json!({"disabled": true})),
    )
    .await;
    assert_eq!(edited["disabled"], true);
    let visible = get_json_with_cookie(&client, &format!("{root}/songs"), &admin).await;
    assert_eq!(visible["items"].as_array().unwrap().len(), 1);
    let all = get_json_with_cookie(
        &client,
        &format!("{root}/songs?include_disabled=true"),
        &admin,
    )
    .await;
    assert_eq!(all["items"].as_array().unwrap().len(), 2);
    let stats = get_json_with_cookie(&client, &stats_url, &admin).await;
    assert_eq!(stats["library_count"], 2);
    assert_eq!(stats["disabled_count"], 1);
    assert_eq!(stats["library_revision"].as_i64().unwrap(), revision + 4);

    // 未知歌曲
    let unknown = format!("{root}/songs/{}", Uuid::new_v4());
    for (method, body) in [
        (reqwest::Method::PATCH, Some(json!({"title": "x"}))),
        (reqwest::Method::DELETE, None),
    ] {
        let (status, body) = admin_call(&client, &admin, method, &unknown, body).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        assert_eq!(body["error"], "unknown song");
    }
    // 删除
    let (status, _) = admin_call(&client, &admin, reqwest::Method::DELETE, &song_url, None).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (status, _) = admin_call(&client, &admin, reqwest::Method::DELETE, &song_url, None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // 审计日志
    let log = get_json_with_cookie(&client, &format!("{base}/api/v1/admin/audit"), &owner).await;
    let actions: Vec<&str> = log["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|item| item["action"].as_str().unwrap())
        .collect();
    for expected in [
        "create_library_song",
        "edit_library_song",
        "delete_library_song",
    ] {
        assert!(actions.contains(&expected), "{expected} in {actions:?}");
    }
    db.drop_schema().await;
}

/// 上传字幕 + 歌曲 → rescan → 识别结果出现在各个接口里。
#[tokio::test]
#[ignore = "requires LIVELOOM_TEST_DATABASE_URL pointing to PostgreSQL"]
async fn songbook_identifies_uploaded_songs_end_to_end() {
    let db = TestDb::new().await;
    let server = serve(&db.url).await;
    let base = &server.base;
    let client = Client::new();
    let owner = admin_cookie(&client, base, ADMIN).await;
    let (_, token) = issue_node(&client, &format!("{base}/api/v1/nodes"), "歌回节点").await;
    create_song(&client, &owner, base, "星河信使", "测试歌手", STARSHIP).await;
    create_song(&client, &owner, base, "雨天日记", "别人", RAIN).await;

    let live = Live {
        uid: "42",
        name: "主播",
        start_ms: START,
    };
    let id = live.id();
    // 字幕：第一段唱《星河信使》（中段 6 行），第二段全是闲聊。
    let mut transcript = segments(&STARSHIP_LINES[4..10], START + 10_000);
    transcript.extend(segments(&CHAT_LINES, START + 120_000));
    upload_subtitles(&client, base, &token, &live, transcript).await;
    let sung = upload_song(
        &client,
        base,
        &token,
        &live,
        (START + 10_000, START + 34_000, 22_000),
        None,
    )
    .await;
    let announced = upload_song(
        &client,
        base,
        &token,
        &live,
        (START + 120_000, START + 144_000, 20_000),
        Some("星河信使"),
    )
    .await;
    let chat = upload_song(
        &client,
        base,
        &token,
        &live,
        (START + 128_000, START + 144_000, 14_000),
        None,
    )
    .await;

    // 识别前：全是 pending
    let songs_url = format!("{base}/api/v1/songbook/sessions/{id}/songs");
    let (_, before) = public(&client, &songs_url).await;
    assert_eq!(before["session"]["session_id"], id.to_string());
    assert_eq!(before["songs"].as_array().unwrap().len(), 3);
    assert_eq!(before["songs"][0]["announced_title"], Value::Null);
    assert_eq!(before["songs"][1]["announced_title"], "星河信使");
    for song in before["songs"].as_array().unwrap() {
        assert_eq!(identification(song)["status"], "pending");
        assert_eq!(identification(song)["title"], Value::Null);
    }
    let detail = get_detail(&client, base, id).await;
    assert_eq!(detail["songs"][0]["identification"]["status"], "pending");
    let stats = get_json_with_cookie(
        &client,
        &format!("{base}/api/v1/admin/songbook/stats"),
        &owner,
    )
    .await;
    assert_eq!(stats["pending_count"], 3);

    // rescan(session)
    let result = rescan(
        &client,
        &owner,
        base,
        json!({"scope": "session", "session_id": id}),
    )
    .await;
    assert_eq!(result, json!({"queued": 3, "processed": 3, "remaining": 0}));

    let (_, after) = public(&client, &songs_url).await;
    let songs = after["songs"].as_array().unwrap();
    assert_eq!(songs.len(), 3);
    assert_eq!(songs[0]["identification"]["status"], "auto");
    assert_eq!(songs[0]["identification"]["title"], "星河信使");
    assert_eq!(songs[0]["identification"]["artist"], "测试歌手");
    assert!(songs[0]["identification"]["score"].as_f64().unwrap() >= 0.55);
    assert_eq!(songs[0]["performance_type"], "live_cover");
    assert_eq!(songs[0]["needs_review"], false);
    assert_eq!(songs[0]["source_count"], 1);
    assert_eq!(songs[1]["identification"]["status"], "auto");
    assert_eq!(songs[1]["identification"]["title"], "星河信使");
    assert_eq!(songs[1]["identification"]["score"], 0.9);
    assert_eq!(songs[2]["identification"]["status"], "none");
    assert_eq!(songs[2]["identification"]["title"], Value::Null);
    assert_eq!(songs[2]["identification"]["library_song_id"], Value::Null);
    assert_eq!(songs[2]["identification"]["score"], 0.0);
    // 公开响应里绝不出现歌词正文
    assert!(!after.to_string().contains("把信折成纸船放进夜里"));

    let detail = get_detail(&client, base, id).await;
    assert_eq!(
        detail["songs"][0]["identification"],
        songs[0]["identification"]
    );
    assert_eq!(detail["songs"][1]["identification"]["status"], "auto");
    assert_eq!(detail["songs"][2]["identification"]["status"], "none");
    // sources 接口（需登录）里的区间也带 identification
    let sources = get_json_with_cookie(
        &client,
        &format!("{base}/api/v1/sessions/{id}/sources"),
        &owner,
    )
    .await;
    let run = sources["runs"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["kind"] == "song")
        .unwrap();
    assert_eq!(run["intervals"].as_array().unwrap().len(), 3);
    assert_eq!(run["intervals"][0]["identification"]["title"], "星河信使");

    // 复核列表
    let root = format!("{base}/api/v1/admin/songbook");
    let none = get_json_with_cookie(&client, &format!("{root}/reviews?status=none"), &owner).await;
    assert_eq!(none["items"].as_array().unwrap().len(), 1);
    let item = &none["items"][0];
    assert_eq!(item["song_id"], chat.to_string());
    assert_eq!(item["song_ids"], json!([chat.to_string()]));
    assert_eq!(item["session_id"], id.to_string());
    assert_eq!(item["streamer_uid"], "42");
    assert_eq!(item["session_title"], "歌回测试");
    assert_eq!(item["live_start_ms"], START);
    assert_eq!(item["identification"]["status"], "none");
    assert!(item["asr_text"]
        .as_str()
        .unwrap()
        .contains("谢谢大家送出来"));
    assert!(item["asr_chars"].as_u64().unwrap() > 10);
    let auto = get_json_with_cookie(&client, &format!("{root}/reviews?status=auto"), &owner).await;
    let items = auto["items"].as_array().unwrap();
    assert_eq!(items.len(), 2);
    // 按 live_start_ms 降序、start_ms 升序：先唱的在前。
    assert_eq!(items[0]["song_id"], sung.to_string());
    assert_eq!(items[1]["song_id"], announced.to_string());
    assert_eq!(items[1]["identification"]["status"], "auto");
    assert!(items[1]["asr_text"]
        .as_str()
        .unwrap()
        .contains("谢谢大家送出来"));
    let reviews = get_json_with_cookie(&client, &format!("{root}/reviews"), &owner).await;
    assert_eq!(reviews["items"], json!([]));
    let stats = get_json_with_cookie(&client, &format!("{root}/stats"), &owner).await;
    assert_eq!(stats["auto_count"], 2);
    assert_eq!(stats["none_count"], 1);
    assert_eq!(stats["pending_count"], 0);
    assert_eq!(stats["library_count"], 2);

    // rescan 参数校验
    let (status, body) = admin_call(
        &client,
        &owner,
        reqwest::Method::POST,
        &format!("{root}/rescan"),
        Some(json!({"scope": "bogus"})),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(body["error"], "invalid scope");
    let (status, body) = admin_call(
        &client,
        &owner,
        reqwest::Method::POST,
        &format!("{root}/rescan"),
        Some(json!({"scope": "session"})),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(body["error"], "invalid scope");
    let result = rescan(
        &client,
        &owner,
        base,
        json!({"scope": "streamer", "streamer_uid": "999"}),
    )
    .await;
    assert_eq!(result, json!({"queued": 0, "processed": 0, "remaining": 0}));
    let result = rescan(&client, &owner, base, json!({"scope": "all"})).await;
    assert_eq!(result, json!({"queued": 3, "processed": 3, "remaining": 0}));
    db.drop_schema().await;
}

/// 两贡献人重叠行：决定扇出到整个合并区间；人工决定不被重算覆盖。
#[tokio::test]
#[ignore = "requires LIVELOOM_TEST_DATABASE_URL pointing to PostgreSQL"]
async fn songbook_decisions_fan_out_across_contributors() {
    let db = TestDb::new().await;
    let server = serve(&db.url).await;
    let base = &server.base;
    let client = Client::new();
    let owner = admin_cookie(&client, base, ADMIN).await;
    let nodes = format!("{base}/api/v1/nodes");
    let (_, token_a) = issue_node(&client, &nodes, "设备A").await;
    let (_, token_b) = issue_node(&client, &nodes, "设备B").await;
    let starship = create_song(&client, &owner, base, "星河信使", "测试歌手", STARSHIP).await;
    let starship_id = starship["library_song_id"].as_str().unwrap().to_string();
    let twin = create_song(&client, &owner, base, "同副歌", "别人", SAME_CHORUS).await;
    let twin_id = twin["library_song_id"].as_str().unwrap().to_string();

    let live = Live {
        uid: "42",
        name: "主播",
        start_ms: START,
    };
    let id = live.id();
    // 只唱副歌：两首分不出 → review
    upload_subtitles(
        &client,
        base,
        &token_a,
        &live,
        segments(&STARSHIP_LINES[6..14], START + 10_000),
    )
    .await;
    let a = upload_song(
        &client,
        base,
        &token_a,
        &live,
        (START + 10_000, START + 42_000, 30_000),
        None,
    )
    .await;
    let b = upload_song(
        &client,
        base,
        &token_b,
        &live,
        (START + 12_000, START + 44_000, 28_000),
        None,
    )
    .await;
    upload_subtitles(
        &client,
        base,
        &token_b,
        &live,
        segments(&CHAT_LINES, START + 100_000),
    )
    .await;
    let chat = upload_song(
        &client,
        base,
        &token_a,
        &live,
        (START + 100_000, START + 124_000, 20_000),
        None,
    )
    .await;
    let result = rescan(
        &client,
        &owner,
        base,
        json!({"scope": "session", "session_id": id}),
    )
    .await;
    assert_eq!(result["processed"], 3);

    let root = format!("{base}/api/v1/admin/songbook");
    let reviews =
        get_json_with_cookie(&client, &format!("{root}/reviews?status=review"), &owner).await;
    let items = reviews["items"].as_array().unwrap();
    assert_eq!(items.len(), 1);
    let item = &items[0];
    assert_eq!(item["source_count"], 2);
    let mut ids: Vec<&str> = item["song_ids"]
        .as_array()
        .unwrap()
        .iter()
        .map(|v| v.as_str().unwrap())
        .collect();
    ids.sort();
    let mut expected = vec![a.to_string(), b.to_string()];
    expected.sort();
    assert_eq!(
        ids.iter().map(|s| s.to_string()).collect::<Vec<_>>(),
        expected
    );
    assert_eq!(item["start_ms"], START + 11_000, "两行取中位数");
    // 两条源行只差 2 秒（阈值 15 秒），不算不确定。
    assert_eq!(item["needs_review"], false);
    assert_eq!(item["identification"]["status"], "review");
    let candidates = item["candidates"].as_array().unwrap();
    assert_eq!(candidates.len(), 2);
    assert_eq!(
        candidates[0]["score"].as_f64().unwrap(),
        candidates[1]["score"].as_f64().unwrap()
    );
    let target = item["song_id"].as_str().unwrap().to_string();
    let songs_url = format!("{base}/api/v1/songbook/sessions/{id}/songs");

    let decide = |body: Value| {
        let client = client.clone();
        let owner = owner.clone();
        let url = format!("{root}/matches/{target}");
        async move { admin_call(&client, &owner, reqwest::Method::PUT, &url, Some(body)).await }
    };
    // correct：纠正为指定歌曲，扇出到两条源行
    let (status, body) = decide(json!({"action": "correct", "library_song_id": twin_id})).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let mut affected = body["affected_song_ids"].as_array().unwrap().clone();
    affected.sort_by_key(|v| v.as_str().unwrap().to_string());
    let mut expected = json!([a.to_string(), b.to_string()]);
    expected
        .as_array_mut()
        .unwrap()
        .sort_by_key(|v| v.as_str().unwrap().to_string());
    assert_eq!(Value::Array(affected), expected);
    assert_eq!(body["identification"]["status"], "confirmed");
    assert_eq!(body["identification"]["title"], "同副歌");
    let (_, songs) = public(&client, &songs_url).await;
    assert_eq!(songs["songs"][0]["identification"]["status"], "confirmed");
    assert_eq!(
        songs["songs"][0]["identification"]["library_song_id"],
        twin_id
    );
    // 用另一条源行操作同样生效（区间内任意一行）
    let other = if target == a.to_string() { b } else { a };
    let (status, body) = admin_call(
        &client,
        &owner,
        reqwest::Method::PUT,
        &format!("{root}/matches/{other}"),
        Some(json!({"action": "reject"})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["identification"]["status"], "rejected");
    assert_eq!(body["identification"]["title"], Value::Null);
    let stats = get_json_with_cookie(&client, &format!("{root}/stats"), &owner).await;
    assert_eq!(stats["rejected_count"], 2);
    // 人工决定不会被 rescan / 曲库变更重算
    let result = rescan(&client, &owner, base, json!({"scope": "all"})).await;
    assert_eq!(result["queued"], 1, "只剩闲聊那条是非人工决定");
    admin_call(
        &client,
        &owner,
        reqwest::Method::PATCH,
        &format!("{root}/songs/{starship_id}"),
        Some(json!({"artist": "改名后的歌手"})),
    )
    .await;
    let (_, songs) = public(&client, &songs_url).await;
    assert_eq!(songs["songs"][0]["identification"]["status"], "rejected");
    // reset：清除人工决定并立即重新识别
    let (status, body) = decide(json!({"action": "reset"})).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["identification"]["status"], "review");
    assert_eq!(body["affected_song_ids"].as_array().unwrap().len(), 2);
    // confirm：把最佳候选定为 confirmed
    let top = candidates[0]["library_song_id"]
        .as_str()
        .unwrap()
        .to_string();
    let (status, body) = decide(json!({"action": "confirm"})).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["identification"]["status"], "confirmed");
    assert_eq!(body["identification"]["library_song_id"], top);
    // 没有候选的区间不能 confirm
    let (status, body) = admin_call(
        &client,
        &owner,
        reqwest::Method::PUT,
        &format!("{root}/matches/{chat}"),
        Some(json!({"action": "confirm"})),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["error"], "no candidate to confirm");
    // 动作非法 / 歌曲不存在 / 纠正到未知歌曲
    for (body, status, error) in [
        (
            json!({"action": "bogus"}),
            StatusCode::UNPROCESSABLE_ENTITY,
            "invalid action",
        ),
        (
            json!({"action": "correct"}),
            StatusCode::UNPROCESSABLE_ENTITY,
            "invalid action",
        ),
        (
            json!({"action": "correct", "library_song_id": Uuid::new_v4()}),
            StatusCode::NOT_FOUND,
            "unknown song",
        ),
    ] {
        let (got, result) = decide(body.clone()).await;
        assert_eq!(got, status, "{body}");
        assert_eq!(result["error"], error, "{body}");
    }
    let (status, body) = admin_call(
        &client,
        &owner,
        reqwest::Method::PUT,
        &format!("{root}/matches/{}", Uuid::new_v4()),
        Some(json!({"action": "reject"})),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(body["error"], "unknown song");
    // 过期结果计入 pending：曲库改过之后，闲聊那条（none）需要重算
    let stats = get_json_with_cookie(&client, &format!("{root}/stats"), &owner).await;
    assert_eq!(stats["pending_count"], 1);
    assert_eq!(stats["confirmed_count"], 2);
    let log = get_json_with_cookie(&client, &format!("{base}/api/v1/admin/audit"), &owner).await;
    let actions: Vec<&str> = log["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|item| item["action"].as_str().unwrap())
        .collect();
    for expected in [
        "confirm_song_match",
        "correct_song_match",
        "reject_song_match",
        "reset_song_match",
        "rescan_songbook",
    ] {
        assert!(actions.contains(&expected), "{expected} in {actions:?}");
    }
    db.drop_schema().await;
}

/// 歌单、出现记录、日程的计数与排序；撤回场次不可见；stats。
#[tokio::test]
#[ignore = "requires LIVELOOM_TEST_DATABASE_URL pointing to PostgreSQL"]
async fn songbook_public_aggregates() {
    let db = TestDb::new().await;
    let server = serve(&db.url).await;
    let base = &server.base;
    let client = Client::new();
    let owner = admin_cookie(&client, base, ADMIN).await;
    let (_, token) = issue_node(&client, &format!("{base}/api/v1/nodes"), "聚合节点").await;
    let starship = create_song(&client, &owner, base, "星河信使", "测试歌手", STARSHIP).await;
    let starship_id = starship["library_song_id"].as_str().unwrap().to_string();
    let rain = create_song(&client, &owner, base, "雨天日记", "别人", RAIN).await;
    let rain_id = rain["library_song_id"].as_str().unwrap().to_string();

    // 空库：公开接口返回空，不报 404
    let root = format!("{base}/api/v1/songbook");
    let (status, empty) = public(&client, &format!("{root}/songs?streamer_uid=404")).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(empty, json!({"items": [], "next_cursor": null, "total": 0}));
    let (_, calendar) = public(&client, &format!("{root}/calendar?streamer_uid=404")).await;
    assert_eq!(calendar["days"], json!([]));

    // S1：主播甲，唱两首；S2：主播甲次日，报幕；S3：主播乙同日；S4：主播乙同日，随后撤回。
    let s1 = Live {
        uid: "42",
        name: "主播甲",
        start_ms: START,
    };
    let s2 = Live {
        uid: "42",
        name: "主播甲",
        start_ms: START + DAY_MS,
    };
    let s3 = Live {
        uid: "7",
        name: "主播乙",
        start_ms: START + 1_800_000,
    };
    let s4 = Live {
        uid: "7",
        name: "主播乙",
        start_ms: START + 2_700_000,
    };
    let mut transcript = segments(&STARSHIP_LINES, START + 10_000);
    transcript.extend(segments(&RAIN_LINES, START + 120_000));
    upload_subtitles(&client, base, &token, &s1, transcript).await;
    let first_sung = upload_song(
        &client,
        base,
        &token,
        &s1,
        (START + 10_000, START + 66_000, 50_000),
        None,
    )
    .await;
    upload_song(
        &client,
        base,
        &token,
        &s1,
        (START + 120_000, START + 156_000, 30_000),
        None,
    )
    .await;
    upload_subtitles(
        &client,
        base,
        &token,
        &s2,
        segments(&STARSHIP_LINES[6..14], s2.start_ms + 10_000),
    )
    .await;
    upload_song(
        &client,
        base,
        &token,
        &s2,
        (s2.start_ms + 10_000, s2.start_ms + 42_000, 30_000),
        Some("星河信使"),
    )
    .await;
    upload_subtitles(
        &client,
        base,
        &token,
        &s3,
        segments(&STARSHIP_LINES, s3.start_ms + 10_000),
    )
    .await;
    let last_sung = upload_song(
        &client,
        base,
        &token,
        &s3,
        (s3.start_ms + 10_000, s3.start_ms + 66_000, 50_000),
        None,
    )
    .await;
    upload_subtitles(
        &client,
        base,
        &token,
        &s4,
        segments(&STARSHIP_LINES, s4.start_ms + 10_000),
    )
    .await;
    upload_song(
        &client,
        base,
        &token,
        &s4,
        (s4.start_ms + 10_000, s4.start_ms + 66_000, 50_000),
        None,
    )
    .await;
    assert_ne!(first_sung, last_sung);
    let result = rescan(&client, &owner, base, json!({"scope": "all"})).await;
    assert_eq!(result, json!({"queued": 5, "processed": 5, "remaining": 0}));
    // 撤回 S4：公开不可见，计数随之变化。
    let withdrawn = admin_call(
        &client,
        &owner,
        reqwest::Method::DELETE,
        &format!("{base}/api/v1/admin/sessions/{}", s4.id()),
        None,
    )
    .await;
    assert_eq!(withdrawn.0, StatusCode::NO_CONTENT);
    let (status, _) = public(&client, &format!("{root}/sessions/{}/songs", s4.id())).await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // 歌单
    let (_, list) = public(&client, &format!("{root}/songs")).await;
    assert_eq!(list["total"], 2);
    let items = list["items"].as_array().unwrap();
    assert_eq!(items.len(), 2);
    assert_eq!(items[0]["library_song_id"], starship_id, "按次数降序");
    assert_eq!(items[0]["sing_count"], 3);
    assert_eq!(items[0]["session_count"], 3);
    assert_eq!(items[0]["first_sung_at_ms"], START + 10_000);
    assert_eq!(items[0]["last_sung_at_ms"], s2.start_ms + 10_000);
    assert_eq!(
        items[0]["streamers"],
        json!([
            {"streamer_uid": "42", "streamer_name": "主播甲", "sing_count": 2},
            {"streamer_uid": "7", "streamer_name": "主播乙", "sing_count": 1},
        ])
    );
    assert_eq!(items[1]["library_song_id"], rain_id);
    assert_eq!(items[1]["sing_count"], 1);
    assert_eq!(items[1]["session_count"], 1);
    assert!(!list.to_string().contains("把信折成纸船放进夜里"));

    // 筛选与排序
    let (_, mine) = public(&client, &format!("{root}/songs?streamer_uid=7")).await;
    assert_eq!(mine["total"], 1);
    assert_eq!(mine["items"][0]["sing_count"], 1);
    assert_eq!(mine["items"][0]["streamers"].as_array().unwrap().len(), 1);
    assert_eq!(mine["items"][0]["streamers"][0]["streamer_uid"], "7");
    let (_, found) = public(&client, &format!("{root}/songs?q=RAIN")).await;
    assert_eq!(found["total"], 0, "只按歌名 / 歌手 / 别名搜，不按拼音");
    let (_, found) = public(&client, &format!("{root}/songs?q=别人")).await;
    assert_eq!(found["total"], 1);
    assert_eq!(found["items"][0]["library_song_id"], rain_id);
    let (_, found) = public(&client, &format!("{root}/songs?q=不存在的歌")).await;
    assert_eq!(found, json!({"items": [], "next_cursor": null, "total": 0}));
    let (_, sorted) = public(&client, &format!("{root}/songs?sort=title")).await;
    let sorted = sorted["items"].as_array().unwrap();
    assert_eq!(
        sorted[0]["library_song_id"], starship_id,
        "星(661F) < 雨(96E8)"
    );
    assert_eq!(sorted[1]["library_song_id"], rain_id);
    let (_, sorted) = public(&client, &format!("{root}/songs?sort=recent")).await;
    assert_eq!(sorted["items"][0]["library_song_id"], starship_id);
    let (status, body) = public(&client, &format!("{root}/songs?sort=bogus")).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(body["error"], "invalid sort");
    let (status, body) = public(&client, &format!("{root}/songs?cursor=%%%")).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(body["error"], "invalid cursor");
    let (status, _) = public(&client, &format!("{root}/songs?q={}", "长".repeat(101))).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    // 游标分页
    let (_, page1) = public(&client, &format!("{root}/songs?limit=1")).await;
    assert_eq!(page1["items"].as_array().unwrap().len(), 1);
    assert_eq!(page1["total"], 2);
    let cursor = page1["next_cursor"].as_str().unwrap().to_string();
    let (_, page2) = public(&client, &format!("{root}/songs?limit=1&cursor={cursor}")).await;
    assert_eq!(page2["items"].as_array().unwrap().len(), 1);
    assert_eq!(page2["next_cursor"], Value::Null);
    assert_eq!(page2["items"][0]["library_song_id"], rain_id);
    let (_, clamped) = public(&client, &format!("{root}/songs?limit=1000")).await;
    assert_eq!(clamped["items"].as_array().unwrap().len(), 2);

    // 详情
    let (_, detail) = public(&client, &format!("{root}/songs/{starship_id}")).await;
    assert_eq!(
        detail,
        json!({
            "library_song_id": starship_id,
            "title": "星河信使",
            "artist": "测试歌手",
            "language": "zh",
            "sing_count": 3,
            "session_count": 3,
            "first_sung_at_ms": START + 10_000,
            "last_sung_at_ms": s2.start_ms + 10_000,
        })
    );
    let (status, body) = public(&client, &format!("{root}/songs/{}", Uuid::new_v4())).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(body["error"], "unknown song");
    let (status, _) = public(&client, &format!("{root}/songs/not-a-uuid")).await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // 出现记录：按 live_start_ms 降序、start_ms 升序
    let (_, occurrences) =
        public(&client, &format!("{root}/songs/{starship_id}/occurrences")).await;
    let items = occurrences["items"].as_array().unwrap();
    assert_eq!(items.len(), 3);
    assert_eq!(items[0]["session_id"], s2.id().to_string());
    assert_eq!(items[1]["session_id"], s3.id().to_string());
    assert_eq!(items[2]["session_id"], s1.id().to_string());
    assert_eq!(items[2]["streamer_uid"], "42");
    assert_eq!(items[2]["streamer_name"], "主播甲");
    assert_eq!(items[2]["session_title"], "歌回测试");
    assert_eq!(items[2]["live_start_ms"], START);
    assert_eq!(items[2]["start_ms"], START + 10_000);
    assert_eq!(items[2]["end_ms"], START + 66_000);
    assert_eq!(items[2]["status"], "auto");
    assert!(items[2]["score"].as_f64().unwrap() > 0.0);
    let (_, page1) = public(
        &client,
        &format!("{root}/songs/{starship_id}/occurrences?limit=2"),
    )
    .await;
    assert_eq!(page1["items"].as_array().unwrap().len(), 2);
    let cursor = page1["next_cursor"].as_str().unwrap().to_string();
    let (_, page2) = public(
        &client,
        &format!("{root}/songs/{starship_id}/occurrences?limit=2&cursor={cursor}"),
    )
    .await;
    assert_eq!(page2["items"].as_array().unwrap().len(), 1);
    assert_eq!(page2["items"][0]["session_id"], s1.id().to_string());
    assert_eq!(page2["next_cursor"], Value::Null);
    let (status, body) = public(
        &client,
        &format!("{root}/songs/{}/occurrences", Uuid::new_v4()),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(body["error"], "unknown song");

    // 日程
    let (_, calendar) = public(&client, &format!("{root}/calendar?month=2025-06")).await;
    assert_eq!(calendar["month"], "2025-06");
    assert_eq!(calendar["truncated"], false);
    let days = calendar["days"].as_array().unwrap();
    assert_eq!(days.len(), 2);
    assert_eq!(days[0]["date"], "2025-06-15");
    assert_eq!(days[1]["date"], "2025-06-16");
    let sessions = days[0]["sessions"].as_array().unwrap();
    // S4 已撤回：只剩 S1 与 S3。
    assert_eq!(sessions.len(), 2);
    assert_eq!(sessions[0]["session_id"], s1.id().to_string());
    assert_eq!(sessions[0]["song_count"], 2);
    assert_eq!(sessions[0]["identified_count"], 2);
    assert_eq!(sessions[1]["session_id"], s3.id().to_string());
    assert_eq!(sessions[1]["song_count"], 1);
    assert_eq!(sessions[1]["identified_count"], 1);
    assert_eq!(sessions[1]["streamer_name"], "主播乙");
    assert_eq!(sessions[1]["room_id"], "100");
    assert_eq!(sessions[1]["cover_url"], Value::Null);
    assert_eq!(sessions[1]["live_end_ms"], Value::Null);
    assert_eq!(days[1]["sessions"].as_array().unwrap().len(), 1);
    assert_eq!(days[1]["sessions"][0]["song_count"], 1);
    let (_, mine) = public(
        &client,
        &format!("{root}/calendar?month=2025-06&streamer_uid=7"),
    )
    .await;
    let days = mine["days"].as_array().unwrap();
    assert_eq!(days.len(), 1);
    assert_eq!(days[0]["sessions"].as_array().unwrap().len(), 1);
    let (_, next) = public(&client, &format!("{root}/calendar?month=2025-07")).await;
    assert_eq!(
        next,
        json!({"month": "2025-07", "days": [], "truncated": false})
    );
    for bad in ["2025-13", "abc", "2025-6", "2025-06-01", ""] {
        let (status, body) = public(&client, &format!("{root}/calendar?month={bad}")).await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{bad}");
        assert_eq!(body["error"], "invalid month", "{bad}");
    }
    let (status, _) = public(
        &client,
        &format!("{root}/sessions/{}/songs", Uuid::new_v4()),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // stats 仍统计被选用版本里的全部源行（含已撤回场次）
    let stats = get_json_with_cookie(
        &client,
        &format!("{base}/api/v1/admin/songbook/stats"),
        &owner,
    )
    .await;
    assert_eq!(stats["auto_count"], 5);
    assert_eq!(stats["library_count"], 2);
    db.drop_schema().await;
}

/// 后台 worker：开启后自行处理新上传的演唱区间，无需 rescan；曲库变更后自动重算。
#[tokio::test]
#[ignore = "requires LIVELOOM_TEST_DATABASE_URL pointing to PostgreSQL"]
async fn songbook_background_worker_identifies_without_rescan() {
    let db = TestDb::new().await;
    let server = serve_with_worker(&db.url).await;
    let base = &server.base;
    let client = Client::new();
    let owner = admin_cookie(&client, base, ADMIN).await;
    let (_, token) = issue_node(&client, &format!("{base}/api/v1/nodes"), "worker节点").await;
    create_song(&client, &owner, base, "雨天日记", "别人", RAIN).await;
    let live = Live {
        uid: "42",
        name: "主播",
        start_ms: START,
    };
    let id = live.id();
    upload_subtitles(
        &client,
        base,
        &token,
        &live,
        segments(&RAIN_LINES, START + 10_000),
    )
    .await;
    upload_song(
        &client,
        base,
        &token,
        &live,
        (START + 10_000, START + 46_000, 30_000),
        None,
    )
    .await;
    let stats_url = format!("{base}/api/v1/admin/songbook/stats");
    assert_eq!(
        get_json_with_cookie(&client, &stats_url, &owner).await["worker_enabled"],
        true
    );

    // worker 空闲时 10 秒一轮：最多等 40 秒。
    let songs_url = format!("{base}/api/v1/songbook/sessions/{id}/songs");
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(40);
    loop {
        let (_, body) = public(&client, &songs_url).await;
        if body["songs"][0]["identification"]["status"] == "auto" {
            assert_eq!(body["songs"][0]["identification"]["title"], "雨天日记");
            break;
        }
        assert!(
            std::time::Instant::now() < deadline,
            "worker did not process the upload in time: {body}"
        );
        tokio::time::sleep(std::time::Duration::from_millis(500)).await;
    }
    let stats = get_json_with_cookie(&client, &stats_url, &owner).await;
    assert_eq!(stats["auto_count"], 1);
    assert_eq!(stats["pending_count"], 0);
    // 曲库变更：旧结果过期（计入 pending），worker 重算后恢复 auto。
    admin_call(
        &client,
        &owner,
        reqwest::Method::POST,
        &format!("{base}/api/v1/admin/songbook/songs"),
        Some(json!({"title": "新增的歌", "artist": "路人", "lyrics": STARSHIP})),
    )
    .await;
    let stats = get_json_with_cookie(&client, &stats_url, &owner).await;
    assert_eq!(stats["pending_count"], 1, "曲库版本前进后旧结果过期");
    let revision = stats["library_revision"].as_i64().unwrap();
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(40);
    loop {
        let stats = get_json_with_cookie(&client, &stats_url, &owner).await;
        if stats["pending_count"] == 0 {
            break;
        }
        assert!(
            std::time::Instant::now() < deadline,
            "worker did not recompute after library change: {stats}"
        );
        tokio::time::sleep(std::time::Duration::from_millis(500)).await;
    }
    let (_, body) = public(&client, &songs_url).await;
    assert_eq!(body["songs"][0]["identification"]["title"], "雨天日记");
    let stats = get_json_with_cookie(&client, &stats_url, &owner).await;
    assert_eq!(stats["library_count"], 2);
    assert_eq!(stats["library_revision"].as_i64().unwrap(), revision);
    db.drop_schema().await;
}

type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

/// 固定返回两个候选的假来源。
struct FakeProvider;

impl LyricProvider for FakeProvider {
    fn name(&self) -> &'static str {
        "lrclib"
    }

    fn search<'a>(
        &'a self,
        title: &'a str,
        artist: Option<&'a str>,
    ) -> BoxFuture<'a, Result<Vec<LookupCandidate>, ProviderError>> {
        Box::pin(async move {
            Ok(vec![LookupCandidate {
                title: format!("{title}（假来源）"),
                artist: artist.unwrap_or("未知").to_string(),
                album: Some("合成专辑".into()),
                language: None,
                source_key: "fake-1".into(),
                lyrics: STARSHIP.trim().to_string(),
            }])
        })
    }
}

/// 永远失败的上游。
struct BrokenProvider;

impl LyricProvider for BrokenProvider {
    fn name(&self) -> &'static str {
        "qq"
    }

    fn search<'a>(
        &'a self,
        _title: &'a str,
        _artist: Option<&'a str>,
    ) -> BoxFuture<'a, Result<Vec<LookupCandidate>, ProviderError>> {
        Box::pin(async move { Err(ProviderError("timed out".into())) })
    }
}

/// 在线找词：假 provider 走通 HTTP 路径；未启用 / 失败 / 非法参数。
#[tokio::test]
#[ignore = "requires LIVELOOM_TEST_DATABASE_URL pointing to PostgreSQL"]
async fn songbook_lookup_with_fake_provider() {
    let db = TestDb::new().await;
    let server = serve_with(&db.url, |state| {
        state.set_lyric_providers(vec![Arc::new(FakeProvider), Arc::new(BrokenProvider)]);
    })
    .await;
    let base = &server.base;
    let client = Client::new();
    let url = format!("{base}/api/v1/admin/songbook/lookup");
    assert_eq!(
        client
            .post(&url)
            .json(&json!({"provider": "lrclib", "title": "x"}))
            .send()
            .await
            .unwrap()
            .status(),
        StatusCode::UNAUTHORIZED
    );
    let owner = admin_cookie(&client, base, ADMIN).await;
    let (status, body) = admin_call(
        &client,
        &owner,
        reqwest::Method::POST,
        &url,
        Some(json!({"provider": "lrclib", "title": " 星河信使 ", "artist": "测试"})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["provider"], "lrclib");
    let candidates = body["candidates"].as_array().unwrap();
    assert_eq!(candidates.len(), 1);
    assert_eq!(candidates[0]["title"], "星河信使（假来源）");
    assert_eq!(candidates[0]["artist"], "测试");
    assert_eq!(candidates[0]["album"], "合成专辑");
    assert_eq!(candidates[0]["language"], Value::Null);
    assert_eq!(candidates[0]["source_key"], "fake-1");
    assert_eq!(candidates[0]["lyrics"], STARSHIP.trim());
    let (status, body) = admin_call(
        &client,
        &owner,
        reqwest::Method::POST,
        &url,
        Some(json!({"provider": "lrclib", "title": "甲", "artist": ""})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["candidates"][0]["artist"], "未知");
    // 上游失败 → 502
    let (status, body) = admin_call(
        &client,
        &owner,
        reqwest::Method::POST,
        &url,
        Some(json!({"provider": "qq", "title": "甲"})),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_GATEWAY);
    assert_eq!(body, json!({"error": "lyric provider unavailable"}));
    // 非法参数
    let (status, body) = admin_call(
        &client,
        &owner,
        reqwest::Method::POST,
        &url,
        Some(json!({"provider": "unknown", "title": "甲"})),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(body["error"], "invalid lookup");
    for body in [
        json!({"provider": "lrclib", "title": "   "}),
        json!({"provider": "lrclib", "title": "x".repeat(201)}),
        json!({"provider": "lrclib"}),
    ] {
        let (status, result) = admin_call(
            &client,
            &owner,
            reqwest::Method::POST,
            &url,
            Some(body.clone()),
        )
        .await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
        assert_eq!(result["error"], "invalid lookup", "{body}");
    }
    // 没有注入任何来源的服务：provider disabled
    let plain = serve(&db.url).await;
    let url = format!("{}/api/v1/admin/songbook/lookup", plain.base);
    let (status, body) = admin_call(
        &client,
        &owner,
        reqwest::Method::POST,
        &url,
        Some(json!({"provider": "lrclib", "title": "甲"})),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(body["error"], "provider disabled");
    db.drop_schema().await;
}
