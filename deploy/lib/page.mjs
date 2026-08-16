// The entire console UI: one self-contained HTML document (inline CSS + JS,
// no external requests) so the whole `deploy/` folder stays copy-paste
// portable with zero build step and zero third-party dependencies.
import { ENV_FIELDS } from './envfields.mjs'

export function renderPage() {
  const fieldsJson = JSON.stringify(ENV_FIELDS)
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Crewmind 控制台</title>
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
  body {
    margin: 0;
    background: var(--bg);
    color: var(--text);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
    line-height: 1.55;
  }
  .wrap { max-width: 920px; margin: 0 auto; padding: 28px 20px 80px; }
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
  .field input, .field select {
    width: 100%; font: inherit; padding: 7px 9px; border-radius: 7px;
    border: 1px solid var(--border); background: var(--panel-2); color: var(--text);
  }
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
    box-shadow: var(--shadow);
  }
  .toast.show { opacity: 1; }
</style>
</head>
<body>
<div class="wrap">
  <header class="top">
    <h1>Crewmind 控制台</h1>
    <p>本地部署 / 启动工具 &middot; 只监听 127.0.0.1 &middot; 仓库路径见下方</p>
    <p id="repoRootLine" style="margin-top:4px"><code class="inline" id="repoRoot">…</code></p>
  </header>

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

  <section class="card hidden" id="tunnelCard">
    <h2>⑥ 外部访问（Cloudflare 隧道，可选）</h2>
    <p class="desc">通过 scripts/tunnel.sh 起一条公开 HTTPS 隧道，方便异地队友临时访问。地址是公开的 —— 真正的门是邀请码和密码。</p>
    <div class="row">
      <button class="primary" id="btnTunnelStart">启动隧道</button>
      <button class="danger" id="btnTunnelStop">停止隧道</button>
      <span id="tunnelUrlBadge"></span>
    </div>
    <pre class="log" id="tunnelLog" style="margin-top:12px" hidden></pre>
  </section>
</div>
<div class="toast" id="toast"></div>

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

// ---------- state / status ----------

let lastState = null;

async function loadState() {
  const state = await api('/api/state');
  lastState = state;
  document.getElementById('repoRoot').textContent = state.repoRoot;
  renderEnvFields(state.env.values);
  renderStatus(state);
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
</script>
</body>
</html>
`
}
