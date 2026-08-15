# Crewmind — 架构

自托管团队 agent 工作台：每个项目一个群聊，成员在群里 `@agent` 指挥服务器端 AI agent 干活（调研、改文档等），文件只存在服务器工作区，结果以消息/文件卡片返回群里。

## Monorepo 布局

```
packages/shared/   协议类型（唯一契约，server 与 web 都从这里导入）
apps/server/       Fastify + ws + better-sqlite3 + agent 运行时（端口 8787）
apps/web/          Vite + React + 纯 CSS 设计令牌（端口 5173，/api 与 /ws 代理到 8787）
workspaces/        每个群一个工作区目录（运行时生成，git 忽略）
```

### 服务端分层

```
routes.ts              核心 REST（join / rooms / messages / files）
routes/providers.ts    模型供给：provider CRUD、连通性测试、模型清单、房间选模型
routes/preview.ts      文档预览与版本历史
routes/usage.ts        用量统计与预算
wsHub.ts               WebSocket 枢纽：鉴权、房间、在线状态、@agent 派发
agent/manager.ts       任务调度入口：并行槽位、每任务会话、事件发射、产出扫描
tasks/                 调度状态机、任务级会话存储、上下文增量选取、文件争用检测
agent/runtimes/        可插拔运行时：claude（Anthropic 兼容）/ codex（订阅态）/ openai（OpenAI 兼容）
providers/             厂商预设、价格表与成本估算、订阅态可用性探测
preview/               文档转换（soffice / Gotenberg）、预览缓存、不可变版本库
```

## 关键决策

- **界面完全自研**：不引入 UI 框架，样式全部走 `tokens.css` 的 CSS 变量，保证可以整体换肤大改。
- **协议是唯一契约**：`packages/shared/src/protocol.ts` 由架构层统一定稿，各功能模块只面向它编程；这也是多人/多 agent 并行施工不撞车的前提。
- **模型供给双轨**：
  - **API 态**：provider 记录里带 wire 格式（anthropic / openai）+ 可自定义 base URL + API key，官方/网关/中转/自建一视同仁。主流厂商（Anthropic、OpenAI、OpenRouter、DeepSeek、GLM、Kimi、Qwen、MiniMax）都有预设模板。
  - **订阅态**：调用服务器本机的 agent CLI 复用其登录态（Codex 用 ChatGPT 订阅、Claude Code 用 Claude 订阅），无需 API key。服务器是请求汇聚点：各终端把需求发到这台机器，由它统一发起模型调用。
- **每群一个工作区 + 会话连续**：agent 的 cwd 固定在该群的 workspace 目录，session id 按 `运行时:provider` 前缀隔离持久化，跨运行时不复用；resume 失败自动降级为新会话。
- **实时观看 = 事件流卡片**（不是屏幕共享）：运行时的工具调用转成 `agent_event` 广播给群成员，渲染为可折叠任务卡片，并落库支持刷新回放。屏幕/终端直播属于后续阶段。
- **任务即线程，多 agent 并行**：任务才是工作单位，也是协作单位。主聊天流里的 `@agent` 开一个新任务并起一个独立 agent 并行执行；带 `threadId` 的消息进入某个已有任务——这才是"多人共同指挥一个 agent"。每群并行上限默认 3（`CREWMIND_MAX_PARALLEL_TASKS`），超出排队并显示排位。
- **冲突只发生在线程内**：同一任务收到第二条指令时，问发送者「排队 / 合并进当前任务 / 取消当前改做你的」，15 秒无人应答默认排队。跨任务不存在冲突，因此不做仲裁。
- **任务可终止且必留痕**：任何成员都能终止任何任务，群里留下「X 终止了 Y 的任务」的系统消息——以归属可见代替权限管控。
- **工作区共用，版本兜底**：并行 agent 共享同一个群工作区（同项目的人本就该看到同一堆文件）；两个任务写同一文件时发提示而不阻塞，误伤靠不可变版本快照回滚。
- **agent 之间不互相说话，交接走产物**：一个 agent 通常能独立完成一件办公任务；任务确实太大时，前一个 agent 把结论写进 `outputs/`，人再让下一个 agent 基于那个文件继续。产物是交接界面——中间结果可检查、可追溯、能跨重启存活，同时天然消除了 agent 互相触发的死循环与失控成本。
- **文档只进不出**：上传文件落在工作区 `uploads/`，agent 产出的文件由任务结束时的扫描发现并推送为下载卡片；每次改动捕获成不可变版本快照，预览产物走独立缓存目录（不污染工作区扫描）。

## 管家是唯一入口

用户永远只找管家（`@agent`）。管家做四件事：选模型与推理强度、匹配技能与 MCP、**先复用后雇佣**一位常驻 agent、把决策公示成派单卡片。`@名字` 可以直接找某位 agent 追加要求——管家派完活后发现方向不对时用它，不必再绕一圈。

**agent 没有专精分工**。现代模型是通才，所以不存在"文档专员/调研专员"这一层；只有一份全局「工作准则」（开发者后台可编辑）和每个群的 `CREWMIND.md` 团队知识。agent 之间的差别只是**名字、模型和各自积累的记忆**——它们在群里存在的意义是让人看得见谁做过什么，是任务的归档分区。

**工作习惯表**让管家不必重复思考：同类任务命中既有习惯就直接沿用（零分类成本、行为一致），人可以在开发者后台查看与修改，改过的条目不会被自动覆盖。房间级的模型指定优先级高于习惯——那是人明确表达过的偏好。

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

`.env` 关键项见 `.env.example`：`CREWMIND_RUNTIME` 选 `claude` 或 `codex`；codex 走本机 ChatGPT 登录态无需 API key；API 态填 `ANTHROPIC_API_KEY` 和可选的 `ANTHROPIC_BASE_URL`。

文档预览默认用本机 LibreOffice；生产环境设 `CREWMIND_GOTENBERG_URL` 改走 Gotenberg 容器（见 `docker-compose.yml`）。

## 注意

- 本仓库在内置盘开发（exFAT 外置盘不支持 symlink，npm 无法正常工作）。
- 协议变更只改 `packages/shared/src/protocol.ts`，两端跟随编译报错修正。
- API key 存在服务端，返回给客户端的 Provider 对象只暴露 `hasApiKey`，绝不序列化 key 本身。
