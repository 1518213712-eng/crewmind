# beautifui.dev 组件取样笔记

来源：https://www.beautifului.dev/（MIT License）。19 个组件全部通过站点每张卡片右上角
`<>` 按钮打开的 modal 取得完整 TSX 源码（`[role="dialog"] pre` 的 `innerText`），
逐个存档在本目录，文件名照 modal 标题栏里的 `components/XXX.tsx`。**19/19 全部取全，无缺失。**

两个组件引用了站点私有的第三方包/内部组件，源码依旧完整抄录，仅供**视觉与结构参考**，
不能直接安装依赖後编译：
- `PromptBar.tsx` — `import { createShader, playSweep, accentChain, ACCENTS } from "glimm"`（彩虹扫光 shader，私有包）
- `InsightCards.tsx` — `import { Liveline, ... } from "liveline"`（图表库，私有包）
- `SelectionActions.tsx` — `import { ... } from "iconoir-react"` + `@/components/atoms/Shimmer` + `@/components/atoms/StreamText`（站点内部组件，非公开）

这三个文件里的动效/图表实现思路仍然有效（渐变扫光、tooltip 定位、宽度动画），
落地时用 Crewmind 自己的等价实现（CSS 动画 / 简单 SVG 折线）替代私有依赖。

## 19 组件清单 → Crewmind 场景映射

| # | beautifui.dev 组件 | 源文件 | Crewmind 场景 | 落地要点 |
|---|---|---|---|---|
| 01 | Loading State | `LoadingState.tsx` | 运行中指示 | 像素网格 loader + shimmer 文案 + 等宽计秒，替代/补充现有 `.cm-breathe` 呼吸竖条、打字三点；三个变体（Drive/Dots/Orbit）挑一种做「同事正在处理」的通用小控件 |
| 02 | Thinking | `ThinkingState.tsx` | 任务过程视图（`<TaskProcessPanel>` / `<ThinkingTrace>`） | 可展开 trace，四变体（Steps/Reasoning/Search/Coding）对应任务过程里的思考态、搜索态、编码态；折叠头 + 竖线连接子步骤的形态直接可用 |
| 03 | Streaming Text | `StreamingText.tsx` | agent 回复（`<ChatMessageBubble kind="agent">`） | 逐词流式 + 行内来源 chip + 动作按钮行 + 追问 pill；来源 chip（含站点小图标）对应 Crewmind「引用」场景，追问对应"下一步建议" |
| 04 | Approval Card | `ApprovalCard.tsx` | 冲突仲裁 / 人工确认（`conflict_prompt` 弹窗） | 单题分页 + 环形点分页器 + 自定义输入兜底；比现有 `conflictDialog.css` 更轻量、可直接照抄分页交互 |
| 05 | Tool Chips | `ToolChips.tsx` | 工具轨迹（`.task-step-chips`） | 行内 chip 流 + 逐行展开细节 + 收尾文件 diff chip 组；和 DESIGN.md §6.2 描述的"chip 流"高度一致，是这次复刻的核心参照 |
| 06 | Task Rows | `TaskRows.tsx` | 任务列表 / 同事栏任务清单 | 环形进度徽标（数字/spinner）+ 状态徽标（绿勾/红叉）+ 可展开子步骤；Capsules/List 两种密度对应"同事栏紧凑列表"与"任务中心宽松列表" |
| 07 | Chat | `ChatComposer.tsx` | 聊天区 + composer 整体容器 | tabs + 消息流 + 底部输入槽一体卡片；用户气泡靠右灰底、agent 回复带来源小字，和 Crewmind IM 拟真（§6.0）的形态基本对应 |
| 08 | Prompt Bar | `PromptBar.tsx` | composer（`Composer.tsx`） | @ 数据源 / \/ 命令菜单、模型选择器、附件 chip、听写态；这是 composer 视觉复刻的主参照，私有 shader 效果不移植，改用简单 hover 反馈 |
| 09 | Recommendation Card | `RecommendationCard.tsx` | 管家派单卡（butler_plan 特写卡） | 信号强度条 + 备选方案抽屉 + 主/次按钮；比现有特写卡更清楚地区分"推荐/备选/确认"三段 |
| 10 | Context Cards | `ContextCards.tsx` | 群知识（`roomMemory.css` / 知识引用） | 检索片段卡 + 来源徽标 chip（PDF/CSV 等文件类型色块），对应 Crewmind 的 `<FileBadge>` 语言，可直接对表 |
| 11 | Diff Table | `DiffTable.tsx` | 文件版本对比 | 表格行按状态染色（红=删除/绿=新增）+ 删除线 + 展开新增行动画；用于"agent 改了什么"的结构化对比场景 |
| 12 | Records Table | `RecordsTable.tsx` | 管理后台表格（`admin.css` / `adminPages.css`） | 复选框选择、可排序表头、sticky 首列、彩色标签系统、底部计算行；后台记录类页面（成员/账单/日志）的表格骨架参照 |
| 13 | Filter Table | `FilterTable.tsx` | 管理后台表格（筛选态） | 状态 chip 直接过滤表格行 + grid-template-rows 展开动画；和 Records Table 搭配覆盖后台表格的"总览+筛选"两态 |
| 14 | Sidebar Nav | `SidebarNav.tsx` | 侧栏（`sidebar.css` / `MainLayout.tsx`） | workspace 头像方块 + 快捷搜索 + 分组 + 计数徽章 + 单一滑动高亮块；这是侧栏视觉复刻的主参照 |
| 15 | Search | `SearchList.tsx` | 搜索面板（`searchPanel.css`） | 输入行 + 清除按钮 + 空状态；比现有搜索面板更紧凑，空状态图标+两行文案的形态可直接抄 |
| 16 | Insight Cards | `InsightCards.tsx` | 用量统计（`usage.css`） | 翻页卡片 + 迷你折线图 + tooltip + 分段切换；图表库是私有依赖，落地时用简单 SVG polyline 或已有图表方案替代 |
| 17 | Code Block | `CodeBlock.tsx` | 原始命令（任务卡里展开的 shell/diff 块） | 表格式行号 + 逐行流式 + 语法着色（关键字/字符串/函数名/暗淡符号四色）+ 复制按钮态；比现有 `.task-raw-command` 更精细的配色分级 |
| 18 | Fine-tune Card | `FineTuneCard.tsx` | 暂无直接对应 | 可拖拽数值 scrub 输入 + 分段控件 + 下拉菜单；Crewmind 目前没有"参数微调"场景，先存档，未来若做 agent 行为参数面板可复用 |
| 19 | Selection Actions | `SelectionActions.tsx` | 消息选择操作（`messageSelect.css`） | 选中文本下方浮出的胶囊工具条（Explain/Improve/Shorten/Tone/Grammar）+ 流式改写结果；和现有"消息选择操作"面板的定位一致，可作胶囊条视觉参照 |

## 通用视觉/结构观察（供 tokens 与 DESIGN 草案引用）

- 卡片统一容器：`rounded-card bg-surface shadow-card`，内部分区一律 `border-b border-line`，不叠加第二种底色。
- 三种复用的卡片内边距类：`primitive-card-pad`（正文区）、`primitive-card-bar`（标题栏，带 `border-b`）、`primitive-card-footer`（底部工具栏，常配 `bg-inset`）。这三个类在多个组件里反复出现，值得在 Crewmind 里落成同名工具类。
- 语义色三件套模式反复出现：`bg-X` / `bg-X-tint` / `text-X`，X ∈ {green, orange, red, accent}；深浅两色配合徽标背景+文字，是"低调状态提示"的标准写法。
- chip 统一语言：`rounded-chip`（默认）或 `rounded-full`（pill 变体），配 `shadow-hairline` 或 `shadow-btn`，不额外加边框。
- 所有可展开区域用同一套动画语法：`grid-template-rows: 0fr → 1fr` + `opacity 0 → 1`，`transition-timing-function: cubic-bezier(0.23,1,0.32,1)`，比 max-height 方案更平滑，Crewmind 折叠面板（任务卡展开等）可以对齐这个曲线。
- 全站过渡时长集中在 100–400ms，交互反馈（hover/active）100–200ms，内容进场 250–450ms，和 Crewmind v4 的 crisp/normal 两档节奏接近，无需大改。
- 数字一律 `tabular-nums`；表格/统计场景尤其密集。
- 图标全部内联 SVG，`stroke="currentColor"`，描边宽度集中在 1.8–2.5，和 Crewmind 现有 Icons.tsx 的 1.5 描边定位不同——v5 若要"像"就得整体调粗一档，或至少工具轨迹/composer 一类小图标调到 1.8–2.2。
