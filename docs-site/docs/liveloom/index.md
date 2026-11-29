---
title: 项目概览
sidebar_position: 1
---

import useBaseUrl from '@docusaurus/useBaseUrl';

# LiveLoom Web

LiveLoom Web 当前版本是一个面向 B 站直播的**弹幕录制、回放与统计分析平台**。代码仓库名为 `danmu_vue`，采用 **Vue 3 + .NET 10** 的前后端分离结构：浏览器端负责回放、筛选和图表，服务端负责账号托管、弹幕录制、场次归档与后台运维。

:::note 版本口径
本页按仓库当前代码描述。`server_net/Danmu.Server.csproj` 的 `TargetFramework` 是 `net10.0`，Docker 镜像也使用 .NET 10；旧 README、重构方案里写的 ".NET 9" 是升级前的口径。主库同样不是旧文档里的 MySQL，而是 **PostgreSQL（生产）或 SQLite（本地/回退）**，弹幕正文按场次写入 per-session SQLite 文件。详见 [架构](/liveloom/architecture/) 与 [数据存储](/liveloom/data/)。
:::

## 界面预览

<figure className="doc-figure">
  <img
    src={useBaseUrl('/media/liveloom/home.webp')}
    alt="LiveLoom Web 当前 Vue 站点的主播主页：主播资料、粉丝数、舰长数、视频数、最近开播时间，以及弹幕历史、点歌历史、B站主页和歌单入口"
    width="1600"
    height="900"
    loading="eager"
  />
  <figcaption>首页：主播资料、粉丝数/舰长数/视频数、最近开播时间，以及「弹幕历史」「点歌历史」「B站主页」「歌单」四个入口。</figcaption>
</figure>

<figure className="doc-figure">
  <img
    src={useBaseUrl('/media/liveloom/song-history.webp')}
    alt="LiveLoom 点歌历史页：按场次筛选、搜索歌曲或点歌人，并分页查看点歌记录"
    width="1600"
    height="900"
    loading="lazy"
  />
  <figcaption>点歌历史：按场次筛选、搜索歌曲或点歌人，并支持分页查看。</figcaption>
</figure>

## 核心能力

| 能力 | 说明 |
| --- | --- |
| 直播弹幕录制 | 按主播/房间托管 B 站账号，自动等待开播、建立弹幕 WebSocket、断线重连与故障转移 |
| 多账号轮换 | TV 扫码或 Cookie 导入，房间粘性分配 + 最少负载补位，账号失败冷却后自动改派 |
| 场次归档 | 直播期间事件先进入 Redis List，每分钟增量落盘为 per-session SQLite；结束后计算统计并写入主库 |
| 弹幕回放 | 虚拟滚动、普通弹幕/SC 分列、粉丝牌、财富等级、表情、双语 SC 与金额配色 |
| 统计分析 | 弹幕量、用户排行、关键词、时间轴、礼物/SC/舰长营收与批量重算 |
| 点歌记录 | 从「点歌xxx」弹幕提取，支持按场次、房间、关键词查询和后台增删改 |
| 管理后台 | 监控录制、账户管理、采集节点、直播回放、点歌记录、更新日志、系统日志、健康巡检 |
| 分布式采集 | 兼容 `danmakus-client` 的 Core Runtime 协议，多节点按房间分配、按 `(主播 UID, 开播时间)` 归并场次 |
| 图片 CDN | 主播头像、封面、背景图由后台抓取并上传腾讯云 COS，前端通过 CDN 域名加载 |
| 蓝绿部署 | 两个实例共享 PostgreSQL/Redis/数据卷，靠 nginx upstream 切换，重叠期用 `message_id` 唯一索引去重 |

## 技术栈

| 层 | 当前实现 |
| --- | --- |
| 前端 | Vue 3、TypeScript、Vite 7、Vue Router（Hash 路由）、Pinia、Element Plus、ECharts、`@tanstack/vue-virtual` |
| 后端 | .NET 10、ASP.NET Core、EF Core 10、Serilog、Swashbuckle |
| 主库 | PostgreSQL 16（Docker Compose 生产默认）或 SQLite（`DB_PROVIDER=sqlite`，本地开发回退） |
| 热缓冲 | Redis 7（生产共享）或进程内 Microsoft Garnet（单实例默认） |
| 弹幕正文 | per-session SQLite `.db`，表 `danmaku_messages`，WAL 模式 |
| 实时日志 | Serilog 滚动文件 + SSE |
| 部署 | Docker、Docker Compose、1Panel/OpenResty、GitHub Actions、腾讯云 COS/CDN |
| 采集端兼容 | `danmakus-core` Core Runtime WebSocket + MessagePack，HTTP `/api/ingest` 原生上报 |

## 当前状态

- **当前形态仍是 Vue 3 + .NET 版本**。本栏目的所有接口、表结构和运行行为都以 `danmu_vue` 当前代码为准。
- **React + Rust 的新一代实现尚未上线**。DeskRadio（单机弹幕软件）、DanmakuKit（共享协议与渲染内核）和规划中的 LiveLoom Recorder 是生态的下一阶段；它们与当前 Web 平台共享产品方向，但不是本文档描述的当前服务。
- 代码正在从"单机录制 + JSONL 文件"向"中心调度 + per-session SQLite + 分布式采集"演进。部分旧文档（`重构方案.md`、`架构基线与风险台账.md`、`ADR-3` 的标题状态）停留在迁移前，请以本栏目为准。

## 文档地图

| 页面 | 内容 |
| --- | --- |
| [架构](/liveloom/architecture/) | 运行拓扑、前后端模块、前台/后台/部署数据流 |
| [录制链路](/liveloom/recording/) | 账号认证、Cookie/WBI/buvid、WebSocket、录制生命周期、事件解析与去重 |
| [数据存储](/liveloom/data/) | PostgreSQL 表、Redis key、per-session SQLite、JSONL/XML 兼容与迁移 |
| [API 参考](/liveloom/api/) | 公开查询、管理端、采集端、兼容层与 SSE |
| [部署与运维](/liveloom/deployment/) | Docker Compose、环境变量、PostgreSQL/Redis、COS/CDN、1Panel、GitHub Actions |
| [管理后台](/liveloom/admin/) | 账号池、房间与录制进程、场次、点歌、节点、日志、健康检查 |
| [分布式采集](/liveloom/distributed-ingest/) | danmakus-core 兼容层、端点、会话归并、跨节点去重、已知限制 |
| [历史与重构](/liveloom/refactor/) | 重构方案、参考调研、ADR 摘要、风险台账 |
| [更新日志](/liveloom/changelog/) | 按版本归纳的关键变更 |
| [LiveLoom Recorder](/liveloom/recorder/) | 规划中的跨平台录制节点（未实现） |

## 名称与历史

- 品牌是 **LiveLoom**，网页主产品是 **LiveLoom Web**；当前 Web 仓库、旧包名、App 数据目录等仍保留 `danmu_vue` / `bilidanmu` 等历史标识。
- 旧 README 把技术栈写成 ".NET 9 + MySQL + Microsoft Garnet + JSONL 主存储"，这是 v2.8 之前的实现摘要。当前代码已经迁移到 .NET 10、PostgreSQL/SQLite 主库、per-session SQLite 弹幕库；Garnet 仍可作为单实例内嵌 Redis 使用，JSONL 只保留迁移工具和历史数据含义。
