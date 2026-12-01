//! Public text-archive wire contract shared by the recorder and ingest service.

use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Batch {
    pub batch_id: Uuid,
    pub streamer_uid: String,
    pub room_id: String,
    pub streamer_name: String,
    pub title: String,
    pub live_start_ms: i64,
    pub coverage: Vec<Interval>,
    pub events: Vec<Event>,
}

/// Confirmed connection coverage with an inclusive start and an exclusive end.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Interval {
    pub start_ms: i64,
    pub end_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Event {
    pub message_id: String,
    pub event_ts_ms: i64,
    pub kind: EventKind,
    pub text: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum EventKind {
    Danmaku,
    Subtitle,
}

pub fn session_id(uid: &str, live_start_ms: i64, session_seq: u32) -> Uuid {
    let name = format!("bilibili:{uid}:{live_start_ms}:{session_seq}");
    Uuid::new_v5(&Uuid::NAMESPACE_URL, name.as_bytes())
}
