// The entire console UI: one self-contained HTML document (inline CSS + JS,
// no external requests) so the whole `deploy/` folder stays copy-paste
// portable with zero build step and zero third-party dependencies.
//
// 2026-08: upgraded from a single-column deploy page into a tabbed 运营总控
// (left sidebar). Tab 1 keeps the original deploy/run functionality verbatim;
// the other tabs speak the Owner API (packages/shared/src/protocol.ts, "Owner
// API" section) THROUGH the console's /api/owner/* proxy, which attaches the
// X-Owner-Key header server-side. Owner endpoints that 404 (not implemented
// yet) or can't be reached (server down) render a "服务端未就绪" state
// instead of an error — the console is built against the contract.
import { ENV_FIELDS } from './envfields.mjs'

export function renderPage() {
  const fieldsJson = JSON.stringify(ENV_FIELDS)
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Crewmind 总控</title>
<style>
  :root {
    --bg: #fbfafc;
    --panel: #ffffff;
    --panel-2: #f2ecfe;
    --border: #edeaf2;
    --text: #1f1c24;
    --muted: #645f6e;
    --accent: #7c3aed;
    --accent-contrast: #ffffff;
    --ok: #3f8f52;
    --ok-bg: #e9f5ea;
    --warn: #b8790f;
    --warn-bg: #fbf1de;
    --fail: #c1442f;
    --fail-bg: #fbe9e5;
    --code-bg: #f2ecfe;
    --shadow: 0 1px 2px rgba(31, 28, 36, 0.06), 0 4px 14px rgba(31, 28, 36, 0.05);
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #131118;
      --panel: #1e1b24;
      --panel-2: rgba(167, 139, 250, 0.16);
      --border: #2e2a38;
      --text: #f2f0f5;
      --muted: #a5a0af;
      --accent: #a78bfa;
      --accent-contrast: #ffffff;
      --ok: #6ac386;
      --ok-bg: #1f2f22;
      --warn: #e3ac4c;
      --warn-bg: #322a17;
      --fail: #e78573;
      --fail-bg: #35211d;
      --code-bg: #1e1b24;
      --shadow: 0 1px 2px rgba(0, 0, 0, 0.3), 0 4px 14px rgba(0, 0, 0, 0.25);
    }
  }
  * { box-sizing: border-box; }
  [hidden] { display: none !important; }
  body {
    margin: 0;
    background: var(--bg);
    color: var(--text);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
    line-height: 1.55;
  }
  .layout { display: flex; min-height: 100vh; }
  nav.side {
    width: 190px; flex-shrink: 0; padding: 24px 12px;
    border-right: 1px solid var(--border);
    position: sticky; top: 0; align-self: flex-start; height: 100vh; overflow-y: auto;
  }
  nav.side .brand { font-size: 16px; font-weight: 700; padding: 0 10px 14px; }
  nav.side .brand small { display: block; font-weight: 400; font-size: 11px; color: var(--muted); }
  .nav-item {
    display: block; width: 100%; text-align: left; margin-bottom: 2px;
    border: none; background: transparent; color: var(--muted);
    padding: 8px 10px; border-radius: 8px; font: inherit; font-size: 13.5px; cursor: pointer;
  }
  .nav-item:hover { background: var(--panel-2); color: var(--text); }
  .nav-item.active { background: var(--accent); color: var(--accent-contrast); font-weight: 600; }
  main.main { flex: 1; min-width: 0; }
  .wrap { max-width: 920px; margin: 0 auto; padding: 28px 20px 80px; }
  @media (max-width: 760px) {
    .layout { display: block; }
    nav.side {
      width: auto; height: auto; position: static; border-right: none;
      border-bottom: 1px solid var(--border);
      display: flex; align-items: center; gap: 4px; overflow-x: auto; padding: 10px 12px;
    }
    nav.side .brand { padding: 0 8px 0 0; white-space: nowrap; }
    nav.side .brand small { display: none; }
    .nav-item { width: auto; white-space: nowrap; margin-bottom: 0; }
  }
  header.top { margin-bottom: 24px; }
  header.top h1 { font-size: 22px; margin: 0 0 4px; }
  header.top p { margin: 0; color: var(--muted); font-size: 13px; }
  .card {
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 12px;
    box-shadow: var(--shadow);
    padding: 18px 20px;
    margin-bottom: 18px;
  }
  .card h2 { font-size: 15px; margin: 0 0 4px; display: flex; align-items: center; gap: 8px; }
  .card .desc { color: var(--muted); font-size: 12.5px; margin: 0 0 14px; }
  .row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
  .row + .row { margin-top: 10px; }
  button {
    font: inherit;
    border: 1px solid var(--border);
    background: var(--panel-2);
    color: var(--text);
    padding: 8px 14px;
    border-radius: 8px;
    cursor: pointer;
  }
  button:hover:not(:disabled) { filter: brightness(0.97); }
  button:disabled { opacity: 0.5; cursor: not-allowed; }
  button.primary { background: var(--accent); border-color: var(--accent); color: var(--accent-contrast); font-weight: 600; }
  button.danger { border-color: var(--fail); color: var(--fail); background: transparent; }
  button.small { padding: 5px 10px; font-size: 12.5px; }
  .badge { display: inline-flex; align-items: center; gap: 5px; font-size: 12px; padding: 3px 9px; border-radius: 999px; font-weight: 600; }
  .badge.ok { background: var(--ok-bg); color: var(--ok); }
  .badge.warn { background: var(--warn-bg); color: var(--warn); }
  .badge.fail { background: var(--fail-bg); color: var(--fail); }
  .badge.muted { background: var(--panel-2); color: var(--muted); }
  ul.checklist { list-style: none; margin: 0; padding: 0; }
  ul.checklist li {
    display: flex; align-items: flex-start; gap: 10px;
    padding: 9px 0; border-top: 1px solid var(--border);
  }
  ul.checklist li:first-child { border-top: none; }
  .check-main { flex: 1; min-width: 0; }
  .check-label { font-weight: 600; font-size: 13.5px; }
  .check-detail { color: var(--muted); font-size: 12.5px; margin-top: 2px; }
  .check-fix { font-size: 12px; margin-top: 6px; background: var(--code-bg); border-radius: 6px; padding: 6px 9px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; white-space: pre-wrap; word-break: break-word; }
  .steps { display: flex; flex-wrap: wrap; gap: 8px; margin: 4px 0 12px; }
  .step-pill { font-size: 12px; padding: 4px 10px; border-radius: 999px; border: 1px solid var(--border); color: var(--muted); }
  .step-pill.running { border-color: var(--accent); color: var(--accent); }
  .step-pill.ok { border-color: var(--ok); color: var(--ok); }
  .step-pill.fail { border-color: var(--fail); color: var(--fail); }
  .step-pill.skipped { border-color: var(--border); color: var(--muted); text-decoration: line-through; }
  pre.log {
    background: var(--code-bg);
    border-radius: 8px;
    padding: 10px 12px;
    font-size: 12px;
    max-height: 260px;
    overflow: auto;
    margin: 0;
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    white-space: pre-wrap;
    word-break: break-word;
  }
  .field { margin-bottom: 12px; }
  .field label { display: block; font-size: 12.5px; font-weight: 600; margin-bottom: 4px; }
  .field .help { font-size: 11.5px; color: var(--muted); margin-top: 3px; }
  .field input, .field select, .field textarea {
    width: 100%; font: inherit; padding: 7px 9px; border-radius: 7px;
    border: 1px solid var(--border); background: var(--panel-2); color: var(--text);
  }
  .field textarea { resize: vertical; min-height: 64px; }
  .field-required::after { content: " *"; color: var(--fail); }
  .grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 0 16px; }
  @media (max-width: 640px) { .grid2 { grid-template-columns: 1fr; } }
  .status-line { display: flex; align-items: center; gap: 8px; font-size: 13px; padding: 6px 0; }
  .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--muted); flex-shrink: 0; }
  .dot.ok { background: var(--ok); }
  .dot.fail { background: var(--fail); }
  .dot.warn { background: var(--warn); }
  code.inline { background: var(--code-bg); padding: 1px 6px; border-radius: 5px; font-size: 12px; }
  a.link { color: var(--accent); text-decoration: none; }
  a.link:hover { text-decoration: underline; }
  .hidden { display: none !important; }
  .toast {
    position: fixed; bottom: 20px; left: 50%; transform: translateX(-50%);
    background: var(--text); color: var(--bg); padding: 8px 16px; border-radius: 8px;
    font-size: 13px; opacity: 0; pointer-events: none; transition: opacity 0.2s;
    box-shadow: var(--shadow); z-index: 60;
  }
  .toast.show { opacity: 1; }

  /* ---- owner tabs ---- */
  .tbl-scroll { overflow-x: auto; }
  table.tbl { width: 100%; border-collapse: collapse; font-size: 13px; }
  table.tbl th {
    text-align: left; font-size: 12px; color: var(--muted); font-weight: 600;
    padding: 6px 10px 6px 0; border-bottom: 1px solid var(--border); white-space: nowrap;
  }
  table.tbl td { padding: 8px 10px 8px 0; border-bottom: 1px solid var(--border); vertical-align: top; }
  table.tbl tr:last-child td { border-bottom: none; }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12.5px; }
  .notready {
    border: 1px dashed var(--border); border-radius: 10px; padding: 22px;
    text-align: center; color: var(--muted); font-size: 13px;
  }
  .notready b { display: block; color: var(--text); font-size: 14px; margin-bottom: 4px; }
  .tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; margin-bottom: 14px; }
  .tile { background: var(--panel-2); border-radius: 10px; padding: 10px 12px; }
  .tile .k { font-size: 11.5px; color: var(--muted); }
  .tile .v { font-size: 17px; font-weight: 700; margin-top: 2px; word-break: break-word; }
  .notice {
    background: var(--warn-bg); color: var(--warn); border-radius: 10px;
    padding: 10px 14px; font-size: 12.5px; margin-bottom: 16px;
  }
  .notice.accent {
    background: var(--accent); color: var(--accent-contrast);
    display: flex; align-items: center; justify-content: space-between;
    gap: 12px; flex-wrap: wrap; font-size: 13.5px; font-weight: 600;
    padding: 12px 16px;
  }
  .notice.accent button {
    background: var(--accent-contrast); color: var(--accent); border-color: transparent;
    font-weight: 700; flex-shrink: 0;
  }
  .steps-guide { display: flex; flex-wrap: wrap; gap: 10px; margin: 10px 0 4px; }
  .steps-guide .step-item {
    flex: 1 1 160px; background: var(--panel-2); border-radius: 10px; padding: 10px 12px; font-size: 12.5px;
  }
  .steps-guide .step-item b { display: block; font-size: 12px; color: var(--accent); margin-bottom: 3px; }
  .origin-badge { font-size: 11px; padding: 2px 8px; border-radius: 999px; font-weight: 600; }
  .origin-badge.builtin { background: var(--panel-2); color: var(--muted); }
  .origin-badge.official { background: var(--ok-bg); color: var(--ok); }
  .origin-badge.team { background: var(--warn-bg); color: var(--warn); }
  .modal-overlay {
    position: fixed; inset: 0; background: rgba(0,0,0,0.45); z-index: 50;
    display: flex; align-items: center; justify-content: center; padding: 20px;
  }
  .modal {
    background: var(--panel); border: 1px solid var(--border); border-radius: 12px;
    box-shadow: var(--shadow); max-width: 460px; width: 100%; padding: 18px 20px;
    max-height: 85vh; overflow-y: auto;
  }
  .modal h3 { margin: 0 0 8px; font-size: 15px; }
  .modal .modal-body { font-size: 13px; color: var(--muted); }
  .modal .modal-body p { margin: 0 0 10px; }
  .modal .modal-actions { display: flex; justify-content: flex-end; gap: 10px; margin-top: 16px; }
  .secret-box {
    display: flex; align-items: center; gap: 8px; background: var(--code-bg);
    border-radius: 8px; padding: 10px 12px; margin: 10px 0;
  }
  .secret-box code { flex: 1; word-break: break-all; font-size: 13px; }

  /* ---- 更新与发布 ---- */
  .checkline { display: inline-flex; align-items: center; gap: 6px; font-size: 12.5px; color: var(--muted); cursor: pointer; }
  .checkline input { margin: 0; }
  .card h3 { font-size: 13.5px; margin: 20px 0 8px; }
  .agent-pick { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 14px; }
  .agent-pick label {
    display: inline-flex; align-items: center; gap: 7px; font-size: 13px;
    border: 1px solid var(--border); background: var(--panel-2);
    border-radius: 9px; padding: 7px 12px; cursor: pointer;
  }
  .agent-pick label.off { opacity: 0.5; cursor: not-allowed; }
  .agent-pick label.on { border-color: var(--accent); color: var(--accent); font-weight: 600; }
  .agent-pick .where { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11px; color: var(--muted); }
  /* 发布确认面板比其它弹窗要装得下更多东西（版本号、说明、将发出的请求）。 */
  .modal.wide { max-width: 560px; }
  .modal .field label { color: var(--text); }
  .verpick { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 8px; }
  .verpick button.on { background: var(--accent); border-color: var(--accent); color: var(--accent-contrast); font-weight: 600; }
  .danger-note {
    background: var(--fail-bg); color: var(--fail); border-radius: 10px;
    padding: 10px 14px; font-size: 12.5px; margin: 12px 0;
  }
  .plan-box {
    background: var(--code-bg); border-radius: 8px; padding: 10px 12px; margin-top: 10px;
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 11.5px; white-space: pre-wrap; word-break: break-word; max-height: 190px; overflow: auto;
  }
</style>
</head>
<body>
<div class="layout">
  <nav class="side" id="sideNav">
    <div class="brand">Crewmind 总控<small>127.0.0.1 only</small></div>
    <button class="nav-item active" data-tab="ops">部署运维</button>
    <button class="nav-item" data-tab="users">用户</button>
    <button class="nav-item" data-tab="invites">邀请码</button>
    <button class="nav-item" data-tab="library">能力库</button>
    <button class="nav-item" data-tab="versions">版本发布</button>
    <button class="nav-item" data-tab="announcements">公告</button>
    <button class="nav-item" data-tab="backups">备份</button>
    <button class="nav-item" data-tab="health">健康</button>
    <button class="nav-item" data-tab="usage">用量</button>
    <button class="nav-item" data-tab="release">更新与发布</button>
  </nav>
  <main class="main"><div class="wrap">

  <div class="notice hidden" id="ownerKeyNotice">
    本次启动新生成了 <code class="inline">CREWMIND_OWNER_KEY</code> 并写入 .env —— 需要重启服务端后，Owner API 才会认这把钥匙。
  </div>

  <!-- ======================= 页签 1：部署运维（原有功能） ======================= -->
  <div class="tab" id="tab-ops">
  <header class="top">
    <h1>部署运维</h1>
    <p>本地部署 / 启动工具 &middot; 只监听 127.0.0.1 &middot; 仓库路径见下方</p>
    <p id="repoRootLine" style="margin-top:4px"><code class="inline" id="repoRoot">…</code></p>
  </header>

  <div class="notice accent hidden" id="migrationBanner">
    <span id="migrationBannerText">检测到迁移包数据 —— 部署完成后可一键恢复。</span>
    <button class="small" id="btnMigrationRestore">立即恢复</button>
  </div>

  <section class="card">
    <h2>① 环境检查</h2>
    <p class="desc">检查 Node / npm / Docker / 文档预览依赖。不会自动执行需要 sudo 的命令，只给出命令，你来决定要不要跑。</p>
    <div class="row">
      <button class="primary" id="btnCheck">运行环境检查</button>
      <span class="badge muted" id="checkSummary" hidden></span>
    </div>
    <ul class="checklist" id="checkList" style="margin-top:12px"></ul>
  </section>

  <section class="card">
    <h2>② 环境变量</h2>
    <p class="desc">首次部署会自动从 .env.example 生成 .env。这里只补缺，已经有值的字段不会被覆盖 —— 除非你自己在这里改了再保存。</p>
    <div class="grid2" id="envFields"></div>
    <div class="row">
      <button class="primary" id="btnSaveEnv">保存</button>
      <span class="badge" id="envSaveStatus" hidden></span>
    </div>
  </section>

  <section class="card">
    <h2>③ 一键部署</h2>
    <p class="desc">npm install → npm run build → 补全 .env → docker compose up -d（如可用）→ 启动服务端并等待健康检查。全程幂等，重复点安全。</p>
    <div class="steps" id="deploySteps">
      <span class="step-pill" data-step="env">环境变量</span>
      <span class="step-pill" data-step="install">安装依赖</span>
      <span class="step-pill" data-step="build">构建</span>
      <span class="step-pill" data-step="docker">容器服务</span>
      <span class="step-pill" data-step="start">启动 &amp; 健康检查</span>
    </div>
    <div class="row">
      <button class="primary" id="btnDeploy">开始部署</button>
    </div>
    <pre class="log" id="deployLog" style="margin-top:12px"></pre>
  </section>

  <section class="card">
    <h2>④ 启动 / 停止 / 状态</h2>
    <p class="desc">生产模式：服务端用 tsx 单次运行（非 watch），Web 用 vite preview 提供构建产物。进程信息在 <code class="inline">deploy/run/</code>。</p>
    <div id="statusLines"></div>
    <div class="row" style="margin-top:10px">
      <button class="primary" id="btnStart">启动</button>
      <button class="danger" id="btnStop">停止</button>
      <button id="btnRefreshStatus">刷新状态</button>
    </div>
    <pre class="log" id="startLog" style="margin-top:12px" hidden></pre>
  </section>

  <section class="card">
    <h2>⑤ 打开</h2>
    <div class="row">
      <button class="primary" id="btnOpenWeb">打开工作台</button>
      <button id="btnOpenAdmin">打开管理后台</button>
    </div>
  </section>

  <section class="card">
    <h2>⑥ 文档服务（docx 在线预览 / 编辑）</h2>
    <p class="desc">Gotenberg（文档预览转换）+ OnlyOffice（在线编辑）两个容器。docx 预览/编辑报错多半是这两个没起来 —— 通常是 docker（colima / Docker Desktop）本身没启动。</p>
    <div id="docServiceLines"></div>
    <div class="row" style="margin-top:10px">
      <button class="primary" id="btnDocServiceStart">启动文档服务</button>
      <button class="danger" id="btnDocServiceStop">停止文档服务</button>
    </div>
    <pre class="log" id="docServiceLog" style="margin-top:12px" hidden></pre>
  </section>

  <section class="card hidden" id="tunnelCard">
    <h2>⑦ 外部访问（Cloudflare 隧道，可选）</h2>
    <p class="desc">通过 scripts/tunnel.sh 起一条公开 HTTPS 隧道，方便异地队友临时访问。地址是公开的 —— 真正的门是邀请码和密码。</p>
    <div class="row">
      <button class="primary" id="btnTunnelStart">启动隧道</button>
      <button class="danger" id="btnTunnelStop">停止隧道</button>
      <span id="tunnelUrlBadge"></span>
    </div>
    <pre class="log" id="tunnelLog" style="margin-top:12px" hidden></pre>
  </section>
  </div>

  <!-- ======================= 页签 2：用户 ======================= -->
  <div class="tab hidden" id="tab-users">
    <header class="top"><h1>用户</h1><p>服务器上的全部账号。重置密码 / 删除成员都走服务端的 Owner API，与产品内管理后台共用同一套写路径。</p></header>
    <section class="card">
      <div class="row" style="margin-bottom:12px">
        <button id="btnUsersReload">刷新</button>
        <span class="badge muted" id="usersCount" hidden></span>
      </div>
      <div id="usersBody"></div>
    </section>
  </div>

  <!-- ======================= 页签 3：邀请码 ======================= -->
  <div class="tab hidden" id="tab-invites">
    <header class="top"><h1>邀请码</h1><p>新成员注册需要邀请码（一次性，自动过期）。在这里签发，把 code 发给要加入的人。</p></header>
    <section class="card">
      <div class="row" style="margin-bottom:12px">
        <button class="primary" id="btnInviteCreate">签发邀请码</button>
        <button id="btnInvitesReload">刷新</button>
      </div>
      <div id="inviteFresh"></div>
      <div id="invitesBody"></div>
    </section>
  </div>

  <!-- ======================= 页签：能力库 ======================= -->
  <div class="tab hidden" id="tab-library">
    <header class="top">
      <h1>能力库</h1>
      <p>全站 Skill / MCP 登记簿。官方包会出现在所有团队的能力列表里，标「推荐」——
        是否启用永远由各群自己决定，总控只负责分发，绝不强制启用。</p>
    </header>

    <section class="card">
      <h2>上传官方 Skill</h2>
      <p class="desc">zip 包，根目录（或唯一顶层目录）里要有 SKILL.md。上传后 origin 记为「官方」，出现在所有团队的能力列表。</p>
      <div class="row">
        <input type="file" id="librarySkillFile" accept=".zip" />
        <button class="primary" id="btnLibrarySkillUpload">上传</button>
      </div>
    </section>

    <section class="card">
      <h2>导入官方 MCP</h2>
      <p class="desc">粘贴 manifest JSON（name / description / transport / command / args / url / envKeys）。不接受 env 的值 —— 那些和普通 MCP 一样由各群管理员事后填。</p>
      <div class="field">
        <textarea id="libraryMcpManifest" placeholder='{"name":"...","description":"...","transport":"stdio","command":"...","args":[],"envKeys":[]}' style="min-height:110px"></textarea>
      </div>
      <div class="row"><button class="primary" id="btnLibraryMcpImport">导入</button></div>
    </section>

    <section class="card">
      <div class="row" style="margin-bottom:12px">
        <button id="btnLibraryReload">刷新</button>
      </div>
      <div id="libraryBody"></div>
    </section>
  </div>

  <!-- ======================= 页签 4：版本发布 ======================= -->
  <div class="tab hidden" id="tab-versions">
    <header class="top"><h1>版本发布</h1><p>三端版本门禁（min = 低于即强制更新，latest = 提示可更新）。</p></header>
    <section class="card">
      <p class="desc" style="margin-bottom:14px">
        各端更新机制不同：<b>Web</b> 端刷新页面即完成更新（版本门禁只触发一个"请刷新"的提示/拦截）；
        <b>iOS / macOS</b> 原生壳走 App Store / TestFlight 分发，总控不负责推送安装包 ——
        这里只做门禁：低于 min 版本的客户端会被要求先去商店更新。
      </p>
      <div id="versionsBody"></div>
    </section>
  </div>

  <!-- ======================= 页签 5：公告 ======================= -->
  <div class="tab hidden" id="tab-announcements">
    <header class="top"><h1>公告</h1><p>发布后所有登录用户会看到站点横幅，到期自动消失。只有总控能发公告，产品内管理员不能。</p></header>
    <section class="card">
      <h2>发布公告</h2>
      <div class="field"><label for="annText">内容</label><textarea id="annText" placeholder="例如：今晚 23:00 服务器维护，预计 10 分钟。"></textarea></div>
      <div class="grid2">
        <div class="field">
          <label for="annLevel">级别</label>
          <select id="annLevel">
            <option value="info">info — 普通通知</option>
            <option value="warning">warning — 橙色警示</option>
          </select>
        </div>
        <div class="field">
          <label for="annExpires">过期时间（留空 = 一直显示直到删除）</label>
          <input type="datetime-local" id="annExpires" />
        </div>
      </div>
      <div class="row"><button class="primary" id="btnAnnCreate">发布</button></div>
    </section>
    <section class="card">
      <h2>历史公告（含已过期）</h2>
      <div class="row" style="margin-bottom:12px"><button id="btnAnnReload">刷新</button></div>
      <div id="annBody"></div>
    </section>
  </div>

  <!-- ======================= 页签 6：备份 ======================= -->
  <div class="tab hidden" id="tab-backups">
    <header class="top"><h1>备份</h1><p>数据库 + 工作区快照。恢复会覆盖当前数据，操作前请三思。</p></header>

    <section class="card">
      <h2>打包迁移</h2>
      <p class="desc">把源码 + 全量备份（数据库/工作区/文件版本）+ 这个控制台 + 恢复说明打成一个包，直接搬到新机器。文件较大，打包和下载都需要一点时间。</p>
      <div class="row">
        <button class="primary" id="btnMigrationBundleCreate">打包并下载</button>
      </div>
      <div class="steps-guide">
        <div class="step-item"><b>① 拷到新机</b>把下载的包整个拷到新机器上任意目录。</div>
        <div class="step-item"><b>② 解包</b>解压（tar.gz 用 <code class="inline">tar -xzf</code>，或图形工具双击）。</div>
        <div class="step-item"><b>③ 双击控制台</b>进解包出来的 <code class="inline">deploy/</code> 目录，双击控制台入口，跟着「部署运维」页签走一遍部署；部署完这里会出现恢复引导条。</div>
      </div>
    </section>

    <section class="card">
      <div class="row" style="margin-bottom:12px">
        <button class="primary" id="btnBackupCreate">新建备份</button>
        <button id="btnBackupsReload">刷新</button>
      </div>
      <div id="backupsBody"></div>
    </section>
  </div>

  <!-- ======================= 页签 7：健康 ======================= -->
  <div class="tab hidden" id="tab-health">
    <header class="top"><h1>健康</h1><p>服务端运行状态，每 30 秒自动刷新。</p></header>
    <section class="card">
      <div class="row" style="margin-bottom:12px">
        <button id="btnHealthReload">立即刷新</button>
        <span class="badge muted" id="healthStamp" hidden></span>
      </div>
      <div id="healthBody"></div>
    </section>
  </div>

  <!-- ======================= 页签 8：用量 ======================= -->
  <div class="tab hidden" id="tab-usage">
    <header class="top"><h1>用量</h1><p>全服务器 token / 费用汇总（近 30 天）。按人/按群的细分图表在产品内管理后台看。</p></header>
    <section class="card">
      <div class="row" style="margin-bottom:12px"><button id="btnUsageReload">刷新</button></div>
      <div id="usageBody"></div>
    </section>
  </div>

  <!-- ======================= 页签 9：更新与发布 ======================= -->
  <div class="tab hidden" id="tab-release">
    <header class="top">
      <h1>更新与发布</h1>
      <p>填一句需求 → 交给本机的 AI agent 去改 → 构建测试版本自己先试 → 满意了，由你亲手点发布。</p>
      <p style="margin-top:4px"><b>没点发布之前，任何用户端都收不到更新提示。</b>这是刻意的：发布是唯一的推送开关。</p>
    </header>

    <div class="notice hidden" id="releaseModeNotice"></div>

    <section class="card">
      <h2>① 交给 AI 改</h2>
      <p class="desc">
        开场白 = <code class="inline">docs/AGENT_BRIEF.md</code> 全文 + 你写的需求 + 一句固定收尾。
        哪怕换一个完全没有本项目记忆的 agent，靠这份 brief 也能几分钟上手 —— 所以别让它烂掉，
        agent 发现了新坑应该补回那份文件。
      </p>
      <div id="agentClis"></div>
      <div class="field">
        <label for="agentRequirement">这次要改什么（写清楚"要什么效果"，不用写"怎么实现"）</label>
        <textarea id="agentRequirement" placeholder="例如：群聊里的文件卡片，加一个「在 Finder 里显示」的按钮。" style="min-height:96px"></textarea>
      </div>
      <div class="row">
        <button class="primary" id="btnAgentDispatch">唤起 agent 开工</button>
        <button id="btnAgentCopy">复制开场白</button>
        <label class="checkline"><input type="checkbox" id="agentDryRun" />只生成命令，不开终端（预演）</label>
      </div>
      <div class="notice" style="margin:14px 0 0">
        agent 干完活只负责提交代码。<b>版本与发布永远由你在这一页点</b> ——
        开场白里已经写死了「不要自己 bump 版本或发布」。
      </div>
      <pre class="log hidden" id="agentDispatchOut" style="margin-top:12px"></pre>
    </section>

    <section class="card">
      <h2>② 构建测试版本</h2>
      <p class="desc">
        typecheck → build（可选再打一个 macOS .app）。构建成功会登记一条候选版本。
        这一步完全在本机，<b>不改版本号、不通知任何客户端</b>。
      </p>
      <div class="steps" id="buildSteps">
        <span class="step-pill" data-step="typecheck">typecheck</span>
        <span class="step-pill" data-step="build">build</span>
        <span class="step-pill" data-step="desktop">build:desktop</span>
      </div>
      <div class="row">
        <button class="primary" id="btnBuildCandidate">构建测试版本</button>
        <label class="checkline"><input type="checkbox" id="buildDesktop" />同时构建 macOS 用户端 .app</label>
      </div>
      <pre class="log hidden" id="buildLog" style="margin-top:12px"></pre>
      <h3>候选版本（最近 5 条）</h3>
      <div id="candidatesBody"></div>
    </section>

    <section class="card">
      <h2>③ 发布</h2>
      <p class="desc">
        在上面的候选版本里点「发布这个版本」。发布会改版本号、重建、重启生产实例，
        最后才更新版本策略并（可选）发一条站内公告 —— 用户端就是在最后这一步才知道有新版本。
      </p>
      <div id="publishState"></div>
      <pre class="log hidden" id="publishLog" style="margin-top:12px"></pre>
    </section>

    <section class="card">
      <h2>④ 历史与回滚</h2>
      <p class="desc">
        已经发布出去的版本。回滚不自动跑 <code class="inline">git reset</code>（会连别人没提交的改动一起删）——
        这里给命令，你自己跑。真正能立刻止血的是「把更新提示改回上一版」。
      </p>
      <div id="publishedBody"></div>
    </section>
  </div>

  </div></main>
</div>
<div class="toast" id="toast"></div>
<div class="modal-overlay hidden" id="modalOverlay"><div class="modal" id="modalBox"></div></div>

<script>
const ENV_FIELDS = ${fieldsJson};

function el(tag, attrs, children) {
  const node = document.createElement(tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (k === 'text') node.textContent = v;
    else if (k === 'html') node.innerHTML = v;
    else node.setAttribute(k, v);
  }
  if (children) for (const c of children) node.appendChild(c);
  return node;
}

function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 2200);
}

async function api(path, opts) {
  const res = await fetch(path, opts);
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const ct = res.headers.get('content-type') || '';
  return ct.includes('application/json') ? res.json() : res.text();
}

function statusIcon(status) {
  return status === 'ok' ? '✓' : status === 'warn' ? '!' : status === 'fail' ? '×' : '…';
}

// ---------- tabs ----------

let healthTimer = null;

const TAB_LOADERS = {
  users: () => loadUsers(),
  invites: () => loadInvites(),
  library: () => loadLibrary(),
  versions: () => loadVersions(),
  announcements: () => loadAnnouncements(),
  backups: () => loadBackups(),
  health: () => loadHealth(),
  usage: () => loadUsage(),
  release: () => loadRelease(),
};

function activateTab(name) {
  for (const btn of document.querySelectorAll('#sideNav .nav-item')) {
    btn.classList.toggle('active', btn.dataset.tab === name);
  }
  for (const tab of document.querySelectorAll('.tab')) {
    tab.classList.toggle('hidden', tab.id !== 'tab-' + name);
  }
  if (healthTimer) { clearInterval(healthTimer); healthTimer = null; }
  if (name === 'health') {
    healthTimer = setInterval(() => loadHealth({ silent: true }), 30000);
  }
  if (TAB_LOADERS[name]) TAB_LOADERS[name]();
  if (location.hash !== '#' + name) history.replaceState(null, '', '#' + name);
}

document.getElementById('sideNav').addEventListener('click', (ev) => {
  const btn = ev.target.closest('.nav-item');
  if (btn) activateTab(btn.dataset.tab);
});

// ---------- modal ----------

function closeModal() {
  document.getElementById('modalOverlay').classList.add('hidden');
  document.getElementById('modalBox').innerHTML = '';
}

/**
 * showModal({ title, body: Node|Node[], actions: [{label, className?, onClick, id?}] })
 * onClick 返回 false 时不自动关闭（用于展示后续内容，如临时密码）。
 */
function showModal(cfg) {
  const box = document.getElementById('modalBox');
  box.innerHTML = '';
  box.className = 'modal' + (cfg.wide ? ' wide' : '');
  box.appendChild(el('h3', { text: cfg.title }));
  const body = el('div', { class: 'modal-body' });
  const nodes = Array.isArray(cfg.body) ? cfg.body : [cfg.body];
  for (const n of nodes) if (n) body.appendChild(n);
  box.appendChild(body);
  const actions = el('div', { class: 'modal-actions' });
  for (const a of cfg.actions) {
    const btn = el('button', { text: a.label, class: a.className || '' });
    if (a.id) btn.id = a.id;
    if (a.disabled) btn.disabled = true;
    btn.addEventListener('click', async () => {
      if (a.onClick) {
        btn.disabled = true;
        let keepOpen = false;
        try { keepOpen = (await a.onClick(btn)) === false; }
        finally { if (!keepOpen) btn.disabled = false; }
        if (!keepOpen) closeModal();
      } else {
        closeModal();
      }
    });
    actions.appendChild(btn);
  }
  box.appendChild(actions);
  document.getElementById('modalOverlay').classList.remove('hidden');
  return { box, body, actions };
}

document.getElementById('modalOverlay').addEventListener('click', (ev) => {
  if (ev.target.id === 'modalOverlay') closeModal();
});

function copyText(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(() => toast('已复制'), () => toast('复制失败，请手动选择复制'));
  } else {
    toast('复制失败，请手动选择复制');
  }
}

function secretBox(text) {
  const box = el('div', { class: 'secret-box' });
  box.appendChild(el('code', { text }));
  const btn = el('button', { class: 'small', text: '复制' });
  btn.addEventListener('click', () => copyText(text));
  box.appendChild(btn);
  return box;
}

// ---------- owner api plumbing ----------

// 所有 /api/owner/* 请求由控制台进程代理转发到 http://127.0.0.1:<PORT>，
// X-Owner-Key 在控制台一侧附加，浏览器接触不到 key。
class NotReadyError extends Error {
  constructor(reason) { super('owner api not ready'); this.notReady = true; this.reason = reason; }
}

async function ownerApi(path, opts) {
  let res;
  try {
    res = await fetch(path, opts);
  } catch (e) {
    throw new NotReadyError('offline');
  }
  if (res.status === 404) throw new NotReadyError('endpoint');
  if (res.status === 503) {
    let j = null;
    try { j = await res.json(); } catch {}
    if (j && j.notReady) throw new NotReadyError('offline');
    throw new Error((j && (j.error || j.message)) || 'HTTP 503');
  }
  if (!res.ok) {
    let msg = 'HTTP ' + res.status;
    try { const j = await res.json(); if (j && (j.error || j.message)) msg = j.error || j.message; } catch {}
    throw new Error(msg);
  }
  const ct = res.headers.get('content-type') || '';
  return ct.includes('application/json') ? res.json() : res.text();
}

function notReadyNode(reason, retry) {
  const wrap = el('div', { class: 'notready' });
  wrap.appendChild(el('b', { text: '服务端未就绪' }));
  wrap.appendChild(el('div', {
    text: reason === 'offline'
      ? 'Crewmind 服务端没有响应 —— 先在「部署运维」页签启动服务端。'
      : '服务端还没实现这个 Owner API 端点（正在开发中）。等服务端更新并重启后再来。',
  }));
  const btn = el('button', { class: 'small', text: '重试', style: 'margin-top:12px' });
  btn.addEventListener('click', retry);
  wrap.appendChild(btn);
  return wrap;
}

function errorNode(msg, retry) {
  const wrap = el('div', { class: 'notready' });
  wrap.appendChild(el('b', { text: '请求失败' }));
  wrap.appendChild(el('div', { text: msg }));
  const btn = el('button', { class: 'small', text: '重试', style: 'margin-top:12px' });
  btn.addEventListener('click', retry);
  wrap.appendChild(btn);
  return wrap;
}

/** 包一层通用加载：容器里渲染 loading → 数据 / 未就绪 / 错误。 */
async function ownerLoad(containerId, fetcher, renderer, retry) {
  const wrap = document.getElementById(containerId);
  wrap.innerHTML = '';
  wrap.appendChild(el('div', { class: 'check-detail', text: '加载中…' }));
  try {
    const data = await fetcher();
    wrap.innerHTML = '';
    renderer(wrap, data);
  } catch (e) {
    wrap.innerHTML = '';
    wrap.appendChild(e && e.notReady ? notReadyNode(e.reason, retry) : errorNode(e.message, retry));
  }
}

// ---------- formatting helpers ----------

function fmtTime(ms) {
  if (!ms) return '—';
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}

function fmtBytes(n) {
  if (n === null || n === undefined || isNaN(n)) return '—';
  if (n < 1024) return n + ' B';
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024, i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return (v >= 100 ? Math.round(v) : v.toFixed(1)) + ' ' + units[i];
}

function fmtTokens(n) {
  if (n === null || n === undefined) return '—';
  if (n >= 1e9) return (n / 1e9).toFixed(2) + 'B';
  if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(1) + 'K';
  return String(n);
}

function fmtDuration(ms) {
  if (ms === null || ms === undefined || isNaN(ms)) return '—';
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  if (d > 0) return d + ' 天 ' + h + ' 小时';
  if (h > 0) return h + ' 小时 ' + m + ' 分';
  if (m > 0) return m + ' 分 ' + (s % 60) + ' 秒';
  return s + ' 秒';
}

function makeTable(headers, rows) {
  const scroll = el('div', { class: 'tbl-scroll' });
  const table = el('table', { class: 'tbl' });
  const thead = el('thead');
  const trh = el('tr');
  for (const h of headers) trh.appendChild(el('th', { text: h }));
  thead.appendChild(trh);
  table.appendChild(thead);
  const tbody = el('tbody');
  for (const row of rows) {
    const tr = el('tr');
    for (const cell of row) {
      const td = el('td');
      if (cell instanceof Node) td.appendChild(cell);
      else td.textContent = cell === null || cell === undefined ? '—' : String(cell);
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
  scroll.appendChild(table);
  return scroll;
}

// ---------- tab: users ----------

function loadUsers() {
  return ownerLoad('usersBody', () => ownerApi('/api/owner/users'), (wrap, data) => {
    const users = data.users || [];
    const count = document.getElementById('usersCount');
    count.hidden = false;
    count.textContent = users.length + ' 个账号';
    if (users.length === 0) {
      wrap.appendChild(el('div', { class: 'check-detail', text: '还没有任何账号。' }));
      return;
    }
    const rows = users.map((u) => {
      const nameCell = el('span');
      nameCell.appendChild(el('b', { text: u.name }));
      if (u.isAdmin) {
        nameCell.appendChild(document.createTextNode(' '));
        nameCell.appendChild(el('span', { class: 'badge ok', text: '管理员' }));
      }
      const ops = el('span', { class: 'row' });
      const btnRole = el('button', { class: 'small', text: u.isAdmin ? '降为成员' : '设为管理员' });
      btnRole.addEventListener('click', () => toggleAdminFlow(u));
      const btnReset = el('button', { class: 'small', text: '重置密码' });
      btnReset.addEventListener('click', () => resetPasswordFlow(u));
      const btnDel = el('button', { class: 'small danger', text: '删除成员' });
      btnDel.addEventListener('click', () => deleteUserFlow(u));
      ops.appendChild(btnRole);
      ops.appendChild(btnReset);
      ops.appendChild(btnDel);
      return [nameCell, u.lastSeenAt ? fmtTime(u.lastSeenAt) : '—', u.roomCount, ops];
    });
    wrap.appendChild(makeTable(['名字', '最近活跃', '群数', '操作'], rows));
  }, loadUsers);
}

function resetPasswordFlow(u) {
  showModal({
    title: '重置密码：' + u.name,
    body: el('p', { text: '将为「' + u.name + '」生成一个新的临时密码，旧密码立即失效。确定继续？' }),
    actions: [
      { label: '取消' },
      {
        label: '确认重置', className: 'primary',
        onClick: async () => {
          try {
            const r = await ownerApi('/api/owner/users/' + encodeURIComponent(u.id) + '/reset-password', {
              method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
            });
            closeModal();
            if (r.temporaryPassword) {
              showModal({
                title: '临时密码（只显示这一次）',
                body: [
                  el('p', { text: '「' + u.name + '」的新临时密码如下。关掉这个窗口后不会再显示，请立即复制并转告本人：' }),
                  secretBox(r.temporaryPassword),
                ],
                actions: [{ label: '我已复制，关闭' }],
              });
            } else {
              toast('密码已重置');
            }
            return false; // 已手动接管弹窗流转
          } catch (e) {
            toast(e && e.notReady ? '服务端未就绪，无法重置' : '重置失败：' + e.message);
          }
        },
      },
    ],
  });
}

function toggleAdminFlow(u) {
  const makeAdmin = !u.isAdmin;
  showModal({
    title: (makeAdmin ? '设为管理员' : '降为成员') + '：' + u.name,
    body: el('p', {
      text: makeAdmin
        ? '「' + u.name + '」将获得产品内管理后台权限（管理成员、发邀请码等）。确定继续？'
        : '「' + u.name + '」将失去管理员权限。如果这是服务器上最后一个管理员，服务端会拒绝这次操作（没有管理员就没法再签发邀请码或管理成员）。确定继续？',
    }),
    actions: [
      { label: '取消' },
      {
        label: '确认', className: makeAdmin ? 'primary' : 'danger',
        onClick: async () => {
          try {
            await ownerApi('/api/owner/users/' + encodeURIComponent(u.id), {
              method: 'PATCH',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ isAdmin: makeAdmin }),
            });
            toast(makeAdmin ? '已设为管理员' : '已降为成员');
            loadUsers();
          } catch (e) {
            toast(e && e.notReady ? '服务端未就绪，无法修改' : e.message);
          }
        },
      },
    ],
  });
}

function deleteUserFlow(u) {
  const info = el('div');
  info.appendChild(el('p', { text: '删除「' + u.name + '」会移除该账号、其登录会话与所有群成员关系，名字将可被重新注册；在线连接会被断开。' }));
  info.appendChild(el('p', { text: '消息、文件与用量记录会按原名保留（IM 语义：历史属于群，不属于成员）；其个人工作区会被归档而非删除。管理员不能删除自己。' }));
  info.appendChild(el('p', { html: '输入名字 <b>' + escapeHtml(u.name) + '</b> 以确认：' }));
  const input = el('input', { type: 'text', placeholder: u.name, style: 'width:100%; font:inherit; padding:7px 9px; border-radius:7px; border:1px solid var(--border); background:var(--panel-2); color:var(--text)', autocomplete: 'off' });
  info.appendChild(input);
  const m = showModal({
    title: '删除成员：' + u.name,
    body: info,
    actions: [
      { label: '取消' },
      {
        label: '删除', className: 'danger', id: 'btnConfirmDeleteUser', disabled: true,
        onClick: async () => {
          try {
            await ownerApi('/api/owner/users/' + encodeURIComponent(u.id), { method: 'DELETE' });
            toast('已删除「' + u.name + '」');
            loadUsers();
          } catch (e) {
            toast(e && e.notReady ? '服务端未就绪，无法删除' : '删除失败：' + e.message);
          }
        },
      },
    ],
  });
  input.addEventListener('input', () => {
    const btn = m.actions.querySelector('#btnConfirmDeleteUser');
    if (btn) btn.disabled = input.value.trim() !== u.name;
  });
  input.focus();
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

document.getElementById('btnUsersReload').addEventListener('click', () => loadUsers());

// ---------- tab: invites ----------

function inviteStatus(inv) {
  const now = Date.now();
  if (inv.usedBy) return el('span', { class: 'badge muted', text: '已使用' + (inv.usedAt ? ' · ' + fmtTime(inv.usedAt) : '') });
  if (inv.expiresAt && inv.expiresAt < now) return el('span', { class: 'badge warn', text: '已过期' });
  return el('span', { class: 'badge ok', text: '可用' });
}

function loadInvites() {
  return ownerLoad('invitesBody', () => ownerApi('/api/owner/invites'), (wrap, data) => {
    const invites = data.invites || [];
    if (invites.length === 0) {
      wrap.appendChild(el('div', { class: 'check-detail', text: '还没有签发过邀请码。' }));
      return;
    }
    const rows = invites.map((inv) => {
      const codeCell = el('span', { class: 'row' });
      codeCell.appendChild(el('code', { class: 'inline mono', text: inv.code }));
      const btnCopy = el('button', { class: 'small', text: '复制' });
      btnCopy.addEventListener('click', () => copyText(inv.code));
      codeCell.appendChild(btnCopy);
      const ops = el('span');
      if (!inv.usedBy) {
        const btnDel = el('button', { class: 'small danger', text: '删除' });
        btnDel.addEventListener('click', () => deleteInviteFlow(inv));
        ops.appendChild(btnDel);
      }
      return [codeCell, fmtTime(inv.createdAt), inv.expiresAt ? fmtTime(inv.expiresAt) : '不过期', inviteStatus(inv), ops];
    });
    wrap.appendChild(makeTable(['邀请码', '签发时间', '过期时间', '状态', '操作'], rows));
  }, loadInvites);
}

function deleteInviteFlow(inv) {
  showModal({
    title: '删除邀请码',
    body: el('p', { html: '确认删除邀请码 <code class="inline mono">' + escapeHtml(inv.code) + '</code>？删除后这个码不能再用来注册。' }),
    actions: [
      { label: '取消' },
      {
        label: '删除', className: 'danger',
        onClick: async () => {
          try {
            await ownerApi('/api/owner/invites/' + encodeURIComponent(inv.code), { method: 'DELETE' });
            toast('已删除');
            loadInvites();
          } catch (e) {
            toast(e && e.notReady ? '服务端未就绪，无法删除' : '删除失败：' + e.message);
          }
        },
      },
    ],
  });
}

document.getElementById('btnInviteCreate').addEventListener('click', async () => {
  const btn = document.getElementById('btnInviteCreate');
  btn.disabled = true;
  try {
    const r = await ownerApi('/api/owner/invites', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    const fresh = document.getElementById('inviteFresh');
    fresh.innerHTML = '';
    const card = el('div', { style: 'margin-bottom:12px' });
    card.appendChild(el('div', { class: 'check-detail', text: '新邀请码已签发' + (r.expiresAt ? '（有效期至 ' + fmtTime(r.expiresAt) + '）' : '') + '：' }));
    card.appendChild(secretBox(r.code));
    fresh.appendChild(card);
    loadInvites();
  } catch (e) {
    toast(e && e.notReady ? '服务端未就绪，无法签发' : '签发失败：' + e.message);
  } finally {
    btn.disabled = false;
  }
});

document.getElementById('btnInvitesReload').addEventListener('click', () => loadInvites());

// ---------- tab: library ----------

function originBadge(pack) {
  const origin = pack.origin || (pack.isBuiltin ? 'builtin' : 'team');
  const label = origin === 'builtin' ? '内置' : origin === 'official' ? '官方' : '团队';
  return el('span', { class: 'origin-badge ' + origin, text: label });
}

function libraryDeleteBtn(kind, pack) {
  const btn = el('button', { class: 'small danger', text: '删除' });
  btn.addEventListener('click', () => {
    showModal({
      title: '删除' + (kind === 'skills' ? ' Skill' : ' MCP') + '：' + pack.name,
      body: el('p', { text: '确认从能力库删除「' + pack.name + '」？已经在各群启用的这个包不会被追溯移除，但新群将不再能看到它。' }),
      actions: [
        { label: '取消' },
        {
          label: '删除', className: 'danger',
          onClick: async () => {
            try {
              await ownerApi('/api/owner/library/' + kind + '/' + encodeURIComponent(pack.id), { method: 'DELETE' });
              toast('已删除');
              loadLibrary();
            } catch (e) {
              toast(e && e.notReady ? '服务端未就绪，无法删除' : '删除失败：' + e.message);
            }
          },
        },
      ],
    });
  });
  return btn;
}

function loadLibrary() {
  return ownerLoad('libraryBody', () => ownerApi('/api/owner/library'), (wrap, data) => {
    const skills = data.skills || [];
    const mcpServers = data.mcpServers || [];

    wrap.appendChild(el('h2', { text: 'Skills', style: 'font-size:14px; margin:0 0 8px' }));
    if (skills.length === 0) {
      wrap.appendChild(el('div', { class: 'check-detail', text: '还没有任何 Skill。', style: 'margin-bottom:20px' }));
    } else {
      const rows = skills.map((s) => [
        s.name,
        originBadge(s),
        s.uploadedBy || '—',
        fmtTime(s.createdAt),
        s.origin === 'builtin' ? '' : libraryDeleteBtn('skills', s),
      ]);
      const section = el('div', { style: 'margin-bottom:20px' });
      section.appendChild(makeTable(['名字', '来源', '上传者', '创建时间', '操作'], rows));
      wrap.appendChild(section);
    }

    wrap.appendChild(el('h2', { text: 'MCP', style: 'font-size:14px; margin:0 0 8px' }));
    if (mcpServers.length === 0) {
      wrap.appendChild(el('div', { class: 'check-detail', text: '还没有任何 MCP。' }));
    } else {
      const rows = mcpServers.map((m) => [
        m.name,
        originBadge(m),
        m.uploadedBy || '—',
        fmtTime(m.createdAt),
        m.origin === 'builtin' ? '' : libraryDeleteBtn('mcp', m),
      ]);
      wrap.appendChild(makeTable(['名字', '来源', '上传者', '创建时间', '操作'], rows));
    }
  }, loadLibrary);
}

document.getElementById('btnLibraryReload').addEventListener('click', () => loadLibrary());

document.getElementById('btnLibrarySkillUpload').addEventListener('click', async () => {
  const input = document.getElementById('librarySkillFile');
  const btn = document.getElementById('btnLibrarySkillUpload');
  const file = input.files && input.files[0];
  if (!file) { toast('先选一个 zip 文件'); return; }
  const fd = new FormData();
  fd.append('file', file);
  btn.disabled = true;
  try {
    await ownerApi('/api/owner/library/skills', { method: 'POST', body: fd });
    toast('已上传：' + file.name);
    input.value = '';
    loadLibrary();
  } catch (e) {
    toast(e && e.notReady ? '服务端未就绪，无法上传' : '上传失败：' + e.message);
  } finally {
    btn.disabled = false;
  }
});

document.getElementById('btnLibraryMcpImport').addEventListener('click', async () => {
  const ta = document.getElementById('libraryMcpManifest');
  const btn = document.getElementById('btnLibraryMcpImport');
  let manifest;
  try {
    manifest = JSON.parse(ta.value);
  } catch {
    toast('manifest 不是合法 JSON');
    return;
  }
  btn.disabled = true;
  try {
    await ownerApi('/api/owner/library/mcp', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ manifest }),
    });
    toast('已导入');
    ta.value = '';
    loadLibrary();
  } catch (e) {
    toast(e && e.notReady ? '服务端未就绪，无法导入' : '导入失败：' + e.message);
  } finally {
    btn.disabled = false;
  }
});

// ---------- tab: versions ----------

const PLATFORMS = [
  { id: 'web', label: 'Web（刷新即更）' },
  { id: 'ios', label: 'iOS（App Store / TestFlight）' },
  { id: 'macos', label: 'macOS（App Store / TestFlight）' },
];

function loadVersions() {
  return ownerLoad('versionsBody', () => ownerApi('/api/owner/version-policy'), (wrap, data) => {
    const policy = data.policy || { minVersions: {}, latestVersions: {}, notes: '' };
    const grid = el('div');
    for (const p of PLATFORMS) {
      const rowWrap = el('div', { class: 'grid2' });
      const f1 = el('div', { class: 'field' });
      f1.appendChild(el('label', { text: p.label + ' — 最低版本 (min)' }));
      f1.appendChild(el('input', { type: 'text', id: 'verMin_' + p.id, value: (policy.minVersions && policy.minVersions[p.id]) || '', placeholder: '如 1.0.0' }));
      const f2 = el('div', { class: 'field' });
      f2.appendChild(el('label', { text: p.label + ' — 最新版本 (latest)' }));
      f2.appendChild(el('input', { type: 'text', id: 'verLatest_' + p.id, value: (policy.latestVersions && policy.latestVersions[p.id]) || '', placeholder: '如 1.2.0' }));
      rowWrap.appendChild(f1);
      rowWrap.appendChild(f2);
      grid.appendChild(rowWrap);
    }
    const notes = el('div', { class: 'field' });
    notes.appendChild(el('label', { text: '发布说明（更新提示里展示，纯文本）' }));
    const ta = el('textarea', { id: 'verNotes' });
    ta.value = policy.notes || '';
    notes.appendChild(ta);
    grid.appendChild(notes);
    const row = el('div', { class: 'row' });
    const btn = el('button', { class: 'primary', text: '保存并发布' });
    btn.addEventListener('click', saveVersions);
    row.appendChild(btn);
    if (policy.updatedAt) row.appendChild(el('span', { class: 'check-detail', text: '上次更新：' + fmtTime(policy.updatedAt) }));
    grid.appendChild(row);
    wrap.appendChild(grid);
  }, loadVersions);
}

async function saveVersions() {
  const minVersions = {}, latestVersions = {};
  for (const p of PLATFORMS) {
    minVersions[p.id] = document.getElementById('verMin_' + p.id).value.trim();
    latestVersions[p.id] = document.getElementById('verLatest_' + p.id).value.trim();
  }
  const notes = document.getElementById('verNotes').value;
  try {
    await ownerApi('/api/owner/version-policy', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ minVersions, latestVersions, notes }),
    });
    toast('版本策略已保存');
    loadVersions();
  } catch (e) {
    toast(e && e.notReady ? '服务端未就绪，无法保存' : '保存失败：' + e.message);
  }
}

// ---------- tab: announcements ----------

function loadAnnouncements() {
  return ownerLoad('annBody', () => ownerApi('/api/owner/announcements'), (wrap, data) => {
    const list = data.announcements || [];
    if (list.length === 0) {
      wrap.appendChild(el('div', { class: 'check-detail', text: '还没有发布过公告。' }));
      return;
    }
    const now = Date.now();
    const rows = list.map((a) => {
      const levelBadge = a.level === 'warning'
        ? el('span', { class: 'badge warn', text: 'warning' })
        : el('span', { class: 'badge muted', text: 'info' });
      const expiredCell = el('span');
      if (a.expiresAt) {
        expiredCell.appendChild(document.createTextNode(fmtTime(a.expiresAt) + ' '));
        if (a.expiresAt < now) expiredCell.appendChild(el('span', { class: 'badge fail', text: '已过期' }));
      } else {
        expiredCell.textContent = '长期';
      }
      const btnDel = el('button', { class: 'small danger', text: '删除' });
      btnDel.addEventListener('click', () => {
        showModal({
          title: '删除公告',
          body: el('p', { text: '确认删除这条公告？「' + (a.text.length > 60 ? a.text.slice(0, 60) + '…' : a.text) + '」' }),
          actions: [
            { label: '取消' },
            {
              label: '删除', className: 'danger',
              onClick: async () => {
                try {
                  await ownerApi('/api/owner/announcements/' + encodeURIComponent(a.id), { method: 'DELETE' });
                  toast('已删除');
                  loadAnnouncements();
                } catch (e) {
                  toast(e && e.notReady ? '服务端未就绪，无法删除' : '删除失败：' + e.message);
                }
              },
            },
          ],
        });
      });
      return [levelBadge, a.text, fmtTime(a.createdAt), expiredCell, btnDel];
    });
    wrap.appendChild(makeTable(['级别', '内容', '发布时间', '过期', '操作'], rows));
  }, loadAnnouncements);
}

document.getElementById('btnAnnCreate').addEventListener('click', async () => {
  const text = document.getElementById('annText').value.trim();
  if (!text) { toast('公告内容不能为空'); return; }
  const level = document.getElementById('annLevel').value;
  const expiresRaw = document.getElementById('annExpires').value;
  const body = { text, level };
  if (expiresRaw) body.expiresAt = new Date(expiresRaw).getTime();
  const btn = document.getElementById('btnAnnCreate');
  btn.disabled = true;
  try {
    await ownerApi('/api/owner/announcements', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    toast('公告已发布');
    document.getElementById('annText').value = '';
    document.getElementById('annExpires').value = '';
    loadAnnouncements();
  } catch (e) {
    toast(e && e.notReady ? '服务端未就绪，无法发布' : '发布失败：' + e.message);
  } finally {
    btn.disabled = false;
  }
});

document.getElementById('btnAnnReload').addEventListener('click', () => loadAnnouncements());

// ---------- tab: backups ----------

function loadBackups() {
  return ownerLoad('backupsBody', () => ownerApi('/api/owner/backups'), (wrap, data) => {
    const backups = data.backups || [];
    if (backups.length === 0) {
      wrap.appendChild(el('div', { class: 'check-detail', text: '还没有备份。点「新建备份」创建第一个。' }));
      return;
    }
    const rows = backups.map((b) => {
      const ops = el('span', { class: 'row' });
      const btnDl = el('button', { class: 'small', text: '下载' });
      btnDl.addEventListener('click', () => {
        window.open('/api/owner/backups/' + encodeURIComponent(b.id) + '/download', '_blank');
      });
      const btnRestore = el('button', { class: 'small danger', text: '恢复' });
      btnRestore.addEventListener('click', () => restoreBackupFlow(b));
      ops.appendChild(btnDl);
      ops.appendChild(btnRestore);
      return [
        el('code', { class: 'inline mono', text: b.id }),
        fmtTime(b.createdAt),
        fmtBytes(b.sizeBytes ?? b.size),
        ops,
      ];
    });
    wrap.appendChild(makeTable(['备份', '创建时间', '大小', '操作'], rows));
  }, loadBackups);
}

function restoreBackupFlow(b) {
  const info = el('div');
  info.appendChild(el('p', { text: '恢复会用该备份（' + fmtTime(b.createdAt) + '）覆盖当前的数据库与工作区 —— 备份之后产生的所有数据都会丢失，此操作不可撤销。' }));
  info.appendChild(el('p', { html: '输入 <b>RESTORE</b> 以确认：' }));
  const input = el('input', { type: 'text', placeholder: 'RESTORE', style: 'width:100%; font:inherit; padding:7px 9px; border-radius:7px; border:1px solid var(--border); background:var(--panel-2); color:var(--text)', autocomplete: 'off' });
  info.appendChild(input);
  const m = showModal({
    title: '恢复备份',
    body: info,
    actions: [
      { label: '取消' },
      {
        label: '恢复', className: 'danger', id: 'btnConfirmRestore', disabled: true,
        onClick: async () => {
          try {
            await ownerApi('/api/owner/backups/' + encodeURIComponent(b.id) + '/restore', { method: 'POST' });
            toast('恢复完成 —— 建议重启服务端');
            loadBackups();
          } catch (e) {
            toast(e && e.notReady ? '服务端未就绪，无法恢复' : '恢复失败：' + e.message);
          }
        },
      },
    ],
  });
  input.addEventListener('input', () => {
    const btn = m.actions.querySelector('#btnConfirmRestore');
    if (btn) btn.disabled = input.value.trim() !== 'RESTORE';
  });
  input.focus();
}

document.getElementById('btnBackupCreate').addEventListener('click', async () => {
  const btn = document.getElementById('btnBackupCreate');
  btn.disabled = true;
  btn.textContent = '备份中…';
  try {
    await ownerApi('/api/owner/backups', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    toast('备份完成');
    loadBackups();
  } catch (e) {
    toast(e && e.notReady ? '服务端未就绪，无法备份' : '备份失败：' + e.message);
  } finally {
    btn.disabled = false;
    btn.textContent = '新建备份';
  }
});

document.getElementById('btnBackupsReload').addEventListener('click', () => loadBackups());

// ---------- migration bundle (打包迁移) ----------

/**
 * Downloads bytes through the owner proxy, mapping the same 404/503 states
 * ownerApi() does, but returning the raw blob + filename instead of parsed
 * JSON — the bundle is a tar.gz, not a JSON response.
 */
async function ownerApiBlob(path, opts) {
  let res;
  try {
    res = await fetch(path, opts);
  } catch (e) {
    throw new NotReadyError('offline');
  }
  if (res.status === 404) throw new NotReadyError('endpoint');
  if (res.status === 503) {
    let j = null;
    try { j = await res.json(); } catch {}
    if (j && j.notReady) throw new NotReadyError('offline');
    throw new Error((j && (j.error || j.message)) || 'HTTP 503');
  }
  if (!res.ok) {
    let msg = 'HTTP ' + res.status;
    try { const j = await res.json(); if (j && (j.error || j.message)) msg = j.error || j.message; } catch {}
    throw new Error(msg);
  }
  const cd = res.headers.get('content-disposition') || '';
  const m = /filename="?([^"]+)"?/.exec(cd);
  const blob = await res.blob();
  return { blob, filename: m ? m[1] : 'crewmind-migration-bundle.tar.gz' };
}

document.getElementById('btnMigrationBundleCreate').addEventListener('click', async () => {
  const btn = document.getElementById('btnMigrationBundleCreate');
  btn.disabled = true;
  const orig = btn.textContent;
  btn.textContent = '打包中…';
  toast('正在打包，可能需要一两分钟…');
  try {
    const { blob, filename } = await ownerApiBlob('/api/owner/migration-bundle', { method: 'POST' });
    const url = URL.createObjectURL(blob);
    const a = el('a', { href: url, download: filename });
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    toast('打包完成，已开始下载');
  } catch (e) {
    toast(e && e.notReady ? '服务端未就绪，暂不支持打包迁移' : '打包失败：' + e.message);
  } finally {
    btn.disabled = false;
    btn.textContent = orig;
  }
});

// ---------- tab: health ----------

function loadHealth(opts) {
  const silent = opts && opts.silent;
  const run = () => ownerLoad('healthBody', () => ownerApi('/api/owner/health'), (wrap, h) => {
    const stamp = document.getElementById('healthStamp');
    stamp.hidden = false;
    stamp.textContent = '更新于 ' + fmtTime(Date.now());
    const tiles = el('div', { class: 'tiles' });
    const tile = (k, v) => {
      const t = el('div', { class: 'tile' });
      t.appendChild(el('div', { class: 'k', text: k }));
      t.appendChild(el('div', { class: 'v', text: v }));
      return t;
    };
    const srv = h.server || {};
    const uptimeMs = srv.uptimeMs ?? (srv.uptimeSec !== undefined ? srv.uptimeSec * 1000 : (srv.startedAt ? Date.now() - srv.startedAt : undefined));
    tiles.appendChild(tile('运行时长 (uptime)', fmtDuration(uptimeMs)));
    tiles.appendChild(tile('数据库大小', fmtBytes(h.dbSizeBytes)));
    tiles.appendChild(tile('工作区大小', fmtBytes(h.workspacesSizeBytes)));
    tiles.appendChild(tile('磁盘剩余', fmtBytes(h.diskFreeBytes)));
    if (srv.version) tiles.appendChild(tile('服务端版本', srv.version));
    wrap.appendChild(tiles);
    if (Array.isArray(h.containers) && h.containers.length > 0) {
      const rows = h.containers.map((c) => [
        c.name,
        c.running ? el('span', { class: 'badge ok', text: '运行中' }) : el('span', { class: 'badge fail', text: '未运行' }),
      ]);
      wrap.appendChild(makeTable(['容器', '状态'], rows));
    } else {
      wrap.appendChild(el('div', { class: 'check-detail', text: '没有容器信息（Docker 未启用或服务端未上报）。' }));
    }
  }, loadHealth);
  if (silent) {
    // 静默刷新：失败时不打扰（保持上次内容基础上由 ownerLoad 重绘为未就绪态即可）
    return run();
  }
  return run();
}

document.getElementById('btnHealthReload').addEventListener('click', () => loadHealth());

// ---------- tab: usage ----------

function loadUsage() {
  const since = Date.now() - 30 * 24 * 60 * 60 * 1000;
  return ownerLoad('usageBody', () => ownerApi('/api/owner/usage?since=' + since), (wrap, data) => {
    const s = data.summary;
    if (!s || !s.total) {
      wrap.appendChild(el('div', { class: 'check-detail', text: '暂无用量数据。' }));
      return;
    }
    const tiles = el('div', { class: 'tiles' });
    const tile = (k, v) => {
      const t = el('div', { class: 'tile' });
      t.appendChild(el('div', { class: 'k', text: k }));
      t.appendChild(el('div', { class: 'v', text: v }));
      return t;
    };
    const u = s.total.usage || {};
    tiles.appendChild(tile('任务数', s.total.taskCount ?? '—'));
    tiles.appendChild(tile('输入 tokens', fmtTokens(u.inputTokens)));
    tiles.appendChild(tile('输出 tokens', fmtTokens(u.outputTokens)));
    tiles.appendChild(tile('缓存命中 tokens', fmtTokens(u.cachedInputTokens)));
    tiles.appendChild(tile('费用 (USD)', (s.total.costEstimated ? '≈ ' : '') + '$' + Number(s.total.costUsd || 0).toFixed(2)));
    wrap.appendChild(tiles);
    wrap.appendChild(el('div', { class: 'check-detail', text: '统计区间：' + fmtTime(s.since) + ' ～ ' + fmtTime(s.until) + '。费用带 ≈ 表示来自本地价目表估算。' }));
    const providers = s.byProvider || [];
    if (providers.length > 0) {
      const rows = providers.map((b) => {
        const bu = b.usage || {};
        return [
          b.label,
          b.taskCount,
          fmtTokens(bu.inputTokens),
          fmtTokens(bu.outputTokens),
          fmtTokens(bu.cachedInputTokens),
          (b.costEstimated ? '≈ ' : '') + '$' + Number(b.costUsd || 0).toFixed(2),
        ];
      });
      const section = el('div', { style: 'margin-top:14px' });
      section.appendChild(el('h2', { text: '按 provider', style: 'font-size:14px; margin:0 0 8px' }));
      section.appendChild(makeTable(['Provider', '任务数', '输入', '输出', '缓存命中', '费用'], rows));
      wrap.appendChild(section);
    }
  }, loadUsage);
}

document.getElementById('btnUsageReload').addEventListener('click', () => loadUsage());

// ---------- tab: 更新与发布 ----------
//
// 这一页的全部意义在一句话上：**发布是唯一的推送开关**。
// 一区（交给 AI 改）和二区（构建测试版本）都只在本机发生，用户端毫不知情；
// 只有三区的「确认发布」会去改 version-policy 的 latestVersions —— 那一刻起
// 客户端才会看到更新提示。所以三区的按钮全部是武装式的，一区二区的不是。

let releaseState = null;
let agentClis = [];

function loadRelease() {
  return Promise.all([loadReleaseState(), loadAgentClis()]);
}

// --- 一区：agent CLI 探测与派活 ---------------------------------------------

function renderAgentClis(data) {
  agentClis = data.agents || [];
  const wrap = document.getElementById('agentClis');
  wrap.innerHTML = '';
  const available = agentClis.filter((a) => a.available);

  if (available.length === 0) {
    const box = el('div', { class: 'notready' });
    box.appendChild(el('b', { text: '本机没有检测到 agent CLI' }));
    box.appendChild(el('div', { text: '装一个就能用这一页派活。装完点「重新检测」。' }));
    for (const a of agentClis) {
      box.appendChild(el('div', { class: 'check-fix', text: a.label + '：' + a.install, style: 'text-align:left; margin-top:8px' }));
    }
    const btn = el('button', { class: 'small', text: '重新检测', style: 'margin-top:12px' });
    btn.addEventListener('click', () => loadAgentClis());
    box.appendChild(btn);
    wrap.appendChild(box);
    document.getElementById('btnAgentDispatch').disabled = true;
    return;
  }

  document.getElementById('btnAgentDispatch').disabled = false;
  const pick = el('div', { class: 'agent-pick' });
  // 上次选过的优先；否则第一个可用的。
  const preferred = available.some((a) => a.id === data.lastChoice) ? data.lastChoice : available[0].id;
  for (const a of agentClis) {
    const label = el('label', { class: a.available ? (a.id === preferred ? 'on' : '') : 'off' });
    const radio = el('input', { type: 'radio', name: 'agentCli', value: a.id });
    if (!a.available) radio.disabled = true;
    if (a.id === preferred) radio.checked = true;
    radio.addEventListener('change', () => {
      for (const l of pick.querySelectorAll('label')) l.classList.remove('on');
      if (radio.checked) label.classList.add('on');
      api('/api/release/prefs', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ agentCli: a.id }),
      }).catch(() => {});
    });
    label.appendChild(radio);
    label.appendChild(document.createTextNode(a.label));
    if (a.available && a.path) label.appendChild(el('span', { class: 'where', text: a.path }));
    if (!a.available) label.appendChild(el('span', { class: 'where', text: '未安装' }));
    pick.appendChild(label);
  }
  wrap.appendChild(pick);
  const reload = el('button', { class: 'small', text: '重新检测' });
  reload.addEventListener('click', () => loadAgentClis());
  wrap.appendChild(reload);
}

function loadAgentClis() {
  return api('/api/release/agents').then(renderAgentClis).catch((e) => {
    const wrap = document.getElementById('agentClis');
    wrap.innerHTML = '';
    wrap.appendChild(errorNode(e.message, () => loadAgentClis()));
  });
}

function selectedAgentCli() {
  const node = document.querySelector('input[name="agentCli"]:checked');
  return node ? node.value : null;
}

document.getElementById('btnAgentDispatch').addEventListener('click', async () => {
  const btn = document.getElementById('btnAgentDispatch');
  const requirement = document.getElementById('agentRequirement').value.trim();
  if (!requirement) { toast('先写一句需求'); return; }
  const cli = selectedAgentCli();
  if (!cli) { toast('先选一个 agent CLI'); return; }
  const dryRun = document.getElementById('agentDryRun').checked;
  const out = document.getElementById('agentDispatchOut');
  btn.disabled = true;
  try {
    const r = await api('/api/release/agent-dispatch', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ cli, requirement, dryRun }),
    });
    out.classList.remove('hidden');
    const lines = [];
    if (!r.ok) {
      lines.push('派活失败：' + (r.error || '未知错误'));
    } else {
      lines.push('开场白已写入：' + r.briefFile + '（' + r.promptBytes + ' 字节）');
      lines.push('终端里执行的命令：');
      lines.push('  ' + r.shellCommand);
      if (r.dryRun) lines.push('【预演】没有真的打开终端。要真开，取消勾选「只生成命令」再点一次。');
      else if (r.degraded) lines.push(r.hint);
      else if (r.launched) lines.push('已打开终端窗口 —— 去那边看 agent 干活。');
      else lines.push(r.hint || '没能打开终端 —— 用「复制开场白」自己跑。');
      if (r.command) lines.push('（实际调用：' + r.command + '）');
    }
    out.textContent = lines.join('\\n');
    out.scrollTop = 0;
    toast(r.ok ? (dryRun ? '已生成命令（预演）' : '已派活') : '派活失败');
  } catch (e) {
    toast('派活失败：' + e.message);
  } finally {
    btn.disabled = false;
  }
});

document.getElementById('btnAgentCopy').addEventListener('click', async () => {
  const requirement = document.getElementById('agentRequirement').value.trim();
  if (!requirement) { toast('先写一句需求'); return; }
  try {
    const r = await api('/api/release/agent-prompt', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ requirement }),
    });
    if (!r.ok) { toast(r.error || '拼开场白失败'); return; }
    copyText(r.prompt);
  } catch (e) {
    toast('复制失败：' + e.message);
  }
});

// --- 顶部：当前运行模式 -------------------------------------------------------

function renderRunMode(state) {
  const notice = document.getElementById('releaseModeNotice');
  const m = state.runMode || {};
  if (m.devMode) {
    notice.classList.remove('hidden');
    notice.innerHTML = '';
    notice.appendChild(el('b', { text: '当前是开发模式。' }));
    notice.appendChild(document.createTextNode(
      ' 端口 ' + [m.api && m.api.kind === 'dev' ? state.ports.apiPort : null, m.web && m.web.kind === 'dev' ? state.ports.webPort : null]
        .filter(Boolean).join(' / ') +
      ' 上跑的是 tsx watch / vite dev。发布流程作用于「生产实例」——' +
      '不会去重启你的 dev 进程（它们自己会热更新）。',
    ));
  } else {
    notice.classList.add('hidden');
  }
}

// --- 二区：构建测试版本 + 候选列表 --------------------------------------------

function setBuildStep(id, status) {
  const pill = document.querySelector('#buildSteps [data-step="' + id + '"]');
  if (pill) pill.className = 'step-pill' + (status ? ' ' + status : '');
}

document.getElementById('btnBuildCandidate').addEventListener('click', () => {
  const btn = document.getElementById('btnBuildCandidate');
  const desktop = document.getElementById('buildDesktop').checked;
  const log = document.getElementById('buildLog');
  log.classList.remove('hidden');
  log.textContent = '';
  for (const p of document.querySelectorAll('#buildSteps .step-pill')) p.className = 'step-pill';
  if (!desktop) setBuildStep('desktop', 'skipped');
  btn.disabled = true;
  btn.textContent = '构建中…';
  api('/api/release/prefs', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ buildDesktop: desktop }),
  }).catch(() => {});
  const es = new EventSource('/api/release/build/stream' + (desktop ? '?desktop=1' : ''));
  es.addEventListener('step', (ev) => { const d = JSON.parse(ev.data); setBuildStep(d.id, d.status); });
  es.addEventListener('log', (ev) => appendLog(log, JSON.parse(ev.data).line));
  es.addEventListener('done', (ev) => {
    const d = JSON.parse(ev.data);
    es.close();
    btn.disabled = false;
    btn.textContent = '构建测试版本';
    toast(d.ok ? '测试版本已构建，可以「打开测试版」了' : '构建在 "' + d.failedAt + '" 失败，看日志');
    loadReleaseState();
  });
  es.onerror = () => { es.close(); btn.disabled = false; btn.textContent = '构建测试版本'; };
});

function candidateLabel(c) {
  const span = el('span');
  span.appendChild(el('b', { text: c.id.replace('cand-', '') }));
  if (c.published) span.appendChild(el('span', { class: 'badge ok', text: '已发布 v' + c.publishedVersion, style: 'margin-left:6px' }));
  if (c.dirty) span.appendChild(el('span', { class: 'badge warn', text: '工作树有未提交改动', style: 'margin-left:6px' }));
  if (c.builtDesktop) span.appendChild(el('span', { class: 'badge muted', text: '.app', style: 'margin-left:6px' }));
  return span;
}

function renderCandidates(state) {
  const wrap = document.getElementById('candidatesBody');
  wrap.innerHTML = '';
  const list = state.candidates || [];
  if (list.length === 0) {
    wrap.appendChild(el('div', { class: 'check-detail', text: '还没有候选版本。改完代码点上面的「构建测试版本」。' }));
    return;
  }
  const preview = state.preview || {};
  const newestId = list[0].id;
  const rows = list.map((c) => {
    const ops = el('span', { class: 'row' });

    const isPreviewing = preview.alive && preview.candidateId === c.id;
    const btnPreview = el('button', { class: 'small' + (isPreviewing ? ' danger' : '') , text: isPreviewing ? '停止测试版' : '打开测试版' });
    // apps/web/dist 只有一份：后一次构建会盖掉前一次。所以只有最新的候选
    // 版本能被"打开" —— 老的要看，得按四区的回滚指引 checkout 回去重建。
    if (!isPreviewing && c.id !== newestId) {
      btnPreview.disabled = true;
      btnPreview.title = 'apps/web/dist 已被更新的构建覆盖 —— 要看这个版本，按「历史与回滚」里的指引 checkout 回去重新构建。';
    }
    btnPreview.addEventListener('click', () => (isPreviewing ? stopPreviewInstance(btnPreview) : startPreviewInstance(c, btnPreview)));
    ops.appendChild(btnPreview);

    const btnPublish = el('button', { class: 'small primary', text: '发布这个版本' });
    btnPublish.addEventListener('click', () => publishFlow(c));
    ops.appendChild(btnPublish);

    return [candidateLabel(c), fmtTime(c.createdAt), el('code', { class: 'inline mono', text: c.gitCommit || '—' }), c.gitSubject || '—', ops];
  });
  wrap.appendChild(makeTable(['候选版本', '构建时间', 'commit', '提交说明', '操作'], rows));

  if (preview.alive && preview.port) {
    const line = el('div', { class: 'status-line', style: 'margin-top:10px' });
    line.appendChild(el('span', { class: 'dot ok' }));
    line.appendChild(document.createTextNode('测试版运行中（pid ' + preview.pid + '）：'));
    const url = 'http://127.0.0.1:' + preview.port + '/';
    line.appendChild(el('a', { class: 'link', href: url, target: '_blank', text: url }));
    wrap.appendChild(line);
    wrap.appendChild(el('div', {
      class: 'check-detail',
      text: '独立端口、独立 pid（deploy/run/preview-web.pid）、独立日志（preview-web.log），与生产实例互不影响；' +
        'API 走的是同一个生产服务端，所以你看到的是真实数据。',
    }));
  }
}

async function startPreviewInstance(c, btn) {
  btn.disabled = true;
  try {
    const r = await api('/api/release/preview/start', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ candidateId: c.id }),
    });
    if (!r.ok) { toast(r.error || '启动测试版失败'); return; }
    toast(r.reachable === false ? '测试版已启动，但还没响应 —— 看 deploy/run/preview-web.log' : '测试版已启动：127.0.0.1:' + r.port);
    if (r.reachable !== false) window.open('http://127.0.0.1:' + r.port + '/', '_blank');
  } catch (e) {
    toast('启动测试版失败：' + e.message);
  } finally {
    btn.disabled = false;
    loadReleaseState();
  }
}

async function stopPreviewInstance(btn) {
  btn.disabled = true;
  try {
    await api('/api/release/preview/stop', { method: 'POST' });
    toast('测试版已停止');
  } catch (e) {
    toast('停止失败：' + e.message);
  } finally {
    btn.disabled = false;
    loadReleaseState();
  }
}

// --- 三区：发布确认面板 -------------------------------------------------------

function renderPublishState(state) {
  const wrap = document.getElementById('publishState');
  wrap.innerHTML = '';
  const tiles = el('div', { class: 'tiles' });
  const tile = (k, v) => {
    const t = el('div', { class: 'tile' });
    t.appendChild(el('div', { class: 'k', text: k }));
    t.appendChild(el('div', { class: 'v', text: v }));
    return t;
  };
  tiles.appendChild(tile('当前版本', 'v' + state.version.current));
  tiles.appendChild(tile('下一个 patch', 'v' + (state.version.next.patch || '—')));
  tiles.appendChild(tile('HEAD', state.git.commit || '—'));
  tiles.appendChild(tile('工作树', state.git.dirty ? '有未提交改动' : '干净'));
  wrap.appendChild(tiles);
}

/**
 * 发布确认面板。三件事要用户依次确认：版本号 → 更新说明 → 是否发公告。
 * 「确认发布」在勾上那句"我知道所有用户端都会收到更新提示"之前一直是禁用的
 * —— 这是全站唯一会主动打扰所有用户的按钮，值得多一道手续。
 */
function publishFlow(candidate) {
  const cur = releaseState ? releaseState.version.current : '0.0.0';
  const next = releaseState ? releaseState.version.next : { patch: null, minor: null, major: null };

  const body = el('div');

  const warn = el('div', { class: 'danger-note' });
  warn.appendChild(el('b', { text: '点「确认发布」后，所有用户端会收到更新提示。' }));
  warn.appendChild(el('div', { text: '在此之前，无论你构建过多少个测试版本，用户端都收不到任何通知。这是这条流水线唯一的推送开关。' }));
  body.appendChild(warn);

  body.appendChild(el('p', {
    text: '候选版本 ' + candidate.id + '（commit ' + (candidate.gitCommit || '未知') + '）' +
      (candidate.dirty ? ' —— 注意：构建时工作树有未提交改动，这个 commit 并不能复现这次的字节。' : ''),
  }));

  // 1. 版本号
  const verField = el('div', { class: 'field' });
  verField.appendChild(el('label', { text: '① 版本号（当前 v' + cur + '）' }));
  const picks = el('div', { class: 'verpick' });
  const input = el('input', { type: 'text', id: 'pubVersion', value: next.patch || cur, autocomplete: 'off' });
  const KINDS = [
    { kind: 'patch', label: 'patch', v: next.patch },
    { kind: 'minor', label: 'minor', v: next.minor },
    { kind: 'major', label: 'major', v: next.major },
  ];
  for (const k of KINDS) {
    const b = el('button', { class: 'small' + (k.kind === 'patch' ? ' on' : ''), text: k.label + ' → ' + (k.v || '—') });
    b.addEventListener('click', () => {
      for (const other of picks.querySelectorAll('button')) other.classList.remove('on');
      b.classList.add('on');
      input.value = k.v || '';
      refreshPlan();
    });
    picks.appendChild(b);
  }
  verField.appendChild(picks);
  verField.appendChild(input);
  verField.appendChild(el('div', { class: 'help', text: '也可以直接手填。硬门禁 minVersions 不会被这次发布改动 —— 那是会把旧客户端锁死的开关，要动请去「版本发布」页签。' }));
  body.appendChild(verField);

  // 2. 更新说明
  const notesField = el('div', { class: 'field' });
  notesField.appendChild(el('label', { text: '② 更新说明（用户在更新提示里看到的就是这段）' }));
  const notes = el('textarea', { id: 'pubNotes', placeholder: '例如：文件卡片可以直接在 Finder 里打开了；修了几个手机端拖拽的毛病。', style: 'min-height:80px' });
  notesField.appendChild(notes);
  body.appendChild(notesField);

  // 3. 公告
  const annLine = el('div', { style: 'margin-bottom:6px' });
  const annCheck = el('input', { type: 'checkbox', id: 'pubAnnounce' });
  annCheck.checked = true;
  const annLabel = el('label', { class: 'checkline' });
  annLabel.appendChild(annCheck);
  annLabel.appendChild(document.createTextNode('③ 同时发一条站内公告（正文 = 更新说明首行 + 版本号）'));
  annLine.appendChild(annLabel);
  body.appendChild(annLine);

  const srvLine = el('div', { style: 'margin-bottom:6px' });
  const srvCheck = el('input', { type: 'checkbox', id: 'pubRestartServer' });
  const srvLabel = el('label', { class: 'checkline' });
  srvLabel.appendChild(srvCheck);
  srvLabel.appendChild(document.createTextNode('顺带重启生产服务端（这次改动碰了 apps/server 就勾上）'));
  srvLine.appendChild(srvLabel);
  body.appendChild(srvLine);

  const planBox = el('div', { class: 'plan-box', text: '…' });
  body.appendChild(el('div', { class: 'help', text: '将要发出的请求（预演，点确认前不会真的发）：', style: 'margin-top:10px' }));
  body.appendChild(planBox);

  const armLabel = el('label', { class: 'checkline', style: 'margin-top:14px; color:var(--fail)' });
  const armCheck = el('input', { type: 'checkbox' });
  armLabel.appendChild(armCheck);
  armLabel.appendChild(document.createTextNode('我确认要把这个版本推送给所有用户端'));
  body.appendChild(armLabel);

  let planTimer = null;
  async function refreshPlan() {
    const version = input.value.trim();
    const btn = m.actions.querySelector('#btnConfirmPublish');
    if (btn) btn.disabled = !armCheck.checked || !/^\\d+\\.\\d+\\.\\d+$/.test(version);
    if (!/^\\d+\\.\\d+\\.\\d+$/.test(version)) { planBox.textContent = '版本号必须是 x.y.z'; return; }
    try {
      const r = await api('/api/release/publish/plan', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ version, notes: notes.value, announce: annCheck.checked }),
      });
      if (!r.ok) { planBox.textContent = r.error || '预演失败'; return; }
      const p = r.plan;
      const lines = [
        'package.json  version: ' + p.packageJson.from + ' → ' + p.packageJson.to,
        '$ ' + p.build,
        '重启生产 Web 实例' + (srvCheck.checked ? ' + 生产服务端' : ''),
        p.versionPolicy.method + ' ' + p.versionPolicy.path,
        '  ' + JSON.stringify(p.versionPolicy.body),
        '  （minVersions 不在 body 里 —— PUT 是 patch 语义，硬门禁保持不变）',
      ];
      if (p.announcement) {
        lines.push(p.announcement.method + ' ' + p.announcement.path);
        lines.push('  ' + JSON.stringify(p.announcement.body));
      } else {
        lines.push('（不发公告）');
      }
      planBox.textContent = lines.join('\\n');
    } catch (e) {
      planBox.textContent = '预演失败：' + e.message;
    }
  }
  const debouncedPlan = () => { if (planTimer) clearTimeout(planTimer); planTimer = setTimeout(refreshPlan, 250); };

  const m = showModal({
    title: '发布版本',
    wide: true,
    body,
    actions: [
      { label: '取消' },
      {
        label: '确认发布', className: 'danger', id: 'btnConfirmPublish', disabled: true,
        onClick: async () => {
          const version = input.value.trim();
          const payload = {
            candidateId: candidate.id,
            version,
            notes: notes.value,
            announce: annCheck.checked,
            restartServer: srvCheck.checked,
          };
          try {
            const armed = await api('/api/release/publish/arm', {
              method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
            });
            if (!armed.ok) { toast(armed.error || '发布未被确认'); return; }
            runPublishStream(armed.token);
          } catch (e) {
            toast('发布失败：' + e.message);
          }
        },
      },
    ],
  });

  input.addEventListener('input', debouncedPlan);
  notes.addEventListener('input', debouncedPlan);
  annCheck.addEventListener('change', debouncedPlan);
  srvCheck.addEventListener('change', debouncedPlan);
  armCheck.addEventListener('change', refreshPlan);
  refreshPlan();
}

function runPublishStream(token) {
  const log = document.getElementById('publishLog');
  log.classList.remove('hidden');
  log.textContent = '';
  activateTab('release');
  document.getElementById('publishLog').scrollIntoView({ behavior: 'smooth', block: 'center' });
  const es = new EventSource('/api/release/publish/stream?token=' + encodeURIComponent(token));
  es.addEventListener('log', (ev) => appendLog(log, JSON.parse(ev.data).line));
  es.addEventListener('step', (ev) => { const d = JSON.parse(ev.data); appendLog(log, '· ' + d.id + ' → ' + d.status); });
  es.addEventListener('done', (ev) => {
    const d = JSON.parse(ev.data);
    es.close();
    toast(d.ok ? '已发布 v' + d.version : '发布在 "' + d.failedAt + '" 失败，看日志');
    loadReleaseState();
  });
  es.onerror = () => es.close();
}

// --- 四区：历史与回滚 ---------------------------------------------------------

function renderPublished(state) {
  const wrap = document.getElementById('publishedBody');
  wrap.innerHTML = '';
  const list = state.published || [];
  if (list.length === 0) {
    wrap.appendChild(el('div', { class: 'check-detail', text: '还没有发布过任何版本 —— 用户端至今没收到过更新提示。' }));
    return;
  }
  const rows = list.map((c, i) => {
    const ops = el('span', { class: 'row' });
    const btnGuide = el('button', { class: 'small', text: '回滚指引' });
    btnGuide.addEventListener('click', () => rollbackGuideFlow(c));
    ops.appendChild(btnGuide);
    // 上一个已发布版本才是"改回去"的目标；最老的那条没有更早的可回。
    const prev = list[i + 1];
    if (prev && prev.publishedVersion) {
      const btnLatest = el('button', { class: 'small danger', text: '更新提示改回 v' + prev.publishedVersion });
      btnLatest.addEventListener('click', () => rollbackLatestFlow(prev.publishedVersion));
      ops.appendChild(btnLatest);
    }
    const noteSummary = (c.notes || '').split('\\n').map((l) => l.trim()).filter(Boolean)[0] || '—';
    return [
      'v' + c.publishedVersion,
      fmtTime(c.publishedAt),
      el('code', { class: 'inline mono', text: c.gitCommit || '—' }),
      noteSummary.length > 40 ? noteSummary.slice(0, 40) + '…' : noteSummary,
      ops,
    ];
  });
  wrap.appendChild(makeTable(['版本', '发布时间', 'commit', '说明', '操作'], rows));
}

function rollbackGuideFlow(c) {
  api('/api/release/rollback-guide', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ candidateId: c.id }),
  }).then((r) => {
    if (!r.ok) { toast(r.error || '取不到回滚指引'); return; }
    const body = el('div');
    body.appendChild(el('p', { text: '控制台不会替你跑这几条命令 —— 自动 git reset 会把别人还没提交的改动一起删掉。自己在仓库根目录跑：' }));
    for (const cmd of r.guide.commands) body.appendChild(el('div', { class: 'check-fix', text: cmd }));
    if (r.guide.dirty) {
      body.appendChild(el('p', { text: '注意：这个版本构建时工作树是脏的，checkout 到该 commit 并不能复现当时的字节。', style: 'margin-top:10px' }));
    }
    body.appendChild(el('div', { class: 'danger-note', text: r.guide.warning }));
    showModal({ title: '回滚到 v' + c.publishedVersion, body, actions: [{ label: '知道了' }] });
  }).catch((e) => toast('取不到回滚指引：' + e.message));
}

function rollbackLatestFlow(version) {
  const body = el('div');
  body.appendChild(el('p', {
    text: '把版本策略里的 latestVersions 改回 v' + version + ' —— 客户端不再被提示"有新版本"。' +
      '这是止血用的：代码还是新的，只是不再催人升级。',
  }));
  body.appendChild(el('div', { class: 'danger-note', text: '这会立刻改变所有用户端看到的更新提示状态。minVersions（硬门禁）不动。' }));
  showModal({
    title: '把更新提示改回 v' + version,
    body,
    actions: [
      { label: '取消' },
      {
        label: '改回 v' + version, className: 'danger',
        onClick: async () => {
          try {
            const r = await api('/api/release/rollback-latest', {
              method: 'POST', headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ version }),
            });
            toast(r.ok ? '更新提示已改回 v' + version : '失败：' + (r.error || '未知'));
            loadReleaseState();
          } catch (e) {
            toast('失败：' + e.message);
          }
        },
      },
    ],
  });
}

// --- 状态装载 -----------------------------------------------------------------

function loadReleaseState() {
  return api('/api/release/state').then((state) => {
    releaseState = state;
    if (state.prefs && typeof state.prefs.buildDesktop === 'boolean') {
      document.getElementById('buildDesktop').checked = state.prefs.buildDesktop;
    }
    renderRunMode(state);
    renderCandidates(state);
    renderPublishState(state);
    renderPublished(state);
    return state;
  }).catch((e) => {
    const wrap = document.getElementById('candidatesBody');
    wrap.innerHTML = '';
    wrap.appendChild(errorNode(e.message, () => loadReleaseState()));
  });
}

// ---------- owner key notice ----------

api('/api/owner-meta').then((m) => {
  if (m.keyGenerated) document.getElementById('ownerKeyNotice').classList.remove('hidden');
}).catch(() => {});

// ---------- migration bundle restore banner ----------
// Detected by the console itself (repo root MIGRATE.md + a backup under
// backups/ + empty/missing db — see deploy/lib/migration.mjs) rather than
// through the owner proxy, since this has to work even before the server has
// ever been started on the new machine.

function loadMigrationStatus() {
  api('/api/migration-status').then((s) => {
    const banner = document.getElementById('migrationBanner');
    if (!s || !s.detected) { banner.classList.add('hidden'); return; }
    banner.classList.remove('hidden');
    document.getElementById('migrationBannerText').textContent =
      '检测到迁移包数据' + (s.migrateSummary ? '（' + s.migrateSummary + '）' : '') + ' —— 部署完成后可一键恢复。';
    document.getElementById('btnMigrationRestore').onclick = () => migrationRestoreFlow(s);
  }).catch(() => {});
}

async function migrationRestoreFlow(status) {
  activateTab('backups');
  try {
    const data = await ownerApi('/api/owner/backups');
    const backups = data.backups || [];
    const b = backups.find((x) => x.id === status.backupId) || backups[0];
    if (!b) {
      toast('还没在服务端上找到迁移包里的备份 —— 先在「部署运维」完成部署并启动服务端，再回来点一次。');
      return;
    }
    restoreBackupFlow(b);
  } catch (e) {
    toast(e && e.notReady ? '服务端未就绪 —— 先在「部署运维」完成部署并启动服务端' : '获取备份列表失败：' + e.message);
  }
}

loadMigrationStatus();

// ---------- state / status（部署运维页签） ----------

let lastState = null;

async function loadState() {
  const state = await api('/api/state');
  lastState = state;
  document.getElementById('repoRoot').textContent = state.repoRoot;
  renderEnvFields(state.env.values);
  renderStatus(state);
  renderDocService(state.docService);
  document.getElementById('tunnelCard').classList.toggle('hidden', !state.tunnel.available);
  if (state.tunnel.available) renderTunnel(state.tunnel);
  return state;
}

function renderStatus(state) {
  const wrap = document.getElementById('statusLines');
  wrap.innerHTML = '';
  const line = (dotClass, text) => {
    wrap.appendChild(el('div', { class: 'status-line' }, [
      el('span', { class: 'dot ' + dotClass }),
      el('span', { text }),
    ]));
  };
  const s = state.server, w = state.web, d = state.docker;
  if (s.alive && s.healthy) line('ok', \`服务端运行中，端口 \${state.ports.apiPort}，健康检查通过 (pid \${s.pid})\`);
  else if (s.alive && !s.healthy) line('warn', \`服务端进程在跑 (pid \${s.pid})，但健康检查没过 —— 可能还在启动，或看 deploy/run/server.log\`);
  else line('fail', '服务端未运行');

  if (!w.buildExists) line('warn', 'Web 还没有构建产物（apps/web/dist）—— 跑一次部署或 npm run build');
  else if (w.alive && w.reachable) line('ok', \`Web 运行中，端口 \${state.ports.webPort} (pid \${w.pid})\`);
  else if (w.alive && !w.reachable) line('warn', \`Web 进程在跑 (pid \${w.pid})，但还没响应\`);
  else line('fail', 'Web 未运行');

  if (!d.available) line('muted', 'Docker 不可用 —— 文档在线编辑关闭，预览可能降级');
  else {
    for (const svc of d.services) {
      const ok = /running|up/i.test(svc.state || svc.status || '');
      line(ok ? 'ok' : 'warn', \`容器 \${svc.name}: \${svc.status || svc.state}\`);
    }
    if (d.services.length === 0) line('warn', 'Docker 可用，但 gotenberg/onlyoffice 容器还没起 —— 跑一次部署会起它们');
  }
}

// ---------- 文档服务卡片 ----------

function renderDocService(ds) {
  const wrap = document.getElementById('docServiceLines');
  wrap.innerHTML = '';
  const line = (dotClass, text) => {
    wrap.appendChild(el('div', { class: 'status-line' }, [
      el('span', { class: 'dot ' + dotClass }),
      el('span', { text }),
    ]));
  };
  if (!ds) { line('muted', '状态未知 —— 点「刷新状态」再看看'); return; }

  if (!ds.dockerInstalled) {
    line('fail', '未检测到 docker 命令 —— 文档预览/在线编辑不可用');
  } else if (!ds.dockerRunning) {
    line('warn', ds.colimaInstalled ? 'docker 已安装但未运行 —— 点「启动文档服务」会先跑 colima start' : 'docker 已安装但未运行，且未检测到 colima —— 需要手动启动 Docker Desktop 或安装 colima');
  } else if (ds.services.length === 0) {
    line('warn', 'docker 正常运行，但 gotenberg/onlyoffice 容器还没起 —— 点「启动文档服务」');
  } else {
    for (const svc of ds.services) {
      const ok = /running|up/i.test(svc.state || svc.status || '');
      line(ok ? 'ok' : 'warn', \`容器 \${svc.name}: \${svc.status || svc.state}\`);
    }
    const missing = ['gotenberg', 'onlyoffice'].filter((name) => !ds.services.some((s) => s.name === name));
    for (const name of missing) line('warn', \`容器 \${name}: 未创建 —— 点「启动文档服务」补上\`);
  }
}

function runDocServiceStream(url, btnStart, btnStop) {
  const log = document.getElementById('docServiceLog');
  log.hidden = false;
  log.textContent = '';
  btnStart.disabled = true;
  btnStop.disabled = true;
  const es = new EventSource(url);
  es.addEventListener('log', (ev) => appendLog(log, JSON.parse(ev.data).line));
  es.addEventListener('done', (ev) => {
    const d = JSON.parse(ev.data);
    es.close();
    btnStart.disabled = false;
    btnStop.disabled = false;
    toast(d.ok ? '完成' : '没有完全成功，看上面的日志');
    loadState();
  });
  es.onerror = () => { es.close(); btnStart.disabled = false; btnStop.disabled = false; };
}

document.getElementById('btnDocServiceStart').addEventListener('click', () => {
  runDocServiceStream('/api/docservice/start/stream', document.getElementById('btnDocServiceStart'), document.getElementById('btnDocServiceStop'));
});
document.getElementById('btnDocServiceStop').addEventListener('click', () => {
  runDocServiceStream('/api/docservice/stop/stream', document.getElementById('btnDocServiceStart'), document.getElementById('btnDocServiceStop'));
});

// ---------- env fields ----------

function refreshApiKeyRequired() {
  const runtimeNode = document.getElementById('env_CREWMIND_RUNTIME');
  const label = document.querySelector('label[for="env_ANTHROPIC_API_KEY"]');
  if (!runtimeNode || !label) return;
  label.classList.toggle('field-required', runtimeNode.value === 'claude');
}

function renderEnvFields(values) {
  const wrap = document.getElementById('envFields');
  wrap.innerHTML = '';
  for (const f of ENV_FIELDS) {
    const value = values[f.key] ?? '';
    const fieldDiv = el('div', { class: 'field' });
    const label = el('label', { for: 'env_' + f.key, text: f.label });
    fieldDiv.appendChild(label);
    let input;
    if (f.type === 'select') {
      input = el('select', { id: 'env_' + f.key });
      for (const opt of f.options) {
        const o = el('option', { value: opt.value, text: opt.label });
        if (opt.value === value) o.setAttribute('selected', 'selected');
        input.appendChild(o);
      }
    } else {
      input = el('input', {
        id: 'env_' + f.key,
        type: f.type === 'password' ? 'password' : f.type === 'number' ? 'number' : 'text',
        value: value || f.default || '',
        placeholder: f.default || '',
        autocomplete: 'off',
      });
    }
    fieldDiv.appendChild(input);
    if (f.help) fieldDiv.appendChild(el('div', { class: 'help', text: f.help }));
    wrap.appendChild(fieldDiv);
  }
  refreshApiKeyRequired();
  const runtimeNode = document.getElementById('env_CREWMIND_RUNTIME');
  if (runtimeNode) runtimeNode.addEventListener('change', refreshApiKeyRequired);
}

document.getElementById('btnSaveEnv').addEventListener('click', async () => {
  const values = {};
  for (const f of ENV_FIELDS) {
    const node = document.getElementById('env_' + f.key);
    values[f.key] = node.value;
  }
  try {
    await api('/api/env', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ values }) });
    const badge = document.getElementById('envSaveStatus');
    badge.hidden = false; badge.className = 'badge ok'; badge.textContent = '已保存';
    setTimeout(() => (badge.hidden = true), 2500);
    toast('环境变量已保存');
  } catch (e) {
    toast('保存失败：' + e.message);
  }
});

// ---------- checks (SSE) ----------

document.getElementById('btnCheck').addEventListener('click', () => {
  const btn = document.getElementById('btnCheck');
  const list = document.getElementById('checkList');
  const summary = document.getElementById('checkSummary');
  list.innerHTML = '';
  summary.hidden = true;
  btn.disabled = true;
  let okCount = 0, total = 0;
  const es = new EventSource('/api/checks/stream');
  es.addEventListener('result', (ev) => {
    const c = JSON.parse(ev.data);
    total++;
    if (c.status === 'ok') okCount++;
    const li = el('li');
    const main = el('div', { class: 'check-main' });
    main.appendChild(el('div', { class: 'check-label', text: c.label }));
    main.appendChild(el('div', { class: 'check-detail', text: c.detail || '' }));
    if (c.fix) main.appendChild(el('div', { class: 'check-fix', text: c.fix }));
    li.appendChild(el('span', { class: 'badge ' + c.status, text: statusIcon(c.status) }));
    li.appendChild(main);
    list.appendChild(li);
  });
  es.addEventListener('done', () => {
    es.close();
    btn.disabled = false;
    summary.hidden = false;
    summary.className = 'badge ' + (okCount === total ? 'ok' : 'warn');
    summary.textContent = okCount + ' / ' + total + ' 通过';
  });
  es.onerror = () => { es.close(); btn.disabled = false; };
});

// ---------- deploy (SSE) ----------

function appendLog(pre, line) {
  pre.textContent += (pre.textContent ? '\\n' : '') + line;
  pre.scrollTop = pre.scrollHeight;
}

function setStepStatus(id, status) {
  const pill = document.querySelector('#deploySteps [data-step="' + id + '"]');
  if (!pill) return;
  pill.className = 'step-pill' + (status ? ' ' + status : '');
}

document.getElementById('btnDeploy').addEventListener('click', () => {
  const btn = document.getElementById('btnDeploy');
  const log = document.getElementById('deployLog');
  log.textContent = '';
  for (const p of document.querySelectorAll('#deploySteps .step-pill')) p.className = 'step-pill';
  btn.disabled = true;
  const es = new EventSource('/api/deploy/stream');
  es.addEventListener('step', (ev) => {
    const d = JSON.parse(ev.data);
    setStepStatus(d.id, d.status);
  });
  es.addEventListener('log', (ev) => {
    const d = JSON.parse(ev.data);
    appendLog(log, d.line);
  });
  es.addEventListener('done', (ev) => {
    const d = JSON.parse(ev.data);
    es.close();
    btn.disabled = false;
    toast(d.ok ? '部署完成' : '部署在 "' + d.failedAt + '" 步骤失败，看日志');
    loadState();
  });
  es.onerror = () => { es.close(); btn.disabled = false; };
});

// ---------- start / stop ----------

document.getElementById('btnStart').addEventListener('click', () => {
  const btn = document.getElementById('btnStart');
  const log = document.getElementById('startLog');
  log.hidden = false;
  log.textContent = '';
  btn.disabled = true;
  const es = new EventSource('/api/start/stream');
  es.addEventListener('log', (ev) => appendLog(log, JSON.parse(ev.data).line));
  es.addEventListener('done', (ev) => {
    const d = JSON.parse(ev.data);
    es.close();
    btn.disabled = false;
    toast(d.ok ? '已启动' : '启动没有完全成功，看日志');
    loadState();
  });
  es.onerror = () => { es.close(); btn.disabled = false; };
});

document.getElementById('btnStop').addEventListener('click', async () => {
  const btn = document.getElementById('btnStop');
  btn.disabled = true;
  try {
    await api('/api/stop', { method: 'POST' });
    toast('已停止');
  } catch (e) {
    toast('停止失败：' + e.message);
  } finally {
    btn.disabled = false;
    loadState();
  }
});

document.getElementById('btnRefreshStatus').addEventListener('click', () => loadState());

// ---------- open buttons ----------

document.getElementById('btnOpenWeb').addEventListener('click', () => {
  if (!lastState) return;
  window.open('http://' + location.hostname + ':' + lastState.ports.webPort + '/', '_blank');
});
document.getElementById('btnOpenAdmin').addEventListener('click', () => {
  if (!lastState) return;
  window.open('http://' + location.hostname + ':' + lastState.ports.webPort + '/#/admin', '_blank');
});

// ---------- tunnel ----------

function renderTunnel(t) {
  const badge = document.getElementById('tunnelUrlBadge');
  if (t.alive && t.url) {
    badge.innerHTML = '';
    badge.appendChild(el('a', { class: 'link', href: t.url, target: '_blank', text: t.url }));
  } else if (t.alive) {
    badge.textContent = '隧道启动中，等待地址…';
  } else {
    badge.textContent = '';
  }
}

document.getElementById('btnTunnelStart').addEventListener('click', async () => {
  await api('/api/tunnel/start', { method: 'POST' });
  document.getElementById('tunnelLog').hidden = false;
  pollTunnel();
});
document.getElementById('btnTunnelStop').addEventListener('click', async () => {
  await api('/api/tunnel/stop', { method: 'POST' });
  loadState();
});

let tunnelPollTimer = null;
async function pollTunnel() {
  if (tunnelPollTimer) clearTimeout(tunnelPollTimer);
  const t = await api('/api/tunnel/status');
  renderTunnel(t);
  const log = document.getElementById('tunnelLog');
  log.textContent = (t.logTail || []).join('\\n');
  log.scrollTop = log.scrollHeight;
  if (t.alive) tunnelPollTimer = setTimeout(pollTunnel, 2000);
}

// ---------- boot ----------

loadState().then((state) => {
  if (state.tunnel.available && state.tunnel.alive) {
    document.getElementById('tunnelLog').hidden = false;
    pollTunnel();
  }
});
setInterval(() => { loadState().catch(() => {}); }, 8000);

const initialTab = (location.hash || '').slice(1);
if (initialTab && document.getElementById('tab-' + initialTab)) activateTab(initialTab);
</script>
</body>
</html>
`
}
