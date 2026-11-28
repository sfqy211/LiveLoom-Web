# LiveLoom 官网

LiveLoom 生态的官网骨架：生态首页与 DeskRadio、LiveLoom Web、LiveLoom Recorder、DanmakuKit 四个产品页。

站点使用 Astro 静态构建，部署到 GitHub Pages：

```text
https://sfqy211.github.io/LiveLoom/
```

## 本地开发

使用 Node.js 24：

```bash
npm ci
npm run dev      # http://localhost:4321/LiveLoom/
npm run check
npm run build    # 静态产物在 dist/
```

## 页面

| 路径 | 内容 |
| --- | --- |
| `/` | 生态首页 |
| `/deskradio/` | DeskRadio 产品页与下载入口 |
| `/web/` | LiveLoom Web 规划 |
| `/recorder/` | LiveLoom Recorder 规划 |
| `/danmaku-kit/` | DanmakuKit 包与文档入口 |

## 相关仓库

- 单机弹幕软件：[sfqy211/DeskRadio](https://github.com/sfqy211/DeskRadio)
- 共享内核：[sfqy211/DanmakuKit](https://github.com/sfqy211/DanmakuKit)
- 文档站：[sfqy211/LiveLoom-Docs](https://github.com/sfqy211/LiveLoom-Docs)

## 部署

推送到 `main` 后由 `.github/workflows/deploy.yml` 构建并发布。仓库 Pages 的构建源需要设为 GitHub Actions。

## 许可

AGPL-3.0。站点依赖许可见 `THIRD_PARTY_NOTICES.md`。
