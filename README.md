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

首次部署时生成 PostgreSQL 密码和两个独立令牌。命令只在 `.env` 缺失时写入配置，后续启动沿用这份文件。

```powershell
if (-not (Test-Path -LiteralPath '.env')) {
    $settings = foreach ($name in 'POSTGRES_PASSWORD', 'LIVELOOM_NODE_TOKEN', 'LIVELOOM_ADMIN_TOKEN') {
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

Recorder 由 Compose 按需启动。先用 `status` 查看队列状态，录制时填入要采集的公开直播房间号。带 `--server` 的录制会自动补传，按 Ctrl+C 结束当前录制。

```powershell
docker compose run --rm recorder status
$roomId = Read-Host '请输入公开直播房间号'
docker compose run --rm recorder capture --room $roomId --server http://127.0.0.1:8080
docker compose run --rm recorder flush --server http://127.0.0.1:8080
```

Recorder 使用容器内的 API 地址和独立的 SQLite 卷。待上传、已接收及永久拒收的记录跨容器保留。在同一 Compose 项目中同时运行多个录制节点时，每个节点需用独立的状态卷。

管理员可从索引取得场次 ID，再发送 `DELETE /api/v1/sessions/<场次 ID>`，使用管理员 Bearer 令牌。撤回后索引更新，旧批次无法恢复该场。跨主机部署时在反向代理上终止 HTTPS，PostgreSQL 继续保留在私有网络中。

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
