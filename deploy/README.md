# Crewmind 总控（部署 + 运营控制台）

一个双击即用的图形化部署/启动/运营工具。零第三方依赖：`console.mjs` 起一个
只监听 `127.0.0.1` 的本地 HTTP 服务，浏览器自动打开它的控制台页面（一个内联
HTML/CSS/JS 的文件，不引任何外部资源）。整个 `deploy/` 目录可以随仓库一起
拷到别的机器上，不需要额外安装什么。

页面分左侧页签：「部署运维」是原有的部署/启停工具，其余页签（用户 / 邀请
码 / 能力库 / 版本发布 / 公告 / 备份 / 健康 / 用量）是面向服务器拥有者的运
营功能，见下方「运营页签」一节。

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

## 「部署运维」页签上有什么

1. **环境检查** — Node ≥ 20 / npm / Docker / 文档预览依赖（Gotenberg 容器或
   本机 soffice），每项打勾或打叉，不满足的给出对应的 `brew install` /
   `apt install` 命令（只给命令，不代跑需要 sudo 的操作）。
2. **环境变量** — 首次打开会自动从 `.env.example` 生成 `.env`。这里列出一
   小组最常需要填的键（端口、Agent 运行时、Anthropic API Key、默认模型、首
   次注册口令），已有的值不会被自动覆盖，只有你在这个表单里点"保存"才会
   写回。其余不常改的高级选项仍然在 `.env` 文件里，用文本编辑器改。
3. **一键部署** — `npm install` → `npm run build` → 补全 `.env` → 有
   Docker 就 `docker compose up -d gotenberg onlyoffice`（没有就跳过，文档
   预览退化）→ 启动生产模式服务端并等健康检查通过（这一步等于初始化数据
   库：服务端启动时自动迁移）。全程幂等，重复点安全，不会重复起已经在跑
   的东西。
4. **启动 / 停止 / 状态** — 日常开关机用这里，不用每次都跑一遍完整部署。
   进程用 pid 文件管理（`deploy/run/*.pid`），日志在 `deploy/run/*.log`。
5. **打开** — 一键在浏览器打开工作台 / 管理后台（`#/admin`）。
6. **外部访问（可选）** — 如果 `scripts/tunnel.sh` 存在，这里可以起一条
   Cloudflare 隧道，方便异地队友临时访问（阅后即焚性质，参见脚本里的注
   释）。

## 运营页签（Owner API）

「部署运维」之外的页签都通过服务端的 **Owner API**（契约见
`packages/shared/src/protocol.ts` 的 "Owner API" 段）工作：

- **用户** — 全部账号列表（名字 / 管理员标记 / 最近活跃 / 群数）。行操作：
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
- **能力库** — 全站 Skill / MCP 登记簿（`GET /api/owner/library`），分两节
  展示，每项带来源徽标（内置 / 官方 / 团队）和上传者。
  - *上传官方 Skill*：选一个 zip（根目录或唯一顶层目录要有 `SKILL.md`），
    上传后 origin 记为「官方」。
  - *导入官方 MCP*：贴一段 manifest JSON（name / description / transport /
    command / args / url / envKeys），不接受 env 的值 —— 那些和普通 MCP 一
    样，事后由各群管理员自己填。
  - *删除*：确认后 `DELETE /api/owner/library/:kind/:id`。
  - 官方包会出现在**所有团队**的能力列表里，标「推荐」——是否启用永远是各
    群自己的选择（`resolve_capability` 帧 / 群设置），总控只负责分发，绝
    不强制启用。
- **版本发布** — 三端（web / ios / macos）min / latest 版本 + 发布说明。
  注意各端更新机制不同：Web 刷新即更（门禁只触发"请刷新"）；iOS / macOS
  原生壳走 App Store / TestFlight，总控只做版本门禁，不分发安装包。
- **公告** — 站点横幅。列表含已过期；发布时可选级别（info / warning）和
  过期时间；可删除。只有总控能发公告，产品内管理员不能。
- **备份** — 列表 / 新建 / 下载 / 恢复。恢复会覆盖当前数据，必须输入
  `RESTORE` 确认。这个页签顶部还有「打包迁移」，见下方专门一节。
- **健康** — uptime / 数据库大小 / 工作区大小 / 磁盘余量 / 容器状态，
  每 30 秒自动刷新。
- **用量** — 近 30 天全服务器 token / 费用汇总 + 按 provider 简表。按人/
  按群的完整图表在产品内管理后台。

**Owner key 流程**：控制台启动时从仓库根目录 `.env` 读
`CREWMIND_OWNER_KEY`；没有就生成随机 32 字节 hex 写入 `.env`（页面会提示
需要重启服务端才会认新钥匙）。浏览器页面本身接触不到这把 key —— 所有
`/api/owner/*` 请求由控制台进程代理转发到
`http://127.0.0.1:<PORT>`（服务端端口，`.env` 里的 `PORT`），并在代理侧附加
`X-Owner-Key` 头。服务端还没实现某个 owner 端点（404）或干脆没在运行时，
对应页签显示「服务端未就绪」而不是报错，点「重试」即可重新探测。

## 打包迁移 / 一键搬家

「备份」页签顶部有「打包迁移」：点「打包并下载」会 `POST
/api/owner/migration-bundle`，服务端把源码快照 + 一份全量备份（数据库 +
工作区 + 文件版本）+ 这个 `deploy/` 控制台 + 一份 `MIGRATE.md` 打成一个
`tar.gz`，经控制台代理原样透传给浏览器下载（大文件走流式转发，不在内存里
攒起来）。因为文件可能比较大，按钮上会先提示"正在打包可能需要一两分钟"。

新机器上按旁边的三步走：

1. **拷到新机** — 整个包拷过去（U 盘 / scp / 网盘都行）。
2. **解包** — `tar -xzf` 或图形工具双击。
3. **双击控制台** — 进解包出来的 `deploy/` 目录，双击控制台入口，跟着
   「部署运维」页签正常部署一遍。部署完成后，控制台会自动检测到这是一个
   刚解包、还没恢复过的迁移包，在「部署运维」页签顶部弹出醒目的恢复引导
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

三者都满足时，「部署运维」页签顶部出现紫底引导条「检测到迁移包数据 ——
部署完成后可一键恢复」，点「立即恢复」会跳到「备份」页签，用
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
