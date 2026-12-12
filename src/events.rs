//! 事件归类。
//!
//! `category` 是归档里的派生列，供网页端按栏目过滤：聊天、礼物、活动。
//! 规则的唯一事实来源是 DanmakuKit 的 `@danmaku-kit/ui`（`eventCategory`），
//! 这里逐项对齐，改动任何一侧都要同步另一侧。

/// 聊天栏：弹幕正文与系统行。
pub const CATEGORY_CHAT: &str = "chat";
/// 礼物栏：礼物、舰长、醒目留言、红包、抽奖。
pub const CATEGORY_GIFT: &str = "gift";
/// 活动栏：进场、点赞、房间状态、房管变更等。
pub const CATEGORY_ACTIVITY: &str = "activity";

/// 礼物类事件类型。
const GIFT_EVENTS: [&str; 9] = [
    "gift",
    "guard",
    "superChat",
    "superChatDelete",
    "redEnvelopeStart",
    "redEnvelopeResult",
    "lotteryStart",
    "lotteryResult",
    "mvp",
];

/// 活动类事件类型。
const ACTIVITY_EVENTS: [&str; 14] = [
    "entry",
    "entryEffect",
    "like",
    "likes",
    "userBlock",
    "roomMeta",
    "roomMuteOn",
    "roomMuteOff",
    "watched",
    "online",
    "onlineRank",
    "modAssign",
    "modRevoke",
    "modList",
];

/// 事件归类，与 `@danmaku-kit/ui` 的 `eventCategory` 保持一致。
///
/// 未识别的类型按 `chat` 处理：正文栏是兜底栏目，未知事件至少不会丢。
pub fn category_of(event_type: &str) -> &'static str {
    if GIFT_EVENTS.contains(&event_type) {
        CATEGORY_GIFT
    } else if ACTIVITY_EVENTS.contains(&event_type) {
        CATEGORY_ACTIVITY
    } else {
        CATEGORY_CHAT
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_gift_events() {
        for event_type in [
            "gift",
            "guard",
            "superChat",
            "superChatDelete",
            "redEnvelopeStart",
            "redEnvelopeResult",
            "lotteryStart",
            "lotteryResult",
            "mvp",
        ] {
            assert_eq!(category_of(event_type), CATEGORY_GIFT, "{event_type}");
        }
    }

    #[test]
    fn classifies_activity_events() {
        for event_type in [
            "entry",
            "entryEffect",
            "like",
            "likes",
            "userBlock",
            "roomMeta",
            "roomMuteOn",
            "roomMuteOff",
            "watched",
            "online",
            "onlineRank",
            "modAssign",
            "modRevoke",
            "modList",
        ] {
            assert_eq!(category_of(event_type), CATEGORY_ACTIVITY, "{event_type}");
        }
    }

    #[test]
    fn classifies_chat_events() {
        for event_type in [
            "danmaku",
            "effectMessage",
            "notice",
            "recall",
            "live",
            "preparing",
            "liveWarning",
            "liveCutoff",
            "roomName",
            "system",
        ] {
            assert_eq!(category_of(event_type), CATEGORY_CHAT, "{event_type}");
        }
    }

    #[test]
    fn unknown_types_fall_back_to_chat() {
        assert_eq!(category_of("someFutureEvent"), CATEGORY_CHAT);
        assert_eq!(category_of(""), CATEGORY_CHAT);
    }
}
