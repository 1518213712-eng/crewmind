# Contributing to Crewmind

感谢你对 Crewmind 的兴趣！本文档说明如何在本地开发、测试和提交代码。

## 开发环境准备

### 系统要求

- Node.js >= 20
- npm 8+
- macOS / Linux（Windows WSL2 也可以，但注意本仓库在内置盘开发；如果在 exFAT 外置盘上，npm 的 symlink 可能失效）

### 首次设置

```bash
# 克隆仓库
git clone https://github.com/yourusername/crewmind.git
cd crewmind

# 安装依赖
npm install

# 配置环境变量
cp .env.example .env
# 编辑 .env，填入 ANTHROPIC_API_KEY 或配置 CREWMIND_RUNTIME=codex
```

### 启动开发服务

在三个独立的终端中分别运行：

```bash
# 终端 1：启动服务器
npm run dev:server

# 终端 2：启动 Web 前端
npm run dev:web

# 终端 3：（可选）运行 typecheck 监听
npm run typecheck
```

然后打开浏览器访问 `http://localhost:5173`。

## Monorepo 结构

```
packages/
  shared/        <- 协议定义（protocol.ts 是 server 与 web 的唯一契约）
apps/
  server/        <- Fastify 服务器，agent 运行时
  web/           <- React 前端
workspaces/      <- 运行时生成的群聊工作区（git 忽略）
```

**重要**：不要在 `apps/` 和 `packages/` 下创建新的子目录或模块，除非是特别讨论后的架构决定。

## 协议契约规则

`packages/shared/src/protocol.ts` 定义了 server 和 web 之间的所有通信类型（REST、WebSocket 消息、数据结构）。

**任何协议改动都必须：**

1. **修改** `packages/shared/src/protocol.ts`
2. **在 server 端** 相应地更新处理逻辑（`apps/server/src/routes.ts`、`apps/server/src/wsHub.ts` 等）
3. **在 web 端** 相应地更新客户端代码（`apps/web/src/api.ts`、`apps/web/src/ws.ts`、组件等）
4. 两端都要通过 `npm run typecheck` 验证类型一致性

**示例**：如果你想给 `ChatMessage` 加一个新字段 `editedAt`，需要：
- 改 `protocol.ts` 中的 `ChatMessage` 类型
- 改 `server/src/routes.ts` 中的消息存储逻辑
- 改 `server/src/wsHub.ts` 中的消息广播逻辑
- 改 `web/src/components/ChatMessageBubble.tsx` 来渲染这个字段
- 两端都运行 `npm run typecheck` 确保没有类型错误

## 提交前检查清单

在创建 PR 前，请确保：

1. **类型检查通过**：
   ```bash
   npm run typecheck
   ```
   此命令会检查 server 和 web 两端的 TypeScript 类型。

2. **Web 能成功构建**：
   ```bash
   npm run build -w @crewmind/web
   ```
   这确保没有明显的构建错误。

3. **本地测试通过**：
   - 启动 server 和 web
   - 测试你改动相关的功能（如加入群、发消息、上传文件等）
   - 检查浏览器控制台是否有错误

4. **代码风格**：
   - 遵循现有的代码风格（无强制 linter，但尽量保持一致）
   - 避免过度复杂的嵌套或冗长的函数
   - 为复杂逻辑添加必要的注释

## Commit Message 规范

我们遵循 [Conventional Commits](https://www.conventionalcommits.org/)。提交信息格式：

```
<type>(<scope>): <subject>

<body>

<footer>
```

### Type（必须）

- `feat:` — 新功能
- `fix:` — 缺陷修复
- `refactor:` — 重构（不改功能、不改 API）
- `perf:` — 性能优化
- `test:` — 增加或改进测试
- `docs:` — 文档修改（不改代码）
- `chore:` — 构建、依赖、工具链改动

### Scope（可选）

指出改动的范围，例如：
- `server` — 服务器代码
- `web` — 前端代码
- `protocol` — `packages/shared/src/protocol.ts`
- `deps` — 依赖更新

### Subject（必须）

- 简洁的改动说明，以动词开头（"add"、"fix"、"update" 等）
- 不要以大写字母开头
- 不要以句号结尾

### Body（可选）

更详细的说明，说清**为什么**做这个改动，而不仅是**做了什么**。

### Example

```
feat(protocol): add editedAt field to ChatMessage

Messages can now track when they were last edited. This allows the web
frontend to display an "edited" label for modified messages.

Closes #123
```

## Pull Request 流程

1. 从 `main` 创建一个功能分支：
   ```bash
   git checkout -b feat/your-feature-name
   ```

2. 做出改动，并在提交前运行：
   ```bash
   npm run typecheck
   npm run build -w @crewmind/web
   ```

3. 推送分支到你的 fork，然后在 GitHub 创建 PR

4. PR 描述应包括：
   - 改动的总体目标
   - 关键实现细节（特别是协议改动）
   - 测试步骤
   - 截图（如果涉及 UI 改动）

5. 等待代码审查和 CI 通过

6. 获得批准后，可以合并到 `main`

## 调试技巧

### Server 端

- 检查 server 的控制台输出看是否有错误日志
- 修改 `apps/server/src/index.ts` 中的 `console.log()` 语句来追踪执行流
- SQLite 数据库文件在 `apps/server/crewmind.db`，可用 SQLite 工具查看

### Web 端

- 打开浏览器开发者工具（F12）查看 Console 和 Network 标签
- 检查 WebSocket 连接是否建立（Network → WS）
- 用 Redux DevTools 或类似工具检查 React Context 状态

### 环境变量

- 改了 `.env` 后需要重启 server 和 web
- 确认 `CREWMIND_RUNTIME` 和 `ANTHROPIC_API_KEY` 已正确配置

## 提问与讨论

- 有问题？在 GitHub Issues 里提出
- 提议大的架构改动？先开 Discussion 或 Issue 讨论
- 想贡献但不确定怎么做？欢迎开 Discussion 或直接联系维护者

感谢你的贡献！
