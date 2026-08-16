# Crewmind 现状盘点

> 盘点时间 2026-08-16，只读盘点，未改动任何业务代码/数据。代码位置 `~/dev/Crewmind`（不是 `/Volumes/T7`，T7 是 exFAT 不支持 symlink）。

## 一、Monorepo 模块地图

npm workspaces：`packages/*` + `apps/*`。

### apps/server（Fastify + ws + better-sqlite3，`src/`）

顶层文件：
- `index.ts` — 进程入口，装配 Fastify（cors/multipart）、建 wsHub、调用 `routes.ts` 的 `registerRoutes()`
- `routes.ts` — 把下面 `routes/*.ts` 的各个 `register*Routes()` 串起来挂到 app 上
- `auth.ts` — session/Bearer token 鉴权中间件
- `db.ts` — sqlite 打开 + schema 迁移
- `config.ts` — 环境变量读取（含 `dbPath` 等各 `CREWMIND_*_DIR/PATH` 约定）
- `files.ts` — 文件系统路径解析/安全校验（防路径穿越）
- `wsHub.ts` — WebSocket 连接管理 + 广播（room_preview/room_upsert 等帧）
- `runtimeBudget.ts` — 单次任务的时间/token 预算护栏

子系统（`src/<dir>/`）：
| 目录 | 一句话职责 |
|---|---|
| `accounts/` | 用户账号：注册/登录/密码/邀请码/限流/管理员查询 |
| `agent/` | 单个 agent 的执行核心：三运行时适配（claude/codex/openai）、管家逻辑（butler.ts）、会话管理（manager.ts）、任务摘要 |
| `agents/` | 群内 agent 成员的生命周期：能力声明、上下文容量、记忆、增删改查 |
| `backup/` | 全库备份/恢复：打包（含 file_versions）、清单、恢复流程 |
| `folders/` | 每用户的群聊文件夹分组 |
| `habits/` | 路由习惯学习（记录+匹配签名，供管家复用判断） |
| `knowledge/` | 群知识库（room_memory 存取） |
| `preview/` | 文档预览转换（走 Gotenberg/OnlyOffice）+ 文件版本库 |
| `providers/` | 模型供应商：探测/策略/预设/定价/额度抓取/连通性测试 |
| `roles/` | 工作准则（principles）存取 |
| `routes/` | 见下方「路由清单」 |
| `schedules/` | 定时任务：cron 解析、运行器、存储 |
| `search/` | 全文搜索（sqlite FTS5，覆盖消息/群名/成员名/agent 名） |
| `sharedfolder/` | 共享文档协作：文件锁、下载 token、JWT、OnlyOffice 对接、分区迁移 |
| `skills/` | 技能包：Claude 插件形态转换、匹配、prompt 拼装、存取 |
| `tasks/` | 任务队列：竞争处理、上下文拼装、调度、存储 |
| `usage/` | 用量记录存取 |

路由清单（`src/routes/*.ts`，均为 `register*Routes()` 挂载点）：
`account`（登录/密码/管理员用户增删）、`agents`（群内 agent CRUD）、`backup`（备份增删下载）、
`files`（群文件增删移动/锁）、`folders`（个人文件夹）、`habits`（工作习惯）、`knowledge`（群知识库）、
`preview`（文档预览/版本）、`providers`（模型供应商）、`purge`（群彻底删除）、`roles`（工作准则）、
`schedules`（定时任务）、`search`（全文搜索）、`skills`（技能/MCP）、`usage`（用量/额度）。
另有登录/群聊/消息/文件上传下载/转发等核心路由直接写在 `routes.ts` 里未拆子文件。

### apps/web（Vite + React，纯 CSS 令牌，`src/`）

主要组件族（`src/components/`）：
- **聊天核心**：`RoomView`、`Timeline`、`ChatMessageBubble`、`ImageBubble`、`FileMessage`、`Composer`、`ThreadComposer`、`ForwardCard`/`ForwardPicker`（合并转发）、`ConflictDialog`（冲突仲裁弹窗）
- **布局/导航**：`MainLayout`（主壳）、`RoomList`（群列表）、`JoinPage`（登录/加入页）
- **成员/agent**：`ColleagueRail`/`ColleagueProfile`（同事栏+档案）、`MemberPanel`（成员管理）、`HireAgentDialog`（雇用 agent）、`ModelPicker`
- **文件/文档**：`FilesPanel`、`FilePreviewPane`、`FileBadge`/`FileEventCard`、`OfficeEditor`（OnlyOffice 内嵌编辑）、`ImageAnnotator`（截图标注）
- **任务/日程**：`TaskCard`、`TaskProcessPanel`、`SchedulePanel`
- **检索/用量**：`SearchPanel`、`UsageDashboard`（+ `usage/` 子族：`UsageHeatmap`/`BudgetsCard`/`ProviderQuotaCard`/`UsageView`）
- **账号**：`AccountPanel`、`RoomMemoryPanel`
- **管理后台**（`components/admin/`）：`AdminConsole`（壳+四分组导航）、`AdminMembersPage`、`AdminProvidersPage`、`AdminUsagePage`、`AdminBackupPage`、`AdminHabitsPage`、`AdminPrinciplesPage`、`AdminCapabilitiesPage`（技能/MCP）、`AdminSystemPage`（概览）
- **底层通用件**：`Dropdown`、`PortalMenu`（全局右键菜单）、`UserAvatar`、`AmbientMedia`（氛围视频播放器）、`Icons`/`CollabIcons`/`ProviderIcons`、`ErrorBanner`、`ElapsedClock`

状态/接口层：`store/AppContext.tsx`（全局状态）、`ws.ts`（WebSocket 客户端）、`api.ts`/`adminApi.ts`/`agentApi.ts`/`backupApi.ts`/`searchApi.ts`/`sharedFolderApi.ts`（REST 封装）、`avatars.ts`（素材接线注册表，见下节）、`theme.ts`（三档主题）。

样式：`src/styles/tokens.css`（语义令牌，主题无关/浅/深三段式）+ 每组件一份同名 css；`DESIGN.md`（v5 定版设计规范，1101 行）常驻此目录。

### packages/shared

`src/protocol.ts` — 唯一协议契约（ChatMessage/RoomWithMeta/AgentMember/ProviderQuota 等类型），前后端与三个 agent 运行时都只面向它编程，不允许绕开直连内部结构。

### deploy/

零依赖本地部署控制台（Node 原生 http，无框架）：`console.mjs`（服务端）+ `lib/*.mjs`（环境检查/env 字段/exec/平台探测/进程管理/运行时探测）+ `crewmind-console.sh`/`.command`/`.desktop`（三平台启动器）。功能：环境检查、一键起停 server/web/docker/隧道、.env 编辑。`deploy/run/` 是运行时 pid/日志目录（已 gitignore）。

### design/

- `DESIGN-v5-draft.md` + `tokens-v5-draft.css` — v5 施工**草稿**，按其自身文件头说明，正式内容已在 Phase 2 完工后并入 `apps/web/src/styles/DESIGN.md`，草稿本身已过时（见 CLEANUP.md）
- `style-preview.html`（v4 旧样板）/ `style-preview-v5.html`（v5 现行样板，2026-08-16）
- `beautifului-ref/`（19 个 `.tsx`，MIT 协议，从 beautifului.dev 取样存档，供 v5 视觉参照，非线上代码）

### scripts/

`tunnel.sh` — 起 Cloudflare 隧道（`cloudflared tunnel --url`）把本地 web 暴露成公网 HTTPS，仅供临时演示，非部署方案；自动改写根 `.env` 的隧道相关字段。

## 二、能力清单（用户视角 → 入口）

| 能力 | 前端入口 | 后端路由/子系统 |
|---|---|---|
| 群聊（发消息/@agent/多人实时） | `RoomView`/`Composer`/`ws.ts` | `routes.ts` 内联 + `wsHub.ts` |
| 任务（agent 执行、工具卡、过程追踪） | `TaskCard`/`TaskProcessPanel` | `tasks/`、`agent/` |
| 文件（上传/预览/在线编辑/版本） | `FilesPanel`/`FilePreviewPane`/`OfficeEditor` | `routes/files.ts`、`preview/`、`sharedfolder/` |
| 文件夹（个人群聊分组） | 侧栏文件夹分组 | `routes/folders.ts`、`folders/` |
| 撤回 | 右键菜单撤回 | `routes.ts`（`recall_message` ws 帧）+ `messages.recalled_at`，2 分钟窗口 |
| 转发（含合并转发） | `ForwardCard`/`ForwardPicker` | `routes.ts` 内联转发端点 |
| 搜索（消息/群名/成员名/agent 名） | `SearchPanel` | `routes/search.ts`、`search/`（FTS5） |
| 用量/额度（厂商额度、热力图、预算） | `UsageDashboard`、`AdminUsagePage` | `routes/usage.ts`、`usage/`、`providers/quota.ts` |
| 备份/恢复 | `AdminBackupPage` | `routes/backup.ts`、`backup/` |
| 成员管理（邀请/改密/删除账号） | `MemberPanel`、`AdminMembersPage` | `routes/account.ts`、`accounts/` |
| 群彻底删除（先归档后 purge） | 群设置内「彻底删除」 | `routes/purge.ts` |
| 部署控制台（起停/环境检查/隧道） | 独立网页 `deploy/console.mjs` | 不经 apps/server，直接管进程 |
| 定时任务（cron） | `SchedulePanel` | `routes/schedules.ts`、`schedules/` |
| 技能/MCP | `AdminCapabilitiesPage` | `routes/skills.ts`、`skills/` |
| 工作准则 | `AdminPrinciplesPage` | `routes/roles.ts`、`roles/` |
| 工作习惯（管家复用判断依据） | `AdminHabitsPage` | `routes/habits.ts`、`habits/` |
| 群知识库 | `RoomMemoryPanel` | `routes/knowledge.ts`、`knowledge/` |
| 个人资料（改名/头像） | `AccountPanel` | `routes.ts`（`/api/me/*`） |

## 三、素材现状（`apps/web/public/art/`，共约 21MB）

素材有仓库自带的 `art/MANIFEST.md` 逐轮记录生成词/取代关系，是最权威的现状文档。结合代码里 `src/avatars.ts`（唯一的素材接线层，`ART_TABLE`/`MOTION_TABLE` 两张注册表）核对，当前**实际被代码引用**的文件：

- 头像池：`avatars/*.jpg` + `avatars-dark/*.jpg`（各 18 张，第四轮几何徽章族，现役）
- 人类预置头像：`presets/*.jpg`（12 张）
- 管家品牌头像：`butler-{light,dark}.jpg`
- 登录页主视觉：`hero-login-{light,dark}.jpg`
- 空状态六种场景：`empty-{noroom,nomessages,folder,search,tasks,quota}-{light,dark}.jpg`（12 张，第五轮黑紫覆盖）
- 氛围视频：`motion/login-ambient-{light,dark}.mp4`（登录页）+ `motion/workspace-ambient-{light,dark}.mp4`（工作台主空态+后台概览横幅，第六轮新增）

**未被任何代码路径引用**（`avatars.ts` 注册表以外，`src/avatars.ts:202-207` 的注释已明确写明管理后台题图这一类"没有任何调用点引用过"）：
管理后台 8 分区题图 `admin-*.jpg`/`-light`/`-dark`（v5 取消了后台题图设计）、登录页备选图 `hero-login-alt-*.jpg`、无后缀的第一轮空状态图（`empty-room/newroom/search/tasks/folder.jpg`）、`empty-archived/budget/colleagues/connectors.jpg`、`loading-*.jpg`、`ornament-*.jpg`、`texture-*.jpg`、`motion/admin-ambient-dark.mp4`、`motion/admin-overview-ambient.mp4`、`motion/empty-ambient{,-light}.mp4`、`motion/*-poster.jpg`（4 张，MOTION_TABLE 里 poster 字段实际指向 ArtKey 而非这些独立文件）。详细清单与清理步骤见 `docs/CLEANUP.md`。

## 四、外部依赖

- **Docker 容器**（`docker-compose.yml`）：`gotenberg/gotenberg:8`（文档转 PDF 预览）、`onlyoffice/documentserver:latest`（在线编辑，需 JWT_SECRET 与 `.env` 的 `CREWMIND_ONLYOFFICE_JWT_SECRET` 一致）。启动：`colima start && docker compose up -d`。
- **grok CLI**：不是应用运行时依赖，是人工/agent 生成美术素材时用的一次性工具（`grok -p "…" --always-approve`，headless 生成图片；视频走 Chrome 里已登录的 grok.com Imagine 网页），产物落盘后与 grok 本身再无关系。
- **Cloudflare 隧道**：`cloudflared` 二进制，`scripts/tunnel.sh` 调用，仅用于临时把本地 dev 服务暴露到公网演示，非生产部署方案。
- **运行时 CLI**：三选一由 `CREWMIND_RUNTIME` 或供应商类型决定——`@anthropic-ai/claude-agent-sdk`（npm 包，随 server 一起装）、Codex CLI（本机二进制，默认路径 `/Applications/Codex.app/Contents/Resources/codex`，用本机 ChatGPT 订阅登录态，不在 PATH 里）、OpenAI 兼容 HTTP（含 DeepSeek 等，纯 API key，无本地二进制）。
- **数据库**：`better-sqlite3`（进程内嵌，无独立服务），文件路径由 `CREWMIND_DB_PATH` 决定，dev 默认落在 `apps/server/crewmind.db`（server 进程 cwd 下）。
