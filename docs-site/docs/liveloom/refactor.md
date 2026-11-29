---
title: 历史与重构
sidebar_position: 9
---

# 历史与重构

:::warning 历史文档
本页是**重构记录**，不是当前运行手册。原始材料是 `danmu_vue/docs/` 下的 `重构方案.md`、`架构基线与风险台账.md`、`重构参考调研.md`、三份 ADR 和更新日志。其中不少结论已经被后续代码推翻；本页在每条记录后标注了当前状态。当前架构请看 [架构](/liveloom/architecture/)，存储看 [数据存储](/liveloom/data/)，采集看 [分布式采集](/liveloom/distributed-ingest/)。
:::

## 重构方案（原始判断 vs 现状）

原始《重构方案》的核心判断是：

- 当前有 MySQL、Redis/Garnet、文件系统三套状态源；
- 查询链路大量依赖 JSONL 文件；
- `AdminController`、`DanmakuService`、`AdminView.vue` 都是超大文件；
- `BilibiliRecorder` / `ProcessManager` / `DanmakuService` 通过事件和委托隐式耦合；
- 优先做接口冻结、拆控制器/服务/前端、收敛字段命名。

当前状态：

| 原判断 | 现状 |
| --- | --- |
| MySQL 主库 | 已迁移为 PostgreSQL 16 或 SQLite；MySQL 只剩历史种子文件/文档口径 |
| JSONL 是主要归档 | 已迁移为 per-session SQLite；JSONL 不再读取，只留迁移工具 |
| 临时文件 tmp→final | 已移除；直播期间直接写最终 `.db` |
| 三套状态源 | 仍是三套（主库/Redis/场次库），但职责已经清晰：元数据、热缓冲、正文 |
| `AdminController` 过大 | 仍是单文件（50KB+），未拆 |
| `DanmakuService` 职责过多 | 仍是单体，但查询/统计/导入边界比原方案清楚 |
| `AdminView.vue` 过大 | 仍是单文件（100KB+），未拆 |
| 接口清单冻结 | 部分完成；新增了采集端/danmakus 兼容层，公开接口基本稳定 |
| 字段命名统一 | 未完成；前端仍有 snake/camel/Pascal 兼容层 |

《重构方案》里"未实现的 PostgreSQL / WebSocket / 上传开放接口"的删除说明也已经过时：PostgreSQL、Core Runtime WebSocket、HTTP ingest 现在都已实现。

## 参考调研

《重构参考调研》比较了 `danmakus-client`、`bililive-go`、`bilibili-danmaku-client` 等开源项目，以及 danmakus.com、vtb.cat、laplace.live、aicu.cc 等站点。对当前项目影响最大的几条：

| 参考结论 | 落地情况 |
| --- | --- |
| 账号池要有统一入口、健康状态、失败冷却 | 已落地：`BiliAccountService` 的粘性分配、10 分钟失败冷却、每小时健康检查 |
| 录制生命周期要有明确状态机、优雅关闭 | 已落地：`BilibiliRecorder` 的 `online/offline/reconnecting/stopped` 与 `GracefulShutdownAsync` |
| 协议解析与业务解耦 | 部分落地：`BiliProto`、`CreateRecordedEvents` 是纯解析；但仍在 `BilibiliRecorder` 大文件里 |
| JSONL 是唯一事实源、tmp 只做恢复 | **已被 ADR-3 推翻**：SQLite 是事实源，tmp 机制移除 |
| 中心化全抓越来越难，需要客户端协作采集 | 已落地：danmakus-core 兼容层 + 多节点房间分配 |
| 高频状态用 WebSocket，不用纯轮询 | 部分落地：录制器仍轮询 B 站；采集端与中心的房间分配/状态走 WS；管理后台仍轮询 REST |
| 统计站与录制站分层 | 未拆：仍是同一个 ASP.NET Core 单体 |
| 高成本数据异步化、分片化 | 部分落地：头像/封面/主播信息各自后台任务、每次只处理一个 |

调研里"保留 JSONL、重建编排/账号/归档边界"的一句话建议，只完成了"编排/账号"部分；归档边界最终选择了 SQLite，而不是 JSONL。

## ADR 摘要

### ADR-1：双语 SC 重复存储

- **问题**：`SUPER_CHAT_MESSAGE` 和 `SUPER_CHAT_MESSAGE_JPN` 各生成一条记录，同一条 SC 存两次。
- **第一版方案**：精确匹配 cmd，跳过 `_JPN`，从主推送提取 `message_jpn` / `message_trans`。
- **后续修正（ADR-2 礼物篇）**：按 cmd 名过滤不够健壮，改为按归一化 `data.id` 的 512 条 FIFO 去重窗口；两种 cmd 共用解析分支；`text_jpn` 取值改为 `message_jpn ?? message_trans ?? text_jpn`。
- **状态**：已实施。历史库里 ADR-1 之前的重复 SC 行没有清理，仍会按原样展示。

### ADR-2（礼物实付价格）：`total_coin` 与 `USER_TOAST_MSG`

- **问题**：`SEND_GIFT.price` 是原价，折扣/活动后的实付价在 `total_coin`；舰长 `GUARD_BUY.price` 是套餐原价，实付价在 `USER_TOAST_MSG.price`。
- **方案**：`RecordedDanmakuEvent` 增加 `TotalCoin` / `DiscountPrice`；新增 `USER_TOAST_MSG` 解析；统计优先 `TotalCoin`，舰长优先 toast。
- **实施补充**：`DanmakuMessage` 也要有 `TotalCoin`；`ToRecordedEvent` 要反向映射；舰长按 `uid + timestamp + guard_level` 去重，只保留 toast。
- **状态**：已实施。后续 ADR-2（礼物接收篇）进一步决定不记录 `COMBO_SEND`。

### ADR-2（礼物接收与重复存储）：`SEND_GIFT_V2` + 风控适配

这是与上一份 ADR 同名的另一份文档（日期 2026-11-09），解决三个线上问题：

1. **礼物收不到**：B 站把礼物从明文 JSON `SEND_GIFT` 迁到 `SEND_GIFT_V2`，载荷是 `data.pb` base64 protobuf。新增 `BiliProto` 最小解码器和 `SEND_GIFT_V2` 分支，一条消息逐件产出礼物。
2. **双语 SC 重复**：按 `data.id` 去重（见 ADR-1 后续修正）。
3. **礼物重复**：不再记录 `COMBO_SEND`（连击聚合通知），只记录逐笔 `SEND_GIFT`/`SEND_GIFT_V2`。

同篇附录还记录了 2026-11 的弹幕连接风控适配：

| 问题 | 修复 |
| --- | --- |
| .NET wss TLS 指纹被拦，握手后秒断 | 改走 `ws://host:2244/sub` 明文端口 |
| WS 升级请求带浏览器头被杀 | 不设置任何自定义头，极简握手 |
| conf 请求带 `type=0`/`bili_ticket`/独立 buvid 头导致 token 被拒 | 精简 conf 请求，buvid 合并进 Cookie |
| 登录 token 配匿名 uid / 匿名 token 配真实 uid 被秒断 | token 类型与 uid 严格配对；失败时改用匿名 conf + `uid=0` |
| 认证后等 30 秒才发心跳被断 | op=8 后立即发首心跳，包体 `[object Object]` |
| 超 64KB 压缩批次被截断 | 按 `EndOfMessage` 拼装完整消息 |

- **状态**：已实施。

### ADR-3：弹幕存储迁移到 SQLite

- **决策**：每场直播一个 SQLite `.db`，路径 `danmaku/{uid}/{yyyy-MM-dd HH-mm-ss}.db`；直播期间直接写最终文件；每分钟从 Redis 增量批量 INSERT；结束时刷尾部、算统计、清 Redis；删除 `DanmakuProcessor` 和 `danmaku_tmp/`。
- **文档状态**：原文头部写「待实施」，但**代码已经实施**（`SessionDbService`、`BilibiliRecorder` 的增量落盘、`DanmakuService` 的 SQLite 读取/统计/导入都在运行）。这是旧文档最需要纠正的地方之一。
- **与原文的差异**：
  - 表里仍保留 `ul_level`、`wealth_level`、`medal_anchor`、`medal_room_id`、`medal_guard_level`、`medal_is_light`、`medal_anchor_uid`，没有按"已移除字段"精简；
  - 增加了 `message_id` 列和部分唯一索引，用于多节点去重；
  - WAL + `busy_timeout=15000` + `synchronous=NORMAL`，支持蓝绿重叠写；
  - XML 导入生成的文件名**带标题后缀**，录制器生成的文件名不带；
  - `MigrateJsonlToSqlite` 工具类存在，但 `Program.cs` 没有接命令行入口。
- **状态**：已实施，以代码为准。

### ADR 之间的关系

```text
ADR-1 双语 SC 修复
  └─ ADR-2 礼物实付价 / USER_TOAST_MSG
       └─ ADR-2 礼物接收 / SEND_GIFT_V2 / COMBO 去重
            └─ ADR-3 存储迁移 SQLite + message_id 去重
```

ADR-2 的两份文档同名但内容不同，阅读时要看日期和标题。

## 风险台账（原始 R1–R7 与现状）

| ID | 风险 | 原始优先级 | 当前状态 |
| --- | --- | --- | --- |
| R1 | `AdminView.vue` 集中鉴权、监控、场次、点歌、分页、批量操作和样式 | P1 | **仍成立**。文件 100KB+，未拆 composables/子组件 |
| R2 | `src/api/danmaku.ts` 大量 snake/camel/Pascal 兼容 | P1 | **仍成立**。新增接口仍要写归一化 |
| R3 | `danmakuStore.loadMore` 只有基础 loading 判断，可能重复请求/拼接 | P2 | **部分缓解**。`loadMore` 已有 `loading` 互斥和 `deduplicateDanmaku` 结果合并去重；仍没有按页的 in-flight 标记，快速滚动时可能被 loading 直接挡掉而漏页 |
| R4 | `filteredDanmaku` 对大列表实时全量过滤 | P2 | **已缓解**。`DanmakuList.vue` 使用 300ms debounce 的本地搜索；`danmakuStore` 里仍保留一个未被引用的 `filteredDanmaku` 全量 computed，属于死代码/潜在误用 |
| R5 | 缺少 lint/test/CI 护栏 | P2 | **部分变化**。没有 JS lint/test；有 GitHub Actions 构建/部署，但没有前端测试；后端也没有测试项目 |
| R6 | 管理端认证同时存在 header/query 传递 | P2 | **仍成立**。前端同源双传、跨域只传 query，后端都接受 |
| R7 | 文档职责重叠、容易漂移 | P3 | **仍成立**。旧 README/重构方案/部署指南与代码已有明显偏差 |

原始"推荐优化顺序"（工程护栏 → 拆 AdminView → 弹幕列表性能 → 契约收敛）仍然适用，只是现在多了采集端和 SQLite 的维护成本。

## 当前重构方向

### 已完成

- 主库从 MySQL 迁到 PostgreSQL/SQLite。
- 弹幕正文从 JSONL 迁到 per-session SQLite。
- 礼物协议升级到 `SEND_GIFT_V2`，SC/礼物/舰长去重。
- 多账号池、TV 扫码、Cookie 自动刷新、房间粘性分配。
- 分布式采集兼容层与多节点房间分配。
- 蓝绿零停机部署。

### 未完成/仍在演进

- 拆 `AdminController`、`DanmakuService`、`AdminView.vue`。
- 统一前后端字段命名，移除兼容层。
- 前端 lint/test、后端测试项目。
- `BilibiliRecorder` 里的协议解析与录制编排进一步分层。
- 管理后台状态推送从轮询改 WebSocket。
- 旧 JSONL 迁移工具的命令行入口。

## 与 LiveLoom 新架构的关系

本页记录的是一次"在保留 Vue/.NET 线上的前提下"的重构；它不是 LiveLoom 的最终架构。

LiveLoom 生态的下一代共享内核是 [DanmakuKit](/danmaku-kit/)：

- Rust crate 负责 B 站协议、事件模型、直播流/关键帧解析；
- React 包负责弹幕条目、表情正文、粉丝牌、金额与配色；
- DeskRadio 通过固定 Git 修订复用 Rust crate，通过本地 `file:` 依赖复用 React 包；
- 规划中的 LiveLoom Recorder 也复用同一套 Rust/React。

当前 Web 平台仍然是 Vue 3 + .NET，协议/字段/存储与 DanmakuKit 不是同一套实现。迁移到 React + Rust 的工作尚未上线，本栏目不会把 DanmakuKit 的能力写成当前 Web 已具备的功能。相关计划见 [LiveLoom Recorder](/liveloom/recorder/) 和 [DanmakuKit](/danmaku-kit/)。
