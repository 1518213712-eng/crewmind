# Crewmind 设计规范 v2「纸上玻璃」

> **先读完这份，再动任何 CSS。**
>
> v1（一期/二期）定下了羊皮纸画布、衬线正文、Clay 单一强调色、24px 卡圆角、
> 填充按钮仅下两角圆角这套骨架 —— **这些一个都没变**。
>
> v2 只改**一层**：浮在纸上的**交互控件层**（按钮、输入框、composer、下拉、
> 弹层、抽屉、开关、页签、chip）从"平面色块"升级为**暖色调磨砂玻璃**，
> 并为此**定向解除** v1 的阴影禁令。除此之外，v1 的每一条铁律继续有效。
>
> v2.1 追加「交互质感」一节：chip 语言、1px ring 描边、更快一档的手感。

---

## 0. 气质

**科学考察笔记 / 研究出版物 —— 现在纸上还压着几块玻璃。**

安静的象牙底、编辑部衬线大标题、唯一的陶土色只在"必须行动"时出现；
可以点的东西是一层半透明的暖玻璃，浮在纸上，投下一点点暖色的影。

不是 SaaS 仪表盘，不是"工程师深色终端"，也不是营销落地页，
更**不是 iOS 那种冷蓝玻璃** —— 我们的玻璃是暖的，因为它底下是纸。

判断一个设计对不对，问自己两句：
**它像不像一本印出来的野外考察手册？**
**能点的东西，看起来是不是压在纸上的一块玻璃？**

---

## 1. 铁律（v2 修订版）

违反其中任何一条都会破坏整套设计：

1. **阴影只有一种，只给浮起的玻璃层。**
   v1 全面禁止 `box-shadow`；v2 定向解除，但收得很紧：
   - 允许的只有 `--shadow-ambient-sm/md/lg/hover` 与 `--shadow-clay-ambient`
     —— **暖褐色、极低透明度、大扩散、零或极小偏移**。
   - **禁止冷灰硬投影**（`rgba(0,0,0,.2) 0 4px 8px` 这类）。见到一次就是 bug。
   - **纸面上的普通卡片仍然不加阴影**：层次照旧靠表面色阶 + 1px 发丝线。
     只有"浮起来盖住别的东西"的东西才配有影。
   - 旧的 `--shadow-sm/md/lg` 仍然是 `none`，新代码**不要引用**。
2. **禁止彩色水洗背景、纯白 `#fff`、冷灰、任何蓝色系。**
   渐变的禁令放宽到"**只能是功能性遮罩，不能是装饰**"，目前的合法用途：
   `.cm-skeleton` 的暖色 shimmer、`.timeline-day` 粘顶蒙版、
   任务卡运行竖条上流过的暖光、后台题图的暖色渐隐 scrim。
   想加第五处，先问它是不是在**遮**什么东西；只是"好看"就不许。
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

| 令牌 | 值 | 用途 |
|---|---|---|
| `--color-slate-dark` | `#141413` | 主文字 / 标题 / 深色反转面。**永不用纯黑** |
| `--color-slate-medium` | `#3d3d3a` | 深底之上的内部描边 |
| `--color-ivory-medium` | `#f0eee6` | 页面画布 |
| `--color-ivory-light` | `#faf9f5` | 卡片面 |
| `--color-cloud-medium` | `#b0aea5` | 次要文字（更弱的一档） |
| `--color-cloud-dark` | `#87867f` | 次要文字 / 描边按钮边框 |
| `--color-stone` | `#cccbc8` | 发丝线边框、分隔线 |
| `--color-oat-warm` | `#e3dacc` | 次级暖面 |
| `--color-manilla` | `#f5e3c7` | 特写卡背景 |
| `--color-clay` | `#d97757` | 唯一彩色强调 = 最重要 CTA |
| `--color-clay-deep` | `#c6613f` | 其 hover |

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

### 2.6 纸纹理

全站**只有一层**画布纹理，挂在 `body::before`：
`texture-parchment-light` 平铺、`position: fixed`（纸不跟着内容滚）、
`mix-blend-mode: multiply`、`opacity: .3`。

**因此所有应用外壳必须保持背景透明**
（`.app-shell` `.sidebar-wrap` `.room-view` `.timeline` `.composer`
`.ac-shell` `.ac-nav` `.join-page` `.cr-rail` `.sidebar`）。
谁在这些元素上又刷一次 `--surface-canvas`，谁就把纸盖住了。

第二层纹理只出现在玻璃内侧（.16），归 §2.5 管。**不要有第三层。**

### 2.7 兼容别名（`tokens.css` 第 10 节）

旧变量名（`--color-accent`、`--color-bg-elevated`、`--color-text-primary`…）
全部保留，只是重新映射到了新色板。**目的是让还没重做的二期面板立刻变暖。**

> **二期施工要求**：重做某个面板时，把它 CSS 里的旧别名换成 2.2 的语义令牌，
> 并在 `tokens.css` 里删掉只剩它一个引用者的别名。别名区应该随着二期推进逐渐清空。

---

## 3. 字体 —— 衬线正文是灵魂

| 场景 | 字体 | 尺寸 |
|---|---|---|
| **正文与标题** | `--font-serif` | `--text-body` 16px / `--text-body-sm` 15px |
| 大标题（空态、登录页） | `--font-serif` | `--text-display` 34px |
| 房间名 | `--font-serif` | `--text-title` 22px |
| 小节标题 | `--font-serif` | `--text-subtitle` 18px |
| **UI chrome**（导航、按钮、徽标、元信息、表单标签） | `--font-sans` | `--ui-lg` 14 / `--ui-md` 13 / `--ui-sm` 12 / `--ui-xs` 11 |
| 代码、命令、路径、文件大小、耗时 | `--font-mono` | `--ui-sm` |

判据很简单：

- **是内容吗？**（消息正文、说明文字、文档标题、提示词）→ 衬线。
- **是控件吗？**（按钮文字、标签、时间戳、计数、徽章）→ 无衬线，加 `--ui-tracking`。
- **是机器产物吗？**（shell 命令、路径、token 数）→ 等宽。

无衬线全大写小标签统一用 `.cm-label`（11px / semibold / `--ui-tracking-wide`）。

`body` 默认已经是衬线 —— **不要在组件里把 `font-family` 重设回 sans 作为"默认"**，
只在确实是 UI chrome 的元素上显式写 `var(--font-sans)`。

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
| **`cm-media-in`** | `--dur-slow` | 视频 / 题图淡入，避免首帧硬切 |
| **`cm-lift-in`** | `--dur-slow` | 通用的浮起入场 |

**过渡**（不是 keyframes）：

- composer / 输入框聚焦：边框加深 + `--glass-focus-ring`，`--transition-normal`
- 按钮 / chip hover：`--transition-crisp`；`:hover{translateY(-1px)}` `:active{translateY(1px)}`
- 侧栏房间切换：选中竖线 `height 0 → 60%`，`var(--transition-normal)`
- 折叠箭头：`transform: rotate(90deg)`，`var(--transition-normal)`

`--ease-spring` 只允许用在未读徽章上。

### 7.1 等待的两个阶段（v2 必须有）

**agent 让人等的时候，界面必须说话。** 信号全部来自现有事件流，零协议改动：

| 阶段 | 判据 | 形态 | 文案 |
|---|---|---|---|
| **思考中** | `task_started` / `butler_plan` 之后，**第一条 `tool_use` 之前** | `.cm-ink` 墨点晕开（安静、无方向）+ 一枚**实时计秒** chip | 「{名字}正在思考…」 |
| **处理中** | 已经有 `tool_use` | `.task-phase-sweep` 暖光扫过（有方向 = 在动手） | 「{名字}正在处理…」 |

两处同时呈现，各司其职：
- **任务卡内**（`<TaskPhase>`）：思考行在步骤之前，处理行跟在最后一步之后；
- **时间线尾部**（`Timeline` 的 `working`）：全房间的汇总，多个并行任务报个数。

思考结束后秒数不白走 —— 收拢成一行 **「思考了 N 秒」**（`<ThinkingTrace>`），
点开是管家的 `butler_plan.analysis`。默认只占一行。
一次 tool_use 都没有的纯回答型任务，用任务收尾时间兜底，照样有这行痕迹。

**与服务端「接活即回」的分工**（重要，别重复表达）：
服务端在任务开始后几秒会发一条**真实的群消息**「收到，我打算…」。
那是**消息**，说的是"打算做什么"；这里的指示器是**任务卡/尾部的状态**，
说的是"现在到哪一步"。两者共存，谁也不许替对方说话。

### 7.2 视频规则

全站只有三段 6 秒循环视频（`MOTION.login` / `.empty` / `.adminOverview`），
它们都是**氛围**，不承载信息。一律走 `<AmbientVideo>`（`components/AmbientMedia.tsx`），
四条规矩一条都不许破：

1. `muted + autoPlay + loop + playsInline`，**永远不给播放控件**；
2. **必须带 `poster`**（对应那张静态插画），慢网/解码前不开天窗；
3. `prefers-reduced-motion: reduce` 时**根本不渲染 `<video>`**，直接换成静态图 ——
   不是"暂停播放"：不下载、不解码，对晕动症用户和低电量设备都更诚实；
4. **同屏最多一段。**

**视频与它的 poster 必须同画幅**，或者框本身用 `aspect-ratio` 锁死 +
`object-fit: cover` —— 退化成静态图时版面要纹丝不动。

---

## 8. 素材

### 目录

```
apps/web/public/art/
├── avatars/            agent 头像池，18 张，512×512 JPEG
│   ├── fox.jpg  owl.jpg  deer.jpg  hummingbird.jpg  octopus.jpg
│   ├── badger.jpg  hare.jpg  crane.jpg  beetle.jpg  moth.jpg
│   ├── otter.jpg  lynx.jpg  tortoise.jpg  raven.jpg  seahorse.jpg
│   └── bee.jpg  pangolin.jpg  narwhal.jpg
├── hero-login.jpg      登录页主视觉（竖幅蝴蝶/植物标本图版）
├── empty-room.jpg      空态：未选群聊（书桌 / 信笺）
├── empty-folder.jpg    空态：文件夹为空（标本盒）
├── empty-search.jpg    空态：搜索无结果（放大镜与蕨叶）
├── empty-newroom.jpg   空态：新群欢迎（信鸽与信封）
├── loading-orrery.jpg  过场：星盘（派单中）
├── loading-hourglass.jpg 过场：沙漏（排队中）
└── loading-compass.jpg 过场：罗盘（**兼作管家头像**）
```

v2 追加（清单见 `public/art/MANIFEST.md`）：

```
├── texture-parchment-light/-dark.jpg   纸纹理（可平铺）→ 令牌 --texture-*
├── admin-*.jpg          × 8   后台分区题图（横幅 ~3:1）
├── badge-*.jpg          × 5   文件类型徽章（文档/表格/幻灯/PDF/通用）
├── empty-tasks/-archived/-budget.jpg   三张空态
├── hero-login-alt-banner/-portrait.jpg 登录页备选主视觉
├── ornament-corner/-divider/-seal.jpg  装饰花纹
└── motion/*.mp4         × 3   6 秒循环（登录 / 空态 / 后台概览）
```

**代码里不要硬编码路径**，从 `src/avatars.ts` 取：

```ts
import { ART, MOTION, avatarUrlForId, BUTLER_AVATAR_URL, humanInitial } from '../avatars'

<img src={ART.emptyFolder} alt="" />          // 空状态插画
<img src={avatarUrlForId(agent.id)} alt="" /> // agent 头像
<img src={BUTLER_AVATAR_URL} alt="" />        // 管家
{humanInitial(user.name)}                     // 人类：姓名首字字母牌
<FileBadge name={file.name} />                // 文件类型徽章（按扩展名）
<AmbientVideo src={MOTION.login} poster={ART.heroLoginBanner} />
```

### 文件类型徽章

`fileBadgeKind()` / `fileBadgeUrl()` 把扩展名映射到**五类之一**：
文档 / 表格 / 幻灯 / PDF / 通用。刻意不给每种扩展名画一张 ——
人在文件列表里要分辨的本来就只有这几类，多了反而认不出。
认不出的扩展名一律落到 generic，**永远有图，不会开天窗**。

渲染一律用 `<FileBadge>`：素材四周有约 15% 的羊皮纸留白，
外层裁切 + 内层 `scale(1.24)` 才填得满（和头像 `scale(1.04)` 是同一个套路，
只是这批素材留白更多）。

### 后台分区题图纪律

**它是横幅，不是主视觉。** 高度锁死 104px（窄屏 76px）、`opacity: .82`、
左侧压一层暖色渐隐 scrim 给标题让位。
八个分区一分区一张，目的是"一眼可辨"，不是"先看图再找标题"。

### 花纹纪律

装饰花纹（`ornament-*`）走 `.cm-ornament`：**一屏最多一处**，
只出现在标题下 / 分隔位 / 空态里，
**永远不进列表、不进控件、不做背景**。
`mix-blend-mode: multiply` + 低透明度把素材自带的纸底融掉，只留枝叶的墨线。

### agent 头像分配 —— 零协议改动

`AgentMember.avatar` 在协议里是 emoji / 短文本，**一期没有动它**。
头像是 `avatarUrlForId()` 按 agent id 做 FNV-1a 哈希从池子里**确定性**选的：
同一个 agent 在任何设备、任何时候都是同一张脸，服务端不需要知道这件事。

- **人类 vs agent 一眼可分**：agent 是动物博物版画圆形肖像，人类是姓名首字的暖底字母牌。
- 新增头像素材：丢进 `art/avatars/`，然后在 `avatars.ts` 的 `AGENT_AVATAR_POOL` 里加一行。
  （注意：加进池子会改变哈希取模的结果，已有 agent 的脸会换 —— 要么一次加够，
  要么接受这次重排。）

### 头像 CSS 约定

版画勋章外圈还留了一点羊皮纸，圆形裁切后要轻微放大主体才填得满：

```css
border-radius: var(--radius-pill);
object-fit: cover;
transform: scale(1.04);
border: 1px solid var(--rule-hairline);
background: var(--color-oat-warm);   /* 图没加载出来时的底 */
```

### 再生成素材

本机 grok，统一用其 image 模型：

```bash
cd <目标目录> && ~/.grok/bin/grok -p "Generate an image: <英文描述>. Style: <风格词>. Save it as ./<名字>.png" --always-approve
```

**风格词必须逐字沿用**，否则新素材和现有的对不上：

> 19th-century naturalist field-guide engraving style, vintage scientific illustration,
> hand-inked stipple and cross-hatching, warm parchment background color #f0eee6,
> muted sepia ink and soft terracotta clay accents (#d97757) used sparingly,
> aged paper texture, no text, no lettering, no captions, no borders or frames

头像另加构图词：

> centered circular medallion portrait bust of a \<动物\>, facing the viewer,
> head and shoulders only, tightly cropped inside a circular vignette that fills
> the square frame, square 1:1 aspect ratio, single subject on plain parchment ground

生成约 60–120 秒/张，可多开后台并行。**产出后必须压缩**：

```bash
# 头像：中心裁掉外围留白 → 512 → JPEG
sips -c 880 880 in.png --out tmp.png
sips -Z 512 -s format jpeg -s formatOptions 82 tmp.png --out avatars/name.jpg
# 插画：≤1280 边长 → JPEG
sips -Z 1280 -s format jpeg -s formatOptions 84 in.png --out name.jpg
```

生成后**逐张用 Read 工具看图检查**，不合格重生成。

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
