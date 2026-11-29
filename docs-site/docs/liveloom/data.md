---
title: 数据存储
sidebar_position: 4
---

# 数据存储

当前版本有**三套持久化状态**，不要混为一谈：

| 存储 | 内容 | 位置 |
| --- | --- | --- |
| 主库（PostgreSQL / SQLite） | 房间、场次元数据、点歌、账号、更新日志、采集节点 | `DB_PROVIDER` 决定；EF Core `DanmuContext` |
| 热缓冲（Redis / Garnet） | 录制中的事件 List、会话 meta、心跳、开播状态、房间账号分配 | `REDIS_CONNECTION` 或内嵌 Garnet |
| per-session SQLite | 每场直播的全部弹幕/礼物/SC/舰长明细 | `server/data/danmaku/{uid}/{yyyy-MM-dd HH-mm-ss}.db` |

:::warning 历史口径
旧 README、`重构方案.md`、`架构基线与风险台账.md` 写的是 "MySQL + JSONL 为主"。这两条都已过时：

- 主库现在由 `DB_PROVIDER=postgres` 选择 Npgsql（PostgreSQL），否则用 SQLite。Docker Compose 生产默认 PostgreSQL 16。
- 弹幕正文现在按场次写入 SQLite（ADR-3）。JSONL 不再参与读取，只保留一次性迁移工具和历史数据含义；XML 仅作为后台导入格式。
:::

## 主库表

`DanmuContext` 注册了 6 个 `DbSet`：

```csharp
Sessions, SongRequests, Rooms, BiliAccounts, ChangelogEntries, IngestNodes
```

项目**没有 EF Core Migrations**，启动时用 `EnsureCreatedAsync()` + `DbInitializer.EnsureSchemaAsync()` 做幂等建库/补列/建索引。改实体时要同时考虑老库：新列要么可空，要么有 SQL 默认值，要么在 `EnsureSchemaAsync` 里补。

### `rooms`

主播/房间配置。一个主播一行，`uid` 唯一。

| 列 | 类型 | 说明 |
| --- | --- | --- |
| `id` | int PK | 自增 |
| `room_id` | bigint | 真实房间号（短号会解析） |
| `uid` | text | 主播 UID，唯一索引 |
| `name` | text | 主播名（会随 B 站信息刷新） |
| `auto_record` | int | 1 = 自动录制；0 = 只保留配置 |
| `group_name` | text | 前台分组 |
| `playlist_url` | text | 歌单链接 |
| `sort_order` | int | 排序 |
| `remark` | text | 后台备注，优先于 `name` 展示 |
| `followers` | int | 粉丝数 |
| `guard_num` | int | 舰长数 |
| `video_count` | int | 视频数 |
| `last_live_time` | bigint | 最近开播时间（Unix ms） |
| `updated_at` | text | ISO 时间字符串 |

种子数据：`server_net/Data/seed_vups_sqlite.sql`。`DbInitializer` 只在 `rooms` 表为空时执行，已有部署不会覆盖用户配置。种子文件头部说明它由生产 MySQL 导出，是历史迁移产物。

### `sessions`

场次元数据。**弹幕正文不在这里**。

| 列 | 类型 | 说明 |
| --- | --- | --- |
| `id` | int PK | 自增 |
| `room_id` | text | 房间号（字符串，兼容历史） |
| `uid` | text | 主播 UID |
| `title` | text | 直播标题 |
| `user_name` | text | 主播名 |
| `start_time` | bigint | 场次开始（Unix ms）；对录制器是开播时间 |
| `end_time` | bigint | 结束时间；`0`/`NULL` 表示进行中 |
| `file_path` | text | `redis:…` / `sqlite:…` / 历史 `ingest:…` |
| `summary_json` | text | 弹幕统计 JSON |
| `gift_summary_json` | text | 营收统计 JSON |
| `created_at` | text | 创建时间字符串 |
| `node_id` | text | 采集节点标识；空 = 中心本机录制 |
| `live_start_time` | bigint | B 站下发的开播时间，用于多节点归并 |
| `provider_nodes` | text | 节点贡献 JSON 数组 |

索引：

- `(uid, live_start_time)` 普通联合索引（不是唯一约束，历史数据可能重复）。
- `sessions.uid` 单列索引（`DbInitializer` 补建）。

`file_path` 的三种前缀：

| 前缀 | 含义 | 读取方式 |
| --- | --- | --- |
| `redis:` | 正在录制 | 从 Redis List 读，内存去重后分页 |
| `sqlite:` | 已落盘/已导入 | 从 per-session `.db` 读 |
| `ingest:` | 旧版采集路径 | 当前只作为过渡态；`IngestService` 会尽快改写成 `sqlite:`。`GetDanmakuPagedAsync` 对 `ingest:` 会按 `(uid, startTime)` 推导规范文件名后读取 |

任何其他路径（裸 JSONL/XML）都会返回空结果，不再兼容读取。

### `song_requests`

点歌记录。由 `BuildSongRequests` 从场次弹幕中提取，也可以在后台手工增删改。

| 列 | 类型 | 说明 |
| --- | --- | --- |
| `id` | int PK | 自增 |
| `session_id` | int? | 关联场次 |
| `room_id` | text | 房间号 |
| `user_name` | text | 点歌人昵称 |
| `uid` | text | 点歌人 UID |
| `song_name` | text | 歌名 |
| `singer` | text | 歌手（后台可填） |
| `created_at` | bigint | 点歌时间（Unix ms） |

提取规则很朴素：普通弹幕文本以「点歌」开头，去掉前缀和 `:：➖` 后非空即记录。没有接入外部歌单或点歌机。

### `bili_accounts`

B 站账号池。

| 列 | 类型 | 说明 |
| --- | --- | --- |
| `uid` | bigint PK | B 站 UID |
| `name` | text | 昵称 |
| `face` | text | 头像 URL |
| `access_token` | text | OAuth access token |
| `refresh_token` | text | OAuth refresh token |
| `cookie_json` | text | Cookie 键值 JSON |
| `expires_at` | timestamp | `SESSDATA` 过期时间 |
| `is_active` | bool | 全局默认账号，同一时刻只有一个 |
| `is_enabled` | bool | 是否参与录制分配 |
| `created_at` / `updated_at` | timestamp | 时间 |

`is_active` 和 `is_enabled` 是两套独立语义：可以多个账号同时启用，但只有一个"默认"；停用账号会自动清掉默认标记。

### `changelog_entries`

后台维护的更新日志。

| 列 | 类型 | 说明 |
| --- | --- | --- |
| `id` | int PK | 自增 |
| `version` | text | 版本号，如 `v2.8` |
| `date` | timestamp | 发布日期 |
| `content` | text | 内容，多行文本 |
| `created_at` | timestamp | 创建时间 |

公开接口 `GET /api/changelog` 直接返回该表，按日期倒序。

### `ingest_nodes`

采集节点凭据。Token 明文只在创建时返回一次，库里只存 SHA256。

| 列 | 类型 | 说明 |
| --- | --- | --- |
| `id` | int PK | 自增 |
| `node_id` | text | 节点标识，唯一索引 |
| `name` | text | 展示名 |
| `token_hash` | text | Token 的 SHA256 十六进制 |
| `is_enabled` | bool | 停用后立即拒绝该节点 |
| `last_seen_at` | bigint | 最近心跳/鉴权（Unix ms） |
| `total_events` | bigint | 累计实际入库条数（不是客户端自报） |
| `created_at` | text | 创建时间 |

## Redis / Garnet

### Key 一览

| Key | 类型 | 写入方 | 说明 |
| --- | --- | --- | --- |
| `danmaku:session:{uid}:{liveStartTs}:list` | List | `BilibiliRecorder` | 录制中的事件 JSON，`RPUSH` 追加 |
| `danmaku:session:{uid}:{liveStartTs}:meta` | Hash | `BilibiliRecorder` | `uid`、`room_id`、`real_room_id`、`room_title`、`user_name`、`video_start_time`、`recording_start_time`、`start_time_is_fallback`、`dump_offset` |
| `danmu:live:{uid}` | String | `RedisService.SetLiveSessionKeyAsync` | 当前活跃 session key，用于恢复 |
| `recorder:heartbeat:{uid}:{roomId}` | String + TTL | `BilibiliRecorder` | Unix ms 心跳；TTL 20 秒，每 10 秒刷新 |
| `live:status:{roomId}` | Hash | `LiveStatusService` | `room_id`、`live_status`、`live_start_time`、`updated_at` |
| `recording:alloc` | Hash | `BiliAccountService` | field = 房间 UID，value = 账号 UID；启动时恢复 |

### 生命周期

- `:list` / `:meta` 没有 TTL；正常结束时删除，异常残留由下一次同场恢复或人工清理。
- 心跳 TTL 20 秒，健康检查容差 25 秒；超过即判定 stale。
- `live:status` 没有 TTL，但 `LiveStatusService` 内存缓存 3 分钟，后台每 2 分钟刷新。
- `recording:alloc` 没有 TTL；只保存房间→账号的粘性分配，不保存账号池本身。
- 单实例默认启动嵌入式 Garnet（`127.0.0.1:6379`）。多实例/蓝绿必须 `EMBEDDED_REDIS_ENABLED=false`，否则每个实例各有一份 Redis，会话锁和心跳全部隔离。

## per-session SQLite

### 路径

```text
{DANMAKU_DIR}/{uid}/{yyyy-MM-dd HH-mm-ss}.db
```

- `DANMAKU_DIR` 默认 `../server/data/danmaku`（相对 `server_net` 工作目录）。
- 文件名使用**直播开始时间**，不含标题，避免标题变化导致同一场分裂。
- XML 导入的文件名带标题后缀，见下文。
- 每个 `.db` 还会有 `-wal` / `-shm` 旁文件。

### 表 `danmaku_messages`

| 列 | 类型 | 说明 |
| --- | --- | --- |
| `id` | INTEGER PK AUTOINCREMENT | 分页/排序 |
| `type` | TEXT | `comment` / `super_chat` / `gift` / `guard` / `gift_combo`（历史） |
| `timestamp` | INTEGER | Unix ms |
| `user` | TEXT | 昵称 |
| `uid` | TEXT | UID |
| `text` | TEXT | 弹幕/SC 文本 |
| `text_jpn` | TEXT | SC 日语/机翻 |
| `name` | TEXT | 礼物/舰长名 |
| `count` | INTEGER | 数量 |
| `price` | REAL | 原价（元） |
| `is_price_total` | INTEGER | 0 单价 / 1 总价 |
| `total_coin` | REAL | 实付总价（元） |
| `discount_price` | REAL | 折扣单价（元） |
| `guard_level` | INTEGER | 1 总督 / 2 提督 / 3 舰长 |
| `medal_level` / `medal_name` | INTEGER / TEXT | 粉丝牌 |
| `coin_type` | TEXT | `gold` / `silver` |
| `duration` | INTEGER | SC 停留秒数 |
| `face` | TEXT | 头像 URL |
| `emots` | TEXT | 表情 JSON |
| `dm_type` | INTEGER | 0 文本 / 1 表情 |
| `raw_command` | TEXT | 原始命令名 |
| `ul_level` / `wealth_level` | INTEGER | 用户等级/财富等级 |
| `medal_anchor` / `medal_room_id` / `medal_guard_level` / `medal_is_light` / `medal_anchor_uid` | | 粉丝牌扩展字段（代码仍写入，ADR 曾计划精简但未删除） |
| `message_id` | TEXT | B 站消息唯一 ID 或确定性兜底键 |

索引：

```sql
CREATE INDEX idx_danmaku_timestamp ON danmaku_messages(timestamp);
CREATE INDEX idx_danmaku_type ON danmaku_messages(type);
CREATE UNIQUE INDEX ux_danmaku_message_id
  ON danmaku_messages(message_id) WHERE message_id IS NOT NULL;
```

- 部分唯一索引：`NULL` 不参与唯一约束，兼容历史数据。
- `INSERT OR IGNORE`：多节点重复上报同一条消息自动丢弃。
- 老场次库没有 `message_id` 列时，`EnsureMessageIdColumnAsync` 先 `ALTER TABLE ADD COLUMN` 再建索引。

### 连接与写入参数

```sql
PRAGMA journal_mode=WAL;
PRAGMA busy_timeout=15000;
PRAGMA synchronous=NORMAL;
```

- WAL 允许"多读者单写者"；蓝绿重叠期两个实例同时写同一个场次库时，写锁等待而不是立即报错。
- `synchronous=NORMAL` 在 WAL 下崩溃最多丢最后几条，不会损坏库，适合高频批量写入。
- 每个 uid 的活跃连接由 `SessionDbService` 缓存并复用；只有切换场次文件才关闭旧连接。采集端断线时**不关闭**连接，避免把本机录制器手里的连接一起关掉。
- 写入在一个事务内批量 INSERT；舰长去重也在同一事务内完成。

### 读取

- `GetPagedAsync` 只返回 `('comment','super_chat','gift','guard','gift_combo')`，按 `timestamp ASC, id ASC` 排序。
- 读取时应用 `GuardDedupSql`：同 `uid + timestamp + guard_level` 已有 `USER_TOAST_MSG` 的 `GUARD_BUY` 不再返回。
- 行到 `DanmakuMessage` 的映射会把 `gift` 归一成 `give_gift`。这是为了兼容前端历史字段；**库里的 type 仍是 `gift`**。
- 表不存在（迁移失败留下空壳）时返回空列表并打 warning，不抛 500。

## JSONL / XML 兼容与迁移

### 当前行为

| 格式 | 当前用途 |
| --- | --- |
| JSONL | 不再读取。`DanmakuService` 对裸 JSONL 路径返回空结果。仓库保留 `Tools/MigrateJsonlToSqlite.cs` 用于一次性迁移 |
| XML | 仅后台导入：`POST /api/admin/sessions/upload-xml`、`POST /api/admin/sessions/{id}/replace-xml`；解析后写入 SQLite，再重算统计 |

XML 解析支持：

- 元数据标签 `<room_title>`、`<user_name>`、`<room_id>`、`<uid>`、`<video_start_time>`；
- 弹幕 `<d p="..." user="..." uid="..." timestamp="...">文本</d>`；
- SC/礼物/舰长的历史标签按 `ParseLegacyXmlContent` 的分支处理。

导入使用临时文件 `Path.GetTempPath()/danmu-session-imports/{guid}.xml`，上传限制 512MB，只接受 `.xml`。导入过程先写 `{db}.tmp`，`wal_checkpoint(TRUNCATE)` 后原子替换，失败时清理临时文件。

### 一次性迁移工具

`server_net/Tools/MigrateJsonlToSqlite.cs` 实现了：

- 遍历主库 `sessions` 中 `file_path` 不是 `sqlite:`/`redis:` 的记录，按路径在 `DANMAKU_DIR` 下找到源 `.jsonl` / `.xml`；
- 按 Session 的路径找到源文件，解析后写入 `sqlite:{uid}/{file}.db`；
- 已是 `sqlite:` 的跳过；`redis:` 活跃会话跳过；源文件不存在计入 missing；
- 支持 `--dry-run`、`--delete-source`、`--danmaku-dir <PATH>`、`--verbose`；
- 默认不删除源文件。

:::warning 入口未接
当前 `Program.cs` **没有** `migrate-jsonl` 命令行入口；`MigrateJsonlToSqlite.RunAsync` 也未被任何代码调用。要执行迁移，需要先补一个入口（或在独立小程序里调用 `RunAsync`），不要直接假设 `dotnet run -- migrate-jsonl` 可用。迁移前先备份 `server/data` 和主库。
:::

### 从旧 MySQL 迁到 PostgreSQL

仓库里**没有** MySQL→PostgreSQL 的自动迁移代码。可选路径：

1. 用 `mysqldump` / pgloader 等外部工具把旧表导入 PostgreSQL，保持列名一致（实体使用 `[Column("snake_case")]`）。
2. 或者只保留 `server/data/danmaku` 下的场次库和 XML，重新导入房间/账号配置，让后台重新生成 `sessions` 与统计。

无论哪种方式，`sessions.file_path` 必须指向 `sqlite:` 路径，旧的裸 JSONL/XML 路径不会被查询层识别。

## 去重键

跨节点、跨重传、跨本机/采集端，必须使用同一套键，否则唯一索引挡不住重复。

| 消息 | `message_id` 来源 |
| --- | --- |
| `DANMU_MSG` | `info[0][15].extra.id_str`；缺失时 `fp-SHA256("{uid}\|{timestamp}\|{text}")` 前 12 字节（24 位十六进制） |
| `SEND_GIFT` | `data.tid`，回退 `data.rnd` |
| `SEND_GIFT_V2` | `gift_items[].tid`（protobuf 字段 9，string 或 varint 都兼容） |
| `SUPER_CHAT_MESSAGE` / `_JPN` | `data.id`（两种下发同 id） |
| `GUARD_BUY` | `guard-{uid}-{start_time}-{guard_level}` |
| `USER_TOAST_MSG` | `toast-{uid}-{start_time}-{guard_level}` |

兜底指纹要求**两侧实现完全一致**：

- 本机：`BilibiliRecorder.BuildFallbackMessageId`
- 采集端映射：`DanmakusEventMapper.BuildFallbackMessageId` 直接复用前者

实际约 70% 的 `DANMU_MSG` 没有 `id_str`，会走内容指纹。指纹碰撞概率略高于真实 ID，但同一场直播的多节点数据仍能正确合并。

舰长还有一层"购买键"去重：`uid + timestamp + guard_level`，只保留 `USER_TOAST_MSG`（实付价）。这一层不依赖 `message_id`，用于兜底 GUARD_BUY/TOAST 分属不同批次或不同节点的情况。

## 容量与清理

- `sessions`/`song_requests` 随场次增长；没有自动归档任务。删除场次会同时删除其点歌记录和 `sqlite:` 场次库文件（含 `-wal/-shm`）。
- `rooms`、`bili_accounts`、`ingest_nodes` 体量很小。
- Redis 的 list 在正常收尾时删除；异常残留需要人工按 `danmaku:session:*` 清理。
- Serilog 日志按天滚动，保留 30 天，单文件 20MB。
- COS 上的头像/封面按 uid 覆盖写，不会无限增长。
