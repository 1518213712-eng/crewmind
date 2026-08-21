# Crewmind 设计规范 v6「hero 视频语言 + macOS 玻璃」

> **先读完这份，再动任何 CSS。**
>
> v6（`design/app-restyle-hero.html` v3.1 定稿）建立在 v5「干净的 AI
> 工作台」（beautifui.dev 语言：没有 blur、没有背景动画、没有发光）的
> 骨架之上，不是又一次转向——语义令牌架构、五级阴影、chip 语言、IM
> 拟真、中文文本纪律**一个字没动**。v6 换的是三件事：**画布**（从纯色
> 变成两个主题各自的常驻背景视频，同一张画的两次曝光）、**材质**
> （macOS 玻璃白名单从 3 处扩到 5 处，外加一整套零成本的假玻璃）、
> **配色的推导方式**（从设计师直接取值变成"从背景视频采样锚点推导，
> 唯一色源 `design/PALETTE.md`"）。完整的 v5.1→v6 变更速查见 §0.7。
>
> 视觉参照：`design/beautifului-ref/*.tsx`（v5 材质语言的原始取样，
> MIT License）+ `design/app-restyle-hero.html`（v6 v3.1 终稿，四视图
> ×双主题的最终形态，文件顶部注释与"配方卡"里有全部数值）。唯一色源：
> `design/PALETTE.md`。样板页：`design/style-preview-v5.html`（v5 材质
> 底子仍然成立）。
>
> **v4 起的两条纪律原样继承，一字不改**：IM 拟真（§6.0）、
> 中文文本纪律（§14）。v5 的材质骨架（双主题令牌架构、五级阴影、
> 原生控件清剿）v6 同样只改**取值与覆盖面**，架构层的四条双主题契约
> 不变，见 §2。
>
> ---
>
> ### 一句话记住这次换装
>
> **一台干净的 AI 工作台。** 高级感不再来自"这一处会发光"，而来自**克制**：
> 14px 的基准字号、6/8/14/999 四级圆角表、一致的 chip 语言、hover 时干脆
> 的底色切换和描边加深。判断一个组件对不对，问自己一句话就够：
> **它像不像一个每天开八小时、界面从不跟你抢注意力的浏览器标签页？**

---

## 0. 气质

**同一台设备，不再有"白天在灯下、晚上在暗处"的性格分裂。**

两个主题**只有颜色不同**：同样的圆角表、同样的阴影分级、同样的动效节奏、
同样的 chip 密度、同样的四形态主流、同样的强调色用量纪律。v4 里"两个主题
各自的光效 / 动效语言"整段作废——这是相对 v4 最大的一处简化。

三条 v4 铁律在 v5 里合并成一条：**不许有第二种"浮起来"的效果。**
整站只有 `--shadow-hairline`（描边）→ `--shadow-btn` → `--shadow-card` →
`--shadow-raised` → `--shadow-overlay` 这五级，级别越高浮层越靠前
（弹层/下拉/浮动工具条），不再区分"玻璃的浮起"和"暖褐 ambient 的浮起"——
它们是同一件事的深浅五档。

判断一个设计对不对，问自己三句：
**它像不像一个每天要用八小时的专业工具？**
**它有没有在用光讲故事？**（有 = 用力过猛，v5 不需要）
**它换到另一个主题还成立吗？**（不成立 = 你在组件里写死了颜色）

---

## 0.5 v4 → v5 变更速查

| 变了什么 | v4 | v5 |
|---|---|---|
| 主题结构 | 两个主题各自的光效/动效语言，结构同构但手感不同 | 两个主题**只有颜色不同**，圆角、阴影分级、动效时长完全一致 |
| 表面材质 | 三档玻璃（`--glass-1/2/3`，blur 8-28px） | **实心表面**，`--surface-raised` + `--shadow-card`，零 `backdrop-filter` |
| 阴影 | 暖褐色 ambient（浅色）/ 纯黑 ambient（深色），大扩散、零偏移 | 五级 `--shadow-hairline/-btn/-card/-raised/-overlay`，ring + 极轻投影，深浅两色反过来但形态一致 |
| 强调色 | `--color-clay` 陶土橙（`#d97757`/`#ff8a5f`），全站唯一彩色 | `--action-primary` 紫（`#7c3aed`/`#a78bfa`，"黑+紫"定版），并新增 green/orange/red 三支语义色（各带 tint 底，沿用 beautifui 原站浅/深值，不随强调色改变） |
| 圆角 | "圆角是主题的一部分"，浅色 4-6px、深色 12-22px（composer 胶囊化） | 两个主题共用同一张表：控件 6px、发送键/chip 8px、卡片 14px、pill 999px |
| 填充按钮圆角 | 仅下两角圆（v1 起的签名细节） | 四角同圆，跟随 `--radius-field` |
| 背景动效 | 浅色静态工程网格 + 刻度尺；深色 58s 星云光场 | **两个主题都没有背景动效**，画布就是纯色 |
| 交互反馈 | 浅色"按压激光线"、深色"边框通电斜光" | hover = 底色切换 + 阴影升一级；active = `scale(0.98)` 或 `translateY(1px)`；没有专属光效 |
| 指针/光标 | 双主题自绘 SVG 指针（协作光标风） | **退回系统指针**，只保留 `cursor: pointer` / `text` 这类标准 Web 惯例 |
| 签名时刻 | 发送=蓄能→迸发粒子；完成=光轨+光划对勾 | 保留"完成"的对勾动效（改无光效纯色 pop-in），发送的粒子迸发退场 |
| 字体 | 系统无衬线 `--font-sans`，15px 基准 | Inter 自托管，14px 基准；等宽从 SF Mono 优先改 JetBrains Mono 优先 |
| Chat 气泡 | agent 平铺无气泡，人类靠右圆角卡片 24px 圆角 | 结构不变（IM 拟真 §6.0 全文沿用），气泡圆角改用新表 |
| 登录页 | 双栏，左侧占 46% 宽的双主题主视觉（图版+视频+呼吸光晕） | 单栏居中卡片，`--surface-canvas` 纯色背景 + 一层铺满视口、压得很暗的背景视频/静态图（`.join-backdrop`），卡片本身完全不透明，素材加载与否不影响可读性 |

> **色相中途改过一次**：Phase 1 施工的第一版按 beautifui.dev 原站实测的蓝色
> （`#0285ff`/`#3d9aff`）定的强调色，落地过程中用户拍板改成"黑+紫"——
> 中性色阶（画布/卡片/发丝线/三级文字）全部换成带隐约淡紫灰调的版本，
> 强调色改成紫（`#7c3aed`/`#a78bfa`）。这不是走了弯路：beautifui.dev
> 本身的强调色是可换的，蓝只是取样时官网的默认值，紫是这次真正的产品
> 决定。本文档与 `tokens.css` 里只保留紫这个最终值，不再出现蓝色字面量。

---

## 0.6 v4→v5 退场清单

**这些一律不许再出现在新代码里**（v3/v4 的退场清单继续有效，这是新增的一批）：

| 退场的 | 原来在哪 | 为什么 |
|---|---|---|
| 星云光场 `--ambient-field`（深色 58s 循环） | `body::before` | 不符合"没有背景动画"的新铁律，见 §0 |
| 工程网格 + 刻度尺（浅色） | `body::before` / `.app-main::before` | 同上，画布必须是纯色。`--instrument-ruler-opacity` 已经两个主题都置 0，`layout.css` 那道 9px 刻度带因此自动隐形，不需要单独改那个文件 |
| 三档玻璃 `--glass-1/2/3-*` 与 `backdrop-filter` | 弹层、composer、面板 | 改实心表面 + shadow 分级，见 tokens.css §B.2/§C.2、glass.css |
| Clay 陶土强调色体系 | 全站唯一彩色 CTA | 改紫色 `--action-primary`（"黑+紫"定版），且不再是"唯一彩色"——新增 green/orange/red 语义色，见 §1 |
| 仅下两角圆的填充按钮 | 所有实心按钮 | beautifui 没有这个手法，四角统一圆角更"干净"，见 §4 |
| 自绘协作光标（双主题 SVG 指针） | `--cursor-arrow` / `--cursor-hand` | 退回系统指针，`global.css` 只保留 `cursor: pointer`/`text` 这类标准 Web 惯例 |
| 按压激光线 / 边框通电斜光 | `.cm-pressable`、`.cm-edge-charge`、glass.css 的"边框通电"分组 | 改纯色 `active:scale()`/`translateY()`，没有专属光效 |
| 发送迸发粒子（12 颗，`sendBurst.ts`） | composer 发送按钮 | 和"干净"气质冲突，退场；完成对勾动效保留但去掉发光。`sendBurst.ts` 本该整个删除，因为 `Composer.tsx`（不在这次施工范围内）仍在调用它，暂时降级成空函数，见文件内注释 |
| 暖褐色 ambient 阴影体系 | `--shadow-ambient-*` | 改五级 shadow token，旧名字保留但指向新值，组件残留引用自动换皮 |
| 登录页双栏主视觉（图版/呼吸光晕/氛围视频） | `JoinPage.tsx` 左半幅 | 单栏居中卡片，v5 不需要为登录页单独维护一套双主题美术资产 |

**保留、且原样沿用的**（避免施工时误删）：

- **语义令牌架构本身**（§A/§B/§C/§D 分段、`data-theme` 属性机制、"组件只准引用语义层"的契约）—— v5 只换取值，不动骨架。
- **chip 语言**（`.cm-chip` 系工具类的角色定位：行内小控件、不加阴影只加 ring）—— 圆角与内距数值换新表，语言不变。
- **中文文本纪律 §14 全文**——与视觉皮肤无关，逐字沿用。
- **IM 拟真四形态**（§6.0 主流四形态白名单：人的消息/agent 的消息/文件消息/系统小字）——群聊拟真的产品决策不因换皮改变。
- **性能纪律的骨架**（§12 三条硬规矩的结构），内容因为不再有 blur 而大幅简化。

---

## 0.7 v5.1 → v6 变更速查 + 退役对照表

> v6（`design/app-restyle-hero.html` v3.1 定稿 + `design/PALETTE.md`
> 唯一色源，2026-08 施工）不是又一次转向——v5.1"实心表面 + 五级阴影
> + 少数功能层玻璃"的骨架原样保留，v6 换的是**画布本身**（从纯色变成
> 常驻背景视频）、**玻璃的覆盖面**（白名单从 3 处扩到 5 处，外加一整套
> 零成本的假玻璃）、**配色的推导方式**（从"设计师取值"变成"从背景视频
> 采样锚点推导，唯一色源 PALETTE.md"），以及**限定范围的点阵字**。
> "组件只准引用语义层""没有第二种材质语言""白名单之外为零"这些铁律
> 一个字没动。

| 项目 | v5.1（before） | v6（after） |
|---|---|---|
| 工作画布 | 纯色 `--surface-canvas`（`#131118`/`#fbfafc`），零背景动效 | **双主题常驻视频**（深 `hero.mp4` 应用专用编码 opacity .42、浅 `crewmind-bg-light-v1.mp4` 专属转译 opacity .9）+ 面纱压平正文区，见 §15.7 |
| 深色画布 | `#131118` | `#050506`（更贴 hero 沙丘锚，三级字 AA 从 4.72:1 提到 5.73:1） |
| 浅色画布 | `#fbfafc`（冷紫白） | `#faf7f0`（暖象牙，贴浅色背景视频天空锚） |
| 强调色 | 紫 `#7c3aed`/`#a78bfa` 一支包办 | 拆两支且降饱和（soft 档）：紫 `--action-primary`（`#665f80`/`#b3a3d6`）只给主按钮；粉 `--state-running`（`#856070`/`#cfa6b6`）只给"运行中/活着" |
| hairline | 纯白/纯黑 alpha 家族（不透明中性色） | 带色相的 alpha（浅 `rgba(44,32,26,·)`、深 `rgba(179,163,214,·)`），alpha 档位数值不变，只换色相 |
| 语义色（绿/橙/红） | beautifui 原站高饱和取值，不随强调色改变 | 收紧饱和度贴 soft 档（深严格封顶 S≤38，浅 AA 优先取 S≈32 折中），见 §2.2.1 |
| 玻璃白名单 | 3 处（composer / 页眉滚动态 / 浮层菜单） | **5 处**：新增侧栏（常驻）、页眉从"滚动态"改常驻，composer/浮层菜单不变 |
| `backdrop-filter` 预算 | 同屏 ≤3 | 同屏 **≤4**（§12.1/§15.1/§15.7） |
| 玻璃配方 | `blur(20px) saturate(180%)`，1px 描边 | `blur(30px) saturate(190%)`，**.5px** 发丝边（macOS 的边就是半像素）+ 内高光 + 落影，配方值直给不再借用五级阴影表 |
| 表面材质 | 实心 `--surface-*` + 五级阴影；玻璃只限白名单 | 新增**假玻璃**（`--mfaux-*`/`.mat-faux`）：同事栏/审批卡/终端块/diff 卡/文件卡/工具 chip，半透明底+噪点+边光+内高光，零 blur，不占预算 |
| 聊天背景板 | `ChatBackdrop.tsx`：per-room 挂载，壁纸视频 + 涂鸦底纹 | `AppBackdrop.tsx`：app 外壳级别常驻挂载，涂鸦底纹**退场**，换成全站视频 + 面纱 |
| 空态 | 独立氛围视频（`workspaceAmbient`） | 不再单独铺素材——空态就是把外壳背景视频的面纱撤到最薄（`opacity:.28`），直接露原片；`workspaceAmbient` 在 app 内的调用点已删除（避免同屏两段视频） |
| 字体 | Inter 全包，`--font-serif` 已退役 | Inter 仍是正文/UI 唯一字体；新增**点阵字** `--font-pixel`，限定给数字/英文/固定可枚举标签（§3.2），中文与动态文案不受影响 |
| 色源 | 设计师直接给十六进制值 | **唯一色源 `design/PALETTE.md`**：所有颜色从背景视频采样锚点推导，两端（web/app）共用同一张表 |

**v6 退役、整段删除或不再调用的**：

| 退役的 | 原来在哪 | 去向 |
|---|---|---|
| `ChatBackdrop.tsx` | 组件文件 | 更名重构为 `AppBackdrop.tsx`，挂载点从"per-room"提到"app 外壳级别常驻" |
| 涂鸦底纹（舵轮/气泡/齿轮/文件四枚简笔 SVG pattern） | `room.css` `.chat-backdrop-doodle`、`tokens.css` `--doodle-*` | 整段删除，v6 稿子里没有对应元素，视频本身就是氛围 |
| `MOTION_TABLE.chatWallpaper` | `avatars.ts` | 换成 `MOTION_TABLE.appBg`，指向新的 `app-bg-{light,dark}.mp4` |
| `--chat-wallpaper-opacity` | `tokens.css` §B.5/§C.5 | 删除，壁纸透明度改由 `.app-bg-video` 的 opacity 直给（.42/.9） |
| 工作台空态的 `workspaceAmbient` 视频调用 | `MainLayout.tsx` 空态分支 | 移除对 `<AmbientVideo>` 的调用，改回静态插画——同屏不能有两段视频，位置让给了全站背景视频 |
| `.room-header-glass` 的"有没有玻璃"语义 | `room.css` | 玻璃改常驻后，这个 class 只保留"是否叠加落影"的语义，链路代码没变，视觉意义变了 |

**未落地、诚实记录**：设计稿的白名单第 6 处"手机底部标签栏"没有对应
组件可挂——本仓库的移动导航是页面栈（列表页 ⟷ 聊天页），不是字面意义
的底部 tab bar，见 §15.1 施工记录。真出现 tab bar 需求时直接复用现成的
`--mglass-*` 配方即可。

---

## 1. 铁律（v5 修订版）

违反其中任何一条都会破坏整套设计：

1. **阴影只有五级，一律来自 `--shadow-hairline/-btn/-card/-raised/-overlay`。**
   每一级都是"ring(描边) + 极轻投影"的组合，投影不再承担"发光"的叙事，
   只负责告诉眼睛"这块东西在另一块之上"。
   - **禁止自己拼阴影**（`box-shadow: 0 4px 8px rgba(...)` 这类字面量）。见到一次就是 bug。
   - **纸面上的普通卡片默认用 `--shadow-hairline`**：长列表的行（消息、任务卡、文件行）
     一律最低一级，`--shadow-card` 留给真正需要"浮起来"的单个卡片。
   - 旧的 `--shadow-sm/md/lg` 仍然是 `none`，`--shadow-ambient-*` 系保留但指向新的五级值，
     新代码不要引用它们，直接用 `--shadow-*` 五级名字。
2. **禁止彩色水洗背景、纯白 `#fff` 之外的额外冷灰、任何渐变发光。**
   v5 全站**没有 blur、没有背景动画、没有发光**。渐变只剩一种合法身份：
   **功能性遮罩**（skeleton shimmer、粘顶蒙版、composer 上沿的渐隐带，如果还在用）。
   判据：它是在**遮**什么，还是在**装饰**？不是遮就不许有渐变。
3. **强调色纪律**：`--action-primary`（紫）是全站**最重要的**彩色，
   只给"必须行动"的唯一主按钮；但 v5 新增了 green/orange/red 三支**语义色**
   （`--color-green/-orange/-red` + 各自的 `-tint` 底），用于状态提示
   （完成=绿、警示=橙、错误=红），**不算破坏"强调色只给主按钮"这条**——
   语义色的"彩"是在说状态，不是在抢注意力，图标/hover/边框/装饰这类地方
   仍然不许用 `--action-primary`。
4. **表面材质只有一种：实心 `--surface-*` + 五级阴影**，不许在组件里手搓
   半透明背景或 `backdrop-filter`。唯一例外是 v5.1 的 Liquid Glass 层
   （§15）：**移动端与桌面端各自一张白名单、同屏预算各 ≤3 层**（移动首发
   于 ≤640px，桌面按 preview-v5.1-glass.html 变体 A 扩展），验收方法见
   §15.5。不要把 §15 的例外误读成这条铁律松动了——白名单之外零容忍，
   内容层（列表行/消息气泡/卡片/侧栏/同事栏）在任何宽度下都不许碰玻璃。
5. **性能纪律是硬要求**，不是建议。见 §12。
6. **组件里不许出现颜色字面量，也不许出现 `[data-theme]` 分支。**
   前者等于把浅色写死进组件；后者说明你缺一个令牌，去 tokens.css 补。
7. **圆角与动效节奏两个主题完全一致**，不再"是主题的一部分"。见 §4 / §7。

### 强调色目前的合法用途（用量纪律不变）

| 位置 | 理由 |
|---|---|
| 登录页「登录 / 注册」按钮 | 该页唯一主行动 |
| Composer 发送按钮 | 聊天区唯一主行动 |
| 侧栏「有人 @ 你」徽章 | 唯一需要打断人的通知 |
| WebSocket 重连中的状态点 | 连接断了，人需要知道 |

一个面板里**最多一个**强调色主按钮。其余按钮用描边或墨色实心。
"完成/警示/错误"这类状态提示改用 `--color-green/-orange/-red`，不占强调色的名额。

---

## 2. 令牌用法（`tokens.css`）—— 双主题契约

### 2.0 文件结构与**唯一**的契约

`tokens.css` 分四段，顺序有意义：

```
§A  与主题无关   字体、字号、圆角表、动效节奏、间距、层级、布局尺寸、chip 密度
§B  :root / [data-theme='light']   浅色的语义层取值
§C  [data-theme='dark']            深色的语义层取值
§D  兼容别名（指向语义层，所以两个主题自动同时生效）
```

**双主题令牌契约（四条，违反其中任何一条都会在另一个主题里翻车，v4 起不变）：**

1. **组件只准引用语义层。**
   `--surface-*` / `--ink-*` / `--rule-*` / `--action-*` / `--state-*` /
   `--radius-*` / `--shadow-*` / `--dur-*` / `--ease-*`。
2. **语义名说的是角色，不是颜色。**
   `--surface-raised` 在浅色是"更亮的一档"，在深色是"比画布亮一档"的面——
   角色一致，取值相反。
3. **新增语义令牌必须同时在 §B 与 §C 给值。**
   只在一处定义的令牌会在另一个主题里静默继承上一档，是最难查的一类 bug。
4. **主题只靠 `<html data-theme>` 一个属性。**
   由 `index.html` 的内联脚本在首帧前置好（无 FOUC），运行时由 `src/theme.ts` 改。
   **不许出现第二个 `[data-theme]` 分支**——如果你在组件 CSS 里写了
   `[data-theme='dark'] .foo { … }`，那说明缺一个令牌，去 tokens.css 补。

### 2.1 原语层 —— v5 大幅精简

v4 有一整条 `--color-n1…n9` 明度阶梯 + `--color-d0…d5` 深色专属原语，
每个语义令牌都要"从阶梯上取一档"。v5 **不再走这条阶梯**——语义层直接给
十六进制值（贴近 beautifui 的取值方式），"这个颜色从哪来"一眼可查，
tokens.css 的注释里标着 `[beautifui:实测]` 还是 `[beautifui:近似]`。

`§A.9` 只保留了极少数**仍被组件直接引用**（而不是走语义层）的旧原语：

- `--color-accent` / `-deep` / `-lit` / `-lit-deep`：`modelPicker.css` 直接引用它，换成 v5 的紫色强调。
- `--glow-warm-rgb` / `--glow-accent-rgb`：`composer.css` / `taskCard.css` 里还有几处直接拼 `rgba(var(--glow-*-rgb), α)` 的地方（v4 的"光效层"遗留），v5 把这两个 rgb 三元组换算成新配色，视觉上不再突兀，但**这几处残留代码本身还没有清理**——见 §8 Phase 2 施工建议。

新代码**不要**引用这一节，直接用语义层。

### 2.2 语义层 —— **组件应该只引用这一层**

```
--surface-canvas / -raised / -feature / -sunken / -inverted / -band / -band-hover / -field
--rule-hairline / -strong / -inverted / -band
--ink-primary / -secondary / -tertiary / -inverted / -on-clay / -on-band / -on-band-dim
--action-primary / -primary-hover / -solid / -solid-hover
--state-running / -done / -error / -idle （各带 -surface 变体）
--state-hover / -hover-2   v5 新增，见下
--color-green / -orange / -red （各带 -tint）  v5 新增，见下
--accent-tint  v5 新增
--tooltip-surface / -ink  v5 新增
--scrollbar-thumb / -thumb-hover
```

四处 v5 新增，都值得单独说：

- **`--state-hover` / `--state-hover-2`**：v4 长期用 `--surface-sunken`
  兼职"hover 底"，但"下陷"（输入槽）和"悬停"（行 / 按钮）其实是两种不同
  强度的底色。v5 把它们分开——按钮 / 行 hover 用 `--state-hover`，
  已选中行的 hover 用更深一档的 `--state-hover-2`。
- **`--surface-field`**：表单字段（输入框 / textarea / select）的专属底色，
  比 `--surface-raised`（卡片面）再深半档、比 `--surface-sunken`（下陷槽）
  浅半档——beautifui 站点把"卡片"和"表单控件"分成两个不同明度的台阶，
  v4 一直用同一档 `--surface-raised` 兼职两者，v5 补上这条区分。
- **`--color-green` / `-orange` / `-red`（各配 `-tint`）**：beautifui 的
  语义色三件套模式（`bg-X` / `bg-X-tint` / `text-X`）。v4 用中性灰表示
  "完成"、用加深的陶土表示"错误"，v5 改成独立的语义色相——
  这是唯一一处"强调色不再是全站唯一彩色"的地方，见 §1 的说明。
- **`--tooltip-surface` / `-ink`**：beautifui 的 tooltip 是全站唯一
  "永远反色"的浮层，不随主题切换（浅色模式下 tooltip 也是深底浅字）。
  v4 没有这个概念（浅色 tooltip 借用的是 `--surface-inverted`，行为接近
  但没有独立命名）。

### 2.2.1 配色实际取值（v6「hero 视频语言」，定版）

> **唯一色源是 [`design/PALETTE.md`](../../../../design/PALETTE.md)。**
> 两个主题的画布、玻璃、hairline、强调色全部从背景视频（深色
> `hero.mp4` / 浅色 `crewmind-bg-light-v1.mp4`）的采样锚点推导，不许
> 各自另行取色。这里的表是 PALETTE.md 推导结果并入 tokens.css 后的
> **落地值存档**——改配色先改 PALETTE.md 的采样锚点，再回来同步这张表，
> 顺序反过来就是各端漂移的开始。

v5.1 → v6 的核心变化：画布压黑/转暖、强调色拆成"紫=行动/粉=活着"两支
且大幅降饱和（soft 档）、hairline 从纯白/纯黑 alpha 换成带色相的 alpha。

| 令牌 | 浅色 | 深色 |
|---|---|---|
| `--surface-canvas` | `#faf7f0`（暖象牙，原 `#fbfafc` 冷紫白） | `#050506`（原 `#131118`，更贴 hero 沙丘锚 `#000000`） |
| `--surface-feature` | `#f3ecf1` | `#100e15` |
| `--surface-raised` | `#fffdf8` | `#171420` |
| `--surface-sunken` / `-band` | `#f5f1ea` | `#100e15` |
| `--surface-field` | `#f2ece4` | `#211d2c` |
| `--state-hover` | `#f4efe6` | `#211d2c` |
| `--state-hover-2` | `#ece4de` | `#2a2536` |
| `--ink-primary` | `#1c1726` | `#f4f2f7` |
| `--ink-secondary` | `#5f5970` | `#a8a2b4` |
| `--ink-tertiary` | `#6b6579` | `#8b8598` |
| `--rule-hairline` | `rgba(44,32,26,.07)` | `rgba(179,163,214,.06)` |
| `--rule-strong` | `rgba(44,32,26,.18)` | `rgba(179,163,214,.17)` |
| `--action-primary`（紫＝行动） | `#665f80`（原 `#7c3aed`） | `#b3a3d6`（原 `#a78bfa`） |
| `--action-primary-hover` | `#575070` | `#c4b7e2` |
| `--state-running`（粉＝活着，v6 新拆出，不再走 `--action-primary`） | `#856070` | `#cfa6b6` |
| `--accent-tint` | `rgba(102,95,128,.10)` | `rgba(179,163,214,.14)` |

**hairline 从"不透明中性色"改成"半透明带色相"**——v5.1 是纯白/纯黑家族
的实心 hex，v6 是同一组 alpha 档位（浅 `.07`/`.18`，深 `.06`/`.17`，**数值
一个没动**）换算成 rgba：浅色锚点是暖黑 `#2c1a1a`（PALETTE.md 转暖表），
深色锚点是天空灰紫 `#8681a6`（提亮到 `179,163,214`）。纯白/纯黑的线压在
新画布上会发冷/发青，带色相的线才跟背景视频同族。

绿/橙/红三支语义色**不从视频推导**，但 v6 收紧了饱和度：深色严格封顶到
soft 紫的 S≤38（`#4dab74`/`#c09572`/`#c78385`，AA 7.17/7.55/6.80）；浅色
若同样封顶到 soft 粉的 S≤16 会让橙/红跌破 AA 且三色糊成一坨，所以浅色
取 S≈32 折中（`#3d7554`/`#8f694a`/`#aa5a5d`，AA 5.07/4.58/4.53）——AA 优先
于封顶，PALETTE.md 有完整推导记录。

**AA 校验（三级文字，验收硬指标 ≥4.5:1）**：

- 浅色 `#6b6579` 对 `#faf7f0`：**5.15:1**（过 AA，比 v5.1 的 5.30:1 略降但仍过关）
- 深色 `#8b8598` 对 `#050506`：**5.73:1**（过 AA，画布压黑后比 v5.1 的
  4.72:1 更宽裕——这是 v6 把画布从 `#131118` 压到 `#050506` 顺带换来的）

装饰性的三级字（图标、状态点、`--state-idle`）直接复用 `--ink-tertiary`，
沿用 v5.1 起的做法不再单独分档。

### 2.3 ⚠️ 最容易踩的坑：底色换了、字色没跟着换

`.ac-segment-btn-active` 这类"底色 + 反色字"的组合，如果底色只在
`glass.css`（现在是纯色 surface 应用层）换了值、字色的语义令牌却没跟着核对，
就会出现"字被底色吃掉"（近白字压在近白底上）或"黑块浮在黑底上"这类事故——
这正是 v4 用量页 bug 的教训，v5 材质换血后**同样的坑还在**，只是从
"玻璃档位没对齐"变成"实色档位没对齐"。

**规矩不变**：一个状态的底色与描边只在 `glass.css` 里写一次，组件 CSS
不许再写第二套；组件 CSS 只管字色、字重、排版。验收时逐个状态过一遍
"这个底色配哪个 `--ink-*`，两个主题下都够不够对比"。

### 2.4 五级阴影 —— 取代暖褐 ambient

```
--shadow-hairline   0 0 0 1px var(--rule-hairline)                          描边，贴纸面的默认态
--shadow-btn         + 极轻投影                                              按钮 / chip 静止态
--shadow-card        + 略强投影                                              卡片 / 面板
--shadow-raised      + 更强投影，ring 换成 --rule-strong                     下拉菜单、悬浮侧栏、hover 态
--shadow-overlay     + 最强投影                                              模态框、浮动工具条
```

每一级都是"ring + 投影"的组合，**投影本身不再承担"发光"的叙事**，只负责
告诉眼睛"这块东西在另一块之上"。深色主题的投影颜色从暖褐/纯黑改成纯黑
（透明度更高一点，因为深底上需要更强的对比才能看出层次）。

旧的 `--shadow-ambient-sm/md/lg/hover` 与 `--shadow-clay-ambient` /
`--shadow-inset-slot` 仍然定义着，**指向对应的新五级值**——这是给还没
来得及改用新名字的组件文件（见 §8 Phase 2 清单）留的兼容层，新代码
一律直接用 `--shadow-*` 五级名字，不要引用旧的 `-ambient-` 系列。

### 2.5 [退役] 玻璃层与光效层

v4 的 `--glass-1/2/3-bg/-blur/-border/-highlight` 与整套光效层
（`--glow-*` / `--sheen-*` / `--press-*` / `--edge-charge*` /
`--ambient-field` / `--ambient-drift` / `--instrument-ruler-opacity` /
`--cursor-arrow` / `--cursor-hand`）在 v5 里**全部退役**：保留定义、
清空取值或指向纯色，组件里任何残留引用都会安静地"什么也不画"，
而不是编译报错——这是清场期的安全网。

`--glass-N-bg` 现在等于 `var(--surface-raised)`，`--glass-N-blur`
等于 `none`，组件残留的 `background: var(--glass-2-bg)` 会自动变成
一块不透明表面；`background-color` 之外的 `backdrop-filter: var(--glass-N-blur)`
会自动变成 `backdrop-filter: none`。**这不是让你可以继续写 `--glass-*`**——
新代码一律直接用 `--surface-raised` + `--shadow-card`，旧引用等施工排期
到了再逐个替换。

一个实现细节值得记住：`--glass-highlight` / `-soft` / `--glass-clay-ring`
这几个令牌在残留代码里几乎都出现在 `box-shadow` 的逗号列表里
（如 `box-shadow: var(--ring), var(--glass-highlight-soft)`）。CSS 的
`box-shadow` **不允许**把字面量 `none` 和真实阴影混在同一个逗号列表——
混了会导致**整条声明失效**，连同它前面那个还有用的 `ring` 一起消失。
所以 tokens.css 里这几个令牌退役时用的是`0 0 0 0 transparent`
（合法、但视觉上不产生任何效果），而不是 `none`。新增任何"退役但要防炸"
的阴影类令牌时照抄这个手法。

---

## 3. 字体 —— Inter 自托管 + JetBrains Mono + v6 点阵字

v4 是系统无衬线 `--font-sans`；v5 换成自托管的 Inter（变量字体）+
JetBrains Mono（等宽），不接 Google Fonts / 任何字体 CDN，铁律不变。

| 场景 | 字体 | 尺寸 |
|---|---|---|
| 正文与标题 | `--font-sans` | `--text-body` 14px / `--text-body-sm` 13px |
| 大标题（空态、登录页） | `--font-sans` | `--text-display` 24px |
| 房间名 | `--font-sans` | `--text-title` 21px |
| 小节标题 | `--font-sans` | `--text-subtitle` 16px（沿用 v4，站点没有单独对应尺寸） |
| UI chrome / chip | `--font-sans` | `--ui-lg` 14 / `--ui-md` 13 / `--ui-sm` 12.5 / `--ui-xs` 11 |
| 代码、命令、路径、diff、终端输出 | `--font-mono` | `--ui-sm` |
| **数字 / 英文 / 固定可枚举标签**（v6 新增，见 §3.2） | `--font-pixel` | 跟随所在场景原字号 |

尺度整体比 v4 又收了一档（正文 15→14），贴近 beautifui 的信息密度。

`--font-serif` 仍定义在 tokens.css 里，**继续零引用**，只作为衬线退场
的记录保留——v5 更没有理由把它请回来。

### 3.2 v6 点阵字（`--font-pixel`）—— 范围限定，不是全站换字

`--font-pixel: 'BubbledotICG-FinePos', 'Geist Pixel Circle', ui-monospace,
monospace`（tokens.css §A.1），字体文件复用落地页已经在用的两份
（`public/landing/fonts/{BubbledotICG-FinePos,GeistPixel-Circle}.woff2`，
`@font-face` 在 `global.css`，**不复制文件**、直接引用同一个 URL）。
`BubbledotICG-FinePos` 许可来源不明（见同目录 `LICENSE-PENDING.md`），
字体栈第二位是 OFL 的 `Geist Pixel Circle`，随时能顶上——这条遗留问题
沿用自落地页，本轮没有解决，只是没有让它变得更严重（没有新增第三处
引用不明许可的字体）。

**范围限定**（这是 v6 点阵字唯一的使用纪律）：只给**数字 / 英文 / 固定
可枚举标签**用——时间戳、计时、计数、用量百分比、CREWMIND 品牌小标。
**中文与动态文案一律 `--font-sans`，不接点阵字**——房间名、人名、消息
正文这些内容用户可以改成任何语言/任何长度，点阵字的中文子集（落地页的
`Crewmind Pixel CN`）**没有**接进 app 侧，接了就会在动态内容命中中文时
出现"半句点阵半句 Inter"的割裂。落地文件（详见对应 CSS 注释）：

- CREWMIND 小标：`join.css` `.join-mark`（登录页）、`mobileShell.css`
  `.mk-list-title`（手机列表页大标题）
- 计时：`colleagueRail.css` `.cr-item-clock`、`message.css`
  `.timeline-typing-clock`
- 时间戳：`fileMessage.css` `.fm-time`、`roomArchive.css` `.ra-row-time`、
  `sidebar.css` `.sidebar-room-time`、`colleagueProfile.css`
  `.cp-task-time`、`timelineEvents.css` `.fe-time`/`.fe-size`
- 计数：`sidebar.css` `.sidebar-folder-count`
- 用量：`usage.css` `.ac-quota-window-pct`/`.ac-quota-balance-amount`

点阵字只有一档字重（400），**所有引用处显式 `font-weight: 400`**——
合成粗体在点阵字形上会糊成一团，这是唯一容易踩的坑。代码/路径/diff/
终端输出继续走 `--font-mono`，v6 没有把整个等宽家族批量换成点阵。

### 3.1 npm 包与实际接线

```
@fontsource-variable/inter        变量字体，覆盖 100-900 全字重，
                                   只用 400/500/600 三档；latin 子集
                                   按 unicode-range 懒加载
@fontsource/jetbrains-mono        静态字重，只装 400（正文等宽）与
                                   500（强调等宽，如高亮的文件名）两档
```

引入方式：`global.css` 顶端三条 `@import`（`@import` 必须在文件最前面）：

```css
@import '@fontsource-variable/inter/wght.css';
@import '@fontsource/jetbrains-mono/400.css';
@import '@fontsource/jetbrains-mono/500.css';
```

**一个容易踩的坑**：`@fontsource-variable/inter` 实际注册的字体族名是
`'Inter Variable'`，**不是** `'Inter'`。`--font-sans` 因此把它放在字体栈
最前面（`'Inter Variable', 'Inter', system-ui, …`），`'Inter'` 留着当
系统装了同名字体时的兜底,不依赖它生效。

两套字体都不覆盖 CJK：中文仍然落到 `--font-sans` 里排在后面的系统中文
字体（`PingFang SC` / `Microsoft YaHei`），这正是把 Inter/JetBrains Mono
摆在字体栈最前面、而不是替换掉后面那串系统字体的原因——纯英文/数字场景
用自托管字体，中文场景自动透到系统字体，两者互不打架。

无衬线全大写小标签统一用 `.cm-label`（不变）。

---

## 4. 形状 —— 6 / 8 / 14 / 999，两个主题共用同一张表

v4"圆角是主题的一部分"（浅色 4-6px、深色 12-22px 胶囊化）在 v5 里废除。
19 个 beautifui 组件源码实测下来，圆角只有四档，两个主题共用：

| 元素 | 令牌 | v5 取值 | v4 取值（对比） |
|---|---|---|---|
| 控件（按钮/输入框/下拉行） | `--radius-outline-btn` / `--radius-field` | **6px** | 浅 5-6px / 深 10px |
| 发送键（次级方形控件） | `--radius-send` | **8px** | 浅 4px 方 / 深 999px 圆 |
| 卡片 / 面板 / 弹层 | `--radius-card` | **14px** | 浅 6px / 深 12px |
| composer | `--radius-composer` | **14px** | 浅 8px / 深 22px 胶囊 |
| chip | `--radius-chip` / `-sm` | **8 / 6px** | 浅 4/3px / 深 8/6px |
| 小内嵌块（勾选框等） | `--radius-sm` | 6px | 浅 4px / 深 6px |
| 填充按钮 | `--radius-fill-btn` | `var(--radius-field)`（四角同圆） | `0 0 5px 5px` / `0 0 8px 8px`（仅下两角） |
| 徽标 | `--radius-badge` | 0px（直角） | 0px |
| 头像等真圆形 | `--radius-pill` | 999px | 999px（不变） |

**填充按钮不再只圆下两角**——这是相对 v4 视觉辨识度改动最大的一处细节。
v4 的非对称写法 `border-radius: 0 0 Xpx Xpx` 在组件 CSS 里如果还有残留，
迁移时要显式删掉，改用 `var(--radius-fill-btn)`（现在等同四角同圆）。

### 按钮三档（v5 材质）

```css
/* 主行动（一个界面最多一个）—— 实色强调 */
border-radius: var(--radius-fill-btn);
background: var(--action-primary); color: var(--ink-on-clay);
box-shadow: var(--shadow-btn);

/* 次级实心（删除确认、线程发送这类"重要但不是主角"）*/
border-radius: var(--radius-fill-btn);
background: var(--action-solid); color: var(--ink-inverted);
box-shadow: var(--shadow-btn);

/* 描边（绝大多数按钮）*/
border-radius: var(--radius-outline-btn);
background: var(--surface-raised);
box-shadow: var(--shadow-btn);
color: var(--ink-secondary);
```

三档统一的手感：
- `:hover` → `box-shadow` 升一级到 `--shadow-raised`，底色切到 `--state-hover`，
  有位移语言的按钮再加 `transform: translateY(-1px)`（**微抬**）；
- `:active` → `box-shadow` 收回 `--shadow-hairline`，`translateY(1px)`（**沉回原位**）；
- 没有位移语言的小控件（图标按钮、chip、页签）用 `scale(var(--press-scale))`
  （0.98）代替 translateY，见 §7.1。
- **hover 时绝不改变尺寸**。控件一 hover 就变大是廉价感的头号来源。

全站按钮的材质集中写在 **`styles/glass.css`**（v5 起这个文件的角色是
"实心表面 + 五级阴影应用层"，名字暂时没改，见 §8），不在各自的组件 CSS
里。新增按钮时把类名加进那个文件对应的分组。

---

## 4.5 交互质感 —— chip 语言与"脆"的手感

### 4.5.1 描边一律用 1px ring，不用 border（v2 起不变）

```css
box-shadow: var(--ring-hairline);  /* 或 --ring / --ring-ink / --ring-clay */
```

ring 画在盒子外沿，**不占布局、不参与 border-radius 的内外圈计算**，
边缘更利落。四档 ring：`--ring-hairline`（最淡）→ `--ring` →
`--ring-ink`（选中态）→ `--ring-clay`（只给强调色的确认反馈）。

### 4.5.2 chip：行内小控件的统一语言

工具类 `.cm-chip`（+ `.cm-chip-sm` `.cm-chip-pill` `.cm-chip-on` `.cm-chip-mono`）。

| | 值 |
|---|---|
| 圆角 | `--radius-chip` 8px；筛选 / 切换用 `--radius-pill` 胶囊 |
| 内距 | `--chip-pad-y/x` 2/6px；小一档 1/4px |
| 字号 | `--ui-sm` 12.5px；小一档 `--ui-xs` 11px |
| 描边 | **只用 ring，不加阴影** |

**为什么 chip 不许有阴影**：行内 chip 可能一屏几十个，阴影既贵又脏。
需要"浮起来"的东西，说明它不该是 chip。

用在：任务卡的工具调用、文件的体积/版本小标、搜索筛选器、分区页签、
消息旁的「任务」章、扩展名标。

### 4.5.3 快一档的过渡

```
--ease-crisp: cubic-bezier(0.4, 0, 0.2, 1)
--dur-crisp: 120ms        颜色 / ring 的即时反馈
--dur-crisp-md: 160ms     底色 + 位移
```

**hover / active 用这一档**，比 §7 的页面级动效再快一档——按下要有
"啪"的即时感。**入场 / 展开 / 循环仍然用 `--ease-out` 与 130–260ms**。

hover 时 **底色微变与阴影升级同时发生**，不做先后。v5 两个主题共用同一套
时长，不再有"浅色 90ms snap / 深色 110ms crisp"两档分别取值。

---

## 5. 链接

**始终带下划线**（印刷惯例），不做 hover 才出现（不变）：

```css
text-decoration: underline;
text-decoration-thickness: 1px;
text-underline-offset: 0.18em;
text-decoration-color: var(--ink-tertiary);  /* hover 时变 --ink-primary */
```

`global.css` 里的 `a` 已经这么写了，行内链接按钮（如 `.join-link`）需要自己复制这套。

---

## 6. 组件形态规则

### 6.0 IM 拟真 —— 群聊就是群聊

> **这一节和视觉皮肤无关，v4 定的产品决策原样沿用，逐字未改。**

用户的原话：**"群聊要仿真成正常聊天软件（像飞书）——agent 就像一个个真实的人，
他们只能发消息和文件，我们也只能发消息和文件，要有活人感。"**

v1 的主流是一条**事件流看板**：任务卡、派单卡、工具 chip 轨迹、思考计秒、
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

排队 / 终止这类任务操作的入口在同事栏与同事档案，**不在主流放按钮，
也不在页眉放任务列表入口**。线程回复（在任务里追加指令）的入口跟着
过程浮层走。

#### 打字指示

等待反馈是 IM 的经典形态：**「小林正在输入…」**（`.timeline-typing`，
一个空气泡 + 三点脉动，缩进对齐到消息正文列）。

"思考中 / 处理中"两档带实时计秒**不在主流区分**——那是在报告一台机器
的内部阶段。真的群聊里你也不知道对面是在想还是在敲，你只知道
**他在回你**。细分阶段仍然看得到：同事栏里是具体状态，任务中心里是
完整过程（墨点、计秒、chip 流那些素材都搬进了过程视图，没浪费）。

多人并行时收敛：1 人报名字，2 人报两个名字，3 人以上报个数。

#### 边界

**这一整层重组只发生在表现层。** `buildTimeline` 仍然照旧产出任务分组，
store、协议、事件流一个字节都没动——`Timeline.tsx` 只是决定
"一个任务在群里该长什么样"，答案是：**只露出同事说的话和发的文件。**
`conflict_prompt` 的交互弹窗保留（那是功能，不是消息）。

---

### 6.1 聊天区

- **居中内容列**：消息流限宽 `--layout-reading-column`（47rem）居中于画布。
  `.timeline-column` 与 `.composer-column` 共用同一个宽度，两者必须对齐。
- **agent / 管家消息**：平铺在画布上，**无气泡框**。左侧 36px 圆形头像 +
  名字 + 正文。
- **人类消息**：`--surface-raised` + 发丝线 + 圆角卡片（圆角跟 `--radius-card` 走）。
  自己的靠右；**别人的靠左并带头像和名字** —— 群聊要分得清谁在说话，
  这一点压过"人类一律靠右"的原教旨。
- **系统消息**：居中、`--ui-sm`、无衬线、`--ink-tertiary`，不占视觉重量。
- **合并分组**：连续同发送者、间隔 ≤5 分钟的消息合并，首条带头像名字，
  后续只有正文（见 `Timeline.tsx` 的 `buildRows`）。
- **日期分隔线**：居中小字「今天 / 昨天 / 8月15日」，两侧发丝线，
  `position: sticky` 随滚动粘顶。

### 6.1.1 最终回复进群主流

**agent 的最终回复是同事在群里说话，不是任务卡的附属品。**

`utils/timeline.ts` 的分组规则：带 `threadId` 的消息里，
`kind === 'agent'` 的（= 每一轮的最终回复 / 汇报）**走群主流**，
`kind === 'user'` 的（= 人在这条线程里追加的指令）**留在任务卡内**。

汇报渲染成普通同事气泡，名字那一行旁边盖一枚 `.msg-task-stamp`「任务」章，
点它 → `scrollToTask()` → 广播 `crewmind:expand-task` 让那张卡展开并滚过去。

### 6.2 任务卡

- 可折叠。**进行中默认展开，完成 / 终止后自动收起为一行摘要**，
  失败保持展开（人多半要看为什么）。用户手动点过头部后以他的选择为准。
- 运行中：左侧 3px 竖条 `cm-breathe` 呼吸，颜色走 `--state-running`；
  再叠一道向下流过的光（`cm-pulse-travel`，v5 保留这个动效——它是"状态"
  而不是"背景装饰"，见 §7.0）。
- **工具调用是一条 chip 流**，不是一行一个。连续的 tool_use 并进
  `.task-step-chips`，每枚 chip 是「动词 + 对象」，点一下就地展开原始命令。
  `TOOL_VERB` / `describeTool` / `unwrapShell` 负责人话翻译，
  新增运行时工具往 `TOOL_VERB` 里加一行即可。
- 动作用无衬线（UI 语汇），对象用等宽（机器的东西），原始命令用等宽 + 面底。
- **文件产出行**：左边一张按扩展名映射的类型徽章（`<FileBadge>`），
  体积与版本是 `.cm-chip-sm`，下载成功放一次涟漪。
- 管家派单区块是**特写卡**（`--surface-feature` 底）。
  **分析依据不在这里** —— 它在「思考了 N 秒」的展开态里。

### 6.3 弹层 / 面板

统一形态（v5 材质）：

```css
.overlay {
  position: fixed; inset: 0;
  background: var(--color-overlay);
  /* 不再叠 blur——v5 全站零 backdrop-filter */
  z-index: var(--z-modal);
  animation: cm-fade-in var(--dur-normal) var(--ease-out) both;
}
.panel {
  background: var(--surface-raised);
  border: 1px solid var(--rule-strong);
  box-shadow: var(--shadow-overlay);
  border-radius: var(--radius-card);
  animation: cm-pop-in var(--dur-normal) var(--ease-out) both;
}
```

面板内部的分区一律用 `border-bottom: 1px solid var(--rule-hairline)`，
不要用不同底色划分区块（那会变成第四层表面）。

实际类名清单见 `styles/glass.css` 第一节——新面板加进那个选择器组即可。

### 6.4 工具托盘

`--surface-band`：**下陷的工具托盘**（比画布低一档的面 + 一条发丝线），
和输入槽同一种"陷下去"的语言，v5 沿用 v4 的机制，只是取值换新。
全站两处：侧栏底部 `.sidebar-tools`、后台导航底部 `.ac-nav-foot`。
带内文字用 `--ink-on-band` / `--ink-on-band-dim`，分隔用 `--rule-band`。
hover 用新增的 `--surface-band-hover`。

真正"反转"的东西只剩**小块浮层**（错误横幅、热力图 tooltip），
它们用 `--surface-inverted` + `--ink-inverted`，两个主题下都成立。

**验收清单里的一条**：换到深色逐屏扫一遍，**不许有黑块浮在黑底上，
也不许有白块浮在白底上**——v5 材质换血之后同样的坑还在，见 §2.3。

### 6.5 空状态

每个空状态配一张几何线条插画（见 `avatars.ts` 的 `artProps`）+ 大标题 +
一句说明。参考 `.app-empty`（layout.css）、`.timeline-empty`（message.css）、
`.sp-empty`（searchPanel.css）。

### 6.6 加载态

**用骨架屏，不要用"加载中…"文字。** `.cm-skeleton` 直接加在占位元素上即可：

```html
<span class="cm-skeleton" style="height:10px; width:60%"></span>
```

---

## 7. 动效清单

### 7.0 背景运动分级（v5 简化版 → v6 hero 视频语言推翻了第一条结论）

v4 有一张很长的"背景运动强度分级"表，核心矛盾是"浅色的静态网格 + 深色
的星云光场要不要动、动多少"。v5 直接消灭了这个矛盾——**两个主题的工作
画布都没有背景动效**。**v6 把这条结论推翻了**：两个主题的画布现在都是
常驻循环视频（`AppBackdrop.tsx`，§15.7「全站背景视频」），但"正文区不
被背景运动打扰"这条更底层的诉求**没有变**——只是从"画布干脆不动"改成
"画布在动，但正文区被面纱/scrim 压平、内容层保持不透明"，读者体感上仍
然是"文字区域是静的"，只是四周多了一层会呼吸的氛围。

推论（v6 更新）：

1. **`prefers-reduced-motion` 需要压制的动效**：入场淡入/上移、active
   缩放/位移的瞬时反馈——这两类不变；新增**背景视频本身**（`reduced-
   motion` 下 `AppBackdrop.tsx` 根本不渲染 `<video>`，退纯色画布），
   降级路径见 §15.7。
2. **状态指示动效**（运行中竖条呼吸、打字三点、重连点、骨架屏）不受这条
   约束——它们是**状态**，不是背景，继续保留（`cm-breathe` / `cm-pulse-dot`
   / `cm-shimmer` 等）。
3. **事件反馈**（active 缩放、入场淡入、下载完成涟漪）同样不受约束——
   它们是几百毫秒的一次性反馈。
4. **背景视频三处退役为一处常驻**：v5.1 的"氛围视频三处"例外（登录页、
   工作台主空态卡、后台概览横幅）在 v6 里被"画布本身就是视频"取代——
   工作台空态那处视频（`workspaceAmbient`）已删除，避免跟新的全站背景
   视频同屏出现两段（§12.1"同屏最多一段"硬规矩）；登录页
   （`login-ambient`）与后台概览横幅未在本轮改动范围（红线：不动
   apps/server、不碰后台专属素材），继续走原来的 `<AmbientVideo>` 纪律。
   "正文区零背景运动"这条判据的**兑现方式**变了（从"没有视频"变成
   "视频被面纱压平"），但判据本身没有变。

### 7.0.1 动效表

全部定义在 `global.css`，**组件不要各自再造 keyframes**（`taskCard.css`
的 `cm-expand` 是唯一例外——它是局部展开动画，定义在自己文件里）。
页面级动效 130–260ms、`--ease-out`；交互反馈 100–160ms、`--ease-crisp`（§4.5.3）；
循环类刻意慢，克制到几乎察觉不到。

| 名字 | 时长 | 用在哪 |
|---|---|---|
| `cm-enter-up` | `--dur-enter` 220ms | 消息 / 卡片入场（淡入 + 4px 上移，两个主题同一套节奏）。工具类 `.cm-enter` |
| `cm-pop-in` | `--dur-normal` 170ms | 面板 / 弹窗 / 下拉进场（淡入 + 2% 缩放） |
| `cm-fade-in` | `--dur-normal` | 遮罩层、等待指示行 |
| `cm-badge-in` | `--dur-slow` + `--ease-spring` | **只给未读徽章**弹入 |
| `cm-pulse-dot` | 1.25s 循环 | 三点脉动。工具类 `.cm-dots` |
| `cm-breathe` | 1.9s 循环 | 运行中任务卡竖条、重连中状态点 |
| `cm-shimmer` | 1.4s 循环 | 骨架屏。工具类 `.cm-skeleton` |
| `cm-send-confirm` | `--dur-slow` | 发送按钮点击确认（纯缩放，不涉及光/色） |
| `cm-ink-bloom` / `cm-ink-core` | 2.6s 循环 | 墨点晕开——「正在思考」。工具类 `.cm-ink` |
| `cm-sweep` | 2.2s 循环 | 「正在处理」的光扫过（`.task-phase-sweep`） |
| `cm-pulse-travel` | 3.2s 循环 | 运行中竖条上向下流过的光 |
| `cm-ripple-out` | 520ms | 下载完成的涟漪 |
| `cm-send-lift` | `--dur-slow` | 发送键图标沿发送方向轻推一下 |
| `cm-media-in` | `--dur-slow` | 图片淡入，避免首帧硬切 |
| `cm-lift-in` | `--dur-slow` | 通用的浮起入场 |
| `cm-tab-flash` | 320ms | 页签 / 分段切换的一次背景闪动。**v5 视觉上已停用**——`--sheen-line` 退役置零，动画结构还在，只是不再产生扫光 |
| `cm-check-pop` | 240ms | ★ 完成动效（v5 改版）：`.cm-light-check-path` 从缩放 0.5 弹到 1，无发光，取代 v4 的 `cm-check-draw`/`cm-check-glow` |
| `cm-login-fade-out` | 160ms | 登录过场（v5 简化版）：一层纯色淡出，取代 v4 500ms 的光环收拢 |

**过渡**（不是 keyframes）：

- composer / 输入框聚焦：边框加深 + `--glass-focus-ring`（实色 tint 环），`--transition-normal`
- 按钮 / chip hover：`--transition-crisp`；有位移语言的 `translateY(-1px)`/`translateY(1px)`，
  没有位移语言的 `scale(var(--press-scale))`
- 侧栏房间切换：选中竖线 `height 0 → 60%`，`var(--transition-normal)`
- 折叠箭头：`transform: rotate(90deg)`，`var(--transition-normal)`

`--ease-spring` 只允许用在未读徽章上。

### 7.1 按压反馈（v5：没有专属光效）

v4 有"按压激光线"（浅色）与"光斑 + 微沉"（深色）两套按主题分叉的机制，
靠 `.cm-pressable::before` 一个伪元素配合 `--press-*` 令牌切换视觉。
**v5 整段退役**：`.cm-pressable` 现在只剩

```css
.cm-pressable:active:not(:disabled) { transform: scale(var(--press-scale)); }
.cm-pressable-lift:active:not(:disabled) { transform: translateY(1px); }
```

`--press-scale` 两个主题统一 `0.98`。有位移语言的控件（描边/填充按钮）
继续用 hover 抬 1px / active 沉 1px 的翻译（见 §4），没有位移语言的
小控件（图标按钮、chip、页签、开关）用 `scale`。两者二选一，不叠加。

### 7.2 等待反馈 —— 打字指示

**主流里只有一种等待形态：「小林正在输入…」**（`.timeline-typing`）。
规范见 §6.0「打字指示」。

"思考中墨点 / 处理中扫光"两阶段与实时计秒不在主流出现，但没有被删除——
它们在任务中心的过程视图（`<TaskPhase>` / `<ThinkingTrace>`）里。

### 7.3 签名时刻（v5：只剩一个）

v4 做了两个签名时刻（发送=蓄能→迸发、完成=光轨+光划对勾）。v5 只留**一个**，
且换成无光效版本——两个签名时刻都在用"光"讲故事，和 v5 的新气质直接冲突，
"宁缺毋滥"这条判断标准这次指向"少做一个"而不是"做精两个"。

**任务完成 = 一枚纯色对勾的 pop-in。**

触发点不变：**汇报到达群里的那一刻**（带 `taskId` 的 agent 消息第一次
出现在主流里）。名字那行的对勾（`<IconLightCheck>` + `.cm-light-check-path`）
从 0.5 倍缩放弹到 1 倍，`stroke` 直接用 `--state-done`（v5 新增的绿色
语义色），**没有 `stroke-dasharray` 画出来的过程，也没有 `drop-shadow` 发光**。

判定沿用 v4 的幂等要求（`isFreshReport` in `ChatMessageBubble.tsx`）：
StrictMode 在开发下渲染两遍，消息流里任何一条变化都会让整列重渲染，
判定不幂等就会翻车——所以缓存的是**判定结果**而不是"见过没有"，
只缓存 `true`，按 30 秒懒清理。

**发送迸发（蓄能→冲击波→12 颗粒子）整个退场**，`sendBurst.ts` 降级成
空函数（文件本该整个删除，但 `Composer.tsx` 还在导入它，见文件内注释），
`composer.css` 里触发 `cm-send-charge`/`cm-send-burst`/`cm-send-kick` 的
地方现在是**空动画**（keyframes 已经从 global.css 删除，`animation-name`
指向不存在的名字不会报错，只是不再有任何视觉效果）——composer 团队接手
Phase 2 施工时需要给发送按钮补一个 v5 语言下的按压反馈（纯 `scale`/`translateY`，
不要再造新的光效）。

> `caret-color` 仍然是强调色纪律的一处明确豁免（文本光标不是装饰，
> 是"你正在这里"的唯一指示）。`--ease-spring` 现在只剩未读徽章一处豁免。

---

## 8. Phase 2 施工建议

**这次（Phase 1）动过的文件**（材质/圆角/阴影层，属于这次施工范围）：
`tokens.css`（整体改写取值）、`global.css`（环境场/按压光效/边框通电/
粒子层/自绘指针/签名时刻整段retire）、`glass.css`（三档玻璃→实心表面+
五级阴影，backdrop-filter 全站清零）、`join.css` + `JoinPage.tsx`
（双栏图版→单栏居中卡片）、`Icons.tsx`/`CollabIcons.tsx`/`admin/icons.tsx`
（描边 1.5→1.8）、`sendBurst.ts`（降级为空函数）、`avatars.ts`（仅
`motionUrl` 退役注释）、`apps/web/package.json` + `index.html`
（Inter/JetBrains Mono 自托管接线）。

**下一梯队要接手的**（这次没有改，靠 tokens.css 换值自动换皮、或者
本该改但受限于"不碰其他文件"的施工边界暂时留着的地方）：

- `styles/composer.css` `message.css` `taskCard.css` `sidebar.css`
  `panelKit.css` `admin.css` `searchPanel.css` `usage.css` 等——这些文件
  已经在正确地只引用语义层令牌（双主题契约保证了这一点），tokens.css
  改完之后大部分视觉应该会自动跟着换皮，只有硬编码了"仅下两角圆"
  或直接写了 `--glass-*`/`--shadow-ambient-*` 字面量的地方需要单独排查。
- `composer.css` 里触发 `cm-send-charge`/`cm-send-burst`/`cm-send-kick`
  的地方现在是空动画（keyframes 已删除）——需要补一个 v5 语言下的
  发送反馈，同时把 `Composer.tsx` 对 `fireSendBurst()` 的调用和
  `sendBurst.ts` 一起删掉。
- **⚠️ 优先级最高的一处破相**：`composer.css` 的 `.composer-box::before`
  （145° 对角内光斑，模拟"磨砂玻璃被斜上方灯照到"）在 v4 是叠在半透明
  玻璃 + blur 上的一层柔光，v5 把 composer-box 换成不透明的
  `--surface-raised` 之后，这层 `rgba(var(--glow-warm-rgb), 0.6)` 的
  白色对角渐变**直接糊在实色底上**，深色主题下清清楚楚是一大片对角线
  的"脏色补丁"（浅色主题因为 `--surface-raised` 本来就接近纯白，
  0.6 alpha 的白色叠加视觉上刚好糊住，问题被"意外掩盖"，只有深色主题
  能看见）。`.composer-box::after`（胶囊上沿那条 1px 高光线）同理，
  只是因为只有 1px 高、视觉影响小得多。
  已用浏览器验证：把这两条规则临时 `display:none` 后，composer 在深色
  下恢复成一块干净的纯色输入槽。**这是这次令牌换血唯一制造出的真实
  "破相"**，根源是 composer.css 自己的结构（还在用"光效层"的手法），
  不是 tokens.css 换值能单独修好的——下一梯队接手 composer.css 时，
  这两条规则应该整段删除（或者改成 §4 里"按钮三档"同款的纯色 ring +
  `--shadow-*` 阴影）。taskCard.css 的 `.task-card-pulse::after`
  （沿运行中竖条向下流过的白色高光）视觉上没有这个问题——它叠在纯色
  的 `--action-primary` 竖条上，白色高光扫过纯色条本来就是预期效果，
  不需要动。
- `FullscreenGlyph`（`OfficeEditor.tsx` / `FilePreviewPane.tsx` 各有一份
  内联实现）的描边宽度还是硬编码 1.5，没有跟着 `svgProps()` 工厂走，
  需要单独改成 1.8 才能和其余图标一致。
- `ChatMessageBubble.tsx` 里 `justDone ? ' cm-trail' : ''` 这个条件类名
  还在——对应的 `.cm-trail` 光轨扫光规则已经从 global.css 删除，
  现在是一个不产生任何效果的空类名，可以连同这行判断一起清掉。

**建议的验收方法**：按 `design/style-preview-v5.html` 双主题截图和
beautifui.dev 原站相邻对照，逐块确认"像"；再用 §12.4 的自查脚本
（横向溢出检测 + backdrop-filter 层数检测）跑一遍——v5 里
`backdrop-filter` 层数应该是 **0**，这是新增的硬性验收项。

---

## 9. 响应式

窄窗口断点统一 `@media (max-width: 900px)`：

- 侧栏 264px → 200px
- 阅读列 padding 收紧，头像 36px → 30px
- 房间页眉隐藏「N 人在线」这类元信息，保住房间名不被挤断
- 登录页断点是 480px（v5：从"图版整幅隐藏"改成"卡片贴边距缩窄"，
  因为 v5 起本来就是单栏居中卡片，没有图版可隐藏）

**硬要求：任何宽度下都不许横向溢出破版。**
验证方法（浏览器控制台）：

```js
document.documentElement.scrollWidth === document.documentElement.clientWidth
```

宽内容（表格、长命令、代码块）必须自己套 `overflow-x: auto` 容器，
不能让页面横向滚。

---

## 10. v5 文件地图

**v5 改过**（这次施工范围）：
`tokens.css`（整体改写：字体/字号/圆角/动效节奏移进主题无关的 §A，
语义层取值全部换新，玻璃/光效层退役置空，新增五级阴影 + hover 台阶 +
green/orange/red 语义色 + tooltip 反色对）
`global.css`（环境场/按压光效/边框通电/粒子层/光轨/自绘指针/签名时刻
整段退役或改无光效版本；字体 `@import`）
`glass.css`（三档玻璃 → 实心表面 + 五级阴影，backdrop-filter 全站清零，
按压/边框通电的伪元素机制整段删除）
`join.css` + `JoinPage.tsx`（双栏图版 → 单栏居中卡片，登录过场简化为
160ms 淡出）
`Icons.tsx` `CollabIcons.tsx` `admin/icons.tsx`（`svgProps()` 描边 1.5→1.8）
`sendBurst.ts`（降级为空函数，见文件内注释）
`avatars.ts`（`MOTION_TABLE.login` 条目补充退役注释，逻辑不变）
`apps/web/package.json`（新增 `@fontsource-variable/inter` +
`@fontsource/jetbrains-mono`）

**v5 未改、留给下一梯队**：见 §8。

**v5.1 新增**（移动 Liquid Glass 层，见 §15，只动 ≤640px 块）：
`tokens.css`（新增 §B.4/§C.4 `--mglass-*` 令牌 + §A 的
`--radius-sheet`/`--radius-composer-mobile`/`--dur-sheet`/`--ease-sheet`/
`--dur-glass-press`/`--scale-glass-press`/`--dur-glass-edge`）
`mobileShell.css`（`.mk-list-header` 滚动边缘效果、`.mk-chip-active`
玻璃胶囊）`room.css`（`.room-header-mobile`/`.room-header-glass` 滚动
边缘效果）`composer.css`（`.composer-box` 移动端换成悬浮玻璃胶囊）
`actionSheet.css`（`.as-sheet`/`.as-group`/`.as-cancel` 玻璃化 + 圆角/
动效节奏调整）`Timeline.tsx`（新增 `onScrollEdgeChange` prop + 滚动
阈值上报）`RoomView.tsx`（接住滚动态，切 `.room-header-glass`）。

**v5.1 桌面扩展**（变体 A，见 §15.7，只动 ≥641px 块 + 全断点背景层）：
`tokens.css`（§B.5/§C.5 `--doodle-*`/`--chat-wallpaper-opacity`、§A
`--radius-composer-glass`）`room.css`（桌面 `.room-header-glass` 滚动
边缘效果 + `.chat-backdrop*` 背景板样式）`composer.css`（桌面
`.composer-box` 悬浮玻璃胶囊）`messageSelect.css`（`.tl-menu-glass`）
`dropdown.css`（`.cm-dd-menu` 玻璃）`layout.css`（`.app-main >
.chat-backdrop` 层序）`colleagueRail.css`（`.cr-rail` 透明→实心画布色）
`ChatBackdrop.tsx`（新建：壁纸+底纹背景板）`avatars.ts`
（`MOTION_TABLE.chatWallpaper`）`PortalMenu.tsx`（桌面分支追加玻璃类）
`MainLayout.tsx`（背景板挂载点）`RoomView.tsx`（桌面页眉也接
`.room-header-glass`）。

> **加新东西时的落点（v5 版）**：
> 数值只准来自 `tokens.css`（且必须两个主题都给值）；
> 材质进 `glass.css` 的对应分组；形态用 `global.css` 的 `.cm-*` 工具类；
> 需要选择器就用 `<Dropdown>`。**四个地方之外不要再有颜色或阴影字面量。**

---

## 11. 图标（v5 修订：描边定版 1.8）

`src/components/Icons.tsx` —— 细笔画内联 SVG，24 视窗，**1.8 描边**
（v5 起由 v4 的 1.5 统一上调，`CollabIcons.tsx`、`admin/icons.tsx` 同步
改了 `svgProps()` 工厂里的默认值），圆头圆角，一律 `currentColor`。
**不要引入图标库，也不要在界面里用 emoji 当图标。**

上调依据：`design/beautifului-ref/NOTES.md` 的通用观察——beautifui.dev
全站图标描边集中在 1.8–2.5，和 v4 的 1.5 定位不同，v5 若要"像"就得
整体调粗一档。

少数**有意的**逐图标偏离仍然保留：签名对勾 `IconLightCheck` 2.2
（那是"图形"，不是工具位图标）。`IconArrowUp`（发送键箭头）原来是
"1.8，比默认粗一档"的例外，v5 里默认值本身就是 1.8 了，这处显式覆盖
变得多余但无害，可以在下次touchIcons.tsx 时顺手去掉。

**已知残留、这次没有改**：`FullscreenGlyph`（`OfficeEditor.tsx` /
`FilePreviewPane.tsx` 各一份内联实现，不走 `svgProps()` 工厂）还是
硬编码 1.5 描边，`FileBadge.tsx` 的文件徽章还是 1.6——两者都不在这次
施工的文件所有权范围内，下一梯队处理组件文件时顺手改掉即可。

需要新图标就往这个文件里加一个函数，照抄 `svgProps()` 的用法。
**图标永远是墨色，绝不许用强调色。**

---

## 11.5 原生控件禁用清单

一个把滚动条、复选框都自绘过的界面，点开一个下拉却弹出系统原生列表——
那一下就把"这是个精心做过的工具"的错觉打碎了。所以这是**全有或全无**的一件事。

| 原生控件 | 处理 | 落点 |
|---|---|---|
| `<select>` | **禁用**。收起态能救、**弹层救不回来**（那是操作系统画的） | `<Dropdown>`（`components/Dropdown.tsx`） |
| `<input type=checkbox\|radio>` | `appearance:none` 重绘：勾是一个转 45° 的直角，点是一个实心圆 | global.css「原生控件清剿」节 |
| `<input type=number>` 的上下箭头 | `-webkit-*-spin-button { appearance:none }` | 同上 |
| `<input type=search>` 的清除叉 | `-webkit-search-*` 全部 `appearance:none` | 同上 |
| **autofill 的黄底** | `box-shadow: 0 0 0 1000px var(--surface-sunken) inset` + `-webkit-text-fill-color` + `transition 100000s` | 同上 |
| `::placeholder` | `--ink-tertiary`，且 `opacity: 1`（Firefox 默认会再叠一层淡） | 同上 |
| 滚动条 | 两个主题各一版；**hover 变粗靠收窄透明内边距**，不改 `::-webkit-scrollbar` 的 width | 同上 |
| 鼠标指针 | **v5 起退回系统指针**，只保留 `cursor: pointer`（可点元素）/ `cursor: text`（输入区）这类标准 Web 惯例——v4 的双主题自绘 SVG 指针这条铁律作废 | global.css |
| 文本光标 | `caret-color: var(--action-primary)` | global.css |
| 选区 | `::selection` = `var(--accent-tint)` | global.css |

> **v5 变化**：这张表 v4 版本里"鼠标指针"一行是"两套 SVG data-uri，
> `--cursor-arrow` / `--cursor-hand`"。v5 里 beautifui.dev 本身没有自绘
> 指针，"每天开八小时的浏览器标签页"也不需要一个仪器风格的箭头，
> 所以这条铁律整条作废，退回系统默认——这也是"全有或全无"原则里
> **唯一**一处主动选择"全无"的地方，其余原生控件依旧一个不留系统默认外观。

### `<Dropdown>` 的规矩（不变）

形态提炼自 composer 里那个内嵌 ModelPicker（已经是这套语言了）：
chip 式触发器 + 浮层（`--shadow-overlay`）+ 选中项打勾。
**ModelPicker 自己不动**——它有搜索、分组徽章、供应商状态这些额外形态，
硬塞进通用组件只会两头都不好用。

可访问性照抄原生 `<select>`，一条不少：`combobox`/`listbox`/`option` 角色、
↑↓ 移动（跳过 disabled）、Enter/Space 选中、Esc 关闭并把焦点还回触发器、
Home/End 跳首尾、直接输字符首字母跳转、点击外部关闭。

### 例外（唯一两处）

1. **文本输入区保留系统 I-beam**：文本选择的精度比一致性重要。
2. **浏览器 chrome 与页面外区域保留系统指针**（这条 v5 起等同全站——
   系统指针本身就是 v5 的选择，不再需要单独划一个"例外"边界）。

---

## 12. 性能纪律（v5：简化版，无 blur 后；v5.1 全端玻璃例外见 §15）

v4 的三条硬规矩建立在"玻璃有代价"的前提上（`backdrop-filter` 逐层取样/
模糊/合成）。v5 桌面端不再有 `backdrop-filter`，这条前提不成立了，
规矩简化成：

### 12.1 两条硬规矩

1. **同屏 `box-shadow` 数量不设硬上限**——五级 shadow token 都是廉价的
   ring + 投影组合，不像 blur 那样有取样成本。但仍然遵守"长列表行内
   用最低一级"的常识：消息气泡、任务卡、文件行这类几百个实例的场景，
   默认 `--shadow-hairline` 就够，`--shadow-card` 留给真正需要
   "浮起来"的单个卡片。
2. **`backdrop-filter` 两端各自预算 ≤4 层且仅限 §15 白名单表面。**
   （v5.1 是 ≤3；v6 把侧栏、页眉从"不在白名单 / 仅滚动态"改成常驻真
   玻璃，白名单扩到 5 处，预算跟着从 ≤3 提到 ≤4——实测四个视图都只用到
   3，打开一个浮层菜单才到 4，≤4 是够用且不留余量的数字。**白名单之外
   仍然为零**的纪律一个字没变。）
   两端的验收方法、白名单、预算细节全部在 §15，不在这里重复。任何残留的
   `backdrop-filter: var(--glass-N-blur)` 已经因为 `--glass-N-blur`
   退役成 `none` 而自动满足这条，但新代码不许在白名单之外的组件块里
   手写 `backdrop-filter` 属性——哪怕值是 `none` 也不写，省得以后有人
   手滑改成真的模糊值。白名单表面里的 `backdrop-filter` 必须引用
   `--mglass-blur`，不许写字面量 `blur()` 值。

### 12.2 降级路径（v5 大幅简化；v5.1 白名单表面另有一套，见 §15.4）

- `@media (prefers-reduced-motion: reduce)`：动画/过渡压到 0.001ms
  （global.css 全局兜底）；登录过场额外 `display:none`（只有动起来才
  成立，静止的半透明层没有意义）；聊天动态壁纸层**根本不渲染 `<video>`**
  （§15.7，跟 §7 视频四条规矩同源）。
- `@supports (backdrop-filter)` 的降级分支、`prefers-reduced-transparency`
  的"玻璃退实心"分支——白名单之外的表面**不许有**（实心表面没东西可退，
  留着分支等于邀请别人加玻璃）；两端白名单表面反过来**必须两条都有**，
  见 §15.4。

### 12.3 横向溢出的硬要求不变

**任何宽度下都不许破版**，验证方法沿用 §9 的脚本。

### 12.4 自查（桌面端）

改完材质相关的东西，跑一遍。v5.1 桌面玻璃化后，桌面端的 blur 计数断言
不再是 0，改用 §15.5 那份"只数视口内可见"的脚本（两端同一份，预算都
≤4——v6 侧栏 + 页眉常驻玻璃就用掉 2，加上 composer 是 3，打开的菜单才
到 4）。管理后台
（#/admin）与登录页仍然应当是 **0**（白名单三处全在聊天壳里；后台的
`<Dropdown>` 弹层是唯一例外，展开的那一瞬 = 1）。横向溢出照旧：

```js
// 横向溢出（任何宽度下都不许破版）
document.documentElement.scrollWidth === document.documentElement.clientWidth
```

---

## 13. 素材（不变，v5 未涉及）

素材机制（双族目录约定、头像池哈希、`artProps` 回落压暗、视频四条规矩）
这次换装没有触碰，`avatars.ts` 只在 `MOTION_TABLE.login` 条目旁补了一条
"v5 起不再被 JoinPage.tsx 接线"的注释，取素材/头像的逻辑一个字节没动。
完整规范继续参照代码内注释与 `public/art/MANIFEST.md`。

---

## 14. 中文文本纪律

> **这一节和视觉皮肤无关，v3/v4 定的规矩原样继续有效，一字不改。**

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
   可变长度文字挤扁到触发前者都救不回来的宽度。这条适用于本文档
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

### 14.5 v6 中文排版：CJK 回退从黑体换宋体（用户定版，取代"中文一律 Inter"）

> **这条升级了之前的定版**：v5 起中文一律落到 `--font-sans` 里排在
> 后面的系统黑体（PingFang SC / Microsoft YaHei）；v6 用户明确要求
> 参照 Claude（claude.ai）的中文观感——正文中文走**衬线宋体系**，
> 更有文学感。**拉丁与数字维持 Inter 不动**，只换 CJK 那一截回退字体，
> 且**不影响** v6 点阵字（§3.2）的适用范围——点阵字本来就不含中文，
> 这条不改变"数字/英文/固定标签用点阵字，中文用 `--font-sans`"的分工，
> 只改变"`--font-sans` 命中中文字符时具体落到哪一款字体"。

**字体栈**（`tokens.css` §A.1，零外链——`Inter Variable` 是本地打包字体
文件，CJK 具名字体是系统自带查名，不接 CDN/额外 `@font-face`）：

```css
--font-sans: 'Inter Variable', 'Inter', 'Songti SC', 'Noto Serif CJK SC',
  'Source Han Serif SC', 'Apple Color Emoji', 'Segoe UI Emoji', serif;
```

`Songti SC`（macOS 系统自带）→ `Noto Serif CJK SC` / `Source Han Serif SC`
（思源宋体系，Windows/Linux 常见但不保证装了）→ emoji 安全网 → 栈尾
`serif` 通用族关键字兜底。**作用域 = 全应用的中文文本**：消息正文、
标题、面板、按钮——凡是引用 `--font-sans` 的地方全部生效，不需要逐个
组件文件去改。

> **2026-08-21 用户手机实测追加修复（第一轮，已被第二轮取代顺序结论但
> 保留过程记录）**：v6 定版时把三款 CJK 宋体排在了 `system-ui` /
> `-apple-system` **之后**，这两个是"当前系统 UI 字体"的通用关键字而
> 不是具名字体，在 Apple 平台的字符级字形匹配里会先经过系统自带的 CJK
> 伴随字体解析出可用字形，排在它们后面的 `'Songti SC'` 因此从未真正被
> 选中——`tokens.css` 里"有"宋体、但没有一台真实设备上实际渲染成宋体。
> 用 canvas `font` 属性逐字体栅格化"群"字比对像素证实：`system-ui,
> 'Songti SC'` 的结果既不等于单独 `'Songti SC'` 也不等于单独
> `system-ui`，`'Songti SC', system-ui`（宋体在前）才等于单独
> `'Songti SC'`。当时把三款宋体整体挪到 `system-ui` 之前，Mac 上验证
> 生效。
>
> **第二轮（同日，用户 iPhone 截图复查后仍是黑体）**：顺序问题在 Mac
> 上修好了，但 iPhone 实拍四张截图全部还是黑体。根因不是顺序，是
> **具名字体在 iOS 上可能压根不存在**——iOS 的系统字体登记表跟 macOS
> 不是同一份，`'Songti SC'` / `'Noto Serif CJK SC'` / `'Source Han
> Serif SC'` 这三个名字在 iOS 上大概率一个都查不到（部分中文字体在
> iOS 是"按需下载"的可选字体，不下载连名字都没有登记，是直接 miss，不是
> "装了但顺序不对"）。三个全部 miss 之后落到栈尾的 `system-ui` /
> `-apple-system`，解析出 iOS 的系统 UI 字体——黑体。
>
> 修法（不再赌具名字体在目标系统上存在）：栈尾的
> `system-ui, -apple-system, 'Segoe UI', 'PingFang SC', 'Hiragino Sans
> GB', 'Microsoft YaHei', Arial, sans-serif`（黑体安全网 + 无衬线通用
> 兜底）整体换成 CSS 规范定义的通用族关键字 **`serif`**——它不是具名
> 字体，是"当前系统的默认衬线字体"，每个平台必然有实现，不会像具名
> 字体那样整体缺席；iOS 的 CJK generic serif 语言映射规范级地指向宋体系
> 字形，三款具名宋体全 miss 时兜底的也是宋体而不是黑体，栈里彻底没有
> 黑体名字了，黑体路径被堵死。`'Apple Color Emoji'`/`'Segoe UI Emoji'`
> 补在 `serif` 之前防止 emoji 被 generic serif 兜底成方框。拉丁不受
> 影响——`Inter Variable` 是本地打包字体，所有平台永远命中，轮不到
> `serif` 兜底拉丁字符。`--font-sans-dense`（≤12px 密集小字例外档）
> 不受这次改动影响，继续保留显式黑体栈。
>
> **验证边界**：本机 Mac 复验渲染仍是宋体、且 computed style 断言过
> `--font-sans` 的值确实换成了新栈。iOS 上的 generic serif 行为无法在
> Mac 上本机复现（没有 iOS 渲染引擎可跑），只能靠"这是 CSS 规范行为，
> 不是某个具名字体是否安装的赌注"这条置信度判断——**这一条需要用户在
> 真机上复核**，不能替用户打包票说"验过了"。

**例外：≤12px 的 meta / 时间戳类中文，保留黑体回退。** 衬线中文在
13px 上下的密集 UI 里容易发虚（笔画细节在小字号下糊成一团，黑体的
粗重笔画反而更抗糊）。这类文字改用 `--font-sans-dense`：

```css
--font-sans-dense: 'Inter Variable', 'Inter', 'PingFang SC',
  'Hiragino Sans GB', 'Microsoft YaHei', system-ui, -apple-system,
  'Segoe UI', Arial, sans-serif;
```

落地（本轮实际改的，不是穷举）：`sidebar.css` `.sidebar-status`
（连接状态"已连接/离线"这类 `--ui-xs` 短标签）。**这不是一次对全站
`--ui-xs` 选择器的穷举扫描**——仓库里引用 `font-size: var(--ui-xs)`
的选择器有几十处，分布在近 30 个组件文件里，本轮只挑了最高可见度的
一处做样板；其余 `--ui-xs`/`--ui-sm` 中文短标签仍然继承 `--font-sans`
（衬线），后续如果实拍发现某处发虚，同样换成 `--font-sans-dense` 即可
——两个令牌都已经在 tokens.css 里，不需要再新造。

**点阵字的 CJK 安全网**（连带修复）：`--font-pixel` 栈本身不含 CJK
字形，但个别点阵字选择器会混排中文（例如 `.sidebar-room-time` 在
"今天"之外的日期显示"昨天"/"前天"这类相对时间词），不接安全网会让
这几个字落到浏览器不受控的默认字体。栈尾追加了跟 `--font-sans-dense`
同一组黑体：

```css
--font-pixel: 'BubbledotICG-FinePos', 'Geist Pixel Circle', ui-monospace,
  'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', monospace;
```

**AA 复测**：字体切换不改变颜色，`--ink-primary`/`-secondary`/`-tertiary`
对画布的对比度数值不受影响，§2.2.1 的 AA 校验数字继续成立。

**未做**：没有对全站中文小字号做一次实拍级别的"发虚"筛查——`.sidebar-
status` 是本轮唯一验证过的样板，其余 --ui-xs/--ui-sm 中文文本走的是
"默认宋体，发现问题再个别改黑体"的路径，不是本轮就已经逐屏核对完毕。

---

## 15. macOS 玻璃层（v5.1 移动首发 → 全端 → v6 hero 视频语言扩容）

> **这是 §1 铁律 4"实心表面 + 五级阴影"的唯一例外**，只限本节白名单里
> 的几处**功能层**表面：移动端（≤640px，§15.1）与桌面端（>640px，
> §15.7）。v6（`design/app-restyle-hero.html` v3.1 定稿）把白名单从
> 3 处扩到 5 处（新增侧栏、页眉从"仅滚动态"改常驻），同时引入**假玻璃**
> ——一种长得像玻璃但零 `backdrop-filter` 的平价材质，用在大面积次要
> 表面上，见 §15.1.1。
> 依据：Apple Human Interface Guidelines · *Materials*（2025-09 修订版）
> 与 *Adopting Liquid Glass*——iOS 26 / macOS 系统级的材质语言，
> Telegram iOS 新版顶栏"消息滑进玻璃"的观感即取样自此。白名单之外，
> "没有 blur、没有发光"这条气质判据（§0）在任何宽度下**一个字节没变**。

### 15.1.1 真玻璃 / 假玻璃的分界（v6 新纪律，判据先于清单）

> 完整配方与推导见 `design/app-restyle-hero.html` §V6.4；本节只记录
> 落地后的判据与文件清单。

**真玻璃** = 带 `backdrop-filter`，逐帧取样身后像素，**有成本、要计数**
（占 §12.1/§15.1 的 `backdrop-filter` 预算）。**假玻璃** = 半透明底 +
噪点纹理 + 边光 + 内高光，**没有 `backdrop-filter`**，长得像玻璃但不
占预算。判据一句话：

- 身后**有东西在动**（v6 全站背景视频）→ 用真玻璃（`.mat-glass`，
  `glass.css`）——糊掉身后的运动，才是玻璃存在的理由。
- 身后是**静止的内容**（另一块表面、一段固定文字）→ 用假玻璃
  （`.mat-faux` / `.mat-faux-flat`，同样在 `glass.css`）——糊一张不动的
  图是白费 GPU。

真玻璃白名单（同屏 ≤4，见 §15.1）：侧栏、页眉、composer、浮层菜单、
手机标签栏。假玻璃（不计入预算）六类：同事栏、审批卡、终端块、diff 卡、
文件卡、工具 chip——全部是"漂浮在内容之上但身后是静止表面"的次要
容器，落地文件见下表：

| 假玻璃表面 | 文件 |
|---|---|
| 同事栏 | `colleagueRail.css` `.cr-rail` |
| 审批卡 | `workitems.css` `.wi-approval`（状态色 tint 打底不变，只加玻璃描边） |
| 终端块 | `workitems.css` `.wi-term` |
| diff 卡 | `workitems.css` `.wi-diff` |
| 文件卡 | `fileMessage.css` `.fm-card` |
| 工具 chip | `workitems.css` `.wi-chip-wrap` |

内容层禁令不变：消息气泡、列表行仍然是不透明的纸（§15.1），假玻璃只是
"次要容器"和"内容"之间新增的一档中间材质，不是把内容层也变透明。

### 15.0 为什么先只有移动端（以及后来为什么扩到桌面）

v5 的"实心表面 + 五级阴影"是为**每天开八小时的桌面工具窗**设计的
（§0 的判据："它像不像一个浏览器标签页？"）。手机是另一个使用姿势——
单手持握、竖直堆叠的页面栈、拇指去够底部——这个姿势下"顶栏在滚动内容
之上浮着"是操作系统本身的通行语言（iOS 导航栏、Telegram/微信顶栏、
系统 Sheet 都是这个手感），刻意做成实心反而显得不像原生 App。
这不是"移动端也想要炫技"，是不同姿势对材质的不同预期——跟桌面判据
"它有没有在用光讲故事"不冲突：玻璃在这里不是装饰，是**功能层**
（告诉你"这块东西悬浮在内容之上，内容会从它身后滑过"）。

**桌面扩展（v5.1 第二步，用户拍板）**：移动玻璃落地后，用户在
`design/preview-v5.1-glass.html` 的 A/B 变体对比中拍板了**变体 A
（玻璃 + 紫色涂鸦底纹）**——桌面聊天区也拿到同一套功能层玻璃，附带
聊天画布的涂鸦底纹与动态壁纸背景层（§15.7）。"功能层才许玻璃、内容层
永远是纸"的纪律原样平移，桌面预算同样 ≤3；上一段"为什么先没有"的
论证记录保留——被推翻的是结论，不是纪律。

### 15.1 白名单 + 预算（移动端 ≤640px；桌面白名单见 §15.7）

**只有以下几处**允许玻璃，别的地方（尤其内容层）一个字节都不许碰：

| 表面 | 材质 | 触发 | 落点 |
|---|---|---|---|
| 会话列表大标题栏（滚动收缩后） | regular 玻璃 | `scrollTop > 24`（跟大标题收缩共用同一个阈值/同一次手势） | `mobileShell.css` `.mk-list-header-collapsed`，类切换见 `RoomList.tsx` |
| 聊天页顶栏 | regular 玻璃，**v6 常驻**（v5.1 是滚动后才现，见 §15.2 的更新说明） | 挂载即生效；滚过 `scrollTop > 4` 只再叠一层落影 | `room.css` `.room-header-mobile`/`.room-header-glass`，类切换见 `Timeline.tsx` + `RoomView.tsx` |
| composer 悬浮胶囊 | regular 玻璃，**常驻**（不是滚动边缘效果） | 挂载即生效；聚焦时额外浮起 | `composer.css` `.composer-box`（≤640px 块） |
| 底部动作板 / 浮层菜单 | regular 玻璃 | 打开即生效 | `actionSheet.css` `.as-sheet/.as-group/.as-cancel`（`PortalMenu.tsx` 的 `isMobile` 分支）；桌面浮层菜单见 §15.7 |
| 文件夹横滑 chip 选中态 | 小玻璃胶囊 | 选中即生效（同一时刻只有一枚 chip 能是选中态） | `mobileShell.css` `.mk-chip-active` |
| ~~手机底部标签栏~~（v6 白名单第 6 处，**未落地**） | —— | —— | 本仓库的移动导航是页面栈（列表页 ⟷ 聊天页），不是字面意义的底部 tab bar，没有对应组件可挂——留空，见本节末尾的施工记录 |

**内容层禁令**：列表行（`.sidebar-room-row` 系）、消息气泡
（`.msg-*`/`.file-msg-*`）——**保持实心不动**，不许因为这次施工被顺手
"升级"成玻璃。玻璃只属于*漂浮在内容之上、本身不是内容的功能层*；
内容本身（你发的话、别人发的话）永远是不透明的纸。v6 新增的假玻璃
（§15.1.1）是玻璃与内容之间的一档中间材质，同样不适用于列表行/消息
气泡本身。

**预算：同屏（视觉上真正同时可见的） `backdrop-filter` 层数 ≤4**（v5.1
是 ≤3；v6 页眉从"滚动才有"改常驻不新增层数，真正新增的是桌面侧栏，
详见 §15.7）。移动端逐个场景数一遍：

- 会话列表页：顶栏(1) + 选中 chip(1) + 动作板如果打开(1) = **3**
- 聊天页：顶栏(1) + composer(1) + 动作板如果打开(1) = **3**

移动端预算跟 v5.1 一样卡在 3（手机没有侧栏，白名单第 6 处的标签栏又
没有落地对象），真正吃满 ≤4 的是桌面端，见 §15.7。

> **施工记录（v6 白名单第 6 处未落地）**：设计稿把"手机底部标签栏"列为
> 第 6 处真玻璃白名单表面，对标 iOS/Telegram 的底部 tab bar。本仓库的
> 移动导航从 v3（page-stack 改造）起就是"列表页 ⟷ 聊天页"两页切换
> （`mobileShell.css` `.mstack-page-list/-room`），没有常驻的底部图标
> 栏——`.mk-list-header` 是顶部大标题栏，不是底部标签栏。如果未来要做
> 真正的 tab bar（比如把"工作台/群聊"模式切换从顶部分段条挪到底部），
> 到时候直接引用现成的 `--mglass-*` 配方即可，本轮不强行造一个组件
> 出来凑白名单数字。

`.as-sheet`（底部动作板）内部注意：它下面摞着 `.as-group` 和
`.as-cancel` 两张视觉上独立的卡，如果各自开一份 `backdrop-filter`
预算会被这一个组件吃掉 2 层。做法是 blur 只开在 `.as-sheet` 这个外层
容器上（采样一次它身后的内容），两张子卡只叠自己的半透明底 + ring，
不带各自的 `backdrop-filter`——视觉上仍然是"两张玻璃卡"，预算计数上
只占 1 层。新增动作板类的玻璃表面时复用这个手法，不要每加一张卡就
多开一份 blur。

### 15.2 滚动边缘效果（Telegram"消息滑进玻璃"的关键）

**内容未滚动时顶栏全透明、无玻璃、无分割线**——跟画布融为一体，
看起来像内容直接顶到了屏幕最上沿；**内容一滚动，玻璃立刻渐显**
（`background` / `backdrop-filter` / `box-shadow` 一起过渡，
`--dur-glass-edge`=200ms，`linear`）。这不是装饰性的渐变——它在告诉
用户"我现在浮在你的消息上方"，是玻璃这个材质**唯一**在这两处顶栏上
需要自证的东西。

**实现口味：简单 scrollTop 阈值切 class，不是 IntersectionObserver。**
两处顶栏都不是内容滚动容器的祖先（`.mk-list-header`
跟`.mk-list-scroll`是分开滚动区的兄弟节点，`.room-header-mobile`
跟`.timeline`同理），所以这不是真正的"内容滑到顶栏身后"的 UIKit 式
覆盖——顶栏仍在正常文档流里占自己的高度，滚动容器不会真的延伸到它
下面。玻璃在这里解决的是同一个视觉问题的简化版本："滚动过一点点就
让顶栏显出材质、退出去就变回透明"，跟真正的导航栏覆盖比，代价是玻璃
背后看不到真的模糊消息内容（背后是画布/空白，不是消息）。这是这次
施工在"不碰现有页面栈布局结构"这条约束下的刻意取舍，**不是** HIG 里
"顶栏悬浮、内容在其下方滚动可见"的完整实现——如果之后要做后者，
需要把顶栏改成 `position: absolute` 覆盖在滚动容器之上、滚动容器顶部
让出对应 padding，这是一次单独的布局重构，本轮没有做。

两处的具体写法：

- `RoomList.tsx` 的 `handleMobileListScroll` 在 `scrollTop > 24` 时切
  `.mk-list-header-collapsed`——沿用它已有的大标题收缩阈值，玻璃渐显
  和大标题收缩是**同一次手势的两个效果**，不新增状态。
- `Timeline.tsx` 新增 `onScrollEdgeChange` prop，`scrollTop > 4` 时报
  一次（阈值比列表页低很多，因为聊天页没有大标题需要先收缩，纯粹是
  给顶栏材质用的），`RoomView.tsx` 接住存进 `chatHeaderGlass` state，
  切 `.room-header-glass`。只有 `isMobile` 时才把这个 setter 传给
  `Timeline`，桌面渲染路径不产生这个状态更新的开销。

### 15.3 双主题配方（移动/桌面共用同一批 `--mglass-*` 令牌）

只在 `tokens.css` §B.4（浅色）/ §C.4（深色）定义，组件只准引用
`--mglass-*` 语义令牌，不许在组件 CSS 里出现玻璃相关的颜色字面量——
跟 §1 铁律 6 的"组件不许有颜色字面量"是同一条纪律，`--mglass-*` 只是
再加一层专属白名单前缀，避免跟已退役的 `--glass-*`（§B.2/§C.2）混淆。

| 令牌 | 浅色 | 深色 | 说明 |
|---|---|---|---|
| `--mglass-bg` | `rgba(253,250,244,0.62)` | `rgba(24,21,31,0.55)` | v6：macOS regular material 底色，按 PALETTE.md 转暖/转紫（v5.1 是 `rgba(255,255,255,.72)` / `rgba(19,17,24,.62)`） |
| `--mglass-blur` | `blur(30px) saturate(190%)` | 同左 | v6 从 `blur(20px) saturate(180%)` 提到 30px/190%——macOS 玻璃的关键是 saturate，不只是 blur |
| `--mglass-ring` | `0 0 0 .5px rgba(44,32,26,0.11)` | `0 0 0 .5px rgba(179,163,214,0.13)` | v6 从 1px 改 .5px（"macOS 的边就是半像素"），色相跟 hairline 同源转暖/转紫 |
| `--mglass-highlight-inset` | `inset 0 1px 0 rgba(254,244,236,0.9)` | `inset 0 1px 0 rgba(179,163,214,0.13)` | composer / 浮层的内侧顶部高光，浅色取光带暖粉微光 |
| `--mglass-shadow` | `0 12px 34px rgba(90,64,48,0.11)` | `0 12px 40px rgba(0,0,0,0.45)` | v6 直给配方值（v5.1 借用 `--shadow-raised`），落影同样转暖 |
| `--mglass-ink-primary` / `-secondary` | `= --ink-primary` / `= --ink-secondary` | 同左 | vibrancy 主/次两级文字，玻璃不透明度已经保证 AA，直接借现成的 ink 令牌 |
| `--mglass-press` | `rgba(31,28,36,0.06)` | `rgba(255,255,255,0.08)` | 玻璃控件按压态：半透明墨色薄冲，不是不透明底色切换 |
| `--mglass-fallback-bg` | `#fdfaf4` | `#17141d` | v6 直给降级实心退路（v5.1 借用 `--surface-raised`），见 §15.4 |

假玻璃令牌（`--mfaux-*`，同样只在 tokens.css §B.4.1/§C.4.1 定义）：

| 令牌 | 浅色 | 深色 | 说明 |
|---|---|---|---|
| `--mfaux-bg` | `rgba(253,250,244,0.58)` | `rgba(26,23,33,0.52)` | 半透明底，比真玻璃底色更不透明一点（不需要靠 blur 压住细节） |
| `--mfaux-ring` | `0 0 0 .5px rgba(44,32,26,0.09)` | `0 0 0 .5px rgba(179,163,214,0.1)` | 边光，同色相家族，alpha 比真玻璃 ring 略低一档 |
| `--mfaux-highlight-inset` | `inset 0 1px 0 rgba(254,244,236,0.75)` | `inset 0 1px 0 rgba(179,163,214,0.08)` | 内高光 |
| `--mfaux-shadow` | `0 5px 16px rgba(90,64,48,0.07)` | `0 6px 20px rgba(0,0,0,0.3)` | 落影，比真玻璃更轻一档（假玻璃多用在次要容器，不需要"浮很高"） |
| `--mfaux-noise`（§A，两主题共用） | 内联 `feTurbulence` data-URI，`opacity:.045` 灰度噪点 | 同左 | 假玻璃"像玻璃"的关键——没有 blur，靠噪点纹理暗示材质颗粒感 |

真玻璃工具类 `.mat-glass`、假玻璃工具类 `.mat-faux`/`.mat-faux-flat`
集中在 `glass.css` 开头（§〇 段），组件既可以直接引用类名，也可以像
既有白名单表面那样只引用 `--mglass-*`/`--mfaux-*` 令牌自己拼 3 行
`background`/`box-shadow`——两种写法效果等价，新表面优先用工具类。

配套两个动效令牌（§A，两主题共用）：`--dur-sheet: 260ms` +
`--ease-sheet: cubic-bezier(0.32, 0.72, 0, 1)`（iOS 弹性曲线，只给
动作板滑入用）；`--dur-glass-press: 90ms` + `--scale-glass-press: 0.97`
（玻璃控件按压回弹，比全站通用的 `--press-scale`(0.98) 更明显一档，
只给 chip / 动作板项这类"貌似漂浮"的控件用）；`--dur-glass-edge: 200ms`
（顶栏滚动边缘效果的过渡时长）。圆角令牌：`--radius-sheet: 22px`
（动作板）、`--radius-composer-mobile: 26px`（composer 悬浮胶囊，
比桌面 `--radius-composer`(14px) 更圆，营造"跟屏幕同心"的胶囊感）。

### 15.4 降级路径（必须，两条都要；移动/桌面同一套纪律）

白名单表面（两端都是）**必须**同时接住这两条（跟白名单之外
"整段删除"正相反，见 §12.2）。桌面表面把下面示例里的
`max-width: 640px` 换成 `min-width: 641px`，其余一字不差：

```css
/* 1. 用户系统关闭了透明效果 */
@media (max-width: 640px) and (prefers-reduced-transparency: reduce) {
  .xxx {
    background: var(--mglass-fallback-bg);
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
    /* 阴影退回该表面在 v5 实心语言下本来该用的那一级 */
  }
}

/* 2. 浏览器不支持 backdrop-filter */
@media (max-width: 640px) {
  @supports not (backdrop-filter: blur(1px)) {
    .xxx {
      background: var(--mglass-fallback-bg);
    }
  }
}
```

两条退回同一个目标状态：`--mglass-fallback-bg`（= `--surface-raised`，
完全不透明）+ 该表面在实心语言下对应的阴影级别，**不允许出现"背景
半透明但没有 blur"的破相中间态**——那比"干脆不透明"更难看，是这两条
分支存在的唯一理由。`actionSheet.css` 因为类名只在 `isMobile` 分支下
渲染（等效已经是移动端专属），降级分支不用再手动套
`@media (max-width: 640px)`，直接写 `prefers-reduced-transparency` /
`@supports` 即可。`prefers-reduced-motion` 不在这条纪律里——那条是
§7 动效清单管的，转场退淡入，跟玻璃退实心是两件独立的事，见 §12.2。

### 15.5 自查（两端同一份脚本；移动端预算 ≤3，桌面端 v6 起 ≤4）

v5.1 桌面玻璃化后 §12.4 那条"桌面必须 0"的断言已退役，两端都用
下面这份——它的关键区别是**只数视口内可见的**，因为 `mstack` 的页面
栈约定"列表页/聊天页两页都保持挂载"（`mobileShell.css` 文件头注释），
被 `translateX(100%)` 推离屏幕的那一页仍在 DOM 里、可能仍处于"已滚动
过"的玻璃态，但它的祖先 `.mstack` 开着 `overflow: hidden`，浏览器会
裁剪掉它的绘制——不裁剪它，直接数 `document.querySelectorAll('*')`
只会把"曾经滚动过但现在推到屏幕外"的另一页顶栏也算进来，得出假高的
数字：

```js
// 同屏 backdrop-filter 层数 —— 只数当前视口内有实际像素重叠的元素。
// 移动端（375×812 / 430×932，列表页/聊天页/动作板打开时各跑一遍）
// 预算见 §15.1，必须 ≤3；桌面端（1280px+，v6 起侧栏+页眉常驻算 2 层，
// 加 composer 是 3，打开菜单才到 4）预算见 §15.7，必须 ≤4。
[...document.querySelectorAll('*')]
  .filter((el) => {
    const v = getComputedStyle(el)
    if ((v.backdropFilter || v.webkitBackdropFilter || 'none') === 'none') return false
    const r = el.getBoundingClientRect()
    return r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 &&
      r.left < window.innerWidth && r.top < window.innerHeight
  })
  .length
```

另外两条手动验证（脚本测不出来，肉眼过）：

1. **滚动边缘效果**：列表页/聊天页从顶部开始慢慢滚，玻璃必须是渐显
   （200ms 过渡），不能是瞬间跳变；滚回顶部玻璃要跟着退回透明。
   桌面聊天页页眉同一条标准。
2. **降级模拟**：DevTools 里模拟 `prefers-reduced-transparency: reduce`
   （Chrome：渲染面板的 Rendering 标签页有这个选项），两端全部白名单
   表面都要退实心，不能有任何一处还留着半透明+无 blur 的中间态。

### 15.6 范围边界（跟历次施工的红线对齐）

- 移动白名单只在 `@media (max-width: 640px)` 内生效（`actionSheet.css`
  的两个类名只在 `isMobile` 分支渲染，等效同一条纪律）；桌面白名单
  （§15.7）只在 `@media (min-width: 641px)` 内生效——两个断点块互斥，
  没有任何一条玻璃规则不带断点裸写。
- 历次施工都**没有**把顶栏/composer 改造成真正的 UIKit 式覆盖层
  （§15.2 已说明为什么；桌面扩展沿用同一取舍——preview 桌面 mock 里
  的绝对定位是示意，不是布局指令），下一梯队如果要做，是一次独立的
  布局重构，不要顺手塞进"加玻璃"的施工里——两件事的风险量级不一样。
- 不改房间生命周期、不改真实成员数据、不发送任何消息——玻璃与背景层
  的改动完全是表现层（CSS + 少量组件 `useState`/挂载点调整），
  没有触碰 `store/AppContext.tsx` 或任何网络请求路径。

### 15.7 桌面扩展（v5.1 第二步变体 A → v6 hero 视频语言，同屏 ≤4）

#### 白名单 + 预算（>640px，同屏 ≤4）

| 表面 | 材质 | 触发 | 落点 |
|---|---|---|---|
| 侧栏（v6 新增） | regular 玻璃，**常驻** | 挂载即生效——身后是全站背景视频，不再是 v5.1 时期"内容层必须实心" | `layout.css` `.sidebar-wrap` |
| 聊天页页眉 | regular 玻璃，**v6 改常驻**（v5.1 是滚动后才现，见下方"跟 v5.1 的差异"） | 挂载即生效；滚过 `scrollTop > 4` 只再叠一层落影（`Timeline.onScrollEdgeChange` → `RoomView.chatHeaderGlass` → `.room-header-glass`，链路不变） | `room.css` `≥641px` 块 |
| 下拉 / 右键菜单 | regular 玻璃 | 打开即生效（同一时刻至多一个菜单在屏上） | `messageSelect.css` `.tl-row-menu.tl-menu-glass`（类由 `PortalMenu.tsx` 桌面分支追加）；`dropdown.css` `.cm-dd-menu` |
| composer 悬浮胶囊 | regular 玻璃，**常驻** | 挂载即生效；聚焦浮起 2px | `composer.css` `≥641px` 块，圆角 `--radius-composer-glass` |

预算数一遍：侧栏(1) + 页眉(1) + composer(1) + 打开的菜单(1) = **4**，
卡在 §12.1 新预算线（≤4）不留余量。同事栏（`.cr-rail`）v6 改**假玻璃**
（§15.1.1），不占这个预算；消息气泡、`PortalPanel` 的表单形态（「新建
文件夹」）、glass.css 浮层分组里其余面板——继续保持实心。管理后台与
登录页零真玻璃（`<Dropdown>` 弹层是后台唯一会出现的玻璃，展开的一瞬
= 1）。

**跟 v5.1 的差异**：v5.1 页眉是"滚动边缘效果"——未滚动全透明无玻璃，
滚过阈值才现玻璃（§15.2 的手法）。v6 页眉进了白名单常驻显示，改法是
把 `.room-header` 基础态直接给上 `--mglass-*`，`.room-header-glass`
（滚动态）只再追加 `--mglass-shadow` 一层落影——语义从"有没有玻璃"
变成"玻璃有没有浮起来"，`RoomView.tsx`/`Timeline.tsx` 的类切换链路
一个字没改。侧栏是全新表面，没有 v5.1 对应物。

#### 全站背景视频（v6 取代"聊天画布背景层"，全断点，不占 blur 预算）

v5.1 的"聊天画布背景层"（`ChatBackdrop.tsx`：per-room 壁纸 + 涂鸦底纹）
v6 整体换成**app 外壳级别的常驻背景**（`AppBackdrop.tsx`）——不再是
"进了群聊才有"，侧栏、主区、工作台、群聊、手机列表页共用同一段视频，
涂鸦底纹退场（v6 稿子里没有这一层，见本节末尾退役对照表）。层序自底
向上 = 背景视频 → 面纱 → 内容（侧栏/页眉是真玻璃能看见视频透过去，
消息气泡等内容层仍不透明）。

- **视频本体**：`MOTION_TABLE.appBg`（`/art/motion/app-bg-{light,dark}.mp4`），
  深色是 `apps/web/public/landing/motion/hero.mp4` 的应用专用压缩编码
  （1280×720 / CRF24 / 去音轨，13.8MB→964KB），浅色是
  `design/assets-restyle/crewmind-bg-light-v1.mp4` 去音轨/封面图流
  （2.9MB→2.6MB）。`object-fit: cover`，深色 `opacity:.42`、浅色
  `opacity:.9`（PALETTE.md 定版）。
- **面纱**（`.app-bg-veil`）：压在视频之上、内容之下，"上薄下厚"走向，
  深色往黑里压 `rgba(0,0,0,.30→.62→.80)`、浅色往白里提
  `rgba(253,249,242,.08→.48→.76)`。空态（`.app-shell[data-view-pane=
  "empty"]`）面纱撤到 `opacity:.28`，直接露 hero 原片；同时移除了空态
  原有的 `workspaceAmbient` 独立视频——两段视频同屏会撞 §12.1"同屏最多
  一段"的硬规矩。
- **性能纪律**（§7 视频四条 + v6 三条，`AppBackdrop.tsx` 文件头有完整
  记录）：muted/loop/playsInline、`reduced-motion` 下根本不渲染
  `<video>`、容缺 onError 一次即收起、visibilitychange 暂停、它不带
  blur 不占预算。**同屏最多一段在解码**：桌面一份实例走天下（侧栏+主区
  共用），手机页面栈两页常驻挂载、各自一份实例，用 `paused` prop 互斥
  ——这是 P3 施工时踩出来的坑：最初两页共用一份"透明见底"的实例，聊天页
  的透明缝隙会露出列表页文字（可复现的可见 bug），改成两份独立实例、
  `paused` 互斥后解决，同屏仍只有一份在解码。
- **手机顶部"白雾" mask**：`.app-bg-video` 在 ≤640px 顶部 26% 区间有一层
  几何裁切遮罩（v5.1 遗留），跟 v6 新面纱是两件不同的事——mask 管裁切
  位置的曝光，面纱管整体曝光——P3 实拍未见重复压暗，两层都留着没合并。

  > **2026-08-21 用户手机实测追加修复**：26% 这个数值是 v5.1 时期照着
  > **旧**壁纸视频（`chat-wallpaper-*.mp4`，顶部一段高亮、往下迅速转暗）
  > 调的，P3 换成常驻 hero 视频（`app-bg-{light,dark}.mp4`）时数值原样
  > 带了过来，没有针对新素材重新核过。用 canvas 逐帧采样两支新视频、
  > 按 10% 分带比对平均亮度（0-255）：`app-bg-dark.mp4` 是 179 → 85 →
  > 0 的真实梯度，26% 仍然合适；`app-bg-light.mp4` 十个分带全部落在
  > 228-251，从头到尾近乎一片死白，没有"往下变暗"这回事——26% 一松开
  > mask，露出来的还是同一片死白，肉眼仍是"上方有雾"，只是从贴着标题栏
  > 挪到贴着标题栏正下方。面纱数值是 PALETTE.md 定版、两个主题共用也
  > 管桌面，不能只为这一支视频的曝光缺陷去改（会连累桌面观感），唯一
  > 干净的修法是只把**浅色主题**的裁切点从 26% 推到 42%（`room.css`
  > `.app-bg-light .app-bg-video`，同一条 `≤640px` 媒体查询里），深色
  > 不动。

  > **同日第二轮修复（用户截图复查，顶部仍有雾）**：42% 的裁切点治标不
  > 治本——它只是把死白露出来的位置往下挪了一截，视频本身"十个分带
  > 228-251、从头到尾近乎一片死白"这件事没有变，肉眼仍然是"上方有雾"。
  > 面纱数值不能再动（PALETTE.md 定版、两个主题共用也管桌面），mask
  > 百分比同理不管推到多少都还是那片死白——**雾的来源是浅色视频素材本身
  > 曝光过亮，不是曝光配方的问题，配方层面已经没有能再压的空间**。
  >
  > 定版修法（**取代**上面那条 42% 调整，不是叠加）：**浅色主题在
  > ≤640px 干脆不挂载这段视频**（`AppBackdrop.tsx` 的 `shouldMountVideo`，
  > 用跟 §15.7 别处一致的 `matchMedia('(max-width: 640px)')` 模式判断）。
  > `--surface-canvas` 浅色本来就是暖象牙 `#faf7f0`，叠加 `.app-bg-veil`
  > 浅色那份 rgba 暖白渐变（上薄下厚）自身就是"暖象牙画布 + 静态微
  > 渐变"，视频抽走后不需要另补一层静态素材。深色手机端视频保留
  > 不动——`app-bg-dark.mp4` 有真实的 179→85→0 亮度梯度，是浅色素材
  > 自己的曝光缺陷，深色不用陪绑；桌面浅色也保留视频，这条判据只看
  > "≤640px + 当前解析主题是 light"这一个组合。上面 26%→42% 那条 mask
  > 调整现在只在深色路径上还有意义（浅色路径视频已经不挂载，mask 选择器
  > 没有元素可匹配，留着不删是因为删掉不影响任何行为、且删掉需要重新
  > 核对深色那半段规则有没有被误伤，不值得为零收益改动冒险）。

#### 降级与验收

降级路径同 §15.4（断点换成 `min-width: 641px`）；验收同 §15.5
（1280px 双主题跑计数脚本 + 滚动渐显肉眼过 + reduced-transparency
模拟），另加：≤640px 回归确认移动白名单不受桌面块影响、视频文件缺失
时 console 无报错刷屏、`document.querySelectorAll('video')` 同屏只有
一个 `paused===false`。
