# LiveLoom 文档

LiveLoom 品牌下三个项目的统一文档：

- **LiveLoom Web**：主产品，当前 Vue 3 + .NET 10 实现与重构记录
- **DeskRadio**：客户端产品
- **DanmakuKit**：共享协议、事件模型与 React 组件

这是 `LiveLoom` 仓库内的 Docusaurus 子项目，构建产物发布到：

```text
https://sfqy211.github.io/LiveLoom/docs/
```

## 本地开发

使用 Node.js 24：

```bash
npm ci
npm run dev      # http://localhost:3000/LiveLoom/docs/
npm run build    # 静态产物在 build/
npm run typecheck
```

## 目录

```text
docs/
├── liveloom/         # LiveLoom Web 当前实现与重构记录
├── deskradio/        # DeskRadio 使用、架构与 API
└── danmaku-kit/      # 协议、Rust/React API、共享契约
sidebars/             # 每个 docs 实例的侧栏
src/pages/index.tsx   # 文档首页（纯文档索引）
static/media/         # 产品截图、演示 GIF 与视频
```

## 部署

`LiveLoom` 仓库的 `.github/workflows/deploy.yml` 会同时构建根目录的 Astro
官网和本目录的 Docusaurus 文档，把文档输出复制到 `dist/docs/`，再统一发布到
GitHub Pages。本目录不再单独部署。
