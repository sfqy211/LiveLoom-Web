# LiveLoom Web / 万象台

LiveLoom（万象）的直播文本归档平台。首版由 Rust Recorder、PostgreSQL 归档服务和 React 静态展示站组成。用 Recorder 采集 B 站弹幕，多个节点可以补全同一场归档。访客按主播和北京时间筛选场次，再按官方时间阅读文本。

- [第一版开发与验收](DEVELOPMENT.md)
- [产品需求](REQUIREMENTS.md)
- [文档站](https://sfqy211.github.io/LiveLoom-Docs/)
- [独立桌面客户端 DeskRadio](https://github.com/sfqy211/DeskRadio)
- [共享内核 DanmakuKit](https://github.com/sfqy211/DanmakuKit)

## 共享内核

前端、API 服务与 Recorder 都使用 [DanmakuKit](https://github.com/sfqy211/DanmakuKit) 的同一份实现。**归档事件就是客户端的 `DanmakuEvent`**：Recorder 不再自带解析器，直接调用 `danmaku_kit::protocol::parse_danmaku_events`，把客户端 `danmaku-received` 里那一个对象原样上传、原样发布。

| 包 | 消费方式 | 用途 |
| --- | --- | --- |
| `danmaku-kit` | crates.io，精确版本（根与 `recorder/Cargo.toml`、`contract/Cargo.toml`） | 协议解包、事件解析、时间归一 |
| `@danmaku-kit/ui` | `web/vendor/` 内的 vendored tgz（`npm pack` 产物） | 事件类型、归档时间展示规则（`display`） |

### 消息与时间契约

客户端与网页端共用同一套字段，没有任何一层做投影或改名：

| | 客户端（DeskRadio） | 网页端（LiveLoom Web） |
| --- | --- | --- |
| 类型 | `danmaku_kit::DanmakuEvent` | 同左（Rust 直接引用，前端用 `@danmaku-kit/ui/types` 的 `DanmakuMessage`） |
| 序列化 | camelCase，`type` 区分事件种类 | 完全相同 |
| 时间 | `timestamp`，Unix **秒** | 完全相同 |
| 正文 | `content` | 完全相同 |
| 事件 id | `id`（B 站 dmid 等原生 id） | 完全相同 |

毫秒只出现在传输层的 `Batch::live_start_ms`（开播锚点）。归档排序由 `danmaku_kit::timeline::secs_to_millis` 把事件时间换成毫秒，事件本身始终是秒。

归档只有两个真相来源：**场次 ID**（主播 UID + B 站 `live_time` 派生的 UUIDv5）与**每条消息的 B 站时间**。不记录覆盖区间——那类数据来自各节点本机时钟，多节点之间无法对齐。

`tests/contract.rs` 用同一份原始 payload 固定了完整的事件 JSON，任何一侧改动字段名、时间单位或解析逻辑都会让它失败。

#### 归档收录的事件

多节点录制同一场时，`id` 是云端去重主键，`timestamp` 是共享时间轴，两者都必须由 B 站下发的字段决定。因此归档只收 id 与时间都来自 payload 的事件：`danmaku`、`gift`、`entry`、`superChat`、`guard`、`like`。

内核里以下事件暂时不进归档，因为它们的 id 或时间依赖本机时钟，两个节点会得到不同值：

| 事件 | 原因 |
| --- | --- |
| `live` / `preparing` | id 末尾带 `subsec_nanos` |
| `SEND_GIFT_V2` 解出的 `gift` | id 是 `Uuid::new_v4()` |
| `online` / `likes` / `watched` / `roomMeta` 等房间统计 | 时间取 `system_unix_now()` |

等内核把这些 id 改成由 payload 派生后，在 `recorder/src/capture.rs` 的 `ARCHIVE_EVENT_TYPES` 里放开即可；`archive_skips_events_with_local_id_or_time` 会提醒你不要误开。

### 安装与升级

`danmaku-kit` 的版本只在三个 `Cargo.toml` 里出现，`Cargo.lock` 固定实际构建的版本。前端包未发布到 npm，因此以仓库内 tgz 安装：`web/package.json` 用 `file:vendor/danmaku-kit-ui-0.1.0.tgz` 引用，`npm ci` 与 Docker 站点构建都直接可用。

升级共享内核时，先更新三个 `Cargo.toml` 的版本号并 `cargo update -p danmaku-kit --precise <version>`，再在 `web/` 下重新打包前端包：

```bash
npm run vendor:kit
```

脚本从根 `Cargo.toml` 读取版本，确认同级 `DanmakuKit` 的 `packages/ui` 与该 tag 一致（不一致只告警，便于联调），构建并 `npm pack`，把 tgz 写入 `web/vendor/` 并同步 `package.json` 与 lockfile。`Dockerfile` 的 `COPY web/vendor vendor` 已覆盖新文件，无需改动。

## 在 Docker 中运行

需要 Linux 容器模式的 Docker 和 Compose。在仓库根目录运行。若 Rancher Desktop 的 Docker CLI 未出现在 Windows 的 PATH，先在当前 PowerShell 会话执行以下命令。

```powershell
$env:Path = 'C:\Program Files\Rancher Desktop\resources\resources\win32\bin;' + $env:Path
```

首次部署时生成 PostgreSQL 密码和管理员令牌。命令只在 `.env` 缺失时写入配置，后续启动沿用这份文件。Recorder 的上传令牌由管理员给每个节点单独签发。

```powershell
if (-not (Test-Path -LiteralPath '.env')) {
    $settings = foreach ($name in 'POSTGRES_PASSWORD', 'LIVELOOM_ADMIN_TOKEN') {
        $secret = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
        "$name=$secret"
    }
    Set-Content -LiteralPath '.env' -Value $settings -Encoding utf8
}
docker compose --profile recorder build
docker compose up -d --wait
docker compose ps
```

打开 [本机归档站](http://127.0.0.1:4173/) 或查看 [API 健康状态](http://127.0.0.1:8080/health)。两个端口默认只监听本机，可通过 `.env` 中的 `LIVELOOM_SITE_PORT`、`LIVELOOM_API_PORT` 修改宿主机端口。PostgreSQL 16 在 Compose 私有网络中运行。数据库和已发布归档保存在各自的命名卷里，停止或重建容器后继续使用原卷。

```powershell
docker compose exec -T db psql -U liveloom -d liveloom -c 'SELECT current_database(), version();'
docker compose logs --tail 50 api
```

`docker compose down` 停止并移除容器，保留命名卷。请保留 `.env` 和卷。若需重置数据库和归档，应先备份数据再单独处理卷。

## 在容器中录制与补传

先为 Recorder [签发独立凭据](#节点凭据与撤销)，将令牌写入该节点的 `LIVELOOM_NODE_TOKEN`。再在 `.env` 中设置 `LIVELOOM_BILI_COOKIE`（B 站登录 Cookie）与 `LIVELOOM_RECORDER_ROOM`（要采集的房间号），并显式启动 Recorder。未启用 Recorder 时，数据库、API 和静态站照常运行。

**录制必须登录 B 站账号。** 匿名连接会被 B 站降级：进场事件的 `uid` 不下发（用户名打码成 `0***`）、部分事件缺少时间字段。这会让跨节点去重的 `id` 失去唯一性，所以 Recorder 在启动时用 nav 接口校验 Cookie，无效就直接退出。

```powershell
# 追加到 .env（Cookie 从浏览器开发者工具复制）
$cookie = Read-Host '粘贴 B 站 Cookie'
$settings = @(Get-Content -LiteralPath '.env' | Where-Object { $_ -notmatch '^\s*LIVELOOM_BILI_COOKIE\s*=' })
Set-Content -LiteralPath '.env' -Encoding utf8 -Value ($settings + "LIVELOOM_BILI_COOKIE=$cookie")
```

```powershell
docker compose up -d recorder
docker compose exec -T recorder liveloom-recorder --state /data status
docker compose logs --tail 50 recorder
docker compose stop recorder
```

Recorder 也可以不跑在容器里，直接用 `--bili-cookie-file` 指定 Cookie 文件：

```sh
liveloom-recorder --bili-cookie-file ./bili-cookie.txt --state ./recorder-data capture --room 527206
```

状态 JSON 包含房间号、录制阶段、最近心跳、最近采集错误和下一次重试时间。上传成功时间、上传错误和待传、拒收数量单独列出。时间戳使用 Unix 毫秒。B 站票据请求失败时会显示错误码和计划重试时间。

Recorder 用共享卷上的 Unix socket 自动上传，通过自己的容器网络连接 B 站。更换 API 容器时，Recorder 继续将数据写入 SQLite 卷，等 API 恢复后补传。停止或重建 Recorder 后，待上传、已接收及永久拒收的记录继续保留。

```powershell
docker compose run --rm --no-TTY recorder status
docker compose run --rm --no-TTY recorder flush --socket /run/liveloom/ingest.sock
```

以上一次性命令也适用于 Recorder 停止时。不同录制节点各用独立的 SQLite 卷。远程 Recorder 仍可使用 `--server https://...` 上传。

管理员可从索引取得场次 ID，再发送 `DELETE /api/v1/sessions/<场次 ID>`，使用管理员 Bearer 令牌。撤回后索引更新，旧批次无法恢复该场。跨主机部署时在反向代理上终止 HTTPS，PostgreSQL 继续保留在私有网络中。

## 节点凭据与撤销

在服务所在机器运行下列 PowerShell 命令。默认使用宿主机回环端口 8080，改过 `LIVELOOM_API_PORT` 时请对应调整。

```powershell
$api = 'http://127.0.0.1:8080/api/v1'
$admin = (Get-Content -LiteralPath '.env' | Select-String '^LIVELOOM_ADMIN_TOKEN=').Line.Split('=', 2)[1]
$headers = @{ Authorization = "Bearer $admin" }
$node = Invoke-RestMethod -Method Post -Uri "$api/nodes" -Headers $headers -ContentType 'application/json' -Body (@{ name = 'local-recorder' } | ConvertTo-Json)
$node | Select-Object id, name, created_at_ms
```

签发响应中的 `$node.token` 只返回这一次。为本机 Compose Recorder 保存时，可用以下命令替换旧配置，令牌内容留在被 Git 忽略的 `.env` 中。每台远程 Recorder 应使用单独签发的令牌。

```powershell
$settings = @(Get-Content -LiteralPath '.env' | Where-Object { $_ -notmatch '^\s*LIVELOOM_NODE_TOKEN\s*=' })
Set-Content -LiteralPath '.env' -Encoding utf8 -Value ($settings + "LIVELOOM_NODE_TOKEN=$($node.token)")
# Recorder 已配置录制房间时，重建容器使新凭据生效。
docker compose up -d --force-recreate recorder
```

管理员可查看节点信息及撤销时间。撤销后该节点的后续上传会收到 HTTP 401，已上传的归档保留，其他节点仍可上传。Recorder 会把被拒绝的待传批次留在 SQLite 中，配置新凭据后可以续传。

```powershell
(Invoke-RestMethod -Uri "$api/nodes" -Headers $headers).nodes
$nodeId = Read-Host '请输入要撤销的节点 ID'
Invoke-RestMethod -Method Delete -Uri "$api/nodes/$nodeId" -Headers $headers
```

从使用共享令牌的版本升级时，先更新 API 并等健康检查通过，再按上述步骤为各个 Recorder 签发新令牌。旧共享令牌在新 API 中失效，已有归档和待传队列会继续保留。

## 构建时访问镜像源受限

镜像的 Rust 依赖全部来自 crates.io，`Cargo.lock` 固定版本，构建容器不需要访问 GitHub。共享内核 `danmaku-kit` 首次发版后镜像源存在同步延迟（`rsproxy.cn` 几分钟，`mirrors.ustc.edu.cn` 可能数小时）；`cargo` 报 `no matching package named danmaku-kit found` 时先确认源是否已收录，或临时换源。

前端包的 tgz 在 `web/vendor/` 里随仓库分发，站点构建不联网拉取共享包。

`.env`、本地 Compose 覆盖文件与 `var/` 下的临时文件都已从 Git 和常规构建上下文排除。旧版本用 Git bundle 绕过 GitHub 限制的做法已不再需要，`compose.override.yaml` 里的 `danmakukit_bundle` secret 可以删除。
