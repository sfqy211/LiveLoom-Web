---
title: Rust API
sidebar_position: 1
---

`danmaku-kit` 是不依赖 Tauri、数据库或网络运行时的共享 crate。HTTP/WebSocket 生命周期、凭据存储和事件广播由调用方承接。

## 事件模型

```rust
use danmaku_kit::{DanmakuEvent, Medal};

let event: DanmakuEvent = /* 解析结果 */;
println!("{} {} {}", event.room_id, event.username, event.content);
```

`DanmakuEvent` 保留客户端现有的 Serde 字段、事件名称与金额语义。消息时间统一为 Unix **秒**；`id` 在同一房间内用于列表 key 与去重。

## 协议解析

- `protocol::{PacketHeader, ParsedPacket}`、`HEADER_SIZE`、`OP_*`：Bilibili 二进制包头与解包结果。
- `protocol::{auth_packet, heartbeat_packet, make_packet, decode_packets}`：封包、解包与 Brotli / Zlib 压缩载荷。
- `protocol::{parse_danmaku_command, parse_danmaku_events}`：命令转事件；`SEND_GIFT_V2` 可产生多件礼物。
- `protocol::parse_live_status`：调用方完成房间筛选后构造开播 / 下播系统事件。

覆盖命令：`DANMU_MSG`、`SEND_GIFT`、`SEND_GIFT_V2`、`INTERACT_WORD`、`INTERACT_WORD_V2`、普通与日语 SC、`GUARD_BUY`、`LIVE`、`PREPARING` 及点赞命令。

## 直播流与关键帧

```rust
use danmaku_kit::live::{
    parse_room_play_info, parse_room_keyframe, room_play_info_params,
};

let params = room_play_info_params(123, true);
let stream = parse_room_play_info(&response)?;
let keyframe = parse_room_keyframe(&room_info)?;
```

- `room_play_info_params` 构造 `getRoomPlayInfo` 查询参数；`only_audio` 用于纯音频。
- `parse_room_play_info` 解析 `playurl_info` 并拼出完整 CDN URL。
- `parse_room_keyframe` 解析房间关键帧与开播状态。
- `keyframe_captured_at` 从关键帧文件名还原北京时间生成时刻。

## 构建与测试

```sh
cargo check --workspace --locked
cargo build --workspace --locked
cargo test --workspace --locked
```

## 约束

- 不引入 Tauri、数据库或全局状态。
- 新增字段必须保持 Serde 兼容；事件时间单位变更需要同步两个消费方。
- 解析行为以现有测试样本为准，新增样本放入 `crates/danmaku-kit/tests/`。
