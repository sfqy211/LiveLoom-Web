//! 歌词来源：管理端「在线找词」用的 provider（lrclib / QQ 音乐）。
//!
//! 做成可注入的 trait：测试注入假实现，不打网络。真实实现只访问固定主机，
//! 超时 8 秒、响应体上限 2MB、带常规浏览器 User-Agent。
//!
//! 歌词只用于服务端匹配：这里拿到的歌词只能进曲库（管理接口），公开接口绝不返回。

use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;
use std::time::Duration;

use base64::Engine;
use serde_json::Value;

/// 一次搜索最多返回的候选数。
pub(crate) const MAX_LOOKUP_CANDIDATES: usize = 8;
const TIMEOUT: Duration = Duration::from_secs(8);
const MAX_BODY_BYTES: usize = 2 * 1024 * 1024;
const USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36";

/// 上游超时、返回错误状态或响应格式异常。对外统一映射为 502 `lyric provider unavailable`。
#[derive(Debug)]
pub struct ProviderError(pub String);

impl std::fmt::Display for ProviderError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

/// 一个候选：歌曲信息 + 歌词正文。
#[derive(Debug, Clone)]
pub struct LookupCandidate {
    pub title: String,
    pub artist: String,
    pub album: Option<String>,
    pub language: Option<String>,
    /// lrclib 的 `id` / QQ 音乐的 `songmid`。
    pub source_key: String,
    pub lyrics: String,
}

pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

/// 歌词来源。实现方只做「搜索 + 取词」，不碰数据库。
pub trait LyricProvider: Send + Sync {
    /// 配置里的名字：`lrclib` / `qq`。
    fn name(&self) -> &'static str;
    fn search<'a>(
        &'a self,
        title: &'a str,
        artist: Option<&'a str>,
    ) -> BoxFuture<'a, Result<Vec<LookupCandidate>, ProviderError>>;
}

/// 按配置名构造启用中的来源；未知与重复的名字忽略。
pub(crate) fn from_config(names: &[String], http: reqwest::Client) -> Vec<Arc<dyn LyricProvider>> {
    let mut providers: Vec<Arc<dyn LyricProvider>> = Vec::new();
    for name in names {
        let name = name.trim().to_ascii_lowercase();
        if providers.iter().any(|p| p.name() == name) {
            continue;
        }
        match name.as_str() {
            "lrclib" => providers.push(Arc::new(Lrclib::new(http.clone()))),
            "qq" => providers.push(Arc::new(QqMusic::new(http.clone()))),
            _ => {}
        }
    }
    providers
}

/// 共用的 HTTP 客户端：固定超时与 User-Agent。
pub(crate) fn http_client() -> anyhow::Result<reqwest::Client> {
    Ok(reqwest::Client::builder()
        .timeout(TIMEOUT)
        .user_agent(USER_AGENT)
        .build()?)
}

/// 发请求并读取 JSON；响应体超过上限直接报错。
async fn get_json(request: reqwest::RequestBuilder) -> Result<Value, ProviderError> {
    let mut response = request
        .send()
        .await
        .map_err(|e| ProviderError(e.to_string()))?;
    let status = response.status();
    if !status.is_success() {
        return Err(ProviderError(format!("upstream status {status}")));
    }
    let mut body: Vec<u8> = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|e| ProviderError(e.to_string()))?
    {
        if body.len() + chunk.len() > MAX_BODY_BYTES {
            return Err(ProviderError("upstream response too large".into()));
        }
        body.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&body).map_err(|e| ProviderError(format!("invalid upstream JSON: {e}")))
}

fn text(value: &Value) -> Option<String> {
    value
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from)
}

// ---- lrclib ----

pub struct Lrclib {
    http: reqwest::Client,
    search_url: String,
}

impl Lrclib {
    pub fn new(http: reqwest::Client) -> Self {
        Self {
            http,
            search_url: "https://lrclib.net/api/search".into(),
        }
    }

    #[cfg(test)]
    fn with_search_url(http: reqwest::Client, search_url: String) -> Self {
        Self { http, search_url }
    }
}

/// 解析 `GET /api/search` 的数组：优先 `syncedLyrics`（带 LRC 标签，匹配时会剔除），否则 `plainLyrics`。
fn parse_lrclib(body: &Value) -> Vec<LookupCandidate> {
    body.as_array()
        .map(|items| {
            items
                .iter()
                .filter_map(|item| {
                    let lyrics =
                        text(&item["syncedLyrics"]).or_else(|| text(&item["plainLyrics"]))?;
                    let source_key = match &item["id"] {
                        Value::Number(number) => number.to_string(),
                        other => other.as_str()?.to_string(),
                    };
                    Some(LookupCandidate {
                        title: item["trackName"].as_str()?.trim().to_string(),
                        artist: item["artistName"]
                            .as_str()
                            .unwrap_or_default()
                            .trim()
                            .to_string(),
                        album: text(&item["albumName"]),
                        language: None,
                        source_key,
                        lyrics,
                    })
                })
                .take(MAX_LOOKUP_CANDIDATES)
                .collect()
        })
        .unwrap_or_default()
}

impl LyricProvider for Lrclib {
    fn name(&self) -> &'static str {
        "lrclib"
    }

    fn search<'a>(
        &'a self,
        title: &'a str,
        artist: Option<&'a str>,
    ) -> BoxFuture<'a, Result<Vec<LookupCandidate>, ProviderError>> {
        Box::pin(async move {
            let mut request = self
                .http
                .get(&self.search_url)
                .query(&[("track_name", title)]);
            if let Some(artist) = artist.filter(|a| !a.trim().is_empty()) {
                request = request.query(&[("artist_name", artist)]);
            }
            let body = get_json(request).await?;
            Ok(parse_lrclib(&body))
        })
    }
}

// ---- QQ 音乐 ----

pub struct QqMusic {
    http: reqwest::Client,
    search_url: String,
    lyric_url: String,
}

/// 搜索结果里的一首（歌词还要再请求一次）。
struct QqHit {
    title: String,
    artist: String,
    album: Option<String>,
    songmid: String,
}

impl QqMusic {
    pub fn new(http: reqwest::Client) -> Self {
        Self {
            http,
            search_url: "https://c.y.qq.com/soso/fcgi-bin/client_search_cp".into(),
            lyric_url: "https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg".into(),
        }
    }

    #[cfg(test)]
    fn with_urls(http: reqwest::Client, search_url: String, lyric_url: String) -> Self {
        Self {
            http,
            search_url,
            lyric_url,
        }
    }
}

/// 解析 `data.song.list[]`：`songname`、`singer[].name`、`albumname`、`songmid`。
fn parse_qq_search(body: &Value) -> Vec<QqHit> {
    body["data"]["song"]["list"]
        .as_array()
        .map(|items| {
            items
                .iter()
                .filter_map(|item| {
                    Some(QqHit {
                        title: item["songname"].as_str()?.trim().to_string(),
                        artist: item["singer"]
                            .as_array()
                            .and_then(|singers| singers.first())
                            .and_then(|singer| singer["name"].as_str())
                            .unwrap_or_default()
                            .trim()
                            .to_string(),
                        album: text(&item["albumname"]),
                        songmid: item["songmid"].as_str()?.trim().to_string(),
                    })
                })
                .take(MAX_LOOKUP_CANDIDATES)
                .collect()
        })
        .unwrap_or_default()
}

/// 歌词接口返回 `{ lyric: <base64 LRC>, trans? }`，解码为 UTF-8。
fn decode_qq_lyric(body: &Value) -> Option<String> {
    let encoded: String = body["lyric"]
        .as_str()?
        .chars()
        .filter(|c| !c.is_whitespace())
        .collect();
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(encoded)
        .ok()?;
    let lyrics = String::from_utf8(bytes).ok()?;
    (!lyrics.trim().is_empty()).then_some(lyrics)
}

impl LyricProvider for QqMusic {
    fn name(&self) -> &'static str {
        "qq"
    }

    fn search<'a>(
        &'a self,
        title: &'a str,
        artist: Option<&'a str>,
    ) -> BoxFuture<'a, Result<Vec<LookupCandidate>, ProviderError>> {
        Box::pin(async move {
            // 关键词：歌名，带歌手时用空格接上。
            let keyword = match artist.filter(|a| !a.trim().is_empty()) {
                Some(artist) => format!("{title} {artist}"),
                None => title.to_string(),
            };
            let body = get_json(
                self.http
                    .get(&self.search_url)
                    .header("Referer", "https://c.y.qq.com/")
                    .query(&[
                        ("format", "json"),
                        ("outCharset", "utf-8"),
                        ("ct", "24"),
                        ("qqmusic_ver", "1298"),
                        ("remoteplace", "txt.yqq.song"),
                        ("t", "0"),
                        ("aggr", "1"),
                        ("cr", "1"),
                        ("lossless", "0"),
                        ("flag_qc", "0"),
                        ("platform", "yqq.json"),
                        ("w", keyword.as_str()),
                        ("g_tk", "1124214810"),
                        ("loginUin", "0"),
                        ("hostUin", "0"),
                        ("inCharset", "utf8"),
                        ("notice", "0"),
                        ("needNewCode", "0"),
                    ]),
            )
            .await?;
            let hits = parse_qq_search(&body);
            let found = hits.len();
            // 歌词逐首并行取；单首失败只跳过该首。
            let mut jobs = Vec::with_capacity(found);
            for hit in hits {
                let client = self.http.clone();
                let url = self.lyric_url.clone();
                jobs.push(tokio::spawn(async move {
                    let lyrics = get_json(
                        client
                            .get(url)
                            .header("Referer", "https://c.y.qq.com/")
                            .query(&[
                                ("format", "json"),
                                ("outCharset", "utf-8"),
                                ("songmid", hit.songmid.as_str()),
                            ]),
                    )
                    .await
                    .ok()
                    .and_then(|body| decode_qq_lyric(&body));
                    lyrics.map(|lyrics| LookupCandidate {
                        title: hit.title,
                        artist: hit.artist,
                        album: hit.album,
                        language: None,
                        source_key: hit.songmid,
                        lyrics,
                    })
                }));
            }
            let mut candidates = Vec::new();
            for job in jobs {
                if let Ok(Some(candidate)) = job.await {
                    candidates.push(candidate);
                }
            }
            if candidates.is_empty() && found > 0 {
                // 搜索有结果但一首歌词都取不到：按上游不可用处理，而不是假装「没有结果」。
                return Err(ProviderError("lyric requests failed".into()));
            }
            Ok(candidates)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{routing::get, Json, Router};

    #[test]
    fn lrclib_prefers_synced_lyrics_and_caps_at_eight() {
        let items: Vec<Value> = (0..12)
            .map(|i| {
                serde_json::json!({
                    "id": i,
                    "trackName": format!("合成歌曲{i}"),
                    "artistName": "测试",
                    "albumName": if i % 2 == 0 { "专辑" } else { "" },
                    "plainLyrics": " plain ",
                    "syncedLyrics": if i % 3 == 0 { "[00:01.00]第一行\n[00:05.00]第二行\n" } else { "" },
                })
            })
            .collect();
        let parsed = parse_lrclib(&Value::Array(items));
        assert_eq!(parsed.len(), MAX_LOOKUP_CANDIDATES);
        assert!(parsed[0].lyrics.starts_with("[00:01.00]"));
        assert_eq!(parsed[1].lyrics, "plain");
        assert_eq!(parsed[0].album.as_deref(), Some("专辑"));
        assert_eq!(parsed[1].album, None);
        assert_eq!(parsed[0].source_key, "0");
        // 没有歌词的条目被丢弃；不是数组就是空结果。
        assert!(parse_lrclib(&serde_json::json!([{"id": 1, "trackName": "x"}])).is_empty());
        assert!(parse_lrclib(&serde_json::json!({"code": 404})).is_empty());
    }

    #[test]
    fn qq_search_parses_and_lyric_decodes_base64() {
        let body = serde_json::json!({"data": {"song": {"list": [
            {"songname": " 合成歌曲 ", "singer": [{"name": "甲"}, {"name": "乙"}], "albumname": "专辑", "songmid": "mid001"},
            {"songname": "没有midi"}
        ]}}});
        let hits = parse_qq_search(&body);
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].title, "合成歌曲");
        assert_eq!(hits[0].artist, "甲");
        assert_eq!(hits[0].songmid, "mid001");
        let lyrics = "[00:01.00]把信折成纸船\n[00:05.00]沿着屋顶的银河\n";
        let encoded = base64::engine::general_purpose::STANDARD.encode(lyrics.as_bytes());
        let decoded = decode_qq_lyric(&serde_json::json!({"lyric": encoded, "trans": ""})).unwrap();
        assert_eq!(decoded, lyrics);
        // 带换行的 base64 也能解；不是 UTF-8 / 缺字段返回 None。
        let wrapped = format!("{}\n", encoded.trim_end());
        assert!(decode_qq_lyric(&serde_json::json!({"lyric": wrapped})).is_some());
        assert!(decode_qq_lyric(&serde_json::json!({"lyric": "!!!"})).is_none());
        assert!(decode_qq_lyric(&serde_json::json!({"code": 500})).is_none());
        assert!(parse_qq_search(&serde_json::json!({"code": 0})).is_empty());
    }

    /// 本地起一个假的 lrclib，验证 HTTP 路径：query 组装、响应解析、错误映射。
    #[tokio::test]
    async fn lrclib_round_trip_against_local_server() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}/api/search", listener.local_addr().unwrap());
        let app = Router::new().route(
            "/api/search",
            get(|axum::extract::Query(params): axum::extract::Query<std::collections::HashMap<String, String>>| async move {
                let got = format!("{}|{}", params.get("track_name").map_or("", String::as_str), params.get("artist_name").map_or("", String::as_str));
                match got.as_str() {
                    "合成歌曲|测试" => Json(serde_json::json!([{"id": 7, "trackName": "合成歌曲", "artistName": "测试", "albumName": "专辑", "plainLyrics": "第一行歌词在这里\n第二行歌词在这里"}])),
                    "空|" => Json(serde_json::json!([])),
                    "大|" => Json(serde_json::json!([{"x": "y".repeat(MAX_BODY_BYTES)}])),
                    _ => Json(serde_json::json!([{"id": "s"}])),
                }
            }),
        );
        let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let client = reqwest::Client::builder()
            .no_proxy()
            .timeout(TIMEOUT)
            .build()
            .unwrap();
        let provider = Lrclib::with_search_url(client, base);
        let found = provider.search("合成歌曲", Some("测试")).await.unwrap();
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].source_key, "7");
        assert_eq!(found[0].lyrics, "第一行歌词在这里\n第二行歌词在这里");
        let empty = provider.search("空", None).await.unwrap();
        assert!(empty.is_empty());
        // 响应体超限、缺字段都按上游异常处理（这里是丢弃缺字段的条目）。
        assert!(provider.search("大", None).await.is_err());
        assert!(provider.search("缺", None).await.unwrap().is_empty());
        server.abort();
    }

    /// 假的 QQ 音乐：搜索 + 逐首取词；其中一首取词失败会被跳过。
    #[tokio::test]
    async fn qq_round_trip_skips_failed_lyrics() {
        let lyrics = "[00:01.00]把信折成纸船";
        let encoded = base64::engine::general_purpose::STANDARD.encode(lyrics.as_bytes());
        let app = Router::new()
            .route(
                "/soso/fcgi-bin/client_search_cp",
                get(|| async move {
                    Json(serde_json::json!({"data": {"song": {"list": [
                        {"songname": "甲", "singer": [{"name": "歌手"}], "albumname": "", "songmid": "ok"},
                        {"songname": "乙", "singer": [{"name": "歌手"}], "albumname": "", "songmid": "bad"}
                    ]}}}))
                }),
            )
            .route(
                "/lyric/fcgi-bin/fcg_query_lyric_new.fcg",
                get(|axum::extract::Query(params): axum::extract::Query<std::collections::HashMap<String, String>>| async move {
                    if params.get("songmid").is_some_and(|m| m == "ok") {
                        (axum::http::StatusCode::OK, [(axum::http::header::CONTENT_TYPE, "application/json")], format!("{{\"lyric\":\"{encoded}\"}}"))
                    } else {
                        (axum::http::StatusCode::INTERNAL_SERVER_ERROR, [(axum::http::header::CONTENT_TYPE, "application/json")], "{}".to_string())
                    }
                }),
            );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let client = reqwest::Client::builder()
            .no_proxy()
            .timeout(TIMEOUT)
            .build()
            .unwrap();
        let provider = QqMusic::with_urls(
            client,
            format!("{origin}/soso/fcgi-bin/client_search_cp"),
            format!("{origin}/lyric/fcgi-bin/fcg_query_lyric_new.fcg"),
        );
        let found = provider.search("甲", None).await.unwrap();
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].title, "甲");
        assert_eq!(found[0].artist, "歌手");
        assert_eq!(found[0].source_key, "ok");
        assert_eq!(found[0].lyrics, lyrics);
        server.abort();
    }

    #[test]
    fn from_config_keeps_known_providers_only() {
        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        let names: Vec<String> = ["lrclib", " QQ ", "bogus", "", "lrclib"]
            .iter()
            .map(|s| s.to_string())
            .collect();
        let providers = from_config(&names, client);
        let names: Vec<_> = providers.iter().map(|p| p.name()).collect();
        assert_eq!(names, ["lrclib", "qq"]);
    }
}
