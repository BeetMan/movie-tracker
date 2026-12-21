# 观影数据库（Movie Tracker）

[![CI](https://github.com/BeetMan/movie-tracker/actions/workflows/ci.yml/badge.svg)](https://github.com/BeetMan/movie-tracker/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Version](https://img.shields.io/badge/version-1.1.1-amber)](https://github.com/BeetMan/movie-tracker/releases)

个人影院观影记录管理应用。记录每一场电影：片名、日期、影院、影厅、座位、票价（多币种）、制式（IMAX / 杜比视界 / CINITY / 中国巨幕 / 4DX 等），并生成观影统计图表。支持票根截图识别自动填表、TMDB 海报墙。

纯前端，无后端，观影记录保存在浏览器 localStorage，默认不上传任何服务器（可选的 WebDAV 同步为端到端加密，见下）。页面引入了 [vibecafe.ai](https://vibecafe.ai) 的第三方访问统计脚本（见 `index.html`），会向其服务器发送页面访问数据；自行部署时可直接删除该 `<script>`。

**在线体验**：<https://beetya.ng/movie/>（内置 185 条演示数据，打开即用）

## 功能

- **记录管理**：增删改查，搜索、多维度筛选（年份 / 地区 / 制式 / 影院）、排序、分页
  - 删除后可「撤销」；新增时自动检测同片名同日期的疑似重复记录
  - 复选批量操作：批量删除（可撤销）、批量修改地区
  - 移动端自动切换为卡片布局，桌面端为表格
  - 连续录入模式：「保存并继续下一张」，攒票根批量补录不中断
  - 快捷键：`N` 记一笔、`/` 聚焦搜索
- **分享图生成**（canvas）：单条记录生成票根风卡片 PNG；一键生成「年度观影报告」长图（大数字、同比、制式分布、日历热力、海报条、条码编号），均可下载
- **海报墙**（TMDB）：按片名去重展示海报，年份筛选、二刷角标；错配可手动换海报，匹配结果缓存本地；记录列表同步显示海报缩略图
- **首页精选**：按当前年份筛选展示今日场次、即将观看的电影、往年同期记录、观影随笔和随机回顾。点击卡片从该场开始放映。
- **观影地图**：从统计概览按年份查看城市、影院和场次。手机上拖动列表顶部可切换三档高度。打开地图时从 OpenStreetMap 加载底图，向 Photon 查询未缓存的城市名；主动搜索地点时发送输入的关键词和城市中心坐标。点地图或选择搜索结果后保存校正，校正与清除操作随 WebDAV 同步，普通 JSON / CSV 只导出观影记录。
- **放映模式**：在全部记录中放映当前筛选结果，或从海报墙按观影日期回看。左右滑动或按方向键换场，点击海报翻看票根，支持随机回顾和自动放映。没有海报时展示片名与制式。
- **统计概览**（recharts）：总览卡片、年度 & 月度场次与花费趋势、制式分布饼图、常去影院 TOP 10、二刷影片榜、年度观影日历热力图、与上一年的同期对比
- **票根识别**（双模式）：
  - **AI 模式**：在「设置 → 云端 AI」选择 DeepSeek、Kimi、通义千问、火山方舟、Gemini、OpenAI 或自定义 OpenAI 兼容接口。各服务商独立保存 Key 和模型。点「检查 Key」读取账号模型列表，选择支持图片输入的模型，或手动填写 ID。自定义接口填写根地址（如 `https://api.example.com/v1`），需允许浏览器跨域请求。上传前在本机遮挡检测到的二维码和条形码。
  - **本地 OCR**（新用户默认）：tesseract.js 纯浏览器端离线识别，引擎 / WASM / 中英文语言包全部自托管（`public/tess`、`public/tessdata`），不依赖 CDN
  - 识别完成后 toast 列出自动填了哪些字段
- **影片评分**：在设置中检查 TMDB 和 OMDb Key。翻看放映票根时为已匹配影片加载 TMDB 评分，填写 OMDb Key 后可同时显示 IMDb、烂番茄和 Metacritic 评分。
- **多设备同步**（WebDAV，端到端加密，可选）：
  - 自备 WebDAV（坚果云 / Nextcloud / NAS 等），无需注册任何账号；同步内容只有一个加密快照文件
  - 数据在本地用加密口令经 PBKDF2 + AES-GCM 加密后才上传，网盘与中转服务器都看不到明文；口令只存在浏览器
  - 手动「立即同步」或「编辑后自动同步」；多设备按修改时间自动合并，删除会同步传播，冲突时新的覆盖旧的
  - 可在同步设置中手动开启「同步 TMDB / OMDb Key」（默认关闭，启用后写入 `schema 5` 加密快照，关闭后保留网盘上已有的 Key）。要同步删除 Key，请在开启同步时清空对应输入框并完成同步。云端 AI 识别 Key 始终不参与同步。
  - 需要 Cloudflare Worker 部署并配置 `WEBDAV_HOSTS` 白名单（见「部署」）；纯静态托管与演示站不提供同步
- **数据安全**：
  - 「数据 → 导出完整备份」与影见共用 `yingjian-backup` 格式，保存记录、删除标记、海报、影院校正、偏好设置及明文 TMDB / OMDb Key（不含云端 AI 识别 Key、同步密码和票根原图，请妥善保管备份文件）。合并和替换都会恢复文件中的非空 TMDB / OMDb Key。导入时仅将删除标记用于未保留的场次。
  - JSON / CSV 导出记录；导入可选「合并」（按 片名+日期+影院+座位 去重）或「整体替换」
  - 设置备份单独导出识别方式、各服务方 Key / 模型、主题、海报匹配缓存和同步配置，包含明文 API Key 和同步凭据，请妥善保管。
  - 超过 30 天未导出时显示备份提醒横幅（成功的同步也算一次备份）
  - 全局错误边界兜底，崩溃页面也可一键导出数据
- **多币种票价**：CNY / HKD / MOP / TWD / USD / EUR / JPY / KRW，统计时分币种汇总
- **深 / 浅双主题**：手动切换，写入 localStorage，首屏无闪烁

## 技术栈

React 19 · TypeScript · Vite 7 · Tailwind CSS 3.4 · shadcn/ui · react-router v7 · recharts · sonner · tesseract.js 7

## 开发

```bash
npm install      # 还原依赖
npm run dev      # 开发服务器（localhost:3000）
npm run build    # 构建（产物在 dist/）
npm run lint     # ESLint
npm test         # vitest 单元测试
```

## 项目结构

```
src/
├── data/movies.json        # 内置演示数据（185 条）
├── types/movie.ts          # 数据模型、制式词表与归类、币种、日期归一化
├── hooks/
│   ├── useMovies.ts        # 数据层：CRUD、合并导入、localStorage 持久化、导入导出
│   └── useTheme.ts         # 主题切换 + recharts 图表配色
├── lib/
│   ├── vision.ts           # AI 票根识别（服务商、模型列表与兼容接口）
│   ├── ocr.ts              # 本地 OCR 票根识别（tesseract.js，全自托管）
│   ├── tmdb.ts             # TMDB 海报匹配 + 可订阅的本地缓存 store
│   ├── webdav.ts           # WebDAV 同步客户端：下载 → 合并 → 上传加密快照
│   ├── davTransport.ts     # 同步传输层：网页走 /dav-proxy 代理，原生壳直连
│   ├── syncCrypto.ts       # 同步加密：PBKDF2 派生密钥 + AES-GCM
│   ├── settings.ts         # 设置导出/导入
│   └── stats.ts            # 统计聚合函数
├── sections/               # 记录表格 / 表单 / 统计 / 海报墙 / 设置
├── components/
│   ├── ErrorBoundary.tsx   # 全局错误边界（带数据导出逃生按钮）
│   └── ui/                 # shadcn/ui 组件
└── pages/Home.tsx          # 主页面
public/
├── tess/                   # 自托管 OCR 引擎（worker + WASM 核心）
└── tessdata/               # 中英文语言包
ios/  android/              # Capacitor 原生工程（Xcode / Android Studio 打开）
capacitor.config.ts         # 手机版外壳配置（appId、webDir=dist）
```

## 数据说明

- 运行时数据存 localStorage（key：`movie-db-v2`），格式为快照 `{ schema, records, tombstones }`：每条记录有 UUID `id` 与修改时间 `updatedAt`，删除的记录留下删除标记（tombstone），多设备同步靠它们做合并与删除传播
- 旧版 `movie-db-v1`（纯数组、数字 id）在首次加载时自动迁移到 v2，v1 原样保留不删；读取优先级：v2 > v1 > 内置 `movies.json`
- 「导出 JSON」仍是纯记录数组（不含删除标记），旧版本也能导入（旧版会重新编号 id）
- 同步原理：远端（你的 WebDAV）只存一个加密快照 `movie-tracker/snapshot.json.enc`，每次同步下载后与本地按「同 id 取最新、删除时间不早于修改时间视为已删」合并，再上传合并结果，各设备自然收敛。自动同步在启动时与编辑后触发，不实时轮询。Android 端用自写的 OkHttp 原生插件发请求（`DavHttpPlugin`）——系统 HttpURLConnection 不支持 MKCOL 等 WebDAV 方法
- 注意：「恢复演示数据」只影响当前设备，不含删除标记——同步后其他设备上的记录会合并回来。想清空所有设备请用批量删除
- 建议定期通过「导出 JSON」备份；清除浏览器数据会导致记录丢失
- 迁移设备：旧设备导出 JSON + 设置备份 → 新设备分别导入，海报匹配结果也一并带走

## 手机版（iOS / Android）

手机版用 [Capacitor](https://capacitorjs.com) 把同一套前端包进原生壳，代码复用率约 95%。数据仍在本地（WebView 的 localStorage），与网页版同一格式；同步走 CapacitorHttp **原生直连 WebDAV**——原生网络栈没有浏览器 CORS 限制，不需要任何代理。

```bash
npm run build && npx cap sync   # 构建前端并拷入 ios/android 工程（或 npm run cap:sync）
npx cap open ios                # 打开 Xcode（需 macOS + Xcode）
npx cap open android            # 打开 Android Studio
```

同步层是平台无关的：`webdav.ts` 的合并逻辑共用，传输层按平台切换（`davTransport.ts`）——网页版走 `/dav-proxy` 代理，原生壳直连。在 App 里同步功能始终可用，不依赖 `WEBDAV_HOSTS` 配置。

注意：WebDAV 地址需用 HTTPS（iOS ATS / Android 默认都禁明文 HTTP）。

原生端差异点（都以 `isNativeShell()` 分流，见 `src/lib/platform.ts`）：

- **票根拍照**：新增/编辑表单里出现「拍照」「相册」按钮，走 Capacitor 原生相机与相册选择器（iOS 的权限描述已在 `ios/App/App/Info.plist` 配好；Android 用 intent 拍照，无需声明相机权限）
- **状态栏**：文字颜色跟随应用深浅主题（`useTheme.ts` 联动 `@capacitor/status-bar`）
- **安全区**：`viewport-fit=cover` + body 的 `env(safe-area-inset-*)` padding 避开刘海与底部横条
- **站点统计**：vibecafe 脚本只在对网页版加载，App 里不注入

图标与启动屏已生成进 ios/android 工程。改动 `assets/` 源图后可重新生成（需要 devDependencies 里的 sharp 与 @capacitor/assets）：

```bash
node assets/gen-icons.mjs && npx @capacitor/assets generate
```

## 桌面版（macOS / Windows）

桌面版用 [Tauri 2](https://v2.tauri.app) 把同一套前端包进原生窗口，数据存本地。与网页版的关键差异：同步走 Rust 侧 HTTP（`tauri-plugin-http`）**直连 WebDAV**，没有浏览器 CORS 限制，不需要任何代理——这也是桌面版存在的主要意义。

```bash
npx tauri build        # 出当前平台安装包（macOS 产出 dmg 在 src-tauri/target/release/bundle/）
npx tauri dev          # 开发模式热重载
```

- **macOS**：本地直接构建（已配 Developer ID 签名）。注意 macOS 27 的 `xattr` 移除了 `-r` 递归选项导致打包报错，需用 shim 绕过（把 `-rc` 展开为 `find` 枚举），`PATH` 前置即可
- **Windows**：无法交叉编译，走 `.github/workflows/desktop-release.yml`（GitHub Actions 出 NSIS 安装包）
- 平台能力分流在 `src/lib/platform.ts`：相机/状态栏仅手机壳（Capacitor），直连 WebDAV 手机与桌面壳都行

## 部署

### 通用静态托管

`npm run build` 产物在 `dist/`，base 为相对路径 `./`，可直接丢到任意静态托管（含子目录）。

### Cloudflare（子路径部署，例如 `your-domain.com/movie/`）

仓库内不含任何个人域名配置，按以下步骤部署到你自己的域名：

```bash
cp wrangler.toml.example wrangler.toml   # 生成你自己的配置
# 编辑 wrangler.toml：routes 改成你的域名和路径，zone_name 改成你的域名，
#                     [vars] BASE_PATH 改成你的子路径（不带尾斜杠）

# package.json 里 build:cf 脚本的 --base 也要改成同一路径（带首尾斜杠，如 /movie/）
npm run build:cf
npx wrangler deploy                      # 首次会引导 OAuth 登录
```

原理：`worker.js` 是一个通用的子路径前缀剥离器（从 `BASE_PATH` 读取），配合静态资产 Worker 把应用挂到已有站点的子路径下，不影响域名上其他内容。注意 `routes` 是 TOML 顶层字段，必须写在 `[assets]` 表之前。

#### 启用 WebDAV 同步（可选）

浏览器无法直连 WebDAV 服务器（对方不发 CORS 头），同步请求由你自己的 Worker 经 `/dav-proxy` 同源中转。在 `wrangler.toml` 的 `[vars]` 里配置你用的 WebDAV 服务 host 白名单：

```toml
WEBDAV_HOSTS = "dav.jianguoyun.com"   # 多个用逗号分隔；非默认端口要带上，如 nas.example.com:5006
```

客户端和代理需一起部署，网盘需支持条件写入。首次创建使用 `If-None-Match: *`，更新时通过 `If-Match` 回传上次下载的强 ETag。客户端仅对坚果云（`dav.jianguoyun.com`）兼容不带引号的单个版本号。遇到 412 会重新下载并合并，最多尝试三次。已有文件缺少可用版本号时只允许拉取，不覆盖。

然后重新 `npx wrangler deploy`。配置后打开「设置」会出现「多设备同步」区域，填入 WebDAV 地址、用户名、应用密码与加密口令即可。**只在你自用的部署上配置白名单**：公开访问的站点配置后任何人都能借你的 Worker 跳板请求这些 host。代理只放行白名单内的 host、仅 HTTPS、仅 WebDAV 用的几个方法、不跟随重定向。

开发环境本地调试：`WEBDAV_HOSTS=localhost:8787 npm run dev`（vite 中间件与 Worker 共用同一份代理逻辑 `davProxy.js`）。

## License

[MIT](LICENSE)
