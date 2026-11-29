---
title: 共享契约
sidebar_position: 4
---

LiveLoom 与 LiveLoom Recorder 之间需要稳定的摄入、任务与结果契约。当前阶段先占位，等录制与数据架构定稿后在此补齐。

## 计划中的契约

### 场次标识

```text
session_id = uuidv5(namespace, f"{room_id}:{live_start_ms}")
```

- `live_start_ms` 来自 `LIVE` 或 `get_info` 的开播时间。
- 同一场直播被多个节点录制时落到同一个 `session_id`。
- 断线重连但未下播仍是同一场；再次开播生成新场次。

### 事件信封

```json
{
  "batchId": "uuid",
  "sessionId": "uuid",
  "sourceId": "node-id",
  "schemaVersion": 1,
  "events": []
}
```

- `event_id` 在同一场次内唯一；服务端按 `(session_id, event_id)` 幂等写入。
- 上传使用 zstd 压缩，批次大小与重试策略由 Recorder 侧控制。

### 分析结果

```json
{
  "windowStartMs": 0,
  "windowEndMs": 60000,
  "activity": "sing",
  "confidence": 0.82,
  "evidence": {
    "frameIds": [],
    "transcriptRange": [0, 60000]
  }
}
```

## 待定

- 多源去重与缺口检测的字段。
- 音频 / 帧的对象存储路径与保留策略。
- 任务租约、心跳与能力上报。
- 分析结果的版本与人工修正。

契约定稿前，不要在两个应用里各自定义同名 DTO。
