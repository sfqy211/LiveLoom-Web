# LiveLoom Web / 万象台

LiveLoom（万象）的直播文本归档平台。首版由 Rust Recorder、PostgreSQL 归档服务和 React 静态展示站组成。用 Recorder 采集 B 站弹幕，多个节点可以补全同一场归档。访客按主播和北京时间筛选场次，再查看文本和覆盖缺口。

- [第一版开发与验收](DEVELOPMENT.md)
- [产品需求](REQUIREMENTS.md)
- [文档站](https://sfqy211.github.io/LiveLoom-Docs/)
- [独立桌面客户端 DeskRadio](https://github.com/sfqy211/DeskRadio)
- [共享内核 DanmakuKit](https://github.com/sfqy211/DanmakuKit)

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

先为 Recorder [签发独立凭据](#节点凭据与撤销)，将令牌写入该节点的 `LIVELOOM_NODE_TOKEN`。再在 `.env` 中设置 `LIVELOOM_RECORDER_ROOM` 为要采集的公开房间号，并显式启动 Recorder。未启用 Recorder 时，数据库、API 和静态站照常运行。

```powershell
docker compose up -d recorder
docker compose exec -T recorder liveloom-recorder --state /data status
docker compose logs --tail 50 recorder
docker compose stop recorder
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

## 构建时访问 GitHub 受限

镜像使用 `Cargo.lock` 固定的 DanmakuKit 提交。如果构建容器连不上 GitHub，可从已有的 DanmakuKit 检出生成 Git bundle。确认本地分支包含锁文件指定的提交，再执行以下命令。

```powershell
New-Item -ItemType Directory -Force 'var/docker' | Out-Null
$bundle = Join-Path $PWD 'var/docker/danmakukit.bundle'
git -C ../DanmakuKit bundle create $bundle refs/heads/main
```

在仓库根目录创建本地 `compose.override.yaml`。Compose 构建时会把 bundle 提供给 Cargo，最终运行镜像只包含编译产物。

```yaml
services:
  api:
    build:
      secrets: [danmakukit_bundle]
  recorder:
    build:
      secrets: [danmakukit_bundle]
secrets:
  danmakukit_bundle:
    file: ./var/docker/danmakukit.bundle
```

`.env`、本地 Compose 覆盖文件和 bundle 都已从 Git 和常规构建上下文排除。
