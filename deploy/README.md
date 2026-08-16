# Crewmind 总控（部署 + 运营控制台）

一个双击即用的图形化部署/启动/运营工具。零第三方依赖：`console.mjs` 起一个
只监听 `127.0.0.1` 的本地 HTTP 服务，浏览器自动打开它的控制台页面（一个内联
HTML/CSS/JS 的文件，不引任何外部资源）。整个 `deploy/` 目录可以随仓库一起
拷到别的机器上，不需要额外安装什么。

页面分左侧页签：「部署运维」是原有的部署/启停工具，其余页签（用户 / 邀请
码 / 版本发布 / 公告 / 备份 / 健康 / 用量）是面向服务器拥有者的运营功能，
见下方「运营页签」一节。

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
  - *重置密码*：弹确认框，服务端返回的临时密码只显示一次（关掉弹窗就没了，
    立刻复制并转告本人）。
  - *删除成员*：需输入该成员名字确认。语义与产品内管理后台一致：移除账号、
    会话与群成员关系，名字可被重新注册；消息/文件/用量记录按原名保留，个人
    工作区归档而非删除；管理员不能删除自己。
- **邀请码** — 列表 + 签发。新签发的 code 直接显示、可复制。
- **版本发布** — 三端（web / ios / macos）min / latest 版本 + 发布说明。
  注意各端更新机制不同：Web 刷新即更（门禁只触发"请刷新"）；iOS / macOS
  原生壳走 App Store / TestFlight，总控只做版本门禁，不分发安装包。
- **公告** — 站点横幅。列表含已过期；发布时可选级别（info / warning）和
  过期时间；可删除。只有总控能发公告，产品内管理员不能。
- **备份** — 列表 / 新建 / 下载 / 恢复。恢复会覆盖当前数据，必须输入
  `RESTORE` 确认。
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
