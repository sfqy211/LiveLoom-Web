use crate::store::{Item, Store};
use anyhow::{anyhow, ensure, Context, Result};
use danmaku_kit::protocol::{self, ParsedPacket};
use liveloom_contract::{Event, EventKind, Interval};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    fs::File,
    io::{BufRead, BufReader},
    path::Path,
};

const EVIDENCE_TIMEOUT_MS: i64 = 65_000;

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Room {
    pub streamer_uid: String,
    pub room_id: String,
    pub streamer_name: String,
    pub title: String,
    pub live_start_ms: Option<i64>,
}

pub fn millis(n: i64) -> Option<i64> {
    // Current Bilibili records use Unix seconds or milliseconds. Exclude zero and
    // unrelated duration/microsecond values at the upstream adapter boundary.
    match n {
        1_000_000_000..=9_999_999_999 => n.checked_mul(1000),
        1_000_000_000_000..=9_999_999_999_999 => Some(n),
        _ => None,
    }
}

pub fn number(value: &Value) -> Option<i64> {
    value.as_i64().or_else(|| value.as_str()?.parse().ok())
}

fn danmaku(room_id: &str, cmd: &Value) -> Option<Event> {
    let text = cmd.pointer("/info/1")?.as_str()?;
    if text.trim().is_empty() {
        return None;
    }
    let event_ts_ms = cmd
        .pointer("/info/0/4")
        .and_then(number)
        .and_then(millis)
        .or_else(|| cmd.get("send_time").and_then(number).and_then(millis))?;
    let extra = cmd.pointer("/info/0/15/extra");
    let decoded: Option<Value> = extra
        .and_then(Value::as_str)
        .and_then(|s| serde_json::from_str(s).ok());
    let native_id = decoded
        .as_ref()
        .or(extra)
        .and_then(|v| v.get("id_str"))
        .or_else(|| cmd.get("id_str"))
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty() && *s != "0");
    let message_id = match native_id {
        Some(s)
            if s.len() <= 96
                && s.bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b"_-.:".contains(&c)) =>
        {
            format!("dm:{s}")
        }
        Some(s) => format!("dm-h:{:x}", Sha256::digest(s.as_bytes())),
        None => {
            // Serialize a tuple for unambiguous field boundaries. Do not transmit author IDs.
            let author = cmd
                .pointer("/info/0/15/user/uid")
                .and_then(number)
                .or_else(|| cmd.pointer("/info/2/0").and_then(number))
                .unwrap_or(0);
            let fields =
                serde_json::to_vec(&("danmaku-v1", room_id, event_ts_ms, author, text)).ok()?;
            format!("fp:{:x}", Sha256::digest(fields))
        }
    };
    Some(Event {
        message_id,
        event_ts_ms,
        kind: EventKind::Danmaku,
        text: text.to_owned(),
    })
}

pub struct Capture {
    pub store: Store,
    pub heartbeat_count: u64,
    pub refresh_metadata: bool,
    room: Option<Room>,
    held: bool,
    authenticated: bool,
    last_evidence: Option<i64>,
    status: Option<CaptureStatus>,
}

#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Phase {
    Connecting,
    WaitingForLive,
    Connected,
    Retrying,
    Stopped,
}

#[derive(Serialize)]
struct CaptureStatus {
    room_id: String,
    phase: Phase,
    last_heartbeat_ms: Option<i64>,
    last_error: Option<String>,
    next_retry_at_ms: Option<i64>,
}

impl Capture {
    pub fn new(store: Store) -> Self {
        Self {
            store,
            room: None,
            held: true,
            authenticated: false,
            last_evidence: None,
            heartbeat_count: 0,
            refresh_metadata: false,
            status: None,
        }
    }

    pub fn monitor(&mut self, room_id: u64) -> Result<()> {
        self.status = Some(CaptureStatus {
            room_id: room_id.to_string(),
            phase: Phase::Connecting,
            last_heartbeat_ms: None,
            last_error: None,
            next_retry_at_ms: None,
        });
        self.phase(Phase::Connecting)
    }

    pub fn phase(&mut self, phase: Phase) -> Result<()> {
        if let Some(status) = &mut self.status {
            status.phase = phase;
            status.next_retry_at_ms = None;
            if matches!(phase, Phase::Connected | Phase::WaitingForLive) {
                status.last_error = None;
            }
            self.store.save_capture_status(status)?;
        }
        Ok(())
    }

    pub fn retrying(&mut self, error: String, at_ms: i64) -> Result<()> {
        if let Some(status) = &mut self.status {
            status.phase = Phase::Retrying;
            status.last_error = Some(error);
            status.next_retry_at_ms = Some(at_ms);
            self.store.save_capture_status(status)?;
        }
        Ok(())
    }

    pub fn room(&mut self, room: Room, offline: bool) -> Result<()> {
        self.disconnected();
        self.refresh_metadata = false;
        if let Some(t) = room.live_start_ms {
            ensure!(
                millis(t) == Some(t),
                "room live_start_ms must use Unix milliseconds"
            );
        }
        self.held = self
            .store
            .set_anchor(&room.room_id, room.live_start_ms, offline)?;
        self.room = Some(room);
        Ok(())
    }

    pub fn disconnected(&mut self) {
        self.authenticated = false;
        self.last_evidence = None;
    }

    pub fn authenticated(&self) -> bool {
        self.authenticated
    }

    pub fn frame(&mut self, bytes: &[u8], at_ms: i64) -> Result<()> {
        ensure!(
            millis(at_ms) == Some(at_ms),
            "receive time must use Unix milliseconds"
        );
        for packet in protocol::decode_packets(bytes).map_err(|s| anyhow!(s))? {
            let room = self
                .room
                .as_mut()
                .context("room metadata required before frames")?;
            match packet {
                ParsedPacket::AuthReply(data) => {
                    ensure!(
                        data.get("code").and_then(Value::as_i64) == Some(0),
                        "Bilibili WebSocket authentication rejected"
                    );
                    self.authenticated = true;
                    self.last_evidence = Some(at_ms);
                    if let Some(status) = &mut self.status {
                        status.phase = Phase::Connected;
                        status.last_error = None;
                        self.store.save_capture_status(status)?;
                    }
                }
                ParsedPacket::HeartbeatReply(_) if self.authenticated => {
                    self.heartbeat_count += 1;
                    if let Some(status) = &mut self.status {
                        status.last_heartbeat_ms = Some(at_ms);
                        self.store.save_capture_status(status)?;
                    }
                    if let Some(start) = self.last_evidence.replace(at_ms) {
                        let start_ms = start.max(room.live_start_ms.unwrap_or(start));
                        if at_ms > start_ms && at_ms - start <= EVIDENCE_TIMEOUT_MS {
                            self.store.record(
                                room,
                                self.held,
                                Item::Coverage(Interval {
                                    start_ms,
                                    end_ms: at_ms,
                                }),
                            )?;
                        }
                    }
                }
                ParsedPacket::Command(cmd) if self.authenticated => {
                    let typ = cmd
                        .get("cmd")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .split(':')
                        .next()
                        .unwrap();
                    if typ.starts_with("PREPARING") {
                        self.held =
                            self.store
                                .set_anchor(&room.room_id, room.live_start_ms, true)?;
                        self.last_evidence = None;
                    } else if typ == "LIVE" {
                        let anchor = cmd.get("live_time").and_then(number).and_then(millis);
                        self.refresh_metadata = anchor.is_none();
                        if anchor != room.live_start_ms || self.held {
                            self.last_evidence = Some(at_ms);
                        }
                        room.live_start_ms = anchor;
                        self.held = self.store.set_anchor(&room.room_id, anchor, false)?;
                    } else if typ == "DANMU_MSG" {
                        if let Some(event) = danmaku(&room.room_id, &cmd) {
                            let held = self.held
                                || room
                                    .live_start_ms
                                    .is_some_and(|start| event.event_ts_ms < start);
                            self.store.record(room, held, Item::Event(event))?;
                        }
                    }
                }
                _ => {}
            }
        }
        Ok(())
    }
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum Observation {
    Room {
        #[serde(flatten)]
        room: Room,
        #[serde(default)]
        offline: bool,
    },
    Connected {
        at_ms: i64,
    },
    Command {
        at_ms: i64,
        command: Value,
    },
    Heartbeat {
        at_ms: i64,
    },
    Disconnected,
}

pub fn replay(capture: &mut Capture, path: &Path) -> Result<()> {
    for (i, line) in BufReader::new(File::open(path)?).lines().enumerate() {
        let line = line?;
        if line.trim().is_empty() {
            continue;
        }
        let observation = serde_json::from_str(&line)
            .with_context(|| format!("invalid fixture line {}", i + 1))?;
        let (at, op, body) = match observation {
            Observation::Room { room, offline } => {
                capture.room(room, offline)?;
                continue;
            }
            Observation::Disconnected => {
                capture.disconnected();
                continue;
            }
            Observation::Connected { at_ms } => {
                (at_ms, protocol::OP_AUTH_REPLY, br#"{"code":0}"#.to_vec())
            }
            Observation::Heartbeat { at_ms } => (
                at_ms,
                protocol::OP_HEARTBEAT_REPLY,
                0u32.to_be_bytes().to_vec(),
            ),
            Observation::Command { at_ms, command } => {
                (at_ms, protocol::OP_SEND_MSG, serde_json::to_vec(&command)?)
            }
        };
        let bytes = protocol::make_packet(&body, op).map_err(|s| anyhow!(s))?;
        capture
            .frame(&bytes, at)
            .with_context(|| format!("fixture line {}", i + 1))?;
    }
    capture.disconnected();
    Ok(())
}
