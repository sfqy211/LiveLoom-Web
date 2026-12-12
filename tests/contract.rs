//! 跨仓契约校验：网页端发布的事件必须与客户端 `danmaku-received` 逐字节一致。
//!
//! 期望值由 `danmaku_kit::protocol::parse_danmaku_events` 对同一份原始 payload
//! 序列化得到。DeskRadio 把同一个 `DanmakuEvent` 直接 `emit` 给前端，
//! LiveLoom Web 的 Recorder 也把同一个类型放进归档并原样发布——任何一侧改了
//! 字段名、时间单位或解析逻辑，这个测试都会失败。

use danmaku_kit::protocol::parse_danmaku_events;
use serde_json::json;

/// 客户端与网页端共享的事件形状。
const GOLDEN: &str = concat!(
    r#"{"id":"7300000000001","roomId":1001,"type":"danmaku","username":"测试观众","#,
    r#""content":"第一条弹幕","timestamp":1800000061,"avatar":null,"medal":null,"#,
    r#""wealthLevel":null,"uid":9001,"color":16777215,"guardLevel":0,"isAdmin":true,"#,
    r#""dmType":0,"price":null,"giftName":null,"count":null,"backgroundColor":null,"#,
    r#""backgroundBottomColor":null,"backgroundPriceColor":null,"messageFontColor":null,"#,
    r#""backgroundImage":null,"emots":null,"emoticonOptions":{},"replyUid":null,"#,
    r#""replyUsername":null,"sendType":0,"userType":1}"#
);

#[test]
fn archive_events_match_client_event_shape() {
    let command = json!({
        "cmd": "DANMU_MSG",
        "info": [
            [0, 1, 25, 16777215, 1_800_000_061_234i64, 7_300_000_000_001i64, 0, "",
             0, 0, 0, "", 0, {}, {}],
            "第一条弹幕",
            [9001, "测试观众", 1, 0, 0, 10000, 1, ""]
        ]
    });
    let events = parse_danmaku_events(&command, 1001);
    assert_eq!(events.len(), 1);
    let serialized = serde_json::to_string(&events[0]).unwrap();
    assert_eq!(serialized, GOLDEN);
}

/// 时间单位是共享契约里最容易漂移的一处：事件里是秒，归档排序用毫秒。
#[test]
fn event_timestamp_is_unix_seconds() {
    let command = json!({
        "cmd": "DANMU_MSG",
        "info": [
            [0, 1, 25, 16777215, 1_800_000_061_234i64, 7_300_000_000_001i64, 0, "",
             0, 0, 0, "", 0, {}, {}],
            "第一条弹幕",
            [9001, "测试观众"]
        ]
    });
    let event = &parse_danmaku_events(&command, 1001)[0];
    assert_eq!(event.timestamp, 1_800_000_061);
    assert_eq!(
        danmaku_kit::timeline::secs_to_millis(event.timestamp as i64),
        Some(1_800_000_061_000)
    );
}
