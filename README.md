# LiveLoom Web / 万象台

LiveLoom（万象）的直播文本归档平台。首版由 Rust Recorder、PostgreSQL 归档服务和 React 静态展示站组成。用 Recorder 采集 B 站弹幕，多个节点可以补全同一场归档。访客按主播和北京时间筛选场次，再查看文本和覆盖缺口。

- [第一版开发与验收](DEVELOPMENT.md)
- [产品需求](REQUIREMENTS.md)
- [文档站](https://sfqy211.github.io/LiveLoom-Docs/)
- [独立桌面客户端 DeskRadio](https://github.com/sfqy211/DeskRadio)
- [共享内核 DanmakuKit](https://github.com/sfqy211/DanmakuKit)

## 本机运行

从仓库根目录执行以下 PowerShell 7 命令。需要当前稳定版 Rust、Node.js 24、Python 3.11+ 和可连接的 PostgreSQL 实例。源码构建使用 Git 获取固定版本的 DanmakuKit。

```powershell
cargo build --locked --workspace --bins
npm --prefix web ci
npm --prefix web run build
```

给当前终端设置 PostgreSQL 连接和两个独立的高熵令牌。以下命令会为本次本机运行生成令牌。可在启动服务后继续在同一终端执行录制、补传和验收。

```powershell
$env:DATABASE_URL = 'postgres://liveloom:REPLACE_ME@127.0.0.1:5432/liveloom?sslmode=disable'
$env:LIVELOOM_NODE_TOKEN = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
$env:LIVELOOM_ADMIN_TOKEN = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
$env:LIVELOOM_PUBLIC_DIR = Join-Path $PWD 'web/dist/archive'
```

在该终端启动 API 和静态站。调用 `Start-Process` 的子进程会继承当前环境变量。

```powershell
$api = Start-Process -WindowStyle Hidden -PassThru ./target/debug/liveloom-web.exe
$site = Start-Process -WindowStyle Hidden -PassThru python -ArgumentList '-m','http.server','4173','--bind','127.0.0.1','--directory','web/dist'
Invoke-RestMethod http://127.0.0.1:8080/health
```

打开 [本机归档站](http://127.0.0.1:4173/)。API 在启动时建表和发布初始索引，静态站直接读取归档目录。可在独立的测试库与静态目录上用合成弹幕样例检查上传与页面显示。

```powershell
./target/debug/liveloom-recorder.exe --state var/demo replay --input recorder/fixtures/room.jsonl
./target/debug/liveloom-recorder.exe --state var/demo flush --server http://127.0.0.1:8080
```

## 真实录制与补传

将 `<房间号>` 替换成公开直播房间号。Recorder 支持后台持续监听，按 Ctrl+C 结束当前进程。

```text
liveloom-recorder --state var/recorder capture --room <房间号>
liveloom-recorder --state var/recorder status
liveloom-recorder --state var/recorder flush --server http://127.0.0.1:8080
```

录制时可附加 `--server` 自动补传。本机允许回环 HTTP，跨主机上传使用 HTTPS。待传、已接收及永久拒收的数据保留在本地 SQLite。定位场次失败的数据留在本地待定队列。请用不同的状态目录运行不同的节点。

管理员可从索引取得场次 ID，再发送 `DELETE /api/v1/sessions/<场次 ID>`，使用管理员 Bearer 令牌。场次撤回后，索引和静态详情同步更新，旧批次无法恢复该场。

## 容器运行

为 Compose 配置 `POSTGRES_PASSWORD`、`LIVELOOM_NODE_TOKEN`、`LIVELOOM_ADMIN_TOKEN`。PostgreSQL 密码使用随机十六进制，以便直接放入数据库 URL。执行 `docker compose up --build` 后，API 和静态站分别绑定回环端口 8080 和 4173。可用 `docker build --target recorder -t liveloom-recorder .` 构建采集镜像，挂载持久目录到 `/data`。

此部署面向受邀节点的小规模试运行。跨主机部署时在反向代理上终止 HTTPS，PostgreSQL 保持在私有网络。Nginx 对归档 JSON 使用 `Cache-Control: no-store`，使源站撤回后，新的页面请求能够读到撤回状态。

## 验收命令

```powershell
cargo build --locked --workspace --bins
cargo test --locked --workspace
npm --prefix web run build
python tests/core_e2e.py --pg-bin 'C:\Program Files\PostgreSQL\16\bin'
```

端到端脚本用 `initdb` 和 `pg_ctl` 创建并关闭独立的临时 PostgreSQL。若两条命令已在 PATH，可省略 `--pg-bin`。后端并发和发布故障恢复专项测试可用 `LIVELOOM_TEST_DATABASE_URL` 指向测试库，运行 `cargo test --locked --test archive -- --ignored`。
