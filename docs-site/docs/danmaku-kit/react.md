---
title: React 组件
sidebar_position: 2
---

import useBaseUrl from '@docusaurus/useBaseUrl';

`@danmaku-kit/ui` 提供平台无关的弹幕展示组件与显示规则。React 19 与 React DOM 19 作为 peer dependency，由调用方提供。

## 安装与样式

```sh
npm install ../DanmakuKit/packages/ui
```

```ts
import "@danmaku-kit/ui";
import "@danmaku-kit/ui/styles.css";
```

## 组件

- `DanmakuMessageItem`：普通弹幕、纯表情、礼物、SC、舰长、活动及开播 / 下播标记。
- `InlineEmotText` 与 `isEmoticonOnlyContent`：最长表情 token 优先、原始图片尺寸、image / text / hidden 三种模式。
- `MedalBadge`：七档等级色、未点亮状态与字号缩放。
- `DanmakuImage`：默认浏览器 `<img>`；可通过 `imageComponent` 注入宿主图片组件。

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

## 显示规则

```ts
import {
  formatMessagePrice,
  resolveMessageAccent,
  normalizePriceColors,
} from "@danmaku-kit/ui/price-chip";
```

- SC 的 `price` 按人民币直传；礼物 / 舰长的 `price` 是金瓜子单价，乘数量后按 1000:1 换算。
- 金额六档配色与舰长三档配色由 `PriceColors` 配置。
- `formatTimestamp`、`formatDateTime`、`parseBubbleColor` 可从 `@danmaku-kit/ui/display` 单独导入。

## 注入能力

`DanmakuMessageItem` 通过 props 接收：

- `appearance`：`showMedal`、各项 `hide*`、`emoticonStyle`、`plainPriceMessages`、`priceColors`。
- `imageComponent` 与 `resolveImageUrl`：把 `wealth-level://<level>` 和表情 URL 映射到宿主资源。
- `onMention`、`onBlockUser`、`onOpenUrl`、`onCopy`：把交互交给调用方。
- `theme`：`light` / `dark`；缺省跟随 `.dark`。

## 测试

```sh
npm run typecheck
npm test
npm pack --workspace @danmaku-kit/ui --dry-run
```

`npm test` 使用 Node 内置测试运行器验证金额、配色、表情、图片适配与条目显示契约。
