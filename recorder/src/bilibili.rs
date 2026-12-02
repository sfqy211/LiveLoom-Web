use crate::capture::{millis, number, Capture, Phase, Room};
use anyhow::{anyhow, bail, ensure, Context, Result};
use chrono::{FixedOffset, NaiveDateTime, TimeZone, Utc};
use danmaku_kit::protocol::{auth_packet, heartbeat_packet};
use futures_util::{SinkExt, StreamExt};
use md5::{Digest, Md5};
use reqwest::Client;
use serde_json::Value;
use std::time::Duration;
use tokio::time::{timeout, Instant};
use tokio_tungstenite::{connect_async, tungstenite::Message};

const LIVE_API: &str = "https://api.live.bilibili.com";
const NAV: &str = "https://api.bilibili.com/x/web-interface/nav";

async fn api(client: &Client, endpoint: &str, query: &[(&str, String)]) -> Result<Value> {
    let value: Value = client
        .get(endpoint)
        .query(query)
        .header("Referer", "https://live.bilibili.com/")
        .send()
        .await
        .map_err(reqwest::Error::without_url)?
        .error_for_status()
        .map_err(reqwest::Error::without_url)?
        .json()
        .await?;
    ensure!(
        value["code"].as_i64() == Some(0),
        "Bilibili API {endpoint} returned code {}",
        value["code"]
    );
    Ok(value["data"].clone())
}

fn live_timestamp(v: &Value) -> Option<i64> {
    if let Some(timestamp) = number(v).and_then(millis) {
        return Some(timestamp);
    }
    let t = NaiveDateTime::parse_from_str(v.as_str()?, "%Y-%m-%d %H:%M:%S").ok()?;
    let timestamp = FixedOffset::east_opt(8 * 3600)?
        .from_local_datetime(&t)
        .single()?
        .timestamp_millis();
    millis(timestamp)
}

async fn room(client: &Client, requested: u64) -> Result<(Room, bool)> {
    let data = api(
        client,
        &format!("{LIVE_API}/room/v1/Room/get_info"),
        &[("room_id", requested.to_string())],
    )
    .await?;
    let room_id = number(&data["room_id"])
        .filter(|n| *n > 0)
        .context("invalid room ID")?
        .to_string();
    let uid = number(&data["uid"])
        .filter(|n| *n > 0)
        .context("missing streamer UID")?
        .to_string();
    let online = number(&data["live_status"]).context("missing room status")? == 1;
    let mut name = data["uname"].as_str().unwrap_or("").to_owned();
    if name.is_empty() {
        if let Ok(status) = api(
            client,
            &format!("{LIVE_API}/room/v1/Room/get_status_info_by_uids"),
            &[("uids[]", uid.clone())],
        )
        .await
        {
            name = status[&uid]["uname"].as_str().unwrap_or("").to_owned();
        }
        if name.is_empty() {
            name = format!("UID {uid}");
        }
    }
    let anchor = if online {
        live_timestamp(&data["live_time"])
    } else {
        None
    };
    Ok((
        Room {
            streamer_uid: uid,
            room_id,
            streamer_name: name,
            title: data["title"]
                .as_str()
                .filter(|s| !s.is_empty())
                .unwrap_or("直播间")
                .to_owned(),
            live_start_ms: anchor,
        },
        !online,
    ))
}

// Public WBI image keys are returned to an anonymous visitor, including on code -101.
// The WebSocket ticket stays in memory and is never put into the upload schema.
async fn tickets(client: &Client, id: u64) -> Result<(Vec<String>, String)> {
    let nav: Value = client
        .get(NAV)
        .header("Referer", "https://live.bilibili.com/")
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    let mut keys = String::new();
    for field in ["img_url", "sub_url"] {
        let url = nav["data"]["wbi_img"][field]
            .as_str()
            .context("Bilibili anonymous WBI keys unavailable")?;
        let key = url
            .rsplit('/')
            .next()
            .and_then(|s| s.split('.').next())
            .context("invalid WBI key")?;
        ensure!(key.len() == 32 && key.is_ascii(), "invalid WBI key");
        keys.push_str(key);
    }
    const INDEX: [usize; 32] = [
        46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49, 33, 9, 42, 19,
        29, 28, 14, 39, 12, 38, 41, 13,
    ];
    let mix: String = INDEX.iter().map(|&i| keys.as_bytes()[i] as char).collect();
    let wts = Utc::now().timestamp().to_string();
    let signature = format!(
        "{:x}",
        Md5::digest(format!("id={id}&wts={wts}{mix}").as_bytes())
    );
    let data = api(
        client,
        &format!("{LIVE_API}/xlive/web-room/v1/index/getDanmuInfo"),
        &[("id", id.to_string()), ("wts", wts), ("w_rid", signature)],
    )
    .await?;
    let token = data["token"]
        .as_str()
        .filter(|s| !s.is_empty())
        .context("room WebSocket ticket unavailable")?
        .to_owned();
    let hosts = data["host_list"]
        .as_array()
        .context("room socket hosts unavailable")?
        .iter()
        .filter_map(|h| {
            Some(format!(
                "wss://{}:{}/sub",
                h["host"].as_str()?,
                number(&h["wss_port"])?
            ))
        })
        .collect();
    Ok((hosts, token))
}

pub async fn session(client: &Client, capture: &mut Capture, requested: u64) -> Result<()> {
    let (metadata, offline) = room(client, requested).await?;
    let id: u64 = metadata.room_id.parse()?;
    capture.room(metadata, offline)?;
    if offline {
        capture.phase(Phase::WaitingForLive)?;
        tokio::time::sleep(Duration::from_secs(15)).await;
        return Ok(());
    }
    let (hosts, token) = tickets(client, id).await?;
    let mut connection = None;
    for host in hosts {
        if let Ok(Ok((stream, _))) = timeout(Duration::from_secs(8), connect_async(host)).await {
            connection = Some(stream);
            break;
        }
    }
    let mut ws = connection.context("no Bilibili WebSocket host reachable")?;
    let auth = auth_packet(id, 0, "", &token).map_err(|s| anyhow!(s))?;
    ws.send(Message::Binary(auth)).await?;
    let mut pulse = tokio::time::interval(Duration::from_secs(30));
    let mut deadline = Instant::now() + Duration::from_secs(10);
    loop {
        tokio::select! {
            _ = tokio::time::sleep_until(deadline) => bail!("WebSocket authentication or heartbeat timeout"),
            _ = pulse.tick(), if capture.authenticated() => {
                ws.send(Message::Binary(heartbeat_packet().map_err(|s| anyhow!(s))?)).await?;
            }
            next = ws.next() => match next.transpose()? {
                Some(Message::Binary(bytes)) => {
                    let before = capture.heartbeat_count;
                    let was_authenticated = capture.authenticated();
                    capture.frame(&bytes, Utc::now().timestamp_millis())?;
                    if capture.refresh_metadata { return Ok(()); }
                    if (!was_authenticated && capture.authenticated()) || capture.heartbeat_count != before {
                        deadline = Instant::now() + Duration::from_secs(65);
                    }
                }
                Some(Message::Close(_)) | None => bail!("Bilibili WebSocket closed"),
                Some(Message::Ping(data)) => ws.send(Message::Pong(data)).await?,
                _ => {}
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn live_time_uses_beijing_timezone() {
        assert_eq!(
            live_timestamp(&Value::from("2023-11-15 06:13:20")),
            Some(1_700_000_000_000)
        );
        assert_eq!(live_timestamp(&Value::from("0000-00-00 00:00:00")), None);
    }
}
