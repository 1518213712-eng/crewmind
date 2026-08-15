# Crewmind — MVP 架构

自托管团队 agent 工作台：每个项目一个群聊，成员在群里 `@agent` 指挥服务器端 AI agent 干活（调研、改文档等），文件只存在服务器工作区，结果以消息/文件卡片返回群里。

## Monorepo 布局

```
packages/shared/   协议类型（唯一契约，server 与 web 都从这里导入）
apps/server/       Fastify + ws + better-sqlite3 + Claude Agent SDK（端口 8787）
apps/web/          Vite + React + 纯 CSS 设计令牌（端口 5173，/api 与 /ws 代理到 8787）
workspaces/        每个群一个工作区目录（运行时生成，git 忽略）
```

## 关键决策

- **界面完全自研**：不引入 UI 框架，样式全部走 `tokens.css` 的 CSS 变量，保证可以整体换肤大改。
- **模型供给双轨**：轨道 A = API key + 可自定义 `ANTHROPIC_BASE_URL`（官方/网关/中转均可）；轨道 B（个人订阅席位）后续再做，MVP 阶段 agent 免个人验证、对全群响应。
- **每群一个工作区 + 会话连续**：agent 的 cwd 固定在该群的 workspace 目录，Agent SDK 的 session id 按群持久化，实现同一群内多轮连续对话。
- **实时观看 = 事件流卡片**（不是屏幕共享）：SDK 消息流里的 tool_use 转成 `agent_event` 广播给群成员，渲染为任务卡片。
- **串行任务队列**：每群同一时刻只跑一个任务，后到的排队，防止工作区写冲突。

## 运行

```
cp .env.example .env   # 填 ANTHROPIC_API_KEY（可选 ANTHROPIC_BASE_URL）
npm install
npm run dev:server
npm run dev:web        # 浏览器打开 http://localhost:5173
```

## 注意

- 本仓库在内置盘开发（exFAT 外置盘不支持 symlink，npm 无法正常工作）。
- 协议变更只改 `packages/shared/src/protocol.ts`，两端跟随编译报错修正。
