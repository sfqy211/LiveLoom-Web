---
title: API 参考
sidebar_position: 5
---

# API 参考

全部接口由 ASP.NET Core Controller 提供，默认返回 JSON。日期/时间在业务接口里统一用 **Unix 毫秒**（个别历史接口保留秒级，前端会归一）；字段命名以各 Controller 实际序列化为准，DTO 大量使用 snake_case，匿名对象使用 camelCase。

## 约定与鉴权

### 公开接口

`/api/health`、`/api/recorders/status`、`/api/sessions`、`/api/summary`、`/api/danmaku`、`/api/song-requests`、`/api/streamers`、`/api/vups`、`/api/vup/{uid}`、`/api/changelog` 不需要鉴权，且服务端启用了 `AllowAll` CORS。

### 管理端

`/api/admin/*` 由 `AdminAuthAttribute` 校验：

```http
Authorization: Bearer <ADMIN_TOKEN>
```

或：

```text
?token=<ADMIN_TOKEN>
```

`Authorization` 里的 `Bearer ` 前缀可选（后端会先去掉再比较）。`OPTIONS` 直接放行。`ADMIN_TOKEN` 未配置时返回 500；token 不匹配返回 401。

前端同源请求会同时带 `Authorization: <token>` 和 `?token=`；跨域请求只带 query token。

### 采集端

`/api/ingest/*`、`/api/v2/account/*`、`/api/v2/streamer-status` 由 `IngestAuthAttribute` 校验，接受三种传法：

```text
X-Node-Token: <节点 Token>
Token: <节点 Token>
?token=<节点 Token>
```

服务端只存 Token 的 SHA256，校验时比对 `ingest_nodes.token_hash` 且 `is_enabled = true`。校验通过后把 `node_id` 写入 `HttpContext.Items`。

### 错误格式

常见状态码：

| 状态码 | 含义 |
| --- | --- |
| 400 | 参数缺失/格式错误（如 `Missing roomId`、`batch too large`） |
| 401 | token 缺失或错误 |
| 404 | 资源不存在（场次、房间、账号、日志文件） |
| 409 | 采集节点 `nodeId` 重复 |
| 500 | 服务端异常；`ADMIN_TOKEN` 未配置也返回 500 |

错误体通常是 `{ "error": "..." }` 或 `{ "message": "..." }`，以具体接口为准。

---

## 公开查询

### `GET /api/health`

容器健康检查用。

```json
{ "status": "healthy", "timestamp": 1790000000 }
```

`timestamp` 是 Unix **秒**。

### `GET /api/recorders/status`

返回当前本机录制实例列表。

```json
{
  "status": "success",
  "processes": [
    {
      "uid": "1104048496",
      "room_id": 22642754,
      "name": "danmu-1104048496",
      "status": "online",
      "id": 123,
      "uptime": "42m",
      "start_time": 1790000000000,
      "live_status": 1,
      "live_start_time": 1789990000000,
      "account_uid": 123456
    }
  ]
}
```

- `status`：任一实例 `errored` 时为 `error`，否则 `success`。
- `id` 是接收任务的 `Task.Id`，不是 OS 进程号。
- 实际上报采集节点不在这里，见 `/api/admin/ingest-uploads`。

### `GET /api/sessions`

查询场次列表。

| 参数 | 说明 |
| --- | --- |
| `userName` | 主播名精确匹配 |
| `roomId` | 房间号；会先解析真实房间号，同时匹配短号/长号 |
| `startTime` | 起始时间（Unix ms），过滤 `start_time >=` |
| `endTime` | 结束时间（Unix ms），过滤 `end_time <=` |

返回数组（按 `start_time` 倒序），元素字段：

```text
id, uid, roomId, title, userName, startTime, endTime, nodeId, liveStartTime, providerNodes
```

服务端会按 `(uid, roomId, startTime)` 分组去重，保留 `endTime` 最大、再按 id 最大的一条。响应头带 `Cache-Control: public, max-age=60, s-maxage=60`。

### `GET /api/sessions/total`

参数同上（`userName`、`roomId`），返回去重后的场次总数：

```json
{ "total": 128 }
```

### `GET /api/summary?id={sessionId}`

返回 `sessions` 行原样（camelCase）：

```json
{
  "id": 42,
  "roomId": "22642754",
  "uid": "1104048496",
  "title": "…",
  "userName": "…",
  "startTime": 1790000000000,
  "endTime": 1790003600000,
  "filePath": "sqlite:1104048496/2026-11-29 20-30-00.db",
  "summaryJson": "…",
  "giftSummaryJson": "…",
  "createdAt": "2026-11-29 20:30:01",
  "nodeId": null,
  "liveStartTime": 1790000000000,
  "providerNodes": null
}
```

`summaryJson` / `giftSummaryJson` 是字符串，需要前端二次 `JSON.parse`。不存在返回 404。

### `GET /api/danmaku`

分页读取场次弹幕。

| 参数 | 默认 | 说明 |
| --- | --- | --- |
| `id` | 必填 | 场次 ID |
| `page` | 1 | 页码 |
| `pageSize` | 200 | 每页条数；前端也会用 100 |
| `excludeAvatar` | false | 不返回 `face` |
| `excludeWealthLevel` | false | 不返回 `ulLevel` / `wealthLevel` |
| `excludeFanMedal` | false | 不返回粉丝牌字段 |

响应：

```json
{
  "total": 12345,
  "list": [
    {
      "time": 12.3,
      "timestamp": 1790000012300,
      "sender": "用户",
      "uid": "123",
      "text": "…",
      "textJpn": null,
      "isSC": false,
      "type": "comment",
      "rawCommand": "DANMU_MSG",
      "name": null,
      "count": 1,
      "price": null,
      "isPriceTotal": false,
      "guardLevel": 0,
      "medalLevel": 12,
      "medalName": "…",
      "medalAnchor": "…",
      "medalRoomId": 22642754,
      "medalGuardLevel": 3,
      "medalIsLight": true,
      "medalAnchorUid": 1104048496,
      "ulLevel": 20,
      "wealthLevel": 30,
      "coinType": null,
      "totalCoin": null,
      "duration": null,
      "face": "https://…",
      "emots": null,
      "dmType": 0,
      "id": "1790000012300-123"
    }
  ],
  "page": 1,
  "pageSize": 200,
  "totalPages": 62
}
```

- `time` 是相对场次开始的秒数。
- 直播中的场次从 Redis 读；已结束场次从 SQLite 读；`ingest:` 过渡态按 `(uid, startTime)` 推导 SQLite 文件名。
- 旧 JSONL/XML 路径返回空列表（`total=0`）。
- `type` 对外会把内部的 `gift` 归一成 `give_gift`；`gift_combo` 仅历史数据会出现。

### `GET /api/song-requests`

查询点歌记录。`roomId` 和 `id` 二选一，必须提供一个。

| 参数 | 说明 |
| --- | --- |
| `roomId` | 按房间查，返回时 join 场次标题/开始时间 |
| `id` | 按场次 ID 查 |
| `page` / `pageSize` | 默认 1 / 20 |
| `search` | 匹配歌名、点歌人、歌手 |

```json
{
  "list": [
    {
      "id": 1,
      "userName": "…",
      "uid": "…",
      "songName": "…",
      "singer": null,
      "createdAt": 1790000000000,
      "session_title": "…",
      "session_start_time": 1790000000000
    }
  ],
  "total": 1,
  "page": 1,
  "pageSize": 20
}
```

按 `id` 查询时不 join 场次，`list` 不含 `session_title` / `session_start_time`。

### `GET /api/streamers`

从 `sessions` 聚合主播，返回：

```json
[{ "user_name": "…", "uid": "…", "room_id": "…" }]
```

### `GET /api/vups`

返回 `rooms` 表 + 实时 `isLiving`：

```json
[
  {
    "id": 1,
    "uid": "1104048496",
    "name": "桃几OvO",
    "roomId": 22642754,
    "autoRecord": 1,
    "hasMonitor": true,
    "playlistUrl": "https://…",
    "followers": 68481,
    "guardNum": 201,
    "videoCount": 94,
    "lastLiveTime": 1781701850000,
    "isLiving": true
  }
]
```

开播状态优先取本机录制实例，其次取 `LiveStatusService` 缓存。

### `GET /api/vup/{uid}`

按主播 UID 返回单个对象，字段同上；不存在返回 404。

### `GET /api/changelog`

返回更新日志数组，按日期倒序：

```json
[
  { "id": 1, "version": "v2.8", "date": "2026-05-11T00:00:00", "content": "…", "createdAt": "…" }
]
```

### `POST /api/analyze`

当前是 mock 分析接口：等待 2 秒后返回固定 Markdown 字符串 `{ "analysis": "..." }`，**没有接入真实 AI 模型**。请求体需含 `id`。

---

## 管理端

以下全部以 `/api/admin` 为前缀，均需 admin token。

### 健康检查

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/health-check` | 返回最近一次巡检报告 |

```json
{
  "checkedAt": "2026-11-29T12:00:00Z",
  "recorderCount": 3,
  "healthyCount": 3,
  "staleHeartbeats": [{ "uid": "…", "roomId": 123, "reason": "stale", "ageSeconds": 30.2 }],
  "driftIssues": [{ "uid": "…", "roomId": 123, "reason": "live_status_drift", "ageSeconds": null }]
}
```

`reason` 可能是 `missing` / `invalid` / `stale`（心跳）或 `live_status_drift`（录制器在线但缓存显示下播）。

### 房间

| 方法 | 路径 | 请求体/参数 | 说明 |
| --- | --- | --- | --- |
| GET | `/rooms` | — | 房间列表 + 进程/开播/录制开始/账号 |
| POST | `/rooms` | `{ uid, name, remark?, playlistUrl? }` | 按 UID 解析真实房间并立即开始录制；`name` 是 DTO 的必填字段，但控制器会忽略它，使用 B 站返回的主播名 |
| PUT | `/rooms/{id}` | `{ remark?, playlistUrl? }` | 只更新备注/歌单 |
| DELETE | `/rooms/{id}` | — | 先停录制，再删配置 |
| POST | `/rooms/{id}/restart` | — | 停止→等 1 秒→启动 |
| POST | `/rooms/{id}/toggle-monitor` | `{ autoRecord: true/false }` | 开关自动录制并立即启停 |
| POST | `/process/start` | `{ roomId }` | 启动指定房间录制器 |
| POST | `/process/stop` | `{ roomId }` | 停止指定房间录制器 |

`GET /rooms` 返回 `AdminRoomListItemDto`：

```text
id, room_id, name, uid, auto_record,
process_status, process_uptime, process_start_time,
recording_start_time, live_status, live_start_time,
pid, account_uid, remark, playlist_url
```

`process_status`：`monitoring`（自动录制但无实例）/ `online` / `offline` / `reconnecting` / `stopped` / `errored`。

### 场次

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/sessions` | 分页：`page`、`pageSize`、`search`、`userName`、`roomId` |
| POST | `/sessions` | 手工新增场次 |
| PUT | `/sessions/{id}` | 修改场次元数据 |
| DELETE | `/sessions/{id}` | 删除场次 + 关联点歌 + `sqlite:` 文件 |
| POST | `/sessions/upload-xml` | `multipart/form-data`，字段 `file`；导入为 SQLite 场次 |
| POST | `/sessions/{id}/replace-xml` | `multipart/form-data`，字段 `file`；替换现有场次文件 |
| POST | `/sessions/recalculate` | `{ sessionIds: [1,2] }`，批量重算统计 |

- 上传限制 512MB，只接受 `.xml`。
- `recalculate` 只处理 `sqlite:` 场次；`redis:` 进行中场次计入 `skippedIds`。
- 返回 `successCount`、`skippedCount`、`failedCount` 及对应 id 数组。

### 点歌

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/song-requests` | 分页：`page`、`pageSize`、`search`、`sessionId`、`roomId`、`userName` |
| POST | `/song-requests` | 新增 |
| PUT | `/song-requests/{id}` | 修改 |
| DELETE | `/song-requests/{id}` | 删除 |

请求体字段：`sessionId`、`roomId`、`userName`、`uid`、`songName`、`singer`、`createdAt`。

### B 站账号

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/bili-accounts` | 列表：`uid`、`name`、`expiresAt`、`isActive`、`isEnabled`、`createdAt` |
| GET | `/bili-accounts/diagnose` | 诊断：Cookie 长度、`SESSDATA` 是否存在、nav 校验；可选 `testRoomId` 实测弹幕 conf |
| POST | `/bili-accounts/import-cookie` | `{ uid, cookie }` |
| POST | `/bili-accounts/qrcode` | 开始 TV 扫码，返回 `{ url, id }` |
| GET | `/bili-accounts/qrcode/poll?id=` | `{ status, failReason?, uid? }`；`status` = `scan` / `completed` / `error` |
| POST | `/bili-accounts/qrcode/cancel` | `{ id }` |
| POST | `/bili-accounts/{uid}/activate` | 设为全局默认账号 |
| POST | `/bili-accounts/{uid}/toggle-enabled` | `{ isEnabled }` |
| POST | `/bili-accounts/{uid}/refresh-info` | 刷新昵称/头像 |
| POST | `/bili-accounts/{uid}/refresh-auth` | OAuth 刷新 access/refresh token |
| DELETE | `/bili-accounts/{uid}` | 删除账号 |
| GET | `/bili-accounts/assignments` | 当前房间→账号分配（只含 online/reconnecting 房间） |
| POST | `/bili-accounts/{targetUid}/reassign/{roomUid}` | 手动改派房间 |

`assignments` 元素：

```text
room_uid, room_id, room_name, account_uid, is_recording
```

手改派会把原账号标记失败 10 分钟，防止马上又被分回去。

### 采集节点

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/ingest-nodes` | 节点列表（不含 Token） |
| POST | `/ingest-nodes` | `{ nodeId, name? }`；返回一次性明文 `token` |
| POST | `/ingest-nodes/{id}/toggle` | `{ isEnabled }` |
| DELETE | `/ingest-nodes/{id}` | 删除；该节点上报立即失效 |
| GET | `/ingest-uploads` | 活跃上报：`{ sessions, runtimeNodes }` |

`POST /ingest-nodes` 的 `nodeId` 重复返回 409。Token 是 32 字节随机数做 base64url，明文只返回一次，库中只存 SHA256。

`GET /ingest-uploads` 的 `sessions` 是 HTTP 上报节点，`runtimeNodes` 是 danmakus WS 节点（含 `holdingRooms`、`connectedRooms`、`capacity`、`activeUploads`）。

### 更新日志

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/changelog` | 管理端完整列表 |
| POST | `/changelog` | `{ version, date, content }` |
| PUT | `/changelog/{id}` | 同上 |
| DELETE | `/changelog/{id}` | 删除 |

### 日志

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/logs/files` | `[{ name, size, lastModified }]`，按文件名倒序 |
| GET | `/logs/content?file=&tail=500` | `{ content, file, size, lines }`；不传 `file` 取最新 |
| GET | `/logs/download?file=` | `text/plain` 附件 |

日志目录是 `AppContext.BaseDirectory/logs`，Serilog 按天滚动，保留 30 天。`file` 会做路径穿越校验。

### 运维

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/init-db` | `EnsureCreated`；不执行种子 |
| POST | `/scan` | 占位接口，返回"扫描任务已在后台启动"，当前没有实际扫描逻辑 |

---

## 采集端（HTTP）

前缀 `/api/ingest`，全部需要节点 Token。这是自研/脚本采集端的原生接口；danmakus-core 走下面的 WebSocket 兼容层。

### `POST /api/ingest/session/start`

```json
{
  "uid": "1104048496",
  "roomId": 22642754,
  "title": "直播标题",
  "userName": "主播名",
  "liveStartTime": 1790000000000
}
```

返回：

```json
{ "sessionId": 42, "serverTime": 1790000000123 }
```

- `uid` 必填。
- 按 `(uid, liveStartTime)` 复用已有场次；复用时会清 `EndTime`、修正 `FilePath`、必要时补 `LiveStartTime`。
- 新建场次直接写 `sqlite:{uid}/{开播时间}.db`，不会等到封盘才改路径。

### `POST /api/ingest/session/events`

```json
{
  "sessionId": 42,
  "events": [
    {
      "type": "comment",
      "messageId": "…",
      "timestamp": 1790000012300,
      "user": "…",
      "uid": "…",
      "text": "…"
    }
  ]
}
```

- 每批最多 **2000** 条。
- `timestamp <= 0` 的事件会被丢弃；如果一批全部非法，返回 `received=0`。否则 `received` 是请求里的原始条数（包含被过滤的非法项），`accepted` 是实际新增条数。
- 返回 `{ "received": 10, "accepted": 9 }`；`accepted` 是实际新增，重复 `message_id` 被 `INSERT OR IGNORE` 丢弃。
- 场次不存在返回 404。

### `POST /api/ingest/session/heartbeat`

```json
{ "sessionId": 42, "totalEvents": 12345 }
```

返回 `{ "ok": true }`。心跳同时刷新节点 `last_seen_at`，并把攒着的贡献条数落到 `ingest_nodes.total_events`。

### `POST /api/ingest/session/end`

```json
{ "sessionId": 42, "endTime": 1790003600000 }
```

返回 `{ "ok": true }`。

- 还有其它节点在上报同一场次时**不封盘**。
- 所有节点都结束才写 `EndTime`、把 `FilePath` 定为 `sqlite:…`。
- 采集端掉线/主动断开时，`DanmakusRuntimeEndpoint` 调 `EndSessionAsync(..., finalize:false)`：只摘除活跃登记，不写 `EndTime`，让其它节点接管。

### `GET /api/ingest/uploads`

返回当前活跃 HTTP 上报会话数组：

```text
nodeId, sessionId, uid, liveStartTime, totalEvents, from, to, lastSeenSecondsAgo
```

### `GET /api/ingest/whoami`

```json
{
  "nodeId": "home-desktop",
  "name": "家里的台式机",
  "totalEvents": 123456,
  "serverTime": 1790000000123
}
```

用于采集端自检 Token 是否有效。

---

## danmakus 兼容层

### `GET /api/v2/account/core-config`

客户端启动第一步。返回：

```json
{
  "maxConnections": 10,
  "runtimeUrl": "https://api.example.com/api/v2/core-runtime",
  "autoReconnect": true,
  "reconnectInterval": 5000,
  "statusCheckInterval": 30,
  "streamers": [],
  "requestServerRooms": true,
  "allowedAreas": [],
  "allowedParentAreas": [],
  "excludedServerRoomUserIds": []
}
```

- `maxConnections` 读 `DANMAKUS_NODE_CAPACITY`，默认 10，范围 1–100。
- `runtimeUrl` 的 origin 优先取 `X-Forwarded-Proto` / `X-Forwarded-Host`，其次 `PUBLIC_BASE_URL`，最后退回请求自身。反向代理必须传这些头，否则客户端会推出 `ws://` 被公网拦截。
- 响应头 `X-Core-Config-Tag` 是配置哈希，客户端据此判断是否变化。

### `GET /api/v2/account/info`

```json
{
  "id": 1,
  "name": "家里的台式机",
  "bindedOAuth": [],
  "recievedDanmakusCount": 123456
}
```

`recievedDanmakusCount` 的拼写沿用上游客户端字段，不能改。

### `GET /api/v2/account/recording`

返回所有 `auto_record = 1` 的房间，结构按客户端预期：

```json
[
  {
    "channel": {
      "uId": 1104048496,
      "uName": "桃几OvO",
      "roomId": 22642754,
      "faceUrl": "",
      "isLiving": false,
      "livingInfo": null
    },
    "setting": { "isPublic": true },
    "todayDanmakusCount": 0,
    "providedDanmakuDataCount": 0,
    "providedMessageCount": 0
  }
]
```

真正的"录谁"由 WS 下发的 `holdingRooms` 决定；这个列表只用于客户端展示。

### `GET /api/v2/account/add-record?uId=`

把对应房间 `auto_record` 置 1。房间不存在返回 404。

### `GET /api/v2/account/del-record?uId=`

把对应房间 `auto_record` 置 0。

### `POST /api/v2/account/update-recording-setting`

当前直接返回 `[]`，没有实际存储。

### `POST /api/v2/streamer-status`

```json
{ "roomIds": [22642754, 2303412] }
```

返回：

```json
[
  { "roomId": 22642754, "isLive": true, "liveStartTime": 1790000000000 },
  { "roomId": 2303412, "isLive": false }
]
```

最多 200 个房间；走中心 `LiveStatusService` 缓存，未知状态返回 `isLive=false`，客户端会保留上一轮缓存。

### `WS /api/v2/core-runtime/ws`

Core Runtime 长连接。帧格式：

```text
+--------+-----------------+-------------------+
| opcode | seq (uint32 LE) | msgpack payload   |
| 1 byte |     4 bytes     |  remainder        |
+--------+-----------------+-------------------+
```

| opcode | 方向 | 说明 |
| --- | --- | --- |
| `0x01` | C→S | 鉴权 `{token, clientId, version}`；首帧必须是它 |
| `0x02` | C→S | 上报批次，外层 `{compression, payload}` |
| `0x03` | C→S | 状态汇报/心跳 `{connectedRooms, capacity, reason?}`；回 `0x83` 房间分配 + `0x84` 开播状态 |
| `0x04` | C→S | 主动请求房间，等同 `0x03` |
| `0x81` | S→C | 鉴权结果 `{success, serverTime, extractionRules?, error?}` |
| `0x82` | S→C | 上报 ACK `{acceptedCount, rejected?, code?, error?}` |
| `0x83` | S→C | `{holdingRooms, newlyAssigned, dropped, effectiveCapacity, shortfall?}` |
| `0x84` | S→C | `{updates:[{roomId,isLive,liveStartTime}]}` |
| `0x8F` | S→C | `{code, message}` 错误通知 |

上报批次外层先 MessagePack，再按 `compression` 解压，支持 `zstd` / `brotli` / `gzip` / `identity`。内层是 `{ events: [...] }`，每个事件含 `localId`、`roomId`、`streamerUid`、`eventTsMs`、`danmaku`。`danmaku` 的字段由鉴权响应里的 `extractionRules` 决定，key 与中心 `RecordedDanmakuEvent` 同名。

鉴权失败返回 `success:false` 并关闭连接；`clientId` 缺失也会被拒绝，因为房间归属需要稳定身份。客户端断开时服务端把所有活跃上报标记为 detached（不封盘），并释放房间。

---

## SSE

### `GET /api/admin/logs/stream`

实时日志流。`EventSource` 不能自定义请求头，所以 token 只能走 query：

| 参数 | 说明 |
| --- | --- |
| `token` | 必填，必须等于 `ADMIN_TOKEN`；否则 401 |
| `file` | 可选，日志文件名；不传取最新 |
| `lines` | 初始回放行数，默认 200；可传 `500`、`1000`、`all` |

- `Content-Type: text/event-stream`。
- 先回放最后 N 行，然后每 500ms 检查文件增量，按 `data: {line}\n\n` 推送。
- 文件被轮转（长度变小）时从头读。
- 文件不存在 404；路径穿越 400。

---

## 接口与前端对应关系

| 前端调用 | 后端接口 |
| --- | --- |
| 首页主播卡片 | `GET /api/vups`、`GET /api/vup/{uid}` |
| 侧边栏场次 | `GET /api/sessions`、`GET /api/sessions/total` |
| 回放摘要 | `GET /api/summary` |
| 回放弹幕 | `GET /api/danmaku` |
| 点歌历史 | `GET /api/song-requests` |
| 顶栏"后端服务状态" | `GET /api/recorders/status` |
| 更新日志弹窗 | `GET /api/changelog` |
| 管理后台全部面板 | `/api/admin/*` |
| 日志查看器 | `/api/admin/logs/*` + SSE |
