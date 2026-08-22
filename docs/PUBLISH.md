# 发布与访问指南

## 最终交付四件套（2026-08-17）

| 交付物 | 位置 |
|---|---|
| Web 地址 | 正式域名 `https://crew-mind.xyz`（Cloudflare named tunnel，见下文第一节；配置已完成，NS 已切 Cloudflare、公网已接管）。备用：临时隧道 `./scripts/tunnel.sh`（每次重启地址都会变），仅应急用 |
| 客户端 macOS 安装包 | `dist-app/Crewmind.dmg` |
| iPhone 安装 | Safari 打开 Web 地址 → 分享 → 添加到主屏幕（详见下文第三节） |
| 总控台 macOS 安装包 | `dist-app/CrewmindConsole.dmg`——双击即开，「部署运维」页签一键启动/停止服务器 |

总控 App 首次运行会让你选仓库目录（选 `~/dev/Crewmind`），之后记住。
服务器没开时，用户端会显示「服务器未在运行」并自动等待恢复，不再白屏。

## 〇、网站结构：`/` 是落地页，`/app/` 才是应用（2026-08-20 起）

| 路径 | 内容 |
|---|---|
| `/` | 产品落地页（静态页，`apps/web/index.html` + `landing.css` + `landing.js`，不含 React、不注册 Service Worker） |
| `/app/` | 聊天应用（React SPA，入口 `apps/web/app/index.html`；hash 路由照旧，管理后台是 `/app/#/admin`） |
| `/api/download/macos` | macOS 安装包下载（落地页的下载按钮打到这里，流式返回仓库根 `dist-app/Crewmind.dmg`；没构建过就是 404） |

两个入口都由 `apps/web/vite.config.ts` 的 `rollupOptions.input` 列出，`vite dev`
与 `vite preview` 两种模式下都成立。分发给同事的地址请给 **`/`**（落地页上有
下载与"直接用浏览器打开"的入口）；已经在用的人可以直接收藏 `/app/`。

升级注意（从 2026-08-20 之前的版本升上来）：

- PWA 的 `start_url`/`scope` 已改成 `/app/`。**已经加到主屏幕的旧图标仍指向 `/`**，
  打开会看到落地页——点一次 “Open Workspace” 即可，或删掉重新添加一次主屏图标。
- 桌面壳的目标地址末尾必须带 `/app/`。已经装过的同事，改
  `~/Library/Application Support/com.crewmind.desktop/crewmind.config.json` 的
  `prodUrl`（例如 `https://app.你的域名.com/app/`）；新打包的默认值已经带上了。
- 旧的 Service Worker 注册在 `/`，落地页脚本会自动把它注销掉（应用自己那个
  `/app/` scope 的不受影响），用户无需手动清缓存。

## 一、公网地址（现状：正式域名已配置，quick tunnel 降级为备用）

### 买域名并绑定 —— 已完成（2026-08）

实际配置记录（换机器/排障对照用）：

| 项 | 值 |
|---|---|
| 域名 | `crew-mind.xyz`（注册商 Porkbun） |
| named tunnel 名 | `crewmind` |
| Cloudflare tunnel 配置 | `~/.cloudflared/config.yml`（隧道 credentials-file 同目录下的 `<隧道id>.json`） |
| ingress | `crew-mind.xyz` 与 `www.crew-mind.xyz` 都转发到 `http://localhost:5173` |
| `.env` | `CREWMIND_ALLOWED_HOSTS` / `CREWMIND_ALLOWED_ORIGINS` 已含 `crew-mind.xyz`/`www.crew-mind.xyz`；另新增 `CREWMIND_PUBLIC_DOMAIN=crew-mind.xyz`、`CREWMIND_NAMED_TUNNEL=crewmind`（总控台「外部访问 · 正式域名」卡片读这两个键，缺省也是这两个值） |
| 总控台入口 | 「服务器」页签 ⑧ 外部访问 · 正式域名——进程状态、可达性探测、启停/重启按钮 |

`config.yml` 内容：
```yaml
tunnel: crewmind
credentials-file: /Users/<你>/.cloudflared/<隧道id>.json
ingress:
  - hostname: crew-mind.xyz
    service: http://localhost:5173
  - hostname: www.crew-mind.xyz
    service: http://localhost:5173
  - service: http_status:404
```

**✅ 公网已接管（2026-08-22 17:03 SGT 复核）**：注册局 NS = `coco`/`stanley`
.ns.cloudflare.com（RDAP 权威确认），全球 DNS 已解析根域到 Cloudflare 边缘，
named tunnel 即公网入口。（此前一次核查显示仍是 Porkbun NS，是撞上了
Porkbun 保存生效前的窗口期，已过时。）

### 备用：临时隧道（quick tunnel）

`./scripts/tunnel.sh` 起一条 Cloudflare 快速隧道，得到一个
`https://<随机词>.trycloudflare.com` 地址。**每次重启地址都会变**，只适合
应急（比如正式隧道临时坏了，或者要给一个用完即弃的一次性链接）；日常应该
用上面的正式域名。门禁靠邀请码注册+密码，两条通道都一样。总控台里这个功能
折叠在「⑨ 临时隧道（备用）」里。

### 日常运维

- **起停 named tunnel**：`cloudflared tunnel run crewmind`（前台跑，
  `Ctrl-C` 停）；后台常驻用 `nohup cloudflared tunnel run crewmind &`，或
  直接用总控台「外部访问 · 正式域名」卡片的启动/停止/重启按钮——**重启
  地址不变**，因为域名是 Cloudflare 那边的 DNS 记录决定的，不是进程决定的。
- **开机自启**：`cloudflared service install`（需要 sudo，把隧道注册成
  launchd/systemd 服务，重启电脑自动带起来）——这一步涉及系统权限，留给
  你自己手动跑，总控台不会代劳。
- **换机器迁移**：新机器上 `brew install cloudflared`（或对应平台的安装
  方式），把旧机器的 `~/.cloudflared/` 整个目录拷过去（含
  `config.yml` 和 `<隧道id>.json` 凭据文件），新机器上
  `cloudflared tunnel run crewmind` 就能接管——域名不用改，Cloudflare 那边
  认的是隧道凭据，不是发起连接的机器。

## 二、macOS 安装包

- 安装包：`dist-app/Crewmind.dmg`（构建：`npm run build:desktop` 后
  `hdiutil create -volname Crewmind -srcfolder .../Crewmind.app -format UDZO dist-app/Crewmind.dmg`）。
- 安装：双击 DMG → 把 Crewmind 拖进"应用程序"。
- **首次打开**（未签名，Gatekeeper 会拦）：右键 App → 打开 → 再点"打开"。
  只需一次。彻底去掉这个弹窗需要 Apple Developer 账号（$99/年）做签名+公证。
- 给同事分发前：编辑 App 内配置把服务器地址指向公网域名——
  首次运行后改 `~/Library/Application Support/com.crewmind.desktop/crewmind.config.json`
  里的 `prodUrl` 为 `https://app.你的域名.com/app/`（或打包前改
  `apps/desktop/src-tauri/crewmind.config.json` 再构建）。**末尾的 `/app/` 不能丢**，
  否则桌面壳打开的是落地页而不是聊天应用（见第〇节）。
- 也可以让同事直接在落地页 `https://app.你的域名.com/` 点 “Download → Download
  for macOS”，那个按钮走 `/api/download/macos`，直接把这台服务器上的
  `dist-app/Crewmind.dmg` 发给他们；`dist-app` 里没有这个文件时返回 404。

## 三、iPhone 安装（PWA，无需 App Store）

1. iPhone 上用 **Safari**（必须是 Safari）打开服务器地址
   （临时隧道地址或以后的 `https://app.你的域名.com`）。
2. 登录你的账号。
3. 点底部**分享按钮**（方框加向上箭头）→ 向下滑找到**「添加到主屏幕」**→ 添加。
4. 主屏幕出现紫色舵轮图标的 Crewmind——从这里打开就是全屏独立 App，
   支持锁屏推送（iOS 16.4+，首次会请求通知权限）。

注意：iPhone 与服务器不在同一网络时必须走公网地址（隧道/域名）；
局域网内也可以直接用 `http://<这台Mac的IP>:5173` 试。
