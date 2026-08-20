# 发布与访问指南

## 最终交付四件套（2026-08-17）

| 交付物 | 位置 |
|---|---|
| Web 地址 | 临时隧道（每次重启会变，买域名后固定）——起法 `./scripts/tunnel.sh`，起完重启 dev:server 与 dev:web |
| 客户端 macOS 安装包 | `dist-app/Crewmind.dmg` |
| iPhone 安装 | Safari 打开 Web 地址 → 分享 → 添加到主屏幕（详见下文第三节） |
| 总控台 macOS 安装包 | `dist-app/CrewmindConsole.dmg`——双击即开，「部署运维」页签一键启动/停止服务器 |

总控 App 首次运行会让你选仓库目录（选 `~/dev/Crewmind`），之后记住。
服务器没开时，用户端会显示「服务器未在运行」并自动等待恢复，不再白屏。

## 一、公网地址（现状：临时隧道 → 目标：自有域名）

### 现在就能用的临时地址
`./scripts/tunnel.sh` 起一条 Cloudflare 快速隧道，得到一个
`https://<随机词>.trycloudflare.com` 地址。**每次重启隧道地址都会变**，
只适合试用；门禁靠邀请码注册+密码。

### 买域名并绑定（一次配置，永久稳定）
推荐 Cloudflare Registrar（成本价无溢价，且和隧道同一家，全程一个面板）：

1. 注册 cloudflare.com 账号 → 左侧 **Domain Registration → Register Domains**
   → 搜一个喜欢的域名（如 `crewmind.app`/`.io`/`.dev`，年费约 $10-30）→ 付款。
2. 本机执行（一次性）：
   ```bash
   cloudflared tunnel login          # 浏览器授权，选中你的域名
   cloudflared tunnel create crewmind
   cloudflared tunnel route dns crewmind app.你的域名.com
   ```
3. 建配置 `~/.cloudflared/config.yml`：
   ```yaml
   tunnel: crewmind
   credentials-file: /Users/<你>/.cloudflared/<隧道id>.json
   ingress:
     - hostname: app.你的域名.com
       service: http://localhost:5173
     - service: http_status:404
   ```
4. 把 `app.你的域名.com` 加进 `.env` 的 `CREWMIND_ALLOWED_HOSTS` 与
   `CREWMIND_ALLOWED_ORIGINS`（逗号追加），重启 dev:server 与 dev:web。
5. 常驻运行：`cloudflared tunnel run crewmind`（可用
   `cloudflared service install` 注册为开机自启）。

之后 `https://app.你的域名.com` 永久指向这台服务器，换机器也不换地址
（新机器装 cloudflared + 拷 `~/.cloudflared` 即可接管）。

## 二、macOS 安装包

- 安装包：`dist-app/Crewmind.dmg`（构建：`npm run build:desktop` 后
  `hdiutil create -volname Crewmind -srcfolder .../Crewmind.app -format UDZO dist-app/Crewmind.dmg`）。
- 安装：双击 DMG → 把 Crewmind 拖进"应用程序"。
- **首次打开**（未签名，Gatekeeper 会拦）：右键 App → 打开 → 再点"打开"。
  只需一次。彻底去掉这个弹窗需要 Apple Developer 账号（$99/年）做签名+公证。
- 给同事分发前：编辑 App 内配置把服务器地址指向公网域名——
  首次运行后改 `~/Library/Application Support/com.crewmind.desktop/crewmind.config.json`
  里的 `prodUrl` 为 `https://app.你的域名.com`（或打包前改
  `apps/desktop/src-tauri/crewmind.config.json` 再构建）。

## 三、iPhone 安装（PWA，无需 App Store）

1. iPhone 上用 **Safari**（必须是 Safari）打开服务器地址
   （临时隧道地址或以后的 `https://app.你的域名.com`）。
2. 登录你的账号。
3. 点底部**分享按钮**（方框加向上箭头）→ 向下滑找到**「添加到主屏幕」**→ 添加。
4. 主屏幕出现紫色舵轮图标的 Crewmind——从这里打开就是全屏独立 App，
   支持锁屏推送（iOS 16.4+，首次会请求通知权限）。

注意：iPhone 与服务器不在同一网络时必须走公网地址（隧道/域名）；
局域网内也可以直接用 `http://<这台Mac的IP>:5173` 试。
