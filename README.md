<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/Cinema-Journal-App/.github/main/profile/images/AppIcon-Dark.png">
    <img src="https://raw.githubusercontent.com/Cinema-Journal-App/.github/main/profile/images/AppIcon.png" width="76" alt="影见">
  </picture>
</p>
<h1 align="center">影见 · Cinema Journal for Web</h1>
<p align="center"><em>A local-first cinema journal for browsers, macOS and Windows.</em></p>
<p align="center">
  <a href="https://beetya.ng/cinemajournal">官网</a> ·
  <a href="https://github.com/Cinema-Journal-App">全平台</a> ·
  <a href="https://beetya.ng/movie/">打开网页版</a> ·
  <a href="docs/guide.md#部署">部署与配置</a> ·
  <a href="https://beetya.ng/movie/privacy">隐私政策</a>
</p>

<p align="center">
  <a href="https://github.com/Cinema-Journal-App/cinema-journal-web/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/Cinema-Journal-App/cinema-journal-web/actions/workflows/ci.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/license-MIT-b45309"></a>
</p>

打开[在线演示](https://beetya.ng/movie/)，从一张票根开始整理观影记录。用表格批量补录，按片名、影院或制式查找，再到统计页看看最常去的影院、重看的电影和一年里的观影花费。

<p align="center">
  <img src="https://raw.githubusercontent.com/Cinema-Journal-App/.github/main/profile/images/web-posters.webp" width="100%" alt="观影数据库的六列海报墙，《雾港来信》的海报右上角标着「2 刷」">
</p>
<p align="center"><sub>海报墙 · 16 场观影，15 部电影</sub></p>

## 本地运行

使用 Node.js 22 和 npm。开发服务器默认监听 [localhost:3000](http://localhost:3000)。

```sh
git clone https://github.com/Cinema-Journal-App/cinema-journal-web.git movie-tracker
cd movie-tracker
npm ci
npm run dev
```

```sh
npm run lint
npm test
npm run build
```

构建产物位于 `dist/`。新浏览器首次打开会载入 [185 场演示记录](src/data/movies.json)。按 `N` 新增，按 `/` 搜索。点「数据」可以导入 JSON、CSV 或影见完整备份。

## 选择运行方式

| 运行方式 | 入口 | WebDAV 连接 |
| --- | --- | --- |
| 浏览器 / PWA | [静态托管与 Cloudflare Worker](docs/guide.md#部署) | 自部署时配置同源代理与主机白名单 |
| macOS / Windows | [Tauri 2](src-tauri) · `npx tauri dev` | 桌面端直接连接 |
| iOS / Android 网页外壳 | [Capacitor](capacitor.config.ts) · `npm run cap:sync` | 原生网络接口直接连接 |

独立原生客户端分别在 [SwiftUI](https://github.com/Cinema-Journal-App/cinema-journal-swiftui)、[Android Compose](https://github.com/Cinema-Journal-App/cinema-journal-android) 和 [HarmonyOS ArkUI](https://github.com/Cinema-Journal-App/cinema-journal-arkui) 仓库。它们与网页共享[同步协议](https://github.com/Cinema-Journal-App/cinema-journal-swiftui/blob/main/docs/sync-protocol.md)和完整备份格式。

## 开发入口

- [首页](src/pages/Home.tsx) · [记录表格](src/sections/RecordsTable.tsx) · [海报墙](src/sections/PosterWall.tsx) · [观影地图](src/sections/ViewingMap.tsx)
- [片库状态](src/hooks/useMovies.ts) · [统计计算](src/lib/stats.ts) · [备份](src/lib/backup.ts) · [WebDAV](src/lib/webdav.ts)
- [本机 OCR](src/lib/ocr.ts) · [云端识票](src/lib/vision.ts) · [票根卡片](src/lib/ticketCard.ts) · [年度报告](src/lib/reviewCard.ts)
- [完整使用与部署指南](docs/guide.md) · [Worker 配置示例](wrangler.toml.example) · [桌面构建工作流](.github/workflows/desktop-release.yml)

## 数据与隐私

网页把片库存放在当前浏览器的 `localStorage`。清除站点数据前请导出备份。完整备份可能包含明文 TMDB 和 OMDb 密钥，独立的设置备份还可能包含同步凭据。请勿把这些文件或原始票根贴到公开 Issues。

本机 OCR 使用随网站部署的识别引擎和语言包。云端识票、影片资料和在线地图会按需访问对应服务。网页版还加载 [vibecafe.ai](https://vibecafe.ai) 的访问统计脚本，自部署可在 [index.html](index.html) 中移除。

## 素材与许可

网页地图使用 [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright) 数据。影见图标、院线与制式标志、影片海报和服务商商标归各自权利人所有。详见[素材与许可说明](https://github.com/Cinema-Journal-App/.github/blob/main/ASSETS.md)。

本仓库代码采用 [MIT 许可证](LICENSE)。第三方依赖遵循各自的许可。
