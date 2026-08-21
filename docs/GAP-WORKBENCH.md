# 工作台 · 对标差距清单（R1 调研，2026-08-21）

> 用户定的目标：**「工作台要像 Claude、Cursor、Codex 这种 agent 一样，他们有的我们都要有」**。
> 这份文档是**派工书**，不是感想。每条差距 = 一句话规格 + 涉及模块 + 量级 + 对标出处。
> 结论基于：登录实测（验收员小验 / `小云` 会话，未发消息）+ 读码（`apps/web/src/components/workbench/`、
> `workitems/`、`utils/workbenchStream.ts`、`packages/shared/src/protocol.ts`、`apps/server/src/harness/`、
> `agent/manager.ts`、`agent/runtimes/`）+ 三家 2026 现役能力检索。

---

## 1. 现状快照：工作台今天到底有什么

实测界面（`WorkbenchView.tsx` 459 行 / `WorkbenchList.tsx` 232 行）：

| 区域 | 今天有的 |
|---|---|
| 顶栏 | 同事头像（点开档案）、名字、状态药丸（运行中/排队中/空闲）、上下文百分比仪表、**只读**模型 chip、「中断」按钮、信息抽屉（工具次数/改动文件数/耗时/模型/上下文） |
| 主流 | 消息 + 过程原子合排（`ProcessTimeline`）：`ToolChip`（思考/运行/调用，点开看原文）、`TerminalBlock`（命令输出尾部）、`DiffCard`（单文件 unified diff + 增删统计）、`ApprovalCard`（批准/拒绝，只有 askedOfId 可点）。人类气泡复用群聊样式，长按/右键 → 仅「复制」 |
| 输入 | 回形针上传单文件、单行自增 textarea、Enter 发送。运行中发送自动带 `taskId` → 服务端 `turn/steer` |
| 侧栏 | 搜索会话（**打开的是全局 SearchPanel，不是工作台作用域**）、新会话、「进行中 / 最近」两分区、行显示同事名+最新任务 prompt |
| 移动端 | `MainLayout` 有独立 mobile 分支 + 返回键，列表/会话两屏 |

### 1.1 ★ 必须先知道的两个前提（不知道会派错工）

**(a) 过程流现在基本是空的。** 只有 `harness` 运行时（`runtimes/harness.ts`）会吐真 item：命令+退出码+输出、
逐文件 diff、reasoning 流、`approval_prompt`、`turn/steer`。另外三个运行时（claude/codex/openai）**只会在工具
跑完后补一个零宽度的 `kind:'tool'` item**（`manager.ts` `onToolUse` 注释写明「不伪造不存在的时间差」），
且**从不发 approval**。而 harness 默认关闭：需要 `CREWMIND_HARNESS=1` + `CREWMIND_CODEX_APPSERVER_BIN`，
且只支持 DeepSeek(chat) / Anthropic(messages) 两种方言。**当前 dev `.env` 是 `CREWMIND_RUNTIME=codex`，
harness 未开** → 实测会话里的 chip/终端/diff/审批一件都不会出现。
凡是「优化 diff 卡 / 终端 / 审批体验」的活，**先确认验收环境把 harness 打开**，否则验收员看不到任何东西。

**(b) 工作台的流丢事件。** `buildWorkbenchStream()` 只认三种东西：ChatMessage、`item_*`、`approval_*`。
`buildTimeline()` 交给它的其余任务事件**全部被静默丢弃**。已核对确实会丢的：
`task_error`（服务端确认**不落聊天消息**，只发事件）、`file_output`（产出文件）、`file_version`、
`agent_alert`、`agent_context_warning`、`file_lock_wait/resolved`、`capability_prompt/resolved`、`task_cancelled`。
**后果：任务失败在工作台是完全无声的**——流里什么都不出现，顶栏状态药丸也只认 running/queued/idle，
出错会显示「空闲」。这是本次调研发现的最严重的单点缺陷。

---

## 2. 三家对标盘点

（Claude = claude.ai + Claude Code CLI/web/mobile；Cursor = Agent/Plan/Background Agents；Codex = ChatGPT Codex app + CLI）

| 维度 | Claude | Cursor | Codex | Crewmind 工作台 |
|---|---|---|---|---|
| 重命名/删除/时间分组 | ✓ | ✓ | ✓ | **F1 线在建**（`PATCH /api/rooms/:id` 已定协议） |
| 会话搜索 | 全历史搜索 | ✓ | ✓ | ✗ 复用全局搜索，且 workbench 房名是占位「工作台会话」，搜不出 |
| 多会话并行 | web 并行 cloud session | Background Agents（各自 VM/分支） | 云端并行任务 | 部分：能开多会话，但切到群聊模式后完全看不到有几个在跑 |
| fork / 分支 | 悬停消息 → Fork from here；CLI `/branch` | ✗ | ✗ | ✗ |
| 归档 | ✓ | ✓ | ✓ | ✗（群聊有「已归档」区，工作台没有） |
| 文件/图片投喂 | 拖拽、粘贴截图、@文件 | @file / @folder / @web | 仓库即上下文 | 仅回形针单文件，**无粘贴截图、无拖拽、无上传中态** |
| 上下文引用 | @path | @符号族 | AGENTS.md | ✗ |
| 上下文压缩 | `/compact`、自动压缩 | 312K 有效上下文 + 自动 | 自动 | 只有一个**只读**百分比仪表，满了没有任何动作 |
| 记忆 | 全量用户记忆（2026-03 全民开放）、Projects | Rules / Memories | Skills / AGENTS.md | 群聊有 `RoomMemoryPanel`；**工作台无入口**，且 S4 明确首轮跳过群公共记忆 |
| 计划 / todo 列表 | TodoWrite 常驻清单 | Plan Mode 生成可编辑计划 | 任务清单 | ✗ harness 的 `plan` item 被降级成一枚普通 tool chip（`items.ts` case 'plan'） |
| diff 审阅 | 审阅+接受/拒绝 | 逐 hunk 接受/拒绝、全量 diff 视图 | 手机上审 diff 是核心卖点 | 只读 diff 卡，无逐 hunk、无完整文件、超 24KB 只剩统计数字（协议注释说「UI 按需再取」，**取的接口不存在**） |
| 终端呈现 | ✓ | ✓ | ✓ 实时终端输出 | 只读尾部 pre，无 ANSI、无复制、无展开全量 |
| 思考展示 | 折叠思考块 | ✓ | ✓ | reasoning 挤在一行 chip 里 |
| 打断 | Esc | ✓ | ✓ | ✓ 有 |
| 中途纠偏 (steer) | ✓ | ✓ | 手机改方向 | ✓ 有（`turn/steer`） |
| 回滚 / checkpoint | `/rewind`（代码/对话/两者） | 每步快照，一键回到第 4 步 | ✓ | ✗（有 `GET .../files/versions` 只读+下载，**无 restore 接口**） |
| 重试 | ✓ | ✓ | ✓ | `actions.retryTask` 已实现，**只有群聊 TaskCard 有按钮**，工作台没有入口 |
| 编辑上一条重发 | ✓ | ✓ | ✓ | ✗ |
| 权限档位 | default / plan / acceptEdits / bypass | Ask / Agent / 自动 | 只读/自动/全自动 | ✗ 写死 `approvalPolicy:'on-request'` + `sandbox:'workspace-write'`（`harness.ts` `openThread`），用户不可选 |
| 「以后都允许」 | ✓ | ✓ | ✓ | ✗ ApprovalCard 只有批准/拒绝 |
| 工件预览 / 工作区 | Artifacts（可编辑、可 fork） | 编辑器本体 | PR / 文件树 | ✗ 工作台**没有工作区任何入口**（群聊有 `FilesPanel`+`FilePreviewPane`+`OfficeEditor`） |
| 导出 / 分享 | ✓ | ✓ | ✓ PR | ✗ |
| 快捷键 | 大量 | 大量 | 大量 | 全站只有 Cmd/Ctrl+K 全局搜索 |
| slash 命令 | 90+ | ✓ | ✓ | **全站零** |
| 模板 / 预设 | 自定义 slash / Projects | Rules | Skills | ✗ |
| 定时任务 | ✓ | ✓ | ✓ | 服务端已有 `/api/rooms/:id/schedules` + `SchedulePanel`；**工作台无入口** |
| 模型切换 | 会话内切 | 会话内切 | 会话内切 | header model chip 是**死的 span**；`PATCH /api/rooms/:id/model` + `ModelPicker` 都已存在 |
| 移动端 | 完整 app + `/teleport` 跨端接续 | ✗ | 2026-05 上手机：审批/看 diff/改方向/看终端 | 有响应式形态；**无推送通知**、无下拉刷新、无行侧滑 |

---

## 3. 差距清单（按性价比分波）

### Wave A — 高频刚需，现有架构直接做，不动协议

| # | 规格（一句话） | 涉及模块 | 量级 | 对标 |
|---|---|---|---|---|
| A1 | **流里补齐被丢弃的事件**：`task_error`（红色失败块 + 错误文本 + 重试按钮）、`file_output`/`file_version`（产出文件卡）、`agent_alert`、`agent_context_warning`、`task_cancelled` 各渲染一个块 | `utils/workbenchStream.ts`（放行这些事件）、`workitems/` 新增 `OutcomeBlock`/`FileOutputCard`、`WorkbenchView` | **M** | 三家都会明确报错 |
| A2 | 顶栏状态药丸补 `error`/`done` 两态（现在出错显示「空闲」） | `WorkbenchView.tsx` statusPill | **S** | — |
| A3 | **重试入口**：失败/中断块上放「重试」，调已有 `actions.retryTask` | `WorkbenchView` + A1 的块 | **S** | 三家 |
| A4 | **模型 chip 可点** → 弹已有 `ModelPicker`，走 `PATCH /api/rooms/:id/model` | `WorkbenchView`、复用 `ModelPicker.tsx` | **S** | 三家会话内切模型 |
| A5 | **工作区抽屉**：顶栏加「文件」按钮，挂已有 `FilesPanel`（含预览/版本/OnlyOffice 编辑） | `WorkbenchView`、复用 `FilesPanel.tsx` | **S** | Cursor 文件树 / Codex 文件视图 |
| A6 | **定时任务入口**：信息抽屉里加一节，挂已有 `SchedulePanel`（API 已按 roomId 就绪） | `WorkbenchView`、复用 `SchedulePanel.tsx` | **S** | 三家 |
| A7 | **粘贴截图 + 拖拽上传 + 上传中态**：把群聊 `Composer` 的 `handlePaste`/`ImageAnnotator`/uploading 状态搬进工作台输入框（现在上传是静默的，成功失败都没反馈） | `WorkbenchView` composer 段、复用 `ImageAnnotator.tsx` | **M** | Claude 拖拽/粘贴 |
| A8 | **@ 引用工作区文件**：输入框打 `@` 弹文件列表（`GET /api/rooms/:id/files` 已有），选中把 relPath 插进文本 | `WorkbenchView`、参考 `Composer.tsx` 的 mention 弹层实现 | **M** | Cursor `@file` / Claude Code `@path` |
| A9 | **已完成步骤折叠**：`ProcessTimeline` 连续已完成原子超过 N 个自动折叠成「N 步已完成 ▸」，长会话不再无限平铺 | `workitems/ProcessTimeline.tsx`（用现成的 `density` 档位） | **M** | 三家默认折叠历史步骤 |
| A10 | **思考块独立呈现**：reasoning 不再挤 chip，改成可折叠的思考段落（running 时接 `item_delta` 打字机） | `workitems/ToolChip.tsx` 拆出 `ReasoningBlock` | **S** | Claude/Cursor 思考折叠块 |
| A11 | **终端块补复制/展开全量/等宽 ANSI** | `workitems/TerminalBlock.tsx` | **S** | Codex 实时终端 |
| A12 | **diff 卡补「复制」「折叠上下文行」「跳到文件」** （逐 hunk 接受留 Wave C） | `workitems/DiffCard.tsx` | **S** | Cursor diff 审阅 |
| A13 | **流底部活动行**：运行中在流末尾常驻一行「正在…· 已用 XX 秒 · Esc 中断」，不用只盯顶栏 | `WorkbenchView` | **S** | Claude Code spinner 行 |
| A14 | **快捷键**：Esc 中断、Cmd/Ctrl+N 新会话、Cmd/Ctrl+↑/↓ 切上下会话、Cmd/Ctrl+Enter 强制开新任务（不 steer） | `MainLayout.tsx`（Cmd+K 那处已有全局监听）、`WorkbenchView` | **S** | 三家 |
| A15 | **本地 slash 命令**（纯前端，不进协议）：`/新会话` `/中断` `/重试` `/模型` `/文件` `/清空输入`，输入框打 `/` 弹菜单 | `WorkbenchView` composer + 一个小 registry 文件 | **M** | Claude Code 90+ 命令 |
| A16 | **工作台作用域搜索**：侧栏「搜索会话」改成本地过滤（同事名 / 最新 prompt / 会话名），不再打开全局 SearchPanel；顺带把 workbench 房间在搜索索引里的显示名换成同事名 | `WorkbenchList.tsx`、`apps/server/src/search/index.ts`（房名索引） | **M** | 三家会话搜索 |
| A17 | **归档区**：工作台侧栏底部加「已归档」折叠区，复用群聊 `RoomList` 的归档实现 | `WorkbenchList.tsx` | **S** | 三家 |
| A18 | **跨模式运行指示**：`ModeSwitch` 的「工作台」页签显示「N 个在跑」（现在只有群聊侧有未读徽章） | `workbench/ModeSwitch.tsx`、`MainLayout.tsx` | **S** | Cursor 后台任务计数 |

### Wave B — 要新协议帧 / 服务端配合

| # | 规格 | 涉及模块 | 量级 | 对标 |
|---|---|---|---|---|
| B1 | **计划 / todo 常驻面板**：协议加 `WorkItemKind 'plan'`（或独立 `task_plan` 帧，字段 `steps[{text,status}]`），`harness/items.ts` 的 `case 'plan'` 改为解析成结构化步骤，工作台顶部常驻一块随进度打勾 | `protocol.ts`、`harness/items.ts`、`manager.ts`、新 `workitems/PlanBoard.tsx` | **L** | Claude TodoWrite / Cursor Plan Mode |
| B2 | **完整 diff 按需拉取**：新增 `GET /api/rooms/:id/items/:itemId/diff`，兑现协议里「超上限只留 diffStat，UI 按需再取」这句话（现在无接口） | `protocol.ts` REST 段、`apps/server/src/routes/`、`DiffCard` | **M** | Cursor 全量 diff |
| B3 | **审批「本次会话内都允许这类」**：`resolve_approval` 加 `scope: 'once' \| 'session'`，服务端按 taskId 记住 | `protocol.ts`、`manager.ts` approvals 段、`runtimes/harness.ts`、`ApprovalCard` | **M** | 三家 always-allow |
| B4 | **编辑上一条消息重发**：撤回自己最后一条 + 重开 turn（`recall_message` 已有，缺「编辑并重发」的组合动作与 UI） | `protocol.ts`、`manager.ts`、`WorkbenchView` | **M** | 三家 |
| B5 | **上下文压缩**：`contextUsage` 到阈值时给一个「压缩上下文」动作，服务端复用 `agent/summarize.ts` 生成摘要并重开 thread | `protocol.ts`、`agent/summarize.ts`、`manager.ts`、`WorkbenchView` 仪表变可点 | **L** | Claude `/compact` |
| B6 | **会话记忆**：工作台版「本会话长期偏好」，工作台加入口（群聊 `RoomMemoryPanel` 的个人化变体；注意 S4 定的「workbench 首轮跳过群公共记忆」不能倒退） | `RoomMemoryPanel.tsx`、`knowledge/`、`agent/manager.ts` prompt 拼装 | **M** | Claude 全民记忆 / Cursor Rules |
| B7 | **导出会话**：整段流导出 Markdown（消息 + 计划 + diff + 终端） | 新增 REST 或纯前端序列化 `workbenchStream` | **M** | 三家 |
| B8 | **移动端推送**：审批待批 / 任务完成 / 任务失败走 PWA Web Push（Codex 手机端的核心价值就是「随时批」） | 新服务端推送模块、`apps/web` service worker、`protocol.ts` | **L** | Codex mobile |
| B9 | **prompt 模板 / 预设**：会话级常用指令收藏，`/` 菜单里可直接调用（A15 的服务端持久化版） | `protocol.ts`、新 REST、`WorkbenchView` | **M** | Claude 自定义 slash / Codex Skills |

### Wave C — 依赖 harness 全量接通或大改

| # | 规格 | 涉及模块 | 量级 | 对标 |
|---|---|---|---|---|
| C1 | **权限档位可选**：会话级选「只读 / 问我 / 自动接受编辑 / 全自动」，映射到 `thread/start` 的 `approvalPolicy` + `sandbox`（现在写死 on-request + workspace-write） | `harness.ts openThread`、`protocol.ts`、`WorkbenchView` 顶栏 | **L** | Claude 四档权限模式 |
| C2 | **checkpoint / 回滚**：每个 turn 打工作区快照，支持「回到第 N 步」（现有 `FileVersion` 只有 download，**没有 restore**；且要覆盖删除与新建文件） | `sharedfolder/`、新 restore REST、`protocol.ts`、`WorkbenchView` | **L** | Claude `/rewind`、Cursor 每步快照 |
| C3 | **逐 hunk 接受/拒绝 diff** | 依赖 C2 的快照语义 + harness 侧 patch 应用控制 | **L** | Cursor |
| C4 | **fork / 从某条消息开新会话**：复制 thread 上下文另开会话（harness `thread/resume` 语义 + 房间复制） | `harness.ts`、`manager.ts`、`protocol.ts`、`WorkbenchList` | **L** | Claude Fork from here / `/branch` |
| C5 | **让另三个运行时也吐真 item**（或明确「工作台只跑 harness」并在 UI 上说清楚）——不解决这条，Wave A 的过程呈现改进对多数部署不可见 | `runtimes/claude.ts`、`codex.ts`、`openai.ts`，或产品侧决策 | **L** | — |
| C6 | **上下文明细面板**（谁占了多少 token） | harness 用量上报 + `protocol.ts` + UI | **M** | Claude `/context` |
| C7 | **跨端接续**（手机开的会话回桌面继续） | 需要会话可移植语义 | **L** | Claude `/teleport` |

### 我们已有 / 在建的，**不要重复列进任务**

免 @ 直达（S4 已交付）、`approval_prompt` 审批卡、`turn/steer` 中途纠偏、`cancel_task` 中断、
消息复制菜单、同事档案入口、上下文百分比仪表（只读）、任务状态药丸、会话「进行中/最近」分区、
**会话重命名 / 删除 / 时间分组（F1 线施工中）**、群聊侧的 `FilesPanel` / `SchedulePanel` / `RoomMemoryPanel` /
`ModelPicker` / `ImageAnnotator`（组件都在，工作台只是没挂）。

---

## 4. 推荐的 Wave A 派工切分（四条线，文件所有权互不重叠）

按「谁碰哪些文件」切，避免并行施工撞车。四条线可完全并行。

**线 1 · 结果与控制（`WorkbenchView.tsx` 独占）** — A1(前端部分)、A2、A3、A4、A13、A18
拿下 `WorkbenchView.tsx` + `workbench/ModeSwitch.tsx`。这条线优先级最高：**任务失败无声**是当前最伤的缺陷。
只读复用 `ModelPicker.tsx`，不改它。

**线 2 · 过程呈现（`components/workitems/**` 独占）** — A9、A10、A11、A12
拿下 `workitems/` 整个目录 + `styles/workitems.css`。**开工前必须先把 harness 打开**
（`CREWMIND_HARNESS=1` + `CREWMIND_CODEX_APPSERVER_BIN`，provider 用 DeepSeek），否则一件都验不了。
`ProcessTimeline` 的 `density` prop 是既有折叠档位，别新造。

**线 3 · 输入与效率（composer + 快捷键）** — A7、A8、A14、A15
与线 1 同文件冲突（composer 在 `WorkbenchView.tsx` 里）→ **先让线 3 把 composer 抽成
`workbench/WorkbenchComposer.tsx`**，抽完两条线各管各的文件。抽取那一步要和线 1 串行（或线 1 先合）。
复用 `Composer.tsx` 的 mention 弹层与 `ImageAnnotator`，只读引用不改。

**线 4 · 侧栏与工作区（`WorkbenchList.tsx` + 面板挂载）** — A5、A6、A16、A17
拿下 `WorkbenchList.tsx`；A5/A6 只在 `WorkbenchView` 顶栏加两个按钮 + 条件挂载既有面板，
**改动点极小，需与线 1 约定各自只碰顶栏的哪一段**（建议线 1 做完顶栏重构后线 4 再挂）。
A16 会碰 `apps/server/src/search/index.ts` 的房名索引，是这条线唯一的服务端改动。

**串行约束（唯一的一条）**：线 3 的 composer 抽取 必须在 线 1 之后或之前明确排定，两者不能同时开工。
其余三条线文件不重叠，可同时跑。

**建议先做的三条**（如果只能派一批）：A1+A2+A3（失败可见 + 可重试）、A5（工作区入口）、A7（截图投喂）。
这三条覆盖了实测中最容易被用户第一时间撞到的三个空洞。
