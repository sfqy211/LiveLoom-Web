---
title: DeskRadio
slug: /
sidebar_position: 0
description: DeskRadio（工位电台）桌面弹幕伴侣的安装、使用、架构与 API 文档。
---

import useBaseUrl from '@docusaurus/useBaseUrl';

DeskRadio（工位电台）是 LiveLoom 生态的单机弹幕软件。它把 B 站直播弹幕和视频音频放进桌面：弹幕窗可以透明、贴边收起、隐藏到托盘，也可以收成一行输入框；视频在后台播放，字幕和弹幕留在眼前。

## 界面预览

:::note
以下截图来自 DeskRadio 0.4.x 开发版本，当前版本的界面细节可能略有差异。
:::

<figure className="doc-figure doc-figure--portrait">
  <img
    src={useBaseUrl('/media/deskradio/danmaku-panel.webp')}
    alt="DeskRadio 弹幕窗实拍：顶部直播状态栏，中间礼物栏与带粉丝牌的弹幕列表，底部活动栏和输入框"
    width="1040"
    height="1520"
    loading="eager"
  />
  <figcaption>弹幕窗实拍：礼物、醒目留言（SC）与上舰消息排在礼物栏，普通弹幕带粉丝牌与昵称颜色，底部是进场 / 点赞活动栏与输入框（开发版本截图）。</figcaption>
</figure>

<div className="doc-media-grid">
  <figure className="doc-figure doc-figure--wide">
    <img
      src={useBaseUrl('/media/deskradio/appearance-settings.webp')}
      alt="DeskRadio「外观设置」面板：主题、背景透明度、字体大小、表情样式、吸附动画与隐藏元素选项"
      width="1040"
      height="834"
      loading="lazy"
    />
    <figcaption>「外观设置」：主题、背景透明度、字体大小与表情样式，下方可隐藏荣耀等级、粉丝牌、房管标志、昵称颜色、用户昵称与高能榜（开发版本截图）。</figcaption>
  </figure>
  <figure className="doc-figure">
    <img
      src={useBaseUrl('/media/deskradio/listen-favorites.webp')}
      alt="DeskRadio「听视频」收藏夹内容页：共 6 个视频，列表显示封面、标题、UP 主与时长"
      width="1400"
      height="788"
      loading="lazy"
    />
    <figcaption>「听视频」的收藏夹内容：共 6 个视频，点某一行或「播放全部」把列表加入播放队列（开发版本截图）。</figcaption>
  </figure>
  <figure className="doc-figure">
    <img
      src={useBaseUrl('/media/deskradio/video-player.webp')}
      alt="DeskRadio 听视频播放页：左侧封面、右侧随播放高亮的字幕和底部播放控制"
      width="1400"
      height="788"
      loading="lazy"
    />
    <figcaption>播放页：封面、字幕阅读区与底部播放控制，字幕会跟随播放高亮（开发版本截图）。</figcaption>
  </figure>
</div>

<figure className="doc-figure">
  <video
    controls
    muted
    loop
    playsInline
    preload="metadata"
    poster={useBaseUrl('/media/deskradio/demo-poster.webp')}
  >
    <source src={useBaseUrl('/media/deskradio/demo.mp4')} type="video/mp4" />
    <img
      src={useBaseUrl('/media/deskradio/demo.gif')}
      alt="DeskRadio 直播间列表与弹幕窗演示动图（视频回退）"
      width="960"
      height="506"
      loading="lazy"
    />
  </video>
  <figcaption>DeskRadio 直播间列表与弹幕窗演示（开发版本截图）。</figcaption>
</figure>

## 从这里开始

| 文档 | 内容 |
| --- | --- |
| [快速开始](/deskradio/guide/quick-start/) | 下载安装、登录账号、进入直播间 |
| [安装与更新](/deskradio/guide/install/) | 平台安装包、共享核心准备、开发环境 |
| [功能总览](/deskradio/guide/features/) | 桌面与窗口、直播与消息、视频 |
| [常见问题](/deskradio/faq/) | 免费吗、支持哪些平台、匿名能不能用 |

## 主要能力

- **弹幕小窗**：置顶、贴边自动收起、仅输入框、鼠标透传、隐身，透明度与字号可调。
- **直播互动**：多账号、礼物 / 弹幕 / 活动三栏、表情、关键词与用户屏蔽、自动发送与自动点赞。
- **听视频**：收藏夹与稍后再看、字幕跟随、迷你播放条、独立视频弹幕窗。
- **本地优先**：账号、房间、设置与缓存保存在本地 SQLite；直播音频与实时字幕在本地处理。
- **AI 接入**：本地 MCP server 把应用能力暴露给外部 AI 客户端。

## 产品信息

- 源码与问题反馈：[GitHub · sfqy211/DeskRadio](https://github.com/sfqy211/DeskRadio)
- 下载：[最新版本](https://github.com/sfqy211/DeskRadio/releases/latest)
- 共享核心：[DanmakuKit](/danmaku-kit/)
- 许可证：AGPL-3.0
