---
title: 架构
sidebar_position: 2
---

# 架构

当前版本是**单体 ASP.NET Core 服务 + Vue 单页前端**。没有独立的录制 worker 进程：每个房间对应一个进程内的 `BilibiliRecorder` 实例，由 `ProcessManager` 统一持有；后台把录制实例也叫"录制进程"，但 `ProcessInfo.Pid` 实际取的是接收任务的 `Task.Id`，不是操作系统进程号。理解这一点对排查重启、优雅停机和分布式采集的避让逻辑很重要。

## 运行拓扑

```text
                        ┌──────────────────────────────┐
  浏览器 / 管理后台 ───▶ │ nginx / OpenResty (1Panel)    │
                        │  api.ovodm.top → 5200/5201    │
                        └──────────────┬───────────────┘
                                       │
                     ┌─────────────────┴──────────────────┐
                     │        danmu-blue / danmu-green    │
                     │        ASP.NET Core :3001          │
                     │  Controllers + BilibiliRecorder    │
                     │  ProcessManager / IngestService    │
                     └───────┬───────────────┬────────────┘
                             │               │
              ┌──────────────┴───┐     ┌─────┴──────────────┐
              │ PostgreSQL 16    │     │ Redis 7            │
              │ 元数据主库        │     │ 热缓冲/状态/分配    │
              └──────────────────┘     └────────────────────┘
                             │
              ┌──────────────┴────────────────────────────┐
              │ server/data/danmaku/{uid}/{开播时间}.db     │
              │ per-session SQLite（弹幕正文）              │
              └───────────────────────────────────────────┘

  前端构建产物 ──▶ 腾讯云 COS + CDN（生产）
                └─▶ 或由后端静态文件中间件直接托管 dist/
```

关键点：

- **主库**：EF Core 通过 `DB_PROVIDER` 选择 Npgsql（PostgreSQL）或 SQLite。Docker Compose 默认 `DB_PROVIDER=postgres`，`.env.example` 默认 `sqlite`；本地开发可以完全不用 PostgreSQL。
- **Redis**：单实例默认启动嵌入式 Garnet（监听 `127.0.0.1:6379`）；蓝绿/多实例必须设置 `EMBEDDED_REDIS_ENABLED=false` 并让两个实例连同一个 `REDIS_CONNECTION`，否则会话锁、心跳、房间分配会各自隔离。
- **弹幕正文**：不进入主库。`SessionDbService` 为每场直播维护一个 `.db` 文件，录制器持有连接并批量写入。
- **前端**：生产环境通常由 COS/CDN 提供静态文件，API 走独立域名；后端也保留静态文件与 SPA fallback 能力，方便单机或容器内直接访问。

## 目录与启动入口

| 路径 | 职责 |
| --- | --- |
| `src/main.ts` | 创建 Vue 应用、Pinia、Router、Element Plus，挂载 `#app` |
| `src/router/index.ts` | Hash 路由：`/`、`/vup-list`、`/vup/:uid`、`/vup/:uid/songs`、`/admin` |
| `src/layouts/MainLayout.vue` | 前台主布局：动态背景、侧边栏、顶栏、缩放容器 |
| `src/views/HomeView.vue` | 首页主播卡片与入口 |
| `src/components/DanmakuList.vue` | 弹幕回放主界面、虚拟滚动、筛选与分析面板 |
| `src/components/Sidebar.vue` | 主播选择、场次列表、时间范围筛选 |
| `src/components/SongRequests.vue` | 点歌历史 |
| `src/views/AdminView.vue` | 管理后台聚合页（仍是大单文件） |
| `src/api/danmaku.ts` | 公开 API 与 `adminApi`、字段归一化 |
| `src/stores/danmakuStore.ts` | 当前主播、场次、弹幕、SC、显示设置与分页状态 |
| `server_net/Program.cs` | 服务注册、数据库选择、WebSocket/SSE、静态文件、生命周期钩子 |
| `server_net/Controllers/` | 公开查询、管理端、采集端、danmakus 兼容层 |
| `server_net/Services/` | 录制、账号、场次库、采集、状态、健康检查、日志等 |
| `server_net/Data/` | EF Core `DanmuContext`、建库/补列、种子数据 |
| `server_net/Models/` | EF 实体、事件模型、DTO |

## 前端关键模块

### 路由与导航

```text
/                     HomeView（首页）
/vup-list             VupList（备用主播列表）
/vup/:uid             DanmakuList（该主播的场次回放）
/vup/:uid/songs       SongRequests（该主播的点歌历史）
/admin                AdminView（管理后台）
```

- 使用 `createWebHashHistory`，静态托管不需要额外的 history fallback 规则。
- `MainLayout` 只在 `/vup/` 下显示侧边栏；首页和列表页不显示顶栏，并启用动态背景。
- 主播选择写入 `localStorage.selectedStreamerUid`；显示偏好写入 `localStorage.danmu_display`。

### API 层

`src/api/danmaku.ts` 有两个 Axios 实例：

| 实例 | baseURL | 用途 |
| --- | --- | --- |
| `api` | `VITE_API_BASE_URL`（默认 `/api`） | 公开查询 |
| `adminApi` | `VITE_ADMIN_API_BASE_URL`（缺省回退 `/api`） | 管理端 |

- `normalizeApiBase` 会保证 baseURL 以 `/api` 结尾，避免部署时重复或漏掉前缀。
- 管理端 token 从 `localStorage.admin_token` 读取。同源请求同时带 `Authorization: <token>` 和 `?token=`；跨域请求只带 query token，避免预检头问题。后端两种都接受。
- `danmaku.ts` 内含大量 snake_case / camelCase / PascalCase 兼容逻辑，这是历史契约不统一留下的适配层；新增接口应保持后端的 camelCase/snake_case 约定，不要继续扩大兼容分支。

### 状态与回放

- `danmakuStore` 用 `shallowRef` 保存弹幕与 SC 大数组，避免 Vue 深度响应式代理带来的内存和性能开销。
- `loadSession` 默认只拉场次摘要；用户真正进入明细时才请求第一页弹幕，滚动到底部再 `loadMore`。
- 搜索、屏蔽用户、显示头像/财富等级/粉丝牌/表情都在前端完成；请求时也会带上 `excludeAvatar` 等参数让后端少返回字段。
- 回放页对十万级弹幕使用 `@tanstack/vue-virtual` 虚拟滚动。

### 管理后台

`AdminView.vue` 是单体页面，包含登录、健康巡检、房间/账号/节点/场次/点歌/更新日志/日志等所有面板。它目前没有拆成 composables 或子组件（风险台账 R1 仍然成立）。

## 后端关键模块

### 控制器

| 控制器 | 路由前缀 | 鉴权 | 职责 |
| --- | --- | --- | --- |
| `DanmakuController` | `/api` | 无 | 健康、录制器状态、场次、弹幕、点歌、主播、统计摘要 |
| `ChangelogController` | `/api` | 无 | 公开更新日志 |
| `AdminController` | `/api/admin` | `AdminAuthAttribute` | 房间、进程、场次、点歌、账号、节点、日志、健康检查 |
| `IngestController` | `/api/ingest` | `IngestAuthAttribute` | 采集端 HTTP 上报 |
| `DanmakusAccountController` | `/api/v2/account` | `IngestAuthAttribute` | danmakus 客户端账号中心兼容层 |
| `DanmakusStreamerStatusController` | `/api/v2/streamer-status` | `IngestAuthAttribute` | 批量开播状态查询 |

### 服务

| 服务 | 生命周期 | 职责 |
| --- | --- | --- |
| `ProcessManager` | Singleton | 录制实例字典、启动/停止/恢复、采集节点避让、优雅停机 |
| `BilibiliRecorder` | 每房间一个实例 | WebSocket 连接、心跳、事件解析、Redis 写入、SQLite 增量落盘 |
| `BiliAccountService` | Singleton | 账号池、TV 扫码、Cookie 导入/刷新、房间分配、失败冷却 |
| `BilibiliService` | HttpClient 注入 | B 站 API、WBI 签名、buvid、bili_ticket、弹幕 conf、房间信息 |
| `BiliRateLimiter` | Singleton | 出站 B 站请求的全局最小间隔（默认 500ms） |
| `DanmakuService` | Singleton | 场次创建/关闭、分页查询、统计与点歌提取、XML 导入 |
| `SessionDbService` | Singleton | per-session SQLite 建表/连接/批量写入/分页读取/导入 |
| `RedisService` | Singleton | Redis List/Hash/String 封装 |
| `LiveStatusService` | BackgroundService | 每 2 分钟轮询**没有本机录制器**的自动录制房间的开播状态，写内存与 Redis 缓存；可自动拉起录制器 |
| `HealthCheckService` | BackgroundService | 心跳/状态漂移巡检、webhook 告警 |
| `IngestService` | Singleton | HTTP 采集会话、事件入库、节点累计贡献、封盘 |
| `DanmakusRuntimeEndpoint` | 单例服务 | Core Runtime WebSocket 帧处理、鉴权、规则下发 |
| `DanmakusRoomAllocator` | Singleton | 多节点房间分配与本地录制器避让 |
| `DanmakusRuntimeRegistry` | Singleton | 节点在线会话、持有房间、活跃上报 |
| `DanmakusPresenceCleanupService` | BackgroundService | 每 30 秒清理超时节点 |
| `SessionAutoFinalizeService` | BackgroundService | 每 2 分钟检查采集会话，空闲 ≥10 分钟且已下播则封盘 |
| `AvatarScheduler` / `CoverScheduler` / `VupInfoScheduler` | BackgroundService | 头像、封面、粉丝/舰长/视频数的低频抓取与 COS 上传 |
| `EmbeddedRedisService` | IHostedService | 单实例启动 Garnet；多实例可关闭 |
| `BiliAccountBootstrapService` | IHostedService | 等 Redis 就绪后预加载账号并启动 Cookie 自动刷新 |
| `LogService` / `ChangelogService` / `AlertService` / `CosService` | Singleton | 日志、更新日志、告警、对象存储 |

### 启动顺序

1. `Program.cs` 在 `CreateBuilder` 之前读取 `../server/.env` 或 `../.env`，逐行写入环境变量。
2. 初始化 Serilog（控制台 + 每日滚动文件，保留 30 天，单文件 20MB）。
3. 选择数据库；注册所有单例、HttpClient 和后台服务。
4. 构建应用，注册 CORS（`AllowAll`）、WebSocket、静态文件、控制器、Core Runtime WS、日志 SSE、SPA fallback。
5. `DbInitializer.InitializeAsync`：`EnsureCreated` + 补 `sessions.uid` 列/索引/旧表，房间表为空时执行 `seed_vups_sqlite.sql`。
6. `ApplicationStarted` 后等待 Redis 就绪，再 `ProcessManager.RestoreRecordersAsync()`：并发（最多 3 个）检查自动录制房间是否在播，随后串行启动录制器（间隔 3 秒），跳过已被采集节点认领的房间。
7. `ApplicationStopping` 时调用 `GracefulShutdownAsync()`，最多等 20 秒把 Redis 尾部刷入 SQLite 并封盘。

:::warning
"自动恢复录制器"依赖主库里的 `rooms.auto_record = 1`。种子数据只在 `rooms` 表为空时插入；已有部署升级后不会覆盖用户配置。
:::

## 关键数据流

### 前台查询

```text
HomeView / Sidebar
  → GET /api/vups                主播卡片 + isLiving
  → GET /api/sessions            场次列表（按 uid/room/start 去重）
  → GET /api/summary?id=…        摘要、统计 JSON
  → GET /api/danmaku?id=…        分页弹幕（Redis 直播中 / SQLite 已结束）
  → 前端 filteredDanmaku 搜索与筛选
```

### 本机录制

```text
ProcessManager.StartRecorder
  → 解析房间身份（uid/name/roomId）
  → BiliAccountService 取房间绑定账号的 Cookie + UID
  → BilibiliService.GetDanmakuConfAsync 取 token/host
  → BilibiliRecorder.StartAsync
       → 等待开播（60s 轮询）
       → ConnectAsync：ws://host:2244/sub，op=7 鉴权
       → op=8：立即心跳 + StartRedisSession
            → Session 表插入/复用（FilePath=redis:…）
            → 打开 per-session SQLite
       → 事件写入 Redis List
       → 每 1 分钟按 dump_offset 增量写 SQLite
       → 下播/Stop：刷尾部 → 关连接 → 写 sqlite: 路径 → 统计
```

### 分布式采集

```text
采集节点（danmakus-core 或自研 HTTP 客户端）
  → WS /api/v2/core-runtime/ws 或 POST /api/ingest/*
  → IngestService 按 (uid, liveStartTime) 找/建 Session
  → SessionDbService.WriteBatchAsync 写入同一个 per-session SQLite
  → message_id 唯一索引丢弃重复
  → 所有节点结束后封盘；或 SessionAutoFinalizeService 自动封盘
```

### 管理后台

```text
AdminView 登录（ADMIN_TOKEN）
  → adminApi → /api/admin/*
  → ProcessManager / SessionDbService / BiliAccountService / IngestService
  → 日志查看走 /api/admin/logs/* 或 SSE
```

### 部署与静态资源

```text
GitHub Actions
  ├─ 前端：npm run build → dist → COS → CDN 刷新
  └─ 后端：SSH → 拉源码 → docker compose build → 起空闲槽位 → 健康检查
             → nginx upstream 切流 → 停旧槽位
```

## 设计约束

- **同一房间同一时刻只应有一个采集方**：本机录制器和采集节点二选一。`DanmakusRoomAllocator` 认领房间后会停掉本机同房间录制器；`ProcessManager.RestoreRecordersAsync` 和 `LiveStatusService` 也会跳过已被节点认领的房间。
- **场次身份是 `(uid, live_start_time)`**，不是"某台机器的一次录制"。`BilibiliRecorder` 用 `LiveStartTime` 生成 session key；采集端用同一个键归并。
- **Session 表不是弹幕正文库**：它保存标题、时间、FilePath、摘要 JSON、节点贡献；弹幕明细永远在 `.db`。
- **主库没有 EF Migrations**：靠 `EnsureCreated` + `DbInitializer.EnsureSchemaAsync` 的幂等补列/建索引。修改实体后必须考虑老库兼容。
- **前端不能直接访问 Redis/SQLite**：所有数据都经过 Controller/Service。
