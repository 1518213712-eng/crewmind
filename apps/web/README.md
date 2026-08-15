# @crewmind/web

Crewmind 的自研 Web 聊天前端：Vite + React + TypeScript，纯 CSS（无 UI 组件库、无 Tailwind）。

## 启动

在仓库根目录：

```bash
npm install
npm run dev:server   # 另开一个终端，启动 apps/server（端口 8787）
npm run dev:web       # 启动本应用（端口 5173，/api 与 /ws 会被 Vite 代理到 8787）
```

或者只在本包内：

```bash
npm run dev -w @crewmind/web
```

浏览器打开 http://localhost:5173，输入昵称加入即可。登录态（token + 用户信息）保存在
`localStorage`（键名 `crewmind_auth`），刷新页面会自动恢复登录；如果 token 已失效，会自动退回加入页。

## 其他脚本

```bash
npm run typecheck -w @crewmind/web   # tsc --noEmit
npm run build -w @crewmind/web       # tsc --noEmit && vite build
```

## 换肤：tokens.css

全站唯一的视觉参数入口是 `src/styles/tokens.css`。里面按类别定义了一批 CSS 变量：

- `--color-*`：色板（中性灰底 + 单一强调色 `--color-accent`，以及消息气泡、任务卡片状态色等语义色）
- `--radius-*`：圆角刻度
- `--space-*`：间距刻度（4px 基准）
- `--font-*`：字体族（`--font-sans` 中文界面正文 / `--font-mono` 工具调用等宽字体）、字号、字重
- `--shadow-*`：阴影
- `--layout-*`：侧栏宽度、文件面板宽度、头部高度等布局尺寸

所有组件样式文件（`src/styles/*.css`）只通过 `var(--xxx)` 引用这些变量，不写死颜色/尺寸字面量。
因此**要做整体换肤或改版，只需要编辑 `tokens.css` 一个文件**，改变量值即可让全站样式联动更新；
不需要（也不应该）去逐个组件 CSS 文件里找颜色值改。

深色主题等后续变体：可以在 `tokens.css` 里追加一个 `[data-theme="dark"]` 选择器块，覆盖同名变量。

## 目录结构

```
src/
  api.ts              REST 客户端（/api/join、/api/rooms、文件上传/下载等）
  ws.ts                WebSocket 客户端（CrewmindSocket：auth/join_room/断线重连）
  App.tsx              顶层路由（加入页 vs 主界面）
  main.tsx             入口，挂载 AppProvider
  store/
    AppContext.tsx     全局状态（useReducer + Context），登录态持久化、房间数据、WS 接线
  components/
    JoinPage.tsx       加入页
    MainLayout.tsx      主界面外壳（侧栏 + 主列 + 全局错误提示）
    RoomList.tsx        左侧群列表 + 新建群
    RoomView.tsx        单个房间：头部 + 时间线 + 输入区 + 可开合文件面板
    Timeline.tsx         消息/任务卡片时间线，自动滚动到底部
    ChatMessageBubble.tsx  单条聊天气泡（user/agent/system 三种视觉）
    TaskCard.tsx          聚合同一 taskId 的 AgentEvent 为一张可折叠任务卡片
    Composer.tsx          输入区：多行输入、@agent 快捷按钮、文件上传
    FilesPanel.tsx        右侧文件面板
    ErrorBanner.tsx        全局错误提示条
  utils/
    timeline.ts          将 messages + events 合并、按 taskId 分组、按时间排序
    format.ts             字节数/耗时/费用/时间格式化
  styles/
    tokens.css            设计令牌（见上）
    global.css             基础重置
    join.css / layout.css / sidebar.css / room.css / message.css /
    taskCard.css / composer.css / filesPanel.css   各组件样式（只用 var(--xxx)）
```

## 与协议的对接说明（非偏差，仅实现选择）

- 任务卡片只聚合 `tool_use` / `file_output` / `task_done` / `task_error` 事件；agent 的最终文字回复
  以普通 `ChatMessage`（`kind: 'agent'`，可能带 `taskId`）单独渲染为聊天气泡，避免与卡片内容重复。
- 文件下载（任务卡片内的 `file_output` 行、右侧文件面板）统一通过 `fetch` + `Authorization: Bearer`
  下载为 blob 再触发保存，而不是直接用 `<a href>`，因为协议里下载接口和其他 REST 接口一样需要
  Bearer token，纯链接点击不会带上该请求头。
- 自动恢复登录：`localStorage` 里同时缓存 `token` 和 `user`，刷新后先乐观渲染主界面，再用缓存
  token 建立 WS 连接并发送 `auth`；如果在收到第一个 `authed` 帧之前先收到 `error` 帧，视为 token
  失效，清空缓存并退回加入页。
