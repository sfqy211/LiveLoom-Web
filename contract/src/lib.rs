//! Public archive wire contract shared by the recorder and ingest service.
//!
//! 事件载荷直接复用共享内核的 [`danmaku_kit::DanmakuEvent`]：客户端、Recorder
//! 与网页端看到的是同一个类型、同一套字段名、同一个时间单位（`timestamp`
//! 为 Unix 秒）。
//!
//! 归档只有两个真相来源：**场次 ID**（由主播 UID 与 B 站开播时间派生）和
//! **B 站下发的每条消息时间**。不再记录覆盖区间——那类数据来自各节点的本机
//! 时钟，多节点之间无法对齐，也判断不了「是否真的录到了」。
//!
//! # 向后兼容
//!
//! `Batch` 前向兼容的设计约束（详见 `PROTOCOL_VERSION` 的说明）：
//!
//! - 新增字段一律加 `#[serde(default)]`，旧载荷缺字段时用默认值填充。
//! - 不启用 `deny_unknown_fields`：旧 API 遇到新字段只应忽略，不能整批拒绝。
//! - 凭据拦截改用**白名单式键名检查**，只有真正的凭据名才拒绝。
//! - 协议版本号让 API 能明确判断「这是老节点的载荷」，而不是靠字段对不上
//!   这种无法诊断的方式失败。

use danmaku_kit::DanmakuEvent;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use uuid::Uuid;

/// 当前上传协议版本。
///
/// 变更规则：
///
/// | 变化 | 版本号 |
/// | --- | --- |
/// | 加可选字段（带 `default`） | patch（0.1.x） |
/// | 加协议版本号 / 语义变化 | minor（0.x.0） |
/// | 删字段 / 改字段类型 | major（1.0.0） |
///
/// API 收到低于当前版本的载荷应尽力兼容（字段缺失用默认值），
/// 收到更高版本应返回明确错误提示节点升级，而不是解析失败。
pub const PROTOCOL_VERSION: u32 = 1;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Batch {
    /// 上传协议版本。缺省为 1，兼容最早期的载荷。
    #[serde(default = "default_protocol_version")]
    pub protocol_version: u32,
    pub batch_id: Uuid,
    pub streamer_uid: String,
    pub room_id: String,
    pub streamer_name: String,
    pub title: String,
    /// 开播时的直播间封面（B 站 `user_cover`）。老节点不上传，归档里保持 NULL。
    ///
    /// 带 `default`：加上这个字段前的节点仍然能正常上传，服务端把缺失当作「没有封面」。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cover_url: Option<String>,
    /// 主播头像（B 站 `face`）。老节点不上传，归档里的主播档案保持原值。
    ///
    /// 和 `cover_url` 一样带 `default`：缺失时服务端不写头像字段，不会抹掉已有头像。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub avatar_url: Option<String>,
    /// 主播最新的直播公会名称（LAPLACE `guildInfo` 最新一条），三态：
    ///
    /// - 缺省（老节点 / 查询失败）：不知道，服务端保留主播档案里的现有社团；
    /// - `null`：查询成功但主播没有公会，服务端把自动归属清回「个人势/其他社团」；
    /// - 字符串：公会名，服务端作为主播档案的默认社团写入。
    ///
    /// 管理员在管理端手动设置过的归属始终优先，任何自动值都不会覆盖它。
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "double_option"
    )]
    pub guild: Option<Option<String>>,
    /// 开播锚点，Unix 毫秒，来自 B 站 `live_time`。
    /// 事件时间在 `DanmakuEvent::timestamp`，单位是秒。
    pub live_start_ms: i64,
    pub events: Vec<DanmakuEvent>,
    /// 房间状态快照与场次元信息汇总。
    ///
    /// 这些数据在 B 站 payload 里**没有时间字段**，不属于事件流，只在场次维度
    /// 保留最终值。缺省时不影响旧节点上传。
    #[serde(default)]
    pub summary: SessionSummary,
}

/// 场次汇总：状态类数据的最终值与房间变更记录。
///
/// 都是「整场只有一个值」的数据，不是事件。时间戳缺省表示「未采到」。
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct SessionSummary {
    /// 累计看过人数（`WATCHED_CHANGE.num` 的最终值）
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub watched: Option<u64>,
    /// 点赞总数（`LIKE_INFO_V3_UPDATE.click_count` 的最终值，累计值不是增量）
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub likes: Option<u64>,
    /// 在线人数时间序列。
    ///
    /// `at_ms` 不是本机时钟：它借用同场次里最近一条服务端事件的时间，
    /// 各节点采到的点因此落在同一条服务端时间轴上。
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub online: Vec<OnlineSample>,
    /// 标题/分区变更记录。
    ///
    /// B 站没有为这类变更下发时间（`ROOM_CHANGE.sub_session_key` 里的
    /// `sub_time` 是本场开播时间，不是变更时刻），因此只按发生顺序记录内容。
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub room_changes: Vec<RoomChange>,
}

/// 在线人数采样点。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct OnlineSample {
    /// Unix 毫秒，借用同场次最近一条服务端事件的时间。
    pub at_ms: i64,
    /// 当前在线观众数（`ONLINE_RANK_COUNT.online_count`）
    pub online: u64,
    /// 当前高能用户数（`ONLINE_RANK_COUNT.count`）
    pub count: u64,
}

/// 一次标题/分区变更。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct RoomChange {
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub area: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parent_area: Option<String>,
    /// 二级分区 ID，用于判断「分区是否真的变了」（名称可能重名）
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub area_id: Option<u64>,
    /// 一级分区 ID
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parent_area_id: Option<u64>,
}

fn default_protocol_version() -> u32 {
    1
}

/// 把三态可选字段的「缺省」与「显式 null」区分开：
/// serde 默认会把 JSON `null` 解析成外层 `None`，那样就没法和「字段完全没出现」区分。
fn double_option<'de, D>(deserializer: D) -> Result<Option<Option<String>>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    Option::<String>::deserialize(deserializer).map(Some)
}

impl Batch {
    /// 解析上传载荷，并拦截真正的凭据字段。
    ///
    /// 与早期的"逐值相等"校验相比，这里放宽了结构要求：允许出现未知字段，
    /// 因为 API 升级后旧 Recorder 可能不带新字段，而严格要求会导致整批被拒、
    /// 节点重试队列无限堆积。
    ///
    /// 仍然拒绝的是**凭据泄露**：只按顶层与事件层的固定键名检查，避免把
    /// `DanmakuEvent::token`（红包/奖品字段）这类合法字段误判成凭据。
    pub fn from_value_checked(value: Value) -> Result<Self, String> {
        reject_credentials(&value)?;
        let batch: Self =
            serde_json::from_value(value).map_err(|error| format!("invalid batch: {error}"))?;
        if batch.protocol_version > PROTOCOL_VERSION {
            return Err(format!(
                "unsupported protocol_version {} (this server accepts up to {PROTOCOL_VERSION}); upgrade the recorder",
                batch.protocol_version
            ));
        }
        Ok(batch)
    }
}

/// 上传载荷里绝不允许出现的键名。
///
/// 只匹配这些确切的键，不做模糊的子串匹配——`token` 是 `DanmakuEvent`
/// 的合法字段，不能因为名字里带 token 就拒绝。
const FORBIDDEN_KEYS: [&str; 7] = [
    "cookie",
    "cookies",
    "sessdata",
    "bili_jct",
    "authorization",
    "access_token",
    "refresh_token",
];

fn reject_credentials(value: &Value) -> Result<(), String> {
    match value {
        Value::Object(map) => {
            for (key, nested) in map {
                if is_credential_key(key) {
                    return Err(format!("batch must not carry credentials (found `{key}`)"));
                }
                reject_credentials(nested)?;
            }
            Ok(())
        }
        Value::Array(items) => {
            for item in items {
                reject_credentials(item)?;
            }
            Ok(())
        }
        _ => Ok(()),
    }
}

fn is_credential_key(key: &str) -> bool {
    let lowered = key.to_ascii_lowercase();
    FORBIDDEN_KEYS.contains(&lowered.as_str())
}

pub fn session_id(uid: &str, live_start_ms: i64, session_seq: u32) -> Uuid {
    let name = format!("bilibili:{uid}:{live_start_ms}:{session_seq}");
    Uuid::new_v5(&Uuid::NAMESPACE_URL, name.as_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn event() -> Value {
        json!({
            "id": "1", "roomId": 100, "type": "danmaku", "username": "观众",
            "content": "正文", "timestamp": 1_800_000_001u64,
            "avatar": null, "medal": null, "wealthLevel": null, "uid": 1,
            "color": 16777215, "guardLevel": 0, "isAdmin": false, "dmType": 0,
            "price": null, "giftName": null, "count": null,
            "backgroundColor": null, "backgroundBottomColor": null,
            "backgroundPriceColor": null, "messageFontColor": null,
            "backgroundImage": null, "emots": null, "emoticonOptions": null,
            "replyUid": null, "replyUsername": null,
        })
    }

    fn batch(extra: Value) -> Value {
        let mut value = json!({
            "batch_id": Uuid::new_v4(),
            "streamer_uid": "42", "room_id": "100",
            "streamer_name": "主播", "title": "标题",
            "live_start_ms": 1_800_000_000_000i64,
            "events": [event()],
        });
        if let (Some(target), Some(source)) = (value.as_object_mut(), extra.as_object()) {
            for (key, item) in source {
                target.insert(key.clone(), item.clone());
            }
        }
        value
    }

    #[test]
    fn accepts_payload_without_protocol_version() {
        // 最早的 Recorder 不带版本号，按 v1 处理。
        let parsed = Batch::from_value_checked(batch(json!({}))).unwrap();
        assert_eq!(parsed.protocol_version, 1);
    }

    #[test]
    fn accepts_newer_optional_fields_from_future_recorder() {
        // 开发期允许旧 API 忽略新字段：只要不超协议版本就尽力解析。
        let parsed = Batch::from_value_checked(batch(json!({
            "some_future_field": {"nested": true},
            "protocol_version": PROTOCOL_VERSION,
        })))
        .unwrap();
        assert_eq!(parsed.events.len(), 1);
    }

    #[test]
    fn carries_room_cover_and_streamer_avatar() {
        let parsed = Batch::from_value_checked(batch(json!({
            "cover_url": "https://i0.hdslb.com/bfs/live/cover.jpg",
            "avatar_url": "https://i1.hdslb.com/bfs/face/avatar.jpg",
            "guild": "八木百货",
        })))
        .unwrap();
        assert_eq!(
            parsed.cover_url.as_deref(),
            Some("https://i0.hdslb.com/bfs/live/cover.jpg")
        );
        assert_eq!(
            parsed.avatar_url.as_deref(),
            Some("https://i1.hdslb.com/bfs/face/avatar.jpg")
        );
        assert_eq!(parsed.guild, Some(Some("八木百货".to_string())));
    }

    #[test]
    fn guild_is_three_state() {
        // 显式 null = 查到了、该主播没有公会（个人势/其他社团）。
        let no_guild = Batch::from_value_checked(batch(json!({ "guild": null }))).unwrap();
        assert_eq!(no_guild.guild, Some(None));
        // 缺省 = 不知道（老节点或查询失败），服务端不动现有社团。
        let unknown = Batch::from_value_checked(batch(json!({}))).unwrap();
        assert_eq!(unknown.guild, None);
    }

    #[test]
    fn old_recorder_without_media_fields_is_still_accepted() {
        let parsed = Batch::from_value_checked(batch(json!({}))).unwrap();
        assert_eq!(parsed.cover_url, None);
        assert_eq!(parsed.avatar_url, None);
        assert_eq!(parsed.guild, None);
    }

    #[test]
    fn rejects_protocol_version_newer_than_server() {
        let error = Batch::from_value_checked(batch(json!({
            "protocol_version": PROTOCOL_VERSION + 1,
        })))
        .unwrap_err();
        assert!(error.contains("upgrade the recorder"), "{error}");
    }

    #[test]
    fn rejects_credential_fields() {
        for key in ["cookie", "SESSDATA", "bili_jct", "Authorization"] {
            let error = Batch::from_value_checked(batch(json!({ key: "secret" }))).unwrap_err();
            assert!(error.contains("credentials"), "{key}: {error}");
        }
    }

    #[test]
    fn rejects_credentials_nested_in_events() {
        let mut payload = batch(json!({}));
        payload["events"][0]["cookie"] = json!("secret");
        let error = Batch::from_value_checked(payload).unwrap_err();
        assert!(error.contains("credentials"), "{error}");
    }

    #[test]
    fn keeps_legitimate_token_field() {
        // `token` 是红包/奖品事件的合法字段，不能被当成凭据拦截。
        let mut payload = batch(json!({}));
        payload["events"][0]["token"] = json!("red-envelope-token");
        assert!(Batch::from_value_checked(payload).is_ok());
    }
}
