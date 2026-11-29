---
title: 部署与运维
sidebar_position: 6
---

# 部署与运维

当前生产部署是**腾讯云轻量服务器 + 1Panel/OpenResty + Docker Compose 蓝绿双实例**，前端静态资源放在腾讯云 COS + CDN。本文只列仓库里真实存在的变量和步骤，不补充未实现的云服务。

:::warning 旧部署文档的过时点
旧 README 和部署说明里的 "MySQL 8" 已不适用。当前 Compose 启动的是 **PostgreSQL 16**；主库也可以通过 `DB_PROVIDER=sqlite` 回退到单文件 SQLite。旧文档里的 `BILI_COOKIE` 仍出现在 Compose 环境变量里，但当前代码不读取它，账号 Cookie 来自 `bili_accounts` 表。
:::

## 本地开发

### 依赖

| 依赖 | 版本/说明 |
| --- | --- |
| Node.js | `package.json` 没有 engines 限制；CI 使用 Node 20 |
| .NET SDK | 10.0（`net10.0`） |
| 数据库 | 默认 SQLite，无需额外服务；要用 PostgreSQL 需 16 |
| Redis | 单实例可不用，后端会启动内嵌 Garnet |

### 启动

```bash
# 后端（监听 3001）
cd server_net
dotnet run --urls "http://0.0.0.0:3001"

# 前端（Vite 固定 5200，代理 /api 和 /data 到 3001）
npm install
npm run dev
```

或使用仓库根目录的 `start.ps1`：先杀掉 3001/5200 端口占用进程，再分别开两个 PowerShell 窗口启动前后端。

`npm run dev:all` 用 `concurrently` 在同一终端启动两者。`npm run build` 只构建前端（`tsc && vite build`）；后端构建用 `dotnet publish`/`dotnet run`。

### 根目录 `.env`

`Program.cs` 在创建 Builder 之前读取：

1. `../server/.env`（相对 `server_net` 工作目录）
2. 否则 `../.env`

逐行 `KEY=VALUE`，忽略空行和 `#` 注释，支持单/双引号包裹。文件里的键会被写入当前进程的环境变量；同名键以**最后写入**为准（本地启动时会覆盖 shell 里已有的值）。Docker 容器内通常只加载 Compose 注入的环境变量，因为镜像不会复制仓库根目录的 `.env`。前端 Vite 变量在 `npm run dev`/`npm run build` 时由 Vite 自己读取 `.env`。

## 环境变量

### `.env.example` 中存在的变量

| 变量 | 作用 | 备注 |
| --- | --- | --- |
| `PORT` | 示例端口 3001 | 后端代码**不读取**；容器内实际由 Dockerfile 的 `ASPNETCORE_HTTP_PORTS=3001` 决定 |
| `VITE_API_BASE_URL` | 前端公开 API 基址 | 默认 `/api`；构建期注入；`normalizeApiBase` 会补 `/api` |
| `VITE_ADMIN_API_BASE_URL` | 管理端 API 基址 | 示例中注释掉；不配置时回退 `/api` |
| `ADMIN_TOKEN` | 管理端 token | 必填；缺失时 `/api/admin/*` 返回 500 |
| `TENCENT_SECRET_ID` | 腾讯云 SecretId | COS 上传与 CDN 刷新使用 |
| `TENCENT_SECRET_KEY` | 腾讯云 SecretKey | 同上 |
| `COS_BUCKET` | COS 桶名 | 必须完整桶名，如 `xxx-1316468658` |
| `COS_REGION` | COS 地域 | 如 `ap-shanghai` |
| `VITE_COS_BASE_URL` | 图片 CDN 域名 | 构建期注入；本地不配置会导致头像/封面不显示 |
| `DB_PROVIDER` | `postgres` / `sqlite` | 缺省 `sqlite`；Compose 里默认 `postgres` |
| `PG_CONNECTION` | Npgsql 连接串 | `DB_PROVIDER=postgres` 时必填 |
| `PG_DATABASE` / `PG_USER` / `PG_PASSWORD` | Compose 初始化 PostgreSQL | 只被 `docker-compose.yml` 使用 |
| `SQLITE_DB_PATH` | 主库 SQLite 文件 | 默认 `server/data/danmaku.db`；PG 模式下作为历史回退说明，不参与运行 |

### 代码支持但不在 `.env.example` 的变量

| 变量 | 作用 | 默认 |
| --- | --- | --- |
| `DATABASE_URL` | `PG_CONNECTION` 的备选名 | — |
| `EMBEDDED_REDIS_ENABLED` | 设为 `false` 关闭内嵌 Garnet，改用外部 Redis | 未设置 = 启用 |
| `REDIS_CONNECTION` | StackExchange.Redis 连接串 | `localhost:6379` |
| `DANMAKU_DIR` | per-session SQLite 根目录 | `../server/data/danmaku` |
| `DANMAKUS_NODE_CAPACITY` | 下发给采集端的默认并发连接数 | 10，范围 1–100 |
| `PUBLIC_BASE_URL` | 无代理头时 `core-config` 使用的对外 origin | — |

### appsettings 配置

`server_net/appsettings.json`：

| 键 | 默认 | 作用 |
| --- | --- | --- |
| `HealthCheck:IntervalSeconds` | 30 | 健康巡检间隔，最小 10 秒 |
| `Alert:WebhookUrl` | 空 | 非空时启用健康异常 webhook；相同签名不重复发 |

### 构建期 vs 运行期

- `VITE_*` 是 Vite 构建期变量，写成运行期环境变量不会改变已构建的静态文件。
- `TENCENT_*`、`COS_*` 是后端运行期变量，用于图片上传。
- 前端图片 URL 由 `VITE_COS_BASE_URL` 在构建时拼好；后端不会读它。
- `ADMIN_TOKEN` 是运行期变量，前后端都不应该把它写进构建产物。

## Docker Compose

`docker-compose.yml` 定义：

| 服务 | 镜像 | 说明 |
| --- | --- | --- |
| `postgres` | `postgres:16-alpine` | 主库；数据卷 `./server/pgdata`；不暴露端口，仅容器网络可达；`pg_isready` 健康检查 |
| `redis` | `redis:7-alpine` | 共享 Redis；`--appendonly no --save ""`（纯内存）；数据卷 `./server/redisdata`；`redis-cli ping` 健康检查 |
| `danmu-blue` | 本地构建 `danmu-viewer:latest` | 映射 `5200:3001` |
| `danmu-green` | 同一镜像 | 映射 `5201:3001` |

共同配置：

- `env_file: .env`。
- `volumes: ./server/data:/app/server/data`（场次库、日志、头像/封面本地缓存）。
- `depends_on` 等待 PostgreSQL/Redis healthy。
- `DB_PROVIDER=${DB_PROVIDER:-postgres}`；`PG_CONNECTION` 由 `PG_*` 拼出。
- `EMBEDDED_REDIS_ENABLED=false`；`REDIS_CONNECTION=redis:6379,abortConnect=false,connectTimeout=5000`。
- `TENCENT_*`、`COS_*`、`VITE_COS_BASE_URL`、`ADMIN_TOKEN`、`BILI_COOKIE`、`DANMAKU_DIR` 透传。
- 健康检查 `curl -f http://localhost:3001/api/health`，间隔 10s、超时 5s、重试 3 次、启动宽限 20s。
- `stop_grace_period: 30s`，配合应用 20 秒优雅停机。
- 默认网络是外部 `1panel-network`，由 1Panel 创建。

:::warning
正常情况下**只应有一个实例在跑**。如果手工执行 `docker-compose up -d`，会同时拉起 blue 和 green：数据安全（共享 PG/Redis/卷，`message_id` 去重），但会双倍录制、双倍消耗 B 站配额。启停顺序由 `.github/workflows/deploy.yml` 控制。
:::

### 单实例/小规模部署

可以不使用蓝绿：

```bash
docker compose up -d postgres redis danmu-blue
```

如果只用 SQLite 主库，把 `.env` 改成 `DB_PROVIDER=sqlite`，并删掉/忽略 `PG_CONNECTION`；Compose 仍会启动 postgres 容器，但应用不会连它。更省资源的做法是自行裁剪 compose，只保留 `danmu-blue` 和必需的 Redis。**不要**把 `EMBEDDED_REDIS_ENABLED` 设回 true 后跑多实例。

### Dockerfile

- 两阶段构建：`mcr.microsoft.com/dotnet/sdk:10.0` → `aspnet:10.0`，均走 `m.daocloud.io` 镜像。
- 安装 `curl` 仅用于 Compose 健康检查（aspnet 10 基础镜像不再自带）。
- `ENV ASPNETCORE_HTTP_PORTS=3001`、`EXPOSE 3001`。
- 入口 `dotnet Danmu.Server.dll`。
- 构建上下文是仓库根目录，`COPY server_net/ .`。

## COS / CDN

图片来源：

| 桶内路径 | 内容 | 生成方 |
| --- | --- | --- |
| `vup-avatar/{uid}.webp` | 120×120 头像缩略图 | `AvatarScheduler` |
| `vup-bg/{uid}.png` | 头像原图/背景 | `AvatarScheduler` |
| `vup-cover/{uid}.png` | 直播间封面 | `CoverScheduler` |

- 后台每 30 分钟检查一次，按文件修改时间/内存缓存控制到每天最多更新一次；每次只处理一个，避免集中打 B 站。
- 下载后先用 ImageSharp 处理，再 `CosService.UploadAsync` 上传；COS 未配置完整时只记 warning 并跳过上传。
- 前端通过 `VITE_COS_BASE_URL` 拼图片 URL；桶需要允许前端域名跨域读取。
- 前端静态资源也上传到同一个 COS 桶的根目录，由 CDN 加速。`deploy-frontend.yml` 会在上传前删除 `dist/vup-cover`、`dist/vup-bg`、`dist/vup-avatar`，避免覆盖后端管理的图片目录。

CDN 注意：

- 根路径 `/` 需要回源重写到 `/index.html`，否则会 `AccessDenied`。
- 前端使用 Hash 路由，COS 不需要为每个前端路由配置回源。
- 前端 `/api/...` 必须走独立 API 域名；如果打到 COS 会返回 `NoSuchKey`。

## 1Panel / OpenResty

### DNS

| 主机记录 | 类型 | 值 |
| --- | --- | --- |
| `@` | CNAME | 腾讯云 CDN 分配的 CNAME |
| `www` | CNAME | 同上或跳转 |
| `api` | A | 服务器公网 IP |

### API 反向代理

1Panel 新建反向代理站点：

- 域名：`api.ovodm.top`
- 代理地址：`http://127.0.0.1:5200`（蓝绿切换时由 upstream 指向 5200 或 5201）
- HTTP 80 → HTTPS 443，证书绑定 `api.ovodm.top`
- 安全组/防火墙放行 80、443

关键：**Core Runtime WebSocket 必须单独一个 location**，且放在通用 `location /` 之前：

```nginx
location ^~ /api/v2/core-runtime/ws {
    proxy_pass http://danmu_backend;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_connect_timeout 5s;
    proxy_send_timeout 3600s;
    proxy_read_timeout 3600s;
}

location ^~ / {
    proxy_pass http://danmu_backend;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_http_version 1.1;
    proxy_set_header Connection "";
    proxy_read_timeout 300s;
}
```

原因：通用 location 里的 `Connection ""` 会覆盖 `Connection: Upgrade`，握手返回普通 HTTP 而不是 101，danmakus 客户端会报 `Expected 101 status code`。

同时必须传 `X-Forwarded-Proto` / `X-Forwarded-Host`（或配置 `PUBLIC_BASE_URL`），否则 `core-config` 生成 `ws://` 地址，公网会被拦。

### 蓝绿 upstream

`deploy.yml` 在宿主机生成：

```nginx
upstream danmu_backend {
    server 127.0.0.1:5201 max_fails=2 fail_timeout=10s;
    server 127.0.0.1:5200 max_fails=2 fail_timeout=10s backup;
    keepalive 32;
}
```

写入 OpenResty 容器的 `conf.d/`（http 层），location 写入站点 proxy 目录（server 层）。`nginx -t` 通过后 `nginx -s reload` 平滑切流。

## GitHub Actions

### 前端 `deploy-frontend.yml`

触发：push 到 `master`，且改动 `src/**`、`public/**`、`index.html`、`package*.json`、`vite.config.*` 或工作流自身。

步骤：

1. Node 20，`npm install`。
2. `npm run build`，注入 `VITE_API_BASE_URL`、`VITE_ADMIN_API_BASE_URL`、`VITE_COS_BASE_URL`。
3. 删除 `dist/vup-cover`、`dist/vup-bg`、`dist/vup-avatar`。
4. 用 `zkqiang/tencent-cos-action` 上传 `./dist/` 到 COS 根目录。
5. `pip install tencentcloud-sdk-python`，执行 `.github/scripts/purge_cdn.py` 刷新 `CDN_PATHS`（默认 `https://ovodm.top/`）。

### 后端 `deploy.yml`

触发：push 到 `master`，改动 `server_net/**`、`Dockerfile`、`docker-compose.yml` 或工作流自身；也支持手动 `workflow_dispatch`。

当前脚本假设：

| 项 | 值 |
| --- | --- |
| 服务器目录 | `/opt/1panel/apps/danmu-tools` |
| OpenResty 容器 | `1Panel-openresty-pljd` |
| 代理配置目录 | `/www/sites/api.ovodm.top/proxy` |
| 源码下载 | `https://codeload.github.com/sfqy211/danmu_vue/tar.gz/{commit}` |
| 健康检查 | `http://127.0.0.1:5200/api/health` 或 `5201` |

流程：

1. 按 commit 下载源码，替换 `server_net/`、`Dockerfile`、`docker-compose.yml`。
2. 检查 blue/green 健康状态，判断当前活跃槽位和目标槽位。
3. `docker-compose build`。
4. `docker-compose up -d --no-deps danmu-{target}` 起新实例（旧实例继续服务）。
5. 最多等 180 秒，新实例 healthy 后直接探活。
6. 生成 upstream/location 配置，`docker cp` 进 OpenResty，`nginx -t` + `nginx -s reload`。
7. 停止旧槽位（`docker stop -t 30`），清理 legacy 单实例容器和悬空镜像。
8. 打印最近 20 行日志中的 `auth success` / `login auth` / `anonymous auth` 便于确认鉴权模式。

所需 Secrets：

```text
SERVER_IP
SERVER_USER
SERVER_SSH_KEY
VITE_API_BASE_URL
VITE_ADMIN_API_BASE_URL
VITE_COS_BASE_URL
TENCENT_SECRET_ID
TENCENT_SECRET_KEY
COS_BUCKET
COS_REGION
CDN_PATHS（可选，默认 https://ovodm.top/）
```

:::note
工作流写的是 `master` 分支和 `sfqy211/danmu_vue` 仓库。换仓库/分支时要同步改 `on.push.branches`、`codeload` URL 和服务器目录。
:::

## 上线检查清单

- `https://ovodm.top/` 首页可打开，`/index.html#/` 也可打开。
- 浏览器 Network 里 `/api/...` 指向 `https://api.ovodm.top/api/...`，不是 COS。
- `https://api.ovodm.top/api/health` 返回 `healthy`。
- `https://api.ovodm.top/api/vups` 返回数组。
- 管理后台能登录，`ADMIN_TOKEN` 与服务器环境一致。
- 账号列表里至少一个启用账号，且 `SESSDATA` 未过期。
- 录制中的房间在 `/api/recorders/status` 里显示 `online`；采集节点在后台「采集节点」页显示在线。
- 1Panel 的 WebSocket location 返回 101（可用 `curl -i -N -H "Connection: Upgrade" -H "Upgrade: websocket" ...` 粗测）。
- COS 桶根目录有 `index.html` 和 `assets/`；CDN 已刷新。
- 如果要换域名，先改 `VITE_API_BASE_URL`/`VITE_ADMIN_API_BASE_URL` 并重新构建前端，再改 DNS/CDN。

## 常见问题

| 现象 | 排查 |
| --- | --- |
| 首页 `AccessDenied` | CDN 根路径未回源到 `/index.html` |
| 前端 `/api` 返回 COS XML | API 域名没配或前端构建时用了相对路径 |
| `NoSuchBucket` | `COS_BUCKET` 不是完整桶名，或 `COS_REGION` 错误 |
| 容器一直 unhealthy 但服务正常 | 镜像里没有 curl；当前 Dockerfile 已安装 |
| API 一直 pending / HTTPS 不通 | DNS、1Panel 反代、443、证书、安全组逐项检查 |
| 录制器都在 `offline` | 账号全部冷却/无 Cookie，或 B 站风控；看 `/api/admin/bili-accounts/diagnose` |
| 采集端连不上 WS | 反向代理缺 Upgrade 头，或 `core-config` 返回了 `ws://` |
| 蓝绿切换后全站 404 | upstream/location 写错层级或写入空文件；检查 `nginx -t` 和配置文件大小 |
