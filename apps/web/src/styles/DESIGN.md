# Crewmind 设计规范

> 给二期（次级面板）施工的 agent：**先读完这份，再动任何 CSS。**
> 一期已经把令牌、动效库、素材和聊天区形态定稿；二期只需要把
> FilesPanel / MemberPanel / AgentRoster / UsageDashboard / DeveloperConsole 等
> 面板按这里的规则重做，不要再发明新的颜色、圆角或动效。

---

## 0. 气质

**科学考察笔记 / 研究出版物。** 安静的象牙底、编辑部衬线大标题、
唯一的陶土色只在"必须行动"时出现。

不是 SaaS 仪表盘，不是"工程师深色终端"，也不是营销落地页。
判断一个设计对不对，问自己：**它像不像一本印出来的野外考察手册？**

---

## 1. 三条铁律

违反其中任何一条都会破坏整套设计，没有例外：

1. **禁止 `box-shadow`。** 层次靠**表面色阶 + 1px 发丝线**表达。
   `--shadow-sm/md/lg` 三个令牌仍然存在，但值已经是 `none` ——
   它们只是给还没重做的旧代码兜底，新代码**不要引用**。
2. **禁止渐变、光晕、彩色水洗背景、纯白 `#fff`、冷灰、任何蓝色系。**
   全站只有两处 `linear-gradient`，都是**功能性遮罩**而不是装饰，不要再加第三处：
   `.cm-skeleton` 的暖色 shimmer，和 `.timeline-day` 粘顶时的渐隐蒙版。
3. **Clay 纪律**：`--color-clay` 是全站唯一的彩色强调，
   **只给"必须行动"的唯一主按钮**。图标、hover、边框、装饰、
   聚焦环、状态点 —— 一律不许用。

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

**三级表面色阶就是"高差"**：`#f0eee6 → #faf9f5 → #f5e3c7`，
再加一条 `1px solid var(--rule-hairline)`。不要叠第四层，也不要加阴影。

### 2.3 兼容别名（`tokens.css` 第 10 节）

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

### 按钮三档

```css
/* 主行动（一个界面最多一个）*/
border-radius: var(--radius-fill-btn);
background: var(--action-primary);  color: var(--ink-on-clay);

/* 次级实心（删除确认、线程发送这类"重要但不是主角"）*/
border-radius: var(--radius-fill-btn);
background: var(--color-slate-dark); color: var(--ink-inverted);

/* 描边（绝大多数按钮）*/
border-radius: var(--radius-outline-btn);
border: 1px solid var(--rule-strong); background: transparent; color: var(--ink-secondary);
/* hover: background var(--color-oat-warm); color/border → var(--ink-primary) */
```

三档都统一加 `:active { transform: translateY(1px) }` —— 按钮微沉。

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

### 6.2 任务卡

- 可折叠。**进行中默认展开，完成 / 终止后自动收起为一行摘要**，
  失败保持展开（人多半要看为什么）。用户手动点过头部后以他的选择为准。
- 运行中：左侧 3px Clay 竖条 `cm-breathe` 呼吸。这是整张卡唯一的动效。
- **工具调用默认只显示人话摘要行**（动作 + 对象），点开才见原始命令。
  `TaskCard.tsx` 的 `TOOL_VERB` / `describeTool` / `unwrapShell` 负责这个翻译，
  新增运行时工具时往 `TOOL_VERB` 里加一行即可。
- 动作用无衬线（UI 语汇），对象用等宽（机器的东西），原始命令用等宽 + 暖面底。
- 管家派单区块是**特写卡**（`--surface-feature` manilla 底）。

### 6.3 弹层 / 面板（**二期主要工作**）

统一形态：

```css
.overlay {
  position: fixed; inset: 0;
  background: var(--color-overlay);
  z-index: var(--z-modal);
  animation: cm-fade-in var(--dur-normal) var(--ease-out) both;
}
.panel {
  background: var(--surface-raised);
  border: 1px solid var(--rule-hairline);
  border-radius: var(--radius-card);
  animation: cm-pop-in var(--dur-normal) var(--ease-out) both;
  /* 没有 box-shadow */
}
```

面板内部的分区一律用 `border-bottom: 1px solid var(--rule-hairline)`，
不要用不同底色划分区块（那会变成第四层表面）。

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
一律 130–220ms、`--ease-out`，克制到几乎察觉不到。

| 名字 | 时长 | 用在哪 |
|---|---|---|
| `cm-enter-up` | `--dur-slow` 220ms | 消息 / 卡片入场（淡入 + 4px 上移）。工具类 `.cm-enter` |
| `cm-pop-in` | `--dur-normal` 170ms | 面板 / 弹窗 / 下拉进场（淡入 + 2% 缩放） |
| `cm-fade-in` | `--dur-normal` | 遮罩层、尾部工作指示 |
| `cm-badge-in` | `--dur-slow` + `--ease-spring` | **只给未读徽章**弹入 |
| `cm-pulse-dot` | 1.25s 循环 | 三点脉动。工具类 `.cm-dots`（`<span class="cm-dots"><i/><i/><i/></span>`） |
| `cm-breathe` | 1.9s 循环 | 运行中任务卡竖条、重连中状态点 |
| `cm-shimmer` | 1.4s 循环 | 骨架屏。工具类 `.cm-skeleton` |
| `cm-send-confirm` | `--dur-slow` | 发送按钮点击确认（改 React `key` 触发重播） |
| `cm-expand` | `--dur-slow` / `--dur-fast` | 任务卡展开、原始命令展开 |

**过渡**（不是 keyframes）：

- composer / 输入框聚焦：`border-color var(--transition-normal)`
- 按钮 hover：`background/color/border-color var(--transition-fast)`；`:active { translateY(1px) }`
- 侧栏房间切换：选中竖线 `height 0 → 60%`，`var(--transition-normal)`
- 折叠箭头：`transform: rotate(90deg)`，`var(--transition-normal)`

**`prefers-reduced-motion: reduce` 已在 `global.css` 全局兜底**
（所有动画与过渡压到 0.001ms）。新增动效不需要单独处理，但**不要**用
JS 驱动的动画绕过它。

`--ease-spring` 只允许用在未读徽章上，其它地方一律 `--ease-out`。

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

**代码里不要硬编码路径**，从 `src/avatars.ts` 取：

```ts
import { ART, avatarUrlForId, BUTLER_AVATAR_URL, humanInitial } from '../avatars'

<img src={ART.emptyFolder} alt="" />          // 空状态插画
<img src={avatarUrlForId(agent.id)} alt="" /> // agent 头像
<img src={BUTLER_AVATAR_URL} alt="" />        // 管家
{humanInitial(user.name)}                     // 人类：姓名首字字母牌
```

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

## 11. 图标

`src/components/Icons.tsx` —— 细笔画内联 SVG，24 视窗，1.4 描边，圆头圆角，
一律 `currentColor`。**不要引入图标库，也不要在界面里用 emoji 当图标。**

需要新图标就往这个文件里加一个函数，照抄 `svgProps()` 的用法。
**图标永远是墨色，绝不许用 Clay。**
