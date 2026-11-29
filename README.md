# LiveLoom

LiveLoom 是一个品牌：

- **LiveLoom Web**：主产品，网页端的直播录制、检索与分析平台
- **DeskRadio**：客户端产品，把直播间收进桌面的单机弹幕软件
- **DanmakuKit**：两者共用的协议、事件模型与 React 弹幕组件

本仓库同时承载官网（Astro）和文档（Docusaurus `docs-site/`），统一部署到：

```text
https://sfqy211.github.io/LiveLoom/
https://sfqy211.github.io/LiveLoom/docs/
```

## 本地开发

使用 Node.js 24。

官网：

```bash
npm ci
npm run dev      # http://localhost:4321/LiveLoom/
npm run check
npm run build    # 静态产物在 dist/
```

文档：

```bash
npm --prefix docs-site ci
npm --prefix docs-site run dev   # http://localhost:3000/LiveLoom/docs/
npm --prefix docs-site run build # 静态产物在 docs-site/build/
```

## 页面

| 路径 | 内容 |
| --- | --- |
| `/` | 品牌首页：LiveLoom Web、DeskRadio、DanmakuKit |
| `/web/` | LiveLoom Web 主产品页 |
| `/deskradio/` | DeskRadio 产品页与下载入口 |
| `/recorder/` | LiveLoom Recorder 规划子页 |
| `/danmaku-kit/` | DanmakuKit 包与文档入口 |
| `/docs/` | 文档首页（三个项目的文档索引） |
| `/docs/liveloom/` | LiveLoom Web 当前实现与重构记录 |
| `/docs/deskradio/` | DeskRadio 使用、架构与 API |
| `/docs/danmaku-kit/` | DanmakuKit 协议、Rust/React API 与契约 |

## 相关仓库

- 客户端产品：[sfqy211/DeskRadio](https://github.com/sfqy211/DeskRadio)
- 共享内核：[sfqy211/DanmakuKit](https://github.com/sfqy211/DanmakuKit)
- 文档源码：本仓库 `docs-site/`

## 部署

推送到 `main` 后由 `.github/workflows/deploy.yml` 构建官网与文档，把文档输出复制到
`dist/docs/`，再统一发布到 GitHub Pages。仓库 Pages 的构建源需要设为 GitHub Actions。

## 许可

AGPL-3.0。站点依赖许可见 `THIRD_PARTY_NOTICES.md`。
