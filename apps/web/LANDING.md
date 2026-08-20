# 落地页（`/`）

站点根路径是**产品落地页**，聊天应用在 **`/app/`**。两个入口都在
`vite.config.ts` 的 `build.rollupOptions.input` 里；dev 服务器按目录结构解析，
不需要额外配置。

```
apps/web/index.html                             落地页（根入口）
apps/web/landing.css                            落地页样式
apps/web/landing.js                             落地页脚本（含 I18N 文案字典）
apps/web/public/landing/logo.webp               圆形品牌标（由 public/icons/icon-512.png 转 webp）
apps/web/public/landing/fonts/GeistPixel-Circle.woff2   fallback 显示字体
apps/web/public/landing/fonts/CrewmindPixelCN.woff2     中文点阵字体（子集，11KB）
apps/web/public/landing/fonts/FusionPixelFont-OFL.txt   ↑ 的 OFL 许可证（随包分发必须带）
apps/web/public/landing/art/step-{1,2,3}.webp           How it works 三步配图（480×480）
apps/web/public/landing/art/feature-{1..5}.webp         Features 五张卡片配图（640×640）
apps/web/public/landing/art/private-hero.webp           Self-hosted 大图（1600×900，按 4:5 居中裁）
apps/web/public/landing/motion/section-ambient.mp4      Download 那节的氛围视频
apps/web/public/landing/motion/section-ambient-poster.jpg  同上的 poster（reduced-motion 下只铺它）
apps/web/app/index.html                         聊天应用入口（React SPA，URL 是 /app/）
```

落地页是**零依赖静态页**：不 import 任何 React 代码、不引 npm 包、**不注册
Service Worker**。样式与脚本用 `<link>` / `<script type="module">` 引入，
不内联进 HTML。

## 页面结构

一屏（`.page`，高度恰好 `100vh`/`100dvh`）+ 其下四节可滚动内容：

| 区块 | 内容 |
|---|---|
| `.page`（`#home`） | 全屏 cover 背景视频 + header（logo / nav 药丸 / 语言药丸 / Sign in）+ hero（trust row、点阵标题、subhead、CTA）+ 四格 stats（count-up） |
| `#how` | How it works，三步横排：点阵编号 `01/02/03` + 贯穿的极淡连接线 + 配图 + 标题 + 说明 |
| `#features` | Features，不规则栅格：第一条通栏（文左图右），其余四条 2×2；每条是 `--pill-dark` 深色卡 + 1px 光边 + 顶部配图 + 白色圆形图标片 |
| `#private` | Self-hosted & private，左文右图；图按 4:5 竖裁，缓慢缩放 24s |
| `#download` | Get Crewmind，通栏氛围视频背景 + 三张深色玻璃卡（macOS 下载 / iPhone 三步 / 浏览器打开） |
| `footer` | 版权 + `Self-hosted · Open source` + `Created by Calvin` |

第一屏之下这四节的形状语言全部借自第一屏，没有一处是新造的：药丸圆角、
半透明玻璃卡（`--card-bg`）与 1px `rgba(255,255,255,.10)` 光边（`--glass-ring`——
比 hero 那条 `--ring` 收敛，因为背后是活的背景层）、hero CTA 的三层柔光
（`--glow` / `--glow-hover`，Download 的主按钮直接复用）、feature 卡里那颗白色圆形
图标片是 `.avatar-inner` 的同款。入场沿用同一条 `reveal`
（`cubic-bezier(.22,1,.36,1)`、0.85s、`blur(6px)`→0），只是改由 IntersectionObserver
在滚进视口时一次性触发，卡片之间用 `--d` 阶梯错开。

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
规范也改了。第一屏之下的小节沿用同一套语言：Inter 正文、点阵字体只出现在大标题、
编号与符号上、只有柔和白色微光，不引入卡片阴影堆叠或彩色动画；底不再是纯黑，
而是全页背景层（见下面「全页背景层」一节）。

`prefers-reduced-motion: reduce` 下所有入场动画关闭、直接显示终态，
count-up 直接落终值，平滑滚动也关掉，Self-hosted 大图的缓慢缩放停在原始比例，
**Download 那节的氛围视频根本不给 `<source>`**——只剩 poster 那张静止图，
一个字节都不下（已实测 `networkState === 0`）。

两处视频（第一屏背景、Download 氛围）同一条纪律：滚出视口 `pause`、
标签页切后台 `pause`、加载失败一声不吭（页面本来就是黑底，少了照样完整）。

## 字体

| 用途 | 来源 |
|---|---|
| UI（Inter 400/500/600） | Google Fonts CDN |
| 显示字体 `BubbledotICG-FinePos`（点阵，拉丁标题、数字、编号与符号） | OnlineWebFonts CDN。**族名必须精确**，本地不放 Bubbledot 文件 |
| fallback `Geist Pixel Circle` | 本地 `public/landing/fonts/GeistPixel-Circle.woff2` |
| **中文点阵 `Crewmind Pixel CN`**（中文大标题） | 本地 `public/landing/fonts/CrewmindPixelCN.woff2`，见下 |
| 品牌图标 | Font Awesome 6.5.2 free（cdnjs，带 SRI）。**注意 free 版 regular 集合有限**：`fa-regular fa-user-group` 之类的 Pro 图标会渲染成豆腐块，加图标前先确认在 free 里 |

`GeistPixel-Circle.woff2` 由 [vercel/geist-font](https://github.com/vercel/geist-font)
的 `fonts/GeistPixel/ttf/GeistPixel-Circle.ttf`（SIL OFL）用 fontTools 转成 woff2，
只作 fallback：主显示字体走 CDN。

### `Crewmind Pixel CN`（来源、许可、怎么重新子集化）

| | |
|---|---|
| 上游 | [TakWolf/fusion-pixel-font](https://github.com/TakWolf/fusion-pixel-font) `2026.08.11` release，`fusion-pixel-12px-proportional-zh_hans.ttf.woff2` |
| 许可 | **SIL OFL 1.1**（字体本体；仓库工具链是 MIT）。许可证正文随包分发在 `public/landing/fonts/FusionPixelFont-OFL.txt`——OFL 要求随字体一起分发，**删了就是违规** |
| 体积 | 子集后 **11,096 B**（目标是 ≤80KB，远在线内） |
| 覆盖 | `landing.js` 的 `I18N.zh` 字典里出现过的全部**非拉丁**字符，256 个 |

**为什么不是 Zpix。** Zpix（"最像素"）看着更对味，但它**不是 OFL**：README 写明
商业产品单产品授权 **USD $1000**，只有个人 / 教育用途免费。落地页是产品站，
用不起也不该用。Fusion Pixel 是真 OFL，效果也够。

**拉丁与数字故意不在子集里**：字体栈是
`'BubbledotICG-FinePos', 'Geist Pixel Circle', 'Crewmind Pixel CN', 苹方…`，
字母数字命中排在前面的 Bubbledot，汉字才落到 Crewmind Pixel CN——所以中文态里的
`AI`、`Crewmind` 和英文态长得**一模一样**，两版是同一套字形语言。

**改了 `I18N.zh` 的文案就要重新子集化**（子集里没有的字会逐字回退到苹方，
不是豆腐块，但那一个字会突然变成黑体，很显眼）：

```bash
# 临时 venv，别装进项目依赖
python3 -m venv /tmp/fontenv && /tmp/fontenv/bin/pip install fonttools brotli
# 上游字体（约 4.6MB zip，解压后取 zh_hans 那一份）
curl -L -o /tmp/fp.zip https://github.com/TakWolf/fusion-pixel-font/releases/download/2026.08.11/fusion-pixel-font-12px-proportional-ttf.woff2-v2026.08.11.zip
unzip -o /tmp/fp.zip -d /tmp/fp
# 从 I18N.zh 里抠出所有非拉丁字符，去重后子集化
/tmp/fontenv/bin/pyftsubset /tmp/fp/fusion-pixel-12px-proportional-zh_hans.ttf.woff2 \
  --text="$(node -e '…把 I18N.zh 的 value 拼起来，过滤掉 codepoint <= 0x2000 的字符…')" \
  --flavor=woff2 --layout-features= --no-hinting --desubroutinize \
  --name-IDs=1,2,3,4,5,6 --drop-tables+=DSIG \
  --output-file=apps/web/public/landing/fonts/CrewmindPixelCN.woff2
```

**字号必须是 12 的整数倍。** 字面是 12px 网格（`unitsPerEm` 1200 → 1 像素 = 100 单位），
字号取 12 的倍数时一个逻辑像素才正好落在整数上，点阵是干净的方块；否则会被亚像素
缩放糊掉，"像素感"就没了。所以中文态的标题用的是**离散档位**而不是 `clamp()`：

| | 档位 | letter-spacing |
|---|---|---|
| `.headline` | 36 / 48（≥560px）/ 60（≥900px）/ 72（≥1200px） | 2 / 3 / 4 / 4 px |
| `.section-title` | 24 / 36（≥720px） | 1 / 2 px |

`letter-spacing` 也取整数 px（点阵中文比黑体需要更松的字距，方块字不留缝会糊成一片），
`word-spacing: -0.25em` 把 `AI 同事` 里那个拉丁宽度的空格收一收——每档乘出来都是整数
（9 / 12 / 15 / 18）。字重固定 `400`：点阵字体只有一个字重，写 600 会触发浏览器的
合成加粗，直接糊掉。

三个 trust 头像用的是 `fa-docker` / `fa-apple` / `fa-github`，代表的是"能跑在哪、
代码在哪"，**不是**"哪些公司在用我们"——别换成会让人误解成客户背书的品牌。

## 中英双语

全站文案在 `landing.js` 的 `I18N = { en, zh }` 字典里，**只此一份**。HTML 里写的是
英文默认值（没有 JS 也能读），带标记的节点由 `applyLang()` 批量替换：

| 标记 | 替换的东西 |
|---|---|
| `data-i18n="key"` | `textContent` |
| `data-i18n-label="key"` | `aria-label` |

`<title>`、`meta[name=description]`、`<html lang>`（`en` / `zh-CN`）与
`<html data-lang>`（`en` / `zh`，CSS 分支靠它）一起跟着切。

**加文案的规矩：先在两个语言里都写好，再上 HTML。** `applyLang()` 遇到字典里没有的
key 会跳过（保留 HTML 里的英文）而不是抛错——半截中文页比报错更难被发现。

默认语言：`localStorage.crewmindLang` 优先，没有就看
`navigator.language` / `navigator.languages` 里有没有 `zh`，有则中文，否则英文。
用户点过切换就写回 `localStorage`（无痕模式下 `localStorage` 会抛，已 try 住，
只是下次不记得）。

切换控件是深灰药丸里的两段 `EN / 中文`（底色与阴影来自 `.sign-in`，
"选中亮 / 未选 `opacity .5`"来自 `.nav-link`，没有引入新控件样式），
桌面在 header、移动端在汉堡菜单里，两份共用同一套 `data-lang-set` 逻辑。

### 语言药丸为什么要绝对定位（别顺手改回流里）

`≥901px` 时 `.site-header .lang-pill` 是 `position:absolute` 挂在 header 右端的，
**不参与 flex 流**；配套把 `.site-header` 的 `max-width` 从 720 提到 880 给它腾挂点。
这两件事加起来的效果是：logo / nav 药丸 / Sign in 的位置与尺寸**和加语言切换之前
逐像素一致**（内容是居中的，header 比内容宽时内容位置只跟视口中线有关）。
已在 1280 / 1440 / 1024 / 901 四个宽度上逐元素比对确认过。

`≤900px` 右边没富余了，药丸回到 flex 流里排在 Sign in 前面；nav 药丸在 760px 以上
仍保持满宽 430，只有 721–760 这一小段会被挤掉 3–12px。`≤720px` 整个隐藏，
改由汉堡菜单里的那一份负责。

### 中文标题的字体

`--font-display`（BubbledotICG-FinePos）**没有中文字形**，中文标题挂上去会整行回退成
苹方——那就是"中文版大标题没有像素感"的来历。现在
`html[data-lang='zh'] .headline, html[data-lang='zh'] .section-title` 用
`--font-display-cjk`：拉丁数字仍是 Bubbledot，汉字落到 `Crewmind Pixel CN`。
档位与字距见上面「字体」一节。这些选择器的特异性（0,2,1）高于各 media query 里的
`.headline`（0,1,0），不依赖书写顺序。

**使用范围只有大标题，别往外扩。** hero 的 `h1` 与各 section 的 `h2` 用点阵；
正文、说明、按钮小字、`section-eyebrow`、卡片标题（`.step-name` / `.feature-name` /
`.get-name`）一律留在 Inter / 苹方栈——12px 网格的点阵中文放到 13px 以下几乎不可读。

点阵字体在两种语言下都继续用于数字与短英文标签：stats 的 `# * % <`、
How it works 的 `01/02/03`、iPhone 三步的编号、Self-hosted 的要点符号——
那些位置本来就没有中文。

## 全页背景层（`.site-bg`）

第一屏之下曾经是纯黑，和 hero 那段视频断层。现在 `<body>` 里、内容之前有一层
`position:fixed` 的背景，把第一屏视频的视觉语言（深黑底 + 紫粉光带 + 点阵数字雨 +
细噪点）延伸到整页：

```
<div class="site-bg">           z-index 0，fixed，pointer-events:none
  .site-bg-glow-a               radial 紫 rgba(190,90,255,.20)，72s 漂移
  .site-bg-glow-b               radial 粉 rgba(255,70,180,.16)，88s 反向漂移
  .site-bg-dots                 22px 网格的 1px 白点，上下 mask 化开
  canvas.site-bg-rain           点阵数字雨，opacity .5，内容由 landing.js 画
```

`main` 与 `.site-footer` 是 `position:relative; z-index:1`，压在它上面；第一屏的视频
在 `main` 里，所以**首屏把这层完全盖住**——已实测 EN 首屏与加这层之前**零像素差异**
（隐去视频、冻结动画后逐像素比对，16 个 hero 元素的几何与字体也逐项相同）。
遮罩（40）/ sheet（50）在 `main` 之外，仍然压在最上面。

**四条性能纪律，改之前先想清楚：**

1. 辉光只动 `transform`（合成层）。**别改成动 `background-position`**——那会每帧
   重绘整个视口。位移刻意只有 3% / 2%：读正文时余光不该被背景牵走。
2. 全页只有**一块** canvas。限帧 30fps（两帧不到 33ms 直接 return）、
   `document.hidden` 时 `cancelAnimationFrame`。
3. `≤720px` 与 `prefers-reduced-motion` 下 canvas **根本不启动**（JS 不起 rAF，
   CSS 再 `display:none` 双保险）。移动端省电；减弱动效下辉光停在初始帧，
   **点阵纹理保留**——静态的，不刺眼，少了整页又会退回纯黑。
4. 带 `backdrop-filter` 的元素只有 `.feature`（5 张）和 `.get-card`（3 张），
   两组永远不在同一屏，**同屏最多 3 个**（已实测）。图片位 `.media` 不加：
   它被不透明的图铺满，模糊了也看不见，纯浪费。

数字雨的拖尾**不是**用半透明黑盖出来的——那会在透明 canvas 上糊出一层黑纱，把底下
的辉光压掉。用的是 `destination-out` 逐帧削 alpha，字符自己淡出，辉光一点没被弄脏。
字符只在跨过一整格（16px）时才落一个，所以是一个个的字，不是拖成一条竖线。

配套地，第一屏之下的卡片从不透明底改成**半透明玻璃**（`rgba(40,40,42,.55)` +
`blur(8px) saturate(120%)` + `rgba(255,255,255,.10)` 光边，hover 到 `.22` 加一圈
`0 0 30px rgba(190,90,255,.12)` 紫光），Download 那节的氛围视频降到 `opacity:.35`
并用上下渐隐的 `mask` 接回背景层（原来那层黑 scrim 会把背景层切出一个方块）。
hero 的 `.avatar` / `.trust-pill` / `.sign-in` 仍然是不透明的 `--pill-dark`，
一个像素都没动。

## 素材容缺（图片/视频可能比页面晚到）

配图与氛围视频由另一条流水线生成。**页面必须在素材缺席时依然是完整的**：

- 每张配图都包在 `<figure class="media" data-media>` 里，`<img>` 带
  `onerror="this.parentNode.hidden = true"`（inline，解析时就在，不等模块脚本），
  `landing.js` 再补一道监听接住"脚本跑起来时已经失败了"的情况。两道都幂等。
- 图片是**绝对定位铺满**容器的，容器高度来自 `aspect-ratio` 或 flex 拉伸——所以
  `<figure>` 一收，卡片/步骤只是少一块图，**排版不塌，也绝不会留下碎图标**。
- 左右分栏的 Self-hosted 那节额外挂 `[data-media-host]`：图没了就加 `.no-media`
  收成单列（另有 `:has()` 分支兜底），不留半幅空白。
- 氛围视频的 `<source>` 是 `landing.js` 从 `data-src` 挂上去的。素材没到就只剩
  poster / 全页背景层，排版一模一样。
- 已实测：把 `landing/art/**` 与 `landing/motion/**` 整个 block 掉，9 个 `<figure>`
  全部自收，控制台零报错，无横向溢出。

**素材到位后无需改任何代码即可生效**（文件名见上面的目录表）。

## 待替换的占位内容

- **`hello@crewmind.app` 是占位邮箱**（Contact 面板里那一个）。有真实收件地址后
  改 `index.html` 里 `.contact-mail` 的 `href` 与文字。
- 页脚的 `© 2026 Crewmind` 年份写死，跨年记得改（`I18N` 里 `foot.copy` 两个语言各一处）。
- 页脚署名 `Created by Calvin` / `由 Calvin 打造`（`foot.by`）。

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
