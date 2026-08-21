# Crewmind

自托管的团队 AI 工作台。一个项目一个群，团队成员在群里把任务交给服务器端的 AI 同事；产出的文件留在该群的共享文件夹里。数据库、工作区与模型密钥都在你自己运行的那台机器上。

## 核心特性

- **群聊式协作**：在项目群中 `@小柯` 派活，管家负责选模型、匹配技能、优先复用在岗同事再雇佣新的；支持多轮对话、任务线程与多任务并行
- **IM 拟真**：撤回、已读与未读定位、群列表预览、合并转发、群文件夹（每用户）——像正常聊天软件一样用
- **服务器端工作区**：agent 在每群独立的工作区运行，文件只存在服务器；改动捕获为不可变版本快照，支持办公文档预览与在线编辑（OnlyOffice 可选）
- **多厂商模型供给**：API 态（Anthropic/OpenAI 兼容 + 自定义 base URL）与订阅态（本机 Codex / Claude Code 登录态，无需 API key）双轨，管理后台配置
- **用量与额度**：按成员/群聊/厂商的消耗看板、订阅额度实时探测、单任务成本护栏
- **双主题界面**：黑紫 v5 双主题（规范见 `apps/web/src/styles/DESIGN.md`），纯自研 CSS 令牌体系
- **图形部署控制台**：`deploy/` 双击即用，环境检查、一键部署、起停与日志

## 路线图

已立项事项与技术债见 [docs/ROADMAP.md](./docs/ROADMAP.md)。

## 快速开始

### 环境要求

- Node.js >= 20

### 安装与运行

1. 克隆仓库并进入目录
2. 配置环境变量：
   ```bash
   cp .env.example .env
   ```
   编辑 `.env`：
   - `ANTHROPIC_API_KEY`：Anthropic API key（如使用 Claude 运行时则必须）
   - `CREWMIND_RUNTIME`：设为 `claude`（默认）或 `codex`（本机 ChatGPT）
   - 如使用中转 API，配置 `ANTHROPIC_BASE_URL`

3. 安装依赖：
   ```bash
   npm install
   ```

4. 启动服务器（另开一个终端）：
   ```bash
   npm run dev:server
   ```
   服务器运行在 `http://localhost:8787`

5. 启动 Web 前端：
   ```bash
   npm run dev:web
   ```
   浏览器打开 `http://localhost:5173`，注册账号即可（第一个注册的人自动成为管理员，可用 `CREWMIND_BOOTSTRAP_CODE` 锁住这个窗口）

不想手动跑命令：双击 `deploy/Crewmind 控制台.command`（macOS）或 `deploy/crewmind-console.sh`（Linux）打开图形部署控制台。Docker 可选：`docker compose up -d gotenberg onlyoffice` 提供更好的文档预览与在线编辑，没有也能跑（预览退化为本机 LibreOffice）。

## 架构

Crewmind 是一个 monorepo 项目，分为三个主要包：

- **packages/shared**：Protocol 定义，是 server 与 web 的唯一契约
- **apps/server**：Fastify + WebSocket + SQLite + Claude Agent SDK，运行在端口 8787，管理群聊消息、agent 任务队列和工作区文件
- **apps/web**：Vite + React + 纯 CSS，运行在端口 5173，提供群聊界面和任务实时反馈

详见 [ARCHITECTURE.md](./ARCHITECTURE.md)。

## 贡献

感谢参与开发！请先阅读 [CONTRIBUTING.md](./CONTRIBUTING.md) 了解开发工作流。

简要流程：
- 环境准备：`npm install` 后 `npm run dev:server` 和 `npm run dev:web`
- 修改协议前先读 `packages/shared/src/protocol.ts` 的注释，改动需同步 server 和 web
- 提交前运行 `npm run typecheck` 和 `npm run build -w @crewmind/web`
- 提交信息遵循 Conventional Commits，例如 `feat:` / `fix:` / `refactor:`

## 许可证

[Apache License 2.0](./LICENSE)

---

# Crewmind

Self-hosted team AI agent workspace. One group chat per project, where team members command server-side agents to handle documents and research.

## Core Features

- **Group chat collaboration**: Command AI via `@agent` in project channels — multi-turn dialogue, task threads, concurrent agents; a butler agent picks models, matches skills, and reuses colleagues before hiring new ones
- **IM realism**: Message recall, read state and unread anchors, room-list previews, merged forwarding, per-user room folders — it works like a normal chat app
- **Server-side workspaces**: Agents run in per-room workspaces; files live on the server only. Every change is captured as an immutable version snapshot, with office-document preview and optional online editing (OnlyOffice)
- **Multi-vendor model supply**: API providers (Anthropic/OpenAI-compatible with custom base URLs) and subscription runtimes (local Codex / Claude Code login state, no API key) side by side, configured in the admin dashboard
- **Usage and quotas**: Consumption dashboards by member/room/vendor, live subscription-quota probes, per-task budget guardrails
- **Dual-theme UI**: Black-and-violet v5 dual theme (spec in `apps/web/src/styles/DESIGN.md`), hand-rolled CSS token system with no UI framework
- **Graphical deploy console**: Double-click `deploy/` console for environment checks, one-click deploy, start/stop and logs

## Roadmap

Planned work and technical debt live in [docs/ROADMAP.md](./docs/ROADMAP.md).

## Quick Start

### Requirements

- Node.js >= 20

### Installation & Running

1. Clone the repository and navigate into it
2. Set up environment variables:
   ```bash
   cp .env.example .env
   ```
   Edit `.env`:
   - `ANTHROPIC_API_KEY`: Anthropic API key (required if using Claude runtime)
   - `CREWMIND_RUNTIME`: Set to `claude` (default) or `codex` (local ChatGPT)
   - If using a relay API, configure `ANTHROPIC_BASE_URL`

3. Install dependencies:
   ```bash
   npm install
   ```

4. Start the server (in a separate terminal):
   ```bash
   npm run dev:server
   ```
   The server runs at `http://localhost:8787`

5. Start the web frontend:
   ```bash
   npm run dev:web
   ```
   Open `http://localhost:5173` in your browser and register an account (the first registered user becomes the admin; set `CREWMIND_BOOTSTRAP_CODE` to lock that window)

Prefer not to run commands: double-click `deploy/Crewmind 控制台.command` (macOS) or `deploy/crewmind-console.sh` (Linux) to open the graphical deploy console. Docker is optional: `docker compose up -d gotenberg onlyoffice` enables better document preview and online editing; without it, preview falls back to local LibreOffice.

## Architecture

Crewmind is a monorepo with three main packages:

- **packages/shared**: Protocol definitions, the single source of truth for server-web contracts
- **apps/server**: Fastify + WebSocket + SQLite + Claude Agent SDK, listens on port 8787, manages group chat messages, agent task queues, and workspace files
- **apps/web**: Vite + React + vanilla CSS, runs on port 5173, provides the chat UI and real-time task feedback

See [ARCHITECTURE.md](./ARCHITECTURE.md) for details.

## Contributing

We'd love your help! Please read [CONTRIBUTING.md](./CONTRIBUTING.md) first to understand the development workflow.

Quick overview:
- Setup: `npm install` then `npm run dev:server` and `npm run dev:web` in separate terminals
- Before modifying the protocol, read the comments in `packages/shared/src/protocol.ts`; changes must sync between server and web
- Before committing, run `npm run typecheck` and `npm run build -w @crewmind/web`
- Use Conventional Commits in messages, e.g. `feat:` / `fix:` / `refactor:`

## License

[Apache License 2.0](./LICENSE)
