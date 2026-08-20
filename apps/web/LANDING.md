# 落地页（`/`）

站点根路径是**产品落地页**，聊天应用在 **`/app/`**。两个入口都在
`vite.config.ts` 的 `build.rollupOptions.input` 里；dev 服务器按目录结构解析，
不需要额外配置。

```
apps/web/index.html                             落地页（根入口）
apps/web/landing.css                            落地页样式
apps/web/landing.js                             落地页脚本
apps/web/public/landing/logo.webp               圆形品牌标（由 public/icons/icon-512.png 转 webp）
apps/web/public/landing/fonts/GeistPixel-Circle.woff2   fallback 显示字体
apps/web/app/index.html                         聊天应用入口（React SPA，URL 是 /app/）
```

落地页是**零依赖静态页**：不 import 任何 React 代码、不引 npm 包、**不注册
Service Worker**。样式与脚本用 `<link>` / `<script type="module">` 引入，
不内联进 HTML。

## 页面结构

一屏（`.page`，高度恰好 `100vh`/`100dvh`）+ 其下四节可滚动内容：

| 区块 | 内容 |
|---|---|
| `.page`（`#home`） | 全屏 cover 背景视频 + header（logo / nav 药丸 / Sign in）+ hero（trust row、点阵标题、subhead、CTA）+ 四格 stats（count-up） |
| `#how` | How it works，三步 |
| `#features` | Features，五条 |
| `#private` | Self-hosted & private，一段说明 + 四个要点 |
| `#download` | Get Crewmind：macOS 下载 / iPhone 三步 / Continue in browser |
| `footer` | 版权 + `Self-hosted · Open source` |

导航：`Home` / `Features` / `Download` 是页内锚点（active 态跟随滚动位置，
判据是"视口上方 40% 那条线落在哪一节"，不是可见比例——屏幕一高，可见比例
会在相邻两节之间反复横跳）；`Contact` 打开白色 sheet 面板，与移动端汉堡菜单
共用同一套视觉（遮罩 + `menuIn` 动效 + Esc / 点遮罩 / 点链接关闭）。

出站链接只有三个去处：`/app/`（CTA、Sign in、Continue in browser）、
`/api/download/macos`（macOS 安装包）、`mailto:`（Contact）。

## 版式规范（数值是定死的，别顺手"优化"）

`landing.css` 里第一屏那一段的每个数值都来自产品同学给的规范：nav 药丸高度、
trust 头像的 5px 内边距与 `-0.42` 重叠系数、标题的 `clamp(28px,6.2vw,80px)` 与
三档 letter-spacing、CTA 的三层柔光、stats 的错开延迟与 count-up 时长
（`1500 + i*80`ms，起始偏移 `480 + i*90`ms，easeOutCubic）。改这些之前先确认
规范也改了。第一屏之下的小节沿用同一套语言：黑底、Inter 正文、点阵字体只出现
在编号与符号上、只有柔和白色微光，不引入卡片阴影堆叠、彩色或渐变动画。

`prefers-reduced-motion: reduce` 下所有入场动画关闭、直接显示终态，
count-up 直接落终值，平滑滚动也关掉。

## 字体

| 用途 | 来源 |
|---|---|
| UI（Inter 400/500/600） | Google Fonts CDN |
| 显示字体 `BubbledotICG-FinePos`（点阵，标题与 stat 符号） | OnlineWebFonts CDN。**族名必须精确**，本地不放 Bubbledot 文件 |
| fallback `Geist Pixel Circle` | 本地 `public/landing/fonts/GeistPixel-Circle.woff2` |
| 品牌图标 | Font Awesome 6.5.2 free（cdnjs，带 SRI）。**注意 free 版 regular 集合有限**：`fa-regular fa-user-group` 之类的 Pro 图标会渲染成豆腐块，加图标前先确认在 free 里 |

`GeistPixel-Circle.woff2` 由 [vercel/geist-font](https://github.com/vercel/geist-font)
的 `fonts/GeistPixel/ttf/GeistPixel-Circle.ttf`（SIL OFL）用 fontTools 转成 woff2，
只作 fallback：主显示字体走 CDN。

三个 trust 头像用的是 `fa-docker` / `fa-apple` / `fa-github`，代表的是"能跑在哪、
代码在哪"，**不是**"哪些公司在用我们"——别换成会让人误解成客户背书的品牌。

## 待替换的占位内容

- **`hello@crewmind.app` 是占位邮箱**（Contact 面板里那一个）。有真实收件地址后
  改 `index.html` 里 `.contact-mail` 的 `href` 与文字。
- 页脚的 `© 2026 Crewmind` 年份写死，跨年记得改。

## 版本号

Download 区的 macOS 卡片会尝试 `GET /api/version-policy` 读
`policy.latestVersions.macos` 显示成 `v<版本>`。**这个端点要求登录**，匿名访客
拿到 401，此时什么都不显示（宁可没有，也不显示"未知"）。要让访客也看到版本号，
得把它做成公开端点或另开一个只读的公开版本接口。

## 连带的路由改动（改路由时一并检查）

- `public/manifest.webmanifest`：`id` / `start_url` / `scope` → `/app/`
- `src/main.tsx`：SW 注册 `navigator.serviceWorker.register('/sw.js', { scope: '/app/' })`
- `public/sw.js`：app shell 预缓存与导航兜底 → `/app/`
- `apps/desktop/src-tauri/crewmind.config.json` 的 `prodUrl`、
  `apps/desktop/src-tauri/src/lib.rs` 的 `DEV_URL` / `FALLBACK_PROD_URL` → 带 `/app/`
- 旧版本遗留的 scope 为 `/` 的 Service Worker 由 `landing.js` 自动注销
  （scope 在注册时定死，不会因为新版本改成 `/app/` 就自己收窄）
