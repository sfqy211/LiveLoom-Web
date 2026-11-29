---
title: DanmakuKit
slug: /
sidebar_position: 0
description: LiveLoom 生态的共享内核：Bilibili 协议、事件模型、React 弹幕组件与共享契约。
---

import useBaseUrl from '@docusaurus/useBaseUrl';

DanmakuKit 是 LiveLoom 生态的共享内核，供 DeskRadio、LiveLoom 与 LiveLoom Docs 共同使用；规划中的 LiveLoom Recorder 也会复用同一份实现。协议解析、事件模型和弹幕渲染只有一份实现。

<figure className="doc-figure">
  <img
    src={useBaseUrl('/media/danmaku-kit/message-render.webp')}
    alt="DanmakuMessageItem 渲染的弹幕：送礼与开通舰长的金额胶囊、粉丝牌和不同颜色的用户名"
    width="1040"
    height="620"
    loading="lazy"
  />
  <figcaption><code>DanmakuMessageItem</code> 实际渲染的弹幕：金额胶囊、粉丝牌与用户名颜色（开发版本截图）。</figcaption>
</figure>

## 包

| 包 | 路径 | 职责 |
| --- | --- | --- |
| `danmaku-kit` | `crates/danmaku-kit` | 平台无关的弹幕事件模型、Bilibili 协议解析、直播流 / 关键帧解析 |
| `@danmaku-kit/ui` | `packages/ui` | React 弹幕条目、表情正文、粉丝牌、金额与配色规则、浏览器画面抓帧 |

## 在生态中的位置

- **DeskRadio** 通过固定 Git 修订使用 Rust crate，通过本地 `file:` 依赖使用 React 包。
- **LiveLoom Web** 与规划中的 **LiveLoom Recorder** 使用同一个 Rust crate；Recorder 的本地 UI 也复用 React 包。
- **LiveLoom Docs** 维护协议、事件模型和 API 说明。

## 快速安装

Rust：

```toml
[dependencies]
danmaku-kit = { git = "https://github.com/sfqy211/DanmakuKit.git", rev = "<revision>" }
```

React：

```sh
npm install ../DanmakuKit/packages/ui
```

```ts
import "@danmaku-kit/ui/styles.css";
import { DanmakuMessageItem } from "@danmaku-kit/ui";
```

## 继续阅读

- [Rust API](/danmaku-kit/rust/)
- [React 组件](/danmaku-kit/react/)
- [协议与事件模型](/danmaku-kit/protocol/)
- [共享契约](/danmaku-kit/contracts/)

## 仓库

- 源码：[GitHub · sfqy211/DanmakuKit](https://github.com/sfqy211/DanmakuKit)
- 版本：`0.1.0`
- 许可证：AGPL-3.0（上游 MIT / CC BY-NC 4.0 声明见仓库 `THIRD_PARTY_NOTICES.md`）
