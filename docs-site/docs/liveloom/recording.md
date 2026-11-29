---
title: 录制链路
sidebar_position: 3
---

# 录制链路

本文描述本机录制器（`BilibiliRecorder`）如何从账号池拿到凭据、连上 B 站弹幕服务器、把事件写入 Redis 与 per-session SQLite，以及异常时如何收尾。旧版《bilibili-live-recording-guide》里的通用协议说明仍然有参考价值，但**连接方式、请求头和存储路径以当前代码为准**。

## 账号认证与 Cookie

### 账号池

账号保存在主库 `bili_accounts` 表，`cookie_json` 是 `{ "SESSDATA": "...", "bili_jct": "...", ... }` 的 JSON。两个状态位语义独立：

| 字段 | 含义 |
| --- | --- |
| `is_active` | 全局默认账号，同一时刻只有一个；用于非房间绑定的公共 API 调用 |
| `is_enabled` | 是否参与房间录制分配；可多个同时启用；停用会清掉 `is_active` |

房间与账号的分配是**粘性 + 最少负载**：

1. 若该房间已有分配且账号仍启用、有 Cookie、不在失败冷却期 → 直接复用。
2. 否则在可用账号中选"当前分配房间数最少"的；负载相同用 `HashCode.Combine(roomUid, accountUid)` 做稳定打散，避免全部落到第一个账号。
3. 分配结果写入 Redis Hash `recording:alloc`（field = 房间 UID，value = 账号 UID），启动时最多重试 10 次恢复。
4. 录制器停止时 `ReleaseRoomAssignmentAsync` 删除分配。
5. 账号失败（鉴权错误、连续快速断线）标记 10 分钟不可用，并把名下房间改派。

这样同一主播不会每次重连都换账号，也不会把大量房间压到同一个账号。

### 登录方式

| 方式 | 入口 | 行为 |
| --- | --- | --- |
| TV 扫码 | 后台「账户管理 → 扫码登录」 | 调 `passport-tv-login/qrcode/auth_code` 拿 `auth_code` 和 `url`，前端用二维码服务展示；后台每 2 秒轮询 `poll`，成功后保存 access/refresh token、Cookie、`SESSDATA` 过期时间，账号自动设为默认并异步拉取昵称头像 |
| 导入 Cookie | 后台「账户管理 → 导入 Cookie」 | 解析 `k=v; k=v`，必须能通过 `ValidateCookieAsync`（`x/web-interface/nav`），否则报 "invalid or expired"；保存后刷新用户信息 |
| 刷新信息 | 行内「刷新信息」 | 走公开 `x/web-interface/card`，不需要有效登录 Cookie |
| 更新授权 | 行内「更新授权」 | 走 OAuth `refresh_token`，更新 access/refresh token 与 Cookie |

TV 登录使用固定 AppKey/AppSec 对参数做 MD5 签名（`TvSign`），这是 B 站 TV 端登录的协议要求，不是 Web 端扫码。

### Cookie 自动刷新

`BiliAccountService.StartAutoRefreshLoop` 在 Redis 就绪后启动：

- 每 **1 小时**检查一次所有账号：`ValidateCookieAsync` 失败 → 尝试 `RefreshWebCookieAsync`；刷新后仍无效 → `ReportAccountFailureAsync`（10 分钟冷却）。
- 每 **6 小时**做一次 Web Cookie 续期扫描：`ExpiresAt` 缺失或距过期 ≤ **24 小时**的账号执行刷新。
- Web Cookie 刷新流程：`x/passport-login/web/key` 取 RSA 公钥 → 加密 `refresh_{timestamp}` 生成 `correspondPath` → 请求 `www.bilibili.com/correspond/1/{path}` 提取 `refresh_csrf` → `web/cookie/refresh` → `web/confirm/refresh`。
- `bili_jct` 缺失、refresh token 缺失或接口返回非 0 都会抛错并记录日志。

:::note
弹幕录制本身**不依赖账号登录态**。`ConnectAsync` 优先用房间绑定账号的 Cookie 签发登录态 token；如果 conf 失败会降级为匿名 token（`uid=0`）。匿名模式下部分用户名会被打码成 `xxx***`，但录制不中断。
:::

### WBI 签名

`BilibiliService.WbiSigner` 实现了 Web 端 WBI：

1. `GET /x/web-interface/nav` 取 `wbi_img.img_url` / `sub_url`，截取文件名得到 `img_key`、`sub_key`。
2. 按 `MIXIN_KEY_ENC_TAB` 重排 `img_key + sub_key`，取前 32 位得到 `mixin_key`。
3. 参数过滤空值，去掉 `!'()*`，加 `wts`（Unix 秒），按 key 排序，URL 编码后拼 `mixin_key`，MD5 得 `w_rid`。
4. `mixin_key` 有缓存；请求返回 `-403` 时作废缓存并重试，最多 3 次。

`GetDanmakuConfAsync` 也走 WBI（`id={realRoomId}`），但它刻意使用**精简请求**：只带 UA、Referer、Origin 和 Cookie（buvid 合并进 Cookie），不送 `bili_ticket` 或独立的 buvid/b_lsid 头。这是 2026-11 实测的结果：多余的头会导致签发的 token 被弹幕 WS 风控拒绝。

### buvid / bili_ticket

- `buvid3`：`{GUID}{毫秒时间戳}infoc`
- `buvid4`：16 字节随机数的十六进制
- `b_nut`：会话级固定值
- `b_lsid`：`{毫秒时间戳十六进制}_{8 字节随机十六进制}`，按较长窗口轮换
- 这些值在进程内缓存，避免每次请求重新生成触发风控。
- 通用 WBI 请求会把 `buvid3/buvid4/b_nut` **合并进 Cookie 头**，同时保留独立头；B 站 `-352` 风控要求 buvid 位于 Cookie 内。
- `bili_ticket` 由 `GenWebTicket` 获取（HMAC-SHA256，key_id `ec02`），提前 1 小时刷新；只用于普通 WBI 请求，不用于弹幕 conf。

## WebSocket 连接

### 获取连接信息

```text
GET https://api.live.bilibili.com/xlive/web-room/v1/index/getDanmuInfo?id={真实房间号}
  Header: UA + Referer(https://live.bilibili.com/{roomId}) + Origin + Cookie(含 buvid)
  WBI:    wts + w_rid
  → data.token, data.host_list[0].host / wss_port
```

失败时回退旧接口 `room/v1/Danmu/getConf`（`room_id`、`platform=pc`、`player=web`）。两者都失败则使用 `wss://broadcastlv.chat.bilibili.com/sub` 的空 token 兜底（实际会连不上）。

短房间号会先通过 `room/v1/Room/room_init` 解析成真实房间号；拿到 `real_room_id` 后再请求 conf。

### 为什么走 2244 明文端口

当前代码**不使用 wss**。原因不是偷懒，而是 .NET SChannel 的 TLS 指纹会被 B 站风控识别：wss 握手表面成功，1~2 秒内即被重置；Node/rustls 客户端正常。`BuildPlainDanmakuUri` 把 conf 返回的 `wss://host:wss_port/sub` 改写成：

```text
ws://{host}:2244/sub
```

2244 是 tiny-bilibili-ws 使用的非 TLS 弹幕端口，没有 TLS 指纹可供拦截。代价是鉴权 token 明文传输；该 token 只对对应房间的弹幕读取有效，风险可接受。

:::warning 历史差异
旧版录制指南描述的是 `wss://host:443/sub`、带完整浏览器头、`type=0` 的 conf 请求。当前代码为了绕过风控，改为 2244 明文、极简升级请求（不设置任何自定义头）、conf 不送 `type`/`bili_ticket`，并且 token 类型必须与鉴权 uid 配对：
- 登录态 token（约 362 字符）→ 真实 uid
- 匿名 token（约 256 字符）→ `uid=0`
不配对被秒断。
:::

### 包格式

客户端和服务端都使用 16 字节大端包头：

```text
+----------------+----------------+----------------+----------------+
| packet length  | header length  | proto version  | operation      |
| uint32 BE      | uint16 BE (16) | uint16 BE      | uint32 BE      |
+----------------+----------------+----------------+----------------+
| sequence id (uint32 BE)                                            |
+--------------------------------------------------------------------+
| body ...                                                           |
+--------------------------------------------------------------------+
```

| 字段 | 值 | 说明 |
| --- | --- | --- |
| `operation` | 2 | 心跳（客户端） |
| | 3 | 心跳回应（人气值，当前不持久化） |
| | 5 | 业务消息（JSON / zlib / Brotli） |
| | 7 | 鉴权包 |
| | 8 | 鉴权成功 |
| `protover` | 0 | JSON |
| | 2 | zlib |
| | 3 | Brotli（当前鉴权请求使用） |

鉴权包：

```json
{
  "uid": 123456,
  "roomid": 545068,
  "protover": 3,
  "platform": "web",
  "type": 2,
  "buvid": "…",
  "key": "token_from_conf"
}
```

### 心跳与接收

- 鉴权成功（op=8）后**立即**发送一次心跳 `[object Object]`；之后每 30 秒一次。首心跳缺失会被服务端断开。
- 心跳循环每 60 秒（每两次心跳）调一次 B 站房间信息接口，确认是否仍在播；下播则关闭 WS 并收尾。
- 接收循环按 `EndOfMessage` 拼装完整 WebSocket 消息。B 站会推送超过 64KB 的压缩批次，若不拼装会把大包截断并造成字节流错位，表现为礼物/SC 批量丢失。
- op=5 且 protover=2/3 时递归解压；解压后仍是完整的 16 字节包头序列。

## 录制生命周期

```text
stopped
  │ ProcessManager.StartRecorder
  ▼
online ── WaitForLiveAsync（60s 轮询）
  │ 开播
  ▼
connecting ── ConnectAsync（15s 超时）
  │ op=8
  ▼
recording ── 事件 → Redis；每 1 分钟 → SQLite
  │ 下播 / WS 结束 / PREPARING / 手动停止 / 账号不可用
  ▼
finalizing ── 刷 Redis 尾部 → 关 SQLite → 写 EndTime/FilePath → 统计
  │
  ▼
stopped（ProcessManager 移除实例并释放账号分配）
```

### 开始

`ProcessManager.StartRecorder`：

1. `ResolveRoomIdentityAsync` 从 `rooms` 取 uid/name/roomId；没有 uid 时退化为 roomId 作为身份。
2. 如果该 uid 已有 online 实例，直接返回；否则 Dispose 旧实例并新建。
3. 绑定委托：
   - `CheckActiveSession`：查主库未结束且 `FilePath` 以 `redis:` 开头的场次。
   - `UpdateVupStats`：把粉丝数/舰长数/视频数/最近开播时间写回 `rooms`。
   - `OnSessionStarted` / `OnTitleChanged` / `OnSessionEnded`：创建/更新/关闭 `sessions` 行。
   - `OnRecorderStopped`：从字典移除并释放账号分配。
4. 用**房间绑定账号**的 Cookie 调 `GetDanmakuConfAsync`，把 token/host/realRoomId 传给录制器。
5. `BilibiliRecorder.StartAsync`：刷新房间标题/主播名、拉房间表情包、启动心跳任务、Redis 增量落盘任务、KeepAlive 任务。

### 等待开播

`WaitForLiveAsync` 每 60 秒调 `GetRoomInfoAsync`：

- `live_status == 1` → 继续连接。
- 否则状态置 `offline`，并 `CheckAndCloseStaleSessionAsync`：如果主库或本实例还有活跃 session，按 `isFinal: true` 收尾，避免"主播早下播但场次永远录制中"。

### 建立会话

收到 op=8 后异步执行 `StartRedisSessionAsync`：

1. 再次刷新房间标题。
2. `CheckActiveSession` 查是否已有活跃 session；有则 `RecoverSessionStateAsync`：
   - 从 Redis meta 读 `video_start_time`；
   - 用 `uid` + 开播时间打开同一个 SQLite；
   - 把 `dump_offset` 设为 SQLite 现有行数，避免 Redis 被部分清理后重复写入。
3. 没有活跃 session 时：
   - 开播时间取 `LiveStartTime`；拿不到则用当前时间并标记 `start_time_is_fallback=1`。
   - session key = `danmaku:session:{uid}:{timestamp}`。
   - 写 meta Hash；写 `danmu:live:{uid}` → session key；打开 SQLite。
   - 触发 `OnSessionStarted`，插入 `sessions` 行（`FilePath = redis:{sessionKey}`，`EndTime = 0`）。
4. 会话身份是 `(uid, startTime)`：`CreateLiveSessionAsync` 先按这两个字段查已有行，有则复用并清掉 `EndTime`，避免重启后同一场生成多条 Session。

### 写入与增量落盘

- 每条解析出的事件序列化成 JSON，`RPUSH` 到 `{sessionKey}:list`。
- 每 1 分钟 `FlushRedisIncrementallyAsync`：
  - 读 `LLEN`，从 `dump_offset` 取到末尾；
  - 反序列化后 `SessionDbService.WriteBatchAsync` 在一个事务里批量 INSERT；
  - 更新 `dump_offset`。
- 如果 SQLite 连接被外部关闭，会尝试重新 `OpenSessionAsync` 并继续，不丢缓冲区。

### 结束

`StopAsync`（手动/下播/异常统一入口）：

1. 状态置 `stopped`，取消 CTS，等待增量任务退出。
2. 关闭 WebSocket。
3. 删除 `recorder:heartbeat:{uid}:{roomId}`。
4. `EndRedisSessionAsync(isFinal: true)`：
   - 把 Redis 尾部（`total - dump_offset`）刷入 SQLite；
   - 关闭该 uid 的 SQLite 连接；
   - `endTime = now`，`FilePath = sqlite:{uid}/{yyyy-MM-dd HH-mm-ss}.db`；
   - 触发 `OnSessionEnded` → `DanmakuService.CloseSessionAsync`：先写入 `EndTime` 与 `FilePath`，再 `ProcessSqliteSessionAsync` 重算统计；**统计过程会把 `EndTime` 覆盖为场次最后一条事件的时间**，所以最终值通常不是停止瞬间的 `now`；
   - 删除 Redis list/meta 和 `danmu:live:{uid}`。
5. `ProcessManager.RemoveRecorderAsync` 释放房间账号分配。

### 启动恢复与优雅停机

- 启动时 `RestoreRecordersAsync` 只处理 `auto_record = 1` 的房间；并发 3 个检查开播状态，串行启动（每次间隔 3 秒）以降低 412 风控概率。
- 已被采集节点认领的房间跳过，避免双录。
- `ApplicationStopping` 调 `GracefulShutdownAsync`，并发停止所有 online 录制器，最多阻塞 20 秒；Docker Compose 的 `stop_grace_period` 是 30 秒。

### 故障与账号切换

| 现象 | 处理 |
| --- | --- |
| conf 失败 | 降级匿名 conf + `uid=0`；仍失败用缓存 token |
| 鉴权失败（401/403/关键词） | 上报当前账号失败（10 分钟冷却），换账号重试 |
| 30 秒内连续快速断开 2 次 | 上报账号失败，立即换账号 |
| WebSocket 正常关闭 / 心跳检测到下播 | 收尾 session，停止录制器，原因 `stream-ended` |
| `PREPARING` 消息 | 抛 `EndOfStreamException`，同上 |
| 长时间无可用账号 | 状态 `offline`，退避 5 分钟后重试 |
| 其他异常 | 状态 `reconnecting`，5 秒后重连 |

## 事件类型

`BilibiliRecorder.CreateRecordedEvents` 只处理以下命令，其余记录 debug 日志后忽略。

| 命令 | 持久化 `type` | 主要字段 | 说明 |
| --- | --- | --- | --- |
| `DANMU_MSG` | `comment` | text、uid、user、guard_level、medal_*、ul_level、wealth_level、face、dm_type、emots、message_id | 普通弹幕/表情；`info[0][15].extra.id_str` 为唯一 ID |
| `SEND_GIFT` | `gift` | name、count、price、total_coin、discount_price、coin_type、guard_level | 旧版 JSON 礼物 |
| `SEND_GIFT_V2` | `gift` | 从 `data.pb`（base64 protobuf）逐件解析 | 新版礼物；一条消息可含多件 |
| `SUPER_CHAT_MESSAGE` | `super_chat` | text、text_jpn、price、duration、medal_* | 醒目留言 |
| `SUPER_CHAT_MESSAGE_JPN` | `super_chat` | 同上 | 与主推送同 `data.id`，去重后只存一条 |
| `GUARD_BUY` | `guard` | name、count、price、guard_level | 舰长购买，`price` 是套餐原价 |
| `USER_TOAST_MSG` | `guard` | name、count、price、guard_level、text=toast_msg | 同一笔购买的实际支付价 + 庆祝文案；统计优先 |
| `COMBO_SEND` | — | — | 连击聚合通知，**不记录**，避免与逐笔礼物重复 |
| `ROOM_CHANGE` | — | `data.title` | 只更新场次标题，不产生弹幕事件 |
| `PREPARING` | — | — | 视为下播，抛 `EndOfStreamException` |
| `LOG_IN_NOTICE` | — | — | 只记录 warning，提示 Cookie/登录态可能降级 |

### SEND_GIFT_V2 解析

`BiliProto` 是最小 protobuf wire-format 解码器（varint / length-delimited / fixed），不引入完整 protobuf 依赖。字段定义来自社区逆向：

```text
root:
  1  uid
  2  uname
  3  face
  5  guard_level
  8  medal_info
  10 repeated gift_item

gift_item:
  1  gift_id
  2  gift_name
  3  num
  5  price
  9  tid
  10 timestamp
  18 action
```

- 一条消息可能带多件礼物，逐件产出事件。
- `timestamp` 按秒处理；`> 1e12` 视为已经是毫秒。
- 金瓜子金额统一 `÷1000` 转元。
- 解析失败会打 warning（`Failed to parse SEND_GIFT_V2 payload`），不会静默表现为"收不到礼物"。

## SC / 礼物去重

### 双语 SC

同一笔 SC 会以 `SUPER_CHAT_MESSAGE` 和 `SUPER_CHAT_MESSAGE_JPN` 各下发一次，`data.id` 相同（可能一边数字一边字符串）。录制器维护**有界 FIFO 去重窗口**：

- `HashSet<string>` + `Queue<string>`，容量 512；
- id 统一转字符串；
- 只放行首条；
- 拿不到 id 时退回旧行为：只放行 `SUPER_CHAT_MESSAGE`。

`text_jpn` 的取值顺序是 `message_jpn ?? message_trans ?? text_jpn`：双语 SC 的 `message_jpn` 是真正的日语，机翻只是兜底。

### 礼物

- `SEND_GIFT` / `SEND_GIFT_V2` 每笔购买各存一条，`message_id` 取 `tid`（旧版回退 `rnd`；V2 取 gift_item 字段 9）。
- `COMBO_SEND` 完全不记录。否则连击的每笔购买 + 累计通知会被统计两次。
- 历史库里已有的 `gift_combo` 行仍会展示/统计（读取过滤保留 `gift_combo`），但新录制不再产生。

### 舰长

同一笔上舰会同时收到 `GUARD_BUY`（套餐原价，如 198 元）和 `USER_TOAST_MSG`（实付价，如 168 元，带开通/续费文案）。两者都入库，但：

- `message_id` 前缀不同：`guard-{uid}-{start_time}-{level}` / `toast-...`，避免唯一索引互相吞掉；
- `SessionDbService.WriteBatchAsync` 按 `uid + timestamp + guard_level` 去重：同批次有 toast 就丢弃 guard；toast 后到会删掉已入库的 guard；
- 读取查询也用 `GuardDedupSql` 过滤掉已有同键 toast 的 GUARD_BUY，兼容历史双份数据；
- 统计 `BuildGiftAnalysis` 再兜底一次，优先 toast 的实付价。

## 归档与恢复

### 文件布局

```text
server/data/danmaku/
  {uid}/
    2026-11-29 20-30-00.db        # 录制器：开播时间命名，不含标题
    2026-11-29 20-30-00.db-wal
    2026-11-29 20-30-00.db-shm
```

- 录制器用 `yyyy-MM-dd HH-mm-ss`（本地时间）命名，标题变化不影响文件名。
- XML 导入会生成带标题后缀的文件：`{日期时间} {安全化标题}.db`（`ImportLegacyXmlToSqliteAsync` 的行为，与 ADR-3 的"不含标题"描述不完全一致，以代码为准）。
- 没有 `danmaku_tmp/` 临时目录，也没有 tmp→final 迁移流程；直播期间直接写最终 `.db`。

### 崩溃恢复

- Redis List 是热缓冲，SQLite 是已落盘事实；`dump_offset` 同时记在 Redis meta 和进程内存。
- 重启后若主库还有 `redis:` 路径的活跃 Session，`CheckActiveSession` 会返回 session key，录制器 `RecoverSessionStateAsync` 打开同一个 SQLite，并把 `dump_offset` 设为 SQLite 行数。
- 如果 Redis 被清空/部分清理，`dump_offset` 仍按 SQLite 行数走；新消息从当前 Redis 长度继续追加，不会重复写已落盘部分。
- 如果 Redis 完全丢失且 SQLite 已有数据，最多丢失未落盘的最后 1 分钟增量；已写入 WAL 的数据不会损坏。
- 进程被 kill 时 WebSocket 可能来不及走关闭回调；重启后由 `WaitForLiveAsync` / `CheckAndCloseStaleSessionAsync` 关闭陈旧场次。

### 统计与点歌

场次结束后 `ProcessSqliteSessionAsync`：

- `LoadAllMessagesAsync` 读取整场（带舰长读取去重）；
- `BuildAnalysis`：总条数、用户统计、SC 数、分钟时间轴、Top 20 关键词；
- `BuildGiftAnalysis`：礼物/SC/舰长金额，优先 `total_coin`，舰长优先 toast；
- `BuildSongRequests`：以「点歌」开头的普通弹幕，去掉前缀和 `:：➖` 后作为歌名；
- 结果写入 `sessions.summary_json` / `sessions.gift_summary_json`，并重建该场次的 `song_requests`。

管理后台的「重新统计」可以对选中场次重复执行这一过程（只支持 `sqlite:` 路径，`redis:` 直播中场次会跳过）。

## 关键代码位置

| 主题 | 文件 |
| --- | --- |
| 录制器主流程 | `server_net/Services/BilibiliRecorder.cs` |
| 进程/实例管理 | `server_net/Services/ProcessManager.cs` |
| 账号池与 Cookie | `server_net/Services/BiliAccountService.cs` |
| B 站 API / WBI / buvid | `server_net/Services/BilibiliService.cs` |
| per-session SQLite | `server_net/Services/SessionDbService.cs` |
| 场次/统计/查询 | `server_net/Services/DanmakuService.cs` |
| protobuf 解码 | `server_net/Services/BiliProto.cs` |
| 限流 | `server_net/Services/BiliRateLimiter.cs` |
