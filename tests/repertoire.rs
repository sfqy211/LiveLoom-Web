mod common;

use common::*;
use liveloom_contract::{session_id, PROTOCOL_VERSION};
use reqwest::{header::CACHE_CONTROL, Client, Method, StatusCode};
use serde_json::{json, Value};
use uuid::Uuid;

// 合成歌词，不对应任何真实作品。
const STARSHIP_LINES: [&str; 10] = [
    "把信折成纸船放进夜里",
    "沿着屋顶的银河慢慢漂去",
    "风把路灯一盏一盏点亮",
    "替我问一问远方的天气",
    "星河信使别怕路太长",
    "每颗星子都为你亮着窗",
    "我把心事写进流光的信上",
    "等它落进你梦里的池塘",
    "星河信使请慢慢飞翔",
    "穿过安静的夜和温柔的巷",
];
const STARSHIP: &str = "把信折成纸船放进夜里
沿着屋顶的银河慢慢漂去
风把路灯一盏一盏点亮
替我问一问远方的天气
星河信使别怕路太长
每颗星子都为你亮着窗
我把心事写进流光的信上
等它落进你梦里的池塘
星河信使请慢慢飞翔
穿过安静的夜和温柔的巷
";

async fn admin_call(
    client: &Client,
    cookie: &str,
    method: Method,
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
        serde_json::from_str(&text).unwrap_or(json!({ "raw": text }))
    };
    (status, value)
}

async fn login_cookie(client: &Client, base: &str, username: &str, password: &str) -> String {
    let response = client
        .post(format!("{base}/api/v1/admin/login"))
        .json(&json!({ "username": username, "password": password }))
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

async fn upload_live_song(
    client: &Client,
    base: &str,
    token: &str,
    uid: &str,
    name: &str,
    live_start_ms: i64,
) -> Uuid {
    let batch_body = batch_with(
        uid,
        name,
        live_start_ms,
        vec![event_at(live_start_ms, "danmaku", &Uuid::new_v4().to_string(), 1000, "开唱啦")],
    );
    let r = upload(client, &Server { base: base.into(), _tasks: vec![] }, token, &batch_body).await;
    assert_eq!(r.status(), StatusCode::OK);

    let segments: Vec<Value> = STARSHIP_LINES
        .iter()
        .enumerate()
        .map(|(i, text)| {
            json!({
                "start_ms": live_start_ms + 10_000 + i as i64 * 4_000,
                "end_ms": live_start_ms + 10_000 + (i as i64 + 1) * 4_000,
                "text": text,
                "source": "asr",
            })
        })
        .collect();
    let sub_body = json!({
        "protocol_version": PROTOCOL_VERSION,
        "batch_id": Uuid::new_v4(),
        "room_id": "100",
        "streamer_uid": uid,
        "streamer_name": name,
        "title": "歌回测试",
        "live_start_ms": live_start_ms,
        "window_start_ms": live_start_ms + 10_000,
        "window_end_ms": live_start_ms + 50_000,
        "segments": segments,
    });
    let r = client
        .post(format!("{base}/api/v1/subtitles"))
        .bearer_auth(token)
        .json(&sub_body)
        .send()
        .await
        .unwrap();
    assert_eq!(r.status(), StatusCode::OK);

    let song_id = Uuid::new_v4();
    let song_body = json!({
        "song_id": song_id,
        "protocol_version": PROTOCOL_VERSION,
        "room_id": "100",
        "streamer_uid": uid,
        "streamer_name": name,
        "title": "歌回测试",
        "live_start_ms": live_start_ms,
        "start_ms": live_start_ms + 10_000,
        "end_ms": live_start_ms + 50_000,
        "singing_ms": 40_000,
        "needs_review": false,
        "title_guess": "星河信使",
        "performance_type": "live_cover",
    });
    let r = client
        .post(format!("{base}/api/v1/songs"))
        .bearer_auth(token)
        .json(&song_body)
        .send()
        .await
        .unwrap();
    assert_eq!(r.status(), StatusCode::OK);
    session_id(uid, live_start_ms, 0)
}

#[tokio::test]
#[ignore = "requires disposable Postgres in LIVELOOM_TEST_DATABASE_URL"]
async fn repertoire_crud_import_and_permissions() {
    let db = TestDb::new().await;
    let server = serve(&db.url).await;
    let client = Client::new();
    let base = &server.base;
    let cookie = admin_cookie(&client, base, ADMIN).await;

    // 1. 公开空歌单返回 200 并带 CDN 友好的 Cache-Control
    let res = client
        .get(format!("{base}/api/v1/streamers/1001/repertoire"))
        .send()
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::OK);
    assert!(res.headers()[CACHE_CONTROL]
        .to_str()
        .unwrap()
        .contains("public"));
    let empty: Value = res.json().await.unwrap();
    assert_eq!(empty["total"], 0);
    assert_eq!(empty["items"], json!([]));
    assert_eq!(
        empty["settings"],
        json!({ "display_mode": "all", "page_size": 30 })
    );

    // 2. 贡献者账号无权管理歌单
    let (status, _) = admin_call(
        &client,
        &cookie,
        Method::POST,
        &format!("{base}/api/v1/admin/accounts"),
        Some(json!({
            "username": "contrib1",
            "password": "test-password-contrib",
            "role": "contributor"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let contrib_cookie = login_cookie(&client, base, "contrib1", "test-password-contrib").await;
    let (status, _) = admin_call(
        &client,
        &contrib_cookie,
        Method::POST,
        &format!("{base}/api/v1/admin/streamers/1001/repertoire"),
        Some(json!({ "title": "无权添加" })),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _) = admin_call(
        &client,
        &contrib_cookie,
        Method::PUT,
        &format!("{base}/api/v1/admin/streamers/1001/repertoire/settings"),
        Some(json!({ "display_mode": "paginated", "page_size": 25 })),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // 管理员更新歌单展示设置并校验参数边界
    let (status, _) = admin_call(
        &client,
        &cookie,
        Method::PUT,
        &format!("{base}/api/v1/admin/streamers/1001/repertoire/settings"),
        Some(json!({ "display_mode": "invalid", "page_size": 25 })),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let (status, _) = admin_call(
        &client,
        &cookie,
        Method::PUT,
        &format!("{base}/api/v1/admin/streamers/1001/repertoire/settings"),
        Some(json!({ "display_mode": "paginated", "page_size": 5 })),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let (status, saved_settings) = admin_call(
        &client,
        &cookie,
        Method::PUT,
        &format!("{base}/api/v1/admin/streamers/1001/repertoire/settings"),
        Some(json!({ "display_mode": "paginated", "page_size": 25 })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        saved_settings,
        json!({ "streamer_uid": "1001", "display_mode": "paginated", "page_size": 25 })
    );
    let pub_after_settings =
        get_json(&client, &format!("{base}/api/v1/streamers/1001/repertoire")).await;
    assert_eq!(
        pub_after_settings["settings"],
        json!({ "display_mode": "paginated", "page_size": 25 })
    );

    // 3. 手工新增 / 重复冲突 / 编辑 / 删除
    let (status, created) = admin_call(
        &client,
        &cookie,
        Method::POST,
        &format!("{base}/api/v1/admin/streamers/1001/repertoire"),
        Some(json!({
            "title": "晴天",
            "artist": "周杰伦",
            "language": "zh",
            "tags": ["华语", "招牌", "华语"],
            "remark": "降两key",
            "clip_url": "BV1xx411c7mD",
            "featured": true
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let item_id = created["id"].as_str().unwrap().to_string();
    assert_eq!(created["tags"], json!(["华语", "招牌"]));
    assert_eq!(created["clip_url"], "https://www.bilibili.com/video/BV1xx411c7mD");
    assert_eq!(created["source"], "manual");

    let (status, dup) = admin_call(
        &client,
        &cookie,
        Method::POST,
        &format!("{base}/api/v1/admin/streamers/1001/repertoire"),
        Some(json!({ "title": "晴天", "artist": "周杰伦" })),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(dup["error"], "song already in repertoire");

    let (status, edited) = admin_call(
        &client,
        &cookie,
        Method::PATCH,
        &format!("{base}/api/v1/admin/streamers/1001/repertoire/{item_id}"),
        Some(json!({ "remark": "原调可唱", "tags": ["华语", "流行"], "clip_url": "" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(edited["remark"], "原调可唱");
    assert_eq!(edited["tags"], json!(["华语", "流行"]));
    assert!(edited["clip_url"].is_null());

    // 4. 批量导入：merge 模式（跳过重复、统计无效行）与 overwrite 模式
    let (status, lib_song) = admin_call(
        &client,
        &cookie,
        Method::POST,
        &format!("{base}/api/v1/admin/songbook/songs"),
        Some(json!({
            "title": "星河信使",
            "artist": "测试歌手",
            "language": "zh",
            "lyrics": STARSHIP
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let lib_id = lib_song["library_song_id"].as_str().unwrap().to_string();

    let (status, merged) = admin_call(
        &client,
        &cookie,
        Method::POST,
        &format!("{base}/api/v1/admin/streamers/1001/repertoire/import"),
        Some(json!({
            "mode": "merge",
            "items": [
                { "title": "晴天", "artist": "周杰伦", "remark": "不应覆盖" },
                { "title": "星河信使", "artist": "测试歌手", "tags": ["治愈", "付费"], "clip_url": "https://www.bilibili.com/video/BV1ab411c7mD" },
                { "title": "星河信使", "artist": "测试歌手" },
                { "title": "   ", "artist": "坏数据" }
            ]
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(merged["imported"], 1);
    assert_eq!(merged["skipped"], 2);
    assert_eq!(merged["invalid"], 1);
    assert_eq!(merged["total"], 2);

    // 自动关联曲库
    let pub_list = get_json(&client, &format!("{base}/api/v1/streamers/1001/repertoire")).await;
    let starship = pub_list["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|i| i["title"] == "星河信使")
        .unwrap();
    assert_eq!(starship["library_song_id"], lib_id);
    assert_eq!(starship["clip_url"], "https://www.bilibili.com/video/BV1ab411c7mD");
    assert_eq!(starship["source"], "import");

    // overwrite 更新已有条目备注
    let (status, overwritten) = admin_call(
        &client,
        &cookie,
        Method::POST,
        &format!("{base}/api/v1/admin/streamers/1001/repertoire/import"),
        Some(json!({
            "mode": "overwrite",
            "items": [
                { "title": "晴天", "artist": "周杰伦", "remark": "批量覆盖" }
            ]
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(overwritten["updated"], 1);
    let pub_list = get_json(&client, &format!("{base}/api/v1/streamers/1001/repertoire")).await;
    let qingtian = pub_list["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|i| i["title"] == "晴天")
        .unwrap();
    assert_eq!(qingtian["remark"], "批量覆盖");

    // 删除手工条目：物理删除
    let (status, _) = admin_call(
        &client,
        &cookie,
        Method::DELETE,
        &format!("{base}/api/v1/admin/streamers/1001/repertoire/{item_id}"),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (status, _) = admin_call(
        &client,
        &cookie,
        Method::GET,
        &format!("{base}/api/v1/admin/streamers/1001/repertoire?include_hidden=true"),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let pub_list = get_json(&client, &format!("{base}/api/v1/streamers/1001/repertoire")).await;
    assert_eq!(pub_list["total"], 1);

    db.drop_schema().await;
}

#[tokio::test]
#[ignore = "requires disposable Postgres in LIVELOOM_TEST_DATABASE_URL"]
async fn repertoire_recognition_autosync_soft_hide_and_scoped_occurrences() {
    let db = TestDb::new().await;
    let server = serve(&db.url).await;
    let client = Client::new();
    let base = &server.base;
    let cookie = admin_cookie(&client, base, ADMIN).await;
    let (_, node_token) = issue_node(&client, &format!("{base}/api/v1/nodes"), "node-a").await;

    // 两位主播各自唱了同一首《星河信使》
    let session_a = upload_live_song(&client, base, &node_token, "2001", "主播甲", START).await;
    let session_b =
        upload_live_song(&client, base, &node_token, "2002", "主播乙", START + DAY_MS).await;

    // 先录入曲库并触发 rescan -> 应自动加入两位主播的歌单
    let (status, lib_song) = admin_call(
        &client,
        &cookie,
        Method::POST,
        &format!("{base}/api/v1/admin/songbook/songs"),
        Some(json!({
            "title": "星河信使",
            "artist": "测试歌手",
            "language": "zh",
            "lyrics": STARSHIP
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let lib_id = lib_song["library_song_id"].as_str().unwrap().to_string();

    let (status, rescan) = admin_call(
        &client,
        &cookie,
        Method::POST,
        &format!("{base}/api/v1/admin/songbook/rescan"),
        Some(json!({ "scope": "all" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(rescan["processed"], 2);

    let rep_a = get_json(&client, &format!("{base}/api/v1/streamers/2001/repertoire")).await;
    assert_eq!(rep_a["total"], 1);
    let item_a = &rep_a["items"][0];
    assert_eq!(item_a["source"], "recognized");
    assert_eq!(item_a["library_song_id"], lib_id);
    assert_eq!(item_a["sing_count"], 1);
    assert_eq!(item_a["session_count"], 1);
    let item_a_id = item_a["id"].as_str().unwrap().to_string();

    // 按 streamer_uid 过滤 occurrences，只看到该主播的场次；不传时看到两场
    let occ_all = get_json(
        &client,
        &format!("{base}/api/v1/songbook/songs/{lib_id}/occurrences"),
    )
    .await;
    assert_eq!(occ_all["items"].as_array().unwrap().len(), 2);

    let occ_a = get_json(
        &client,
        &format!("{base}/api/v1/songbook/songs/{lib_id}/occurrences?streamer_uid=2001"),
    )
    .await;
    assert_eq!(occ_a["items"].as_array().unwrap().len(), 1);
    assert_eq!(occ_a["items"][0]["session_id"], session_a.to_string());

    let occ_b = get_json(
        &client,
        &format!("{base}/api/v1/songbook/songs/{lib_id}/occurrences?streamer_uid=2002"),
    )
    .await;
    assert_eq!(occ_b["items"].as_array().unwrap().len(), 1);
    assert_eq!(occ_b["items"][0]["session_id"], session_b.to_string());

    // 软隐藏已识别收录的歌曲 -> 公开不可见，再次 rescan 或普通 sync 不应复活
    let (status, _) = admin_call(
        &client,
        &cookie,
        Method::DELETE,
        &format!("{base}/api/v1/admin/streamers/2001/repertoire/{item_a_id}"),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let rep_a_hidden = get_json(&client, &format!("{base}/api/v1/streamers/2001/repertoire")).await;
    assert_eq!(rep_a_hidden["total"], 0);

    let (status, _) = admin_call(
        &client,
        &cookie,
        Method::POST,
        &format!("{base}/api/v1/admin/songbook/rescan"),
        Some(json!({ "scope": "streamer", "streamer_uid": "2001" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, sync_res) = admin_call(
        &client,
        &cookie,
        Method::POST,
        &format!("{base}/api/v1/admin/streamers/2001/repertoire/sync"),
        Some(json!({})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(sync_res["added"], 0);
    assert_eq!(sync_res["total"], 0);

    // restore_hidden = true 才会恢复
    let (status, sync_restore) = admin_call(
        &client,
        &cookie,
        Method::POST,
        &format!("{base}/api/v1/admin/streamers/2001/repertoire/sync"),
        Some(json!({ "restore_hidden": true })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(sync_restore["added"], 1);
    assert_eq!(sync_restore["total"], 1);

    // 校验 song_detail 也支持 streamer_uid 筛选
    let detail_a = get_json(
        &client,
        &format!("{base}/api/v1/songbook/songs/{lib_id}?streamer_uid=2001"),
    )
    .await;
    assert_eq!(detail_a["sing_count"], 1);
    assert_eq!(detail_a["session_count"], 1);
    let detail_all = get_json(
        &client,
        &format!("{base}/api/v1/songbook/songs/{lib_id}"),
    )
    .await;
    assert_eq!(detail_all["sing_count"], 2);

    // 硬删后模拟一条未关联的导入记录 -> sync 自动补全 library_song_id
    let rep_b = get_json(&client, &format!("{base}/api/v1/streamers/2002/repertoire")).await;
    let item_b_id = rep_b["items"][0]["id"].as_str().unwrap().to_string();
    let (status, _) = admin_call(
        &client,
        &cookie,
        Method::DELETE,
        &format!("{base}/api/v1/admin/streamers/2002/repertoire/{item_b_id}?hard=true"),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    db.db
        .execute(
            &format!(
                "INSERT INTO {}.ll_streamer_repertoire
                 (streamer_uid, title, artist, normalized_title, normalized_artist, source)
                 VALUES ('2002', '星河信使', '测试歌手', '星河信使', '测试歌手', 'import')",
                db.schema
            ),
            &[],
        )
        .await
        .unwrap();
    let (status, sync_link) = admin_call(
        &client,
        &cookie,
        Method::POST,
        &format!("{base}/api/v1/admin/streamers/2002/repertoire/sync"),
        Some(json!({})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(sync_link["linked"], 1);
    assert_eq!(sync_link["added"], 0);
    let rep_b_after = get_json(&client, &format!("{base}/api/v1/streamers/2002/repertoire")).await;
    assert_eq!(rep_b_after["items"][0]["library_song_id"], lib_id);
    assert_eq!(rep_b_after["items"][0]["sing_count"], 1);

    db.drop_schema().await;
}