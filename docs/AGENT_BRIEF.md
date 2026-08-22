# 给 AI Agent 的项目速览（5 分钟上手）

> **你是被 Crewmind 总控台唤起来改这个项目的 agent。先读完这一页，不要先去扫全仓库。**
> 这份文件是权威入口；它指向的其他文档才是细节。读完这页 + 你的任务相关的 1-2 份文档就够了。

## 1. 这是什么

Crewmind = **自托管的团队 agent 群聊工作台**。每个项目一个群，团队成员在群里 `@小柯`（管家）
派活，服务器上的 AI agent 同事去做（写文档、调研、改表格），产出的文件留在群的共享文件夹里。

形态：**一套 web 应用 + 两个 Tauri 壳**
- 用户端：网页 / iPhone（PWA 加主屏）/ macOS App（`apps/desktop`）
- 用户端内含**管理员模式**（同一套代码，密码门后解锁，不是独立平台）
- **总控台**（`deploy/` + `apps/console-desktop`）：服务器拥有者专用，部署/运维/发布

### 权限层级（三层，别搞混）

| 层 | 是谁 | 能做什么 | 凭据 |
|---|---|---|---|
| **总控台持有者** | 服务器拥有者（最高权限） | 重置任何账号密码、任命/撤销管理员、删账号、发布版本、备份与迁移、分发官方能力包 | `.env` 的 `CREWMIND_OWNER_KEY`，且只认回环请求 |
| **产品内管理员**（`isAdmin`） | 团队管理员，由总控台任命 | 配模型与额度、签发邀请码、管团队成员、彻底删除归档群 | 自己的账号密码 + 进管理模式时的密码门 |
| **普通成员** | 团队同事 | 聊天、派活、传文件、管自己的群 | 账号密码 |

当前 dev 库里只有一个账号 `Calvin`（测试用的管理员，凭据随时可改）。**账号不是不可动的圣物，
总控台想改就能改**——要紧的是别静默改（见下条红线）。

## 2. 仓库地图（`~/dev/Crewmind`，**不在 /Volumes/T7**，那是 exFAT 装不了 npm）

```
packages/shared/src/protocol.ts   ★ 唯一契约。改协议只改这里，两端跟随编译报错
apps/server/                      Fastify + ws + SQLite + agent 运行时（:8787）
  routes/                         REST 按域拆分（owner.ts = 总控专用 API）
  agent/manager.ts                任务调度、管家派单、能力门控
  db.ts                           schema 与迁移（幂等启动迁移惯例）
apps/web/                         Vite + React（:5173），三端共用这一套
  styles/DESIGN.md                ★ 设计规范（v5.1 黑紫 + Liquid Glass），改 UI 前必读
  styles/tokens.css               语义令牌，组件只准引用这一层
apps/desktop/                     用户端 macOS 壳
apps/console-desktop/             总控台 macOS 壳
deploy/                           总控台本体（零依赖 Node + 内联单页）
docs/                             ARCHITECTURE / ROADMAP / INVENTORY / CLEANUP / PUBLISH
```

> 正式外部地址是 `https://crew-mind.xyz`（Cloudflare named tunnel，配置见
> `~/.cloudflared/config.yml`，总控台「服务器」页签 ⑧ 外部访问 · 正式域名）；
> `scripts/tunnel.sh` 的 quick tunnel 退役为备用（⑨ 折叠区），日常不用它。

## 3. 三条工作纪律（血泪换来的，违反会出事）

1. **协议先行**：先在 `protocol.ts` 定稿契约（含注释说明语义），再写实现。多人/多 agent 并行
   施工时，协议是唯一防撞车的东西。
2. **改 schema 必须先对真实库副本验证再落盘**（空库单测漏过致命 bug）。真库位置
   `apps/server/crewmind.db`，拷贝出去验。
3. **不许用真实模型烧额度做测试**：服务端测试脚本在 import 任何服务模块**之前**
   `process.env.CREWMIND_RUNTIME='claude'`，且 `runtimeOverrides` 把 claude/codex/openai
   三个运行时全部替换为假实现（只盖一个照样会真实触发订阅态）。

## 4. 红线（自动化验证时绝对不许做）

- **不发 `@` 消息**（会真实触发模型任务烧钱）。要验 agent 行为时，只在沙盒群
  「删除恢复测试群」用便宜模型（DeepSeek），且任务数 ≤2。
- **不要静默改动别人正在用的凭据**。要验密码重置 / 升降权限 / 删账号这类功能，**用 owner API
  临时注册测试账号**，验完删掉。真的动了某个在用账号（包括当前的 `Calvin`），必须当场改回去，
  或在报告第一行写清新密码——出过一次事故：agent 悄悄重置了 Calvin 的密码，人被锁在门外，
  排查了半天才从服务端日志里找出来。凭据可以改，**不能改了不说**。
- **不动房间生命周期**：不建群、不删群、不归档、不恢复、不 purge 真实群。
- 浏览器自验只用现有账号看界面；改了 `.env` 必须字节级复原。

## 5. 常用命令

```bash
npm run dev:server      # :8787（tsx watch，改代码自动重启）
npm run dev:web         # :5173（Vite dev，有 HMR）
npm run typecheck       # server + web，提交前必过
npm run build           # 生产构建
npm run build:desktop   # 用户端 .app
npm run build:console-app  # 总控台 .app
npx tsx apps/server/src/e2e/<name>.e2e.ts   # 现成 e2e 套件（能力包/owner API 等）
```

> ⚠️ **接手前先查 :5173 上跑的到底是什么**，别假设有 HMR：
> ```bash
> ps aux | grep -c "[v]ite preview"   # 非 0 = 静态 dist/，改源码不生效
> ```
> `vite preview` 服务的是构建产物，改 `apps/web/**` 必须 `npm run build -w apps/web`
> 才看得到效果（preview 服静态文件，重新构建后自动生效，**不用重启进程**）。
> 出过事故：agent 改完 CSS 反复自验"没生效"，白烧了一轮才发现端口上是 preview 不是 dev。
> 另注意该命令会构建整个 web 应用，并行施工时会把别人 `src/**` 的中间态一起打进 `dist/`。
文档预览/在线编辑依赖 docker 容器（OnlyOffice + Gotenberg）：`colima start && docker compose up -d`，
或在总控台「部署运维 → 文档服务」一键启动。

## 6. 发布流程（**不要自己 bump 版本、不要自己推送**）

1. 你改完代码 → `npm run typecheck` 过 → 提交（模块化 commit，中文说明写清"为什么"）。
2. 回到总控台，用户在「更新与发布」页签点**构建测试版本** → 自己看效果。
3. 用户满意后由**用户本人**点**发布**（更新版本策略 + 可选公告）。**没点发布之前，
   用户端不会收到任何更新提示** —— 这是刻意设计，不要绕过它。

## 7. 按任务类型该读哪一份

| 你的任务 | 先读 |
|---|---|
| 改协议/后端逻辑 | `packages/shared/src/protocol.ts` + `docs/ARCHITECTURE.md` |
| 改界面 | `apps/web/src/styles/DESIGN.md`（尤其 §1 铁律、§14 中文文本纪律、§15 玻璃层） |
| 改总控/部署 | `deploy/README.md` + `apps/console-desktop/README.md` |
| 素材/图标 | `apps/web/public/art/MANIFEST.md`（含历次风格词，照抄不要改写） |
| 想知道还有什么没做 | `docs/ROADMAP.md` |
| 想知道哪些是垃圾可清 | `docs/CLEANUP.md` |

## 8. 交接给下一个 agent

做完事情后，如果你发现了这份 brief 没写、但下一个人一定会踩的坑，**就补进这一页**
（保持精炼，它的价值在于短）。

> ⚠️ **Browser 工具自验：`npm run build -w apps/web` 之后先清 Service Worker 缓存，
> 不然会看见一片黑屏 / `net::ERR_FAILED`**。main.tsx 每次打开 `/app/` 都会注册 SW，
> SW 装的是**上一次**构建时的资源哈希清单；重新构建后哈希变了，SW 还在拿旧清单
> 拦截 fetch，`/assets/app-<hash>.js` 之类的请求会稳定失败，页面白屏但控制台只有
> 笼统的 `Failed to load resource`，看不出是 SW 的锅。每次在 Browser pane 里验证前
> （尤其是接手别人已经构建过的 dist/ 之后）先跑一遍：
> ```js
> const regs = await navigator.serviceWorker.getRegistrations()
> for (const r of regs) await r.unregister()
> for (const k of await caches.keys()) await caches.delete(k)
> ```
> 再 `navigate` 刷新。另外这套沙盒 Browser pane 用 `resize_window` 切到较大视口
> （比如桌面 1280×800）时，遇到过截图渲染成一个缩在左上角的小方块、但
> `window.innerWidth/getBoundingClientRect` 读出来都是正确尺寸的情况——是截图
> 管线本身的问题，不是页面真的没撑满；这种时候别死磕截图，改用 JS 读
> computed style / DOM 尺寸来验证桌面态样式是否生效。
