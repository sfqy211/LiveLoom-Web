# LiveLoom Web / 万象台

B 站直播的公开文字归档。Rust 归档服务 + PostgreSQL + React 静态站，录制端是独立仓库
[LiveLoom Recorder](https://github.com/sfqy211/LiveLoom-Recorder)。访客按主播和北京时间找场次，
顺着时间线读当时的弹幕。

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
        │   ├── index.tsx          目录页接线（URL ↔ 筛选）
        │   ├── sessions.$sessionId.tsx   详情页接线（?category=）
        │   └── showcase.tsx       开发用组件总览（不进生产包）
        ├── components/
        │   ├── ui/                无头交互组件（Radix + shadcn）
        │   ├── danmaku/           一条事件的渲染：图片防盗链、财富等级、外链
        │   ├── directory/         目录页：按日期分组、行、状态文案
        │   ├── session/           详情页：头部、数据条、在线图、分区变更
        │   ├── session/timeline/  窗口级虚拟滚动、日期分隔、系统事件标记
        │   └── wallpaper.tsx      背景光晕（静态，随滚动做轻微视差）
        ├── lib/
        │   ├── api/               数据层：zod 校验、错误映射、TanStack Query hooks
        │   ├── format.ts          北京时间、数量、时长、日期标签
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
- **路径路由。** 页面是 `/`、`/sessions/{id}`；nginx 必须把未知路径回退到 `index.html`。
- **共享包走 npm。** `@danmaku-kit/ui` 发布在 npm 上，直接装；改共享包时在
  [DanmakuKit](https://github.com/sfqy211/DanmakuKit) 里改、升版本、发布，再在 `web/` 下升级依赖。
  不要再用本地 tgz 或 `file:` 依赖。

## 详细文档

接口、上传协议、部署排障、节点凭据、数据模型与设计取舍都写在文档站
<https://sfqy211.github.io/LiveLoom-Docs/> 的「LiveLoom Web → 新一代实现」下。
本文件只保留仓库结构与上手所需的最小信息。

## 许可

AGPL-3.0-or-later，详见 [LICENSE](LICENSE)。
