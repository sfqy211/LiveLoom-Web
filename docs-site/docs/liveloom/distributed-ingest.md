---
title: 分布式采集
sidebar_position: 8
---

# 分布式采集

当单机录不过来、或者希望把 B 站连接分散到多台机器时，可以让外部采集节点把事件上报到中心。中心负责**房间分配、会话归并、去重、封盘和查询**，节点只负责连 B 站和上传。

当前有两条接入路径：

| 路径 | 端点 | 适用 |
| --- | --- | --- |
| danmakus-core 兼容层 | `WS /api/v2/core-runtime/ws` + `/api/v2/account/*` + `/api/v2/streamer-status` | 直接复用现成的 `danmakus-client` 采集内核 |
| 原生 HTTP 上报 | `POST /api/ingest/*` | 自研脚本、轻量采集器、测试 |

两条路径最终都进入 `IngestService`，落同一个 per-session SQLite。

## 认证

所有采集端点复用「采集节点」Token：

1. 后台「采集节点 → 创建节点」，填 `nodeId` 和名称。
2. 服务端生成 32 字节随机 Token，返回一次明文。
3. 服务端只存 `SHA256(token)` 到 `ingest_nodes.token_hash`。
4. 请求可带：

```text
X-Node-Token: <token>
Token: <token>
?token=<token>
```

5. 校验 `token_hash` 匹配且 `is_enabled = true`；通过后把 `node_id` 放进 `HttpContext.Items`，并刷新 `last_seen_at`。

danmakus WS 鉴权帧里的 token 走同一套校验；HTTP 头 `Token` 是上游客户端的固定约定，原生接口用 `X-Node-Token`。

## danmakus 兼容层

### 为什么能不改编排

`danmakus-core` 把**协议解析**和**字段提取**分开：

- 客户端只负责把 B 站原始 JSON/Protobuf 解码成消息；
- 一条消息取哪些字段、字段叫什么，由服务端在 WS 鉴权响应里下发 `extractionRules`；
- 客户端按规则提取后，用 MessagePack 编码上行。

中心把规则里的字段名写成自己的 `RecordedDanmakuEvent` 字段名（`server_net/Services/Danmakus/DanmakusExtractionRules.cs`），上行 payload 就能直接映射入库，采集端解析逻辑不用动。

### 账号中心端点

| 端点 | 用途 | 主要返回 |
| --- | --- | --- |
| `GET /api/v2/account/core-config` | 客户端启动第一步 | `maxConnections`、`runtimeUrl`、`reconnectInterval`、`statusCheckInterval`、`requestServerRooms` |
| `GET /api/v2/account/info` | 展示"以谁的身份采集" | `id`、`name`、`bindedOAuth`、`recievedDanmakusCount` |
| `GET /api/v2/account/recording` | 录制列表 | 所有 `auto_record = 1` 的房间，`channel/setting/count` 结构 |
| `GET /api/v2/account/add-record?uId=` | 客户端"加主播" | 把房间 `auto_record` 置 1 |
| `GET /api/v2/account/del-record?uId=` | 取消录制 | 把房间 `auto_record` 置 0 |
| `POST /api/v2/account/update-recording-setting` | 客户端设置 | 当前直接返回 `[]` |
| `POST /api/v2/streamer-status` | 批量开播状态 | `[{roomId,isLive,liveStartTime}]`，最多 200 个 |

`core-config` 的 `runtimeUrl` 必须是对外可访问的 `https://host/api/v2/core-runtime`。后端按以下优先级还原 origin：

1. `X-Forwarded-Proto` + `X-Forwarded-Host`（或 Host）
2. `PUBLIC_BASE_URL`
3. 请求自身

线上是 OpenResty 终止 TLS 后转 HTTP，如果不传 `X-Forwarded-Proto`，客户端会得到 `ws://` 并被公网拦掉。

### Core Runtime WebSocket

端点：`/api/v2/core-runtime/ws`。

```text
+--------+-----------------+-------------------+
| opcode | seq (uint32 LE) | msgpack payload   |
| 1 byte |     4 bytes     |  remainder        |
+--------+-----------------+-------------------+
```

| opcode | 方向 | 内容 |
| --- | --- | --- |
| `0x01` | C→S | 鉴权 `{token, clientId, version}`，必须是首帧 |
| `0x02` | C→S | 上报批次，外层 `{compression, payload}` |
| `0x03` | C→S | 状态汇报/心跳，`{connectedRooms, capacity, reason?}`；`holdingRooms` 以中心分配结果为准 |
| `0x04` | C→S | 主动请求房间，服务端按 `0x03` 处理 |
| `0x81` | S→C | `{success, serverTime, extractionRules?, error?}` |
| `0x82` | S→C | `{acceptedCount, rejected?, code?, error?}` |
| `0x83` | S→C | `{holdingRooms, newlyAssigned, dropped, effectiveCapacity, shortfall?}` |
| `0x84` | S→C | `{updates:[{roomId,isLive,liveStartTime}]}` |
| `0x8F` | S→C | `{code, message}` |

`clientId` 必填：同一节点 Token 可以在多台机器/多个进程各跑一个客户端，中心用 `nodeId + clientId` 作为房间归属的稳定身份。缺 `clientId` 直接拒绝。

上报压缩由客户端选择，服务端支持 `zstd` / `brotli` / `gzip` / `identity`（Bun/Node 默认 zstd）。外层 MessagePack 解出 `compression` 和 `payload`，再按对应算法解压，内层才是 `{events:[...]}` 的 MessagePack。

## 原生 HTTP 上报

| 端点 | 请求 | 返回 |
| --- | --- | --- |
| `POST /api/ingest/session/start` | `{uid, roomId, title, userName, liveStartTime}` | `{sessionId, serverTime}` |
| `POST /api/ingest/session/events` | `{sessionId, events:[RecordedDanmakuEvent]}`，最多 2000 条 | `{received, accepted}` |
| `POST /api/ingest/session/heartbeat` | `{sessionId, totalEvents}` | `{ok:true}` |
| `POST /api/ingest/session/end` | `{sessionId, endTime}` | `{ok:true}` |
| `GET /api/ingest/uploads` | — | 活跃 HTTP 上报数组 |
| `GET /api/ingest/whoami` | — | 节点自检 |

行为细节：

- `uid` 必填；`liveStartTime` 用于会话归并，缺失时用当前时间。
- `timestamp <= 0` 的事件被丢弃；若一批全部非法，`received=0`；否则 `received` 是请求原始条数，`accepted` 是实际新增数。
- 心跳超时 90 秒的会话有 `PruneStaleUploadsAsync` 处理逻辑，但当前仓库里**没有调用方**；生产上主要靠 WS 断开 detach + `SessionAutoFinalizeService` 封盘。
- `session/end` 只有在没有其它节点上报同一场次时才封盘。
- WS 断开时服务端调用 `EndSessionAsync(..., finalize:false)`：摘除活跃登记，但不写 `EndTime`，让其它节点或稍后的自动封盘接管。

## 会话归并

会话身份是：

```text
(主播 uid, B 站下发的 live_start_time)
```

不是"某台机器的某次录制"。因此：

- A 节点录前半段、B 节点录后半段 → 落到同一个 `sessions` 行；
- 中途重启客户端/换机器 → 继续写同一个场次库；
- 前端看到的是一条连续时间线。

`IngestService.StartSessionAsync`：

1. 按 `(Uid, LiveStartTime)` 查已有 Session；
2. 有则复用：清 `EndTime`、修正 `FilePath` 为 `sqlite:{uid}/{开播时间}.db`、补 `LiveStartTime`，重新打开 SQLite；
3. 没有则新建，直接写规范 SQLite 路径（不是旧的 `ingest:` 过渡路径），并提前建好 `.db`；
4. 在内存 `_uploads` 里按 `nodeId:sessionId` 登记；重复 StartSession 只刷新 `LastSeenUtc`，不覆盖累计条数和覆盖时段。

`DanmakusRuntimeEndpoint.EnsureSessionAsync` 额外处理：

- 同一节点同一房间已有活跃上报 → 直接复用 `sessionId`；
- `liveStartTime` 优先取中心 `LiveStatusService` 缓存；
- 取不到时用本批最早事件时间对齐到 **10 分钟桶**，保证重连后还能算回同一场；
- 从 `rooms` 表补主播名（客户端只报 uid/roomId），避免场次列表空白。

`Session.ProviderNodes` 记录每个节点贡献的 `from`/`to`/`count`，前端可展示"这场由哪些节点拼接"。

## 房间分配

`DanmakusRoomAllocator` 的目标：后台所有 `auto_record = 1` 的在播房间都有人录，但同一房间同一时刻只分给一个节点。

策略：

1. **候选**：`rooms.auto_record = 1` 且 `LiveStatusService` 认为在播（未知状态也纳入，宁可先连上）。
2. **粘性**：节点已持有、仍在候选、且没被别的节点抢走的房间继续保留。
3. **补位**：每个节点用自己的 `capacity` 填满空闲房间，空闲房间按 roomId 升序；代码是**按节点独立分配**，没有全局"持有量最少优先"的排序，先请求的节点先拿。
4. **裁剪**：超出容量的部分优先保留本来就连着的房间，减少抖动。
5. **回收**：下播立即从候选消失；节点断开 `ReleaseNode` 释放其全部房间，进入可分配池。
6. **避让**：新认领房间时，`StopLocalRecordersAsync` 停掉中心本机同房间录制器；`LiveStatusService` 和 `RestoreRecordersAsync` 也会跳过 `IsRoomClaimedByNode` 的房间。

`capacity` 来自客户端状态汇报（`0x03` 的 `capacity`，服务端 clamp 到 0–100），默认值由 `DANMAKUS_NODE_CAPACITY` 下发（默认 10，范围 1–100）。槽位没占满时 `0x83` 带 `shortfall`，客户端 UI 会显示"候选不足"。

## 跨节点去重

每条事件都有 `message_id`：

| 消息 | 来源 |
| --- | --- |
| `DANMU_MSG` | `info[0][15].extra.id_str` |
| `SEND_GIFT` | `data.tid` / `data.rnd` |
| `SEND_GIFT_V2` | gift_item protobuf 字段 9 |
| `SUPER_CHAT_MESSAGE(_JPN)` | `data.id` |
| `GUARD_BUY` | `guard-{uid}-{start_time}-{level}` |
| `USER_TOAST_MSG` | `toast-{uid}-{start_time}-{level}` |

落库时：

```sql
CREATE UNIQUE INDEX ux_danmaku_message_id
  ON danmaku_messages(message_id) WHERE message_id IS NOT NULL;

INSERT OR IGNORE INTO danmaku_messages (...) VALUES (...);
```

- 多节点重复上报同一条弹幕 → 唯一索引丢弃；
- `NULL` 不参与唯一约束，兼容历史数据；
- 没有原生 ID 时用内容指纹：`fp-` + `SHA256("{uid}|{timestamp}|{text}")` 前 12 字节；
- **本机录制器和采集端必须使用同一算法**：`DanmakusEventMapper.BuildFallbackMessageId` 直接调用 `BilibiliRecorder.BuildFallbackMessageId`，避免同一台机器走两条路径算出不同的键。

舰长还有购买键去重（`uid + timestamp + guard_level`），只保留 toast 实付价；这与跨节点去重是两层独立机制。

## 采集端改动

上游 `danmakus-client` 需要做的最小改动（旧文档记录的客户端仓库清单）：

| 文件 | 改动 |
| --- | --- |
| `danmakus-core/src/core/BackendApiFallback.ts` | 内置节点从写死改为可配置：`DANMAKUS_API_ORIGINS` → `import.meta.env.VITE_API_BASE` → 默认 `https://api.ovodm.top` |
| `danmakus-core/src/cli/index.ts` | CLI 文案改为采集节点语义 |
| `src/services/apiNodes.ts` | 节点标签按 `BACKEND_API_ORIGINS` 动态生成，不再写死域名 |
| `src/components/ApiNodeSelectorModal.vue` | 反代向导动态生成，并补 WebSocket 升级头 |
| `src/components/core-control/CoreControlLoginCard.vue` | 文案改为「采集节点 Token」 |
| `src/components/core-control/CoreControlAccountTab.vue` | 同上 |
| `src/components/AppSidebar.vue` | 兜底显示不再回落上游域名 |
| `README.md` / `.env.example` | 重写为本中心接入说明 |

为什么必须改 core 层：账号中心地址由 `BACKEND_PRIMARY_ORIGIN` 推导，`--runtime-url` 只覆盖运行态接口；客户端启动第一步就拉 `core-config`，地址不对会直接启动失败。

三端读取顺序：

```ts
process.env.DANMAKUS_API_ORIGINS           // CLI / Docker / PM2
import.meta.env.VITE_API_BASE              // Vite 前端构建期
'https://api.ovodm.top'                    // 兜底
```

只读 `process.env` 不够：Vite 打包浏览器代码时会把 `typeof process` 折成常量，浏览器侧永远取不到值。

## 运行行为

### 节点在线与清理

- `DanmakusRuntimeRegistry` 记录每个 `(nodeId, clientId)` 的连接、`holdingRooms`、`connectedRooms`、`capacity`、`activeUploads`。
- 状态汇报超过 **60 秒**未更新判定掉线；`DanmakusPresenceCleanupService` 每 30 秒清理一次（启动后先等 20 秒）。
- WS 正常关闭时 `finally` 会 detach 该节点所有活跃会话、释放房间、移除注册。

### 自动封盘

采集节点没有"录制结束"事件。`SessionAutoFinalizeService` 每 **2 分钟**检查：

- 只处理 `EndTime = 0`、`NodeId != null`、`FilePath` 以 `sqlite:` 开头的会话；
- 从场次库读最后一条事件时间；
- 空闲 ≥ **10 分钟**且 `LiveStatusService` 判定已下播 → 写 `EndTime = 最后一条事件时间`；
- 仍在播但没数据 → 不封盘（可能只是所有节点掉线）。

### 蓝绿部署

`core-config` 的 `runtimeUrl` 取当前请求的 origin，客户端会自动跟随到新槽位。蓝绿期间两个实例共享 PG/Redis/数据卷，重叠上报由 `message_id` 唯一索引兜底。

## 部署顺序

1. 先部署中心（本仓库），确认 `/api/v2/*` 和 `/api/ingest/*` 上线。
2. 后台「采集节点」创建节点，保存一次性 Token。
3. 再分发采集端，配置 Token 和 `DANMAKUS_API_ORIGINS`（如果连的不是默认中心）。
4. 客户端启动后先拉 `core-config`，再建 WS；中心不可用会启动失败，所以顺序不能反。

## 已知限制

- **`id_str` 覆盖率**：大部分 `DANMU_MSG` 的 `extra` 里没有 `id_str`，实际约 70% 走内容指纹。指纹碰撞理论概率略高于真实 ID，但两侧算法一致，跨节点去重仍然正确。
- **会话封盘延迟**：节点没有结束事件，最长要等空闲 10 分钟 + 下一轮 2 分钟检查。直播刚下播时前端可能短暂显示"录制中"。
- **上游测试**：客户端有 2 项测试在改造前就不通过（`RuntimeConnection.backend-integration` 需要真实后端，`DanmakuMessageQueue` 的 1 秒合并断言有计时抖动），与兼容层无关。
- **本期不做**：用户体系、采集端 GUI 深度定制、关键帧/字幕上传。
- **旧验证脚本不在仓库**：旧文档提到的 `ws_probe.ts`、`e2e_probe.ts`、`dual_probe.ts` 是仓库外开发脚本；本仓库没有它们，不能作为 CI 验证。
- **HTTP 心跳清理路径**：`IngestService.PruneStaleUploadsAsync` 存在，但当前仓库里**没有任何调用方**；不要假设 90 秒超时一定会自动触发，生产上以 WS detach + 自动封盘为主。

## 排查

| 现象 | 检查 |
| --- | --- |
| 客户端启动失败 | `core-config` 是否可达；`runtimeUrl` 是否是 `https://` |
| WS 握手 400/非 101 | 反向代理是否单独配置 Upgrade location |
| 鉴权失败 | Token 是否启用；`clientId` 是否为空；`ingest_nodes` 里 hash 是否匹配 |
| 上报成功但没入库 | 看 ACK `acceptedCount`；检查 `danmaku` 字段是否被规则提取到；日志搜 `BAD_EVENT` / `DECODE_FAILED` |
| 同一场出现两条 Session | `live_start_time` 是否一致；是否走了 10 分钟兜底桶；检查 `(uid, live_start_time)` |
| 条数约为单节点的两倍 | `message_id` 是否为空/两侧算法不一致；检查唯一索引是否存在 |
| 节点一直"在线"但没数据 | 状态汇报是否仍在发；看 `lastSeenSecondsAgo`、`holdingRooms` |
