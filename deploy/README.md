# Crewmind 总控（部署 + 运营控制台）

一个双击即用的图形化部署/启动/运营工具。零第三方依赖：`console.mjs` 起一个
只监听 `127.0.0.1` 的本地 HTTP 服务，浏览器自动打开它的控制台页面（一个内联
HTML/CSS/JS 的文件，不引任何外部资源）。整个 `deploy/` 目录可以随仓库一起
拷到别的机器上，不需要额外安装什么。

页面分左侧五个页签，每个页签顶部都有一行说明 + 编号流程，写清这一页该按什么
顺序操作：

| 页签 | 一句话 | 流程 |
| --- | --- | --- |
| **① 服务器** | 这台机器上的 Crewmind 服务。 | ① 环境检查 → ② 一键部署（首次）→ ③ 启动服务器 → ④ 打开工作台 |
| **② 团队** | 谁能进这台服务器。 | ① 签发邀请码 → ② 发给同事注册 → ③ 需要时在这里重置密码 / 调整权限 |
| **③ 更新与发布** | 改代码 → 自己试 → 再推给所有人。 | ① 填需求唤起本机 AI → ② 构建测试版本 → ③ 打开测试版验收 → ④ 满意了点发布（不点就没人收到通知） |
| **④ 数据** | 定期备份，换机器时打包带走。 | ① 新建备份 → ② 下载留存 → ③ 换机器时用「打包迁移」 |
| **⑤ 能力库** | 全站 Skill / MCP 登记簿。 | ① 上传 Skill / 导入 MCP → ② 自动登记为「官方」→ ③ 各群按需启用 |

> **2026-08 合并说明。** 早期版本有 10 个页签，摊得太碎且功能重叠。现在合并为
> 5 个，**功能一个都没删**，只是换了地方：
>
> | 老页签 | 现在在哪 |
> | --- | --- |
> | 部署运维 | ① 服务器 |
> | 健康 | ① 服务器 → ⑥ 运行状况卡片 |
> | 用户 | ② 团队 → 成员卡片 |
> | 邀请码 | ② 团队 → 邀请码卡片 |
> | 版本发布 | ③ 更新与发布 → ④ 发布 → 「高级」折叠区 → 版本门禁 minVersions |
> | 公告 | ③ 更新与发布 → ④ 发布 → 「高级」折叠区 → 单独发一条公告 |
> | 备份 | ④ 数据 → 备份 + 打包迁移卡片 |
> | 用量 | ④ 数据 → 用量卡片 |
> | 能力库 | ⑤ 能力库（没动） |
>
> 老的 URL hash（`#ops` / `#users` / `#invites` / `#versions` /
> `#announcements` / `#backups` / `#health` / `#usage`）仍然认，会自动映射到
> 对应的新页签，收藏过的链接不会失效。

## 三步部署到新机器

1. **拷仓库**：把整个 Crewmind 目录拷到新 Mac 或 Linux 服务器上（U 盘、
   `git clone`、`rsync` 都行）。
2. **双击入口**：
   - macOS：双击 `deploy/Crewmind 控制台.command`
     （如果系统提示"无法验证开发者"，右键点它选"打开"）。
   - Linux：在文件管理器里双击 `deploy/crewmind-console.sh`，或者在终端里
     `./deploy/crewmind-console.sh`。想要在应用菜单里有个图标，编辑
     `deploy/crewmind-console.desktop` 里的路径后放进
     `~/.local/share/applications/`。
3. **跟着页面走**：浏览器会自动打开控制台（`http://127.0.0.1:4321`，被占用
   会自动往后找一个空口）。依次点：环境检查 → 环境变量（填 API Key 等）→
   一键部署 → 打开工作台。

## ① 服务器页签上有什么

顶部说明：**这台机器上的 Crewmind 服务。**
流程：`① 环境检查 → ② 一键部署（首次）→ ③ 启动服务器 → ④ 打开工作台`

**首次使用引导卡** — 检测到「从未部署过」（数据库不存在或为空，见
`lib/migration.mjs` 的 `isFreshInstall()`，由 `GET /api/state` 的 `firstRun`
字段下发）时，页签顶部会出现一张三步引导卡，三个按钮分别就是下面 ①②④ 的快捷
入口。部署跑完、服务端起过一次之后数据库有了内容，这张卡自动消失。

1. **环境检查** — Node ≥ 20 / npm / Docker / 文档预览依赖（Gotenberg 容器或
   本机 soffice），每项打勾或打叉，不满足的给出对应的 `brew install` /
   `apt install` 命令（只给命令，不代跑需要 sudo 的操作）。
2. **环境变量** — 首次打开会自动从 `.env.example` 生成 `.env`。表单默认只显示
   **4 个最常用的键**：服务端口、Agent 运行时、Anthropic API Key、默认模型。
   其余（Web 端口、Anthropic Base URL、首次注册口令）收在「更多设置」折叠区
   里。已有的值不会被自动覆盖，只有你在这个表单里点"保存"才会写回。再往下
   不常改的高级选项仍然在 `.env` 文件里，用文本编辑器改。
3. **一键部署** — `npm install` → `npm run build` → 补全 `.env` → 有
   Docker 就 `docker compose up -d gotenberg onlyoffice`（没有就跳过，文档
   预览退化）→ 启动生产模式服务端并等健康检查通过（这一步等于初始化数据
   库：服务端启动时自动迁移）。全程幂等，重复点安全，不会重复起已经在跑
   的东西。
4. **运行状态** — 日常开关机用这里，不用每次都跑一遍完整部署。服务端 / Web /
   Docker 各一行 chip（运行中 / 未就绪 / 已停止 / 不可用），有问题才附一句短
   提示。进程用 pid 文件管理（`deploy/run/*.pid`），日志在 `deploy/run/*.log`。
5. **打开** — 一键在浏览器打开工作台 / 管理后台（`#/admin`）。
6. **运行状况**（原「健康」页签）— uptime / 数据库大小 / 工作区大小 / 磁盘
   余量 / 服务端版本 / 容器状态。停留在这一页时每 30 秒自动刷新，切走就停。
7. **文档服务** — Gotenberg（预览转换）+ OnlyOffice（在线编辑）两个容器的启
   停与状态。docx 预览/编辑报错多半是这两个没起来。
8. **外部访问（可选）** — 如果 `scripts/tunnel.sh` 存在，这里可以起一条
   Cloudflare 隧道，方便异地队友临时访问（阅后即焚性质，参见脚本里的注
   释）。

## 运营页签（Owner API）

服务器页签的下半段（运行状况）和 ②③④⑤ 页签都通过服务端的 **Owner API**
（契约见 `packages/shared/src/protocol.ts` 的 "Owner API" 段）工作：

### ② 团队

顶部说明：**谁能进这台服务器。**
流程：`① 签发邀请码 → ② 发给同事注册 → ③ 需要时在这里重置密码 / 调整权限`

成员卡片在上、邀请码卡片在下。

- **成员** — 全部账号列表（名字 / 管理员标记 / 最近活跃 / 群数）。行操作：
  - *设为管理员 / 降为成员*：`PATCH isAdmin`，弹确认框。降级会明确提示：如
    果这是服务器上最后一个管理员，服务端会拒绝（400），错误文案原样展示在
    提示条里 —— 不做本地拦截，让服务端的判断说了算。
  - *重置密码*：弹确认框，服务端返回的临时密码只显示一次（关掉弹窗就没了，
    立刻复制并转告本人）。
  - *删除成员*：需输入该成员名字确认。语义与产品内管理后台一致：移除账号、
    会话与群成员关系，名字可被重新注册；消息/文件/用量记录按原名保留，个人
    工作区归档而非删除；管理员不能删除自己。
- **邀请码** — 列表 + 签发。新签发的 code 直接显示、可复制。已使用的码是审
  计历史，不可删除；未使用的码行上有「删除」，确认后 `DELETE`。

### ③ 更新与发布

顶部说明：**改代码 → 自己试 → 再推给所有人。**
流程：`① 填需求唤起本机 AI → ② 构建测试版本 → ③ 打开测试版验收 → ④ 满意了点
发布（不点就没人收到通知）`

四步流水线本身见下方「更新与发布」专门一节。**原来的「版本发布」和「公告」两
个页签并进了这一页的「④ 发布」卡片下方的「高级」折叠区**（默认收起）：

- **版本门禁 minVersions（危险）** — 三端（web / ios / macos）min / latest 版
  本 + 发布说明，`PUT /api/owner/version-policy`。min = 低于即强制更新，把它
  调高会立刻把旧客户端锁死。**正常发布流程不碰 min** —— 发布走的 PUT 是 patch
  语义，body 里根本没有 `minVersions`。要手动改才来这里。各端更新机制不同：
  Web 刷新即更（门禁只触发"请刷新"）；iOS / macOS 原生壳走 App Store /
  TestFlight，总控只做门禁，不分发安装包。
- **单独发一条公告（不发版）** — 站点横幅。级别（info / warning）+ 过期时间，
  发布前弹一次确认。下面是历史公告（含已过期），可删除。只有总控能发公告，产
  品内管理员不能。发版时顺带发的那条公告在发布确认面板里勾选，不在这里。

折叠区第一次展开时才会去拉版本策略和公告 —— 收起状态下不打扰服务端。

### ④ 数据

顶部说明：**定期备份，换机器时打包带走。**
流程：`① 新建备份 → ② 下载留存 → ③ 换机器时用「打包迁移」`

- **备份** — 列表 / 新建 / 下载 / 恢复。恢复会覆盖当前数据，必须输入
  `RESTORE` 确认。
- **打包迁移** — 见下方专门一节（含解包后的三步引导和恢复引导条）。
- **用量** — 近 30 天全服务器 token / 费用汇总 + 按供应商简表。按人/按群的
  完整图表在产品内管理后台。

### ⑤ 能力库

顶部说明：**全站 Skill / MCP 登记簿。**
流程：`① 上传 Skill / 导入 MCP → ② 自动登记为「官方」→ ③ 各群按需启用`

全站登记簿（`GET /api/owner/library`），分两节展示，每项带来源徽标（内置 /
官方 / 团队）和上传者。

- *上传官方 Skill*：选一个 zip（根目录或唯一顶层目录要有 `SKILL.md`），
  上传后 origin 记为「官方」。
- *导入官方 MCP*：贴一段 manifest JSON（name / description / transport /
  command / args / url / envKeys），不接受 env 的值 —— 那些和普通 MCP 一
  样，事后由各群管理员自己填。
- *删除*：确认后 `DELETE /api/owner/library/:kind/:id`。
- 官方包会出现在**所有团队**的能力列表里，标「推荐」——是否启用永远是各
  群自己的选择（`resolve_capability` 帧 / 群设置），总控只负责分发，绝
  不强制启用。

**Owner key 流程**：控制台启动时从仓库根目录 `.env` 读
`CREWMIND_OWNER_KEY`；没有就生成随机 32 字节 hex 写入 `.env`（页面会提示
需要重启服务端才会认新钥匙）。浏览器页面本身接触不到这把 key —— 所有
`/api/owner/*` 请求由控制台进程代理转发到
`http://127.0.0.1:<PORT>`（服务端端口，`.env` 里的 `PORT`），并在代理侧附加
`X-Owner-Key` 头。服务端还没实现某个 owner 端点（404）或干脆没在运行时，
对应页签显示「服务端未就绪」而不是报错，点「重试」即可重新探测。

## 更新与发布

这一页是给**不打算自己写代码**的服务器拥有者用的：写一句需求 → 本机的 AI
agent 去改 → 自己先试构建出来的测试版本 → 满意了亲手点发布。

### 铁律：发布 = 唯一的推送开关

派活、构建测试版本、开测试实例，**没有任何一步会让用户端知道有新东西**。
用户端判断"要不要提示更新"只看服务端的 version-policy 里的
`latestVersions`，而**只有「④ 发布」里的「确认发布」会去改它**。所以：

- 想改多少次、构建多少次测试版本都无所谓，用户毫无感知；
- 一旦点了「确认发布」，所有客户端下次拉取就会看到更新提示 —— 面板里把这
  句话写在最上面，并且要勾一个"我确认要推送给所有用户端"才能点。

同样刻意的是 **`minVersions`（硬门禁）永远不由这条流水线改动**。硬门禁的
语义是"低于这个版本直接锁死，不许用"，`PUT /api/owner/version-policy` 是
patch 语义，发布时 body 里根本不带 `minVersions`，服务端就原样保留。要动
硬门禁请去这一页「④ 发布」卡片下方的「高级」折叠区手动改 —— 那应该是一次
有意识的决定，不是发版的副作用。

### ① 交给 AI 改

- **探测本机 agent CLI**：`claude` / `codex` / `grok`，用 `command -v` 探。
  探测用的 PATH 是**加宽过的**（`~/.local/bin`、`~/.grok/bin`、
  `/opt/homebrew/bin` 等）：控制台通常是双击 `.command` 启动的，GUI 进程继
  承的 PATH 很窄，不加宽会在明明装了 claude 的机器上报"什么都没装"。都没装
  不报错，给安装指引。选过的 CLI 记在 `deploy/releases/prefs.json`。
- **开场白** = `docs/AGENT_BRIEF.md` 全文 + 分隔线 + 你填的需求 + 一句固定
  收尾（要求 agent 按 brief 的纪律施工，并且**不要自己 bump 版本或发布**）。
  这是整条流水线存在的深层理由：将来换一个完全没有本项目记忆的 agent，靠这
  份 brief 也能几分钟上手，不用烧一大把 token 重新理解仓库。
- **转义**：开场白**不进命令行**，而是写到
  `deploy/run/agent-brief-<ts>.txt`（原子写：临时文件 + rename），命令是
  `cd '<repo>' && '<cli>' "$(cat '<file>')"`。brief 里有反引号、单双引号、
  中文和几十行换行，任何一层转义出错都会把提示词**静默截断**——agent 会拿
  着半页 brief 开干。走文件后只有我们自己生成的纯 ASCII 路径需要转义。
- **唤起 agent 开工**：mac 用 `osascript` 让 Terminal 开一个新窗口跑那条命
  令；Linux 依次尝试 `x-terminal-emulator` / `gnome-terminal` / `konsole` /
  `xfce4-terminal` / `xterm`，都没有就退化成「自己复制开场白去跑」。
  勾上「只生成命令，不开终端（预演）」则只落盘 + 回显命令，不真开终端 ——
  自动化验证走的就是这条路（真开一个终端 = 真的唤起 agent 烧额度）。
  `CREWMIND_CONSOLE_DRY_RUN=1` 可以全局强制预演。
- **复制开场白**：同一段文本进剪贴板，给不想被自动开终端的人用。

### ② 构建测试版本

`npm run typecheck` → `npm run build` →（勾选则）`npm run build:desktop`，
SSE 全程滚日志。**成功才登记候选版本**；失败什么都不登记，日志留在页面上，
可以原样丢回给 agent 让它修。

候选版本记在 `deploy/releases/candidates.json`（原子写）：

```jsonc
{ "id": "cand-20260821-101530",
  "createdAt": 1756..., "gitCommit": "e1ae032", "gitSubject": "feat: …",
  "dirty": true,            // 构建时工作树是否有未提交改动
  "builtDesktop": false, "baseVersion": "0.0.1",
  "published": false /*, publishedAt, publishedVersion, notes, announced */ }
```

`dirty` 值得单独看一眼：工作树脏意味着这个候选**不能**靠它的 commit 复现，
「⑤ 历史与回滚」的指引对它是不完整的。

**打开测试版**：在**独立端口**（默认 4180，占用则顺延，且永远跳过生产用的
API/Web 端口）另起一个 `vite preview`，pid 是
`deploy/run/preview-web.pid`、日志是 `preview-web.log` —— 与生产实例
（`web.pid` / `web.log`）完全分开，两个可以同时活着，停测试版绝不会把生产
停掉。`apps/web/vite.config.ts` 的 `preview.proxy` 本来就把 `/api`、`/ws`
指向生产 API 端口，所以测试版跑的是**真实数据**。

一个诚实的限制：`apps/web/dist` 只有一份，后一次构建会盖掉前一次，所以
只有**最新**的候选能被"打开"，更早的行上按钮是禁用的（提示走回滚指引
checkout 回去重建）。

页面顶部会标注**当前运行模式**：如果 8787 / 5173 上跑的是 dev 模式
（`tsx watch` / `vite dev`，靠 pid 文件对不上 + `lsof`/`ps` 判定），提示
"发布流程作用于生产实例"，并且发布时**不会去重启这些 dev 进程**（它们自
己会热更新）。

### ④ 发布

点候选行上的「发布这个版本」弹确认面板，依次确认：

1. **版本号** — 读根 `package.json` 当前版本，`patch` / `minor` / `major`
   三个按钮预填下一个号，也可以手填。
2. **更新说明** — 会成为 version-policy 的 `notes`（用户在更新提示里看到
   的就是这段）与公告正文的素材。
3. **是否同时发站内公告**（默认勾选）；另有一个默认不勾的「顺带重启生产服
   务端」——这次改动碰了 `apps/server` 才需要（生产服务端是 `tsx` 单次运行，
   不重启就还在跑旧代码）。

面板里实时显示**将要发出的每一个请求**（走 `POST
/api/release/publish/plan`，只算不发）。「确认发布」在勾上那句红色确认前一
直是禁用的。

点确认后按顺序执行（SSE 全程日志）：

1. 改根 `package.json` 的 `version` —— **只改这一个字段**：对
   `"version": "<旧值>"` 做定点字符串替换而不是 `JSON.parse` → `stringify`，
   后者会把整个文件重新格式化，产生一份没人要的 diff；改完先 `JSON.parse`
   验一遍才落盘（原子写）。
2. `npm run build` —— 版本号由 vite 在构建时注入（见
   `apps/web/vite.config.ts`），不重建就是"说了新版本，发的还是旧字节"。
3. 重启**生产** web 实例（`managed` 才重启；`dev` 只提示不动；没在跑就跳过）。
4. `PUT /api/owner/version-policy`：`latestVersions.web/ios/macos` = 新版本，
   `notes` = 更新说明，**不带 `minVersions`**。
5. 勾了公告就 `POST /api/owner/announcements`（正文 = 更新说明首行 + 版本
   号，level=info）。
6. 把该候选标记 `published`，记下发布时间与版本号。

通知放在最后一步是有意的：**用户端被告知有新版本时，新版本已经真的在服务
器上跑着了**。中途任何一步失败都会停下并说清"现在处于什么状态"——比如构
建挂了，`package.json` 已经是新版本号但一条通知都没发出去。

发布是两步武装的：页面先 `POST /api/release/publish/arm` 拿一个一次性
token（5 分钟过期、存在内存里、控制台一重启就作废），再用它开 SSE 流。
这样一个裸 GET URL 不可能触发发布。

### ⑤ 历史与回滚

列出已发布版本（版本号 / 时间 / commit / 说明摘要）。

- **回滚指引** — 只显示三条命令（`git checkout <hash>` → `npm run build` →
  重启），**不代跑**。自动 `git reset` 会把别人还没提交的改动一起删掉。
  指引里同时提醒：**只回代码，不回数据库** —— 那期间如果发生过 schema 迁
  移，旧代码可能读不了新库，那种情况要走「④ 数据」页签恢复对应时间点的备份。
- **把更新提示改回上一版** — 这才是能立刻止血的动作：`latestVersions` 改回
  上一个已发布版本，客户端不再被催升级（代码还是新的，只是不催了）。同样
  不动 `minVersions`。

### 这一页新增的文件

| 路径 | 是什么 | 进 git 吗 |
|---|---|---|
| `deploy/lib/agents.mjs` | 探测 agent CLI、拼开场白、开终端（执行器可注入，便于预演） | 是 |
| `deploy/lib/release.mjs` | 候选版本登记簿、构建、测试实例、发布、回滚 | 是 |
| `deploy/releases/candidates.json` | 候选与发布记录 | 否（`.gitignore`） |
| `deploy/releases/prefs.json` | 上次选的 CLI、测试实例端口等 | 否 |
| `deploy/run/agent-brief-<ts>.txt` | 交给 agent 的开场白 | 否 |
| `deploy/run/preview-web.pid/.log` | 测试实例的进程与日志 | 否 |

## 打包迁移 / 一键搬家

「④ 数据」页签有「打包迁移」卡片：点「打包并下载」会 `POST
/api/owner/migration-bundle`，服务端把源码快照 + 一份全量备份（数据库 +
工作区 + 文件版本）+ 这个 `deploy/` 控制台 + 一份 `MIGRATE.md` 打成一个
`tar.gz`，经控制台代理原样透传给浏览器下载（大文件走流式转发，不在内存里
攒起来）。因为文件可能比较大，按钮上会先提示"正在打包可能需要一两分钟"。

新机器上按旁边的三步走：

1. **拷到新机** — 整个包拷过去（U 盘 / scp / 网盘都行）。
2. **解包** — `tar -xzf` 或图形工具双击。
3. **双击控制台** — 进解包出来的 `deploy/` 目录，双击控制台入口，跟着
   「① 服务器」页签正常部署一遍。部署完成后，控制台会自动检测到这是一个
   刚解包、还没恢复过的迁移包，在「① 服务器」页签顶部弹出醒目的恢复引导
   条。

### 恢复引导条怎么判断"这是刚解包的迁移包"

控制台启动时（以及页面每次加载）会打 `GET /api/migration-status`（纯本地
判断，不依赖服务端在跑，逻辑在 `deploy/lib/migration.mjs`），同时满足下面
三个条件才认为"这是一个刚解包、还没恢复的迁移包"：

1. 仓库根目录存在 `MIGRATE.md`（迁移包里带的说明文件；普通 `git clone` 不
   会有这个文件，这是主要信号）。
2. `backups/`（与服务端 `backupDir()` 同一套默认路径规则，若 `.env` 里设
   了 `CREWMIND_BACKUP_DIR` / `CREWMIND_WORKSPACES_DIR` 也会跟随）目录下
   至少有一个 `crewmind-backup-*` 命名的备份文件——即包里带的那份全量备份。
3. 数据库文件不存在或为空——即这台机器上还没真正部署跑过一次（一旦跑过一
   次部署，数据库有了内容，引导条就不再出现，避免在正常使用中反复打扰）。

三者都满足时，「① 服务器」页签顶部出现紫底引导条「检测到迁移包数据 ——
部署完成后可一键恢复」，点「立即恢复」会跳到「④ 数据」页签，用
`GET /api/owner/backups` 找到包里带的那份备份（按文件名匹配，找不到就退
化成用列表里最新的一份），直接弹出与手动「恢复」按钮完全相同的确认框
（走同一条 `POST /api/owner/backups/:id/restore` 路径，同样需要输入
`RESTORE` 确认）——不存在绕过确认的"自动恢复"。

这套判断是控制台这边按 `packages/shared/src/protocol.ts` 里"migration
bundle"契约注释实现的约定；如果服务端那边 `MIGRATE.md` 的具体格式后续定
下来更精确的标记，可以把 `migration.mjs` 里的判断收紧到直接读那个标记，
目前先按上述结构性检查工作。

## 生产模式具体是什么

- **服务端**：`apps/server` 原来只有 `dev`（`tsx watch`，带文件监听，不适
  合生产）。这次加了一个 `start` 脚本 = `tsx src/index.ts`（单次运行，不
  watch）。服务端的 TypeScript 配置是 `moduleResolution: "Bundler"` +
  `noEmit: true`，本来就没打算编译成 `.js` 直接跑，所以生产模式用 tsx 单
  次执行是最贴近现状、风险最小的做法，没有改动任何 `src` 下的业务代码。
- **Web**：用 `vite preview` 提供 `apps/web/dist` 构建产物（生产静态资
  源），而不是带 HMR 的 `vite dev`。给 `apps/web/vite.config.ts` 加了一段
  `preview` 配置（host + 到 API 的反向代理，端口从 `.env` 的 `PORT` 动态
  读取），复用了文件里已经有的"直接读 .env 文件"写法。这段改动只涉及
  `vite.config.ts`，不在 `apps/web/src/**` 范围内。
- 两个进程的端口都可以在"环境变量"面板里改：`PORT`（服务端）和
  `CREWMIND_WEB_PORT`（Web，默认 5173）。

## mac / Linux 前置要求

**都需要：** Node.js ≥ 20（`node -v` 确认）。控制台的"环境检查"会自动测。

**macOS：**
- Node：`brew install node`，或去 https://nodejs.org 下载 LTS 安装包。
- Docker（可选，用于文档在线编辑/更好的文档预览）：`brew install --cask
  docker`（Docker Desktop）或更轻量的 `brew install colima docker
  docker-compose` + `colima start`。

**Linux：**
- Node：发行版包管理器版本可能偏旧，推荐 NodeSource 源
  （https://github.com/nodesource/distributions ）或 nvm
  （https://github.com/nvm-sh/nvm ）。
- Docker（可选）：`curl -fsSL https://get.docker.com | sh`，然后
  `sudo usermod -aG docker $USER`（需要重新登录生效），再确认
  `docker compose version` 能跑（新版 Docker 自带 compose 插件；旧版可能
  要单独装 `docker-compose-plugin`）。

Docker 不是必需的：装不上就跳过，文档在线编辑（OnlyOffice）会关闭，文档
预览会退化为本机 `soffice`（如果有 LibreOffice）或干脆不可用，其他功能不
受影响。

## 常见问题

- **双击 `.command` 提示"无法打开，因为无法验证开发者"**：右键点文件选
  "打开"，会多一个"仍要打开"的选项（只需要第一次）。
- **控制台打不开 / 端口被占**：控制台本身默认用 4321 端口，被占用会自动
  往后找空口，终端里会打印实际用的地址；也可以设置
  `CREWMIND_CONSOLE_PORT` 环境变量指定。
- **健康检查一直不过**：看 `deploy/run/server.log`。常见原因是端口冲突
  （改 `.env` 里的 `PORT`）或 `ANTHROPIC_API_KEY` 没填（不影响服务端启
  动，只影响 agent 任务能不能跑）。
- **关掉控制台窗口，Crewmind 服务会停吗？** 不会。控制台只是个管理面
  板，服务端/Web 是独立的后台进程（pid 文件在 `deploy/run/`）。要停服务，
  在控制台页面里点"停止"，或者手动
  `kill $(cat deploy/run/server.pid) $(cat deploy/run/web.pid)`。
- **想开机自启？** 这一版的控制台是手动点的图形工具，不含开机自启动配
  置（launchd / systemd）。如果需要，可以照着 `deploy/run/server.pid` 的
  管理方式，自己包一层 launchd plist 或 systemd unit，命令分别是
  `node apps/server/../..` 下的 `npm run start -w @crewmind/server` 和
  `npm run start:web -w @crewmind/web`（即 `vite preview`）。
- **想改动控制台本身？** 全部代码在 `deploy/console.mjs` 和 `deploy/lib/`
  下，纯 Node 内置模块 + 手写 SSE，没有构建步骤，改完直接刷新浏览器页面
  （后端逻辑改动需要重启 `node console.mjs`）。
