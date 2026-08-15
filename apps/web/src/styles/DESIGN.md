# Crewmind 设计规范 v4「双主题：精密仪器 / 暗夜引擎」

> **先读完这份，再动任何 CSS。**
>
> v4 不是又一次转向，是把 v3 的「光与玻璃」**分成两种性格**并定版。
> 唯一权威的观感参照是 `design/style-preview.html` 的**方向 01 与方向 03**；
> 这份文档负责把那两张样板翻译成能落地、能长期维护的令牌契约。
>
> **v3 的一切纪律全部继承**：IM 拟真（§6.0）、中文文本纪律（§14）、
> 性能纪律（§12）、Clay 单一强调色、仅下圆角的填充按钮、三档玻璃。
> v4 只增加了三件事：
>
> 1. **双主题令牌架构**（§2）—— 语义层按 `<html data-theme>` 整体重取值，
>    组件零改动换肤；顺带还清了 v3 记在账上的命名债。
> 2. **两个主题各自的光效 / 动效语言**（§2.9）与**两个共用的签名时刻**（§7.3）。
> 3. **原生控件清剿**（§11.5）—— 指针、光标、选择器、勾选框、滚动条、
>    autofill 一处不留系统默认外观。
>
> ---
>
> ### 两句话记住这两个主题
>
> **浅色「精密仪器」**：一台校准过的仪器。冷静、锋利、可信。
> 几乎不发光，光只在你**碰它**的时候出现一次（按压激光线、发送迸发、完成光轨）。
> 背景是静止的工程网格 + 左沿刻度尺。全站 90ms snap，圆角 4-6px，
> 数字全部 tabular-nums，读起来像仪表读数。
>
> **深色「暗夜引擎」**：一台在暗处运转的引擎。沉稳、高级、专业感极强。
> `#0b0b0d` 中性深底，**所有边界都是 white/8-18% 的光膜，没有一根灰色描边**。
> hover 时边框"通电"，composer 是悬浮的发光玻璃胶囊，
> 背景是 58 秒一循环的星云光场。Clay 在这里第一次成为真正会发光的强调。

---

## 0. 气质

**同一台设备，白天在灯下，晚上在暗处。**

两个主题**结构完全同构**：同样的三档表面层次、同样的 1px 边、同样的 chip 密度、
同样的四形态主流、同样的两个签名时刻。差别只在语义层令牌的取值 ——
这正是当初选「① / ③ 双主题」而不是"做两套设计"的全部理由。

判断一个设计对不对，问自己三句：
**它像不像一个每天要用八小时的专业工具？**
**它的高级感是来自"光"，还是来自"装饰"？**
**它换到另一个主题还成立吗？**（不成立 = 你在组件里写死了颜色）

---

## 0.5 v3 → v4 变更速查

| 变了什么 | v3 | v4 |
|---|---|---|
| 主题 | 只有浅色 | `<html data-theme="light\|dark">`，三档偏好（浅 / 深 / 跟随系统） |
| 色板原语 | `ivory` / `oat` / `manilla` / `stone` / `cloud` / `slate`（名不副实） | `--color-n1…n9` 明度阶梯 + `--color-accent-*` + 深色的 `--color-d0…d5` |
| 组件引用原语 | 约 30 个文件在直接引用原语 | **零**。组件只准引用语义层 |
| 深色反转带 | 侧栏底部一条 `#141413` | **取消**。改成"下陷的工具托盘"`--surface-band`，两个主题各自成立 |
| 背景动效 | 静态环境光场 | 浅色：静态网格 + 刻度尺（**工作画布零运动**）；深色：58s 星云光场 |
| 签名时刻 | 发送 = 光点汇入；完成 = 光划对勾 | 发送 = **两段式**（蓄能 → 迸发 + 粒子）；完成 = 光轨入场 + 光划对勾 |
| 后台题图 | 整个取消（"太文学化"） | 重新接回：双主题几何题图，深色缺的 4 个分区回落浅色 + 压暗 |
| 原生控件 | 只自绘了指针 | 指针 / select / checkbox / radio / number / search / autofill / 滚动条全部自绘 |

---

## 0.6 文学元素退场清单（v3 立，v4 仍然有效）

**这些一律不许再出现在新代码里。** 素材文件仍留在 `public/art/`
（MANIFEST 里标着"已退役"，git 也留着），只是不再被引用——想回滚查这张表即可。

> v4 有两处**回收**，都不是回滚身份、而是换了素材：
> **后台分区题图**（换成双主题几何题图，见 §8）与**氛围视频**
> （换成两族各一段、体积 ≤400KB，见 §8.3）。
> 判据没变：进来的东西必须是"双主题几何语言"的一部分，不是一张画。

| 退场的 | 原来在哪 | v3 换成了什么 |
|---|---|---|
| 衬线正文 `--font-serif` | 全站正文与标题 | 一套无衬线 `--font-sans`（§3） |
| 纸纹理 `texture-parchment-*` | `body::before` + 玻璃内衬 | 环境光场 `--ambient-field`（§2.7） |
| 博物版画头像 × 18 | agent 头像池 | 同名文件、极简几何动物标记（§8） |
| 博物版画空态图 | 各空状态 | 极简几何线条插画 |
| 后台分区题图 × 8 | `AdminPageHeader` | **整个取消**——标题够用了 |
| 装饰花纹 `ornament-*` / `.cm-ornament` | 空态、登录页 | 取消 |
| 登录页标本图版 + 视频 | `JoinPage` 左半幅 | 纯 CSS 光场（零素材，§8） |
| 3 段氛围视频 `MOTION.*` | 登录 / 空态 / 后台概览 | 取消（`<AmbientVideo>` 组件保留待用） |
| 奶油色 manilla `#f5e3c7` | 特写面、运行中状态底 | 中性台阶 `#edebe5` + 陶土光（§2.1） |
| 「火漆印章 / 墨水晕开」隐喻 | 签名时刻的提案 | 光的隐喻：光点汇入 / 光划对勾（§7.3） |

---

## 1. 铁律（v4 修订版）

违反其中任何一条都会破坏整套设计：

1. **阴影只有一种，只给浮起的玻璃层。**
   v1 全面禁止 `box-shadow`；v2 定向解除，但收得很紧：
   - 允许的只有 `--shadow-ambient-sm/md/lg/hover` 与 `--shadow-clay-ambient`
     —— **暖褐色、极低透明度、大扩散、零或极小偏移**。
   - **禁止冷灰硬投影**（`rgba(0,0,0,.2) 0 4px 8px` 这类）。见到一次就是 bug。
   - **纸面上的普通卡片仍然不加阴影**：层次照旧靠表面色阶 + 1px 发丝线。
     只有"浮起来盖住别的东西"的东西才配有影。
   - 旧的 `--shadow-sm/md/lg` 仍然是 `none`，新代码**不要引用**。
2. **禁止彩色水洗背景、纯白 `#fff`、冷灰、任何蓝色系、任何霓虹。**
   v3 为"光"放宽了渐变禁令，但收得很紧——渐变只有两种合法身份：
   **功能性遮罩**（skeleton shimmer、粘顶蒙版、composer 上沿的渐隐带）
   与**光**（§2.7 列举的那几个：环境光场、掠光、按压光斑、聚焦光环、
   玻璃内侧斜光）。两者之外一律不许。
   判据：它是在**遮**什么，还是在**照亮**什么？都不是就是装饰，不许。
   光只有两种颜色——暖白与陶土。**冷色霓虹是游戏 UI，不是办公工具。**
3. **Clay 纪律不变**：`--color-clay` 是全站唯一的彩色强调，
   **只给"必须行动"的唯一主按钮**。图标、hover、边框、装饰、
   聚焦环、状态点 —— 一律不许用。
   v2 允许 Clay **玻璃化**（`--glass-clay-bg`），但用量一点没变。
4. **玻璃有三档，不许有第四档**，也不许在组件里手搓 rgba + blur。
   一律引用 `--glass-*` 令牌或 `.cm-glass-N` 工具类（见 §2.5）。
5. **性能纪律是硬要求**，不是建议。见 §12。
6. **（v4）组件里不许出现颜色字面量，也不许出现 `[data-theme]` 分支。**
   前者等于把浅色写死进组件；后者说明你缺一个令牌，去 tokens.css 补。
   全站合法的 `[data-theme]` 只有三处，都在 global.css，改的是**行为**不是取值
   （星云的 animation、浅色的 tabular-nums、reduced-motion 下关掉星云）。
7. **（v4）背景运动分级是硬要求。** 工作画布在浅色下**零持续运动**。见 §7.0。

### Clay 目前的合法用途（一期已用满，二期基本不该新增）

| 位置 | 理由 |
|---|---|
| 登录页「登录 / 注册」按钮 | 该页唯一主行动 |
| Composer 发送按钮 | 聊天区唯一主行动 |
| 侧栏「有人 @ 你」徽章 | 唯一需要打断人的通知 |
| 运行中任务卡左侧呼吸竖条 / 运行中徽标 | 唯一需要盯着的状态 |
| WebSocket 重连中的状态点 | 连接断了，人需要知道 |

二期的面板里如果出现了「保存」「确认」这类唯一主行动，可以用 Clay；
一个面板里**最多一个** Clay 按钮。其余按钮用描边或墨色实心。

---

## 2. 令牌用法（`tokens.css`）—— 双主题契约

### 2.0 文件结构与**唯一**的契约

`tokens.css` 分三段，顺序有意义：

```
§A  与主题无关   色板原语、字体、间距、层级、布局尺寸、chip 密度
§B  :root / [data-theme='light']   浅色「精密仪器」的语义层取值
§C  [data-theme='dark']            深色「暗夜引擎」的语义层取值
§D  兼容别名（指向语义层，所以两个主题自动同时生效）
```

**双主题令牌契约（四条，违反其中任何一条都会在另一个主题里翻车）：**

1. **组件只准引用语义层。**
   `--surface-*` / `--ink-*` / `--rule-*` / `--action-*` / `--state-*` /
   `--glass-*` / 光效层 / `--radius-*` / `--dur-*` / `--ease-*`。
   引用 §A 的原语（`--color-n1…n9`、`--color-d0…d5`）等于把浅色写死进组件。
2. **语义名说的是角色，不是颜色。**
   `--surface-raised` 在浅色是"更亮的一档"，在深色是"加了一层白光膜的一档"——
   角色一致，取值相反。想不出角色名就说明这个东西不该有自己的令牌。
3. **新增语义令牌必须同时在 §B 与 §C 给值。**
   只在一处定义的令牌会在另一个主题里静默继承上一档，是最难查的一类 bug。
4. **主题只靠 `<html data-theme>` 一个属性。**
   由 `index.html` 的内联脚本在首帧前置好（无 FOUC），运行时由 `src/theme.ts` 改。
   **不许出现第二个 `[data-theme]` 分支**——如果你在组件 CSS 里写了
   `[data-theme='dark'] .foo { … }`，那说明缺一个令牌，去 tokens.css 补。
   （全站目前只有三处合法例外，都在 global.css：星云光场的 `animation`、
   浅色的 tabular-nums、以及 reduced-motion 下关掉星云——它们改的是
   **行为**不是取值，令牌表达不了。）

### 2.1 色板原语 —— 唯一的颜色真值（v4 已还清命名债）

v3 记在账上的命名债（`ivory` / `oat` / `manilla` 值已中性化但名字没改）
在 v4 一次还清：改成**中性的明度阶梯**，全站约 30 个文件的引用同步替换掉了。

| 令牌 | 值 | 角色（浅色） |
|---|---|---|
| `--color-n1` | `#fbfbf9` | 卡片面 |
| `--color-n2` | `#f2f1ed` | 画布 |
| `--color-n3` | `#edebe5` | 特写面 |
| `--color-n4` | `#e8e6e0` | 次级面 / hover 底 / 工具托盘 |
| `--color-n5` | `#dfddd7` | 发丝线 |
| `--color-n6` | `#6f6d67` | 三级文字（**4.6:1，过 AA**） |
| `--color-n6-faint` | `#a3a19a` | 只给非文字的淡记号（状态点） |
| `--color-n7` | `#5c5a55` | 二级文字（6.1:1） |
| `--color-n8` | `#38383d` | 实心控件 hover |
| `--color-n9` | `#17171a` | 主文字。**永不用纯黑** |
| `--color-accent` / `-deep` | `#d97757` / `#c6613f` | 唯一彩色强调 |
| `--color-accent-lit` / `-lit-deep` | `#ff8a5f` / `#e5623a` | 同上，**暗底专用的一档** |

> **样板值与 AA 的一处偏离，是有意的**：方向 01 的 `--ink3` 是 `#a3a19a`，
> 但它在 `#f2f1ed` 上只有 **2.3:1**。时间戳、系统小字**是正文**，
> 不是装饰，压到 AA 之下就不叫克制了。所以三级文字压深到 `#6f6d67`。
> 同理深色的 `--ink3` 从样板的 `rgba(.38)`（3.2:1）抬到 `rgba(.52)`（4.9:1）。

深色另有一组自己的原语（`#0b0b0d` 上叠白光膜的**预合成**值）：

| 令牌 | 值 | = |
|---|---|---|
| `--color-d0` | `#0b0b0d` | 画布 |
| `--color-d1` | `#121215` | 白 3%，下陷槽 |
| `--color-d2` | `#16161a` | 白 4.5%，卡片面 / 工具托盘 |
| `--color-d3` | `#1c1c20` | 白 7% |
| `--color-d4` | `#232327` | 白 10%，特写面 / 反转浮层 |
| `--color-d5` | `#2c2c31` | 白 14%，实心控件 |
| `--color-dink` | `#f1efec` | 深色的"墨"（17:1，AAA） |

> **为什么表面用预合成的不透明值、边却保留 alpha**：卡片摞卡片时，
> 半透明的白膜会越叠越亮，三层之后就分不出层次了。真正需要"透"的是
> **边与玻璃**（那正是"边界是光"的物理来源），表面只需要**看起来像**加了光。

### 2.2 语义层 —— **组件应该只引用这一层**

```
--surface-canvas / -raised / -feature / -sunken / -inverted / -band
--rule-hairline / -strong / -inverted / -band
--ink-primary / -secondary / -tertiary / -inverted / -on-clay / -on-band / -on-band-dim
--action-primary / -primary-hover / -solid / -solid-hover
--state-running / -done / -error / -idle （各带 -surface 变体）
--scrollbar-thumb / -thumb-hover
```

两处 v4 新增，都值得单独说：

- **`--surface-band`（工具托盘）取代了 v3 的"全站唯一深色反转面"。**
  那块 `#141413` 是羊皮纸时代的遗产：当时全站是奶油色，需要一条深色收尾
  把「工具」和「对话」劈开。放进「精密仪器」的层次语言里，它就是一块
  脱离体系的死黑（用户原话："始终都是黑色的"）。v4 改成**下陷的工具托盘**：
  比画布低一档的面 + 一条发丝线，和输入槽、进度条底同一种"陷下去"的语言。
  深色下同理，只是"低一档"变成"亮一档的光膜"——暗底上没有比 `#0b0b0d` 更低的档。
  用在：侧栏底部 `.sidebar-tools`、后台导航底部 `.ac-nav-foot`。
- **`--surface-inverted` 的角色收窄成"小块反转浮层"**：错误横幅、热力图 tooltip。
  这类小浮层在两个主题里都该是"和周围相反的一小块"，所以它保留。

### 2.3 ⚠️ 最容易踩的两个坑（都真实发生过）

**坑一：把画布色当前景填充。**
`background: var(--surface-canvas)` 在浅色下是"挖一个洞露出纸"，
在深色下是**一块不透明的死黑**——因为它周围的区域都透着 `body::before`
的星云光。用户报的"顶部显示时间的那一块是一坨黑黑的东西"就是这个：
粘顶日期条用画布色做遮挡，在深色下变成浮在光场上的黑块。
**规矩：下陷 / 遮挡一律用 `--surface-sunken`，需要半透明遮挡时用
`rgba(var(--scrim-canvas-rgb), α)` 且 α 按主题取值**（`--scrim-sticky-alpha`）。

**坑二：底色换了、字色没跟着换。**
`.ac-segment-btn-active` 在 panelKit.css 里写着"墨色实心底 + 反白字"，
而 glass.css 的选中组后加载、选择器更具体，把底色换成了 2 档玻璃 ——
浅色下就变成**近白的字压在近白的底上**，看起来像"文字被遮掉了"
（用户报的用量页 bug）。
**规矩：一个状态的底色与描边只在 `glass.css` 里写一次，
组件 CSS 不许再写第二套。** 组件 CSS 只管字色、字重、排版。

### 2.5 玻璃层

三档不变（1 贴纸 / 2 抬起 / 3 浮起），判据不变（**它能被点吗？**）。
v4 只是让每一档按主题取值：

| | 浅色「精密仪器」 | 深色「暗夜引擎」 |
|---|---|---|
| 底 | `#fbfbf9` 的 0.62 / 0.78 / 0.90（**比 v3 更实**，样板里 composer 与弹层几乎是实心的） | white 5% / 6.5% / 深底 74% |
| blur | 8 / 12 / 18px（收窄一档，玻璃磨得更平） | 10 / 18 / 28px |
| 边 | 墨色 11% / 24% | **white 10% / 18%（这就是"边界是光"）** |
| 内高光 | 暖白 0.75 / 0.55 | white 0.14 / 0.09 |
| ambient | 暖褐 `122,96,66`，极低透明度 | **黑色**——暖褐阴影在 `#0b0b0d` 上是一团脏 |
| Clay ambient | 一圈很淡的陶土影 | `0 0 18px rgba(255,138,95,.45)`——**真的在发光** |
| Clay 底 | `rgba(217,119,87,.9)` 纯色 | `linear-gradient(150deg,#ff9a70,#e5623a)` |

> **深色主题里 Clay 主按钮允许一道 150° 双色渐变**，这是渐变禁令的
> 第三处豁免（另两处是功能性遮罩与光）。理由：暗底上纯色 Clay 读起来是
> 一块塑料，而不是会发光的强调。用量一点没放宽——仍然只给那唯一一个主行动。

### 2.6 环境场 —— 全站只有**一层**画布底

挂在 `body::before`，`position: fixed`，**一个元素、多层 background-image
= 一个合成层**，两个主题都是。

- 浅色：24px 细格 + 120px 粗格的**工程网格**，压在两团极淡的环境光之上。**静止不动。**
- 深色：三团极大的**星云光场**，58 秒一个来回（`cm-nebula`）。

应用外壳必须保持背景透明（`.app-shell` `.sidebar-wrap` `.room-view`
`.timeline` `.composer` `.ac-shell` `.ac-nav` `.join-page` `.cr-rail` `.sidebar`）。
谁在这些元素上又刷一次画布色，谁就把它挡住了。

浅色另有一条**静态**的仪器边框：主区左沿 9px 的刻度尺（`.app-main::before`，
`--instrument-ruler-opacity`）。它完全落在 `.app-main` 的盒子内，
不需要任何祖先开 `overflow` 来裁，也不占合成层。深色下它退场
（那边的边界语言是光膜，不是刻度）。

### 2.9 两个主题的语言表 —— 抄样板抄到位

| | 浅色「精密仪器」（方向 01） | 深色「暗夜引擎」（方向 03） |
|---|---|---|
| **光效语言** | 几乎不发光。光只在**你碰它**时出现一次 | 边 = 光；hover = 边框"通电"；composer = 悬浮发光胶囊 |
| hover | ring 加深 + 底色微变，边被"描清楚了一点"（`--edge-charge` 极淡墨色斜光，0.5） | **一道 120° 斜白光滑过那 1px 边**（`--edge-charge`，0.9） |
| 按压 | ★ **激光线**：底边一线陶土光 90ms 拉满，控件不缩不沉 | 光斑 + `scale(.97)` 微沉（暗底上 1px 的线看不清） |
| 聚焦 | 2px 极淡陶土环 | 4px 光晕 + 40px 外发光，"整圈泛起陶土光" |
| **动效语言** | 毫秒级 snap：90ms / `cubic-bezier(.2,0,0,1)`，无回弹无位移 | 110ms crisp / `cubic-bezier(.4,0,.2,1)` |
| 消息入场 | 120ms / 3px，"落位" | 340ms / 9px，"浮上来" |
| 背景 | **零运动**（静态网格 + 刻度尺） | 星云光场 58s（幅度 ≤1.6% 位移、5% 缩放） |
| **形状** | 卡片 6 / composer 8 / 输入 6 / chip 4 / 发送键 **4（方键）** | 卡片 12 / composer **22（胶囊）** / 输入 10 / chip 8 / 发送键 **999** |
| **数字** | 全站 `tabular-nums`，像仪表读数 | 只给等宽元素（气质是流动的，不需要整页对格） |
| **指针** | 空心细线箭头 + 陶土**方**点 | 实心浅色箭头 + **发光**陶土圆点 |

一一对应的令牌在 tokens.css 的 §B / §C，值就是样板里的值。

## 3. 字体 —— 一套无衬线（v3）

v1/v2 的衬线正文是"科学考察笔记"那套身份的核心。那套身份整体作废了：
办公场景里，衬线正文读起来像在读一篇文章，不像在用一个工具。

**全站收敛到一套系统无衬线**，只留等宽给机器产物。

| 场景 | 字体 | 尺寸 |
|---|---|---|
| 正文与标题 | `--font-sans` | `--text-body` 15px / `--text-body-sm` 14px |
| 大标题（空态、登录页） | `--font-sans` | `--text-display` 28px |
| 房间名 | `--font-sans` | `--text-title` 19px |
| 小节标题 | `--font-sans` | `--text-subtitle` 16px |
| UI chrome | `--font-sans` | `--ui-lg` 14 / `--ui-md` 13 / `--ui-sm` 12 / `--ui-xs` 11 |
| **代码、命令、路径、大小、耗时** | `--font-mono` | `--ui-sm` |

**没有保留"登录页大标题用衬线"这个例外**：孤零零一处衬线不会被读成
精心保留的辨识度，只会被读成没改干净。辨识度由光效与 Clay 承担。

尺度整体比 v2 收了一档（正文 16→15、大标题 34→28、行距 1.6→1.55）——
无衬线在同字号下更占地方，而办公工具的信息密度本来就该比出版物高。

`--font-serif` 仍定义在 tokens.css 里，**但零引用**，只作为退场记录。
新代码不要引用它。等宽的判据不变：**是机器产物吗？**是就用 mono。

无衬线全大写小标签统一用 `.cm-label`。

---

## 4. 形状（v4：**圆角是主题的一部分**）

| 元素 | 令牌 | 浅色「精密仪器」 | 深色「暗夜引擎」 |
|---|---|---|---|
| 卡片 / 面板 / 弹窗 | `--radius-card` | **6px** | **12px** |
| composer | `--radius-composer` | 8px | **22px（胶囊）** |
| 描边按钮 | `--radius-outline-btn` | 5px | 10px |
| 输入框 | `--radius-field` | 6px | 10px |
| 发送键 | `--radius-send` | **4px（方键）** | **999px（圆胶囊）** |
| chip | `--radius-chip` / `-sm` | 4 / 3px | 8 / 6px |
| 小内嵌块 | `--radius-sm` | 4px | 6px |
| 填充按钮 | `--radius-fill-btn` | `0 0 5px 5px` | `0 0 8px 8px` |
| 徽标 | `--radius-badge` | 0px（直角） | 0px |
| 头像等真圆形 | `--radius-pill` | 999px | 999px |

浅色整体收到 4-6px 是方向 01 的核心之一：**每一条线都量过**，
圆角一大就变回"app"。深色宽一倍是方向 03 的核心：胶囊 + 光边才浮得起来。

**填充按钮的签名圆角（仅下方两角）在两个主题里都保留** ——
它是整套设计辨识度最高的一处细节，像从纸堆里抽出来的一张标签。
所有实心按钮都必须用 `border-radius: var(--radius-fill-btn)`，
**不要**写成四角全圆。

### 按钮三档（v2 材质）

```css
/* 主行动（一个界面最多一个）—— Clay 玻璃 */
border-radius: var(--radius-fill-btn);
background: var(--glass-clay-bg);  color: var(--ink-on-clay);
box-shadow: var(--glass-highlight-soft), var(--shadow-clay-ambient);

/* 次级实心（删除确认、线程发送这类"重要但不是主角"）*/
border-radius: var(--radius-fill-btn);
background: var(--color-slate-dark); color: var(--ink-inverted);
box-shadow: inset 0 1px 0 rgba(255,253,246,.14), var(--shadow-ambient-sm);

/* 描边（绝大多数按钮）—— 1 档玻璃 + 1px ring */
border-radius: var(--radius-outline-btn);
background: var(--glass-1-bg);
box-shadow: var(--ring), var(--glass-highlight-soft);
color: var(--ink-secondary);
```

三档统一的手感：
- `:hover` → `transform: translateY(-1px)` + ambient 上一档（**微浮起**）；
- `:active` → `transform: translateY(1px)` + 阴影收干净（**沉回纸面**）；
- **hover 时绝不改变尺寸**。控件一 hover 就变大是廉价感的头号来源。

全站按钮的材质集中写在 **`styles/glass.css`**，不在各自的组件 CSS 里。
新增按钮时把类名加进那个文件对应的分组。

---

## 4.5 交互质感（v2.1）—— chip 语言与"脆"的手感

参考 **beautifului.dev** 的交互 DNA（已实测其 computed style）。
借的是**密度与手感**，不是皮肤 —— 颜色、字体、纸感、Clay 纪律全都是我们自己的。

### 4.5.1 描边一律用 1px ring，不用 border

```css
box-shadow: var(--ring-hairline);  /* 或 --ring / --ring-ink / --ring-clay */
```

为什么：ring 画在盒子外沿，**不占布局、不参与 border-radius 的内外圈计算**，
所以能和玻璃的 1px 内高光叠在一起而不打架，边缘也更利落。
把 border 改 ring 时，把原来的 `border-color` 设成 `transparent` 保留占位，
尺寸就纹丝不动。

四档 ring：`--ring-hairline`（最淡）→ `--ring` → `--ring-ink`（选中态）
→ `--ring-clay`（只给 Clay 的确认反馈）。

### 4.5.2 chip：行内小控件的统一语言

工具类 `.cm-chip`（+ `.cm-chip-sm` `.cm-chip-pill` `.cm-chip-on` `.cm-chip-mono`）。

| | 值 |
|---|---|
| 圆角 | `--radius-chip` 8px；筛选 / 切换用 `--radius-pill` 胶囊 |
| 内距 | `--chip-pad-y/x` 3/8px；小一档 2/6px |
| 字号 | `--ui-sm` 12px；小一档 `--ui-xs` 11px |
| 描边 | **只用 ring，不加阴影** |

**为什么 chip 不许有阴影**：行内 chip 可能一屏几十个，阴影既贵又脏。
需要"浮起来"的东西，说明它不该是 chip。

用在：任务卡的工具调用、文件的体积/版本小标、搜索筛选器、分区页签、
消息旁的「任务」章、扩展名标。

### 4.5.3 快一档的过渡

```
--ease-crisp: cubic-bezier(0.4, 0, 0.2, 1)
--dur-crisp: 100ms        颜色 / ring 的即时反馈
--dur-crisp-md: 150ms     底色 + 位移
```

**hover / active 用这一档**（100–150ms），比 §7 的页面级动效再快一档 ——
按下要有"啪"的即时感。**入场 / 展开 / 循环仍然用 `--ease-out` 与 130–260ms**。

hover 时 **ring 加深与底色微变同时发生**，不做先后。

---

## 5. 链接

**始终带下划线**（印刷惯例），不做 hover 才出现：

```css
text-decoration: underline;
text-decoration-thickness: 1px;
text-underline-offset: 0.18em;
text-decoration-color: var(--color-cloud-medium);  /* hover 时变 --ink-primary */
```

`global.css` 里的 `a` 已经这么写了，行内链接按钮（如 `.join-link`）需要自己复制这套。

---

## 6. 组件形态规则

### 6.0 IM 拟真（v3）—— 群聊就是群聊

用户的原话：**"群聊要仿真成正常聊天软件（像飞书）——agent 就像一个个真实的人，
他们只能发消息和文件，我们也只能发消息和文件，要有活人感。"**

v2 的主流是一条**事件流看板**：任务卡、派单卡、工具 chip 轨迹、思考计秒、
耗时与模型元信息，全都平铺在群里。那是"agent 工作台"的样子，不是群聊的样子。

#### 主流四形态白名单

主流里**只允许**这四种行存在。加第五种之前，先问它能不能塞进这四种里：

| # | 形态 | 组件 |
|---|---|---|
| 1 | 人的消息 | `<ChatMessageBubble kind="user">` |
| 2 | agent 的消息 | `<ChatMessageBubble kind="agent">` |
| 3 | **文件消息** | `<FileMessage>` —— agent 产出与人上传**共用同一形态** |
| 4 | 系统小字 | 居中一行灰字 `.timeline-sysline` |

**文件消息是这一节的关键**：agent 的 `file_output` 与人的 `file_uploaded`
渲染成完全一样的东西（头像 + 名字 + 文件卡），唯一的区别是发送者是谁。
这正是"agent 就像一个个真实的人"在界面上的样子。
版式和 agent 消息严格对齐（36px 头像列 + 16px 间隔），
所以同一个人"先说了句话、又发了个文件"读起来是连贯的两条消息。

#### 过程退场规则

**默认在主流里完全不出现**：派单卡（`butler_plan`）、工具 chip 轨迹、
「思考了 N 秒」、耗时 / 费用 / 模型元信息、任务操作按钮。

去处**有两个**，各答各的问题：

1. **单条任务的完整过程** —— agent 消息时间戳旁那枚极小的「过程」章
   （`.msg-task-stamp`），点它 → 就地弹出一个独立浮层
   （`<TaskProcessPanel>`），展开整张 `<TaskCard>`——**一个字段都没少，
   审计不丢**。
2. **这位同事手头有什么事** —— 同事栏点一位 agent 打开的档案
   （`<ColleagueProfile>`），「做过的任务」一节列出它名下的全部任务，
   运行中 / 排队的旁边就是**终止**按钮。

> v2 时「过程」章叫「任务」且是就地滚到卡上；v3 卡已不在流里，改名
> 「过程」并改成开浮层。v3 早期版本一度把两个去处都收进一个「任务中心」
> 面板（房间页眉的「任务」按钮），但那是整个群的任务列表，用户反馈
> "没什么作用"——真正会问的两个问题（这条任务怎么办的 / 这位同事手头
> 有什么事）分别已经有更直接的入口，「任务」按钮只是多绕一层。于是
> 撤掉了按钮和 `<TaskCenter>`，「过程」章改直连 `<TaskProcessPanel>`，
> 终止操作迁进 `<ColleagueProfile>`——**名字要对得上它真正会做的事**。

排队 / 终止这类任务操作的入口在同事栏与同事档案，**不在主流放按钮，
也不在页眉放任务列表入口**。线程回复（在任务里追加指令）的入口跟着
过程浮层走。

#### 打字指示

等待反馈是 IM 的经典形态：**「小林正在输入…」**（`.timeline-typing`，
一个空气泡 + 三点脉动，缩进对齐到消息正文列）。

v2 的"思考中 / 处理中"两档带实时计秒**不再在主流区分**——那是在报告
一台机器的内部阶段。真的群聊里你也不知道对面是在想还是在敲，
你只知道**他在回你**。细分阶段仍然看得到：同事栏里是具体状态，
任务中心里是完整过程（墨点、计秒、chip 流那些素材都搬进了过程视图，没浪费）。

多人并行时收敛：1 人报名字，2 人报两个名字，3 人以上报个数。

#### 边界

**这一整层重组只发生在表现层。** `buildTimeline` 仍然照旧产出任务分组，
store、协议、事件流一个字节都没动——`Timeline.tsx` 只是决定
"一个任务在群里该长什么样"，答案是：**只露出同事说的话和发的文件。**
`conflict_prompt` 的交互弹窗保留（那是功能，不是消息）。

---

### 6.1 聊天区（一期已定稿，二期不要改）

- **居中内容列**：消息流限宽 `--layout-reading-column`（47rem）居中于画布。
  `.timeline-column` 与 `.composer-column` 共用同一个宽度，两者必须对齐。
- **agent / 管家消息**：平铺在画布上，**无气泡框**。左侧 36px 圆形博物版画头像 +
  名字 + 衬线正文。这就是 Claude 回答的样子。
- **人类消息**：浅象牙圆角卡片（`--surface-raised` + 发丝线 + 24px 圆角）。
  自己的靠右；**别人的靠左并带头像和名字** —— 群聊要分得清谁在说话，
  这一点压过"人类一律靠右"的原教旨。
- **系统消息**：居中、`--ui-sm`、无衬线、`--ink-tertiary`，不占视觉重量。
- **合并分组**：连续同发送者、间隔 ≤5 分钟的消息合并，首条带头像名字，
  后续只有正文（见 `Timeline.tsx` 的 `buildRows`）。
- **日期分隔线**：居中小字「今天 / 昨天 / 8月15日」，两侧 40px 发丝线，
  `position: sticky` 随滚动粘顶。

### 6.1.1 最终回复进群主流（v2）

**agent 的最终回复是同事在群里说话，不是任务卡的附属品。**

`utils/timeline.ts` 的分组规则：带 `threadId` 的消息里，
`kind === 'agent'` 的（= 每一轮的最终回复 / 汇报）**走群主流**，
`kind === 'user'` 的（= 人在这条线程里追加的指令）**留在任务卡内**。

汇报渲染成普通同事气泡，名字那一行旁边盖一枚 `.msg-task-stamp`「任务」章，
点它 → `scrollToTask()` → 广播 `crewmind:expand-task` 让那张卡展开并滚过去。

为什么这么改：汇报原先折在**可折叠**的任务卡里，而卡大部分时间是收起的 ——
"做完了"于是不可见；反倒是随手一句「收到，我打算…」（无 threadId）待在主流里。
轻重颠倒。现在两条都在群里，各说各的：**「收到」说打算做什么，
「汇报」说做完了什么，任务卡说中间怎么做的。**

### 6.2 任务卡

- 可折叠。**进行中默认展开，完成 / 终止后自动收起为一行摘要**，
  失败保持展开（人多半要看为什么）。用户手动点过头部后以他的选择为准。
  外部（任务中心 / 「任务」章）可以用 `crewmind:expand-task` 请求展开。
- 运行中：左侧 3px Clay 竖条 `cm-breathe` 呼吸，**再叠一道向下流过的暖光**
  （`cm-pulse-travel` 3.2s，和 1.9s 的呼吸刻意不同步 —— 错开才像活的）。
- **工具调用是一条 chip 流**，不是一行一个（v2.1）。连续的 tool_use 并进
  `.task-step-chips`，每枚 chip 是「动词 + 对象」，点一下就地展开原始命令。
  跑二十步的任务因此只占三四行 —— 人一眼看见的是"做了什么形状的事"。
  `TOOL_VERB` / `describeTool` / `unwrapShell` 负责人话翻译，
  新增运行时工具往 `TOOL_VERB` 里加一行即可。
  **截断长度是给 chip 流调的**（24–28 字），太长就每枚 chip 独占一行，
  chip 流也就白做了；完整内容在 title 与展开态里，一个字没少。
- 动作用无衬线（UI 语汇），对象用等宽（机器的东西），原始命令用等宽 + 暖面底。
- **文件产出行**：左边一张按扩展名映射的类型徽章（`<FileBadge>`），
  体积与版本是 `.cm-chip-sm`，整行 hover 微浮起，下载成功放一次暖色涟漪。
- 管家派单区块是**特写卡**（`--surface-feature` manilla 底）。
  **分析依据不在这里** —— 它在「思考了 N 秒」的展开态里（见 §7.1）。

### 6.3 弹层 / 面板

统一形态（v2 材质）：

```css
.overlay {
  position: fixed; inset: 0;
  background: var(--color-overlay);
  /* 少到只是让背景"退焦"，不是把界面糊掉 */
  backdrop-filter: blur(2px) saturate(115%);
  z-index: var(--z-modal);
  animation: cm-fade-in var(--dur-normal) var(--ease-out) both;
}
.panel {                          /* 3 档浮起玻璃 */
  background: var(--glass-3-bg);
  backdrop-filter: var(--glass-3-blur);
  border: 1px solid var(--glass-border);
  box-shadow: var(--glass-highlight), var(--shadow-ambient-lg);
  border-radius: var(--radius-card);
  animation: cm-pop-in var(--dur-normal) var(--ease-out) both;
}
```

**遮罩 + 它上面的面板 = 2 层 blur。这一对是同屏 blur 的大头，别再往里塞第三层**
（面板内部的子元素一律不再开 blur）。

面板内部的分区一律用 `border-bottom: 1px solid var(--rule-hairline)`，
不要用不同底色划分区块（那会变成第四层表面）。

实际类名清单见 `styles/glass.css` 第一节 —— 新面板加进那个选择器组即可。

### 6.4 工具托盘（v4：取代了 v3 的"深色反转面"）

v3 说"全站只有一处深色反转面：侧栏底部的工具带 `.sidebar-tools`"。
**v4 取消了这个概念。** 那块 `#141413` 是羊皮纸时代的遗产，
在「精密仪器」的层次语言里就是一块脱离体系的死黑。

改成 `--surface-band`：**下陷的工具托盘**（比画布低一档 + 一条发丝线），
和输入槽、进度条底同一种"陷下去"的语言。深色下"低一档"变成"亮一档的光膜"。
全站两处：侧栏底部 `.sidebar-tools`、后台导航底部 `.ac-nav-foot`。
带内文字用 `--ink-on-band` / `--ink-on-band-dim`，分隔用 `--rule-band`。

真正"反转"的东西只剩**小块浮层**（错误横幅、热力图 tooltip），
它们用 `--surface-inverted` + `--ink-inverted`，两个主题下都成立。

**验收清单里的一条**：换到深色逐屏扫一遍，
**不许有黑块浮在黑底上，也不许有白块浮在白底上**。
凡是"浅色下用深色表达"的元素（日期分隔 pill、tooltip、深色徽章、
实心按钮），在深色下都必须翻成光膜语言。

### 6.5 空状态

每个空状态都配一张博物插画（见 §8）+ 衬线大标题 + 一句衬线说明。
参考 `.app-empty`（layout.css）、`.timeline-empty`（message.css）、`.sp-empty`（searchPanel.css）。

### 6.6 加载态

**用骨架屏，不要用"加载中…"文字。** `.cm-skeleton` 已经是暖色 shimmer，
直接加在占位元素上即可：

```html
<span class="cm-skeleton" style="height:10px; width:60%"></span>
```

---

## 7. 动效清单

### 7.0 背景运动强度分级（v4，**硬规矩**）

用户的原话：**"浅色主题下背景的动效晃眼睛，要柔和、不干扰视线。"**
判断标准写死成一句话：**盯着聊天读 30 秒，余光不应被任何背景运动吸走。**

| 区域 | 浅色 | 深色 |
|---|---|---|
| **工作画布**（聊天区、后台内容区、任何要读字的地方） | **零持续运动**。网格与刻度尺静态存在 | 星云光场，58s 一个来回，位移 ≤1.6%、缩放 5% |
| **装饰区**（登录页图版） | 两团光晕慢呼吸 16s / 22s，幅度 2.5% | 同左 + 主视觉循环视频 |
| **状态指示**（运行中竖条、打字三点、重连点、骨架屏） | 不受此表约束——它们是**状态**，不是背景 | 同左 |
| **事件反馈**（按压 / 发送 / 完成 / 掠光 / 页签闪动） | 不受约束——**一次性**，几百毫秒 | 同左 |

三条推论：

1. **v3 那条 9 秒的"通电"扫描线整条撤掉了，不是调淡。**
   在 648px 的样板小舞台上它成立，铺满整屏之后就是一条持续吸眼的横带。
   「精密仪器」的"通电"感改由**事件光**独家承担（按压激光线、发送迸发、
   完成光轨、聚焦光环）——你不碰它，界面就是完全静止的。
2. **深色的氛围感可以比浅色略强**，但也就一档：暗底上任何运动都比浅底显眼。
3. **新增任何循环动效之前**，先问它属于上表哪一行。答不上来 = 不该加。

`prefers-reduced-motion` 下的处理见 §12.3：全局把动画压到 0.001ms 之外，
星云光场、掠光、光轨这类"只有动起来才成立"的**直接关掉**
（静止时它们是脏的，不是安静的），粒子由 `sendBurst.ts` 在 JS 层直接不生成。

### 7.0.1 动效表



全部定义在 `global.css`，**组件不要各自再造 keyframes**。
页面级动效 130–260ms、`--ease-out`；交互反馈 100–150ms、`--ease-crisp`（§4.5.3）；
循环类刻意慢，克制到几乎察觉不到。

| 名字 | 时长 | 用在哪 |
|---|---|---|
| `cm-enter-up` | `--dur-slow` 220ms | 消息 / 卡片入场（淡入 + 4px 上移）。工具类 `.cm-enter` |
| `cm-pop-in` | `--dur-normal` 170ms | 面板 / 弹窗 / 下拉进场（淡入 + 2% 缩放） |
| `cm-fade-in` | `--dur-normal` | 遮罩层、等待指示行 |
| `cm-badge-in` | `--dur-slow` + `--ease-spring` | **只给未读徽章**弹入 |
| `cm-pulse-dot` | 1.25s 循环 | 三点脉动。工具类 `.cm-dots` |
| `cm-breathe` | 1.9s 循环 | 运行中任务卡竖条、重连中状态点 |
| `cm-shimmer` | 1.4s 循环 | 骨架屏。工具类 `.cm-skeleton` |
| `cm-send-confirm` | `--dur-slow` | 发送按钮点击确认（改 React `key` 触发重播） |
| `cm-expand` | `--dur-slow` / `--dur-fast` | 任务卡展开、原始命令展开 |
| **`cm-ink-bloom`** | 2.6s 循环 | **墨点晕开** —— 「正在思考」。工具类 `.cm-ink` |
| **`cm-ink-core`** | 2.6s 循环 | 墨核起伏，`.cm-ink` 的内层 |
| **`cm-sweep`** | 2.2s 循环 | 「正在处理」的暖光扫过（`.task-phase-sweep`） |
| **`cm-pulse-travel`** | 3.2s 循环 | 运行中竖条上向下流过的暖光 |
| **`cm-ripple-out`** | 520ms | 下载完成的暖色涟漪 |
| **`cm-send-lift`** | `--dur-slow` | 发送键图标沿发送方向轻推一下 |
| **`cm-media-in`** | `--dur-slow` | 图片淡入，避免首帧硬切 |
| **`cm-lift-in`** | `--dur-slow` | 通用的浮起入场 |
| **`cm-press-bloom`** | 130ms | **按压光斑**从点击点晕开。`.cm-pressable`（v3） |
| **`cm-sheen-sweep`** | 620ms | **掠光**扫过玻璃面，`.cm-sheen`，**只播一次**（v3） |
| **`cm-tab-flash`** | 320ms | 页签 / 分段切换成功的一次光泽闪动（v3） |
| **`cm-halo-breathe`** | 8s / 11s 循环 | 登录页光晕呼吸，慢到几乎察觉不到（v3） |
| **`cm-send-converge`** | `--dur-slow` | ★ 签名时刻：发送 = 光点汇入（v3） |
| **`cm-check-draw` / `-glow`** | 420 / 620ms | ★ 签名时刻：一道光划出的对勾（v3） |
| **`cm-login-converge` / `cm-login-pass-out`** | 500 / 220ms | 登录过场：一圈光从四沿收拢，随后整层淡出（2026-08-16）。只在登录 / 注册成功那一刻由 `JoinPage.tsx` 触发，autologin 不播；reduced-motion 下 JS 直接不生成节点 |

**过渡**（不是 keyframes）：

- composer / 输入框聚焦：边框加深 + `--glass-focus-ring`，`--transition-normal`
- 按钮 / chip hover：`--transition-crisp`；`:hover{translateY(-1px)}` `:active{translateY(1px)}`
- 侧栏房间切换：选中竖线 `height 0 → 60%`，`var(--transition-normal)`
- 折叠箭头：`transform: rotate(90deg)`，`var(--transition-normal)`

`--ease-spring` 只允许用在未读徽章上。

### 7.1 等待反馈（v3）—— 打字指示

**主流里只有一种等待形态：「小林正在输入…」**（`.timeline-typing`）。
规范见 §6.0「打字指示」。

v2 的两阶段（思考中墨点 / 处理中扫光）与实时计秒**从主流退场**，
但没有被删除 —— 它们搬进了任务中心的过程视图（`<TaskPhase>` /
`<ThinkingTrace>` 原样保留）。在那里它们是对的：抽屉本来就是看机器细节的地方。

与服务端「接活即回」的分工不变：服务端会发一条**真实的群消息**
「收到，我打算…」；打字指示只是"还没说完"的尾巴。两者共存，谁也不许替对方说话。

### 7.2 视频规则（v4：重新启用，见 §8.3）

v3 把三段氛围视频全部下线。v4 重新接回**两处**（登录页图版、后台概览题图），
因为新素材是双主题几何语言的一部分，且体积从 1.5MB 降到 ≤400KB。
四条老规矩一条不少，加第五条"缺那一族就只铺静态图"——完整表见 §8.3。

### 7.3 签名时刻（v4）—— 两个主题**共用**的两个记忆点

只做两个，做精。**宁缺毋滥**：记忆点多了就不是记忆点，是噪音。
两个主题共用同一套实现（混搭卡「只取 ④ 的粒子，只给完成」的落地），
因为"发出去了"和"干完了"在哪个主题下都是同两件最值得被看见的事。

**其一：发送 = 两段式「蓄能 → 迸发」。**

| 段 | 触发 | 表现 | 实现 |
|---|---|---|---|
| 蓄能 | `pointerdown` / `keydown Enter` | 按钮缩到 `scale(.93)`，一圈光从外**收拢**（`cm-send-charge`，220ms） | `.composer-send-btn-charging` 类 |
| 迸发 | 松开 / 真正发出 | 按钮弹到 1.14 再回位（`cm-send-kick`）；冲击波向外炸开（`cm-send-burst`）；**12 颗粒子**朝随机方向飞出 | 改 React `key` 重播 CSS + `fireSendBurst()` |

**方向是关键**：蓄能在**收**，迸发在**放**。全站别的光效都只会扩散，
所以"按住"和"发出去"一眼分得开。

粒子的三条纪律（`src/sendBurst.ts`）：
1. **只在发送那一刻存在**——生成 → 1 秒后整层 DOM 移除。没有常驻粒子系统，
   没有 rAF 循环，动画由 CSS 跑，JS 只负责生和死。
2. **12 颗**。方向 04 的原型是 14 颗且绑在每次点击上；这里只绑发送一个动作，
   所以宁可再少两颗。
3. `prefers-reduced-motion` 下**一个节点都不生成**（不是"生成了再停"）。

粒子层挂在 `document.body` 而不是按钮里：composer 是 `overflow: hidden`
的一块玻璃，粒子在里面会被裁成一个方块。

**其二：任务完成 = 光轨划过 + 一支光笔划出的对勾。**

触发点是**汇报到达群里的那一刻**：带 `taskId` 的 agent 消息第一次出现在主流里
——任务卡早在 v3 就退出主流了，这是"干完了"在界面上唯一的样子。

- 正文被一道暖光斜着扫过一次（`cm-trail-sweep`，760ms，`.cm-trail`）
- 名字那行划出一枚对勾：`stroke-dashoffset` 从整条长度收到 0，
  一层陶土光跟着笔尖走完就散（`cm-check-draw` + `cm-check-glow`，
  `<IconLightCheck>` + `.cm-light-check-path`）

判定必须**幂等**（`isFreshReport` in `ChatMessageBubble.tsx`），否则会翻车两次：
StrictMode 在开发下渲染两遍；消息流里任何一条变化都会让整列重渲染。
只要判定不幂等，**老消息会在你每次说话时集体闪一遍光**。
所以缓存的是**判定结果**而不是"见过没有"，而且只缓存 `true`
（`false` 的结论不随时间改变），按 30 秒懒清理。

`--check-len` 必须和 path 实际长度对得上，否则起手会露出半截笔画。

> 这两处是 **Clay 纪律的两处明确豁免**（另加 `caret-color`）。理由一致：
> 它们不是装饰，也不是常驻状态——是**一次性的、几百毫秒的事件反馈**。
> `--ease-spring` 的两处豁免也在这里（另一处是未读徽章弹入）。

---

## 8. 素材（v4：双族目录）

### 8.1 目录与命名约定

```
apps/web/public/art/
├── <base>-light.jpg / <base>-dark.jpg     成对的双主题插画
├── avatars/       <name>.jpg   ×18        浅色头像池
├── avatars-dark/  <name>.jpg   ×18        深色头像池（**文件名完全一致**）
├── motion/<base>-light.mp4 / -dark.mp4    6 秒可循环、无音轨、≤400KB
└── MANIFEST.md                            权威清单（风格词、尺寸、体积、缺口）
```

**取素材永远只是一次字符串拼接**，不需要为每个文件写分支。
全部逻辑集中在 `src/avatars.ts`，调用点只给一个**场景名**：

```tsx
const theme = useResolvedTheme()
<img {...artProps('emptyRoom', theme, 'timeline-empty-plate')} alt="" />
```

`artProps` 一并处理了"某一族缺图"：回落到另一族并挂上 `.cm-art-dim`
（`brightness(.7) saturate(.8)`）。**二十个调用点谁也不用知道哪些图缺。**

### 8.2 头像 —— 主题只换目录，不换文件名

`avatarUrlForId(id, theme)` 按 agent id 做 FNV-1a 哈希选一张，
深色只是把前缀从 `/art/avatars` 换成 `/art/avatars-dark`。
两族是**同一套动物、同样的构图**，深色版换成深炭黑底 + 发光陶土线稿。

所以换主题时同一个 agent 还是同一只动物，只是"在灯下"变成了"在暗处"。
**池子仍然是 18 张，不要扩容**——加进池子会改变取模结果，全体 agent 的脸会重排。

### 8.3 视频规则（v4：重新启用，规矩不变）

v3 把三段氛围视频全部下线（"循环播放的画面是持续的注意力税"）。
v4 重新接回两处，因为新素材是双主题几何语言的一部分、而且体积从 1.5MB 降到 ≤400KB：

| 位置 | 浅色 | 深色 |
|---|---|---|
| 登录页图版 | `login-ambient-light` | `login-ambient-dark`（螺旋星云，本轮视觉冲击最强的一段，给整幅半屏） |
| 后台概览题图 | 无（只铺静态图） | `admin-ambient-dark` |

四条老规矩一条不少，由 `<AmbientVideo>` 统一保证：
**muted / autoPlay / loop / playsInline、必须带 poster、
`prefers-reduced-motion` 下根本不渲染 `<video>`、同屏最多一段。**

第五条是 v4 新增：**某个主题没有那一族视频时 `motionUrl()` 返回 `null`，
调用点只铺 poster 静态图，绝不拿另一个主题的视频顶上**——
深色页面上放一段浅底的循环，比没有视频难看得多。

### 8.4 生成新素材

两族风格词逐字写在 `public/art/MANIFEST.md`（浅族"precision engineering
aesthetic…"、深族"deep charcoal #0b0b0d… luminous soft gradients…"）。
**照抄，不要改写**，否则新素材和现有的对不上。
生成后逐张用 Read 工具看图检查，压缩规格见 MANIFEST。

### 8.5 文件类型徽章 —— 全站唯一天生双主题的素材

`<FileBadge>` 画的是**内联几何 SVG**，五枚字形写在组件里，颜色走
`currentColor`。所以它在 v4 里**一行都不用改**。
这也是判断"该用素材还是该用 SVG"的标准答案：
32px 上能被一眼认出来的只有**形状**，而形状不需要两套。

---

## 9. 响应式

窄窗口断点统一 `@media (max-width: 900px)`：

- 侧栏 264px → 200px
- 阅读列 padding 收紧，头像 36px → 30px
- 房间页眉隐藏「N 人在线」这类元信息，保住房间名不被挤断
- 登录页断点是 860px：图版整幅隐藏，表单占满

**硬要求：任何宽度下都不许横向溢出破版。**
验证方法（浏览器控制台）：

```js
document.documentElement.scrollWidth === document.documentElement.clientWidth
```

宽内容（表格、长命令、代码块）必须自己套 `overflow-x: auto` 容器，
不能让页面横向滚。

---

## 10. v4 文件地图

**v4 新增**：
`src/theme.ts`（三档主题偏好 + `useResolvedTheme()`，模块级 store，无 Provider）
`src/sendBurst.ts`（发送迸发的粒子，只有生和死，动画归 CSS）
`src/components/Dropdown.tsx` + `src/styles/dropdown.css`（替掉全部 11 个原生 `<select>`）
`index.html` 的**内联主题脚本**（首帧前置 `data-theme`，无 FOUC）

**v4 重写**：
`tokens.css`（三段结构：主题无关 / 浅色 / 深色 + 别名）
`avatars.ts`（`ART` 常量表 → `artProps` / `motionUrl` 的场景名 + 双族拼接）

**v4 改过**：
`global.css`（环境场按主题、按压激光线、边框通电、粒子层、光轨、原生控件清剿、双主题指针）
`glass.css`（按压组同构化、边框通电铺设组）
`layout.css`（工具托盘、刻度尺）`join.css`（双主题主视觉 + 护底）
`composer.css`（胶囊化 + 两段式发送）`message.css`（日期 chip、完成对勾）
`panelKit.css` `accountPanel.css` `usage.css` `admin.css` `searchPanel.css` 等
（原语引用替换 + 下陷槽语义化）
`MainLayout.tsx`（侧栏快捷钮）`AccountPanel.tsx`（三档分段控件）
`Composer.tsx` `ChatMessageBubble.tsx` `JoinPage.tsx` `panelKit.tsx`
`Icons.tsx`（+`IconSun` / `IconMoon` / `IconThemeAuto`）
+ 全部素材调用点（`artProps` 化）与全部头像调用点（`avatarUrlForId(id, theme)`）

> **加新东西时的落点（v4 版）**：
> 数值只准来自 `tokens.css`（且必须两个主题都给值）；
> 材质进 `glass.css` 的对应分组；形态用 `global.css` 的 `.cm-*` 工具类；
> 需要选择器就用 `<Dropdown>`。**四个地方之外不要再有颜色、玻璃或弹层。**

## 11. 图标（2026-08-16 修订：描边定版 1.5）

`src/components/Icons.tsx` —— 细笔画内联 SVG，24 视窗，**1.5 描边**
（2026-08-16 定版：由 v1 的 1.4 统一上调，`CollabIcons.tsx`、
`admin/icons.tsx` 与两处内联的 FullscreenGlyph 同步），圆头圆角，
一律 `currentColor`。**不要引入图标库，也不要在界面里用 emoji 当图标。**

少数**有意的**逐图标偏离仍然保留：发送键箭头 `IconArrowUp` 1.8
（Clay 底上的小尺寸需要更重的笔画）、签名对勾 `IconLightCheck` 2.2
（那是"图形"，不是工具位图标）、`FileBadge` 的文件徽章 1.6（同理，
是插画语言）。除这几处外，新图标一律 1.5，不要再各写各的。

需要新图标就往这个文件里加一个函数，照抄 `svgProps()` 的用法。
**图标永远是墨色，绝不许用 Clay。**

---

## 11.5 原生控件禁用清单（v4「原生控件清剿」）

用户的原话：**"鼠标、文字光标、选择框、搜索文本框等全部输入控件都要变成
定制的、符合主题的高科技简约感，彻底告别系统自带样式。"**

一个把指针、滚动条、复选框全都自绘过的界面，点开一个下拉却弹出系统原生列表
——那一下就把"这是台仪器"的错觉全打碎了。所以这是**全有或全无**的一件事。

| 原生控件 | 处理 | 落点 |
|---|---|---|
| `<select>` | **禁用**。收起态能救、**弹层救不回来**（那是操作系统画的） | `<Dropdown>`（`components/Dropdown.tsx`） |
| `<input type=checkbox\|radio>` | `appearance:none` 重绘：勾是一个转 45° 的直角，点是一个实心圆 | global.css「原生控件清剿」节 |
| `<input type=number>` 的上下箭头 | `-webkit-*-spin-button { appearance:none }` | 同上 |
| `<input type=search>` 的清除叉 | `-webkit-search-*` 全部 `appearance:none` | 同上 |
| **autofill 的黄底** | `box-shadow: 0 0 0 1000px var(--surface-sunken) inset` + `-webkit-text-fill-color` + `transition 100000s` | 同上 |
| `::placeholder` | `--ink-tertiary`，且 `opacity: 1`（Firefox 默认会再叠一层淡） | 同上 |
| 滚动条 | 两套主题各一版；**hover 变粗靠收窄透明内边距**，不改 `::-webkit-scrollbar` 的 width（改 width 会让整页文字重排） | 同上 |
| 鼠标指针 | 两套 SVG data-uri，`--cursor-arrow` / `--cursor-hand` | tokens.css §B.5 / §C |
| 文本光标 | `caret-color: var(--action-primary)` | global.css |
| 选区 | `::selection` = `rgba(var(--glow-accent-rgb), .22)` | global.css |

### `<Dropdown>` 的规矩

形态提炼自 composer 里那个内嵌 ModelPicker（已经是这套语言了）：
chip 式触发器 + 3 档浮起玻璃弹层 + 选中项打勾。
**ModelPicker 自己不动**——它有搜索、分组徽章、供应商状态这些额外形态，
硬塞进通用组件只会两头都不好用。

可访问性照抄原生 `<select>`，一条不少：`combobox`/`listbox`/`option` 角色、
↑↓ 移动（跳过 disabled）、Enter/Space 选中、Esc 关闭并把焦点还回触发器、
Home/End 跳首尾、直接输字符首字母跳转、点击外部关闭。
空间不够时在 `useLayoutEffect` 里量完再决定向上开——**不许先在下面闪一帧再跳上去**。

高亮跟着 `data-active` 走而不是 `:hover`：否则用方向键移到第三项时，
鼠标停在第一项上会同时亮两行。

### 例外（唯一两处）

1. **文本输入区保留系统 I-beam**：文本选择的精度比一致性重要。
   差异化交给 Clay 的 `caret-color`。
2. **浏览器 chrome 与页面外区域保留系统指针**：自绘指针只在
   `.app-shell` / `.ac-shell` / `.join-page` 内生效，不去抢用户的操作系统。

---

## 12. 性能纪律（v2 的硬要求）

玻璃是**有代价的**。`backdrop-filter` 每出现一次，浏览器就要把它底下那块区域
单独取样、模糊、再合成一次。滥用它是"看起来很高级、滚起来很卡"的标准死法。

### 12.1 三条硬规矩

1. **同屏 `backdrop-filter` 层数 ≤ 6。**
   v4 实测的典型一屏：房间页眉 1 + composer 1 = **2**
   （发送键从来不开 blur —— 88% 不透明的底后面磨砂什么也做不了）；
   打开一个弹层再 +2（遮罩 + 面板）= **4**；再开一个 `<Dropdown>` = **5**。
   留一格余量。要加第七层，先去掉一层。
   **背景层不算在内也不该算**：两个主题的画布底都是
   *一个元素、多层 background-image*，没有一处 `backdrop-filter`。

2. **长列表的行内绝不开 blur。**
   消息气泡、任务卡、文件行、任务步骤、成员行、搜索结果、热力图格子 ——
   这些都可能有几百个实例，一律**只用半透明底 + ring + 内高光**。
   半透明本身就让纸纹透上来，视觉收益的九成在这儿，成本却是零。

3. **滚动容器自身不开 blur。**
   `.timeline` `.files-panel-list` `.sp-results` 这类背景一律 `transparent`
   或纯半透明色。在滚动容器上开 blur = 每一帧重算整块模糊。

### 12.2 弹层内部只开一次

一个弹层**只在最外层**开 blur，内部的卡片、按钮、页签、chip 全部不再开。
理由很简单：面板已经是不透明度 0.8 的磨砂，它后面的东西早就看不清了，
内部再开一层，成本照付、效果为零。

### 12.3 降级路径

- `@supports` 检测：不支持 `backdrop-filter` 时，三档玻璃全部落到实心
  `--surface-raised`，内高光与 ambient 保留（那部分不是透明度，是"厚度"）。
- `@media (prefers-reduced-transparency: reduce)`：玻璃退实心，遮罩去 blur。
- `@media (prefers-reduced-motion: reduce)`：动画/过渡压到 0.001ms（global.css
  全局兜底）；视频直接不渲染 `<video>`（§8.3）。
  **v4 补充**：全局兜底只是"跑得极快"，不是"消失"——星云光场、掠光、
  完成光轨这类"只有动起来才成立"的东西静止时是脏的，所以额外
  `display:none` / `animation:none` 关掉；发送粒子由 `sendBurst.ts`
  在 JS 层直接不生成节点（不下载、不布局，比"生成了再停"更诚实）。

### 12.4 自查

改完玻璃相关的东西，跑一遍：

```js
// 同屏 backdrop-filter 层数
[...document.querySelectorAll('*')]
  .filter(el => { const v = getComputedStyle(el); 
    return (v.backdropFilter || v.webkitBackdropFilter || 'none') !== 'none' })
  .length
// 横向溢出（任何宽度下都不许破版）
document.documentElement.scrollWidth === document.documentElement.clientWidth
```

---

## 13. v2 文件地图

**v2 新增**：
`styles/glass.css`（全站玻璃/ring 应用层，**main.tsx 最后一个 import**）
`components/AmbientMedia.tsx`（`<AmbientVideo>` + `usePrefersReducedMotion`）
`components/FileBadge.tsx`（文件类型徽章）

**v2 改过**：
`tokens.css`（+§2.5 玻璃、+§4.5 交互质感令牌）
`global.css`（+纸纹理、+`.cm-glass-*`、+`.cm-chip`、+`.cm-ink`、+`.cm-ornament`、
+`.cm-file-badge`、+7 个 keyframes）
`avatars.ts`（+`ART` 新条目、+`MOTION`、+`fileBadgeKind/Url`）
`layout.css` `message.css` `composer.css` `taskCard.css` `room.css` `join.css`
`sidebar.css` `colleagueRail.css` `filesPanel.css` `searchPanel.css`
`roomArchive.css` `panelKit.css` `admin.css`
`utils/timeline.ts`（**只有任务四**：`isAgentReport` 让最终回复进主流）
`Timeline.tsx` `RoomView.tsx` `TaskCard.tsx` `TaskCenter.tsx` `ChatMessageBubble.tsx`
`Composer.tsx` `FilesPanel.tsx` `RoomList.tsx` `MainLayout.tsx` `JoinPage.tsx`
`panelKit.tsx` + `components/admin/*Page.tsx`（8 个页头接题图）

> **加新控件时的落点**：材质进 `glass.css` 的对应分组，
> 形态用 `global.css` 的 `.cm-chip` / `.cm-glass-N`，
> 数值只准来自 `tokens.css`。三个地方之外不要再有玻璃。

---

## 14. 中文文本纪律（v3 补录）

用户原话：**"经常出现文字换行最后看不见"**。查下来不是个别组件写错了，
是同一个 CSS 陷阱在全站重复出现，值得单独立一节记下来，新写小容器时
照这张表过一遍。

### 14.1 根因：中文没有词边界

西文的自动换行只在空格处断；CJK 没有空格，浏览器的默认行为是**允许在
任意两个汉字之间断行**（UAX#14 的行为，不是 bug）。这本身是对的——长段
中文正文需要它才能在窄容器里正常折行。

但它有一个副作用：**一个本不该换行的短标签，一旦被挤到比自己内容还窄，
不会溢出、不会被裁切，而是把每个字拆成单独一行**，在垂直方向摞起来。
两个字的徽章因此变成两行、每行一个字的窄条，读起来就像"字被裁没了"——
这正是用户报的现象，而不是真的发生了裁切。

**实锤案例**：composer 内嵌模型选择器展开后，「订阅」徽章
（`.model-picker-badge`）跟供应商名（`.model-picker-group-label-text`，
如 "Codex (ChatGPT subscription)"）同处一个默认 `flex-wrap: nowrap` 的行。
供应商名一长，徽章被挤到只剩十几像素宽，「订阅」二字各占一行，
在 34×31px 的框里挤成竖条。修法见 §14.2 第一条，代码见
`components/ModelPicker.tsx` + `styles/modelPicker.css`。

### 14.2 三条规矩

1. **徽章 / chip / 短标签一律 `white-space: nowrap`**，宽度由内容撑开，
   绝不允许自己内部折行。如果它是 flex 子项，**再加一条
   `flex-shrink: 0`**——两条都要写，前者防内部折行，后者防被同行的
   可变长度文字挤扁到触发前者都救不回来的宽度。这条适用于 DESIGN.md
   里所有带"徽标 / 徽章 / chip / 标签 / 状态点"字样的组件：
   `.model-picker-badge`、`.msg-meta-role`、`.msg-meta-time`、
   `.msg-task-stamp`、`.task-status-badge`、`.task-card-agent`
   （名字是变长的那个，也要保护）、`.fm-sender`、`.cp-task-cancel`……
   新增时照抄这两行，不要假设"反正内容短就不会出事"——出事的从来不是
   内容本身多长，是**它旁边的兄弟元素多长**。

2. **长文本容器一律裁切 + 提示**：`overflow: hidden; text-overflow:
   ellipsis; white-space: nowrap;`，同时给元素本身（不是只给父级）加
   `min-width: 0`，再配一个 `title` 属性兜住看不全的情况。人名、房间名、
   文件名、模型名、供应商名——任何用户可改或服务端返回、长度不可控的
   文本，都算这一类。`min-width: 0` 为什么要写在元素自己身上而不只写在
   父级：Flex 子项的自动最小宽度默认等于内容宽度，父级的 `min-width: 0`
   只解决父级会不会被撑开，子项本身还是会拒绝缩到比文字更窄——除非子项
   自己也声明 `overflow: hidden`（这本身会隐式把自动最小宽度归零）或显式
   `min-width: 0`。两者选一个写就够，但**显式写 `min-width: 0`
   更不容易在日后重构时被误删**。

3. **flex 行里"定长标签 + 不定长文字"的组合，两种解法二选一，
   但必须选一种，不能什么都不设**：
   - **同行挤压式**（推荐，适合要保持单行高度的元信息行）：文字走
     规矩 2，标签走规矩 1。
   - **整行换行式**（适合本来就允许元信息换成两行的场景，如
     `schedulePanel.css` 的 `.sch-row-top`）：整行设
     `flex-wrap: wrap`，标签作为一个整体换到下一行，不在内部逐字拆开。
   两种都能避免"标签被挤成竖排"；默认值（`flex-wrap: nowrap` 且标签没
   保护）从来不是安全的默认值，写小容器时要显式选一种。

### 14.3 允许换行的正文用什么

消息正文、说明文字这类**本来就该多行**的内容，用
`overflow-wrap: anywhere`（`message.css` 的 `.msg-prose`、
`panelKit.css`、`taskCard.css` 的原始命令块已经这么写），不要用
`word-break: break-all`——后者对西文单词、URL、数字也会硬切在字符中间，
`anywhere` 只在实在找不到更好的断点（比如一长串没有空格的英文 token）
时才介入，中西文混排下更不容易切得难看。CJK 字符本身不需要
`word-break: break-word` 才能换行，那是给西文长单词准备的，纯中文场景
加了没坏处但也没用。

### 14.4 自查脚本

怀疑某个徽章 / 标签被挤成竖排，在浏览器控制台跑：

```js
// 找出所有"文字被拆成多行"的短文本叶子节点（badge/chip 类不该出现在结果里）
;[...document.querySelectorAll('body *')]
  .filter((el) => el.children.length === 0 && el.textContent.trim().length <= 12)
  .map((el) => {
    const t = [...el.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim())
    if (!t) return null
    const r = document.createRange()
    r.selectNodeContents(t)
    const tops = new Set([...r.getClientRects()].map((x) => Math.round(x.top)))
    return tops.size > 1 ? { el, text: el.textContent.trim(), rows: tops.size } : null
  })
  .filter(Boolean)
```

结果不为空，且命中的是徽章 / chip / 短标签而不是本来就允许多行的正文，
就是本节要防的 bug——按 §14.2 的两条规矩修。
