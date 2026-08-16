# Crewmind — 架构

自托管团队 agent 工作台：每个项目一个群聊，成员在群里 `@agent` 指挥服务器端 AI agent 干活（调研、改文档等），文件只存在服务器工作区，结果以消息/文件卡片返回群里。

## Monorepo 布局

```
packages/shared/   协议类型（唯一契约，server 与 web 都从这里导入）
apps/server/       Fastify + ws + better-sqlite3 + agent 运行时（端口 8787）
apps/web/          Vite + React + 纯 CSS 设计令牌（端口 5173，/api 与 /ws 代理到 8787）
deploy/            图形化部署控制台（零第三方依赖，见 deploy/README.md）
workspaces/        每个群一个工作区目录（运行时生成，git 忽略）
```

### 服务端分层

```
routes.ts              核心 REST（join / rooms / messages / 成员管理 / 群文件夹分配）
routes/                按域拆分的 REST：providers（模型供给）、preview（预览与版本）、
                       usage（用量/额度）、folders（每用户群文件夹）、purge（归档群
                       彻底删除）、account（资料/头像）、agents / skills / habits /
                       knowledge / schedules / search / backup / roles
wsHub.ts               WebSocket 枢纽：鉴权、房间、在线状态、@agent 派发，
                       以及撤回 / 已读 / 群预览（room_preview）帧
agent/manager.ts       任务调度入口：并行槽位、每任务会话、事件发射、产出扫描
agent/butler.ts        管家（小柯）：选模型、匹配技能、先复用后雇佣、派单公示
tasks/                 调度状态机、任务级会话存储、上下文增量选取、文件争用检测
agent/runtimes/        可插拔运行时：claude（Anthropic 兼容）/ codex（订阅态）/ openai（OpenAI 兼容）
agents/                常驻 agent：花名册、群记忆（任务摘要）、能力与上下文容量
providers/             厂商预设、价格表与成本估算、订阅态可用性探测、额度探测（quota）
preview/               文档转换（soffice / Gotenberg）、预览缓存、不可变版本库
backup/                备份与恢复（仅管理员）
```

## 关键决策

- **界面完全自研**：不引入 UI 框架，样式全部走 `tokens.css` 的 CSS 变量，保证可以整体换肤大改（v1 至今已整体换过五版皮肤，令牌架构没动过）。
- **协议是唯一契约**：`packages/shared/src/protocol.ts` 由架构层统一定稿，各功能模块只面向它编程；这也是多人/多 agent 并行施工不撞车的前提。
- **模型供给双轨**：
  - **API 态**：provider 记录里带 wire 格式（anthropic / openai）+ 可自定义 base URL + API key，官方/网关/中转/自建一视同仁。主流厂商（Anthropic、OpenAI、OpenRouter、DeepSeek、GLM、Kimi、Qwen、MiniMax）都有预设模板。
  - **订阅态**：调用服务器本机的 agent CLI 复用其登录态（Codex 用 ChatGPT 订阅、Claude Code 用 Claude 订阅），无需 API key。服务器是请求汇聚点：各终端把需求发到这台机器，由它统一发起模型调用。
- **每群一个工作区 + 会话连续**：agent 的 cwd 固定在该群的 workspace 目录，session id 按 `运行时:provider` 前缀隔离持久化，跨运行时不复用；resume 失败自动降级为新会话。
- **实时观看 = 事件流卡片**（不是屏幕共享）：运行时的工具调用转成 `agent_event` 广播给群成员，落库支持刷新回放。主流里默认只露出同事说的话和发的文件（IM 拟真，见 DESIGN.md §6.0），完整过程在消息旁的「过程」章与同事档案里，审计不丢。
- **任务即线程，多 agent 并行**：任务才是工作单位，也是协作单位。主聊天流里的 `@agent` 开一个新任务并起一个独立 agent 并行执行；带 `threadId` 的消息进入某个已有任务——这才是"多人共同指挥一个 agent"。每群并行上限默认 3（`CREWMIND_MAX_PARALLEL_TASKS`），超出排队并显示排位。
- **冲突只发生在线程内**：同一任务收到第二条指令时，问发送者「排队 / 合并进当前任务 / 取消当前改做你的」，15 秒无人应答默认排队。跨任务不存在冲突，因此不做仲裁。
- **任务可终止且必留痕**：任何成员都能终止任何任务，群里留下「X 终止了 Y 的任务」的系统消息——以归属可见代替权限管控。
- **工作区共用，版本兜底**：并行 agent 共享同一个群工作区（同项目的人本就该看到同一堆文件）；两个任务写同一文件时发提示而不阻塞，误伤靠不可变版本快照回滚。
- **agent 之间不互相说话，交接走产物**：一个 agent 通常能独立完成一件办公任务；任务确实太大时，前一个 agent 把结论写进 `outputs/`，人再让下一个 agent 基于那个文件继续。产物是交接界面——中间结果可检查、可追溯、能跨重启存活，同时天然消除了 agent 互相触发的死循环与失控成本。
- **文档只进不出**：上传文件落在工作区 `uploads/`，agent 产出的文件由任务结束时的扫描发现并推送为文件消息；每次改动捕获成不可变版本快照，预览产物走独立缓存目录（不污染工作区扫描）。

## 界面：UI v5「黑+紫」双主题

视觉规范的唯一权威是 **`apps/web/src/styles/DESIGN.md`**（v5 定稿），改任何 CSS 前先读它。要点：

- 双主题（浅 `#fbfafc` / 深 `#131118`，强调紫 `#7c3aed`/`#a78bfa`）**只有颜色不同**——圆角表、五级阴影、动效节奏完全同构。实心表面，零 blur、零背景光效、零颜色字面量。
- 组件只准引用语义令牌层，不许出现 `[data-theme]` 分支；主题靠 `<html data-theme>` 一个属性切换。
- IM 拟真（主流四形态白名单）与中文文本纪律是与皮肤无关的产品决策，历版沿用。

**素材管线**：静态图（头像徽章族、空状态插画）用本机 grok CLI headless 生成、逐张检查；氛围视频用 grok.com Imagine 生成后本机 ffmpeg 做无缝循环缝合（xfade 配方与 RMSE 验收口径都记录在案）。全部素材登记在 **`apps/web/public/art/MANIFEST.md`**，按「轮次」追加：新轮同名覆盖旧文件、旧轮标记退役但不删（历史靠 git），文件名与数量不变则 `src/` 零改动。头像池 18 只动物**勿扩容**——哈希取模会重排已有 agent 的脸。

## 消息契约（微信式群聊语义）

均以 `protocol.ts` 注释为准：

- **撤回**：只能撤自己的消息、限发出后 `RECALL_WINDOW_MS`（2 分钟）内；行保留、内容置空、渲染成系统行。撤回文件消息**不删除**共享文件夹里的文件——文件夹才是文件的真身，撤回只收回那条通告。
- **已读**：服务端存 `(userId, roomId) -> lastReadMessageId`，客户端用 `mark_read` 上报，只前进不倒退；自己发出（含上传、转发）即已读。「以下是新消息」分隔线由进群时的 `lastReadMessageId` 定格。
- **群列表预览**：`room_preview` 是**每用户**帧（未读是你自己的未读）：最后一条消息摘要、未读数（服务端封顶 99，UI 显示 99+）、是否 @ 我。摘要里撤回消息带显式 `recalled` 标志——客户端必须按标志分支，不许比对文案判撤回。
- **群文件夹**：每用户私有的侧栏分组（REST 五端点，随房间列表加载，无 WS 帧）。纯表现层：怎么分组不影响成员关系、未读与消息，折叠的文件夹在客户端聚合其下群的未读数。

## 成员与群的生命周期

- **管理员删除成员**：`DELETE /api/admin/users/:userId`——删账号/会话/群关系并断开在线连接；历史消息与文件按快照名保留，个人工作台归档；同名重注册是全新账号。
- **归档群彻底删除（purge）**：`DELETE /api/rooms/:id/purge`，仅管理员，且**必须先归档后 purge**——全站唯一真正不可逆的破坏性操作永远隔着两步。清掉该群全部数据表记录与工作区，仅保留用量记录（钱已经花了，账要留着）。

## 部署控制台（deploy/）

双击即用的图形化部署/启动工具：`console.mjs` 起一个只监听 127.0.0.1 的本地 HTTP 服务（零第三方依赖、无构建步骤），页面提供环境检查、`.env` 表单、一键部署（install → build → docker 可选 → 起服 → 健康检查，全程幂等）、起停/状态、打开工作台、可选隧道。生产模式 = 服务端 `tsx` 单次执行 + web `vite preview` 静态产物。详见 `deploy/README.md`。

## 三平台愿景

Crewmind 面向三种角色，但只有两套软件：

1. **成员平台** 与 2. **管理员平台**：**同一个 web 应用的两个权限视图**——成员看到聊天工作台，管理员多一个 `#/admin` 后台（`isAdmin` 门禁）。未来扩成三端（网页 / iOS / macOS）：业务逻辑与数据全在服务端，客户端只是壳，同账号跨端天然同步，不需要任何同步协议。原生端走现有的 Bearer token 通道；web 端在部署前改为双模鉴权（HttpOnly cookie + 原生 token 并存，见 docs/ROADMAP.md）。
3. **总控面板**：**服务器拥有者**的运营工具，与上面两个平台服务的"团队用户"不同角色。由 `deploy/` 部署控制台演进而来——从"装机工具"长成运营台：用户库查看、重置密码、邀请码、三端版本选择性更新、备份集成（路线见 docs/ROADMAP.md）。

## 外部访问

`./scripts/tunnel.sh` 起一条 Cloudflare 隧道，把本机的 Web 端暴露成一个 HTTPS 地址供团队试用，并自动把域名写进 `.env` 的 `CREWMIND_ALLOWED_HOSTS`/`CREWMIND_ALLOWED_ORIGINS`（首次运行后需重启两个 dev server）。

这是**试用用的权宜之计，不是部署**：地址是公开的，真正的门是邀请码注册与每人独立的密码。服务端 CORS 是白名单制，只放行本地来源与显式配置的隧道域名。

## 运行

```
cp .env.example .env
npm install
npm run dev:server
npm run dev:web        # 浏览器打开 http://localhost:5173
```

不想手动跑命令的话，双击 `deploy/Crewmind 控制台.command`（macOS）或 `deploy/crewmind-console.sh`（Linux）走图形控制台。

`.env` 关键项见 `.env.example`：`CREWMIND_RUNTIME` 选 `claude` 或 `codex`；codex 走本机 ChatGPT 登录态无需 API key；API 态填 `ANTHROPIC_API_KEY` 和可选的 `ANTHROPIC_BASE_URL`。provider 也可以起服后在管理后台里配置（存库，`.env` 只做首启种子）。

文档预览默认用本机 LibreOffice；生产环境设 `CREWMIND_GOTENBERG_URL` 改走 Gotenberg 容器；在线编辑需要 OnlyOffice 容器（均见 `docker-compose.yml`，Docker 可选，装不上只是预览/编辑降级）。

## 注意

- 本仓库在内置盘开发（exFAT 外置盘不支持 symlink，npm 无法正常工作）。
- 协议变更只改 `packages/shared/src/protocol.ts`，两端跟随编译报错修正。
- API key 存在服务端，返回给客户端的 Provider 对象只暴露 `hasApiKey`，绝不序列化 key 本身。
