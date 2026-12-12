# LiveLoom Web / 万象台

LiveLoom（万象）的直播文本归档平台。由 Rust 归档服务、PostgreSQL 和 React 静态展示站组成。
录制节点（[LiveLoom Recorder](https://github.com/sfqy211/LiveLoom-Recorder)）采集 B 站弹幕并上传，
多个节点可以补全同一场归档。访客按主播和北京时间筛选场次，再按官方时间阅读文本。

- [第一版开发与验收](DEVELOPMENT.md)
- [产品需求](REQUIREMENTS.md)
- [文档站](https://sfqy211.github.io/LiveLoom-Docs/)
- [录制节点 LiveLoom Recorder](https://github.com/sfqy211/LiveLoom-Recorder)
- [独立桌面客户端 DeskRadio](https://github.com/sfqy211/DeskRadio)
- [共享内核 DanmakuKit](https://github.com/sfqy211/DanmakuKit)

## 仓库结构

```text
LiveLoom-Web/
├── src/            Rust 归档服务（HTTP API，数据库为唯一事实来源）
├── contract/       上传协议（liveloom-contract，发布到 crates.io）
├── web/            React 静态展示站
├── deploy/         nginx 配置
└── tests/          服务端集成测试
```

录制节点是独立仓库 [LiveLoom-Recorder](https://github.com/sfqy211/LiveLoom-Recorder)，
通过 `liveloom-contract` 与本服务交换数据。

## 数据流

```text
Recorder（独立仓库）
    ↓ POST /api/v1/batches（Unix socket 或 HTTPS）
归档服务（本仓库 src/）
    ↓ 写 PostgreSQL
前端静态站（本仓库 web/）
    ↓ 经 nginx 反代调用 /api/v1/*
访客
```

**数据库是唯一事实来源。** 归档不写静态 JSON：查询全部走 API，前端是同源静态站，
`/api/` 由 nginx 反向代理到归档服务。API 不可用时前端拿不到数据，这是刻意的取舍——
静态文件会把弹幕里的用户信息暴露成公开可下载的资源。

## 上传协议

事件载荷直接复用 [DanmakuKit](https://github.com/sfqy211/DanmakuKit) 的 `DanmakuEvent`：
与客户端 `danmaku-received` 收到的是同一个对象，字段名一致、`timestamp` 为 Unix 秒。

### 消息与时间契约

| | 客户端（DeskRadio） | 网页端（LiveLoom Web） |
| --- | --- | --- |
| 类型 | `danmaku_kit::DanmakuEvent` | 同左 |
| 序列化 | camelCase，`type` 区分事件种类 | 完全相同 |
| 时间 | `timestamp`，Unix **秒** | 完全相同 |
| 正文 | `content` | 完全相同 |
| 事件 id | `id`（B 站 dmid 等原生 id） | 完全相同 |

毫秒只出现在传输层的 `Batch::live_start_ms`（开播锚点）。归档排序由
`danmaku_kit::timeline::secs_to_millis` 换成毫秒，事件本身始终是秒。

归档只有两个真相来源：**场次 ID**（主播 UID + B 站 `live_time` 派生的 UUIDv5）与
**每条消息的 B 站时间**。不记录覆盖区间——那类数据来自各节点本机时钟，多节点无法对齐。

### 向后兼容

发布后 API 与 Recorder 的升级节奏不同步是常态（用户可能长期不升级节点），因此协议做了三处设计：

| 机制 | 作用 |
| --- | --- |
| `Batch::protocol_version` | 高于服务端版本时返回明确错误，而不是解析失败 |
| 不启用 `deny_unknown_fields` | 旧 API 忽略新字段，不会整批拒绝 |
| 凭据按白名单键名拦截 | 只拒绝 `cookie` / `sessdata` 等真实凭据名，`token` 这类合法事件字段不受影响 |

变更规则：加可选字段用 patch、语义变化用 minor、删字段或改类型用 major。
详见 `contract/src/lib.rs` 的 `PROTOCOL_VERSION` 说明。

### 归档收录的事件

多节点录制同一场时，`id` 是去重主键、`timestamp` 是共享时间轴，两者都必须由 B 站字段决定。
归档只收 `danmaku`、`gift`、`entry`、`superChat`、`guard`、`like`；
开播标记与房间统计类事件依赖本机时钟，由 Recorder 侧排除。

`tests/contract.rs` 用同一份原始 payload 固定了完整的事件 JSON，任何一侧改动字段名、
时间单位或解析逻辑都会让它失败。

## 在 Docker 中运行

需要 Linux 容器模式的 Docker 和 Compose。在仓库根目录运行。若 Rancher Desktop 的 Docker CLI
未出现在 Windows 的 PATH，先在当前 PowerShell 会话执行：

```powershell
$env:Path = 'C:\Program Files\Rancher Desktop\resources\resources\win32\bin;' + $env:Path
```

首次部署时生成 PostgreSQL 密码和管理员令牌。命令只在 `.env` 缺失时写入配置：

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
docker compose ps
```

打开 [本机归档站](http://127.0.0.1:4173/) 或查看 [API 健康状态](http://127.0.0.1:8080/health)。
两个端口默认只监听本机，可通过 `.env` 中的 `LIVELOOM_SITE_PORT`、`LIVELOOM_API_PORT` 修改。

```powershell
docker compose exec -T db psql -U liveloom -d liveloom -c 'SELECT current_database(), version();'
docker compose logs --tail 50 api
```

`docker compose down` 停止并移除容器，保留命名卷。请保留 `.env` 和卷。

## 节点凭据与撤销

录制节点需要独立的上传凭据。在服务所在机器运行下列命令（默认使用宿主机回环端口 8080）：

```powershell
$api = 'http://127.0.0.1:8080/api/v1'
$admin = (Get-Content -LiteralPath '.env' | Select-String '^LIVELOOM_ADMIN_TOKEN=').Line.Split('=', 2)[1]
$headers = @{ Authorization = "Bearer $admin" }
$node = Invoke-RestMethod -Method Post -Uri "$api/nodes" -Headers $headers -ContentType 'application/json' -Body (@{ name = 'local-recorder' } | ConvertTo-Json)
$node | Select-Object id, name, created_at_ms
```

签发响应中的 `$node.token` 只返回这一次，交给对应的 Recorder 节点保管。

管理员可查看节点信息及撤销时间。撤销后该节点的后续上传会收到 HTTP 401，已上传的归档保留，其他节点仍可上传。

```powershell
(Invoke-RestMethod -Uri "$api/nodes" -Headers $headers).nodes
Invoke-RestMethod -Method Delete -Uri "$api/nodes/<节点 ID>" -Headers $headers
```

## 接口

| 入口 | 约定 |
| --- | --- |
| `POST /api/v1/batches` | 节点令牌提交单场批次，可安全重试，数据冲突时拒绝整批 |
| `POST /api/v1/nodes` | 管理员签发节点凭据，明文令牌仅本次返回 |
| `GET /api/v1/nodes` | 管理员查看节点列表 |
| `DELETE /api/v1/nodes/{id}` | 撤销节点上传权限 |
| `DELETE /api/v1/sessions/{id}` | 撤回归档并阻止旧批次再次发布 |
| `GET /health` | 服务运行状态 |
| `GET /api/v1/sessions` | 场次列表，支持 `streamer`（名称子串或 UID）、`date`（YYYY-MM-DD，北京时间）、`limit` |
| `GET /api/v1/sessions/{id}` | 场次元数据 + 各栏目事件计数（chat / gift / activity） |
| `GET /api/v1/sessions/{id}/events` | 事件列表，支持 `category` 过滤与游标分页（`after=<ts_ms>:<message_id>`） |

公开接口全部只读、无需认证。事件按栏目分组返回，每个栏目单次最多 2000 条；触顶时
响应带 `truncated: true`。分页用 `(event_ts_ms, message_id)` 游标，不用 OFFSET。

## 前端

`web/` 是 Vite + React 静态站，构建产物由 nginx 托管。`@danmaku-kit/ui` 以仓库内
vendored tgz 安装（`web/vendor/`），前端包未发布到 npm。

升级共享内核时，先改 `Cargo.toml` 与 `contract/Cargo.toml` 的版本号，再在 `web/` 下重新打包前端包：

```bash
npm run vendor:kit
```

脚本从根 `Cargo.toml` 读取版本、校验 tag、打包并同步 `package.json` 与 lockfile。

## 共享内核

| 包 | 消费方式 | 用途 |
| --- | --- | --- |
| `danmaku-kit` | crates.io，精确版本 | 协议解包、事件解析、时间归一 |
| `liveloom-contract` | crates.io，精确版本（Recorder 也用） | 上传协议 |
| `@danmaku-kit/ui` | `web/vendor/` 内的 vendored tgz | 事件类型、归档时间展示 |

## 构建时访问镜像源受限

镜像的 Rust 依赖全部来自 crates.io，`Cargo.lock` 固定版本，构建容器不需要访问 GitHub。
新发布的包在镜像源上存在同步延迟（`rsproxy.cn` 几分钟，`mirrors.ustc.edu.cn` 可能数小时）；
报 `no matching package` 时先确认源是否已收录。

`.env`、`compose.override.yaml` 与 `var/` 下的临时文件都已从 Git 和构建上下文排除。

## 许可

AGPL-3.0-or-later，详见 [LICENSE](LICENSE)。
