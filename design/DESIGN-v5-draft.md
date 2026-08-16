# Crewmind 设计规范 v5 草稿「干净的 AI 工作台」

> **这是草稿，不是定版。** 结构照抄 `apps/web/src/styles/DESIGN.md`（v4）的章节骨架，
> 内容是 v4→v5 的变更说明，不是要替换掉 v4 文档——等 Phase 2 施工完成、
> v5 令牌真的接进 `tokens.css` 之后，这份草稿的内容再并回正式 DESIGN.md。
>
> 视觉参照：`design/beautifului-ref/*.tsx`（19 个组件源码，从
> https://www.beautifului.dev/ 逐个取样，MIT License）。
> 令牌映射：`design/tokens-v5-draft.css`。
> 样板页：`design/style-preview-v5.html`。
>
> 只读参照（不改）：`apps/web/src/styles/tokens.css`、`apps/web/src/styles/DESIGN.md`。

---

## 0. 新气质一段

**一台干净的 AI 工作台。**

v4 的两个主题「精密仪器 / 暗夜引擎」都在用**光**讲故事——工程网格、星云光场、
按压激光线、发送迸发的粒子。这套语言好看，但代价是每一版都要单独设计一遍
"这个主题的光怎么发"，而且每加一个新组件都要问"它在两个主题下发光的方式
一样吗"。用户拍板把这一层完全拿掉，改抄 beautifui.dev 的语言：**没有 blur、
没有背景动画、没有发光**，卡片就是一块不透明的表面 + 1px 描边 + 一点点极轻的
投影，深浅两个主题除了颜色反过来之外，**结构上完全同构、没有任何专属效果**。

高级感不再来自"这一处会发光"，而来自**克制**：14px 的基准字号、6/8/14/999
四级圆角表、一致的 chip 语言、hover 时干脆的底色切换和描边加深。判断一个新
组件对不对，问自己一句话就够：**它像不像一个每天开八小时、界面从不跟你抢注意力
的浏览器标签页？**

三条 v4 铁律在 v5 里合并成一条：**不许有第二种"浮起来"的效果**。整站只有
`--shadow-hairline`（描边）→ `--shadow-btn` → `--shadow-card` → `--shadow-raised`
→ `--shadow-overlay` 这五级，级别越高浮层越靠前（弹层/下拉/浮动工具条），
不再区分"玻璃的浮起"和"暖褐 ambient 的浮起"——它们是同一件事的深浅五档。

---

## 0.5 v4 → v5 变更速查

| 变了什么 | v4 | v5 |
|---|---|---|
| 主题结构 | 两个主题各自的光效/动效语言（§2.9），结构同构但手感不同 | 两个主题**只有颜色不同**，圆角、阴影分级、动效时长完全一致 |
| 表面材质 | 三档玻璃（`--glass-1/2/3`，blur 8-28px） | **实心表面**，`--surface-raised` + `--shadow-card`，零 `backdrop-filter` |
| 阴影 | 暖褐色 ambient（浅色）/ 纯黑 ambient（深色），大扩散、零偏移 | 五级 `--shadow-hairline/-btn/-card/-raised/-overlay`，ring + 极轻投影，深浅两色反过来但形态一致 |
| 强调色 | `--color-clay` 陶土橙（`#d97757`/`#ff8a5f`），全站唯一彩色 | `--accent` 蓝（`#0285ff`/`#3d9aff`），并新增 green/orange/red 三支语义色（各带 tint 底） |
| 圆角 | "圆角是主题的一部分"，浅色 4-6px、深色 12-22px（composer 胶囊化） | 两个主题共用同一张表：控件 6px、次级 8px、卡片 14px、chip/胶囊 999px |
| 填充按钮圆角 | 仅下两角圆（v1 起的签名细节） | 四角同圆，跟随 `--radius-control` |
| 背景动效 | 浅色静态工程网格 + 刻度尺；深色 58s 星云光场 | **两个主题都没有背景动效**，画布就是纯色 |
| 交互反馈 | 浅色"按压激光线"、深色"边框通电斜光" | hover = 底色切换 + ring 加深；active = `scale(0.96-0.98)`；没有专属光效 |
| 指针/光标 | 双主题自绘 SVG 指针（协作光标风） | **退回系统指针**（beautifui.dev 没有自绘指针，这条铁律 v5 作废） |
| 签名时刻 | 发送=蓄能→迸发粒子；完成=光轨+光划对勾 | 保留"完成"的对勾动效（改无光效版本，纯色 `pop-in`），发送的粒子迸发退场——beautifui 没有这个手法，且和"干净"的气质冲突 |
| 字体 | 系统无衬线 `--font-sans`，15px 基准 | Inter 自托管，14px 基准；等宽从 SF Mono 优先改 JetBrains Mono 优先 |
| Chat 气泡 | agent 平铺无气泡，人类靠右圆角卡片 24px 圆角 | 结构不变（IM 拟真 §14 全文沿用），气泡圆角改用新表（14px 卡片圆角 / 999px 全圆两档） |

---

## 0.6 v4→v5 退场清单

**这些在 v5 里一律不许再出现在新代码里**（v4 的退场清单继续有效，这是新增的一批）：

| 退场的 | 原来在哪 | 为什么 |
|---|---|---|
| 星云光场 `--ambient-field`（深色 58s 循环） | `body::before` | 不符合"没有背景动画"的新铁律，见 §0 |
| 工程网格 + 刻度尺（浅色） | `body::before` / `.app-main::before` | 同上，画布必须是纯色 |
| 三档玻璃 `--glass-1/2/3-*` 与 `backdrop-filter` | 弹层、composer、面板 | 改实心表面 + shadow 分级，见 tokens-v5-draft.css §B'.1 |
| Clay 陶土强调色体系 | 全站唯一彩色 CTA | 改蓝色 `--accent`，且不再是"唯一彩色"——新增 green/orange/red 语义色 |
| 仅下两角圆的填充按钮 | 所有实心按钮 | beautifui 没有这个手法，四角统一圆角更"干净" |
| 自绘协作光标（双主题 SVG 指针） | `--cursor-arrow` / `--cursor-hand` | 退回系统指针，§11.5 原生控件清剿的"指针"一条作废 |
| 按压激光线 / 边框通电斜光 | `.cm-pressable` | 改纯色 `active:scale()`，没有专属光效 |
| 发送迸发粒子（12 颗，`sendBurst.ts`） | composer 发送按钮 | 和"干净"气质冲突，退场；完成对勾动效保留但去掉发光 |
| 暖褐色 ambient 阴影体系 | `--shadow-ambient-*` | 改五级 shadow token，见 tokens-v5-draft.css |

**保留、且原样沿用的**（避免 Phase 2 施工时误删）：

- **语义令牌架构本身**（§A/§B/§C/§D 分段、`data-theme` 属性机制、"组件只准引用语义层"的契约）—— v5 只换取值，不动骨架。
- **chip 语言**（`.cm-chip` 系工具类的角色定位：行内小控件、不加阴影只加 ring）—— 圆角与内距数值换新表，语言不变。
- **中文文本纪律 §14 全文**（DESIGN.md 第 1046 行起）—— 与视觉皮肤无关，逐字沿用，见 §7。
- **IM 拟真四形态**（DESIGN.md §6.0 主流四形态白名单：人的消息/agent 的消息/文件消息/系统小字）—— 群聊拟真的产品决策不因换皮改变。
- **性能纪律的骨架**（§12 三条硬规矩的结构），内容因为不再有 blur 而大幅简化，见 §8。

---

## 1. 字体

| 场景 | 字体 | 尺寸 | 来源 |
|---|---|---|---|
| 正文与标题 | `--font-sans-v5`（Inter） | 14px 基准 / 13px 小字 | [beautifui:实测] |
| h1（房间名、空态大标题） | Inter | 21px / 600 | [beautifui:实测] |
| 小节标题 | Inter | 16px（沿用 v4 `--text-subtitle`，站点没有单独对应尺寸） | [v4 沿用] |
| UI chrome / chip | Inter | 12.5px | [beautifui:实测] |
| 代码、命令、路径、数字读数 | `--font-mono-v5`（JetBrains Mono） | 12.5px | [beautifui:实测] |

**自托管，不接 CDN**（v4 铁律不变）。两个候选包：

- `@fontsource-variable/inter` —— 变量字体单文件覆盖全部字重，woff2 全量约 340KB；
  只引入 `latin` 子集可压到约 120KB。Crewmind 目前只用 400/500/600 三个字重，
  变量字体在这种用法下比装三份静态字重文件更省一次请求。
- `@fontsource/jetbrains-mono` —— 静态字重分文件，每档 woff2 约 45-60KB，
  只需要 400（正文等宽）与 500（強调等宽，如高亮的文件名）两档，
  合计约 100KB。

两者都**不在本次任务安装**，Phase 2 排期时再决定走变量字体还是静态子集。

`--font-serif` 衬线记录位继续保留在 tokens.css 里、继续零引用——v5 更没有
理由把衬线请回来。

---

## 2. 19 组件 → Crewmind 场景映射表

完整版（含每个组件的落地要点、通用视觉观察）在 `design/beautifului-ref/NOTES.md`，
这里只列对照关系：

| # | beautifui.dev 组件 | Crewmind 场景 |
|---|---|---|
| 01 | Loading State | 运行中指示 |
| 02 | Thinking | 任务过程视图（`<TaskProcessPanel>`） |
| 03 | Streaming Text | agent 回复（`<ChatMessageBubble kind="agent">`） |
| 04 | Approval Card | 冲突仲裁 / 人工确认（`conflict_prompt`） |
| 05 | Tool Chips | 工具轨迹（`.task-step-chips`） |
| 06 | Task Rows | 任务列表 / 同事栏任务清单 |
| 07 | Chat | 聊天区 + composer 整体容器 |
| 08 | Prompt Bar | composer（`Composer.tsx`） |
| 09 | Recommendation Card | 管家派单卡（butler_plan 特写卡） |
| 10 | Context Cards | 群知识 |
| 11 | Diff Table | 文件版本对比 |
| 12 | Records Table | 管理后台表格 |
| 13 | Filter Table | 管理后台表格（筛选态） |
| 14 | Sidebar Nav | 侧栏 |
| 15 | Search | 搜索面板 |
| 16 | Insight Cards | 用量统计 |
| 17 | Code Block | 原始命令（任务卡展开的 shell/diff 块） |
| 18 | Fine-tune Card | 暂无直接对应，先存档 |
| 19 | Selection Actions | 消息选择操作 |

---

## 3. 形状（圆角表，两个主题共用）

| 元素 | 令牌 | v5 取值 | v4 取值（对比） |
|---|---|---|---|
| 控件（按钮/输入框/下拉行） | `--radius-control-v5` | **6px** | 浅 5-6px / 深 10px |
| 发送键（次级方形控件） | `--radius-send-v5` | **8px** | 浅 4px 方 / 深 999px 圆 |
| 卡片 / 面板 / 弹层 | `--radius-card-v5` | **14px** | 浅 6px / 深 12px |
| composer | `--radius-composer-v5` | **14px**（Pill 皮肤 999px） | 浅 8px / 深 22px 胶囊 |
| chip | `--radius-chip-v5` | **8px** | 浅 4px / 深 8px |
| 头像 / 真圆形 | `--radius-pill-v5` | 999px | 999px（不变） |

**填充按钮不再只圆下两角**——四角统一跟 `--radius-control-v5`。这是 v5 相对
v4 视觉辨识度改动最大的一处细节，迁移时要在组件 CSS 里显式删掉
`border-radius: var(--radius-fill-btn)` 的写法。

---

## 4. 阴影分级（五级，取代暖褐 ambient）

```
--shadow-hairline   0 0 0 1px var(--rule-hairline)                          描边，贴纸面的默认态
--shadow-btn         + 极轻投影                                              按钮 / chip 静止态
--shadow-card        + 略强投影                                              卡片 / 面板
--shadow-raised      + 更强投影，ring 换成 --rule-strong                     下拉菜单、悬浮侧栏
--shadow-overlay     + 最强投影                                              模态框、浮动工具条
```

每一级都是"ring + 投影"的组合，**投影本身不再承担"发光"的叙事**，只负责
告诉眼睛"这块东西在另一块之上"。深色主题的投影颜色从暖褐/纯黑改成纯黑
（透明度更高一点，因为深底上需要更强的对比才能看出层次），具体数值见
`tokens-v5-draft.css` §C'。

---

## 5. 双主题机制（不变）

`<html data-theme="light|dark">` 属性机制**原样沿用**——v4 的四条双主题契约
（组件只准引用语义层 / 语义名说角色不说颜色 / 新令牌必须两个主题都给值 /
只靠一个属性切换，不许组件里写第二个 `[data-theme]` 分支）v5 一条不改。

变的只是**语义层的取值本身**（tokens.css §B/§C 里的具体颜色/圆角/阴影数字），
以及"两个主题现在共用同一套圆角表和动效节奏"这一条新增的简化——v4 里
"圆角是主题的一部分"「两个主题各自的光效语言」这类章节在 v5 里不再需要,
因为两个主题除了颜色不再有任何结构性差异。

`index.html` 的内联主题脚本（首帧前置 `data-theme`，无 FOUC）、`src/theme.ts`
的三档主题偏好（浅/深/跟随系统）机制不变，v5 不涉及运行时逻辑改动，
纯粹是 CSS 取值层面的换皮。

---

## 6. 性能纪律（简化版，无 blur 后）

v4 §12 的三条硬规矩建立在"玻璃有代价"的前提上（`backdrop-filter` 逐层取样/
模糊/合成）。v5 全站不再有 `backdrop-filter`，这条前提不成立了，规矩简化成：

1. **同屏 `box-shadow` 数量不设硬上限**——五级 shadow token 都是廉价的
   ring + 投影组合，不像 blur 那样有取样成本。但仍然遵守"长列表行内用最低一级"
   的常识：消息气泡、任务卡、文件行这类几百个实例的场景，默认 `--shadow-hairline`
   就够，`--shadow-card` 留给真正需要"浮起来"的单个卡片。
2. **`prefers-reduced-motion` 依然要接**，但 v5 需要压制的动效只剩
   "入场淡入/上移"和"active 缩放"这两类瞬时反馈，不再有循环光效/星云/
   粒子系统需要额外 `display:none` 关闭——降级路径本身也变简单了。
3. **横向溢出的硬要求不变**（任何宽度下都不许破版），验证方法沿用 v4 §9 的脚本。

`@supports (backdrop-filter)` 的降级分支、`prefers-reduced-transparency` 的
玻璃退实心分支——**这两条在 v5 里整段删除**，因为没有玻璃可退了。

---

## 7. 中文文本纪律（v3 补录，v5 全文沿用）

**这一节和视觉皮肤无关，v4 DESIGN.md §14 的全部内容原样继续有效，不重复抄写。**
新写小容器时照 `apps/web/src/styles/DESIGN.md` 第 1046-1136 行的三条规矩过一遍：

1. 徽章 / chip / 短标签一律 `white-space: nowrap` + `flex-shrink: 0`。
2. 长文本容器一律裁切 + 提示（`text-overflow: ellipsis` + `min-width: 0` + `title` 属性）。
3. "定长标签 + 不定长文字"的 flex 行，同行挤压式或整行换行式二选一，不能什么都不设。

自查脚本见 DESIGN.md §14.4，v5 不需要改动这个脚本。

---

## 8. Phase 2 施工建议（草案，供主对话排期参考）

**动大刀的文件**（需要重写材质/圆角/阴影，不只是换令牌值）：
- `styles/glass.css` —— 整个文件的存在理由（三档玻璃应用层）在 v5 里消失，
  需要拆解重组成"实心表面 + shadow 分级"的应用层，可能改名或大幅精简。
- `styles/global.css` —— 环境场、按压激光线、边框通电、粒子层、自绘指针
  这几段可以整段删除；`.cm-pressable` 改成纯 `active:scale()`。
- `src/sendBurst.ts` + 相关 keyframes —— 发送粒子退场，整个文件可能不再需要。
- `tokens.css` —— 按 `tokens-v5-draft.css` 的映射整体改写取值，§B.4/§B.5（光效层/
  自绘指针）两段可以删除，§2.5 玻璃层改写成阴影分级。

**只换令牌值、结构不动的文件**：
- `styles/composer.css` `message.css` `taskCard.css` `sidebar.css`
  `panelKit.css` `admin.css` `searchPanel.css` `usage.css` 等——这些文件
  已经在正确地只引用语义层令牌（v4 的双主题契约保证了这一点），
  改完 `tokens.css` 之后大部分视觉应该会自动跟着换皮，只有硬编码了
  "仅下两角圆"或直接写了 `--glass-*`/`--shadow-ambient-*` 字面量的地方
  需要单独排查替换。
- `Icons.tsx` —— 描边宽度从 1.5 调到 beautifui 常见的 1.8-2.2（见 NOTES.md
  末尾的通用观察），是数值调整，不是结构重写。

**建议的验收方法**：按 `design/style-preview-v5.html` 双主题截图和
beautifui.dev 原站相邻对照，逐块确认"像"；再用 v4 §12.4 的自查脚本
（横向溢出检测）跑一遍，玻璃层数检测脚本可以删除（不再适用）。
