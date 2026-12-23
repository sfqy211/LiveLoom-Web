use crate::ApiError;
use danmaku_kit::timeline as kit;
use liveloom_contract::Batch;
use std::collections::HashMap;

fn decimal_id(value: &str) -> bool {
    !value.starts_with('0')
        && !value.is_empty()
        && value.len() <= 20
        && value.bytes().all(|c| c.is_ascii_digit())
        && value.parse::<u64>().is_ok()
}

fn bounded_text(value: &str, max: usize) -> bool {
    !value.trim().is_empty() && value.len() <= max && !value.contains('\0')
}

/// 封面/头像地址：只接受 http(s)，限制长度并挡掉控制字符。
/// 写进 `<img src>` 的值必须在入口就做协议校验。
fn valid_media_url(value: Option<&String>) -> bool {
    match value {
        None => true,
        Some(url) => {
            (url.starts_with("https://") || url.starts_with("http://"))
                && url.len() <= 2048
                && !url.chars().any(char::is_control)
        }
    }
}

/// 公会名是人类可读标签：限制长度、挡控制字符，空白视为没填（None）。
fn valid_guild(value: &str) -> bool {
    let trimmed = value.trim();
    !trimmed.is_empty() && trimmed.chars().count() <= 60 && !trimmed.chars().any(char::is_control)
}

/// B 站可能同时下发醒目留言的原文和翻译帧。只在比较时忽略显示字段，
/// 原始批次、归档正文、作者、金额和时间仍按原值保留。
pub(crate) fn comparison_payload(mut payload: serde_json::Value) -> serde_json::Value {
    if payload["type"] == "superChat" && payload["scId"].as_u64().is_some_and(|id| id > 0) {
        if let Some(fields) = payload.as_object_mut() {
            // 翻译帧会省略值为 0 的标记，非零的审核状态仍须一致。
            for name in ["transMark", "isAudited"] {
                if fields.get(name).and_then(serde_json::Value::as_u64) == Some(0) {
                    fields.remove(name);
                }
            }
            for name in ["contentTrans", "messageFontColor", "duration", "token"] {
                fields.remove(name);
            }
        }
    }
    payload
}

pub(crate) fn validate(batch: &Batch) -> Result<(), ApiError> {
    if !decimal_id(&batch.streamer_uid) || !decimal_id(&batch.room_id) {
        return Err(ApiError::invalid("invalid streamer_uid or room_id"));
    }
    if !bounded_text(&batch.streamer_name, 512) || !bounded_text(&batch.title, 2048) {
        return Err(ApiError::invalid("invalid streamer_name or title"));
    }
    if !valid_media_url(batch.cover_url.as_ref()) || !valid_media_url(batch.avatar_url.as_ref()) {
        return Err(ApiError::invalid("invalid cover_url or avatar_url"));
    }
    if batch
        .guild
        .as_ref()
        .and_then(|value| value.as_deref())
        .is_some_and(|guild| !valid_guild(guild))
    {
        return Err(ApiError::invalid("invalid guild"));
    }
    if !kit::is_valid_unix_millis(batch.live_start_ms) {
        return Err(ApiError::invalid("live_start_ms must be Unix milliseconds"));
    }
    if batch.events.is_empty() {
        return Err(ApiError::invalid("batch has no events"));
    }
    let mut by_id = HashMap::new();
    for event in &batch.events {
        // 事件时间来自共享契约，单位是秒；落库前统一换成毫秒。
        let event_ts_ms = kit::secs_to_millis(event.timestamp as i64)
            .ok_or_else(|| ApiError::invalid("event timestamp out of range"))?;
        if !bounded_text(&event.id, 512)
            || !bounded_text(&event.content, 131072)
            || event_ts_ms < batch.live_start_ms
        {
            return Err(ApiError::invalid("invalid event"));
        }
        if let Some(previous) = by_id.insert(&event.id, event) {
            if comparison_payload(serde_json::to_value(previous)?)
                != comparison_payload(serde_json::to_value(event)?)
            {
                return Err(ApiError::conflict("message_id has conflicting content"));
            }
        }
    }
    Ok(())
}

/// 事件时间（Unix 秒）→ 归档用的 Unix 毫秒。
pub(crate) fn event_millis(timestamp: u64) -> Result<i64, ApiError> {
    kit::secs_to_millis(timestamp as i64)
        .ok_or_else(|| ApiError::invalid("event timestamp out of range"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use danmaku_kit::DanmakuEvent;
    use liveloom_contract::session_id;
    use serde_json::json;

    const START: i64 = 1_800_000_000_000;

    fn event(id: &str, timestamp: u64) -> DanmakuEvent {
        serde_json::from_value(json!({
            "id": id, "roomId": 100, "type": "danmaku", "username": "观众",
            "content": "正文", "timestamp": timestamp, "avatar": null, "medal": null,
            "wealthLevel": null, "uid": 42, "color": 16777215, "guardLevel": 0,
            "isAdmin": false, "dmType": 0, "price": null, "giftName": null, "count": null,
            "backgroundColor": null, "backgroundBottomColor": null,
            "backgroundPriceColor": null, "messageFontColor": null,
            "backgroundImage": null, "emots": null, "emoticonOptions": null,
            "replyUid": null, "replyUsername": null,
        }))
        .unwrap()
    }

    fn batch(events: Vec<DanmakuEvent>) -> Batch {
        Batch {
            protocol_version: liveloom_contract::PROTOCOL_VERSION,
            batch_id: uuid::Uuid::new_v4(),
            streamer_uid: "42".into(),
            room_id: "100".into(),
            streamer_name: "主播".into(),
            title: "标题".into(),
            cover_url: None,
            avatar_url: None,
            guild: None,
            live_start_ms: START,
            events,
            summary: liveloom_contract::SessionSummary::default(),
        }
    }

    #[test]
    fn accepts_events_at_or_after_the_live_start() {
        assert!(validate(&batch(vec![event("a", 1_800_000_001)])).is_ok());
    }

    #[test]
    fn rejects_events_before_the_live_start() {
        let error = validate(&batch(vec![event("a", 1_799_999_999)])).unwrap_err();
        assert_eq!(error.1, "invalid event");
    }

    #[test]
    fn rejects_conflicting_content_for_one_id() {
        let mut second = event("a", 1_800_000_001);
        second.content = "另一个正文".into();
        let error = validate(&batch(vec![event("a", 1_800_000_001), second])).unwrap_err();
        assert_eq!(error.1, "message_id has conflicting content");
    }

    #[test]
    fn accepts_duplicate_identical_events() {
        assert!(validate(&batch(vec![
            event("a", 1_800_000_001),
            event("a", 1_800_000_001)
        ]))
        .is_ok());
    }

    /// 同一 dmid 在两个节点上必然带同一个 B 站时间；时间不同说明 payload 被改过，
    /// 属于冲突而不是重复。
    #[test]
    fn rejects_same_id_with_a_different_timestamp() {
        let error = validate(&batch(vec![
            event("a", 1_800_000_001),
            event("a", 1_800_000_002),
        ]))
        .unwrap_err();
        assert_eq!(error.1, "message_id has conflicting content");
    }

    #[test]
    fn rejects_empty_batches() {
        assert_eq!(
            validate(&batch(vec![])).unwrap_err().1,
            "batch has no events"
        );
    }

    #[test]
    fn validates_media_urls_and_allows_missing() {
        let mut with_media = batch(vec![event("a", 1_800_000_001)]);
        with_media.cover_url = Some("https://example.com/cover.jpg".into());
        with_media.avatar_url = Some("https://example.com/avatar.jpg".into());
        assert!(validate(&with_media).is_ok());

        let mut javascript = batch(vec![event("a", 1_800_000_001)]);
        javascript.cover_url = Some("javascript:alert(1)".into());
        assert_eq!(
            validate(&javascript).unwrap_err().1,
            "invalid cover_url or avatar_url"
        );

        let mut control = batch(vec![event("a", 1_800_000_001)]);
        control.avatar_url = Some("https://example.com/a\n.jpg".into());
        assert_eq!(
            validate(&control).unwrap_err().1,
            "invalid cover_url or avatar_url"
        );
    }

    #[test]
    fn validates_guild_label() {
        let mut with_guild = batch(vec![event("a", 1_800_000_001)]);
        with_guild.guild = Some(Some("八木百货".into()));
        assert!(validate(&with_guild).is_ok());

        // 显式 null 是合法的：查到了、该主播没有公会。
        let mut no_guild = batch(vec![event("a", 1_800_000_001)]);
        no_guild.guild = Some(None);
        assert!(validate(&no_guild).is_ok());

        let mut blank = batch(vec![event("a", 1_800_000_001)]);
        blank.guild = Some(Some("   ".into()));
        assert_eq!(validate(&blank).unwrap_err().1, "invalid guild");

        let mut control = batch(vec![event("a", 1_800_000_001)]);
        control.guild = Some(Some("坏\n名字".into()));
        assert_eq!(validate(&control).unwrap_err().1, "invalid guild");

        let mut long = batch(vec![event("a", 1_800_000_001)]);
        long.guild = Some(Some("x".repeat(61)));
        assert_eq!(validate(&long).unwrap_err().1, "invalid guild");
    }

    #[test]
    fn session_id_is_stable_for_the_same_anchor() {
        assert_eq!(
            session_id("42", START, 0),
            session_id("42", START, 0),
            "同一主播同一开播时间的场次 ID 必须稳定"
        );
        assert_ne!(session_id("42", START, 0), session_id("42", START + 1, 0));
    }
}
