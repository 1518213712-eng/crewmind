# Crewmind 设计规范 v3「光与玻璃」

> **先读完这份，再动任何 CSS。**
>
> v3 是一次**气质转向**，不是又一层皮肤。
>
> v1/v2 的身份是"19 世纪科学考察笔记"：羊皮纸、衬线正文、博物版画、
> 装饰花纹、纸纹理。它好看，但**不适合办公**——用户的原话是
> "美术素材太文学化了"。一个每天要开八小时的团队工具，
> 不该让人觉得自己在读一本书。
>
> v3 的身份是：**低调的办公科技感**。参照 Grok 的聊天界面（已实测其
> computed style），但借的是**手法**不是色相——它是冷色暗夜，我们是暖中性浅色。
>
> 三句话概括这次改了什么：
> 1. **文学元素全部退场**（版画、花纹、纸纹理、衬线正文、火漆/墨水隐喻）；
> 2. **质感来源从"纸"换成"光"**——环境光场、掠光、按压光斑、聚焦光环；
> 3. **群聊回归群聊**（v3「IM 拟真」）——主流只剩四种形态，机器细节收进抽屉。
>
> **保留不变的底盘**：三档玻璃、Beautiful UI 的 crisp 交互（1px ring / chip /
> 100–150ms）、Clay 单一强调色、仅下圆角的填充按钮、性能纪律（同屏 blur ≤6）。

---

## 0. 气质

**一间光线很好的办公室，桌上摆着几块玻璃。**

暖中性的浅底、一套无衬线、唯一的陶土色只在"必须行动"时出现；
可以点的东西是一层半透明的玻璃，被斜上方的一盏灯照着。

不是出版物，不是"工程师深色终端"，也不是营销落地页。
判断一个设计对不对，问自己两句：
**它像不像一个每天要用八小时的专业工具？**
**它的高级感是来自"光"，还是来自"装饰"？**

---

## 0.5 文学元素退场清单（v3）

**这些一律不许再出现在新代码里。** 素材文件仍留在 `public/art/`（git 也留着），
只是不再被引用——想回滚查这张表即可。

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

## 1. 铁律（v3 修订版）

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

## 2. 令牌用法（`tokens.css`）

### 2.1 色板原语 —— 唯一的颜色真值

v3 把 v1 的"羊皮纸奶油"整体压向**暖中性**：保留一点暖意（不是冷灰），
但饱和度掉掉大半。目标是干净、利落、长时间看不累。

| 令牌 | 值 | 用途 |
|---|---|---|
| `--color-slate-dark` | `#17171a` | 主文字 / 标题 / 深色反转面。**永不用纯黑** |
| `--color-slate-medium` | `#38383d` | 深底之上的内部描边 |
| `--color-ivory-medium` | `#f1f0ec` | 页面画布 |
| `--color-ivory-light` | `#fbfbf9` | 卡片面 |
| `--color-cloud-medium` | `#a3a19a` | 次要文字（更弱的一档） |
| `--color-cloud-dark` | `#6f6d67` | 次要文字 / 描边按钮边框 |
| `--color-stone` | `#dedcd6` | 发丝线边框、分隔线 |
| `--color-oat-warm` | `#e8e6e0` | 次级面 |
| `--color-manilla` | `#edebe5` | 特写面（v2 是奶油色 `#f5e3c7`，已中性化） |
| `--color-clay` | `#d97757` | 唯一彩色强调 = 最重要 CTA |
| `--color-clay-deep` | `#c6613f` | 其 hover |

> **命名债**：`ivory` / `oat` / `manilla` 这几个名字现在名不副实（值已中性）。
> 重命名要动 30 个文件，收益抵不上风险，所以 v3 留着名字只换值。
> 下一轮做深色模式时一并改成 `--surface-*` 语义名。

**深色模式预留**：所有组件一律只引用 §2.2 的语义层（`--surface-*` /
`--ink-*` / `--rule-*`）与 §2.7 的光效令牌。只要这条守住，
深色模式就是**重新定义一次这两层**的事，不用碰组件。
下一轮独立做——这一轮浅色为主，已拍板。

### 2.2 语义层 —— **组件应该只引用这一层**

```
--surface-canvas    页面画布        （最底）
--surface-raised    卡片 / 面板面    （抬起）
--surface-feature   特写块（manilla）
--surface-sunken    输入槽 / 进度条底
--surface-inverted  深色反转带

--rule-hairline     1px 发丝线（默认分隔）
--rule-strong       描边按钮 / 聚焦态边框
--rule-inverted     深底上的分隔

--ink-primary / --ink-secondary / --ink-tertiary / --ink-inverted / --ink-on-clay
--action-primary / --action-primary-hover
--state-running / --state-done / --state-error / --state-idle （各带 -surface 变体）
```

**三级表面色阶就是纸面的"高差"**：`#f0eee6 → #faf9f5 → #f5e3c7`，
再加一条 `1px solid var(--rule-hairline)`。不要叠第四层，也不要加阴影。
**纸上面还有一层玻璃，那是另一套系统 —— 见 §2.5。**

### 2.5 玻璃层 —— v2 的核心

纸是**内容**的材质；玻璃是**交互**的材质。
一个东西该不该是玻璃，判据只有一句：**它能被点吗？**

| | 用在哪 | 底 | blur | 阴影 |
|---|---|---|---|---|
| **1 档「贴纸」** | 行内控件：chip、页签、开关、行内按钮、hover 出现的小片 | `--glass-1-bg`（0.55） | `--glass-1-blur` 10px，**行内一般不开** | 只有内高光 |
| **2 档「抬起」** | composer、输入框、卡片面、消息气泡、任务卡、侧贴面板 | `--glass-2-bg`（0.68） | `--glass-2-blur` 16px，**长列表里不开** | 内高光 + `--shadow-ambient-sm/md` |
| **3 档「浮起」** | 弹窗、抽屉、下拉、搜索面板、确认框 —— 盖住内容的那些 | `--glass-3-bg`（0.80） | `--glass-3-blur` 24px，**开** | 内高光 + `--shadow-ambient-lg` |

完整令牌清单：

```
--glass-tint-rgb          250,249,245  玻璃底色（= --color-ivory-light）
--glass-1-bg / -2-bg / -3-bg           三档半透明底
--glass-1-blur / -2-blur / -3-blur     blur + saturate（暖调提饱和，不提亮）
--glass-border            玻璃边（比发丝线更淡）
--glass-border-strong     聚焦 / hover 时的玻璃边
--glass-highlight         inset 0 1px 0 —— 玻璃"有厚度"的全部秘密
--glass-highlight-soft    同上，弱一档
--glass-clay-bg           Clay 主按钮玻璃化后的底
--glass-clay-bg-hover
--glass-focus-ring        聚焦时那一圈极淡的暖光（不是彩色发光）
--shadow-warm-rgb         122,96,66 —— 所有 ambient 阴影的唯一色源
--shadow-ambient-sm/md/lg 三档暖色 ambient
--shadow-ambient-hover    悬停微浮起专用（比静态高一点点，不要更多）
--shadow-clay-ambient     唯一带色相的阴影，只给 Clay 主按钮
--texture-parchment-light/-dark, --texture-tile-size   纸纹理
```

三条使用规矩：

1. **组件优先用 `.cm-glass-1/2/3` 工具类**（global.css）。
   要写进组件 CSS 时，直接引用上面的令牌，别自己调数值。
2. **1px 内高光不能省。** 没有它玻璃就只是"半透明的块"，没有厚度。
3. **玻璃背后要透出纸。** 2/3 档带一层 opacity .16 的纸纹理下衬
   （`.cm-glass-2::before`），磨砂糊掉的应该是纸，不是一片没来历的雾。

### 2.6 环境光场（v3 —— 替代纸纹理）

全站**只有一层**画布底，挂在 `body::before`：`--ambient-field`，
`position: fixed`（光不跟着内容滚）、两团极大极淡的径向渐变——
左上一团暖白（斜上方的一盏顶灯），右下角一点点陶土余温。

**因此所有应用外壳必须保持背景透明**
（`.app-shell` `.sidebar-wrap` `.room-view` `.timeline` `.composer`
`.ac-shell` `.ac-nav` `.join-page` `.cr-rail` `.sidebar`）。
谁在这些元素上又刷一次 `--surface-canvas`，谁就把光挡住了。

第二层光只出现在玻璃内侧（`.cm-glass-2/3::before` 的 145° 暖白斜光），
归 §2.5 管。**不要有第三层。**

### 2.7 光效层（v3 的核心）—— 科技感的唯一来源

v2 靠纸纹理和版画表达"质感"，v3 改为靠**光**。

**手法来自 Grok（实测其 computed style），色相是我们自己的。**
Grok 的关键不是它暗，而是：**边和 hover 不是画出来的灰线，而是低透明度的光**
（`--border-l1: oklch(99.24% 0 none / .08)` = 白 8%；ghost hover = 白 8% 的光膜；
composer 是 `blur(24px)` + **inset 1px 白 8%** 的环 + `0 1px 2px 黑 5%`；
过渡一律 `0.1s cubic-bezier(.4,0,.2,1)`）。
我们把同一套翻译到浅色：光源是**暖白**，强调是**陶土**，绝不冷色。

| 令牌 | 值 / 时长 | 用在哪 | 禁止 |
|---|---|---|---|
| `--glow-warm-rgb` | `255,250,240` | 一切环境光的唯一光源色 | 别用纯白 |
| `--glow-accent-rgb` | `217,119,87` | 强调光（= Clay） | 用量随 Clay 纪律 |
| `--ambient-field` | 两团径向渐变 | `body::before` 画布底 | 只此一层 |
| `--sheen-line` / `--sheen-dur` | 暖白 0.9 / 620ms | `.cm-sheen` 掠光 | **绝不循环**、绝不进长列表 |
| `--press-spot` / `--press-dur` | 陶土 0.26 / 130ms | `.cm-pressable` 按压光斑 | 只给可点元素 |
| `--press-scale` | `0.97` | 按压缩放 | 与位移**二选一**，不叠加 |
| `--focus-halo` | 陶土 0.13 3px | 输入框 / composer 聚焦 | 不是彩色描边 |
| `--scrim-height` | 48px | 内容滚进 composer 的渐隐带 | 功能性遮罩 |

**四条纪律：**

1. **光只有两种颜色**——暖白（环境）与陶土（强调）。没有第三种。
2. **循环光效尊重 `prefers-reduced-motion`**；hover 掠光**只播一次**。
   一直在闪的光是廉价感的头号来源。
3. **光效只用 `transform` / `opacity` / 背景渐变实现**，
   **不许为了光新增常驻 `backdrop-filter` 层**——同屏 blur 预算仍是 ≤6（§12）。
4. **冷色霓虹、彩虹渐变、发光描边一律禁止。**

按压光斑的落点由 `main.tsx` 里**一个**全局委托监听器写入
（`--press-x` / `--press-y`，capture + passive，命中不了 `.cm-pressable` 立刻返回）。
形态写在 `global.css` 的 `.cm-pressable`，**铺到谁身上**写在 `glass.css` 第二点五节。
光斑用 `::before` + `z-index:-1` + `isolation:isolate`——
`-1` 让它压在底色之上、文字之下（裸文本也盖不住），
`isolation` 防止它穿到整块面板背后去。两者缺一都会出错。

---

### 2.8 兼容别名（`tokens.css` 第 10 节）

旧变量名（`--color-accent`、`--color-bg-elevated`、`--color-text-primary`…）
全部保留，只是重新映射到了新色板。**目的是让还没重做的二期面板立刻变暖。**

> **二期施工要求**：重做某个面板时，把它 CSS 里的旧别名换成 2.2 的语义令牌，
> 并在 `tokens.css` 里删掉只剩它一个引用者的别名。别名区应该随着二期推进逐渐清空。

---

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

## 4. 形状

| 元素 | 圆角 | 令牌 |
|---|---|---|
| 卡片、面板、弹窗 | 24px | `--radius-card` |
| **填充按钮** | **`0 0 8px 8px`（仅下方两角）** | `--radius-fill-btn` |
| 描边按钮 | 12px | `--radius-outline-btn` |
| 输入框 | 12px | `--radius-field` |
| 徽标 | 0px（直角） | `--radius-badge` |
| 头像等真圆形 | 999px | `--radius-pill` |
| 下拉项等小内嵌块 | 6px | `--radius-sm` |

**填充按钮的签名圆角是整套设计辨识度最高的一处细节** ——
像从纸堆里抽出来的一张标签。所有实心按钮（Clay 的和墨色的）都必须用
`border-radius: var(--radius-fill-btn)`，**不要**写成四角全圆。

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

### 6.4 深色反转面

全站**只有一处**：侧栏底部的工具带（`.sidebar-tools`）。
如果二期确实需要第二处（例如开发者后台的顶栏），必须是"收尾性"的一条带，
不能是大面积深色区。深色带内部：文字 `--color-cloud-medium`，
hover 变 `--ink-inverted`，分隔用 `--rule-inverted`。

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

### 7.2 视频规则（v3：全部退场）

**v3 不再使用任何氛围视频。** 登录页、空态、后台概览三段循环全部下线，
理由和版画一样：办公工具里，一段循环播放的画面是持续的注意力税。
氛围改由**纯 CSS 光场**承担（登录页 `.join-plate`，零素材、零解码、零请求）。

`<AmbientVideo>`（`components/AmbientMedia.tsx`）与 `MOTION.*` 保留但**零引用**。
将来真要用视频，四条老规矩仍然有效：muted/autoplay/loop/playsInline、
必须带 poster、`prefers-reduced-motion` 下不渲染 `<video>`、同屏最多一段。

### 7.3 签名时刻（v3）—— 别家没有的两个记忆点

只做两个，做精。**宁缺毋滥**：记忆点多了就不是记忆点，是噪音。

**其一：发送 = 光点汇入。**（`cm-send-converge`，`.composer-send-btn::after`）
发出消息的瞬间，一圈陶土光从发送键外面迅速**收拢**到中心再消失，
像刚打的那段字被吸进了消息流。
**方向是关键**：全站所有别的光效都在扩散，只有这一处在收，
所以它一眼就和"按了个按钮"区分得开。
触发沿用已有机制：Composer 改按钮的 React `key` → 节点重建 → 动画重播，
不需要任何状态、定时器或类名切换。
注意它用 `::after` 且需要 `overflow: visible`，
所以 `.composer-send-btn` **不进** glass.css 的按压组（那组会裁掉这圈光）。

**其二：任务完成 = 一道光划出的对勾。**（`cm-check-draw` + `cm-check-glow`，
`<IconLightCheck>` + `.cm-light-check-path`）
对勾不是"出现"的，是被一支光笔**划**出来的：`stroke-dashoffset` 从整条长度
收到 0，同时一层陶土光跟着笔尖走，划完就散。
`--check-len` 必须和 path 实际长度对得上，否则起手会露出半截笔画。

这两处是 **Clay 纪律的两处明确豁免**（另加 §caret）。理由一致：
它们都不是装饰，也不是常驻状态——是**一次性的、几百毫秒的事件反馈**，
而"发出去了"和"干完了"正是这个产品里最值得被看见的两个瞬间。

> v2 提案里的"火漆印章落下""墨水笔迹划过"随博物志身份一起作废，
> 换成了同样结构、但材质是**光**的两个动作。

---

## 8. 素材（v3 全面重做）

### 目录

```
apps/web/public/art/
├── avatars/            agent 头像池，18 张，512×512 JPEG
│   （文件名一个没变 —— 哈希映射必须稳定，见下）
├── empty-room / -folder / -search / -newroom / -colleagues
│   / -tasks / -archived / -budget / -connectors .jpg    极简几何空态图
└── loading-compass.jpg  管家头像（抽象同心弧「调度」标记）
```

**已退场、但文件仍留在目录里**（git 也留着，见 §0.5 对照表）：
`texture-parchment-*` `admin-*` × 8 `ornament-*` `badge-*` × 5
`hero-login*` `loading-orrery/-hourglass` `motion/*.mp4` × 3。
**不要再引用它们。**

### v3 风格词（逐字沿用，否则新素材和现有的对不上）

**头像 / 图标类：**

> minimalist flat vector logo mark, bold geometric line art with uniform stroke
> weight, the subject fills about 85% of the frame and is tightly cropped,
> flat solid warm-neutral background #e9e5dd, charcoal #2b2a27 linework,
> exactly one small terracotta #d97757 accent detail, balanced negative space,
> centered composition, modern corporate app iconography, absolutely no circular
> frame, no ring, no border, no text, no lettering, no captions, no gradients,
> no drop shadows, square 1:1 aspect ratio

**空态插画类：**

> minimal geometric line illustration, thin uniform charcoal #2b2a27 strokes of
> even weight, abstract and diagrammatic rather than pictorial, lots of empty
> space, flat solid warm-neutral background #f1f0ec, exactly one small terracotta
> #d97757 accent element, calm modern software illustration, understated and
> professional, no text, no lettering, no captions, no gradients, no shadows,
> no people, wide 16:9 landscape composition

三条纪律：
1. **画面里只允许一处 Clay。** 多了就变成插画作品，不是办公工具的配图。
2. **不要画圆框。** 头像的圆形是 CSS 裁的，素材自己再画一圈就会双环。
3. **主体填满画幅。** v2 素材四周留了 15% 空白，在 32–36px 上什么也看不清。

### 再生成

本机 grok，统一用其 image 模型：

```bash
cd <目标目录> && ~/.grok/bin/grok -p "Generate an image: <英文描述>. Style: <上面的风格词>. Save it as ./<名字>.png" --always-approve
```

约 60 秒/张，可多开后台并行（实测 7 张并行没问题）。产出后必须压缩；
头像要先缩小再**补边**，让圆形裁切不会切到笔画：

```bash
# 头像：缩到 440 → 补成 512 方图（底色同背景）→ JPEG
sips -Z 440 in.png --out t.png
sips -p 512 512 --padColor E9E5DD t.png --out p.png
sips -s format jpeg -s formatOptions 82 p.png --out avatars/name.jpg
# 插画：≤1280 边长 → JPEG
sips -Z 1280 -s format jpeg -s formatOptions 84 in.png --out name.jpg
```

生成后**逐张用 Read 工具看图检查**，不合格重生成。

### agent 头像分配 —— 零协议改动（不变）

`avatarUrlForId()` 按 agent id 做 FNV-1a 哈希从池子里**确定性**选一张。
v3 重做素材时**文件名一个都没改**（fox.jpg 还是 fox.jpg），
所以哈希映射完全稳定，已有 agent 的脸不会换人 —— 只是同一个"人"换了张画法。

**池子仍然是 18 张，不要扩容**：加进池子会改变取模结果，全体 agent 的脸会重排。

- **人类 vs agent 一眼可分**：agent 是几何动物标记，人类是姓名首字的字母牌。

### 头像 CSS 约定

```css
border-radius: var(--radius-pill);
object-fit: cover;
border: 1px solid var(--rule-hairline);
background: var(--color-oat-warm);   /* 图没加载出来时的底 */
```

> v2 的 `transform: scale(1.04)` 已去掉 —— 那是为了补版画素材外圈的羊皮纸留白，
> v3 的素材在生成时就补好边了，再放大反而会切到笔画。

### 文件类型徽章（v3：内联 SVG，不再是素材）

`<FileBadge>` 现在画的是**内联几何 SVG**，五枚字形写在组件里：
三条横线 = 文档、网格 = 表格、播放三角 = 幻灯、折角 + 实心条 = PDF、
空白折角页 = 通用。映射规则（`fileBadgeKind`）不变，
认不出的扩展名一律落到 generic，**永远有图，不会开天窗**。

为什么不用素材：徽章只有 32px。在这个尺寸上，一张有笔触、有纸底、
有留白的光栅图什么也说不清；能被一眼认出来的只有**形状**。
换成 SVG 顺带解决三件事：Retina 永远锐利、颜色跟 `currentColor`
（深色模式零改动）、五张素材约 150KB 从包里消失。

**每枚徽章只有一处 Clay**（`.cm-badge-accent` / `-fill`），用量标准同 Clay 纪律。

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

## 10. 一期文件清单

**已重做**：`tokens.css` `global.css` `layout.css` `sidebar.css` `message.css`
`composer.css` `taskCard.css` `room.css` `join.css` `searchPanel.css` `conflictDialog.css`
+ `src/avatars.ts`（新）`src/components/Icons.tsx`（新）

**未重做，二期负责**：`filesPanel.css` `filePreview.css` `officeEditor.css`
`memberPanel.css` `agentRoster.css` `roomMemory.css` `schedulePanel.css`
`usageDashboard.css` `providerSettings.css` `developerConsole.css` `habitsPanel.css`
`backupPanel.css` `accountPanel.css` `modelPicker.css`

> `modelPicker.css` 的**独立形态**（`variant="header"`）还是旧样式，
> 但一期用的**内嵌形态**（`variant="inline"`）的样式写在 `composer.css` 里，
> 是完整的新设计。二期重做 `modelPicker.css` 时不要动 composer.css 里那段。

## 11. 图标（v1，未变）

`src/components/Icons.tsx` —— 细笔画内联 SVG，24 视窗，1.4 描边，圆头圆角，
一律 `currentColor`。**不要引入图标库，也不要在界面里用 emoji 当图标。**

需要新图标就往这个文件里加一个函数，照抄 `svgProps()` 的用法。
**图标永远是墨色，绝不许用 Clay。**

---

## 12. 性能纪律（v2 的硬要求）

玻璃是**有代价的**。`backdrop-filter` 每出现一次，浏览器就要把它底下那块区域
单独取样、模糊、再合成一次。滥用它是"看起来很高级、滚起来很卡"的标准死法。

### 12.1 三条硬规矩

1. **同屏 `backdrop-filter` 层数 ≤ 6。**
   典型一屏的开销：房间页眉 1 + composer 1 + 发送键 1 = **3**；
   打开一个弹层再 +2（遮罩 + 面板）= **5**。留一格余量给下拉。
   要加第七层，先去掉一层。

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
  全局兜底）；视频直接换静态图（§7.2 第 3 条）。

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
