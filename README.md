**Crewmind — a self-hosted platform where a team commands AI agents from a group chat, not a solo copilot sidebar.**

<p align="center">
  <img src="./design/assets-restyle/shell-dark.png" alt="Crewmind shell — dark theme background" width="49%" />
  <img src="./design/assets-restyle/empty-dark.png" alt="Crewmind empty state — dark theme background" width="49%" />
</p>

## 这是什么

Crewmind 是一个**自托管**的团队 AI Agent 协作平台。核心不是"一人一个 AI 助手"，而是**一个项目一个群聊，团队成员在群里共同指挥服务器端运行的 AI 同事**（Claude / Codex / DeepSeek 等多模型可插拔）——多个人可以在同一个任务运行中途插话、改指令、终止重来，冲突以提示而非静默覆盖的方式浮出水面。产出的文件落在群的共享工作区里，Office 文档可在浏览器里直接预览与在线编辑。

除了团队群聊模式，也有**个人工作台模式**：单独盯一个 agent 跑任务，能看到完整工具调用流、终端输出块、diff、审批与中断——不是只有一句"完成了"的黑箱。

服务器由你自己部署（笔记本 / VPS / 局域网里的一台机器都行），没有 Crewmind 云、没有账号体系，数据库、工作区文件、模型密钥全部留在你控制的机器上。

## 核心特性

- **群聊指挥 agent，多人共同施工**：项目群里 `@小柯`（管家）派活，管家选模型、匹配技能、优先复用在岗同事再雇佣新的；任务运行中途任何成员都能追加指令、终止重来，冲突走提示而不是静默合并
- **个人工作台模式**：单 agent 视角，工具调用流 / 终端块 / diff / 审批 / 中断一应俱全，过程可审计、可回放
- **多运行时可插拔**：Claude Agent SDK、Codex（本机 ChatGPT 订阅态）、OpenAI 兼容 API 三条直连运行时；外加第四条——桥接真正的 `codex-app-server` harness（沙箱、审批门、token 记账全部交给它），通过一层本地转译代理把 Responses API 请求改写成房间实际厂商需要的协议（Anthropic Messages / OpenAI chat-completions），让 Codex 的 harness 能力接到任意模型供给上
- **团队空间与模型额度治理**：按成员 / 群聊 / 厂商的用量看板，订阅态额度实时探测，单任务成本护栏
- **文档工作区**：agent 产出的文件是不可变版本快照，OnlyOffice / Gotenberg（可选 Docker）提供办公文档在线预览与编辑，没有 Docker 也能跑（退化为本机 LibreOffice 预览）
- **完整 IM 语义**：私聊、合并转发、消息撤回、已读定位、群列表未读预览、每用户私有群文件夹——群聊协作不是简配版聊天框
- **管理员后台 + 零依赖总控台**：`deploy/` 下双击即用的图形化部署工具，零第三方依赖、无构建步骤，环境检查 / 一键部署 / 起停 / 隧道 / 备份恢复全覆盖
- **三端**：Web / PWA（可"添加到主屏幕"）/ macOS 原生客户端（Tauri）

## 架构

Monorepo，四块拼起来：

```
packages/shared/    protocol.ts —— server 与 web 唯一的契约来源，先改协议再改实现
apps/server/         Fastify + ws + SQLite（better-sqlite3）+ 可插拔 agent 运行时
apps/web/            Vite + React + 纯 CSS 设计令牌（无 UI 框架）
deploy/              零依赖图形化部署总控台（console.mjs，起 127.0.0.1 本地 HTTP 服务）
```

服务端按域分层：REST 路由（房间 / 消息 / 成员 / 文件夹）、WebSocket 枢纽（鉴权、在线态、`@agent` 派发、撤回/已读/预览帧）、任务调度（并行槽位、每任务会话、上下文增量选取）、可插拔运行时（claude / codex / openai + harness 桥接）、文档转换与版本库、备份恢复。详见 [ARCHITECTURE.md](./ARCHITECTURE.md)。

## 技术栈

Node.js 20+ · TypeScript · Fastify · WebSocket (`ws`) · better-sqlite3 · React · Vite · Tauri（macOS 客户端）· Claude Agent SDK / Codex app-server / OpenAI 兼容协议 · OnlyOffice / Gotenberg（可选）

## 安全设计

模型厂商 API key 以 AES-256-GCM 加密后存库，密钥本身不进数据库、也不进迁移/备份包——只在服务器本地的 owner 密钥保护下解密使用。

## 状态

v0.1.x，活跃开发中，非发布态。

License: [Apache License 2.0](./LICENSE)

---

**English**

Crewmind is a self-hosted platform for teams to command server-side AI agents from group chats — not a one-person copilot sidebar. One group per project; anyone in the room can brief an AI coworker, redirect it mid-task, or stop it, and conflicting instructions surface as a prompt instead of being silently merged. A personal workbench mode is also available for driving a single agent with full visibility into its tool calls, terminal output, diffs, approvals, and interrupts.

Runtimes are pluggable: Claude Agent SDK, Codex (local ChatGPT subscription), and OpenAI-compatible APIs connect directly; a fourth path bridges the real `codex-app-server` harness through a local translation proxy that rewrites Responses API calls into whatever protocol the room's actual model provider speaks (Anthropic Messages or OpenAI chat-completions), so Codex's sandboxing and approval machinery can run on top of any provider. Everything — database, workspace files, provider keys — stays on the machine you run it on; there is no Crewmind cloud and no account system beyond your own server.

See the architecture section above and [ARCHITECTURE.md](./ARCHITECTURE.md) for the full technical breakdown.
