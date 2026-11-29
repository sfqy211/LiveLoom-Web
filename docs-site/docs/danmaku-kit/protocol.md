---
title: 协议与事件模型
sidebar_position: 3
---

本页概述 Bilibili 直播弹幕的二进制协议与 `DanmakuEvent` 事件模型。字段细节以 `crates/danmaku-kit/src/protocol.rs` 和测试样本为准。

## 二进制封包

每个包由 16 字节包头与载荷组成：

| 偏移 | 长度 | 字段 |
| --- | --- | --- |
| 0 | 4 | 包总长度 |
| 4 | 2 | 包头长度 |
| 6 | 2 | 协议版本 |
| 8 | 4 | 操作码 `OP_*` |
| 12 | 4 | 序列号 |

- `OP_HEARTBEAT` / `OP_HEARTBEAT_REPLY`：心跳与人气值。
- `OP_SEND_MSG`：普通 JSON 消息。
- `OP_AUTH` / `OP_AUTH_REPLY`：认证。
- 压缩版本使用 Brotli 或 Zlib；`decode_packets` 会递归解包。

## 命令到事件

`parse_danmaku_events(command, room_id)` 把单条命令解析为零到多个 `DanmakuEvent`：

| 命令 | 事件类型 |
| --- | --- |
| `DANMU_MSG` | `danmaku` |
| `SEND_GIFT` / `SEND_GIFT_V2` | `gift` |
| `SUPER_CHAT_MESSAGE` / `_JPN` | `superChat` |
| `GUARD_BUY` | `guard` |
| `INTERACT_WORD` / `_V2` | `entry` |
| `LIKE_INFO_V3_CLICK` | `like` |
| `LIVE` | `live` |
| `PREPARING` | `preparing` |

## 事件字段

`DanmakuEvent` 使用 `serde(rename_all = "camelCase")`：

- 公共：`id`、`roomId`、`type`、`username`、`content`、`timestamp`（Unix 秒）、`uid`、`avatar`、`medal`、`wealthLevel`、`guardLevel`、`isAdmin`。
- 醒目留言：`price`、`contentTrans`、`backgroundColor`、`backgroundPriceColor`、`messageFontColor`。
- 礼物：`giftName`、`count`、`price`。
- 回复与高能榜：`replyUid`、`replyUsername`、`contributionRank`。
- 气泡：`bubbleColor`（Android `#AARRGGBB` 三段配色）。

## 去重与时间

- 普通弹幕 `id` 优先使用 B 站消息 ID；礼物优先 `tid` / `rnd`；SC 使用 `data.id`。
- `SEND_GIFT_V2` 的 `id` 目前为随机 UUID，网站侧做跨节点去重时需要自行生成稳定键。
- 各命令原始时间单位不同（弹幕毫秒、礼物 / SC 秒），解析时统一归一化为 Unix 秒。

## 变更约束

- 新增字段使用 `Option` 并保持 `skip_serializing_if`；不要改变已有字段含义。
- 时间单位、金额单位、事件类型名称的变更需要同步 DeskRadio、LiveLoom 与 LiveLoom Recorder。
- 协议样本与回归测试放在 `crates/danmaku-kit/tests/`。
