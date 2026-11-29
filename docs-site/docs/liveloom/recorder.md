---
title: LiveLoom Recorder（规划中）
sidebar_position: 11
---

# LiveLoom Recorder（规划中）

:::warning 规划页
LiveLoom Recorder 尚未实现，仓库也尚未建立。本页只记录产品方向和已知的规划边界，**不是安装/使用文档**。当前可用的录制实现是 `danmu_vue` 服务端的 `BilibiliRecorder`，以及可接入中心的 `danmakus-core` 采集端；见 [录制链路](/liveloom/recording/) 与 [分布式采集](/liveloom/distributed-ingest/)。
:::

LiveLoom Recorder（织幕录制器）是 LiveLoom 生态的**跨平台录制节点**：常驻后台，录制直播间的弹幕、礼物、SC、进场、点赞与音频，可选在本地配置 ASR 做转写，再把结果上传云端。

## 为什么需要独立录制节点

当前 Web 平台的录制能力绑在中心服务器上：

- 每个房间是中心进程内的一个 `BilibiliRecorder`；
- B 站连接、Redis 缓冲、per-session SQLite 都在中心机器；
- 房间多了以后，中心要同时承担 API、录制、账号池和采集调度，B 站配额和带宽都集中在一台机器。

分布式采集已经证明了"采集与中心分离"可行：`danmakus-core` 客户端负责连 B 站，中心负责分配房间、归并场次和去重。LiveLoom Recorder 是这个方向的产品化形态——一个可安装、可观测、可升级的桌面/服务器节点，而不是要求用户自己编译上游客户端。

## 计划中的能力

以下来自早期占位文档和当前分布式采集的约束，均未实现：

| 能力 | 说明 |
| --- | --- |
| Windows 与 Linux | 单二进制、无桌面壳；常驻后台 |
| 本地网页控制台 | 概览、房间、配置、日志、配对 |
| 多房间并发录制 | 按节点容量分配；断网缓冲与重连 |
| 可选本地 ASR | 会后批量转写或准实时字幕 |
| 云端配对 | 用节点 Token 绑定到 LiveLoom 中心 |
| 任务租约 | 中心下发房间租约，节点按租约录制，掉线可被接管 |
| 批量上传 | 事件批次上传、幂等去重、失败重试 |
| 本地缓存 | 断网时先落本地，恢复后补传 |

## 与现有实现的关系

```text
                 ┌─────────────────────────────┐
                 │        LiveLoom Web         │
                 │  账号池 / 房间 / 场次 / 查询  │
                 └──────────────┬──────────────┘
                                │ 租约、Token、规则
        ┌───────────────────────┼───────────────────────┐
        │                       │                       │
┌───────┴────────┐     ┌────────┴────────┐     ┌────────┴────────┐
│ BilibiliRecorder│     │ danmakus-core   │     │ LiveLoom        │
│ 中心本机录制     │     │ 现有兼容采集端   │     │ Recorder（规划） │
└────────────────┘     └─────────────────┘     └─────────────────┘
```

- **现在**：中心本机录制（`BilibiliRecorder`）和 danmakus 兼容采集端都可以工作；两者写入同一个中心、同一套 per-session SQLite。
- **未来**：LiveLoom Recorder 作为独立的跨平台节点，复用 [DanmakuKit](/danmaku-kit/) 的 Rust 协议/事件模型和 React 本地 UI；中心仍然是 LiveLoom Web。
- **不会改变**：会话身份仍是 `(主播 UID, 开播时间)`；跨节点去重仍靠 `message_id`；中心仍负责场次归并和封盘。

## 与 danmakus-core 的区别

| 维度 | danmakus-core（现有） | LiveLoom Recorder（规划） |
| --- | --- | --- |
| 形态 | TypeScript/Bun 采集内核 + 上游客户端 | 单二进制、本地 Web 控制台 |
| 配置 | CLI/环境变量/客户端 UI | 配对 + 本地配置页 |
| 协议 | Core Runtime WS + MessagePack | 预期复用 DanmakuKit Rust 协议，具体传输待定 |
| 本地存储 | 依赖上游 outbox | 计划本地缓存/断网补传 |
| ASR | 无 | 可选本地 ASR |
| 目标用户 | 愿意折腾客户端的用户 | 普通主播/运维，安装即用 |

具体协议、存储格式和配对流程尚未定稿。等 DanmakuKit 的摄入/任务契约稳定后，再在本页补齐安装、配对、角色配置与故障排查。

## 待定问题

- 节点与中心的传输：继续用 Core Runtime WS，还是定义新的 HTTP/gRPC 契约。
- 本地缓存格式：SQLite 还是按场次分段文件；如何与中心 per-session SQLite 对齐。
- 任务租约：沿用当前 `holdingRooms` 推送，还是引入显式 lease/续约。
- ASR：本地模型选型、是否上传音频、字幕与弹幕时间轴如何对齐。
- 升级与回滚：单二进制自更新，还是包管理器/容器。
- 可观测性：本地日志、中心侧节点指标、限流与背压。

这些问题不在当前 Web 平台范围内；在决定之前，不应把 LiveLoom Recorder 写成已可用功能。

## 相关页面

- [分布式采集](/liveloom/distributed-ingest/)：当前已经可用的多节点接入方式
- [录制链路](/liveloom/recording/)：中心本机录制器的完整实现
- [DanmakuKit](/danmaku-kit/)：共享协议、事件模型与 React 渲染
- [DeskRadio](/deskradio/)：单机弹幕软件，复用 DanmakuKit
