# LiveLoom Web / 万象台

B 站直播的公开文字归档。Rust 归档服务 + PostgreSQL + React 静态站，录制端是独立仓库
[LiveLoom Recorder](https://github.com/sfqy211/LiveLoom-Recorder)。访客先从首页搜主播（名字 / UID / 直播间号），
在名录里看他的场次，再顺着时间线读当时的弹幕。

- 文档站：<https://sfqy211.github.io/LiveLoom-Docs/>
- 产品需求：[REQUIREMENTS.md](REQUIREMENTS.md)
- 第一版开发与验收：[DEVELOPMENT.md](DEVELOPMENT.md)
- 生态：录制节点 [LiveLoom Recorder](https://github.com/sfqy211/LiveLoom-Recorder) ·
  桌面客户端 [DeskRadio](https://github.com/sfqy211/DeskRadio) ·
  共享内核 [DanmakuKit](https://github.com/sfqy211/DanmakuKit)

## 项目结构

```text
LiveLoom-Web/
├── src/            Rust 归档服务（axum + sqlx，数据库为唯一事实来源）
│                   profiles.rs 维护主播的「所属社团 / 分区」
│                   auth.rs / accounts.rs 账号、设备凭据与持久会话
│                   submissions.rs 按录制批次查看来源、撤回及重放
│                   subtitles.rs / analyses.rs 字幕批次与 AI 分析报告入库及公开查询
├── contract/       上传协议（liveloom-contract，发布到 crates.io）
├── tests/          服务端集成测试（默认 ignore，需一次性 Postgres）
├── deploy/         nginx 配置（静态站 + /api 反代 + SPA 路径回退）
└── web/            React 静态展示站
    ├── index.html / vite.config.ts / tsconfig.json / eslint.config.js
    ├── components.json             shadcn 配置
    ├── .impeccable.md              设计基准（动 UI 前先读）
    ├── public/                    静态资源（含 80 个财富等级图标）
    └── src/
        ├── main.tsx               入口、QueryClient、路由、旧 hash 链接兼容
        ├── index.css              设计系统：调色板 → 语义 token → 材质
        ├── routes/                文件路由
        │   ├── __root.tsx         外壳：文档头、壁纸、main、页脚、404、错误页
        │   ├── index.tsx          首页：全站统计 + 边打边搜（选中候选直接进主播详情）
        │   ├── streamers.tsx      主播名录接线（?q= 搜索；命中唯一一位时跳详情）
        │   ├── streamers_.$uid.tsx      主播详情接线（?range= / ?day= / ?page=）
        │   ├── admin.tsx          管理面板（登录 / 主播归属 / 场次撤回）
        │   ├── sessions_.$sessionId.tsx  场次详情接线（?category=）
        │   └── showcase.tsx       开发用组件总览（不进生产包）
        ├── components/
        │   ├── ui/                无头交互组件（Radix + shadcn）
        │   ├── danmaku/           一条事件的渲染：图片防盗链、财富等级、外链
        │   ├── overview/          首页：统计卡、24 小时热度图、搜索
        │   ├── streamers/         主播名录与详情：活跃度点阵、时间段筛选、场次卡片
        │   ├── admin/            管理面板：登录、主播归属维护、场次撤回/恢复
        │   ├── session/           详情页：头部、数据条、在线图、分区变更
        │   ├── session/timeline/  窗口级虚拟滚动、日期分隔、系统事件标记
        │   └── wallpaper.tsx      背景光晕（静态，随滚动做轻微视差）
        ├── lib/
        │   ├── api/               数据层：zod 校验、错误映射、TanStack Query hooks
        │   ├── format.ts          北京时间、数量、时长、日期标签
        │   ├── nav.ts             主导航项
        │   ├── search-params.ts   URL 上 search 参数的纯字符串读写
        │   └── theme.ts           明暗主题
        └── test/                  测试垫片与 MSW 假响应
```

分层原则：**`lib/api` 管取数和校验 → `components/*` 管画 → `routes` 只做 URL 接线**。
页面不直接调 `fetch`，组件不读 URL。

## 快速开始

### 前后端一起跑（Docker）

需要 Linux 容器模式的 Docker 和 Compose。首次部署先生成凭据，命令只在 `.env` 缺失时写入：

```powershell
if (-not (Test-Path -LiteralPath '.env')) {
    $settings = foreach ($name in 'POSTGRES_PASSWORD', 'LIVELOOM_ADMIN_TOKEN') {
        $secret = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
        "$name=$secret"
    }
    Set-Content -LiteralPath '.env' -Value $settings -Encoding utf8
}
docker compose build
docker compose up -d --wait
```

站点 <http://127.0.0.1:4173/>，API 健康检查 <http://127.0.0.1:8080/health>。
两个端口默认只监听本机。

### 首页缓存与延迟

Compose 默认启动 PostgreSQL 和 Redis。直接运行 API 时，从当前目录的 `.env` 读取配置，进程环境变量优先。
原生启动需要 `DATABASE_URL` 和 `LIVELOOM_ADMIN_TOKEN`。默认使用 `redis://127.0.0.1:6379`，
端口空闲时会从 PATH 启动仅监听本机的 `redis-server`，退出时一并关闭。指定其他
`LIVELOOM_REDIS_URL` 可连接已有服务，显式留空可关闭 Redis。Redis 不可用时自动回退到 PostgreSQL 并尝试重连。

- API 进程最多使用 16 个 PostgreSQL 连接。首次升级在迁移事务中按场次和小时回填历史事件，期间写入会等待。
  之后由数据库触发器随新增事件更新汇总，重复上报的事件只计一次。
- 首页按 24 小时、7 天和 30 天分别缓存，启动时预热 24 小时。录制期间合并约一秒内的更新，后台刷新已有快照。
  撤回、恢复场次立即清缓存，缓存有效期上限为 60 秒。可在浏览器网络面板查看 `X-Overview-Cache`，
  `HIT` 表示命中，`MISS` 表示回源后存入 Redis，`BYPASS` 表示直接使用数据库结果。
- 顶栏每 30 秒访问 `/api/v1/ping` 测量 HTTP 往返，接口只返回 204。`/health` 用于检查数据库连通性。
  CDN 可长期缓存 `/assets/` 下的带哈希资源，入口 HTML 需重新验证，`/api/` 应透传至 API。

### 站点公告与页脚

超级管理员登录 `/admin` 后，可在「公告管理」中发布、编辑和删除纯文本公告，操作会写入审计日志。标题最多 100 字，正文最多 5000 字。新公告在站点面板按发布时间倒序显示，访客打开面板后，当前浏览器会记住已读记录。编辑保留原有已读状态。前台每分钟检查一次，打开面板时也会刷新。

公开读取使用 `GET /api/v1/announcements`。管理列表与发布使用 `GET` 和 `POST /api/v1/admin/announcements`，编辑与删除使用 `PUT` 和 `DELETE /api/v1/admin/announcements/{id}?revision={revision}`。版本冲突返回 HTTP 409，需重新获取最新列表。

在前端构建环境中设置 `VITE_ICP_NUMBER` 可在页脚中央显示备案号和查询链接。未配置时该位置留空。

### 只跑前端（对接本机 API）

```bash
cd web
npm install
npm run dev      # http://127.0.0.1:5173，/api 代理到 127.0.0.1:8080；/showcase 是组件总览
npm run build    # 类型检查 + 构建
npm test         # 单元测试
npm run lint
```

## 约定

- **数据库是唯一事实来源。** 归档不写静态 JSON：查询全部走 API。API 不可用时前端拿不到数据，
  这是刻意的取舍——静态文件会把弹幕里的用户信息暴露成可公开下载的资源。
- **时间是北京时间。** 场次按 `live_start_ms` 的北京日期分组，前端展示一律固定时区，
  与访客所在时区无关。
- **事件是 Unix 秒。** 毫秒只出现在传输层的开播锚点与内部排序。
- **路径路由。** 页面是 `/`、`/streamers`、`/streamers/{uid}`、`/sessions/{id}`、`/admin`；
  nginx 必须把未知路径回退到 `index.html`。
- **公开站点只读。** 访客可直接浏览。主播收藏与主题偏好只保存在当前浏览器。
- **公开导航只有首页和主播名录。** 场次不单列：每场直播属于某位主播，从主播详情的
  时间段筛选里进去。首页搜索是边打边搜，选中候选直接进主播详情。
- **账号入口为 `/admin`。** 空库或首次升级后，用服务器的 `LIVELOOM_ADMIN_TOKEN` 一次性创建超级管理员。
  此后网页登录使用用户名和密码，原密钥仅用于节点运维 API。密码存为 Argon2id 哈希。
  HttpOnly、SameSite=Strict 的会话 cookie 有效期为 12 小时，服务端在 PostgreSQL 保存会话摘要。
  修改密码或角色后，该账号的所有网页会话失效。设备凭据可单独撤销。
- **主播归属是「人」的属性**（`ll_streamer_profiles`）：社团 `org` 与分区 `division` 各自独立，
  `org` 为空就是「个人势/其他社团」，个人势/其他社团也允许有分区。写入口
  `PUT /api/v1/admin/streamers/{uid}/profile`（需管理员会话）。
- **撤回是软删**（`ll_sessions.withdrawn_at_ms`）：公开查询全部过滤已撤回的场次，
  管理端仍然看得见并能恢复；`ll_withdrawals` 仍然是「这一场不许再上传」的墓碑。
- **共享包走 npm。** `@danmaku-kit/ui` 发布在 npm 上，直接装；改共享包时在
  [DanmakuKit](https://github.com/sfqy211/DanmakuKit) 里改、升版本、发布，再在 `web/` 下升级依赖。
  不要再用本地 tgz 或 `file:` 依赖。

## 账号与录制来源

- 贡献者可以在网页查看自己的设备和提交。管理员还可管理主播、撤回或恢复整场直播、逐份审核提交。
  超级管理员还可以创建账号、生成贡献者邀请码、更改其他账号的角色、管理全站设备和查看操作日志。
- 现有录制端可使用网页「我的设备」生成的单台设备凭据。原有独立节点凭据继续有效，历史数据保留原有来源。
- 录制端云端认证接口为 `POST /api/v1/recorder/login`。发送 JSON 字段 `username`、`password` 和
  `device_name`。使用邀请码首次注册时再传 `invitation`，由超级管理员生成，24 小时内限用一次。
  每次成功会签发新的设备 ID 和一次性展示的 `token`，按现有 Bearer 协议上传至 `POST /api/v1/batches`。
  按设备保存并复用该凭据，同一账号的设备通过服务端绑定统一归属。
- 有效批次默认合并，同一场次按消息 ID 去重，冲突内容会被拒绝。在场次的「查看提交」里可排除或恢复单份批次。
  同一批次重试保留审核决定。撤回所有来源后，空场次仅在管理端可见。整场撤回状态单独保留。
  升级后需额外保存批次原文。旧批次仅有摘要，旧数据作为不可拆分的基线保留。
- `GET /api/v1/recorder/me`（节点 Bearer）：录制端查询自己的设备名称、绑定的账号与已上传的弹幕批次 / 字幕批次 /
  AI 报告数量；被撤销的设备直接 401。Recorder 控制台的「中心站账号与设备绑定」直接调用 `/api/v1/recorder/login`
  登录并自动保存设备凭据，无需手工复制节点令牌。
- TODO：账号及 IP 黑名单与解封。

## 默认采集房间

超级管理员在管理面板的「默认房间」中添加房间号、编辑备注、启用或停用房间。初始列表为空。
管理接口为 `GET /api/v1/admin/default-rooms` 和 `PUT /api/v1/admin/default-rooms`，每次保存一个房间，
例如 `{"room_id":"1001","remark":"主直播间","enabled":true}`。

Recorder 通过设备 Bearer 凭据访问 `GET /api/v1/node/rooms`，读取 `rooms` 数组。
停用的房间继续下发，以便已同步的节点停止对应任务。节点保留本地手动添加的房间设置，跳过用户在本地删除的默认房间。

## 字幕与 AI 解析

场次详情的「直播内容」显示字幕批次和 AI 报告数量，展开后可按文字搜索字幕，或按时间查看摘要、高光、话题和关键词。
「我的设备」和「录制设备」显示各设备已入库的弹幕批次、字幕批次和 AI 报告数量。


阶段二产物与弹幕批次分开接收、去重：同样使用设备 Bearer 凭据（`require_node`），认证、场次归属（按
`(streamer_uid, live_start_ms)` 归到同一个 `session_id`）与撤回墓碑规则一致；撤回的场次返回 `410`，公开读取过滤。

- `POST /api/v1/subtitles`：接收 Recorder 的 `SubtitleBatch`（`batch_id`、`room_id`、`streamer_uid`、`live_start_ms`、
  `window_start_ms/end_ms`、`segments[]`）。按 `batch_id` 幂等去重：同 `batch_id` 相同载荷返回 `duplicate: true`，
  不同载荷 `409`；载荷夹带凭据键或时间/分段非法返回 `422`。场次不存在时按批次里的主播名与标题自动建场次。
- `POST /api/v1/analyses`：接收 `AiAnalysisReport`（`summary`、`highlights[]`、`topics[]`、`keywords[]`、
  `provider`/`model`/`generated_at_ms`/`chat_tokens_used`）。按 `(session_id, generated_at_ms)` 幂等去重，
  同一时刻内容不同返回 `409`。
- `GET /api/v1/sessions/{id}/subtitles`：公开读取该场次全部字幕分段（按 `start_ms` 排序，含 `batch_count`）。
- `GET /api/v1/sessions/{id}/analyses`：公开读取该场次全部 AI 分析报告（按窗口与生成时间排序）。
  仅凭分析报告建出的占位场次保持隐藏（`merge_empty = true`），等弹幕或字幕批次带来主播名与标题后转为可见。

## 详细文档

接口、上传协议、部署排障、节点凭据、数据模型与设计取舍都写在文档站
<https://sfqy211.github.io/LiveLoom-Docs/> 的「LiveLoom Web → 新一代实现」下。
本文件只保留仓库结构与上手所需的最小信息。

## 许可

AGPL-3.0-or-later，详见 [LICENSE](LICENSE)。
