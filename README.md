# Crewmind

自托管的团队 AI agent 工作台。每个项目一个群聊，团队成员在群里指挥服务器端 agent 处理文档和调研工作。

## 核心特性

- **群聊式协作**：在项目群中 `@agent` 指挥 AI 处理任务，支持多轮对话和上下文连续
- **服务器端工作区**：agent 在隔离的工作区运行，文件只存在服务器，防止本机污染
- **可插拔 agent 运行时**：支持 Claude Agent SDK（API key / 可自定义 base URL）或本机 Codex CLI（使用 ChatGPT 订阅登录态，无需 API key）
- **实时任务卡片**：WebSocket 事件流将 agent 工具调用、文件输出等实时推送为可交互卡片
- **文件上传下载**：群聊内上传文件给 agent 处理，下载任务生成的结果文件

## 进行中

- [ ] 多厂商模型注册表与自定义 base URL 管理面板
- [ ] 团队额度与消耗看板
- [ ] 办公文档预览与版本历史
- [ ] Agent 管家智能调度（多 agent 并行、任务优化排期）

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
   浏览器打开 `http://localhost:5173`，输入昵称加入即可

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

- **Group chat collaboration**: Command AI via `@agent` in project channels, supporting multi-turn dialogue and persistent context
- **Server-side workspaces**: Agents run in isolated workspaces; files live on the server only, keeping your machine clean
- **Pluggable agent runtime**: Claude Agent SDK (with API key or custom base URL) or local Codex CLI (using ChatGPT subscription login, no API key needed)
- **Real-time task cards**: WebSocket event stream broadcasts agent tool calls, file outputs, etc. as interactive cards in the chat
- **File upload/download**: Upload files in the chat for agents to process; download task results

## In Progress

- [ ] Multi-vendor model registry and custom base URL management dashboard
- [ ] Team quotas and consumption dashboard
- [ ] Office document preview and version history
- [ ] Agent orchestration (concurrent agents, task scheduling optimization)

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
   Open `http://localhost:5173` in your browser, enter a nickname, and join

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
