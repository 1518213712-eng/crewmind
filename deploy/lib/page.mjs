// The entire console UI: one self-contained HTML document (inline CSS + JS,
// no external requests) so the whole `deploy/` folder stays copy-paste
// portable with zero build step and zero third-party dependencies.
//
// 2026-08-21: 10 页签合并为 5 个（服务器 / 团队 / 更新与发布 / 数据 / 能力库）。
// 合并只动信息架构，不删能力：原「健康」并入服务器、「邀请码」并入团队、
// 「版本发布」+「公告」并入更新与发布的高级折叠区、「用量」并入数据。
// 每个页签顶部一行说明 + 编号流程，说明这一页要按什么顺序操作。
//
// 视觉对齐客户端 v5.1（黑紫 + 玻璃）：令牌值直接照抄 apps/web 的深浅两套，
// 图标从 apps/web/src/components/Icons.tsx（+ CollabIcons / admin/icons）
// 抄 Phosphor Duotone 的 path 数据，在这里写成纯 HTML 内联 SVG。判据沿用客户端：
// 纯记号形（+、×、箭头、波形）单层 currentColor；物件形（文件夹、盾牌、齿轮）
// 可双层带 20% tint。
//
// 其余各页仍然通过 console 的 /api/owner/* 代理说 Owner API
// （packages/shared/src/protocol.ts 的 "Owner API" 段），X-Owner-Key 由
// console 进程附加，浏览器接触不到。Owner 端点 404（尚未实现）或连不上
// （服务端没起）时渲染统一的「服务端未就绪」空态，而不是报错。
import { ENV_FIELDS } from './envfields.mjs'

// 环境变量表单默认只显示这 4 个键，其余进「更多设置」折叠区。
const COMMON_ENV_KEYS = ['PORT', 'CREWMIND_RUNTIME', 'ANTHROPIC_API_KEY', 'CREWMIND_MODEL']

export function renderPage() {
  const fieldsJson = JSON.stringify(ENV_FIELDS)
  const commonKeysJson = JSON.stringify(COMMON_ENV_KEYS)
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Crewmind 总控</title>
<style>
  /* ---------------------------------------------------------------------
     令牌 —— 值照抄客户端 v5.1，深浅两套走 prefers-color-scheme（总控跟随系统）。
     绿/橙/红语义色保留原值不动（状态勾叉、危险按钮）。
     --------------------------------------------------------------------- */
  :root {
    --bg: #fbfafc;
    --canvas: #f3f1f6;
    --surface: #ffffff;
    --sunken: #f8f7fa;
    --hover: #f4f2f7;
    --text: #1f1c24;
    --text-2: #645f6e;
    --text-3: #6b667a;
    --line: #edeaf2;
    --line-strong: #e1dde8;
    --accent: #7c3aed;
    --accent-tint: #f2ecfe;
    --accent-contrast: #ffffff;
    --hairline: var(--line);
    --glass: rgba(255, 255, 255, 0.72);
    --ok: #3f8f52;
    --ok-bg: #e9f5ea;
    --warn: #b8790f;
    --warn-bg: #fbf1de;
    --fail: #c1442f;
    --fail-bg: #fbe9e5;
    --info: #2f6fed;
    --info-bg: #eaf1ff;
    /* 订阅页签热力图的紫色梯：0=空，4=当日最高——延续 app 端"强调色自身
       渐变"的思路，但这是总控自己的四级取值，不是照搬 apps/web 的 token。 */
    --heat-1: #ece3fc;
    --heat-2: #cbb3f7;
    --heat-3: #a480f0;
    --heat-4: #7c3aed;
    --shadow: 0 1px 2px rgba(0, 0, 0, 0.06), 0 8px 24px rgba(0, 0, 0, 0.10);
    --r-card: 14px;
    --r-ctl: 8px;
    --r-pill: 999px;
    --ease: cubic-bezier(.22, 1, .36, 1);
    --font: -apple-system, BlinkMacSystemFont, "PingFang SC", "Inter", system-ui, "Segoe UI", sans-serif;
    --mono: ui-monospace, "JetBrains Mono", SFMono-Regular, Menlo, Consolas, monospace;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #131118;
      --canvas: #17151c;
      --surface: #1e1b24;
      --sunken: #1a1820;
      --hover: #262230;
      --text: #f2f0f5;
      --text-2: #a5a0af;
      --text-3: #7d7889;
      --line: #2e2a38;
      --line-strong: #3b3646;
      --accent: #a78bfa;
      --accent-tint: rgba(167, 139, 250, 0.16);
      --accent-contrast: #17151c;
      --hairline: rgba(255, 255, 255, 0.08);
      --glass: rgba(19, 17, 24, 0.72);
      --ok: #6ac386;
      --ok-bg: #1f2f22;
      --warn: #e3ac4c;
      --warn-bg: #322a17;
      --fail: #e78573;
      --fail-bg: #35211d;
      --info: #7aa8ff;
      --info-bg: #1a2740;
      --heat-1: #2b2438;
      --heat-2: #4a3d68;
      --heat-3: #7c6bab;
      --heat-4: #a78bfa;
      --shadow: 0 1px 2px rgba(0, 0, 0, 0.30), 0 8px 24px rgba(0, 0, 0, 0.35);
    }
  }

  * { box-sizing: border-box; }
  [hidden], .hidden { display: none !important; }
  html { scroll-behavior: smooth; }
  body {
    margin: 0;
    /* 导航是 sticky + 100vh，页面比一屏长时它自己的底色会在 100vh 处断开。
       用一层贯穿整个文档高度的左列渐变把那道缝补上（≤900px 导航变顶部条时取消）。 */
    background: linear-gradient(to right, var(--canvas) 0, var(--canvas) 200px, var(--bg) 200px);
    color: var(--text);
    font-family: var(--font);
    font-size: 14px;
    line-height: 1.55;
    -webkit-font-smoothing: antialiased;
  }
  svg.ic { flex-shrink: 0; vertical-align: -0.16em; }

  /* ---- 布局 ---- */
  .layout { display: flex; min-height: 100vh; }
  nav.side {
    width: 200px; flex-shrink: 0; padding: 20px 12px;
    background: var(--canvas);
    border-right: 1px solid var(--hairline);
    position: sticky; top: 0; align-self: flex-start; height: 100vh; overflow-y: auto;
  }
  nav.side .brand {
    display: flex; align-items: center; gap: 8px;
    font-size: 15px; font-weight: 700; letter-spacing: -0.01em;
    padding: 2px 8px 16px;
  }
  nav.side .brand small { display: block; font-weight: 400; font-size: 11px; color: var(--text-3); letter-spacing: 0; }
  .nav-item {
    display: flex; align-items: center; gap: 9px; width: 100%; text-align: left; margin-bottom: 2px;
    border: 1px solid transparent; background: transparent; color: var(--text-2);
    padding: 8px 10px; border-radius: var(--r-ctl); font: inherit; font-size: 13.5px; cursor: pointer;
    transition: background .16s var(--ease), color .16s var(--ease);
  }
  .nav-item:hover { background: var(--hover); color: var(--text); }
  .nav-item.active { background: var(--accent-tint); color: var(--accent); font-weight: 600; }
  main.main { flex: 1; min-width: 0; }
  .wrap { max-width: 880px; margin: 0 auto; padding: 12px 20px 96px; }

  /* ---- 玻璃顶栏：未滚动时透明，滚动才显形（同客户端手机端顶栏） ---- */
  .topbar {
    position: sticky; top: 0; z-index: 30;
    background: transparent; border-bottom: 1px solid transparent;
    transition: background .18s var(--ease), border-color .18s var(--ease), backdrop-filter .18s var(--ease);
  }
  body.scrolled .topbar {
    background: var(--glass);
    -webkit-backdrop-filter: blur(20px) saturate(180%);
    backdrop-filter: blur(20px) saturate(180%);
    border-bottom-color: var(--hairline);
  }
  .topbar-in {
    max-width: 880px; margin: 0 auto; padding: 10px 20px;
    display: flex; align-items: center; gap: 10px;
    font-size: 13.5px; font-weight: 600;
    opacity: 0; transform: translateY(-4px);
    transition: opacity .18s var(--ease), transform .18s var(--ease);
  }
  body.scrolled .topbar-in { opacity: 1; transform: none; }

  @media (max-width: 900px) {
    body { background: var(--bg); }
    .layout { display: block; }
    nav.side {
      width: auto; height: auto; border-right: none;
      position: sticky; top: 0; z-index: 31;
      background: var(--glass);
      -webkit-backdrop-filter: blur(20px) saturate(180%);
      backdrop-filter: blur(20px) saturate(180%);
      border-bottom: 1px solid transparent;
      display: flex; align-items: center; gap: 4px; overflow-x: auto; padding: 8px 12px;
      transition: border-color .18s var(--ease);
    }
    body.scrolled nav.side { border-bottom-color: var(--hairline); }
    nav.side .brand { padding: 0 10px 0 2px; white-space: nowrap; }
    nav.side .brand small { display: none; }
    .nav-item { width: auto; white-space: nowrap; margin-bottom: 0; }
    .topbar { display: none; }
    .wrap { padding-top: 18px; }
  }

  /* ---- 页头：一行说明 + 编号流程 ---- */
  header.top { margin: 8px 0 20px; }
  header.top h1 {
    font-size: 21px; margin: 0 0 6px; letter-spacing: -0.015em;
    display: flex; align-items: center; gap: 9px;
  }
  header.top h1 svg { color: var(--accent); }
  header.top .lede { margin: 0; color: var(--text-2); font-size: 13px; }
  ol.flow {
    display: flex; flex-wrap: wrap; gap: 6px; list-style: none;
    margin: 12px 0 0; padding: 0; counter-reset: flowstep;
  }
  ol.flow li {
    counter-increment: flowstep;
    display: inline-flex; align-items: center; gap: 7px;
    font-size: 12.5px; color: var(--text-2);
    background: var(--sunken); border: 1px solid var(--hairline);
    border-radius: var(--r-pill); padding: 4px 12px 4px 5px;
  }
  ol.flow li::before {
    content: counter(flowstep);
    display: inline-flex; align-items: center; justify-content: center;
    width: 18px; height: 18px; border-radius: 50%;
    background: var(--accent-tint); color: var(--accent);
    font-size: 11px; font-weight: 700; font-variant-numeric: tabular-nums;
  }

  /* ---- 卡片 ---- */
  .card {
    background: var(--surface);
    border: 1px solid var(--hairline);
    border-radius: var(--r-card);
    box-shadow: var(--shadow);
    padding: 18px 20px;
    margin-bottom: 16px;
  }
  .card h2 { font-size: 14.5px; margin: 0 0 4px; display: flex; align-items: center; gap: 8px; letter-spacing: -0.01em; }
  .card h2 svg { color: var(--text-3); }
  .card h3 { font-size: 13.5px; margin: 22px 0 8px; display: flex; align-items: center; gap: 7px; }
  .card h3:first-child { margin-top: 0; }
  .card .desc { color: var(--text-2); font-size: 12.5px; margin: 0 0 14px; }
  .card.guide { border-color: var(--accent); background: linear-gradient(180deg, var(--accent-tint), transparent 60%), var(--surface); }
  .row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
  .row + .row { margin-top: 10px; }
  .spacer { flex: 1; }

  /* ---- 控件 ---- */
  button {
    display: inline-flex; align-items: center; gap: 6px;
    font: inherit; font-size: 13px;
    border: 1px solid var(--hairline);
    background: var(--sunken);
    color: var(--text);
    padding: 7px 13px;
    border-radius: var(--r-ctl);
    cursor: pointer;
    white-space: nowrap; /* 修 bug：窄容器（表格操作列/卡片行）里按钮文字曾经逐字换行，
      例如「删除」拆成两行——按钮基类本来没锁 white-space，flex 子项默认可收缩换行。 */
    transition: background .14s var(--ease), transform .1s var(--ease), border-color .14s var(--ease);
  }
  button:hover:not(:disabled) { background: var(--hover); border-color: var(--line-strong); }
  button:active:not(:disabled) { transform: translateY(1px); }
  button:disabled { opacity: 0.45; cursor: not-allowed; }
  button.primary { background: var(--accent); border-color: var(--accent); color: var(--accent-contrast); font-weight: 600; }
  button.primary:hover:not(:disabled) { filter: brightness(1.08); background: var(--accent); border-color: var(--accent); }
  button.danger { border-color: var(--fail); color: var(--fail); background: transparent; }
  button.danger:hover:not(:disabled) { background: var(--fail-bg); border-color: var(--fail); }
  button.small { padding: 4px 10px; font-size: 12.5px; gap: 5px; }
  button.ghost { background: transparent; }

  .field { margin-bottom: 12px; }
  .field label { display: block; font-size: 12.5px; font-weight: 600; margin-bottom: 5px; }
  .field .help { font-size: 11.5px; color: var(--text-3); margin-top: 4px; }
  .field input, .field select, .field textarea {
    width: 100%; font: inherit; font-size: 13px; padding: 7px 10px; border-radius: var(--r-ctl);
    border: 1px solid var(--hairline); background: var(--sunken); color: var(--text);
    transition: border-color .14s var(--ease), box-shadow .14s var(--ease);
  }
  .field input:focus, .field select:focus, .field textarea:focus {
    outline: none; border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-tint);
  }
  .field textarea { resize: vertical; min-height: 64px; font-family: inherit; }
  .field-required::after { content: " *"; color: var(--fail); }
  .grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 0 16px; }
  @media (max-width: 640px) { .grid2 { grid-template-columns: 1fr; } }
  input[type="file"] { font: inherit; font-size: 12.5px; color: var(--text-2); max-width: 100%; }
  .checkline { display: inline-flex; align-items: center; gap: 6px; font-size: 12.5px; color: var(--text-2); cursor: pointer; }
  .checkline input { margin: 0; accent-color: var(--accent); }

  /* ---- 折叠区 ---- */
  details.fold {
    border: 1px solid var(--hairline); border-radius: var(--r-ctl);
    background: var(--sunken); margin-top: 6px;
  }
  details.fold > summary {
    list-style: none; cursor: pointer; padding: 9px 13px;
    font-size: 12.5px; font-weight: 600; color: var(--text-2);
    display: flex; align-items: center; gap: 7px;
  }
  details.fold > summary::-webkit-details-marker { display: none; }
  details.fold > summary svg { transition: transform .16s var(--ease); }
  details.fold[open] > summary svg { transform: rotate(180deg); }
  details.fold > summary:hover { color: var(--text); }
  .fold-body { padding: 4px 13px 14px; border-top: 1px solid var(--hairline); }

  /* ---- chip / dot ---- */
  .badge {
    display: inline-flex; align-items: center; gap: 5px; font-size: 11.5px;
    padding: 3px 9px; border-radius: var(--r-pill); font-weight: 600; white-space: nowrap;
  }
  .badge.ok { background: var(--ok-bg); color: var(--ok); }
  .badge.warn { background: var(--warn-bg); color: var(--warn); }
  .badge.fail { background: var(--fail-bg); color: var(--fail); }
  .badge.info { background: var(--info-bg); color: var(--info); }
  .badge.muted { background: var(--sunken); color: var(--text-3); border: 1px solid var(--hairline); }
  .badge.accent { background: var(--accent-tint); color: var(--accent); }
  .dot { width: 7px; height: 7px; border-radius: 50%; background: var(--text-3); flex-shrink: 0; }
  .dot.info { background: var(--info); }
  .dot.ok { background: var(--ok); }
  .dot.fail { background: var(--fail); }
  .dot.warn { background: var(--warn); }

  /* ---- 状态行（chip 化） ---- */
  .statlist { display: flex; flex-direction: column; gap: 2px; }
  .statrow {
    display: flex; align-items: center; gap: 10px; padding: 7px 0;
    border-top: 1px solid var(--hairline); font-size: 13px;
  }
  .statrow:first-child { border-top: none; }
  .statrow .k { min-width: 82px; color: var(--text-2); font-size: 12.5px; }
  .statrow .hint { color: var(--text-3); font-size: 12px; min-width: 0; }

  /* ---- 检查清单 ---- */
  ul.checklist { list-style: none; margin: 0; padding: 0; }
  ul.checklist li {
    display: flex; align-items: flex-start; gap: 10px;
    padding: 9px 0; border-top: 1px solid var(--hairline);
  }
  ul.checklist li:first-child { border-top: none; }
  .check-main { flex: 1; min-width: 0; }
  .check-label { font-weight: 600; font-size: 13.5px; }
  .check-detail { color: var(--text-2); font-size: 12.5px; margin-top: 2px; }
  .check-fix {
    font-size: 12px; margin-top: 6px; background: var(--sunken); border: 1px solid var(--hairline);
    border-radius: 6px; padding: 6px 9px; font-family: var(--mono);
    white-space: pre-wrap; word-break: break-word;
  }

  /* ---- 步骤药丸 ---- */
  .steps { display: flex; flex-wrap: wrap; gap: 6px; margin: 4px 0 12px; }
  .step-pill {
    font-size: 11.5px; padding: 3px 10px; border-radius: var(--r-pill);
    border: 1px solid var(--hairline); color: var(--text-3); background: var(--sunken);
  }
  .step-pill.running { border-color: var(--accent); color: var(--accent); background: var(--accent-tint); }
  .step-pill.ok { border-color: var(--ok); color: var(--ok); background: var(--ok-bg); }
  .step-pill.fail { border-color: var(--fail); color: var(--fail); background: var(--fail-bg); }
  .step-pill.skipped { color: var(--text-3); text-decoration: line-through; }

  /* ---- 日志块 ---- */
  pre.log {
    background: var(--sunken); border: 1px solid var(--hairline);
    border-radius: var(--r-ctl); padding: 10px 12px; font-size: 12px;
    max-height: 260px; overflow: auto; margin: 0;
    font-family: var(--mono); white-space: pre-wrap; word-break: break-word;
    color: var(--text-2);
  }

  /* ---- 表格 ---- */
  .tbl-scroll { overflow-x: auto; }
  table.tbl { width: 100%; border-collapse: collapse; font-size: 13px; }
  table.tbl th {
    text-align: left; font-size: 11.5px; color: var(--text-3); font-weight: 600;
    padding: 6px 12px 6px 0; border-bottom: 1px solid var(--hairline); white-space: nowrap;
  }
  table.tbl td { padding: 9px 12px 9px 0; border-bottom: 1px solid var(--hairline); vertical-align: middle; }
  table.tbl tr:last-child td { border-bottom: none; }
  .mono { font-family: var(--mono); font-size: 12.5px; font-variant-numeric: tabular-nums; }
  code.inline {
    background: var(--sunken); border: 1px solid var(--hairline);
    padding: 1px 6px; border-radius: 5px; font-size: 12px; font-family: var(--mono);
  }
  a.link { color: var(--accent); text-decoration: none; }
  a.link:hover { text-decoration: underline; }

  /* ---- 统一空态 ---- */
  .empty {
    display: flex; flex-direction: column; align-items: center; gap: 8px;
    border: 1px dashed var(--line-strong); border-radius: var(--r-card); padding: 26px 20px;
    text-align: center; color: var(--text-2); font-size: 13px;
  }
  .empty svg { color: var(--text-3); }
  .empty b { color: var(--text); font-size: 13.5px; font-weight: 600; }

  /* ---- 数据格子 ---- */
  .tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(148px, 1fr)); gap: 10px; margin-bottom: 14px; }
  .tile { background: var(--sunken); border: 1px solid var(--hairline); border-radius: var(--r-ctl); padding: 10px 12px; }
  .tile .k { font-size: 11.5px; color: var(--text-3); }
  .tile .v { font-size: 17px; font-weight: 700; margin-top: 2px; word-break: break-word; font-family: var(--mono); letter-spacing: -0.01em; }

  /* ---- 提示条 ---- */
  .notice {
    background: var(--warn-bg); color: var(--warn); border-radius: var(--r-ctl);
    padding: 10px 14px; font-size: 12.5px; margin-bottom: 16px;
  }
  .notice.accent {
    background: var(--accent); color: var(--accent-contrast);
    display: flex; align-items: center; justify-content: space-between;
    gap: 12px; flex-wrap: wrap; font-size: 13px; font-weight: 600; padding: 11px 16px;
  }
  .notice.accent button { background: var(--accent-contrast); color: var(--accent); border-color: transparent; font-weight: 700; flex-shrink: 0; }
  .danger-note { background: var(--fail-bg); color: var(--fail); border-radius: var(--r-ctl); padding: 10px 14px; font-size: 12.5px; margin: 12px 0; }
  .warn-note { background: var(--warn-bg); color: var(--warn); border-radius: var(--r-ctl); padding: 10px 14px; font-size: 12.5px; margin: 12px 0; }
  .info-note { background: var(--info-bg); color: var(--info); border-radius: var(--r-ctl); padding: 10px 14px; font-size: 12.5px; margin: 12px 0; }
  .steps-guide { display: flex; flex-wrap: wrap; gap: 10px; margin: 12px 0 0; }
  .steps-guide .step-item {
    flex: 1 1 180px; background: var(--sunken); border: 1px solid var(--hairline);
    border-radius: var(--r-ctl); padding: 11px 13px; font-size: 12.5px; color: var(--text-2);
  }
  .steps-guide .step-item b { display: block; font-size: 12px; color: var(--accent); margin-bottom: 4px; }
  /* 按钮自己占一行 —— 跟在正文后面内联会被文字挤成半截。 */
  .steps-guide .step-item button { display: flex; width: fit-content; margin-top: 10px; }

  .origin-badge { font-size: 11px; padding: 2px 8px; border-radius: var(--r-pill); font-weight: 600; }
  .origin-badge.builtin { background: var(--sunken); color: var(--text-3); border: 1px solid var(--hairline); }
  .origin-badge.official { background: var(--ok-bg); color: var(--ok); }
  .origin-badge.team { background: var(--warn-bg); color: var(--warn); }

  /* ---- 弹窗 ---- */
  .modal-overlay {
    position: fixed; inset: 0; background: rgba(0, 0, 0, 0.5); z-index: 50;
    display: flex; align-items: center; justify-content: center; padding: 20px;
    -webkit-backdrop-filter: blur(2px); backdrop-filter: blur(2px);
  }
  .modal {
    background: var(--surface); border: 1px solid var(--hairline); border-radius: var(--r-card);
    box-shadow: var(--shadow); max-width: 460px; width: 100%; padding: 18px 20px;
    max-height: 85vh; overflow-y: auto;
    animation: rise .16s var(--ease);
  }
  .modal.wide { max-width: 560px; }
  .modal h3 { margin: 0 0 10px; font-size: 15px; }
  .modal .modal-body { font-size: 13px; color: var(--text-2); }
  .modal .modal-body p { margin: 0 0 10px; }
  .modal .modal-body .field label { color: var(--text); }
  .modal .modal-actions { display: flex; justify-content: flex-end; gap: 10px; margin-top: 16px; }
  .modal input[type="text"] {
    width: 100%; font: inherit; font-size: 13px; padding: 7px 10px; border-radius: var(--r-ctl);
    border: 1px solid var(--hairline); background: var(--sunken); color: var(--text);
  }
  .secret-box {
    display: flex; align-items: center; gap: 8px; background: var(--sunken);
    border: 1px solid var(--hairline); border-radius: var(--r-ctl); padding: 10px 12px; margin: 10px 0;
  }
  .secret-box code { flex: 1; word-break: break-all; font-size: 13px; font-family: var(--mono); }

  .toast {
    position: fixed; bottom: 22px; left: 50%; transform: translateX(-50%);
    background: var(--text); color: var(--bg); padding: 8px 16px; border-radius: var(--r-ctl);
    font-size: 13px; opacity: 0; pointer-events: none; transition: opacity .2s var(--ease);
    box-shadow: var(--shadow); z-index: 60;
  }
  .toast.show { opacity: 1; }

  /* ---- 更新与发布 ---- */
  .agent-pick { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 12px; }
  /* .field label 的 display:block 是给纯文字表单标签用的；.agent-pick 单选
     偶尔会嵌在 fieldWrap() 里（如「新增成员」的身份单选），这里用更高
     特异度重新声明 inline-flex 抢回来，否则单选项会被拍成竖排的单字块。
     white-space:nowrap 是另一处必要修复：label 文字是裸文本节点，在 flex
     布局里会生成一个匿名 flex item——纯中文文案的 min-content 宽度只有
     一个字（CJK 允许逐字断行），旁边 radio 的固有宽度又不肯让步，一旦
     触发收缩就会把文字整段压成竖排单字（原版仅英文文案时从没触发过这个
     坑，加了「管理员」这种纯中文标签才暴露出来）。 */
  .agent-pick label, .field .agent-pick label {
    display: inline-flex; align-items: center; gap: 7px; font-size: 13px;
    border: 1px solid var(--hairline); background: var(--sunken);
    border-radius: var(--r-ctl); padding: 7px 12px; cursor: pointer; white-space: nowrap;
  }
  .agent-pick label.off { opacity: 0.45; cursor: not-allowed; }
  .agent-pick label.on { border-color: var(--accent); color: var(--accent); font-weight: 600; background: var(--accent-tint); }
  .agent-pick input { accent-color: var(--accent); margin: 0; }
  .agent-pick .where { font-family: var(--mono); font-size: 11px; color: var(--text-3); }
  .agent-group-label { font-size: 11.5px; color: var(--text-3); font-weight: 600; margin: 10px 0 6px; }
  .agent-group-label:first-child { margin-top: 0; }
  .verpick { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 8px; }
  .verpick button.on { background: var(--accent); border-color: var(--accent); color: var(--accent-contrast); font-weight: 600; }
  .plan-box {
    background: var(--sunken); border: 1px solid var(--hairline); border-radius: var(--r-ctl);
    padding: 10px 12px; margin-top: 8px; font-family: var(--mono);
    font-size: 11.5px; white-space: pre-wrap; word-break: break-word; max-height: 180px; overflow: auto;
    color: var(--text-2);
  }

  /* ---- 订阅页签：组织看板（团队→成员图形化 + 每空间来源/热力图） ---- */
  .space-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(360px, 1fr)); gap: 16px; align-items: start; }
  .space-card {
    background: var(--surface); border: 1px solid var(--hairline); border-radius: var(--r-card);
    box-shadow: var(--shadow); padding: 18px 20px; display: flex; flex-direction: column; gap: 14px;
  }
  .space-card.global {
    grid-column: 1 / -1; border-color: var(--accent);
    background: linear-gradient(180deg, var(--accent-tint), transparent 42%), var(--surface);
  }
  .space-card.unassigned { background: var(--sunken); border-style: dashed; }
  .space-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; }
  .space-title-wrap { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; }
  .space-title { font-size: 15px; font-weight: 700; letter-spacing: -0.01em; }
  .space-ops { display: flex; gap: 4px; flex-shrink: 0; flex-wrap: wrap; }
  .space-meta { font-size: 11.5px; color: var(--text-3); display: flex; gap: 12px; flex-wrap: wrap; }

  /* 管理员→成员的图形化组织树：admin 头像居中，一根竖线接到一条横线，
     每个成员头像再各自接一小段竖线到那条横线上——纯 CSS，不量测布局。 */
  .org-tree { display: flex; flex-direction: column; align-items: center; }
  .org-admin { display: flex; flex-direction: column; align-items: center; gap: 5px; }
  .org-stem { width: 1px; height: 14px; background: var(--line-strong); }
  .org-members {
    display: flex; gap: 14px; flex-wrap: wrap; justify-content: center; align-items: flex-start;
    border-top: 1px solid var(--line-strong); padding-top: 14px; margin-top: 0; width: 100%;
  }
  .chip { display: flex; flex-direction: column; align-items: center; gap: 4px; }
  .org-member { position: relative; }
  .org-member::before {
    content: ''; position: absolute; top: -14px; left: 50%; width: 1px; height: 14px; background: var(--line-strong);
  }
  .org-member .remove-x {
    position: absolute; top: -4px; right: -4px; width: 15px; height: 15px; border-radius: 50%;
    background: var(--fail); color: #fff; font-size: 10px; line-height: 15px; text-align: center;
    cursor: pointer; opacity: 0; transition: opacity .12s var(--ease);
  }
  .org-member:hover .remove-x { opacity: 1; }
  .org-name { font-size: 11px; color: var(--text-2); max-width: 68px; text-align: center; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .space-add-chip {
    width: 34px; height: 34px; border-radius: 50%; border: 1px dashed var(--line-strong); background: transparent;
    display: flex; align-items: center; justify-content: center; color: var(--text-3); cursor: pointer; font-size: 16px; padding: 0;
  }
  .space-add-chip:hover { border-color: var(--accent); color: var(--accent); background: var(--accent-tint); }

  .avatar {
    width: 34px; height: 34px; border-radius: 50%; display: flex; align-items: center; justify-content: center;
    font-size: 13px; font-weight: 700; color: #fff; flex-shrink: 0;
  }
  .avatar.admin-ring { box-shadow: 0 0 0 2px var(--surface), 0 0 0 4px var(--accent); }

  /* 来源区：每条来源一行，自有=可操作，共享=只读 + 跳转链接 */
  .src-section h4 { font-size: 12px; font-weight: 700; color: var(--text-2); margin: 0 0 8px; }
  .src-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 8px 0; border-top: 1px solid var(--hairline); flex-wrap: wrap; }
  .src-row:first-child { border-top: none; }
  .src-main { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; min-width: 0; }
  .src-name { font-weight: 600; font-size: 12.5px; }
  .src-ops { display: flex; gap: 4px; flex-wrap: wrap; }
  .src-shared-note { font-size: 11.5px; color: var(--text-3); }
  .src-shared-note a { color: var(--accent); text-decoration: none; cursor: pointer; }
  .src-shared-note a:hover { text-decoration: underline; }
  .kind-badge { font-size: 11px; padding: 2px 8px; border-radius: var(--r-pill); font-weight: 600; }
  .kind-badge.api { background: var(--info-bg); color: var(--info); }
  .kind-badge.subscription { background: var(--accent-tint); color: var(--accent); }
  .origin-badge.own { background: var(--ok-bg); color: var(--ok); }
  .origin-badge.shared { background: var(--sunken); color: var(--text-3); border: 1px solid var(--hairline); }

  /* 每空间迷你热力图：GitHub 式格子，紫色四级梯（见 :root 的 --heat-1..4） */
  .heat-wrap h4 { font-size: 12px; font-weight: 700; color: var(--text-2); margin: 0 0 8px; }
  .heat-grid { display: flex; gap: 3px; width: fit-content; }
  .heat-col { display: flex; flex-direction: column; gap: 3px; }
  .heat-cell { width: 10px; height: 10px; border-radius: 2.5px; background: var(--sunken); }
  .heat-cell.future { background: transparent; }
  .heat-cell.l1 { background: var(--heat-1); }
  .heat-cell.l2 { background: var(--heat-2); }
  .heat-cell.l3 { background: var(--heat-3); }
  .heat-cell.l4 { background: var(--heat-4); }

  /* ---- 空间页签：目录（搜索/排序 + 密度自适应：≤6 卡片网格，>6 紧凑列表，
     >30 再加分页——见 renderSpacesDirectory 里的取舍说明）。 ---- */
  .spaces-toolbar { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; margin-bottom: 14px; }
  .spaces-toolbar input[type="text"], .spaces-toolbar select {
    font: inherit; font-size: 13px; padding: 7px 10px; border-radius: var(--r-ctl);
    border: 1px solid var(--hairline); background: var(--sunken); color: var(--text);
    transition: border-color .14s var(--ease), box-shadow .14s var(--ease);
  }
  .spaces-toolbar input[type="text"] { flex: 1; min-width: 220px; }
  .spaces-toolbar input[type="text"]:focus, .spaces-toolbar select:focus {
    outline: none; border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-tint);
  }
  .space-dir-card { cursor: pointer; transition: border-color .12s var(--ease), transform .12s var(--ease); }
  .space-dir-card:hover, .space-dir-card:focus-visible { border-color: var(--accent); transform: translateY(-1px); }
  .space-dir-card:focus-visible { outline: none; box-shadow: 0 0 0 3px var(--accent-tint); }
  .dir-admin-row { display: flex; align-items: center; gap: 8px; }
  .dir-avatar-group { display: flex; align-items: center; }
  .dir-avatar-group .avatar { margin-left: -8px; box-shadow: 0 0 0 2px var(--surface); }
  .dir-avatar-group .avatar:first-child { margin-left: 0; }
  .dir-avatar-more {
    background: var(--sunken); color: var(--text-3); font-size: 11px; border: 1px solid var(--hairline);
  }
  .dir-chevron { color: var(--text-3); font-size: 15px; flex-shrink: 0; }

  .dir-list { display: flex; flex-direction: column; gap: 6px; }
  .dir-row {
    display: flex; align-items: center; gap: 12px; padding: 9px 14px; cursor: pointer;
    background: var(--surface); border: 1px solid var(--hairline); border-radius: var(--r-ctl);
    transition: border-color .12s var(--ease);
  }
  .dir-row:hover, .dir-row:focus-visible { border-color: var(--accent); }
  .dir-row:focus-visible { outline: none; box-shadow: 0 0 0 3px var(--accent-tint); }
  .dir-row-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
  .dir-row-name { font-weight: 600; font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .dir-row-admin { font-size: 11.5px; color: var(--text-3); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .dir-row-stat { font-size: 12px; color: var(--text-2); white-space: nowrap; flex-shrink: 0; }

  /* 从「空间」目录跳到「订阅」对应卡片后短暂高亮，帮用户确认跳对了地方。 */
  @keyframes flashHighlight {
    0%, 100% { box-shadow: none; }
    30% { box-shadow: 0 0 0 4px var(--accent-tint), 0 0 0 1px var(--accent); }
  }
  .flash-highlight { animation: flashHighlight 1.4s var(--ease); }

  /* ---- 动效 ---- */
  @keyframes rise { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }
  .tab { animation: rise .16s var(--ease); }
  @media (prefers-reduced-motion: reduce) {
    html { scroll-behavior: auto; }
    *, *::before, *::after { animation: none !important; transition: none !important; }
  }
</style>
</head>
<body>
<div class="layout">
  <nav class="side" id="sideNav">
    <div class="brand">
      <span>Crewmind 总控<small>127.0.0.1 only</small></span>
    </div>
    <button class="nav-item active" data-tab="server">
      <svg class="ic" width="17" height="17" viewBox="0 0 256 256" aria-hidden="true" focusable="false"><path fill="currentColor" opacity=".2" d="M232,152v24a8,8,0,0,1-8,8H32a8,8,0,0,1-8-8V153.13C24,95.65,70.15,48.2,127.63,48A104,104,0,0,1,232,152Z"/><path fill="currentColor" d="M207.06,72.67A111.24,111.24,0,0,0,128,40h-.4C66.07,40.21,16,91,16,153.13V176a16,16,0,0,0,16,16H224a16,16,0,0,0,16-16V152A111.25,111.25,0,0,0,207.06,72.67ZM224,176H119.71l54.76-75.3a8,8,0,0,0-12.94-9.42L99.92,176H32V153.13c0-3.08.15-6.12.43-9.13H56a8,8,0,0,0,0-16H35.27c10.32-38.86,44-68.24,84.73-71.66V80a8,8,0,0,0,16,0V56.33A96.14,96.14,0,0,1,221,128H200a8,8,0,0,0,0,16h23.67c.21,2.65.33,5.31.33,8Z"/></svg>
      服务器
    </button>
    <button class="nav-item" data-tab="team">
      <svg class="ic" width="17" height="17" viewBox="0 0 256 256" aria-hidden="true" focusable="false"><path fill="currentColor" opacity=".2" d="M136,108A52,52,0,1,1,84,56,52,52,0,0,1,136,108Z"/><path fill="currentColor" d="M117.25,157.92a60,60,0,1,0-66.5,0A95.83,95.83,0,0,0,3.53,195.63a8,8,0,1,0,13.4,8.74,80,80,0,0,1,134.14,0,8,8,0,0,0,13.4-8.74A95.83,95.83,0,0,0,117.25,157.92ZM40,108a44,44,0,1,1,44,44A44.05,44.05,0,0,1,40,108Zm210.14,98.7a8,8,0,0,1-11.07-2.33A79.83,79.83,0,0,0,172,168a8,8,0,0,1,0-16,44,44,0,1,0-16.34-84.87,8,8,0,1,1-5.94-14.85,60,60,0,0,1,55.53,105.64,95.83,95.83,0,0,1,47.22,37.71A8,8,0,0,1,250.14,206.7Z"/></svg>
      团队
    </button>
    <button class="nav-item" data-tab="spaces">
      <svg class="ic" width="17" height="17" viewBox="0 0 256 256" aria-hidden="true" focusable="false"><path fill="currentColor" opacity=".2" d="M168,144a40,40,0,1,1-40-40A40,40,0,0,1,168,144ZM64,56A32,32,0,1,0,96,88,32,32,0,0,0,64,56Zm128,0a32,32,0,1,0,32,32A32,32,0,0,0,192,56Z"/><path fill="currentColor" d="M244.8,150.4a8,8,0,0,1-11.2-1.6A51.6,51.6,0,0,0,192,128a8,8,0,0,1,0-16,24,24,0,1,0-23.24-30,8,8,0,1,1-15.5-4A40,40,0,1,1,219,117.51a67.94,67.94,0,0,1,27.43,21.68A8,8,0,0,1,244.8,150.4ZM190.92,212a8,8,0,1,1-13.85,8,57,57,0,0,0-98.15,0,8,8,0,1,1-13.84-8,72.06,72.06,0,0,1,33.74-29.92,48,48,0,1,1,58.36,0A72.06,72.06,0,0,1,190.92,212ZM128,176a32,32,0,1,0-32-32A32,32,0,0,0,128,176ZM72,120a8,8,0,0,0-8-8A24,24,0,1,1,87.24,82a8,8,0,1,0,15.5-4A40,40,0,1,0,37,117.51,67.94,67.94,0,0,0,9.6,139.19a8,8,0,1,0,12.8,9.61A51.6,51.6,0,0,1,64,128,8,8,0,0,0,72,120Z"/></svg>
      空间
    </button>
    <button class="nav-item" data-tab="subs">
      <svg class="ic" width="17" height="17" viewBox="0 0 256 256" aria-hidden="true" focusable="false"><path fill="currentColor" d="M240,128a8,8,0,0,1-8,8H204.94l-37.78,75.58A8,8,0,0,1,160,216h-.4a8,8,0,0,1-7.08-5.14L95.35,60.76,63.28,131.31A8,8,0,0,1,56,136H24a8,8,0,0,1,0-16H50.85L88.72,36.69a8,8,0,0,1,14.76.46l57.51,151,31.85-63.71A8,8,0,0,1,200,120h32A8,8,0,0,1,240,128Z"/></svg>
      订阅
    </button>
    <button class="nav-item" data-tab="release">
      <svg class="ic" width="17" height="17" viewBox="0 0 256 256" aria-hidden="true" focusable="false"><path fill="currentColor" d="M224,48V96a8,8,0,0,1-8,8H168a8,8,0,0,1,0-16h28.69L182.06,73.37a79.56,79.56,0,0,0-56.13-23.43h-.45A79.52,79.52,0,0,0,69.59,72.71,8,8,0,0,1,58.41,61.27a96,96,0,0,1,135,.79L208,76.69V48a8,8,0,0,1,16,0ZM186.41,183.29a80,80,0,0,1-112.47-.66L59.31,168H88a8,8,0,0,0,0-16H40a8,8,0,0,0-8,8v48a8,8,0,0,0,16,0V179.31l14.63,14.63A95.43,95.43,0,0,0,130,222.06h.53a95.36,95.36,0,0,0,67.07-27.33,8,8,0,0,0-11.18-11.44Z"/></svg>
      更新与发布
    </button>
    <button class="nav-item" data-tab="data">
      <svg class="ic" width="17" height="17" viewBox="0 0 256 256" aria-hidden="true" focusable="false"><path fill="currentColor" opacity=".2" d="M216,96v96a8,8,0,0,1-8,8H48a8,8,0,0,1-8-8V96Z"/><path fill="currentColor" d="M224,48H32A16,16,0,0,0,16,64V88a16,16,0,0,0,16,16v88a16,16,0,0,0,16,16H208a16,16,0,0,0,16-16V104a16,16,0,0,0,16-16V64A16,16,0,0,0,224,48ZM208,192H48V104H208ZM224,88H32V64H224V88ZM96,136a8,8,0,0,1,8-8h48a8,8,0,0,1,0,16H104A8,8,0,0,1,96,136Z"/></svg>
      数据
    </button>
    <button class="nav-item" data-tab="library">
      <svg class="ic" width="17" height="17" viewBox="0 0 256 256" aria-hidden="true" focusable="false"><path fill="currentColor" opacity=".2" d="M232,56V200H160a32,32,0,0,0-32,32,32,32,0,0,0-32-32H24V56H96a32,32,0,0,1,32,32,32,32,0,0,1,32-32Z"/><path fill="currentColor" d="M232,48H160a40,40,0,0,0-32,16A40,40,0,0,0,96,48H24a8,8,0,0,0-8,8V200a8,8,0,0,0,8,8H96a24,24,0,0,1,24,24,8,8,0,0,0,16,0,24,24,0,0,1,24-24h72a8,8,0,0,0,8-8V56A8,8,0,0,0,232,48ZM96,192H32V64H96a24,24,0,0,1,24,24V200A39.81,39.81,0,0,0,96,192Zm128,0H160a39.81,39.81,0,0,0-24,8V88a24,24,0,0,1,24-24h64Z"/></svg>
      能力库
    </button>
  </nav>
  <main class="main">
    <div class="topbar" id="topbar"><div class="topbar-in"><span id="topbarTitle">服务器</span><span id="topbarChip"></span></div></div>
    <div class="wrap">

  <div class="notice hidden" id="ownerKeyNotice">
    本次启动新生成了 <code class="inline">CREWMIND_OWNER_KEY</code> 并写入 .env —— 需要重启服务端后，Owner API 才会认这把钥匙。
  </div>

  <!-- =================== ① 服务器（部署运维 + 健康） =================== -->
  <div class="tab" id="tab-server">
    <header class="top">
      <h1>
        <svg class="ic" width="20" height="20" viewBox="0 0 256 256" aria-hidden="true" focusable="false"><path fill="currentColor" opacity=".2" d="M232,152v24a8,8,0,0,1-8,8H32a8,8,0,0,1-8-8V153.13C24,95.65,70.15,48.2,127.63,48A104,104,0,0,1,232,152Z"/><path fill="currentColor" d="M207.06,72.67A111.24,111.24,0,0,0,128,40h-.4C66.07,40.21,16,91,16,153.13V176a16,16,0,0,0,16,16H224a16,16,0,0,0,16-16V152A111.25,111.25,0,0,0,207.06,72.67ZM224,176H119.71l54.76-75.3a8,8,0,0,0-12.94-9.42L99.92,176H32V153.13c0-3.08.15-6.12.43-9.13H56a8,8,0,0,0,0-16H35.27c10.32-38.86,44-68.24,84.73-71.66V80a8,8,0,0,0,16,0V56.33A96.14,96.14,0,0,1,221,128H200a8,8,0,0,0,0,16h23.67c.21,2.65.33,5.31.33,8Z"/></svg>
        服务器
      </h1>
      <p class="lede">这台机器上的 Crewmind 服务。</p>
      <ol class="flow"><li>环境检查</li><li>一键部署（首次）</li><li>启动服务器</li><li>打开工作台</li></ol>
      <p class="lede" style="margin-top:8px"><code class="inline" id="repoRoot">…</code></p>
    </header>

    <div class="notice accent hidden" id="migrationBanner">
      <span id="migrationBannerText">检测到迁移包数据 —— 部署完成后可一键恢复。</span>
      <button class="small" id="btnMigrationRestore">立即恢复</button>
    </div>

    <!-- 首次使用引导：只在「从未部署过」（数据库不存在或为空）时出现 -->
    <section class="card guide hidden" id="firstRunGuide">
      <h2>
        <svg class="ic" width="16" height="16" viewBox="0 0 256 256" aria-hidden="true" focusable="false"><path fill="currentColor" style="color:var(--accent)" d="M224,128a8,8,0,0,1-8,8H136v80a8,8,0,0,1-16,0V136H40a8,8,0,0,1,0-16h80V40a8,8,0,0,1,16,0v80h80A8,8,0,0,1,224,128Z"/></svg>
        首次使用：三步跑起来
      </h2>
      <p class="desc">这台机器还没部署过 Crewmind。按顺序点完这三步就能打开工作台。</p>
      <div class="steps-guide">
        <div class="step-item">
          <b>① 环境检查</b>看 Node / npm / Docker 齐不齐。只读，不会改任何东西。
          <button class="small" id="btnGuideCheck">运行环境检查</button>
        </div>
        <div class="step-item">
          <b>② 一键部署</b>装依赖、构建、起容器、启动服务端。几分钟，可重复点。
          <button class="small" id="btnGuideDeploy">开始部署</button>
        </div>
        <div class="step-item">
          <b>③ 启动并打开</b>部署完成后启动服务器，然后打开工作台注册第一个账号。
          <button class="small" id="btnGuideStart">启动服务器</button>
        </div>
      </div>
    </section>

    <section class="card">
      <h2>
        <svg class="ic" width="16" height="16" viewBox="0 0 256 256" aria-hidden="true" focusable="false"><path fill="currentColor" opacity=".2" d="M216,48V208a8,8,0,0,1-8,8H48a8,8,0,0,1-8-8V48a8,8,0,0,1,8-8H208A8,8,0,0,1,216,48Z"/><path fill="currentColor" d="M173.66,98.34a8,8,0,0,1,0,11.32l-56,56a8,8,0,0,1-11.32,0l-24-24a8,8,0,0,1,11.32-11.32L112,148.69l50.34-50.35A8,8,0,0,1,173.66,98.34ZM224,48V208a16,16,0,0,1-16,16H48a16,16,0,0,1-16-16V48A16,16,0,0,1,48,32H208A16,16,0,0,1,224,48ZM208,208V48H48V208H208Z"/></svg>
        ① 环境检查
      </h2>
      <p class="desc">只读检查，不会自动跑需要 sudo 的命令 —— 缺什么就把命令列出来，你自己决定跑不跑。</p>
      <div class="row">
        <button class="primary" id="btnCheck">运行环境检查</button>
        <span class="badge muted" id="checkSummary" hidden></span>
      </div>
      <ul class="checklist" id="checkList" style="margin-top:12px"></ul>
    </section>

    <section class="card">
      <h2>
        <svg class="ic" width="16" height="16" viewBox="0 0 256 256" aria-hidden="true" focusable="false"><path fill="currentColor" opacity=".2" d="M128,80a24,24,0,1,1-24-24A24,24,0,0,1,128,80Zm40,72a24,24,0,1,0,24,24A24,24,0,0,0,168,152Z"/><path fill="currentColor" d="M40,88H73a32,32,0,0,0,62,0h81a8,8,0,0,0,0-16H135a32,32,0,0,0-62,0H40a8,8,0,0,0,0,16Zm64-24A16,16,0,1,1,88,80,16,16,0,0,1,104,64ZM216,168H199a32,32,0,0,0-62,0H40a8,8,0,0,0,0,16h97a32,32,0,0,0,62,0h17a8,8,0,0,0,0-16Zm-48,24a16,16,0,1,1,16-16A16,16,0,0,1,168,192Z"/></svg>
        ② 环境变量
      </h2>
      <p class="desc">首次部署会自动从 .env.example 生成 .env。这里只补缺，已有值不会被覆盖。</p>
      <div class="grid2" id="envFields"></div>
      <details class="fold">
        <summary>
          <svg class="ic" width="14" height="14" viewBox="0 0 256 256" aria-hidden="true" focusable="false"><path fill="currentColor" d="M215.39,92.94A8,8,0,0,0,208,88H48a8,8,0,0,0-5.66,13.66l80,80a8,8,0,0,0,11.32,0l80-80A8,8,0,0,0,215.39,92.94ZM128,164.69,67.31,104H188.69Z"/></svg>
          更多设置
        </summary>
        <div class="fold-body"><div class="grid2" id="envFieldsAdv"></div></div>
      </details>
      <div class="row" style="margin-top:14px">
        <button class="primary" id="btnSaveEnv">保存</button>
        <span class="badge" id="envSaveStatus" hidden></span>
      </div>
    </section>

    <section class="card">
      <h2>
        <svg class="ic" width="16" height="16" viewBox="0 0 256 256" aria-hidden="true" focusable="false"><path fill="currentColor" opacity=".2" d="M224,56V200a8,8,0,0,1-8,8H40a8,8,0,0,1-8-8V56a8,8,0,0,1,8-8H216A8,8,0,0,1,224,56Z"/><path fill="currentColor" d="M128,128a8,8,0,0,1-3,6.25l-40,32a8,8,0,1,1-10-12.5L107.19,128,75,102.25a8,8,0,1,1,10-12.5l40,32A8,8,0,0,1,128,128Zm48,24H136a8,8,0,0,0,0,16h40a8,8,0,0,0,0-16Zm56-96V200a16,16,0,0,1-16,16H40a16,16,0,0,1-16-16V56A16,16,0,0,1,40,40H216A16,16,0,0,1,232,56ZM216,200V56H40V200H216Z"/></svg>
        ③ 一键部署
      </h2>
      <p class="desc">npm install → build → 补全 .env → docker compose up -d → 启动并等健康检查。幂等，重复点安全。</p>
      <div class="steps" id="deploySteps">
        <span class="step-pill" data-step="env">环境变量</span>
        <span class="step-pill" data-step="install">安装依赖</span>
        <span class="step-pill" data-step="build">构建</span>
        <span class="step-pill" data-step="docker">容器服务</span>
        <span class="step-pill" data-step="start">启动 &amp; 健康检查</span>
      </div>
      <div class="row"><button class="primary" id="btnDeploy">开始部署</button></div>
      <pre class="log hidden" id="deployLog" style="margin-top:12px"></pre>
    </section>

    <section class="card">
      <h2>
        <svg class="ic" width="16" height="16" viewBox="0 0 256 256" aria-hidden="true" focusable="false"><path fill="currentColor" d="M240,128a8,8,0,0,1-8,8H204.94l-37.78,75.58A8,8,0,0,1,160,216h-.4a8,8,0,0,1-7.08-5.14L95.35,60.76,63.28,131.31A8,8,0,0,1,56,136H24a8,8,0,0,1,0-16H50.85L88.72,36.69a8,8,0,0,1,14.76.46l57.51,151,31.85-63.71A8,8,0,0,1,200,120h32A8,8,0,0,1,240,128Z"/></svg>
        ④ 运行状态
      </h2>
      <p class="desc">生产模式：服务端 tsx 单次运行，Web 用 vite preview 提供构建产物。进程信息在 <code class="inline">deploy/run/</code>。</p>
      <div class="statlist" id="statusLines"></div>
      <div class="row" style="margin-top:12px">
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
      <h2>
        <svg class="ic" width="16" height="16" viewBox="0 0 256 256" aria-hidden="true" focusable="false"><path fill="currentColor" opacity=".2" d="M232,152v24a8,8,0,0,1-8,8H32a8,8,0,0,1-8-8V153.13C24,95.65,70.15,48.2,127.63,48A104,104,0,0,1,232,152Z"/><path fill="currentColor" d="M207.06,72.67A111.24,111.24,0,0,0,128,40h-.4C66.07,40.21,16,91,16,153.13V176a16,16,0,0,0,16,16H224a16,16,0,0,0,16-16V152A111.25,111.25,0,0,0,207.06,72.67ZM224,176H119.71l54.76-75.3a8,8,0,0,0-12.94-9.42L99.92,176H32V153.13c0-3.08.15-6.12.43-9.13H56a8,8,0,0,0,0-16H35.27c10.32-38.86,44-68.24,84.73-71.66V80a8,8,0,0,0,16,0V56.33A96.14,96.14,0,0,1,221,128H200a8,8,0,0,0,0,16h23.67c.21,2.65.33,5.31.33,8Z"/></svg>
        ⑥ 运行状况
      </h2>
      <p class="desc">服务端自报的运行指标，停留在这一页时每 30 秒自动刷新。</p>
      <div class="row" style="margin-bottom:12px">
        <button id="btnHealthReload">立即刷新</button>
        <span class="badge muted" id="healthStamp" hidden></span>
      </div>
      <div id="healthBody"></div>
    </section>

    <section class="card">
      <h2>
        <svg class="ic" width="16" height="16" viewBox="0 0 256 256" aria-hidden="true" focusable="false"><path fill="currentColor" opacity=".2" d="M212,132l-58.63,58.63a32,32,0,0,1-45.25,0L65.37,147.88a32,32,0,0,1,0-45.25L124,44Z"/><path fill="currentColor" d="M237.66,66.34a8,8,0,0,0-11.32,0L192,100.69,155.31,64l34.35-34.34a8,8,0,1,0-11.32-11.32L144,52.69,117.66,26.34a8,8,0,0,0-11.32,11.32L112.69,44l-53,53a40,40,0,0,0,0,56.57l15.71,15.71L26.34,218.34a8,8,0,0,0,11.32,11.32l49.09-49.09,15.71,15.71a40,40,0,0,0,56.57,0l53-53,6.34,6.35a8,8,0,0,0,11.32-11.32L203.31,112l34.35-34.34A8,8,0,0,0,237.66,66.34ZM147.72,185a24,24,0,0,1-33.95,0L71,142.23a24,24,0,0,1,0-33.95l53-53L200.69,132Z"/></svg>
        ⑦ 文档服务（docx 预览 / 在线编辑）
      </h2>
      <p class="desc">Gotenberg + OnlyOffice 两个容器。docx 报错多半是它们没起来 —— 通常是 docker 本身没启动。</p>
      <div class="statlist" id="docServiceLines"></div>
      <div class="row" style="margin-top:12px">
        <button class="primary" id="btnDocServiceStart">启动文档服务</button>
        <button class="danger" id="btnDocServiceStop">停止文档服务</button>
      </div>
      <pre class="log" id="docServiceLog" style="margin-top:12px" hidden></pre>
    </section>

    <section class="card" id="namedTunnelCard">
      <h2>
        <svg class="ic" width="16" height="16" viewBox="0 0 256 256" aria-hidden="true" focusable="false"><path fill="currentColor" opacity=".2" d="M152,192V144c-61.4,0-104.61,37.19-121.07,54.72a4,4,0,0,1-6.9-3.18C31.51,130.45,99.19,80,152,80V32l80,80Z"/><path fill="currentColor" d="M237.66,106.35l-80-80A8,8,0,0,0,144,32V72.35c-25.94,2.22-54.59,14.92-78.16,34.91-28.38,24.08-46.05,55.11-49.76,87.37a12,12,0,0,0,20.68,9.58h0c11-11.71,50.14-48.74,107.24-52V192a8,8,0,0,0,13.66,5.65l80-80A8,8,0,0,0,237.66,106.35ZM160,172.69V144a8,8,0,0,0-8-8c-28.08,0-55.43,7.33-81.29,21.8a196.17,196.17,0,0,0-36.57,26.52c5.8-23.84,20.42-46.51,42.05-64.86C99.41,99.77,127.75,88,152,88a8,8,0,0,0,8-8V51.32L220.69,112Z"/></svg>
        ⑧ 外部访问 · 正式域名
      </h2>
      <p class="desc">
        对外的正式地址（Cloudflare named tunnel），配置在 <code class="inline mono">~/.cloudflared/config.yml</code>。
        和下面的临时隧道不一样：<b>重启不会换地址</b>，域名一直是同一个。多半不是总控台起的进程——
        常见情况是你自己在终端里手动跑着 <code class="inline mono">cloudflared tunnel run</code>，这里只是把它显示出来、并顺手提供启停按钮。
      </p>
      <div id="namedTunnelStatusLines"></div>
      <div class="row" style="margin-top:10px">
        <button class="primary" id="btnNamedTunnelStart">启动</button>
        <button id="btnNamedTunnelRestart">重启（地址不变）</button>
        <button class="danger" id="btnNamedTunnelStop">停止</button>
        <span id="namedTunnelUrlBadge"></span>
      </div>
      <p class="help" style="margin-top:6px">
        重启会杀掉当前正在跑的 <code class="inline mono">cloudflared</code> 进程（不管是不是总控台启动的）再重新连上——
        因为域名是 DNS 记录决定的，不是进程决定的，<b>重启后地址不变</b>，不用通知任何人换链接。
      </p>
      <pre class="log" id="namedTunnelLog" style="margin-top:12px" hidden></pre>
    </section>

    <section class="card hidden" id="tunnelCard">
      <details class="fold">
        <summary>
          <svg class="ic" width="14" height="14" viewBox="0 0 256 256" aria-hidden="true" focusable="false"><path fill="currentColor" opacity=".2" d="M152,192V144c-61.4,0-104.61,37.19-121.07,54.72a4,4,0,0,1-6.9-3.18C31.51,130.45,99.19,80,152,80V32l80,80Z"/><path fill="currentColor" d="M237.66,106.35l-80-80A8,8,0,0,0,144,32V72.35c-25.94,2.22-54.59,14.92-78.16,34.91-28.38,24.08-46.05,55.11-49.76,87.37a12,12,0,0,0,20.68,9.58h0c11-11.71,50.14-48.74,107.24-52V192a8,8,0,0,0,13.66,5.65l80-80A8,8,0,0,0,237.66,106.35ZM160,172.69V144a8,8,0,0,0-8-8c-28.08,0-55.43,7.33-81.29,21.8a196.17,196.17,0,0,0-36.57,26.52c5.8-23.84,20.42-46.51,42.05-64.86C99.41,99.77,127.75,88,152,88a8,8,0,0,0,8-8V51.32L220.69,112Z"/></svg>
          ⑨ 临时隧道（备用）
        </summary>
        <div class="fold-body">
          <p class="desc">正式域名在上面 ⑧，这个只在应急时用（比如正式隧道临时坏了，或者要给一个用完即弃的一次性链接）。起一条公开 HTTPS 隧道，地址是公开的 —— 真正的门是邀请码和密码。</p>
          <div id="tunnelStatusLines"></div>
          <div class="row" style="margin-top:10px">
            <button class="primary" id="btnTunnelStart">启动隧道</button>
            <button id="btnTunnelRestart">重启隧道</button>
            <button class="danger" id="btnTunnelStop">停止隧道</button>
            <span id="tunnelUrlBadge"></span>
          </div>
          <p class="help" style="margin-top:6px">
            <b>quick tunnel 每次（重）启动地址都会变</b>——旧链接会永久失效，重启前记得通知拿着旧链接的人。
            刚启动/刚重启时显示"不可达"不等于坏了，多半是本机 DNS 还没跟上新域名，通常几分钟内自愈，先别急着再重启。
          </p>
          <pre class="log" id="tunnelLog" style="margin-top:12px" hidden></pre>
        </div>
      </details>
    </section>
  </div>

  <!-- =================== ② 团队（用户 + 邀请码） =================== -->
  <div class="tab hidden" id="tab-team">
    <header class="top">
      <h1>
        <svg class="ic" width="20" height="20" viewBox="0 0 256 256" aria-hidden="true" focusable="false"><path fill="currentColor" opacity=".2" d="M136,108A52,52,0,1,1,84,56,52,52,0,0,1,136,108Z"/><path fill="currentColor" d="M117.25,157.92a60,60,0,1,0-66.5,0A95.83,95.83,0,0,0,3.53,195.63a8,8,0,1,0,13.4,8.74,80,80,0,0,1,134.14,0,8,8,0,0,0,13.4-8.74A95.83,95.83,0,0,0,117.25,157.92ZM40,108a44,44,0,1,1,44,44A44.05,44.05,0,0,1,40,108Zm210.14,98.7a8,8,0,0,1-11.07-2.33A79.83,79.83,0,0,0,172,168a8,8,0,0,1,0-16,44,44,0,1,0-16.34-84.87,8,8,0,1,1-5.94-14.85,60,60,0,0,1,55.53,105.64,95.83,95.83,0,0,1,47.22,37.71A8,8,0,0,1,250.14,206.7Z"/></svg>
        团队
      </h1>
      <p class="lede">谁能进这台服务器。</p>
      <ol class="flow"><li>签发邀请码</li><li>发给同事注册</li><li>需要时在这里重置密码 / 调整权限</li></ol>
    </header>

    <section class="card">
      <h2>成员</h2>
      <p class="desc">服务器上的全部账号。写操作走服务端 Owner API，与产品内管理后台共用同一套写路径。</p>
      <div class="row" style="margin-bottom:12px">
        <button class="primary" id="btnUserCreate">新增成员</button>
        <button id="btnUsersReload">刷新</button>
        <span class="badge muted" id="usersCount" hidden></span>
      </div>
      <div id="usersBody"></div>
    </section>

    <section class="card">
      <h2>
        <svg class="ic" width="16" height="16" viewBox="0 0 256 256" aria-hidden="true" focusable="false"><path fill="currentColor" opacity=".2" d="M232,98.36C230.73,136.92,198.67,168,160.09,168a71.68,71.68,0,0,1-26.92-5.17h0L120,176H96v24H72v24H40a8,8,0,0,1-8-8V187.31a8,8,0,0,1,2.34-5.65l58.83-58.83h0A71.68,71.68,0,0,1,88,95.91c0-38.58,31.08-70.64,69.64-71.87A72,72,0,0,1,232,98.36Z"/><path fill="currentColor" d="M216.57,39.43A80,80,0,0,0,83.91,120.78L28.69,176A15.86,15.86,0,0,0,24,187.31V216a16,16,0,0,0,16,16H72a8,8,0,0,0,8-8V208H96a8,8,0,0,0,8-8V184h16a8,8,0,0,0,5.66-2.34l9.56-9.57A79.73,79.73,0,0,0,160,176h.1A80,80,0,0,0,216.57,39.43ZM224,98.1c-1.09,34.09-29.75,61.86-63.89,61.9H160a63.7,63.7,0,0,1-23.65-4.51,8,8,0,0,0-8.84,1.68L116.69,168H96a8,8,0,0,0-8,8v16H72a8,8,0,0,0-8,8v16H40V187.31l58.83-58.82a8,8,0,0,0,1.68-8.84A63.72,63.72,0,0,1,96,95.92c0-34.14,27.81-62.8,61.9-63.89A64,64,0,0,1,224,98.1ZM192,76a12,12,0,1,1-12-12A12,12,0,0,1,192,76Z"/></svg>
        邀请码
      </h2>
      <p class="desc">新成员注册需要邀请码（一次性，自动过期）。签发后把 code 发给要加入的人。管理员邀请码注册后会自动获得一个团队空间。</p>
      <div class="agent-pick" id="inviteRolePick" style="margin-bottom:10px">
        <label class="on"><input type="radio" name="inviteRole" value="member" checked />成员邀请码</label>
        <label><input type="radio" name="inviteRole" value="admin" />管理员邀请码<span class="where">注册后即管理员并自动获得团队空间</span></label>
      </div>
      <div class="row" style="margin-bottom:12px">
        <button class="primary" id="btnInviteCreate">签发邀请码</button>
        <button id="btnInvitesReload">刷新</button>
      </div>
      <div id="inviteFresh"></div>
      <div id="invitesBody"></div>
    </section>
  </div>

  <!-- =================== 空间（目录：搜索/排序 + 跳转到订阅对应卡） =================== -->
  <div class="tab hidden" id="tab-spaces">
    <header class="top">
      <h1>
        <svg class="ic" width="20" height="20" viewBox="0 0 256 256" aria-hidden="true" focusable="false"><path fill="currentColor" opacity=".2" d="M168,144a40,40,0,1,1-40-40A40,40,0,0,1,168,144ZM64,56A32,32,0,1,0,96,88,32,32,0,0,0,64,56Zm128,0a32,32,0,1,0,32,32A32,32,0,0,0,192,56Z"/><path fill="currentColor" d="M244.8,150.4a8,8,0,0,1-11.2-1.6A51.6,51.6,0,0,0,192,128a8,8,0,0,1,0-16,24,24,0,1,0-23.24-30,8,8,0,1,1-15.5-4A40,40,0,1,1,219,117.51a67.94,67.94,0,0,1,27.43,21.68A8,8,0,0,1,244.8,150.4ZM190.92,212a8,8,0,1,1-13.85,8,57,57,0,0,0-98.15,0,8,8,0,1,1-13.84-8,72.06,72.06,0,0,1,33.74-29.92,48,48,0,1,1,58.36,0A72.06,72.06,0,0,1,190.92,212ZM128,176a32,32,0,1,0-32-32A32,32,0,0,0,128,176ZM72,120a8,8,0,0,0-8-8A24,24,0,1,1,87.24,82a8,8,0,1,0,15.5-4A40,40,0,1,0,37,117.51,67.94,67.94,0,0,0,9.6,139.19a8,8,0,1,0,12.8,9.61A51.6,51.6,0,0,1,64,128,8,8,0,0,0,72,120Z"/></svg>
        空间
      </h1>
      <p class="lede">服务器上的全部团队空间——按名字或负责人搜，按规模或用量排，点一下跳到「订阅」看详情。</p>
      <ol class="flow"><li>搜索或排序定位</li><li>点卡片/行跳到「订阅」对应空间</li><li>没有空间就去「团队」签发管理员邀请码</li></ol>
    </header>

    <div class="spaces-toolbar">
      <input type="text" id="spacesSearch" placeholder="搜空间名或负责人…" autocomplete="off" />
      <select id="spacesSort">
        <option value="name">按名称</option>
        <option value="members">按成员数</option>
        <option value="tokens">按近 30 天 tokens</option>
      </select>
      <button id="btnSpacesReload">刷新</button>
    </div>

    <div id="spacesBody"></div>
  </div>

  <!-- =================== 订阅（团队→成员树 + 按分区管理模型来源） =================== -->
  <div class="tab hidden" id="tab-subs">
    <header class="top">
      <h1>
        <svg class="ic" width="20" height="20" viewBox="0 0 256 256" aria-hidden="true" focusable="false"><path fill="currentColor" d="M240,128a8,8,0,0,1-8,8H204.94l-37.78,75.58A8,8,0,0,1,160,216h-.4a8,8,0,0,1-7.08-5.14L95.35,60.76,63.28,131.31A8,8,0,0,1,56,136H24a8,8,0,0,1,0-16H50.85L88.72,36.69a8,8,0,0,1,14.76.46l57.51,151,31.85-63.71A8,8,0,0,1,200,120h32A8,8,0,0,1,240,128Z"/></svg>
        订阅
      </h1>
      <p class="lede">按空间看团队和归属：谁负责、谁在里面、能用哪些模型来源、这段时间烧了多少 token。</p>
      <ol class="flow"><li>看组织树：管理员带着谁</li><li>看来源：自己开通的还是全局分享的</li><li>看热力图：这段时间用得怎么样</li></ol>
    </header>

    <div id="subsSummary"></div>

    <div class="row" style="margin-bottom:14px">
      <button class="primary" id="btnTeamCreate">新建空间</button>
      <button id="btnSubsReload">刷新</button>
    </div>

    <div id="subsBoard"></div>
  </div>

  <!-- ============ ③ 更新与发布（+ 版本门禁 + 公告，并入高级折叠区） ============ -->
  <div class="tab hidden" id="tab-release">
    <header class="top">
      <h1>
        <svg class="ic" width="20" height="20" viewBox="0 0 256 256" aria-hidden="true" focusable="false"><path fill="currentColor" d="M224,48V96a8,8,0,0,1-8,8H168a8,8,0,0,1,0-16h28.69L182.06,73.37a79.56,79.56,0,0,0-56.13-23.43h-.45A79.52,79.52,0,0,0,69.59,72.71,8,8,0,0,1,58.41,61.27a96,96,0,0,1,135,.79L208,76.69V48a8,8,0,0,1,16,0ZM186.41,183.29a80,80,0,0,1-112.47-.66L59.31,168H88a8,8,0,0,0,0-16H40a8,8,0,0,0-8,8v48a8,8,0,0,0,16,0V179.31l14.63,14.63A95.43,95.43,0,0,0,130,222.06h.53a95.36,95.36,0,0,0,67.07-27.33,8,8,0,0,0-11.18-11.44Z"/></svg>
        更新与发布
      </h1>
      <p class="lede">改代码 → 自己试 → 再推给所有人。</p>
      <ol class="flow">
        <li>填需求唤起本机 AI</li><li>构建测试版本</li><li>打开测试版验收</li><li>满意了点发布（不点就没人收到通知）</li>
      </ol>
    </header>

    <div class="notice hidden" id="releaseModeNotice"></div>

    <section class="card">
      <h2>
        <svg class="ic" width="16" height="16" viewBox="0 0 256 256" aria-hidden="true" focusable="false"><path fill="currentColor" d="M128,24A104,104,0,1,0,232,128,104.11,104.11,0,0,0,128,24Zm0,192a88,88,0,1,1,88-88A88.1,88.1,0,0,1,128,216Zm8-80a8,8,0,0,1-8,8,16,16,0,0,1-16-16V96a8,8,0,0,1,16,0v32A8,8,0,0,1,136,136ZM112,80a8,8,0,1,1,8,8A8,8,0,0,1,112,80Z"/></svg>
        工作树状态
      </h2>
      <p class="desc">
        改代码、构建、发布都会碰它，脏了不代表出事——但你该知道现在脏不脏、脏在哪。
        <b>控制台自己绝不自动 commit / checkout</b>：并行 agent 半成品被自动清掉是真出过事故的教训。
        脏的时候下面会出现「一键提交全部改动」——那是你自己点的，不是自动化。
      </p>
      <div id="worktreeStatus"></div>
      <div class="row" style="margin-top:10px">
        <button id="btnRefreshWorktree">刷新</button>
      </div>
    </section>

    <section class="card">
      <h2>
        <svg class="ic" width="16" height="16" viewBox="0 0 256 256" aria-hidden="true" focusable="false"><path fill="currentColor" opacity=".2" d="M224,56V200a8,8,0,0,1-8,8H40a8,8,0,0,1-8-8V56a8,8,0,0,1,8-8H216A8,8,0,0,1,224,56Z"/><path fill="currentColor" d="M128,128a8,8,0,0,1-3,6.25l-40,32a8,8,0,1,1-10-12.5L107.19,128,75,102.25a8,8,0,1,1,10-12.5l40,32A8,8,0,0,1,128,128Zm48,24H136a8,8,0,0,0,0,16h40a8,8,0,0,0,0-16Zm56-96V200a16,16,0,0,1-16,16H40a16,16,0,0,1-16-16V56A16,16,0,0,1,40,40H216A16,16,0,0,1,232,56ZM216,200V56H40V200H216Z"/></svg>
        ① 交给 AI 改
      </h2>
      <p class="desc">开场白 = <code class="inline">docs/AGENT_BRIEF.md</code> 全文 + 你写的需求。agent 只提交代码，版本与发布永远由你在这一页点。</p>
      <div id="agentClis"></div>
      <div class="field">
        <label for="agentRequirement">这次要改什么（写"要什么效果"，不用写"怎么实现"）</label>
        <textarea id="agentRequirement" placeholder="例如：群聊里的文件卡片，加一个「在 Finder 里显示」的按钮。" style="min-height:88px"></textarea>
      </div>
      <div class="row">
        <button class="primary" id="btnAgentDispatch">唤起 agent 开工</button>
        <button id="btnAgentCopy">复制开场白</button>
        <label class="checkline"><input type="checkbox" id="agentDryRun" />只生成命令，不开终端（预演）</label>
      </div>
      <pre class="log hidden" id="agentDispatchOut" style="margin-top:12px"></pre>
    </section>

    <section class="card">
      <h2>② 构建测试版本</h2>
      <p class="desc">typecheck → build（可选再打一个 macOS .app）。完全在本机，<b>不改版本号、不通知任何客户端</b>。</p>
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
      <h3>③ 候选版本（最近 5 条）——「打开测试版」自己验收</h3>
      <div id="candidatesBody"></div>
    </section>

    <section class="card">
      <h2>④ 发布</h2>
      <p class="desc">在上面的候选版本里点「发布这个版本」。发布会改版本号、重建、重启生产实例，最后更新版本策略并（可选）发一条公告 —— 用户端在最后这一步才知道有新版本。</p>
      <div id="publishState"></div>
      <pre class="log hidden" id="publishLog" style="margin-top:12px"></pre>

      <details class="fold" id="releaseAdv" style="margin-top:16px">
        <summary>
          <svg class="ic" width="14" height="14" viewBox="0 0 256 256" aria-hidden="true" focusable="false"><path fill="currentColor" d="M215.39,92.94A8,8,0,0,0,208,88H48a8,8,0,0,0-5.66,13.66l80,80a8,8,0,0,0,11.32,0l80-80A8,8,0,0,0,215.39,92.94ZM128,164.69,67.31,104H188.69Z"/></svg>
          高级：手动改版本门禁 / 单独发公告
        </summary>
        <div class="fold-body">
          <h3 style="margin-top:14px">
            <svg class="ic" width="15" height="15" viewBox="0 0 256 256" aria-hidden="true" focusable="false"><path fill="currentColor" opacity=".2" d="M216,56v56c0,96-88,120-88,120S40,208,40,112V56a8,8,0,0,1,8-8H208A8,8,0,0,1,216,56Z"/><path fill="currentColor" d="M208,40H48A16,16,0,0,0,32,56v56c0,52.72,25.52,84.67,46.93,102.19,23.06,18.86,46,25.26,47,25.53a8,8,0,0,0,4.2,0c1-.27,23.91-6.67,47-25.53C198.48,196.67,224,164.72,224,112V56A16,16,0,0,0,208,40Zm0,72c0,37.07-13.66,67.16-40.6,89.42A129.3,129.3,0,0,1,128,223.62a128.25,128.25,0,0,1-38.92-21.81C61.82,179.51,48,149.3,48,112l0-56,160,0ZM82.34,141.66a8,8,0,0,1,11.32-11.32L112,148.69l50.34-50.35a8,8,0,0,1,11.32,11.32l-56,56a8,8,0,0,1-11.32,0Z"/></svg>
            版本门禁 minVersions（危险）
          </h3>
          <p class="desc">min = 低于即强制更新，latest = 提示可更新。把 min 调高会立刻把旧客户端锁死，要求先去商店更新。正常发布流程不会碰 min。</p>
          <p class="desc">各端更新机制不同：<b>Web</b> 刷新页面即完成更新；<b>iOS / macOS</b> 原生壳走 App Store / TestFlight，总控不推送安装包，这里只做门禁。</p>
          <div id="versionsBody"></div>

          <h3>
            <svg class="ic" width="15" height="15" viewBox="0 0 256 256" aria-hidden="true" focusable="false"><path fill="currentColor" opacity=".2" d="M224,128A96,96,0,0,1,79.93,211.11h0L42.54,223.58a8,8,0,0,1-10.12-10.12l12.47-37.39h0A96,96,0,1,1,224,128Z"/><path fill="currentColor" d="M128,24A104,104,0,0,0,36.18,176.88L24.83,210.93a16,16,0,0,0,20.24,20.24l34.05-11.35A104,104,0,1,0,128,24Zm0,192a87.87,87.87,0,0,1-44.06-11.81,8,8,0,0,0-6.54-.67L40,216,52.47,178.6a8,8,0,0,0-.66-6.54A88,88,0,1,1,128,216Z"/></svg>
            单独发一条公告（不发版）
          </h3>
          <p class="desc">发布后所有登录用户会看到站点横幅，到期自动消失。只有总控能发公告，产品内管理员不能。</p>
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
          <div class="row"><button class="primary" id="btnAnnCreate">发布公告</button><button id="btnAnnReload">刷新历史</button></div>
          <h3>历史公告（含已过期）</h3>
          <div id="annBody"></div>
        </div>
      </details>
    </section>

    <section class="card">
      <h2>⑤ 历史与回滚</h2>
      <p class="desc">已经发布出去的版本。回滚不自动跑 <code class="inline">git reset</code>（会连别人没提交的改动一起删）—— 这里给命令，你自己跑。能立刻止血的是「把更新提示改回上一版」。</p>
      <div id="publishedBody"></div>
    </section>
  </div>

  <!-- =================== ④ 数据（备份 + 用量） =================== -->
  <div class="tab hidden" id="tab-data">
    <header class="top">
      <h1>
        <svg class="ic" width="20" height="20" viewBox="0 0 256 256" aria-hidden="true" focusable="false"><path fill="currentColor" opacity=".2" d="M216,96v96a8,8,0,0,1-8,8H48a8,8,0,0,1-8-8V96Z"/><path fill="currentColor" d="M224,48H32A16,16,0,0,0,16,64V88a16,16,0,0,0,16,16v88a16,16,0,0,0,16,16H208a16,16,0,0,0,16-16V104a16,16,0,0,0,16-16V64A16,16,0,0,0,224,48ZM208,192H48V104H208ZM224,88H32V64H224V88ZM96,136a8,8,0,0,1,8-8h48a8,8,0,0,1,0,16H104A8,8,0,0,1,96,136Z"/></svg>
        数据
      </h1>
      <p class="lede">定期备份，换机器时打包带走。</p>
      <ol class="flow"><li>新建备份</li><li>下载留存</li><li>换机器时用「打包迁移」</li></ol>
    </header>

    <section class="card">
      <h2>备份</h2>
      <p class="desc">数据库 + 工作区快照。恢复会覆盖当前数据，不可撤销。</p>
      <div class="row" style="margin-bottom:12px">
        <button class="primary" id="btnBackupCreate">新建备份</button>
        <button id="btnBackupsReload">刷新</button>
      </div>
      <div id="backupsBody"></div>
    </section>

    <section class="card">
      <h2>打包迁移</h2>
      <p class="desc">把源码 + 全量备份 + 这个控制台 + 恢复说明打成一个包，直接搬到新机器。文件较大，打包和下载都要点时间。</p>
      <div class="row"><button class="primary" id="btnMigrationBundleCreate">打包并下载</button></div>
      <div class="steps-guide">
        <div class="step-item"><b>① 拷到新机</b>把下载的包整个拷到新机器上任意目录。</div>
        <div class="step-item"><b>② 解包</b>解压（tar.gz 用 <code class="inline">tar -xzf</code>，或双击）。</div>
        <div class="step-item"><b>③ 双击控制台</b>进解包出来的 <code class="inline">deploy/</code>，双击控制台入口，按「服务器」页签走一遍部署；部署完这里会出现恢复引导条。</div>
      </div>
    </section>

    <section class="card">
      <h2>用量</h2>
      <p class="desc">全服务器 token / 费用汇总（近 30 天）。按人/按群的细分图表在产品内管理后台看。</p>
      <div class="row" style="margin-bottom:12px"><button id="btnUsageReload">刷新</button></div>
      <div id="usageBody"></div>
    </section>
  </div>

  <!-- =================== ⑤ 能力库 =================== -->
  <div class="tab hidden" id="tab-library">
    <header class="top">
      <h1>
        <svg class="ic" width="20" height="20" viewBox="0 0 256 256" aria-hidden="true" focusable="false"><path fill="currentColor" opacity=".2" d="M232,56V200H160a32,32,0,0,0-32,32,32,32,0,0,0-32-32H24V56H96a32,32,0,0,1,32,32,32,32,0,0,1,32-32Z"/><path fill="currentColor" d="M232,48H160a40,40,0,0,0-32,16A40,40,0,0,0,96,48H24a8,8,0,0,0-8,8V200a8,8,0,0,0,8,8H96a24,24,0,0,1,24,24,8,8,0,0,0,16,0,24,24,0,0,1,24-24h72a8,8,0,0,0,8-8V56A8,8,0,0,0,232,48ZM96,192H32V64H96a24,24,0,0,1,24,24V200A39.81,39.81,0,0,0,96,192Zm128,0H160a39.81,39.81,0,0,0-24,8V88a24,24,0,0,1,24-24h64Z"/></svg>
        能力库
      </h1>
      <p class="lede">全站 Skill / MCP 登记簿。官方包标「推荐」出现在所有团队，但是否启用永远由各群自己决定。</p>
      <ol class="flow"><li>上传 Skill / 导入 MCP</li><li>自动登记为「官方」</li><li>各群在自己的能力列表里按需启用</li></ol>
    </header>

    <section class="card">
      <h2>上传官方 Skill</h2>
      <p class="desc">zip 包，根目录（或唯一顶层目录）里要有 SKILL.md。</p>
      <div class="row">
        <input type="file" id="librarySkillFile" accept=".zip" />
        <button class="primary" id="btnLibrarySkillUpload">上传</button>
      </div>
    </section>

    <section class="card">
      <h2>导入官方 MCP</h2>
      <p class="desc">粘贴 manifest JSON。不接受 env 的值 —— 那些和普通 MCP 一样由各群管理员事后填。</p>
      <div class="field">
        <textarea id="libraryMcpManifest" placeholder='{"name":"...","description":"...","transport":"stdio","command":"...","args":[],"envKeys":[]}' style="min-height:100px; font-family:var(--mono); font-size:12px"></textarea>
      </div>
      <div class="row"><button class="primary" id="btnLibraryMcpImport">导入</button></div>
    </section>

    <section class="card">
      <h2>已登记</h2>
      <div class="row" style="margin-bottom:12px"><button id="btnLibraryReload">刷新</button></div>
      <div id="libraryBody"></div>
    </section>
  </div>

    </div>
  </main>
</div>
<div class="toast" id="toast"></div>
<div class="modal-overlay hidden" id="modalOverlay"><div class="modal" id="modalBox"></div></div>

<script>
const ENV_FIELDS = ${fieldsJson};
const COMMON_ENV_KEYS = ${commonKeysJson};

// ---------- 图标：Phosphor Duotone path 数据抄自 apps/web 的 Icons.tsx /
// CollabIcons.tsx / admin/icons.tsx。记号形单层 currentColor，物件形双层带 20% tint。
// play / stop 客户端没有对应图标，按同一 256 网格画的纯记号形，单层。 ----------
const ICONS = {
  play: '<path fill="currentColor" d="M96,50.5,214,122.4a6.5,6.5,0,0,1,0,11.2L96,205.5A6.5,6.5,0,0,1,86,200V56A6.5,6.5,0,0,1,96,50.5Z"/>',
  stop: '<path fill="currentColor" d="M180,68H76a8,8,0,0,0-8,8V180a8,8,0,0,0,8,8H180a8,8,0,0,0,8-8V76A8,8,0,0,0,180,68Z"/>',
  refresh: '<path fill="currentColor" d="M224,128a96,96,0,0,1-94.71,96H128A95.38,95.38,0,0,1,62.1,197.8a8,8,0,0,1,11-11.63A80,80,0,1,0,71.43,71.39a3.07,3.07,0,0,1-.26.25L44.59,96H72a8,8,0,0,1,0,16H24a8,8,0,0,1-8-8V56a8,8,0,0,1,16,0V85.8L60.25,60A96,96,0,0,1,224,128Z"/>',
  download: '<path fill="currentColor" d="M224,144v64a8,8,0,0,1-8,8H40a8,8,0,0,1-8-8V144a8,8,0,0,1,16,0v56H208V144a8,8,0,0,1,16,0Zm-101.66,5.66a8,8,0,0,0,11.32,0l40-40a8,8,0,0,0-11.32-11.32L136,124.69V32a8,8,0,0,0-16,0v92.69L93.66,98.34a8,8,0,0,0-11.32,11.32Z"/>',
  upload: '<path fill="currentColor" d="M224,144v64a8,8,0,0,1-8,8H40a8,8,0,0,1-8-8V144a8,8,0,0,1,16,0v56H208V144a8,8,0,0,1,16,0ZM93.66,77.66,120,51.31V144a8,8,0,0,0,16,0V51.31l26.34,26.35a8,8,0,0,0,11.32-11.32l-40-40a8,8,0,0,0-11.32,0l-40,40A8,8,0,0,0,93.66,77.66Z"/>',
  trash: '<path fill="currentColor" opacity=".2" d="M200,56V208a8,8,0,0,1-8,8H64a8,8,0,0,1-8-8V56Z"/><path fill="currentColor" d="M216,48H176V40a24,24,0,0,0-24-24H104A24,24,0,0,0,80,40v8H40a8,8,0,0,0,0,16h8V208a16,16,0,0,0,16,16H192a16,16,0,0,0,16-16V64h8a8,8,0,0,0,0-16ZM96,40a8,8,0,0,1,8-8h48a8,8,0,0,1,8,8v8H96Zm96,168H64V64H192ZM112,104v64a8,8,0,0,1-16,0V104a8,8,0,0,1,16,0Zm48,0v64a8,8,0,0,1-16,0V104a8,8,0,0,1,16,0Z"/>',
  copy: '<path fill="currentColor" opacity=".2" d="M216,40V168H168V88H88V40Z"/><path fill="currentColor" d="M216,32H88a8,8,0,0,0-8,8V80H40a8,8,0,0,0-8,8V216a8,8,0,0,0,8,8H168a8,8,0,0,0,8-8V176h40a8,8,0,0,0,8-8V40A8,8,0,0,0,216,32ZM160,208H48V96H160Zm48-48H176V88a8,8,0,0,0-8-8H96V48H208Z"/>',
  plus: '<path fill="currentColor" d="M224,128a8,8,0,0,1-8,8H136v80a8,8,0,0,1-16,0V136H40a8,8,0,0,1,0-16h80V40a8,8,0,0,1,16,0v80h80A8,8,0,0,1,224,128Z"/>',
  alert: '<path fill="currentColor" opacity=".2" d="M215.46,216H40.54C27.92,216,20,202.79,26.13,192.09L113.59,40.22c6.3-11,22.52-11,28.82,0l87.46,151.87C236,202.79,228.08,216,215.46,216Z"/><path fill="currentColor" d="M236.8,188.09,149.35,36.22h0a24.76,24.76,0,0,0-42.7,0L19.2,188.09a23.51,23.51,0,0,0,0,23.72A24.35,24.35,0,0,0,40.55,224h174.9a24.35,24.35,0,0,0,21.33-12.19A23.51,23.51,0,0,0,236.8,188.09ZM222.93,203.8a8.5,8.5,0,0,1-7.48,4.2H40.55a8.5,8.5,0,0,1-7.48-4.2,7.59,7.59,0,0,1,0-7.72L120.52,44.21a8.75,8.75,0,0,1,15,0l87.45,151.87A7.59,7.59,0,0,1,222.93,203.8ZM120,144V104a8,8,0,0,1,16,0v40a8,8,0,0,1-16,0Zm20,36a12,12,0,1,1-12-12A12,12,0,0,1,140,180Z"/>',
  plug: '<path fill="currentColor" opacity=".2" d="M212,132l-58.63,58.63a32,32,0,0,1-45.25,0L65.37,147.88a32,32,0,0,1,0-45.25L124,44Z"/><path fill="currentColor" d="M237.66,66.34a8,8,0,0,0-11.32,0L192,100.69,155.31,64l34.35-34.34a8,8,0,1,0-11.32-11.32L144,52.69,117.66,26.34a8,8,0,0,0-11.32,11.32L112.69,44l-53,53a40,40,0,0,0,0,56.57l15.71,15.71L26.34,218.34a8,8,0,0,0,11.32,11.32l49.09-49.09,15.71,15.71a40,40,0,0,0,56.57,0l53-53,6.34,6.35a8,8,0,0,0,11.32-11.32L203.31,112l34.35-34.34A8,8,0,0,0,237.66,66.34ZM147.72,185a24,24,0,0,1-33.95,0L71,142.23a24,24,0,0,1,0-33.95l53-53L200.69,132Z"/>',
  key: '<path fill="currentColor" opacity=".2" d="M232,98.36C230.73,136.92,198.67,168,160.09,168a71.68,71.68,0,0,1-26.92-5.17h0L120,176H96v24H72v24H40a8,8,0,0,1-8-8V187.31a8,8,0,0,1,2.34-5.65l58.83-58.83h0A71.68,71.68,0,0,1,88,95.91c0-38.58,31.08-70.64,69.64-71.87A72,72,0,0,1,232,98.36Z"/><path fill="currentColor" d="M216.57,39.43A80,80,0,0,0,83.91,120.78L28.69,176A15.86,15.86,0,0,0,24,187.31V216a16,16,0,0,0,16,16H72a8,8,0,0,0,8-8V208H96a8,8,0,0,0,8-8V184h16a8,8,0,0,0,5.66-2.34l9.56-9.57A79.73,79.73,0,0,0,160,176h.1A80,80,0,0,0,216.57,39.43ZM224,98.1c-1.09,34.09-29.75,61.86-63.89,61.9H160a63.7,63.7,0,0,1-23.65-4.51,8,8,0,0,0-8.84,1.68L116.69,168H96a8,8,0,0,0-8,8v16H72a8,8,0,0,0-8,8v16H40V187.31l58.83-58.82a8,8,0,0,0,1.68-8.84A63.72,63.72,0,0,1,96,95.92c0-34.14,27.81-62.8,61.9-63.89A64,64,0,0,1,224,98.1ZM192,76a12,12,0,1,1-12-12A12,12,0,0,1,192,76Z"/>',
  shield: '<path fill="currentColor" opacity=".2" d="M216,56v56c0,96-88,120-88,120S40,208,40,112V56a8,8,0,0,1,8-8H208A8,8,0,0,1,216,56Z"/><path fill="currentColor" d="M208,40H48A16,16,0,0,0,32,56v56c0,52.72,25.52,84.67,46.93,102.19,23.06,18.86,46,25.26,47,25.53a8,8,0,0,0,4.2,0c1-.27,23.91-6.67,47-25.53C198.48,196.67,224,164.72,224,112V56A16,16,0,0,0,208,40Zm0,72c0,37.07-13.66,67.16-40.6,89.42A129.3,129.3,0,0,1,128,223.62a128.25,128.25,0,0,1-38.92-21.81C61.82,179.51,48,149.3,48,112l0-56,160,0ZM82.34,141.66a8,8,0,0,1,11.32-11.32L112,148.69l50.34-50.35a8,8,0,0,1,11.32,11.32l-56,56a8,8,0,0,1-11.32,0Z"/>',
  archive: '<path fill="currentColor" opacity=".2" d="M216,96v96a8,8,0,0,1-8,8H48a8,8,0,0,1-8-8V96Z"/><path fill="currentColor" d="M224,48H32A16,16,0,0,0,16,64V88a16,16,0,0,0,16,16v88a16,16,0,0,0,16,16H208a16,16,0,0,0,16-16V104a16,16,0,0,0,16-16V64A16,16,0,0,0,224,48ZM208,192H48V104H208ZM224,88H32V64H224V88ZM96,136a8,8,0,0,1,8-8h48a8,8,0,0,1,0,16H104A8,8,0,0,1,96,136Z"/>',
  plug2: '<path fill="currentColor" d="M240,128a8,8,0,0,1-8,8H204.94l-37.78,75.58A8,8,0,0,1,160,216h-.4a8,8,0,0,1-7.08-5.14L95.35,60.76,63.28,131.31A8,8,0,0,1,56,136H24a8,8,0,0,1,0-16H50.85L88.72,36.69a8,8,0,0,1,14.76.46l57.51,151,31.85-63.71A8,8,0,0,1,200,120h32A8,8,0,0,1,240,128Z"/>',
};

function iconHtml(name, size) {
  var d = ICONS[name];
  if (!d) return '';
  var s = size || 15;
  return '<svg class="ic" width="' + s + '" height="' + s + '" viewBox="0 0 256 256" aria-hidden="true" focusable="false">' + d + '</svg>';
}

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

/** 带图标的按钮：icon 名可以为 null（纯文字按钮）。 */
function iconBtn(cls, iconName, text) {
  const b = el('button', { class: cls || '' });
  if (iconName) b.innerHTML = iconHtml(iconName, 14);
  b.appendChild(document.createTextNode(text));
  return b;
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

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ---------- 页签 ----------
//
// 10 → 5：ops+health → server，users+invites → team，
// release+versions+announcements → release，backups+usage → data，library 不变。
// 老 hash 继续认，映射到新页签，收藏过的链接不会失效。

const TAB_TITLES = { server: '服务器', team: '团队', spaces: '空间', subs: '订阅', release: '更新与发布', data: '数据', library: '能力库' };
const LEGACY_TABS = {
  ops: 'server', health: 'server',
  users: 'team', invites: 'team',
  versions: 'release', announcements: 'release',
  backups: 'data', usage: 'data',
};

let healthTimer = null;

const TAB_LOADERS = {
  server: () => { loadHealth(); },
  team: () => { loadUsers(); loadInvites(); },
  spaces: () => { loadSpacesDirectory(); },
  subs: () => { loadSubsBoard(); },
  release: () => loadRelease(),
  data: () => { loadBackups(); loadUsage(); },
  library: () => loadLibrary(),
};

function activateTab(name) {
  if (LEGACY_TABS[name]) name = LEGACY_TABS[name];
  if (!TAB_TITLES[name]) name = 'server';
  for (const btn of document.querySelectorAll('#sideNav .nav-item')) {
    btn.classList.toggle('active', btn.dataset.tab === name);
  }
  for (const tab of document.querySelectorAll('.tab')) {
    const on = tab.id === 'tab-' + name;
    tab.classList.toggle('hidden', !on);
    if (on) { tab.style.animation = 'none'; void tab.offsetWidth; tab.style.animation = ''; }
  }
  document.getElementById('topbarTitle').textContent = TAB_TITLES[name];
  if (healthTimer) { clearInterval(healthTimer); healthTimer = null; }
  if (name === 'server') healthTimer = setInterval(() => loadHealth(), 30000);
  if (TAB_LOADERS[name]) TAB_LOADERS[name]();
  if (location.hash !== '#' + name) history.replaceState(null, '', '#' + name);
}

document.getElementById('sideNav').addEventListener('click', (ev) => {
  const btn = ev.target.closest('.nav-item');
  if (btn) { activateTab(btn.dataset.tab); window.scrollTo({ top: 0 }); }
});

// 直接改地址栏 hash / 浏览器前进后退也要换页签 —— 否则 #team 这种深链只在
// 冷加载时生效，回退一步就停在原页签上。
window.addEventListener('hashchange', () => {
  const want = (location.hash || '').slice(1);
  const resolved = LEGACY_TABS[want] || want;
  const current = document.querySelector('#sideNav .nav-item.active');
  if (resolved && current && current.dataset.tab !== resolved) activateTab(resolved);
});

// 玻璃顶栏：未滚动透明，滚起来才显形。
function onScroll() {
  document.body.classList.toggle('scrolled', window.scrollY > 8);
}
window.addEventListener('scroll', onScroll, { passive: true });
onScroll();

// ---------- 弹窗 ----------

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
document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape' && !document.getElementById('modalOverlay').classList.contains('hidden')) closeModal();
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
  const btn = iconBtn('small', 'copy', '复制');
  btn.addEventListener('click', () => copyText(text));
  box.appendChild(btn);
  return box;
}

// ---------- owner api plumbing ----------
//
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

/** 全站统一空态：图标 + 一句话 + 重试按钮。 */
function emptyState(opts) {
  const wrap = el('div', { class: 'empty' });
  wrap.appendChild(el('span', { html: iconHtml(opts.icon || 'alert', 22) }));
  wrap.appendChild(el('b', { text: opts.title }));
  if (opts.line) wrap.appendChild(el('div', { text: opts.line }));
  if (opts.retry) {
    const btn = iconBtn('small', 'refresh', opts.retryLabel || '重试');
    btn.addEventListener('click', opts.retry);
    wrap.appendChild(btn);
  }
  return wrap;
}

function notReadyNode(reason, retry) {
  return emptyState({
    icon: 'alert',
    title: '服务端未就绪',
    line: reason === 'offline'
      ? 'Crewmind 服务端没有响应 —— 先去「服务器」页签启动。'
      : '服务端还没实现这个 Owner API 端点，等它更新并重启。',
    retry,
  });
}

function errorNode(msg, retry) {
  return emptyState({ icon: 'alert', title: '请求失败', line: msg, retry });
}

/** 包一层通用加载：容器里渲染 loading → 数据 / 未就绪 / 错误。 */
async function ownerLoad(containerId, fetcher, renderer, retry) {
  const wrap = document.getElementById(containerId);
  if (!wrap) return;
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

// ---------- 格式化 ----------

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

function tileGrid(pairs) {
  const tiles = el('div', { class: 'tiles' });
  for (const [k, v] of pairs) {
    const t = el('div', { class: 'tile' });
    t.appendChild(el('div', { class: 'k', text: k }));
    t.appendChild(el('div', { class: 'v', text: v }));
    tiles.appendChild(t);
  }
  return tiles;
}

// ===========================================================================
// 页签 ②：团队 —— 成员（原「用户」）+ 邀请码
// ===========================================================================

function loadUsers() {
  return ownerLoad('usersBody', () => ownerApi('/api/owner/users'), (wrap, data) => {
    const users = data.users || [];
    const count = document.getElementById('usersCount');
    count.hidden = false;
    count.textContent = users.length + ' 个账号';
    if (users.length === 0) {
      wrap.appendChild(emptyState({ icon: 'plus', title: '还没有任何账号', line: '先签发一个邀请码，发给第一位同事。' }));
      return;
    }
    const rows = users.map((u) => {
      const nameCell = el('span');
      nameCell.appendChild(el('b', { text: u.name }));
      if (u.isAdmin) {
        nameCell.appendChild(document.createTextNode(' '));
        nameCell.appendChild(el('span', { class: 'badge accent', text: '管理员' }));
      }
      const ops = el('span', { class: 'row' });
      const btnRole = iconBtn('small', 'shield', u.isAdmin ? '降为成员' : '设为管理员');
      btnRole.addEventListener('click', () => toggleAdminFlow(u));
      const btnReset = iconBtn('small', 'key', '重置密码');
      btnReset.addEventListener('click', () => resetPasswordFlow(u));
      const btnDel = iconBtn('small danger', 'trash', '删除');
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
    body: el('p', { text: '生成一个新的临时密码，旧密码立即失效。' }),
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
                  el('p', { text: '关掉窗口后不会再显示，请立即复制并转告本人。' }),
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
        ? '「' + u.name + '」将获得产品内管理后台权限（管理成员、发邀请码等）。'
        : '「' + u.name + '」将失去管理员权限。如果这是最后一个管理员，服务端会拒绝这次操作。',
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
  info.appendChild(el('p', { text: '移除账号、登录会话与所有群成员关系，在线连接会被断开，名字可被重新注册。' }));
  info.appendChild(el('p', { text: '消息、文件与用量按原名保留，个人工作区归档而非删除。管理员不能删自己。' }));
  info.appendChild(el('p', { html: '输入名字 <b>' + escapeHtml(u.name) + '</b> 以确认：' }));
  const input = el('input', { type: 'text', placeholder: u.name, autocomplete: 'off' });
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

document.getElementById('btnUsersReload').addEventListener('click', () => loadUsers());

// --- 新增成员（直建，绕过邀请码）---
//
// 身份单选复用「更新与发布」页签选 agent CLI 那套 .agent-pick 单选样式
// （见下面 agentClis 渲染），保持全站单选控件视觉一致。

function createUserFlow() {
  const nameInput = el('input', { type: 'text', placeholder: '例如：李雷', autocomplete: 'off' });
  const pwInput = el('input', { type: 'text', placeholder: '留空 = 自动生成临时密码', autocomplete: 'off' });

  const pick = el('div', { class: 'agent-pick' });
  const memberLabel = el('label', { class: 'on' });
  const memberRadio = el('input', { type: 'radio', name: 'newUserRole', value: 'member' });
  memberRadio.checked = true;
  memberLabel.appendChild(memberRadio);
  memberLabel.appendChild(document.createTextNode('成员'));
  const adminLabel = el('label');
  const adminRadio = el('input', { type: 'radio', name: 'newUserRole', value: 'admin' });
  adminLabel.appendChild(adminRadio);
  adminLabel.appendChild(document.createTextNode('管理员'));
  pick.appendChild(memberLabel);
  pick.appendChild(adminLabel);

  const adminNote = el('div', { class: 'info-note hidden', style: 'margin:0' });
  function updateAdminNote() {
    const isAdmin = adminRadio.checked;
    adminNote.classList.toggle('hidden', !isAdmin);
    const name = nameInput.value.trim() || '（名字）';
    adminNote.textContent = '管理员账号会自动创建团队空间「' + name + '的空间」，由本人负责。';
  }
  memberRadio.addEventListener('change', () => { memberLabel.classList.add('on'); adminLabel.classList.remove('on'); updateAdminNote(); });
  adminRadio.addEventListener('change', () => { adminLabel.classList.add('on'); memberLabel.classList.remove('on'); updateAdminNote(); });
  nameInput.addEventListener('input', updateAdminNote);

  const body = el('div');
  body.appendChild(fieldWrap('名字', nameInput));
  body.appendChild(fieldWrap('身份', pick));
  body.appendChild(fieldWrap('密码', pwInput, '不填则由服务端生成一个临时密码，创建成功后只显示这一次。'));
  body.appendChild(adminNote);

  showModal({
    title: '新增成员',
    body,
    actions: [
      { label: '取消' },
      {
        label: '创建', className: 'primary',
        onClick: async () => {
          const name = nameInput.value.trim();
          if (!name) { toast('名字不能为空'); return false; }
          const isAdmin = adminRadio.checked;
          const password = pwInput.value;
          try {
            const payload = { name, isAdmin };
            if (password) payload.password = password;
            const r = await ownerApi('/api/owner/users', {
              method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
            });
            loadUsers();
            if (r.temporaryPassword) {
              showModal({
                title: '临时密码（只显示这一次）',
                body: [
                  el('p', { text: '「' + r.user.name + '」的临时密码已生成，关闭这个窗口后不会再显示——请立即复制并转告本人。' }),
                  secretBox(r.temporaryPassword),
                  isAdmin ? el('p', { class: 'help', text: '已自动创建团队空间「' + r.user.name + '的空间」，可以在「空间」页签看到。' }) : null,
                ].filter(Boolean),
                actions: [{ label: '我已复制，关闭' }],
              });
            } else {
              toast('已创建「' + name + '」' + (isAdmin ? '（已自动创建空间）' : ''));
            }
            return false; // 已手动接管弹窗流转（可能还要展示临时密码面板）
          } catch (e) {
            toast(e && e.notReady ? '服务端未就绪，无法创建' : '创建失败：' + e.message);
            return false;
          }
        },
      },
    ],
  });
  nameInput.focus();
}

document.getElementById('btnUserCreate').addEventListener('click', () => createUserFlow());

// --- 邀请码 ---

function inviteStatus(inv) {
  const now = Date.now();
  if (inv.usedBy) return el('span', { class: 'badge muted', text: '已使用' + (inv.usedAt ? ' · ' + fmtTime(inv.usedAt) : '') });
  if (inv.expiresAt && inv.expiresAt < now) return el('span', { class: 'badge warn', text: '已过期' });
  return el('span', { class: 'badge ok', text: '可用' });
}

/** 邀请码类型徽章：管理员码用强调色区分，成员码（含存量无 role 字段的旧码）走中性色。 */
function inviteRoleBadge(role) {
  return role === 'admin'
    ? el('span', { class: 'badge accent', text: '管理员' })
    : el('span', { class: 'badge muted', text: '成员' });
}

function loadInvites() {
  return ownerLoad('invitesBody', () => ownerApi('/api/owner/invites'), (wrap, data) => {
    const invites = data.invites || [];
    if (invites.length === 0) {
      wrap.appendChild(emptyState({ icon: 'key', title: '还没有签发过邀请码', line: '点上面的「签发邀请码」拿一个。' }));
      return;
    }
    const rows = invites.map((inv) => {
      const codeCell = el('span', { class: 'row' });
      codeCell.appendChild(el('code', { class: 'inline mono', text: inv.code }));
      const btnCopy = iconBtn('small', 'copy', '复制');
      btnCopy.addEventListener('click', () => copyText(inv.code));
      codeCell.appendChild(btnCopy);
      const ops = el('span');
      if (!inv.usedBy) {
        const btnDel = iconBtn('small danger', 'trash', '删除');
        btnDel.addEventListener('click', () => deleteInviteFlow(inv));
        ops.appendChild(btnDel);
      }
      return [codeCell, inviteRoleBadge(inv.role), fmtTime(inv.createdAt), inv.expiresAt ? fmtTime(inv.expiresAt) : '不过期', inviteStatus(inv), ops];
    });
    wrap.appendChild(makeTable(['邀请码', '类型', '签发时间', '过期时间', '状态', '操作'], rows));
  }, loadInvites);
}

function deleteInviteFlow(inv) {
  showModal({
    title: '删除邀请码',
    body: el('p', { html: '删除后 <code class="inline mono">' + escapeHtml(inv.code) + '</code> 不能再用来注册。' }),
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

// 类型单选高亮：跟「更新与发布」页签选 agent CLI 那套 .agent-pick 同一套交互。
for (const label of document.querySelectorAll('#inviteRolePick label')) {
  const radio = label.querySelector('input');
  radio.addEventListener('change', () => {
    for (const l of document.querySelectorAll('#inviteRolePick label')) l.classList.remove('on');
    if (radio.checked) label.classList.add('on');
  });
}

document.getElementById('btnInviteCreate').addEventListener('click', async () => {
  const btn = document.getElementById('btnInviteCreate');
  const checked = document.querySelector('input[name="inviteRole"]:checked');
  const role = checked ? checked.value : 'member';
  btn.disabled = true;
  try {
    const r = await ownerApi('/api/owner/invites', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ role }),
    });
    const fresh = document.getElementById('inviteFresh');
    fresh.innerHTML = '';
    const card = el('div', { style: 'margin-bottom:12px' });
    const headline = el('div', { class: 'row', style: 'align-items:center' });
    headline.appendChild(el('span', { class: 'check-detail', text: '新邀请码已签发' + (r.expiresAt ? '（有效期至 ' + fmtTime(r.expiresAt) + '）' : '') + '：' }));
    headline.appendChild(inviteRoleBadge(r.role));
    card.appendChild(headline);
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

// ===========================================================================
// 页签：空间 —— 目录（为规模化设计）：搜索/排序 + 密度自适应展示，点一个
// 空间跳到「订阅」页签定位到它的卡片。数据独立拉取（不复用 subs* 缓存），
// 避免耦合到「订阅」页签的加载时序——用户可能先开「空间」再开「订阅」。
// ===========================================================================

let spacesTeamsCache = { teams: [], unassignedUserIds: [] };
let spacesUsersCache = [];
let spacesProvidersCache = [];
let spacesUsageCache = [];
let spacesUsageOk = true;
let spacesSearchQuery = '';
let spacesSortKey = 'name';
let spacesPage = 0;

const SPACES_TOKENS_SINCE_MS = 30 * 24 * 60 * 60 * 1000; // 近 30 天
const SPACES_PAGE_SIZE = 20;

function spacesUserName(id) {
  const u = spacesUsersCache.find((x) => x.id === id);
  return u ? u.name : id;
}

/** 「来源数」只数该空间自有的 provider 行，不含全局共享——否则每张卡都会
    被同一批全局来源撑到同一个数，起不到"一眼看规模差异"的浏览作用。 */
function teamSourceCount(teamId) {
  return spacesProvidersCache.filter((p) => p.teamId === teamId).length;
}

/** 近 30 天 tokens：复用「订阅」页签同一个 dayKeyOffset 助手（函数声明会
    整个脚本范围提升，写在它下面一样能调用）。 */
function teamTokens30(teamId) {
  const row = spacesUsageCache.find((r) => r.teamId === teamId);
  if (!row) return 0;
  const cutoff = dayKeyOffset(-30);
  let sum = 0;
  for (const d of row.daily || []) if (d.date >= cutoff) sum += d.tokens;
  return sum;
}

function loadSpacesDirectory() {
  return ownerLoad(
    'spacesBody',
    async () => {
      const [teamsData, usersData, providersData] = await Promise.all([
        ownerApi('/api/owner/teams'),
        ownerApi('/api/owner/users'),
        ownerApi('/api/owner/providers'),
      ]);
      let usageData = { teams: [] };
      try {
        usageData = await ownerApi('/api/owner/usage/teams?since=' + (Date.now() - SPACES_TOKENS_SINCE_MS));
        spacesUsageOk = true;
      } catch (e) {
        spacesUsageOk = false;
      }
      return { teamsData, usersData, providersData, usageData };
    },
    (wrap, data) => {
      spacesTeamsCache = data.teamsData || { teams: [], unassignedUserIds: [] };
      spacesUsersCache = (data.usersData && data.usersData.users) || [];
      spacesProvidersCache = (data.providersData && data.providersData.providers) || [];
      spacesUsageCache = (data.usageData && data.usageData.teams) || [];
      spacesPage = 0;
      renderSpacesDirectory();
    },
    loadSpacesDirectory,
  );
}

function spacesStatsTiles(team) {
  return tileGrid([
    ['成员', String((team.memberIds || []).length)],
    ['来源', String(teamSourceCount(team.id))],
    ['近 30 天 tokens', spacesUsageOk ? fmtTokens(teamTokens30(team.id)) : '—'],
  ]);
}

/** ≤6 个空间：舒展卡片——负责人 + 成员头像组 + 来源数/用量摘要，整卡可点。 */
function renderSpaceDirCard(team) {
  const card = el('div', { class: 'space-card space-dir-card', tabindex: '0', role: 'button' });
  card.setAttribute('aria-label', '跳到订阅页签查看「' + team.name + '」');
  card.addEventListener('click', () => jumpToSubsTeam(team.id));
  card.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); jumpToSubsTeam(team.id); }
  });

  const head = el('div', { class: 'space-head' });
  head.appendChild(el('div', { class: 'space-title-wrap' }, [el('span', { class: 'space-title', text: team.name })]));
  head.appendChild(el('span', { class: 'dir-chevron', text: '→' }));
  card.appendChild(head);

  card.appendChild(el('div', { class: 'dir-admin-row' }, [
    avatarNode(spacesUserName(team.adminUserId), true),
    el('span', { class: 'org-name', style: 'max-width:none', text: spacesUserName(team.adminUserId) }),
    el('span', { class: 'badge accent', text: '负责人' }),
  ]));

  const members = (team.memberIds || []).filter((id) => id !== team.adminUserId);
  const memberWrap = el('div', { class: 'dir-avatar-group' });
  const shown = members.slice(0, 6);
  for (const uid of shown) memberWrap.appendChild(avatarNode(spacesUserName(uid), false));
  if (members.length > shown.length) {
    const more = el('div', { class: 'avatar dir-avatar-more', text: '+' + (members.length - shown.length) });
    memberWrap.appendChild(more);
  }
  if (members.length === 0) memberWrap.appendChild(el('span', { class: 'tree-empty-hint', text: '暂无其他成员' }));
  card.appendChild(memberWrap);

  card.appendChild(spacesStatsTiles(team));
  return card;
}

/** >6 个空间：紧凑单行——同样几项信息单行化，整行可点。 */
function renderSpaceDirRow(team) {
  const row = el('div', { class: 'dir-row', tabindex: '0', role: 'button' });
  row.setAttribute('aria-label', '跳到订阅页签查看「' + team.name + '」');
  row.addEventListener('click', () => jumpToSubsTeam(team.id));
  row.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); jumpToSubsTeam(team.id); }
  });

  row.appendChild(avatarNode(spacesUserName(team.adminUserId), true));
  row.appendChild(el('div', { class: 'dir-row-main' }, [
    el('span', { class: 'dir-row-name', text: team.name }),
    el('span', { class: 'dir-row-admin', text: '负责人 ' + spacesUserName(team.adminUserId) }),
  ]));
  row.appendChild(el('span', { class: 'dir-row-stat', text: (team.memberIds || []).length + ' 成员' }));
  row.appendChild(el('span', { class: 'dir-row-stat', text: teamSourceCount(team.id) + ' 来源' }));
  row.appendChild(el('span', { class: 'dir-row-stat mono', text: spacesUsageOk ? fmtTokens(teamTokens30(team.id)) + ' tokens/30天' : '—' }));
  row.appendChild(el('span', { class: 'dir-chevron', text: '→' }));
  return row;
}

function renderSpacesList(items) {
  const wrap = el('div', { class: 'dir-list' });
  for (const t of items) wrap.appendChild(renderSpaceDirRow(t));
  return wrap;
}

/**
 * >30 个空间：加分页而不是字母/拼音分组锚。
 *
 * 取舍说明：空间名固定是「<用户名>的空间」，用户名大概率是中文——要做
 * 「拼音分组锚」得把每个汉字转成拼音首字母，这需要一张成千上万字的拼音
 * 映射表，纯前端零依赖内联页面里硬编内置不现实（做不全会比没有更误导：
 * 用户会以为"排在 Z 组"的空间不存在于别的分组）。分页不需要任何语言学
 * 数据、行为可预测，同样解决"超过 30 条不要一次性塞爆 DOM"的问题，
 * 所以这里选分页。真要精确的拼音分组，等以后引入 pinyin-pro 之类的库
 * 再做（那样就不再是"零依赖"了，是另一个决策）。
 */
function renderSpacesPager(items) {
  const totalPages = Math.max(1, Math.ceil(items.length / SPACES_PAGE_SIZE));
  if (spacesPage >= totalPages) spacesPage = totalPages - 1;
  if (spacesPage < 0) spacesPage = 0;
  const start = spacesPage * SPACES_PAGE_SIZE;
  const box = el('div');
  box.appendChild(renderSpacesList(items.slice(start, start + SPACES_PAGE_SIZE)));

  const pager = el('div', { class: 'row', style: 'justify-content:center; align-items:center; margin-top:14px' });
  const btnPrev = el('button', { text: '上一页' });
  btnPrev.disabled = spacesPage === 0;
  btnPrev.addEventListener('click', () => { spacesPage--; renderSpacesDirectory(); });
  const btnNext = el('button', { text: '下一页' });
  btnNext.disabled = spacesPage >= totalPages - 1;
  btnNext.addEventListener('click', () => { spacesPage++; renderSpacesDirectory(); });
  pager.appendChild(btnPrev);
  pager.appendChild(el('span', { class: 'badge muted', text: (spacesPage + 1) + ' / ' + totalPages + ' 页 · 共 ' + items.length + ' 个空间' }));
  pager.appendChild(btnNext);
  box.appendChild(pager);
  return box;
}

/**
 * 密度按「当前筛选后要显示多少条」取舍，而不是服务器上的空间总数：
 * 搜索把 40 个空间收窄到 2 个时，用户看到的应该是宽松卡片而不是仍然按
 * "总共 40 个"套用分页——密度服务于"眼前这屏怎么最好看/好点"，不是
 * 服务于库存规模这件事本身。
 */
function renderSpacesDirectory() {
  const wrap = document.getElementById('spacesBody');
  if (!wrap) return;
  wrap.innerHTML = '';

  const teams = spacesTeamsCache.teams || [];
  if (teams.length === 0) {
    wrap.appendChild(emptyState({
      icon: 'plus',
      title: '还没有任何空间',
      line: '空间由管理员账号自动创建——去「团队」页签签发一枚管理员邀请码，对方注册后会自动长出对应空间。',
      retry: () => activateTab('team'),
      retryLabel: '去团队页签签发',
    }));
    return;
  }

  const q = spacesSearchQuery.trim().toLowerCase();
  const filtered = (q
    ? teams.filter((t) => t.name.toLowerCase().includes(q) || spacesUserName(t.adminUserId).toLowerCase().includes(q))
    : teams.slice()
  ).sort((a, b) => {
    if (spacesSortKey === 'members') return (b.memberIds || []).length - (a.memberIds || []).length;
    if (spacesSortKey === 'tokens') return teamTokens30(b.id) - teamTokens30(a.id);
    return a.name.localeCompare(b.name, 'zh');
  });

  if (filtered.length === 0) {
    wrap.appendChild(emptyState({ icon: 'alert', title: '没有匹配的空间', line: '换个关键词，或者清空搜索框。' }));
    return;
  }

  if (filtered.length > 30) {
    wrap.appendChild(renderSpacesPager(filtered));
  } else if (filtered.length > 6) {
    wrap.appendChild(renderSpacesList(filtered));
  } else {
    const grid = el('div', { class: 'space-grid' });
    for (const t of filtered) grid.appendChild(renderSpaceDirCard(t));
    wrap.appendChild(grid);
  }
}

/** 跳到「订阅」页签，定位并高亮对应空间卡。订阅页那边异步加载，卡片
    在 loadSubsBoard() 渲染完之前不存在，所以短轮询等它出现（上限 3 秒），
    而不是改 loadSubsBoard 的控制流——「订阅」页签的结构和时序都不该动。 */
function jumpToSubsTeam(teamId) {
  activateTab('subs');
  let attemptsLeft = 20;
  const tryScroll = () => {
    const target = document.getElementById('team-card-' + teamId);
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      target.classList.remove('flash-highlight');
      void target.offsetWidth;
      target.classList.add('flash-highlight');
      return;
    }
    attemptsLeft--;
    if (attemptsLeft > 0) setTimeout(tryScroll, 150);
  };
  setTimeout(tryScroll, 60);
}

document.getElementById('spacesSearch').addEventListener('input', (ev) => {
  spacesSearchQuery = ev.target.value;
  spacesPage = 0;
  renderSpacesDirectory();
});
document.getElementById('spacesSort').addEventListener('change', (ev) => {
  spacesSortKey = ev.target.value;
  spacesPage = 0;
  renderSpacesDirectory();
});
document.getElementById('btnSpacesReload').addEventListener('click', () => loadSpacesDirectory());

// ===========================================================================
// 页签：订阅 —— 组织看板：每个团队一张空间卡（管理员→成员的图形化组织树 +
// 该空间可用来源 + 用量热力图），全局共享单独置顶一张，未分配用户垫底一张。
// ===========================================================================
//
// 一次性拉全量数据（团队、用户、全部 provider、主机订阅登录态、近 12 周
// 团队×天用量），下游全部卡片的渲染都直接读这几个缓存、不再分别请求——
// 相比旧版「选中一个分区再各自拉一次」，看板要求同屏显示全部空间，天然
// 只适合一次性拉全量再客户端切片。任何写操作后整体 loadSubsBoard() 重拉，
// 不做局部乐观更新（这几个端点都不慢，没必要为局部更新添复杂度）。

let subsTeamsCache = { teams: [], unassignedUserIds: [] };
let subsUsersCache = [];
let subsProvidersCache = [];
let subsRuntimesCache = [];
let subsUsageCache = [];

const SUBS_HEATMAP_WEEKS = 10; // 用户要求 8-12 周，取中间值
const SUBS_HEATMAP_SINCE_MS = SUBS_HEATMAP_WEEKS * 7 * 24 * 60 * 60 * 1000;

function userName(id) {
  const u = subsUsersCache.find((x) => x.id === id);
  return u ? u.name : id;
}

/** 小表单的一行：label + 控件 + 可选帮助文案，登陆/团队/成员各类弹窗都要用。 */
function fieldWrap(label, node, help) {
  const wrap = el('div', { class: 'field' });
  wrap.appendChild(el('label', { text: label }));
  wrap.appendChild(node);
  if (help) wrap.appendChild(el('div', { class: 'help', text: help }));
  return wrap;
}

/** 本地日历日 key（YYYY-MM-DD），和 usage/store.ts 的 date 字段同一约定
    （服务器所在时区的自然日）——总控与服务端同机运行，时区必然一致。 */
function dayKeyLocal(d) {
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}

function dayKeyOffset(deltaDays) {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + deltaDays);
  return dayKeyLocal(d);
}

/** 姓名首字生成的圆形头像徽章：hue 由姓名哈希决定，同一个人在全站颜色恒定。 */
function avatarNode(name, admin) {
  let hash = 0;
  const s = name || '?';
  for (let i = 0; i < s.length; i++) hash = (hash * 31 + s.charCodeAt(i)) % 360;
  const initial = s.trim().charAt(0).toUpperCase() || '?';
  const node = el('div', { class: 'avatar' + (admin ? ' admin-ring' : ''), style: 'background:hsl(' + hash + ',52%,46%)' });
  node.textContent = initial;
  node.title = name;
  return node;
}

// 用量热力图依赖一个较新的端点（usage/teams），单独 try/catch——万一它
// 404（服务端还没重启到最新代码）或暂时连不上，不该拖垮整块看板：组织树
// 和来源区跟它没有数据依赖，理应正常渲染，只有热力图区域退化成空态。
let subsUsageEndpointOk = true;

function loadSubsBoard() {
  return ownerLoad(
    'subsBoard',
    async () => {
      const [teamsData, usersData, providersData, subsData] = await Promise.all([
        ownerApi('/api/owner/teams'),
        ownerApi('/api/owner/users'),
        ownerApi('/api/owner/providers'),
        ownerApi('/api/owner/subscriptions'),
      ]);
      let usageData = { teams: [] };
      try {
        usageData = await ownerApi('/api/owner/usage/teams?since=' + (Date.now() - SUBS_HEATMAP_SINCE_MS));
        subsUsageEndpointOk = true;
      } catch (e) {
        subsUsageEndpointOk = false;
      }
      return { teamsData, usersData, providersData, subsData, usageData };
    },
    (wrap, data) => {
      subsTeamsCache = data.teamsData || { teams: [], unassignedUserIds: [] };
      subsUsersCache = (data.usersData && data.usersData.users) || [];
      subsProvidersCache = (data.providersData && data.providersData.providers) || [];
      subsRuntimesCache = (data.subsData && data.subsData.runtimes) || [];
      subsUsageCache = (data.usageData && data.usageData.teams) || [];
      renderSubsSummary();
      const grid = el('div', { class: 'space-grid' });
      grid.appendChild(renderGlobalCard());
      for (const team of subsTeamsCache.teams || []) grid.appendChild(renderSpaceCard(team));
      grid.appendChild(renderUnassignedCard());
      wrap.appendChild(grid);
    },
    loadSubsBoard,
  );
}

/** 页头摘要条：N 个空间 · N 名成员 · N 个模型来源 · 近 30 天总 tokens。 */
function renderSubsSummary() {
  const wrap = document.getElementById('subsSummary');
  if (!wrap) return;
  wrap.innerHTML = '';
  const cutoff = dayKeyOffset(-30);
  let tokens30 = 0;
  for (const row of subsUsageCache) for (const d of row.daily || []) if (d.date >= cutoff) tokens30 += d.tokens;
  wrap.appendChild(tileGrid([
    ['空间', String((subsTeamsCache.teams || []).length)],
    ['成员', String(subsUsersCache.length)],
    ['模型来源', String(subsProvidersCache.length)],
    ['近 30 天 tokens', subsUsageEndpointOk ? fmtTokens(tokens30) : '—'],
  ]));
}

// --- 每空间「来源」区：自有 + 全局共享，来源徽章区分，共享行只读 ---

/** kind + enabled + hasApiKey + 来源徽章；自有行带操作，共享行带跳转提示。 */
function renderSourceRow(p, currentTeamId) {
  const row = el('div', { class: 'src-row' });
  const main = el('div', { class: 'src-main' });
  main.appendChild(el('span', { class: 'kind-badge ' + p.kind, text: p.kind === 'subscription' ? '订阅' : 'API' }));
  main.appendChild(el('span', { class: 'src-name', text: p.name }));
  main.appendChild(p.enabled ? el('span', { class: 'badge ok', text: '启用' }) : el('span', { class: 'badge muted', text: '停用' }));
  if (p.kind === 'api') {
    main.appendChild(p.hasApiKey ? el('span', { class: 'badge ok', text: '已配置密钥' }) : el('span', { class: 'badge warn', text: '未配置密钥' }));
  }
  const isShared = !p.teamId;
  const isOwnHere = currentTeamId === null ? isShared : (!isShared && p.teamId === currentTeamId);
  main.appendChild(el('span', { class: 'origin-badge ' + (isOwnHere ? 'own' : 'shared'), text: isOwnHere ? '本空间自有' : '全局共享' }));
  row.appendChild(main);

  if (isOwnHere) {
    const ops = el('div', { class: 'src-ops' });
    if (p.kind === 'api') {
      const btnEdit = iconBtn('small', null, '编辑');
      btnEdit.addEventListener('click', () => editProviderFlow(p));
      ops.appendChild(btnEdit);
      // 「停用/启用」与订阅授权的「取消授权」同族配色：启用中=可停用(危险色)，
      // 已停用=可启用(强调色)——操作语言对齐，用户点的时候不用切换心智模型。
      const btnToggle = iconBtn('small' + (p.enabled ? ' danger' : ' primary'), null, p.enabled ? '停用' : '启用');
      btnToggle.addEventListener('click', () => toggleProviderEnabled(p));
      ops.appendChild(btnToggle);
      const btnDel = iconBtn('small danger', 'trash', '删除');
      btnDel.addEventListener('click', () => deleteProviderFlow(p));
      ops.appendChild(btnDel);
    } else {
      // 订阅型来源本来就是「授权/取消授权」这一对动作，删除即取消授权，
      // 不需要额外的编辑/停用——和旧版订阅授权区行为完全一致。
      const btnCancel = iconBtn('small danger', null, '取消授权');
      btnCancel.addEventListener('click', () => deleteProviderFlow(p));
      ops.appendChild(btnCancel);
    }
    row.appendChild(ops);
  } else {
    const note = el('div', { class: 'src-shared-note' });
    note.appendChild(document.createTextNode('由全局共享分发 · '));
    const link = el('a', { text: '跳到全局共享区' });
    link.addEventListener('click', () => {
      const target = document.querySelector('.space-card.global');
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    note.appendChild(link);
    row.appendChild(note);
  }
  return row;
}

/** teamId=null 表示这是全局共享卡自己的来源区（全部自有，无共享行可看）。 */
function renderSourcesSection(teamId) {
  const wrap = el('div', { class: 'src-section' });
  const ownProviders = subsProvidersCache.filter((p) => (teamId === null ? !p.teamId : p.teamId === teamId));
  const sharedProviders = teamId === null ? [] : subsProvidersCache.filter((p) => !p.teamId);
  const rows = ownProviders.concat(sharedProviders);
  wrap.appendChild(el('h4', { text: '模型来源 · ' + rows.length }));
  if (rows.length === 0) {
    wrap.appendChild(emptyState({
      icon: 'plug2',
      title: teamId === null ? '还没有全局共享来源' : '这个空间还没有任何来源',
      line: '从下面的主机订阅登录态授权，或点「新建 API 配置」。',
    }));
  } else {
    for (const p of rows) wrap.appendChild(renderSourceRow(p, teamId));
  }

  // 主机上探测到、但还没对「当前分区」授权的订阅登录态——独立于上面已授权
  // 的来源列表，是「可以再开一条」的候选，不是已有来源。
  const scopedSubIds = new Set(ownProviders.filter((p) => p.kind === 'subscription').map((p) => p.runtime));
  const authable = subsRuntimesCache.filter((r) => !scopedSubIds.has(r.runtime));
  if (authable.length > 0) {
    const authWrap = el('div', { style: 'margin-top:10px' });
    authWrap.appendChild(el('div', { class: 'tree-group-label', text: '主机订阅登录态' }));
    for (const r of authable) {
      const row = el('div', { class: 'src-row' });
      const main = el('div', { class: 'src-main' }, [
        el('span', { class: 'src-name', text: r.name }),
        r.available
          ? el('span', { class: 'badge ok', text: '主机已登录' })
          : el('span', { class: 'badge warn', text: '未登录' + (r.unavailableReason ? ' · ' + r.unavailableReason : '') }),
      ]);
      row.appendChild(main);
      const btn = iconBtn('small primary', null, teamId === null ? '授权为全局共享' : '授权给本空间');
      btn.disabled = !r.available;
      btn.addEventListener('click', () => authorizeSubscription(r, teamId));
      row.appendChild(btn);
      authWrap.appendChild(row);
    }
    wrap.appendChild(authWrap);
  }

  const btnNewApi = iconBtn('small', 'plus', '新建 API 配置');
  btnNewApi.addEventListener('click', () => createProviderFlow(teamId));
  wrap.appendChild(el('div', { class: 'row', style: 'margin-top:10px' }, [btnNewApi]));
  return wrap;
}

// --- 每空间「用量热力图」区 ---

function renderHeatmapSection(daily, title) {
  const wrap = el('div', { class: 'heat-wrap' });
  wrap.appendChild(el('h4', { text: title || ('近 ' + SUBS_HEATMAP_WEEKS + ' 周用量') }));
  if (!subsUsageEndpointOk) {
    wrap.appendChild(emptyState({
      icon: 'alert', title: '用量数据暂不可用',
      line: '服务端还没升级到带这个统计端点的版本，或者暂时连不上——刷新重试。',
    }));
    return wrap;
  }
  const hasUsage = daily && daily.some((d) => d.tokens);
  if (!hasUsage) {
    wrap.appendChild(emptyState({ icon: 'archive', title: '还没有用量', line: '这个分区还没有产生任何 token 消耗。' }));
    return wrap;
  }
  wrap.appendChild(buildHeatmapGrid(daily));
  return wrap;
}

function buildHeatmapGrid(daily) {
  const dailyMap = new Map(daily.map((d) => [d.date, d]));
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const totalDays = SUBS_HEATMAP_WEEKS * 7;
  const start = new Date(today);
  start.setDate(start.getDate() - (totalDays - 1));
  const startWd = (start.getDay() + 6) % 7; // 0=周一，对齐到整周开头
  start.setDate(start.getDate() - startWd);
  const numCols = Math.ceil((today.getTime() - start.getTime()) / (7 * 86400000)) + 1;

  const maxTokens = Math.max(1, ...daily.map((d) => d.tokens || 0));
  function levelFor(tokens) {
    if (!tokens) return 0;
    const r = tokens / maxTokens;
    if (r > 0.66) return 4;
    if (r > 0.33) return 3;
    if (r > 0.08) return 2;
    return 1;
  }

  const grid = el('div', { class: 'heat-grid' });
  for (let w = 0; w < numCols; w++) {
    const col = el('div', { class: 'heat-col' });
    for (let row = 0; row < 7; row++) {
      const day = new Date(start);
      day.setDate(day.getDate() + w * 7 + row);
      if (day.getTime() > today.getTime()) {
        col.appendChild(el('div', { class: 'heat-cell future' }));
        continue;
      }
      const key = dayKeyLocal(day);
      const rec = dailyMap.get(key);
      const tokens = rec ? rec.tokens : 0;
      const cell = el('div', { class: 'heat-cell l' + levelFor(tokens) });
      const costTxt = rec && rec.costUsd !== null && rec.costUsd !== undefined ? ('$' + rec.costUsd.toFixed(4)) : '订阅型 · 无单价';
      cell.title = key + ' · ' + fmtTokens(tokens) + ' tokens · ' + costTxt;
      col.appendChild(cell);
    }
    grid.appendChild(col);
  }
  return el('div', { class: 'tbl-scroll' }, [grid]);
}

// --- 空间卡：管理员→成员图形化组织树 + 来源区 + 热力图 ---

function renderGlobalCard() {
  const card = el('div', { class: 'space-card global' });
  const head = el('div', { class: 'space-head' });
  head.appendChild(el('div', { class: 'space-title-wrap' }, [
    el('span', { class: 'space-title', text: '全局共享' }),
    el('span', { class: 'badge accent', text: '所有房间可见' }),
  ]));
  card.appendChild(head);
  card.appendChild(el('p', { class: 'desc', style: 'margin:0', text: '不属于任何团队的来源，任何房间都能直接选到；下面每张空间卡里的「全局共享」行都来自这里。' }));
  card.appendChild(renderSourcesSection(null));

  const unassignedUsage = subsUsageCache.find((r) => r.teamId === null);
  card.appendChild(renderHeatmapSection(unassignedUsage ? unassignedUsage.daily : [], '未归属用量（近 ' + SUBS_HEATMAP_WEEKS + ' 周，含全局共享消耗）'));
  return card;
}

function renderSpaceCard(team) {
  // id 锚点供「空间」目录页签跳转定位用（jumpToSubsTeam）——结构本身不动。
  const card = el('div', { class: 'space-card', id: 'team-card-' + team.id });

  const head = el('div', { class: 'space-head' });
  head.appendChild(el('div', { class: 'space-title-wrap' }, [el('span', { class: 'space-title', text: team.name })]));
  const ops = el('div', { class: 'space-ops' });
  const btnAdd = iconBtn('small ghost', 'plus', '成员');
  btnAdd.title = '添加成员';
  btnAdd.addEventListener('click', () => addMemberFlow(team));
  const btnRename = iconBtn('small ghost', null, '改名');
  btnRename.addEventListener('click', () => renameTeamFlow(team));
  const btnDelete = iconBtn('small ghost danger', 'trash', '');
  btnDelete.title = '删除团队';
  btnDelete.addEventListener('click', () => deleteTeamFlow(team));
  ops.appendChild(btnAdd);
  ops.appendChild(btnRename);
  ops.appendChild(btnDelete);
  head.appendChild(ops);
  card.appendChild(head);

  card.appendChild(el('div', { class: 'space-meta' }, [
    el('span', { text: (team.memberIds || []).length + ' 名成员' }),
    el('span', { text: '建于 ' + fmtTime(team.createdAt) }),
  ]));

  // 组织树：负责人头像居中在上，一根竖线接到横线，横线下每个成员各自
  // 再接一小段竖线——一眼看出「谁带着谁」，不用读文字。
  const tree = el('div', { class: 'org-tree' });
  tree.appendChild(el('div', { class: 'org-admin' }, [
    avatarNode(userName(team.adminUserId), true),
    el('div', { class: 'org-name', text: userName(team.adminUserId) }),
    el('span', { class: 'badge accent', text: '负责人' }),
  ]));
  tree.appendChild(el('div', { class: 'org-stem' }));

  const membersRow = el('div', { class: 'org-members' });
  const otherMembers = (team.memberIds || []).filter((id) => id !== team.adminUserId);
  if (otherMembers.length === 0) {
    membersRow.appendChild(el('span', { class: 'tree-empty-hint', style: 'align-self:center', text: '还没有其他成员' }));
  }
  for (const uid of otherMembers) {
    const chip = el('div', { class: 'chip org-member' });
    chip.appendChild(avatarNode(userName(uid), false));
    chip.appendChild(el('div', { class: 'org-name', text: userName(uid) }));
    const rm = el('span', { class: 'remove-x', text: '×' });
    rm.title = '移出团队';
    rm.addEventListener('click', () => removeMemberFlow(team, uid));
    chip.appendChild(rm);
    membersRow.appendChild(chip);
  }
  const addChip = el('button', { class: 'space-add-chip', type: 'button', title: '添加成员' });
  addChip.textContent = '+';
  addChip.addEventListener('click', () => addMemberFlow(team));
  membersRow.appendChild(addChip);
  tree.appendChild(membersRow);
  card.appendChild(tree);

  card.appendChild(renderSourcesSection(team.id));

  const usageRow = subsUsageCache.find((r) => r.teamId === team.id);
  card.appendChild(renderHeatmapSection(usageRow ? usageRow.daily : []));

  return card;
}

function renderUnassignedCard() {
  const card = el('div', { class: 'space-card unassigned' });
  const unassigned = subsTeamsCache.unassignedUserIds || [];
  card.appendChild(el('div', { class: 'space-head' }, [
    el('div', { class: 'space-title-wrap' }, [
      el('span', { class: 'space-title', text: '未分配' }),
      el('span', { class: 'badge muted', text: unassigned.length + ' 人' }),
    ]),
  ]));
  card.appendChild(el('p', { class: 'desc', style: 'margin:0', text: '还没有加入任何空间的账号——不属于任何团队，也就看不到团队自有的来源，只能用全局共享。' }));
  if (unassigned.length === 0) {
    card.appendChild(el('div', { class: 'tree-empty-hint', text: '所有账号都已经归属某个团队' }));
  } else {
    const row = el('div', { class: 'row', style: 'gap:14px' });
    for (const uid of unassigned) {
      const chip = el('div', { class: 'chip' });
      chip.appendChild(avatarNode(userName(uid), false));
      chip.appendChild(el('div', { class: 'org-name', text: userName(uid) }));
      row.appendChild(chip);
    }
    card.appendChild(row);
  }
  return card;
}

// --- 团队 CRUD ---

function createTeamFlow() {
  const admins = subsUsersCache.filter((u) => u.isAdmin);
  const nameInput = el('input', { type: 'text', placeholder: '团队名称', autocomplete: 'off' });
  const adminSelect = el('select');
  for (const a of admins) adminSelect.appendChild(el('option', { value: a.id, text: a.name }));
  const body = el('div');
  body.appendChild(fieldWrap('名称', nameInput));
  body.appendChild(fieldWrap(
    '负责人（须是管理员账号）',
    adminSelect,
    admins.length === 0 ? '当前服务器上没有任何管理员账号，先在「团队」页签把一个成员设为管理员。' : '',
  ));
  showModal({
    title: '新建团队',
    body,
    actions: [
      { label: '取消' },
      {
        label: '创建', className: 'primary', disabled: admins.length === 0,
        onClick: async () => {
          const name = nameInput.value.trim();
          if (!name) { toast('名称不能为空'); return false; }
          try {
            await ownerApi('/api/owner/teams', {
              method: 'POST', headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ name, adminUserId: adminSelect.value }),
            });
            toast('已创建团队「' + name + '」');
            loadSubsBoard();
          } catch (e) {
            toast(e && e.notReady ? '服务端未就绪，无法创建' : '创建失败：' + e.message);
            return false;
          }
        },
      },
    ],
  });
  nameInput.focus();
}

function renameTeamFlow(team) {
  const nameInput = el('input', { type: 'text', value: team.name });
  showModal({
    title: '重命名团队',
    body: fieldWrap('名称', nameInput),
    actions: [
      { label: '取消' },
      {
        label: '保存', className: 'primary',
        onClick: async () => {
          const name = nameInput.value.trim();
          if (!name) { toast('名称不能为空'); return false; }
          try {
            await ownerApi('/api/owner/teams/' + encodeURIComponent(team.id), {
              method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }),
            });
            toast('已重命名');
            loadSubsBoard();
          } catch (e) {
            toast(e && e.notReady ? '服务端未就绪，无法保存' : '保存失败：' + e.message);
            return false;
          }
        },
      },
    ],
  });
  nameInput.focus();
  nameInput.select();
}

function deleteTeamFlow(team) {
  const info = el('div');
  info.appendChild(el('p', { text: '删除团队「' + team.name + '」是不可逆操作：' }));
  info.appendChild(el('p', { text: '· 该团队作用域下的订阅授权与 API 配置行会一并删除（绝不会升格为全局共享）。' }));
  info.appendChild(el('p', { text: '· 归属这个团队的房间会清空团队归属；不删除房间、不删除消息。' }));
  info.appendChild(el('p', { html: '输入团队名 <b>' + escapeHtml(team.name) + '</b> 以确认：' }));
  const input = el('input', { type: 'text', placeholder: team.name, autocomplete: 'off' });
  info.appendChild(input);
  const m = showModal({
    title: '删除团队：' + team.name,
    body: info,
    actions: [
      { label: '取消' },
      {
        label: '删除', className: 'danger', id: 'btnConfirmDeleteTeam', disabled: true,
        onClick: async () => {
          try {
            await ownerApi('/api/owner/teams/' + encodeURIComponent(team.id), { method: 'DELETE' });
            toast('已删除团队「' + team.name + '」');
            loadSubsBoard();
          } catch (e) {
            toast(e && e.notReady ? '服务端未就绪，无法删除' : '删除失败：' + e.message);
            return false;
          }
        },
      },
    ],
  });
  input.addEventListener('input', () => {
    const btn = m.actions.querySelector('#btnConfirmDeleteTeam');
    if (btn) btn.disabled = input.value.trim() !== team.name;
  });
  input.focus();
}

function addMemberFlow(team) {
  const candidates = subsUsersCache.filter((u) => !(team.memberIds || []).includes(u.id));
  if (candidates.length === 0) {
    showModal({ title: '添加成员：' + team.name, body: el('p', { text: '所有账号都已经在这个团队里了。' }), actions: [{ label: '关闭' }] });
    return;
  }
  const select = el('select');
  for (const u of candidates) select.appendChild(el('option', { value: u.id, text: u.name }));
  showModal({
    title: '添加成员：' + team.name,
    body: fieldWrap('选择成员', select),
    actions: [
      { label: '取消' },
      {
        label: '添加', className: 'primary',
        onClick: async () => {
          try {
            await ownerApi('/api/owner/teams/' + encodeURIComponent(team.id) + '/members', {
              method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ userId: select.value }),
            });
            toast('已添加成员');
            loadSubsBoard();
          } catch (e) {
            toast(e && e.notReady ? '服务端未就绪，无法添加' : '添加失败：' + e.message);
            return false;
          }
        },
      },
    ],
  });
}

function removeMemberFlow(team, userId) {
  const name = userName(userId);
  showModal({
    title: '移出成员',
    body: el('p', { text: '将「' + name + '」移出团队「' + team.name + '」——只解除归属关系，不删除账号本身。' }),
    actions: [
      { label: '取消' },
      {
        label: '移出', className: 'danger',
        onClick: async () => {
          try {
            await ownerApi('/api/owner/teams/' + encodeURIComponent(team.id) + '/members/' + encodeURIComponent(userId), { method: 'DELETE' });
            toast('已移出「' + name + '」');
            loadSubsBoard();
          } catch (e) {
            toast(e && e.notReady ? '服务端未就绪，无法移出' : '移出失败：' + e.message);
            return false;
          }
        },
      },
    ],
  });
}

document.getElementById('btnTeamCreate').addEventListener('click', () => createTeamFlow());
document.getElementById('btnSubsReload').addEventListener('click', () => loadSubsBoard());

// --- 订阅授权：把主机登录态挂给某个分区（teamId=null 表示全局共享）---

async function authorizeSubscription(r, teamId) {
  try {
    const body = { name: r.name, kind: 'subscription', runtime: r.runtime };
    if (teamId !== null) body.teamId = teamId;
    await ownerApi('/api/owner/providers', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    toast('已授权');
    loadSubsBoard();
  } catch (e) {
    toast(e && e.notReady ? '服务端未就绪，无法操作' : '操作失败：' + e.message);
  }
}

// --- API 配置 CRUD（「归属空间」字段承担了旧版「迁移作用域」下拉的能力，
// 新建/编辑同一张表单都带，创建时预填当前卡片的分区，可以在弹窗里改）---

function providerFormFields(existing, defaultTeamId) {
  const isEdit = !!existing;
  const nameInput = el('input', { type: 'text', value: existing ? existing.name : '' });
  const scopeSelect = el('select');
  scopeSelect.appendChild(el('option', { value: '', text: '全局共享' }));
  for (const t of subsTeamsCache.teams || []) scopeSelect.appendChild(el('option', { value: t.id, text: t.name }));
  scopeSelect.value = existing ? (existing.teamId || '') : (defaultTeamId || '');
  const wireSelect = el('select', {}, [
    el('option', { value: 'anthropic', text: 'anthropic' }),
    el('option', { value: 'openai', text: 'openai' }),
  ]);
  wireSelect.value = (existing && existing.wire) || 'anthropic';
  const baseUrlInput = el('input', { type: 'text', value: (existing && existing.baseUrl) || '', placeholder: '留空 = 官方默认地址' });
  const apiKeyInput = el('input', { type: 'password', placeholder: isEdit ? '留空 = 不改' : 'API key', autocomplete: 'off' });
  const modelsInput = el('input', {
    type: 'text',
    value: ((existing && existing.models) || []).join(', '),
    placeholder: '逗号分隔，例如 claude-sonnet-4-5, claude-opus-4',
  });
  const body = el('div');
  body.appendChild(fieldWrap('名称', nameInput));
  body.appendChild(fieldWrap('归属空间', scopeSelect, '全局共享 = 所有房间可见；选某个团队 = 只有归属它的房间可见。'));
  body.appendChild(fieldWrap('wire', wireSelect));
  body.appendChild(fieldWrap('baseUrl（可空）', baseUrlInput));
  body.appendChild(fieldWrap('API key', apiKeyInput, isEdit ? '出于安全考虑，已保存的 key 永不回显；留空表示不修改。' : ''));
  body.appendChild(fieldWrap('模型列表', modelsInput));
  return { body, nameInput, wireSelect, baseUrlInput, apiKeyInput, modelsInput, scopeSelect };
}

function createProviderFlow(defaultTeamId) {
  const form = providerFormFields(null, defaultTeamId);
  showModal({
    title: '新建 API 配置',
    wide: true,
    body: form.body,
    actions: [
      { label: '取消' },
      {
        label: '创建', className: 'primary',
        onClick: async () => {
          const name = form.nameInput.value.trim();
          if (!name) { toast('名称不能为空'); return false; }
          const models = form.modelsInput.value.split(',').map((s) => s.trim()).filter(Boolean);
          const payload = {
            name, kind: 'api', wire: form.wireSelect.value,
            baseUrl: form.baseUrlInput.value.trim(),
            apiKey: form.apiKeyInput.value.trim(),
            models,
          };
          if (form.scopeSelect.value) payload.teamId = form.scopeSelect.value;
          try {
            await ownerApi('/api/owner/providers', {
              method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
            });
            toast('已创建');
            loadSubsBoard();
          } catch (e) {
            toast(e && e.notReady ? '服务端未就绪，无法创建' : '创建失败：' + e.message);
            return false;
          }
        },
      },
    ],
  });
}

function editProviderFlow(p) {
  const form = providerFormFields(p);
  showModal({
    title: '编辑：' + p.name,
    wide: true,
    body: form.body,
    actions: [
      { label: '取消' },
      {
        label: '保存', className: 'primary',
        onClick: async () => {
          const name = form.nameInput.value.trim();
          if (!name) { toast('名称不能为空'); return false; }
          const models = form.modelsInput.value.split(',').map((s) => s.trim()).filter(Boolean);
          const payload = {
            name, wire: form.wireSelect.value, baseUrl: form.baseUrlInput.value.trim(), models,
            teamId: form.scopeSelect.value || null,
          };
          const key = form.apiKeyInput.value.trim();
          if (key) payload.apiKey = key;
          try {
            await ownerApi('/api/owner/providers/' + encodeURIComponent(p.id), {
              method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
            });
            toast('已保存');
            loadSubsBoard();
          } catch (e) {
            toast(e && e.notReady ? '服务端未就绪，无法保存' : '保存失败：' + e.message);
            return false;
          }
        },
      },
    ],
  });
}

function toggleProviderEnabled(p) {
  ownerApi('/api/owner/providers/' + encodeURIComponent(p.id), {
    method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled: !p.enabled }),
  }).then(() => {
    toast(p.enabled ? '已停用' : '已启用');
    loadSubsBoard();
  }).catch((e) => toast(e && e.notReady ? '服务端未就绪，无法操作' : '操作失败：' + e.message));
}

/** kind='subscription' 时这其实是「取消授权」——同一个 DELETE，文案跟着 kind 走。 */
function deleteProviderFlow(p) {
  const isSub = p.kind === 'subscription';
  showModal({
    title: (isSub ? '取消授权：' : '删除：') + p.name,
    body: el('p', {
      text: isSub
        ? '取消后这条订阅登录态不再对这个分区可用，钉选它的房间/agent 会回落默认来源。'
        : '删除后该 API 配置立即失效，钉选它的房间/agent 会回落默认来源。',
    }),
    actions: [
      { label: '取消' },
      {
        label: isSub ? '取消授权' : '删除', className: 'danger',
        onClick: async () => {
          try {
            await ownerApi('/api/owner/providers/' + encodeURIComponent(p.id), { method: 'DELETE' });
            toast(isSub ? '已取消授权' : '已删除');
            loadSubsBoard();
          } catch (e) {
            toast(e && e.notReady ? '服务端未就绪，无法操作' : '操作失败：' + e.message);
            return false;
          }
        },
      },
    ],
  });
}

// ===========================================================================
// 页签 ⑤：能力库
// ===========================================================================

function originBadge(pack) {
  const origin = pack.origin || (pack.isBuiltin ? 'builtin' : 'team');
  const label = origin === 'builtin' ? '内置' : origin === 'official' ? '官方' : '团队';
  return el('span', { class: 'origin-badge ' + origin, text: label });
}

function libraryDeleteBtn(kind, pack) {
  const btn = iconBtn('small danger', 'trash', '删除');
  btn.addEventListener('click', () => {
    showModal({
      title: '删除' + (kind === 'skills' ? ' Skill' : ' MCP') + '：' + pack.name,
      body: el('p', { text: '已在各群启用的这个包不会被追溯移除，但新群不再能看到它。' }),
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

    wrap.appendChild(el('h3', { text: 'Skills', style: 'margin-top:0' }));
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

    wrap.appendChild(el('h3', { text: 'MCP' }));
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

// ===========================================================================
// 版本门禁（并入「更新与发布」的高级折叠区，不再是独立页签）
// ===========================================================================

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

// ===========================================================================
// 公告（同上，并入高级折叠区）
// ===========================================================================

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
      const btnDel = iconBtn('small danger', 'trash', '删除');
      btnDel.addEventListener('click', () => {
        showModal({
          title: '删除公告',
          body: el('p', { text: '「' + (a.text.length > 60 ? a.text.slice(0, 60) + '…' : a.text) + '」' }),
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
  showModal({
    title: '发布公告',
    body: [
      el('p', { text: '所有登录用户会立刻看到站点横幅。' }),
      el('p', { text: '「' + (text.length > 60 ? text.slice(0, 60) + '…' : text) + '」' }),
    ],
    actions: [
      { label: '取消' },
      {
        label: '确认发布', className: 'primary',
        onClick: async () => {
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
        },
      },
    ],
  });
});

document.getElementById('btnAnnReload').addEventListener('click', () => loadAnnouncements());

// 高级折叠区第一次展开时才去拉版本策略和公告 —— 收起状态下不打扰服务端。
let advLoaded = false;
document.getElementById('releaseAdv').addEventListener('toggle', function () {
  if (this.open && !advLoaded) { advLoaded = true; loadVersions(); loadAnnouncements(); }
});

// ===========================================================================
// 页签 ④：数据 —— 备份 + 打包迁移 + 用量
// ===========================================================================

function loadBackups() {
  return ownerLoad('backupsBody', () => ownerApi('/api/owner/backups'), (wrap, data) => {
    const backups = data.backups || [];
    if (backups.length === 0) {
      wrap.appendChild(emptyState({ icon: 'archive', title: '还没有备份', line: '点「新建备份」创建第一个。' }));
      return;
    }
    const rows = backups.map((b) => {
      const ops = el('span', { class: 'row' });
      const btnDl = iconBtn('small', 'download', '下载');
      btnDl.addEventListener('click', () => {
        window.open('/api/owner/backups/' + encodeURIComponent(b.id) + '/download', '_blank');
      });
      const btnRestore = iconBtn('small danger', 'refresh', '恢复');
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
  info.appendChild(el('p', { text: '用 ' + fmtTime(b.createdAt) + ' 的备份覆盖当前数据库与工作区，之后产生的数据全部丢失，不可撤销。' }));
  info.appendChild(el('p', { html: '输入 <b>RESTORE</b> 以确认：' }));
  const input = el('input', { type: 'text', placeholder: 'RESTORE', autocomplete: 'off' });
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
  const orig = btn.textContent;
  btn.textContent = '备份中…';
  try {
    await ownerApi('/api/owner/backups', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    toast('备份完成');
    loadBackups();
  } catch (e) {
    toast(e && e.notReady ? '服务端未就绪，无法备份' : '备份失败：' + e.message);
  } finally {
    btn.disabled = false;
    btn.textContent = orig;
  }
});

document.getElementById('btnBackupsReload').addEventListener('click', () => loadBackups());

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

function loadUsage() {
  const since = Date.now() - 30 * 24 * 60 * 60 * 1000;
  return ownerLoad('usageBody', () => ownerApi('/api/owner/usage?since=' + since), (wrap, data) => {
    const s = data.summary;
    if (!s || !s.total) {
      wrap.appendChild(el('div', { class: 'check-detail', text: '暂无用量数据。' }));
      return;
    }
    const u = s.total.usage || {};
    wrap.appendChild(tileGrid([
      ['任务数', String(s.total.taskCount ?? '—')],
      ['输入 tokens', fmtTokens(u.inputTokens)],
      ['输出 tokens', fmtTokens(u.outputTokens)],
      ['缓存命中 tokens', fmtTokens(u.cachedInputTokens)],
      ['费用 (USD)', (s.total.costEstimated ? '≈ ' : '') + '$' + Number(s.total.costUsd || 0).toFixed(2)],
    ]));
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
      section.appendChild(el('h3', { text: '按供应商' }));
      section.appendChild(makeTable(['Provider', '任务数', '输入', '输出', '缓存命中', '费用'], rows));
      wrap.appendChild(section);
    }
  }, loadUsage);
}

document.getElementById('btnUsageReload').addEventListener('click', () => loadUsage());

// ===========================================================================
// 页签 ①（下半）：运行状况 —— 原「健康」页签
// ===========================================================================

function loadHealth() {
  return ownerLoad('healthBody', () => ownerApi('/api/owner/health'), (wrap, h) => {
    const stamp = document.getElementById('healthStamp');
    stamp.hidden = false;
    stamp.textContent = '更新于 ' + fmtTime(Date.now());
    const srv = h.server || {};
    const uptimeMs = srv.uptimeMs ?? (srv.uptimeSec !== undefined ? srv.uptimeSec * 1000 : (srv.startedAt ? Date.now() - srv.startedAt : undefined));
    const pairs = [
      ['运行时长 (uptime)', fmtDuration(uptimeMs)],
      ['数据库大小', fmtBytes(h.dbSizeBytes)],
      ['工作区大小', fmtBytes(h.workspacesSizeBytes)],
      ['磁盘剩余', fmtBytes(h.diskFreeBytes)],
    ];
    if (srv.version) pairs.push(['服务端版本', srv.version]);
    wrap.appendChild(tileGrid(pairs));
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
}

document.getElementById('btnHealthReload').addEventListener('click', () => loadHealth());

// ===========================================================================
// 页签 ③：更新与发布
//
// 这一页的全部意义在一句话上：**发布是唯一的推送开关**。
// ①（交给 AI 改）和 ②（构建测试版本）都只在本机发生，用户端毫不知情；
// 只有 ④ 的「确认发布」会去改 version-policy 的 latestVersions —— 那一刻起
// 客户端才会看到更新提示。所以 ④ 的按钮全部是武装式的，① ② 的不是。
// ===========================================================================

let releaseState = null;
let agentClis = [];

function loadRelease() {
  return Promise.all([loadReleaseState(), loadAgentClis()]);
}

// --- ①：agent CLI 探测与派活 ---

function renderAgentClis(data) {
  agentClis = data.agents || [];
  const wrap = document.getElementById('agentClis');
  wrap.innerHTML = '';
  const available = agentClis.filter((a) => a.available);

  if (available.length === 0) {
    const box = emptyState({
      icon: 'alert',
      title: '本机没有检测到可用的 agent',
      line: '装一个终端 CLI 或图形应用就能用这一页派活，装完点「重新检测」。',
      retry: () => loadAgentClis(),
      retryLabel: '重新检测',
    });
    for (const a of agentClis) {
      const hint = a.install || ('未安装 ' + a.label);
      box.insertBefore(el('div', { class: 'check-fix', text: a.label + '：' + hint, style: 'text-align:left; width:100%' }), box.lastChild);
    }
    wrap.appendChild(box);
    document.getElementById('btnAgentDispatch').disabled = true;
    return;
  }

  document.getElementById('btnAgentDispatch').disabled = false;
  // 上次选过的优先；否则第一个可用的（列表本身就是 CLI 在前、图形端在后）。
  const preferred = available.some((a) => a.id === data.lastChoice) ? data.lastChoice : available[0].id;

  // 同一个单选，按 kind 分两小组渲染，组标题只在该组有条目时才出现。
  const groups = [
    { kind: 'cli', title: '终端 CLI' },
    { kind: 'app', title: '图形应用' },
  ];
  for (const group of groups) {
    const items = agentClis.filter((a) => a.kind === group.kind);
    if (items.length === 0) continue;
    wrap.appendChild(el('div', { class: 'agent-group-label', text: group.title }));
    const pick = el('div', { class: 'agent-pick' });
    for (const a of items) {
      const label = el('label', { class: a.available ? (a.id === preferred ? 'on' : '') : 'off' });
      const radio = el('input', { type: 'radio', name: 'agentCli', value: a.id });
      if (!a.available) radio.disabled = true;
      if (a.id === preferred) radio.checked = true;
      radio.addEventListener('change', () => {
        // 两个小组共用一个 name="agentCli"，取消高亮要跨组扫，不能只扫这一个 pick。
        for (const l of wrap.querySelectorAll('.agent-pick label')) l.classList.remove('on');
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
  }
  const reload = iconBtn('small', 'refresh', '重新检测');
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
    let succeeded = false;
    if (!r.ok) {
      lines.push('派活失败：' + (r.error || '未知错误'));
    } else if (r.appLabel !== undefined) {
      // kind === 'app'：launchApp() 的返回形状，无论成败都带 appLabel/appPath。
      lines.push('开场白已写入：' + r.briefFile + '（' + r.promptBytes + ' 字节）');
      if (r.dryRun) {
        lines.push(r.hint || '【预演】不会真的写剪贴板或打开应用。');
        succeeded = true;
      } else if (r.launched === 'app') {
        lines.push('提示词已写入剪贴板，已打开 ' + r.appLabel + '——在输入框 ⌘V 粘贴后发送即可。');
        succeeded = true;
      } else {
        lines.push(r.hint || ('打开 ' + r.appLabel + ' 失败。'));
      }
    } else {
      lines.push('开场白已写入：' + r.briefFile + '（' + r.promptBytes + ' 字节）');
      lines.push('终端里执行的命令：');
      lines.push('  ' + r.shellCommand);
      if (r.dryRun) { lines.push('【预演】没有真的打开终端。要真开，取消勾选「只生成命令」再点一次。'); succeeded = true; }
      else if (r.degraded) lines.push(r.hint);
      else if (r.launched) { lines.push('已打开终端窗口 —— 去那边看 agent 干活。'); succeeded = true; }
      else lines.push(r.hint || '没能打开终端 —— 用「复制开场白」自己跑。');
      if (r.command) lines.push('（实际调用：' + r.command + '）');
    }
    out.textContent = lines.join('\\n');
    out.scrollTop = 0;
    toast(succeeded ? (dryRun ? '已生成命令（预演）' : '已派活') : '派活失败');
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

// --- 顶部：当前运行模式 ---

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
      ' 上跑的是 tsx watch / vite dev。发布流程作用于「生产实例」，不会重启你的 dev 进程。',
    ));
  } else {
    notice.classList.add('hidden');
  }
}

// --- 工作树状态 ---
//
// 展示是只读的（clean / 脏文件清单），控制台自己绝不自动 commit / checkout
// ——但脏的时候提供一个「一键提交全部改动」按钮，这是用户在界面上亲手点
// 出来的动作，不是自动化，跟"不自动动别人半成品"的红线不冲突；确认弹窗
// 会把"并行施工的 agent 半成品也会被一并提交"这句话说在前面。

function renderWorktreeStatus(state) {
  const wrap = document.getElementById('worktreeStatus');
  if (!wrap) return;
  wrap.innerHTML = '';
  const git = state.git || {};
  if (!git.available) {
    wrap.appendChild(el('div', { class: 'desc', text: '这里不是 git 仓库，或者 git 不可用。' }));
    return;
  }
  if (!git.dirty) {
    const line = el('div', { class: 'statrow' });
    line.appendChild(el('span', { class: 'dot ok' }));
    line.appendChild(document.createTextNode('干净 —— 工作树和 HEAD（' + (git.commit || '—') + '）一致。'));
    wrap.appendChild(line);
    return;
  }
  const line = el('div', { class: 'statrow' });
  line.appendChild(el('span', { class: 'dot warn' }));
  const files = Array.isArray(git.dirtyFiles) ? git.dirtyFiles : [];
  line.appendChild(document.createTextNode('有未提交改动（' + files.length + (files.length >= 20 ? '+' : '') + ' 个文件）：'));
  wrap.appendChild(line);
  const list = el('pre', { class: 'log', style: 'margin-top:8px' });
  list.textContent = files.length ? files.join('\\n') : '（git status --porcelain 没有返回具体文件，只知道 dirty）';
  wrap.appendChild(list);
  const btnCommit = el('button', { class: 'primary', style: 'margin-top:10px', text: '一键提交全部改动' });
  btnCommit.addEventListener('click', () => commitAllFlow(files));
  wrap.appendChild(btnCommit);
}

/** 「一键提交全部改动」的确认弹窗：git add -A && git commit。 */
function commitAllFlow(files) {
  const body = el('div');
  body.appendChild(el('p', {
    text: '会执行 git add -A && git commit，把工作树里全部未提交的改动打成一个提交' +
      '（下面这份清单可能因为界面截断不全，实际提交时会重新统计准确的文件数）。',
  }));
  const warn = el('div', { class: 'danger-note' });
  warn.appendChild(el('b', { text: '如果有别的 agent 正在并行施工、留了半成品文件在这里，也会被一并提交进去。' }));
  warn.appendChild(el('div', { text: '提交前确认一下这份清单里没有不该现在提交的东西。' }));
  body.appendChild(warn);
  const list = el('pre', { class: 'log', style: 'margin-top:10px' });
  list.textContent = files.length ? files.join('\\n') : '（未取到具体文件清单）';
  body.appendChild(list);
  const field = el('div', { class: 'field', style: 'margin-top:10px' });
  field.appendChild(el('label', { text: '提交说明' }));
  const input = el('textarea', { style: 'min-height:60px' });
  input.value = 'chore: 总控台一键提交未跟踪改动';
  field.appendChild(input);
  body.appendChild(field);

  showModal({
    title: '一键提交全部改动',
    body,
    actions: [
      { label: '取消' },
      {
        label: '提交', className: 'primary',
        onClick: async () => {
          try {
            const r = await api('/api/worktree/commit', {
              method: 'POST', headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ message: input.value }),
            });
            if (r.ok) toast('已提交 ' + r.commit + '（' + r.filesCount + ' 个文件）');
            else toast(r.error || '提交失败');
            loadReleaseState();
          } catch (e) {
            toast('提交失败：' + e.message);
          }
        },
      },
    ],
  });
}

document.getElementById('btnRefreshWorktree').addEventListener('click', () => loadReleaseState());

// --- ②：构建测试版本 + 候选列表 ---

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
  span.appendChild(el('b', { class: 'mono', text: c.id.replace('cand-', '') }));
  if (c.published) span.appendChild(el('span', { class: 'badge ok', text: '已发布 v' + c.publishedVersion, style: 'margin-left:6px' }));
  if (c.dirty) {
    // 未知脏源（并行 agent 的半成品等）不自动处理，但要可见：hover 这个
    // 徽章就能看到构建那一刻 git status --porcelain 的原始清单，用户一眼
    // 知道该找谁收拾，而不是只看到一个 dirty:true。
    const files = Array.isArray(c.dirtyFiles) && c.dirtyFiles.length
      ? c.dirtyFiles.join('\\n')
      : '这条候选版本记录里没有存文件清单（旧版本控制台构建的）';
    span.appendChild(el('span', { class: 'badge warn', text: '工作树脏', title: files, style: 'margin-left:6px; cursor: help' }));
  }
  if (c.builtDesktop) span.appendChild(el('span', { class: 'badge muted', text: '.app', style: 'margin-left:6px' }));
  return span;
}

function renderCandidates(state) {
  const wrap = document.getElementById('candidatesBody');
  wrap.innerHTML = '';
  const list = state.candidates || [];
  if (list.length === 0) {
    wrap.appendChild(emptyState({ icon: 'plus', title: '还没有候选版本', line: '改完代码点上面的「构建测试版本」。' }));
    return;
  }
  const preview = state.preview || {};
  const newestId = list[0].id;
  // 「历史与回滚」里排第一的已发布记录，就是当前 version-policy latestVersions
  // 指着的那次发布——回滚指引会用到它，删除前要格外提醒一句。
  const currentPublishedId = (state.published && state.published[0]) ? state.published[0].id : null;
  const rows = list.map((c) => {
    const ops = el('span', { class: 'row' });

    const isPreviewing = preview.alive && preview.candidateId === c.id;
    const btnPreview = iconBtn('small' + (isPreviewing ? ' danger' : ''), isPreviewing ? 'stop' : 'play', isPreviewing ? '停止测试版' : '打开测试版');
    // apps/web/dist 只有一份：后一次构建会盖掉前一次。所以只有最新的候选
    // 版本能被"打开" —— 老的要看，得按⑤的回滚指引 checkout 回去重建。
    if (!isPreviewing && c.id !== newestId) {
      btnPreview.disabled = true;
      btnPreview.title = 'apps/web/dist 已被更新的构建覆盖 —— 要看这个版本，按「历史与回滚」里的指引 checkout 回去重新构建。';
    }
    btnPreview.addEventListener('click', () => (isPreviewing ? stopPreviewInstance(btnPreview) : startPreviewInstance(c, btnPreview)));
    ops.appendChild(btnPreview);

    const btnPublish = iconBtn('small primary', 'upload', '发布这个版本');
    btnPublish.addEventListener('click', () => publishFlow(c));
    ops.appendChild(btnPublish);

    const btnDelete = iconBtn('small danger', 'trash', '删除');
    btnDelete.addEventListener('click', () => deleteCandidateFlow(c, c.id === currentPublishedId));
    ops.appendChild(btnDelete);

    return [candidateLabel(c), fmtTime(c.createdAt), el('code', { class: 'inline mono', text: c.gitCommit || '—' }), c.gitSubject || '—', ops];
  });
  wrap.appendChild(makeTable(['候选版本', '构建时间', 'commit', '提交说明', '操作'], rows));

  if (preview.alive && preview.port) {
    const line = el('div', { class: 'statrow', style: 'margin-top:10px' });
    line.appendChild(el('span', { class: 'dot ok' }));
    line.appendChild(document.createTextNode('测试版运行中（pid ' + preview.pid + '）：'));
    const url = 'http://127.0.0.1:' + preview.port + '/';
    line.appendChild(el('a', { class: 'link', href: url, target: '_blank', text: url }));
    wrap.appendChild(line);
    wrap.appendChild(el('div', {
      class: 'check-detail',
      text: '独立端口、独立 pid、独立日志，与生产实例互不影响；API 走同一个生产服务端，所以看到的是真实数据。',
    }));
  }
}

/**
 * 删除一条候选版本记录。未发布的直接删；已发布的也能删，但要说清楚：删的
 * 只是总控台里的这条历史记录，不影响已经发布出去的版本策略和线上用户端
 * ——不会把谁"降级"，也不会撤回已经发出的更新提示。
 * isCurrentPublished：这条是不是当前 version-policy 指着的那次发布，是的
 * 话「⑤ 历史与回滚」的回滚指引会用到它，多一句强提示。
 */
function deleteCandidateFlow(c, isCurrentPublished) {
  const body = el('div');
  if (c.published) {
    body.appendChild(el('p', {
      text: '这是一条已发布记录（v' + c.publishedVersion + '）。删除只会去掉总控台里的这条历史记录，' +
        '不影响已经生效的版本策略，也不会给线上用户端撤回更新提示、不会把谁"降级"。',
    }));
    if (isCurrentPublished) {
      const warn = el('div', { class: 'danger-note' });
      warn.appendChild(el('b', { text: '这条正是当前版本策略（latestVersions）指着的那次发布。' }));
      warn.appendChild(el('div', { text: '「⑤ 历史与回滚」的回滚指引要用它记的 commit 才能定位版本——删掉后，以后想回滚到这个版本会更麻烦，最好先记下 commit 再删。' }));
      body.appendChild(warn);
    }
  } else {
    body.appendChild(el('p', { text: '这是一条还没发布的候选记录，删除后改天可以重新构建。' }));
  }
  body.appendChild(el('p', { text: '确认删除候选版本 ' + c.id + '（commit ' + (c.gitCommit || '未知') + '）？', style: 'margin-top:10px' }));
  showModal({
    title: '删除候选版本',
    body,
    actions: [
      { label: '取消' },
      {
        label: '删除', className: 'danger',
        onClick: async () => {
          try {
            const r = await api('/api/release/candidate-delete', {
              method: 'POST', headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ candidateId: c.id }),
            });
            toast(r.ok ? '已删除' : (r.error || '删除失败'));
            loadReleaseState();
          } catch (e) {
            toast('删除失败：' + e.message);
          }
        },
      },
    ],
  });
}

async function startPreviewInstance(c, btn) {
  btn.disabled = true;
  // 先同步开一个空白页占住这次点击的"用户手势"，等下面的 await 拿到端口号
  // 后再改它的地址。启动测试版实例最长可能要等 15 秒 reachable 轮询
  // （见 release.mjs startPreview）—— 如果等 fetch 回来才第一次调用
  // window.open，手势早过期了，浏览器的弹窗拦截器会把这次 open 直接吞掉，
  // 界面上什么反应都没有，用户体感就是"点了没反应"（问题一的根因）。
  const placeholder = window.open('about:blank', '_blank');
  let blockedByPopupGuard = false;
  try {
    const r = await api('/api/release/preview/start', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ candidateId: c.id }),
    });
    if (!r.ok) {
      if (placeholder) placeholder.close();
      toast(r.error || '启动测试版失败');
      return;
    }
    if (r.reachable === false) {
      if (placeholder) placeholder.close();
      toast('测试版已启动，但还没响应 —— 看 deploy/run/preview-web.log');
      return;
    }
    const url = 'http://127.0.0.1:' + r.port + '/';
    if (placeholder) {
      placeholder.location.href = url;
      toast('测试版已启动：127.0.0.1:' + r.port);
    } else {
      // 连提前占位的空白页都没开出来 —— 浏览器把弹窗整个挡死了，不是时序
      // 问题。下面「候选版本」区块刷新后会出现一条真的 <a> 链接，真实点击
      // 不受这条限制，指给用户去点那个，顺便把它滚动进视野。
      blockedByPopupGuard = true;
      toast('浏览器拦截了新标签页 —— 下面「测试版运行中」那行有条真链接，点它打开。');
    }
  } catch (e) {
    if (placeholder) placeholder.close();
    toast('启动测试版失败：' + e.message);
  } finally {
    btn.disabled = false;
    await loadReleaseState();
    if (blockedByPopupGuard) {
      const link = document.querySelector('#candidatesBody .link');
      if (link) link.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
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

// --- ④：发布确认面板 ---

function renderPublishState(state) {
  const wrap = document.getElementById('publishState');
  wrap.innerHTML = '';
  wrap.appendChild(tileGrid([
    ['当前版本', 'v' + state.version.current],
    ['下一个 patch', 'v' + (state.version.next.patch || '—')],
    ['HEAD', state.git.commit || '—'],
    ['工作树', state.git.dirty ? '有未提交改动' : '干净'],
  ]));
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
  warn.appendChild(el('div', { text: '这是这条流水线唯一的推送开关。' }));
  body.appendChild(warn);

  body.appendChild(el('p', {
    text: '候选版本 ' + candidate.id + '（commit ' + (candidate.gitCommit || '未知') + '）' +
      (candidate.dirty ? ' —— 构建时工作树是脏的，这个 commit 复现不了这次的字节。' : ''),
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
  verField.appendChild(el('div', { class: 'help', text: '也可以直接手填。硬门禁 minVersions 不会被这次发布改动 —— 要动它去「④ 发布」卡片下方的「高级」折叠区。' }));
  body.appendChild(verField);

  // 2. 更新说明
  const notesField = el('div', { class: 'field' });
  notesField.appendChild(el('label', { text: '② 更新说明（用户在更新提示里看到的就是这段）' }));
  const notes = el('textarea', { id: 'pubNotes', placeholder: '例如：文件卡片可以直接在 Finder 里打开了；修了几个手机端拖拽的毛病。', style: 'min-height:76px' });
  notesField.appendChild(notes);
  body.appendChild(notesField);

  // 3. 公告 + 是否重启服务端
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

// --- ⑤：历史与回滚 ---

function renderPublished(state) {
  const wrap = document.getElementById('publishedBody');
  wrap.innerHTML = '';
  const list = state.published || [];
  if (list.length === 0) {
    wrap.appendChild(emptyState({ icon: 'archive', title: '还没有发布过任何版本', line: '用户端至今没收到过更新提示。' }));
    return;
  }
  const rows = list.map((c, i) => {
    const ops = el('span', { class: 'row' });
    const btnGuide = iconBtn('small', 'refresh', '回滚指引');
    btnGuide.addEventListener('click', () => rollbackGuideFlow(c));
    ops.appendChild(btnGuide);
    // 上一个已发布版本才是"改回去"的目标；最老的那条没有更早的可回。
    const prev = list[i + 1];
    if (prev && prev.publishedVersion) {
      const btnLatest = iconBtn('small danger', null, '更新提示改回 v' + prev.publishedVersion);
      btnLatest.addEventListener('click', () => rollbackLatestFlow(prev.publishedVersion));
      ops.appendChild(btnLatest);
    }
    // 排第一（i === 0，最新发布）就是当前 version-policy 指着的那条记录。
    const btnDelete = iconBtn('small danger', 'trash', '删除');
    btnDelete.addEventListener('click', () => deleteCandidateFlow(c, i === 0));
    ops.appendChild(btnDelete);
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
    body.appendChild(el('p', { text: '控制台不替你跑这几条命令 —— 自动 git reset 会把别人没提交的改动一起删。自己在仓库根目录跑：' }));
    for (const cmd of r.guide.commands) body.appendChild(el('div', { class: 'check-fix', text: cmd }));
    if (r.guide.dirty) {
      body.appendChild(el('p', { text: '注意：这个版本构建时工作树是脏的，checkout 到该 commit 复现不了当时的字节。', style: 'margin-top:10px' }));
    }
    body.appendChild(el('div', { class: 'danger-note', text: r.guide.warning }));
    showModal({ title: '回滚到 v' + c.publishedVersion, body, actions: [{ label: '知道了' }] });
  }).catch((e) => toast('取不到回滚指引：' + e.message));
}

function rollbackLatestFlow(version) {
  const body = el('div');
  body.appendChild(el('p', { text: '把 latestVersions 改回 v' + version + '，客户端不再被提示"有新版本"。代码还是新的，只是不再催人升级。' }));
  body.appendChild(el('div', { class: 'danger-note', text: '立刻改变所有用户端看到的更新提示状态。minVersions（硬门禁）不动。' }));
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

function loadReleaseState() {
  return api('/api/release/state').then((state) => {
    releaseState = state;
    if (state.prefs && typeof state.prefs.buildDesktop === 'boolean') {
      document.getElementById('buildDesktop').checked = state.prefs.buildDesktop;
    }
    renderRunMode(state);
    renderWorktreeStatus(state);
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

// ---------- 迁移包恢复引导条 ----------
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
  activateTab('data');
  try {
    const data = await ownerApi('/api/owner/backups');
    const backups = data.backups || [];
    const b = backups.find((x) => x.id === status.backupId) || backups[0];
    if (!b) {
      toast('还没在服务端上找到迁移包里的备份 —— 先在「服务器」完成部署并启动服务端，再回来点一次。');
      return;
    }
    restoreBackupFlow(b);
  } catch (e) {
    toast(e && e.notReady ? '服务端未就绪 —— 先在「服务器」完成部署并启动服务端' : '获取备份列表失败：' + e.message);
  }
}

loadMigrationStatus();

// ===========================================================================
// 页签 ①：服务器 —— 状态 / 环境变量 / 部署 / 启停 / 文档服务 / 隧道
// ===========================================================================

let lastState = null;

async function loadState() {
  const state = await api('/api/state');
  lastState = state;
  document.getElementById('repoRoot').textContent = state.repoRoot;
  renderEnvFields(state.env.values);
  renderStatus(state);
  renderDocService(state.docService);
  document.getElementById('tunnelCard').classList.toggle('hidden', !state.tunnel.available);
  // tunnelPollTimer 跑着的时候它自己每 4 秒拿一份带真实探活的完整状态；这里
  // 用的是常规心跳里的摘要（没有 reachable），渲染了反而会把探活结果盖成
  // 一片空白，所以探活轮询在跑就让它继续管，这里只在没跑的时候兜底。
  if (state.tunnel.available && !tunnelPollTimer) renderTunnel(state.tunnel);
  // 正式域名同理：见下面 renderNamedTunnel/pollNamedTunnel 的注释。
  if (!namedTunnelPollTimer) renderNamedTunnel(state.namedTunnel);
  // 首次使用引导：数据库不存在或为空 = 这台机器从没部署过。
  document.getElementById('firstRunGuide').classList.toggle('hidden', !state.firstRun);
  return state;
}

/** 一行状态：标题 + chip + 一句短提示（只在有问题时才给提示）。 */
function statRow(wrap, key, chipClass, chipText, hint) {
  const row = el('div', { class: 'statrow' });
  row.appendChild(el('span', { class: 'k', text: key }));
  row.appendChild(el('span', { class: 'badge ' + chipClass, text: chipText }));
  if (hint) row.appendChild(el('span', { class: 'hint', text: hint }));
  wrap.appendChild(row);
}

function renderStatus(state) {
  const wrap = document.getElementById('statusLines');
  wrap.innerHTML = '';
  const s = state.server, w = state.web, d = state.docker;
  const rm = state.runMode || {};
  // 根因复现过：:8787 被 dev 的 tsx watch 占着时，点「启动」以前会照样起一个
  // 托管实例，绑不上端口立刻死掉，界面上只看到"已停止"，跟压根没点过一样。
  // 现在点「启动」会自动清理占用进程再启动（除非占用者已经是这个服务自己
  // 的健康实例，那种情况不动它）——这里的提示只是告诉你现在是谁占着，不是
  // "不会生效"的警告了。
  const apiOccupied = !s.alive && rm.api && (rm.api.kind === 'dev' || rm.api.kind === 'other');
  const webOccupied = !w.alive && rm.web && (rm.web.kind === 'dev' || rm.web.kind === 'other');

  if (s.alive && s.healthy) statRow(wrap, '服务端', 'ok', '运行中', '端口 ' + state.ports.apiPort + ' · pid ' + s.pid);
  else if (s.alive && !s.healthy) statRow(wrap, '服务端', 'warn', '未就绪', 'pid ' + s.pid + ' 在跑但健康检查没过，看 deploy/run/server.log');
  else if (apiOccupied) {
    const who = rm.api.kind === 'dev' ? 'dev 模式进程（tsx watch，多半是 npm run dev:server）' : '别的进程';
    statRow(wrap, '服务端', 'warn', '端口被占用', '端口 ' + state.ports.apiPort + ' 被' + who + '占着（pid ' + rm.api.pid + '）—— 点「启动」会自动清理它再起服务端（如果它其实是健康的服务端实例，则不动它）');
  } else statRow(wrap, '服务端', 'fail', '已停止', null);

  if (!w.buildExists) statRow(wrap, 'Web', 'warn', '未构建', '没有 apps/web/dist —— 跑一次「一键部署」');
  else if (w.alive && w.reachable) statRow(wrap, 'Web', 'ok', '运行中', '端口 ' + state.ports.webPort + ' · pid ' + w.pid);
  else if (w.alive && !w.reachable) statRow(wrap, 'Web', 'warn', '未就绪', 'pid ' + w.pid + ' 在跑但还没响应');
  else if (webOccupied) {
    const who = rm.web.kind === 'dev' ? 'dev 模式进程（vite dev，多半是 npm run dev:web）' : '别的进程';
    statRow(wrap, 'Web', 'warn', '端口被占用', '端口 ' + state.ports.webPort + ' 被' + who + '占着（pid ' + rm.web.pid + '）—— 点「启动」会自动清理它再起 Web（如果它其实是健康的 Web 实例，则不动它）');
  } else statRow(wrap, 'Web', 'fail', '已停止', null);

  if (!d.available) {
    statRow(wrap, 'Docker', 'muted', '不可用', '文档在线编辑关闭，预览可能降级');
  } else if (d.services.length === 0) {
    statRow(wrap, 'Docker', 'warn', '容器未起', '跑一次部署会起 gotenberg / onlyoffice');
  } else {
    const running = d.services.filter((svc) => /running|up/i.test(svc.state || svc.status || '')).length;
    statRow(wrap, 'Docker', running === d.services.length ? 'ok' : 'warn', running + ' / ' + d.services.length + ' 容器运行中',
      d.services.map((svc) => svc.name).join('、'));
  }

  // 顶栏的状态 chip 跟着一起更新。
  const chip = document.getElementById('topbarChip');
  chip.className = 'badge ' + (s.alive && s.healthy ? 'ok' : s.alive ? 'warn' : apiOccupied ? 'warn' : 'fail');
  chip.textContent = s.alive && s.healthy ? '运行中' : s.alive ? '未就绪' : apiOccupied ? '端口被占' : '已停止';
}

function renderDocService(ds) {
  const wrap = document.getElementById('docServiceLines');
  wrap.innerHTML = '';
  if (!ds) { statRow(wrap, '文档服务', 'muted', '状态未知', '点「刷新状态」再看看'); return; }

  if (!ds.dockerInstalled) {
    statRow(wrap, 'docker', 'fail', '未安装', '文档预览 / 在线编辑不可用');
  } else if (!ds.dockerRunning) {
    statRow(wrap, 'docker', 'warn', '未运行',
      ds.colimaInstalled ? '点「启动文档服务」会先跑 colima start' : '需要手动启动 Docker Desktop，或安装 colima');
  } else if (ds.services.length === 0) {
    statRow(wrap, 'docker', 'ok', '运行中', 'gotenberg / onlyoffice 容器还没起 —— 点「启动文档服务」');
  } else {
    for (const svc of ds.services) {
      const ok = /running|up/i.test(svc.state || svc.status || '');
      statRow(wrap, svc.name, ok ? 'ok' : 'warn', ok ? '运行中' : '异常', svc.status || svc.state);
    }
    const missing = ['gotenberg', 'onlyoffice'].filter((name) => !ds.services.some((s) => s.name === name));
    for (const name of missing) statRow(wrap, name, 'warn', '未创建', '点「启动文档服务」补上');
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

// ---------- 环境变量表单（常用 4 个 + 更多设置折叠区） ----------

function refreshApiKeyRequired() {
  const runtimeNode = document.getElementById('env_CREWMIND_RUNTIME');
  const label = document.querySelector('label[for="env_ANTHROPIC_API_KEY"]');
  if (!runtimeNode || !label) return;
  label.classList.toggle('field-required', runtimeNode.value === 'claude');
}

function envFieldNode(f, values) {
  const value = values[f.key] ?? '';
  const fieldDiv = el('div', { class: 'field' });
  fieldDiv.appendChild(el('label', { for: 'env_' + f.key, text: f.label }));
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
  return fieldDiv;
}

function renderEnvFields(values) {
  // 表单里正在编辑的值不能被 8 秒一次的轮询刷掉。
  if (document.activeElement && document.activeElement.id && document.activeElement.id.indexOf('env_') === 0) return;
  const common = document.getElementById('envFields');
  const adv = document.getElementById('envFieldsAdv');
  common.innerHTML = '';
  adv.innerHTML = '';
  for (const f of ENV_FIELDS) {
    (COMMON_ENV_KEYS.indexOf(f.key) >= 0 ? common : adv).appendChild(envFieldNode(f, values));
  }
  refreshApiKeyRequired();
  const runtimeNode = document.getElementById('env_CREWMIND_RUNTIME');
  if (runtimeNode) runtimeNode.addEventListener('change', refreshApiKeyRequired);
}

document.getElementById('btnSaveEnv').addEventListener('click', async () => {
  const values = {};
  for (const f of ENV_FIELDS) {
    const node = document.getElementById('env_' + f.key);
    if (node) values[f.key] = node.value;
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

// ---------- 环境检查（SSE） ----------

function runChecks() {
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
}

document.getElementById('btnCheck').addEventListener('click', runChecks);

// ---------- 部署（SSE） ----------

function appendLog(pre, line) {
  pre.textContent += (pre.textContent ? '\\n' : '') + line;
  pre.scrollTop = pre.scrollHeight;
}

function setStepStatus(id, status) {
  const pill = document.querySelector('#deploySteps [data-step="' + id + '"]');
  if (!pill) return;
  pill.className = 'step-pill' + (status ? ' ' + status : '');
}

function runDeploy() {
  const btn = document.getElementById('btnDeploy');
  const log = document.getElementById('deployLog');
  log.classList.remove('hidden');
  log.textContent = '';
  for (const p of document.querySelectorAll('#deploySteps .step-pill')) p.className = 'step-pill';
  btn.disabled = true;
  const es = new EventSource('/api/deploy/stream');
  es.addEventListener('step', (ev) => { const d = JSON.parse(ev.data); setStepStatus(d.id, d.status); });
  es.addEventListener('log', (ev) => appendLog(log, JSON.parse(ev.data).line));
  es.addEventListener('done', (ev) => {
    const d = JSON.parse(ev.data);
    es.close();
    btn.disabled = false;
    toast(d.ok ? '部署完成' : '部署在 "' + d.failedAt + '" 步骤失败，看日志');
    loadState();
  });
  es.onerror = () => { es.close(); btn.disabled = false; };
}

document.getElementById('btnDeploy').addEventListener('click', runDeploy);

// ---------- 启动 / 停止 ----------

function runStart() {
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
    if (d.ok) toast('已启动');
    else if (d.failedAt === 'port-guard') toast('端口清理被护栏拦下或清理失败，没有启动 —— 看上面的日志');
    else toast('启动没有完全成功，看日志');
    loadState();
  });
  es.onerror = () => { es.close(); btn.disabled = false; };
}

document.getElementById('btnStart').addEventListener('click', runStart);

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

// 首次使用引导卡里的三个按钮，就是上面那三件事的快捷入口。
function scrollAndRun(anchorId, fn) {
  const node = document.getElementById(anchorId);
  if (node) node.scrollIntoView({ behavior: 'smooth', block: 'center' });
  fn();
}
document.getElementById('btnGuideCheck').addEventListener('click', () => scrollAndRun('btnCheck', runChecks));
document.getElementById('btnGuideDeploy').addEventListener('click', () => scrollAndRun('btnDeploy', runDeploy));
document.getElementById('btnGuideStart').addEventListener('click', () => scrollAndRun('btnStart', runStart));

// ---------- 打开 ----------
//
// 这两个按钮的点击处理器本身是同步的（没有 await），所以 window.open 仍在
// 用户手势的有效期内，不会被弹窗拦截器挡下 —— 这不是这里的坑。真正的坑是
// Web 其实没在跑（还没部署 / 已停止）时照样弹一个连不上的地址，用户看到的
// 是"点了跳过去但打不开"，体感等同死链接。开之前先看 lastState.web 的
// alive/reachable，没准备好就给人话提示，不开。
//
// 用哪个地址打开：优先级 正式域名（可达才用）→ quick tunnel（可达才用）→
// localhost。lastNamedTunnelStatus / lastTunnelState 来自各自卡片的轮询
// （见下面 pollNamedTunnel / pollTunnel），不在这里现查——现查得 await 一
// 次网络请求，会把 window.open 甩出用户手势的有效期，被浏览器当成弹窗拦截。
function resolveExternalBase() {
  if (lastNamedTunnelStatus && lastNamedTunnelStatus.reachable && lastNamedTunnelStatus.url) {
    return lastNamedTunnelStatus.url;
  }
  if (lastTunnelState && lastTunnelState.reachable && lastTunnelState.url) {
    return lastTunnelState.url;
  }
  return 'http://' + location.hostname + ':' + lastState.ports.webPort;
}
function openWorkbenchUrl(hash) {
  if (!lastState) { toast('状态还没加载完，刷新一下再试'); return; }
  if (!lastState.web || !lastState.web.alive) {
    toast('Web 还没启动 —— 先点上面「④ 运行状态」里的「启动」');
    return;
  }
  if (!lastState.web.reachable) {
    toast('Web 进程在跑但还没就绪，看 deploy/run/web.log；也可能刚启动，稍等几秒再点');
    return;
  }
  window.open(resolveExternalBase() + '/' + (hash || ''), '_blank');
}
document.getElementById('btnOpenWeb').addEventListener('click', () => openWorkbenchUrl(''));
document.getElementById('btnOpenAdmin').addEventListener('click', () => openWorkbenchUrl('#/admin'));

// ---------- 隧道 ----------
//
// 根因：quick tunnel 每次（重）启动域名都变，且进程一死 URL 就永久失效。
// 这里显示的是"实时探活"结果，不是"记得的上一次地址"：进程状态（含总控台
// 自己没管到的、用户在终端里手动跑的那种）+ 权威地址（.env）+ 对该地址的
// 真实 HEAD 探测，三者都可能互相矛盾（僵尸态：进程在、域名不通）。
//
// renderTunnel 吃两种形状的输入：常规 8 秒心跳里的摘要（只有进程信息，没
// 探测过 reachable，字段是 undefined）、以及 /api/tunnel/status 的完整探活
// 结果（多了 reachable/zombie）。前者只用来更新"进程还在不在"，避免把后者
// 探测到的可达性覆盖成一片空白。
// 最近一次 renderTunnel 看到的状态，给"重启隧道"按钮的二次确认用——DNS
// 传播中这个态下重启纯属帮倒忙（换新域名等于让滞后重新计时），所以那条
// 路径要比平常多一层"真的要重启吗"的确认。
let lastTunnelState = null;

function renderTunnel(t) {
  lastTunnelState = t;
  const wrap = document.getElementById('tunnelStatusLines');
  const badge = document.getElementById('tunnelUrlBadge');
  if (!wrap) return;
  wrap.innerHTML = '';
  badge.innerHTML = '';

  const pidNotes = [];
  if (t.managedAlive && t.pid) {
    let note = '总控台 pid ' + t.pid;
    if (Array.isArray(t.managedChildPids) && t.managedChildPids.length) {
      note += '（cloudflared 子进程 ' + t.managedChildPids.join('、') + '，同一条隧道）';
    }
    pidNotes.push(note);
  }
  if (Array.isArray(t.strayPids) && t.strayPids.length) {
    pidNotes.push('游离 pid ' + t.strayPids.join('、') + '（不受总控台管理，比如在终端里手动跑的）');
  }
  statRow(wrap, '隧道进程', t.alive ? 'ok' : 'fail', t.alive ? '运行中' : '未运行', pidNotes.join('；') || null);

  if (!t.url) {
    statRow(wrap, '公网地址', 'muted', '暂无', t.alive ? '刚启动，还没解析到地址' : null);
  } else if (t.reachable === undefined) {
    // 还没做过网络探测（常规心跳摘要），先给个链接，可达性交给下面的轮询。
    badge.appendChild(el('a', { class: 'link', href: t.url, target: '_blank', text: t.url }));
  } else if (t.reachable && t.dnsPending) {
    // 本机解析没跟上，但借 DoH 直连边缘证实隧道其实活着——不是僵尸态，
    // 不该引导用户去重启。
    statRow(wrap, '可达性', 'warn', 'DNS 传播中', '边缘已确认可达，本机解析还没跟上');
    badge.appendChild(el('a', { class: 'link', href: t.url, target: '_blank', text: t.url }));
  } else if (t.reachable && t.staleLocalDns) {
    // 本机解析出了一个 IP，但跟 DoH 权威记录对不上——本机/路由器缓存了旧
    // 地址，边缘已经用权威 IP 直连验证过是通的，跟"该重启"完全无关。
    statRow(wrap, '可达性', 'info', '本机 DNS 缓存旧地址', '全球已确认可达，不影响外部用户');
    badge.appendChild(el('a', { class: 'link', href: t.url, target: '_blank', text: t.url }));
  } else if (t.reachable) {
    statRow(wrap, '可达性', 'ok', '可达', 'HTTP ' + t.reachStatus);
    badge.appendChild(el('a', { class: 'link', href: t.url, target: '_blank', text: t.url }));
  } else {
    statRow(wrap, '可达性', 'fail', '不可达', t.reachError || ('HTTP ' + t.reachStatus));
    badge.appendChild(el('code', { class: 'inline mono', text: t.url }));
  }

  if (t.reachable && t.dnsPending) {
    const note = el('div', { class: 'warn-note' });
    note.appendChild(el('b', { text: '隧道已经在 Cloudflare 全球边缘注册好了，只是本机 DNS 解析这个新域名还没跟上。' }));
    note.appendChild(el('div', { text: '这通常几分钟内自己就好。先别点重启——重启会换一个新地址，滞后又要重新等一遍。' }));
    wrap.appendChild(note);
  } else if (t.reachable && t.staleLocalDns) {
    const note = el('div', { class: 'info-note' });
    note.appendChild(el('b', { text: '全球已上线，只是本机（或本机上游路由器）DNS 还缓存着旧地址——不影响外部用户访问。' }));
    note.appendChild(el('div', { text: '本机想立即访问：把系统 DNS 换成 1.1.1.1，或者等本机缓存自己过期。' }));
    wrap.appendChild(note);
  } else if (t.zombie) {
    const warn = el('div', { class: 'danger-note', style: 'margin-top:8px' });
    if (t.reachStatus === 530) {
      warn.appendChild(el('b', { text: '僵尸态（HTTP 530）：隧道进程与 Cloudflare 边缘断开了连接。' }));
    } else {
      warn.appendChild(el('b', { text: '僵尸态：隧道进程还在跑，但这个地址探测不通（本机和边缘都确认不通）。' }));
    }
    warn.appendChild(el('div', { text: '点下面「重启隧道」换一条新地址（旧链接会失效）。' }));
    wrap.appendChild(warn);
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
document.getElementById('btnTunnelRestart').addEventListener('click', () => {
  const dnsPending = !!(lastTunnelState && lastTunnelState.reachable && lastTunnelState.dnsPending);
  const body = el('div');
  if (dnsPending) {
    // 这个态下重启纯属帮倒忙：隧道其实活着，只是本机解析没跟上；重启会
    // 换一个新域名，滞后从头计时——所以要比平常更用力地劝退。
    const warn = el('div', { class: 'warn-note' });
    warn.appendChild(el('b', { text: '现在这条隧道其实是活的（Cloudflare 边缘已经确认可达），只是本机 DNS 还没跟上新域名。' }));
    warn.appendChild(el('div', { text: '重启只会换一个新地址，让"本机解析没跟上"的等待从头再来一遍——大概率越重启越等不到。真的确定要重启吗？' }));
    body.appendChild(warn);
  }
  body.appendChild(el('p', { text: '会杀掉当前的隧道进程——包括不是总控台启动的、你在终端里手动跑 scripts/tunnel.sh 起的那种——然后重新起一条新隧道。' }));
  body.appendChild(el('div', { class: 'danger-note', text: '重启后地址一定会变，现在这条公网链接会立刻失效。拿着旧链接的人需要重新问你要一份新地址。' }));
  showModal({
    title: dnsPending ? '重启隧道（当前其实可达，不建议重启）' : '重启隧道',
    body,
    actions: [
      { label: '取消' },
      {
        label: dnsPending ? '我知道风险，仍要重启' : '重启（旧链接作废）', className: 'danger',
        onClick: async () => {
          try {
            await api('/api/tunnel/restart', { method: 'POST' });
            toast('隧道重启中，正在解析新地址…');
            document.getElementById('tunnelLog').hidden = false;
            pollTunnel();
          } catch (e) {
            toast('重启失败：' + e.message);
          }
        },
      },
    ],
  });
});

let tunnelPollTimer = null;
async function pollTunnel() {
  if (tunnelPollTimer) clearTimeout(tunnelPollTimer);
  const t = await api('/api/tunnel/status');
  renderTunnel(t);
  const log = document.getElementById('tunnelLog');
  log.textContent = (t.logTail || []).join('\\n');
  log.scrollTop = log.scrollHeight;
  if (t.alive) tunnelPollTimer = setTimeout(pollTunnel, 4000);
}

// ---------- 正式域名（named tunnel）----------
//
// 和 quick tunnel 的关键区别：这条隧道多半不是总控台起的（常见是用户在
// 终端手动 "cloudflared tunnel run crewmind" 跑着），所以启停/重启按钮的
// 确认文案要说清楚"会杀掉任何匹配的进程，不只是总控台自己起的那个"——
// 这是有意的（见 lib/runtime.mjs 顶部对 stopNamedTunnel/restartNamedTunnel
// 的注释），不是 bug。
//
// renderNamedTunnel 和 renderTunnel 一样吃两种形状的输入：常规心跳摘要
// （没有 reachable）、以及 /api/named-tunnel/status 的完整探活结果。
let lastNamedTunnelStatus = null;

function renderNamedTunnel(t) {
  lastNamedTunnelStatus = t;
  const wrap = document.getElementById('namedTunnelStatusLines');
  const badge = document.getElementById('namedTunnelUrlBadge');
  if (!wrap) return;
  wrap.innerHTML = '';
  badge.innerHTML = '';

  const pidNotes = [];
  if (t.managedAlive && t.pid) pidNotes.push('总控台 pid ' + t.pid);
  if (Array.isArray(t.strayPids) && t.strayPids.length) {
    pidNotes.push('游离 pid ' + t.strayPids.join('、') + '（不受总控台管理，多半是你在终端里手动跑的）');
  }
  statRow(wrap, '隧道进程', t.alive ? 'ok' : 'fail', t.alive ? '运行中' : '未运行', pidNotes.join('；') || null);

  if (t.reachable === undefined) {
    // 还没做过网络探测（常规心跳摘要），先给个链接，可达性交给下面的轮询。
    badge.appendChild(el('a', { class: 'link', href: t.url, target: '_blank', text: t.url }));
  } else if (t.reachable && t.dnsPending) {
    statRow(wrap, '可达性', 'warn', 'DNS 传播中', '边缘已确认可达，本机解析还没跟上');
    badge.appendChild(el('a', { class: 'link', href: t.url, target: '_blank', text: t.url }));
  } else if (t.reachable && t.staleLocalDns) {
    // 本机（或本机上游路由器/ISP）解析出的 IP 跟 DoH 权威 A 记录对不上——
    // 多半是换 NS 前缓存的旧地址（比如 Porkbun 停靠 IP）。用权威 IP 直连
    // 验证过是通的，全球用户不受影响，这不是故障态，蓝色信息提示即可。
    statRow(wrap, '可达性', 'info', '本机 DNS 缓存旧地址', '全球已上线，不影响外部用户访问');
    badge.appendChild(el('a', { class: 'link', href: t.url, target: '_blank', text: t.url }));
  } else if (t.reachable) {
    statRow(wrap, '可达性', 'ok', '可达', 'HTTP ' + t.reachStatus);
    badge.appendChild(el('a', { class: 'link', href: t.url, target: '_blank', text: t.url }));
  } else {
    statRow(wrap, '可达性', 'fail', '不可达', t.reachError || (t.alive ? ('HTTP ' + t.reachStatus) : '进程未运行'));
    badge.appendChild(el('code', { class: 'inline mono', text: t.url }));
  }

  if (t.reachable && t.staleLocalDns) {
    const note = el('div', { class: 'info-note', style: 'margin-top:8px' });
    note.appendChild(el('b', { text: '全球已上线，本机/路由器 DNS 还缓存着旧地址——不影响外部用户访问。' }));
    note.appendChild(el('div', { text: '本机想立即访问：把系统 DNS 换成 1.1.1.1，或者等本机缓存自己过期。' }));
    wrap.appendChild(note);
  } else if (t.zombie) {
    const warn = el('div', { class: 'danger-note', style: 'margin-top:8px' });
    warn.appendChild(el('b', { text: '进程在跑，但这个域名探测不通（本机和边缘都确认不通）。' }));
    warn.appendChild(el('div', { text: '点下面「重启」——地址不会变，只是重新连一次；重启前确认一下本机网络本身是通的。' }));
    wrap.appendChild(warn);
  }
}

document.getElementById('btnNamedTunnelStart').addEventListener('click', async () => {
  try {
    await api('/api/named-tunnel/start', { method: 'POST' });
    toast('已发送启动请求');
  } catch (e) {
    toast('启动失败：' + e.message);
  }
  document.getElementById('namedTunnelLog').hidden = false;
  pollNamedTunnel();
});

document.getElementById('btnNamedTunnelStop').addEventListener('click', () => {
  const body = el('div');
  body.appendChild(el('p', { text: '会杀掉当前正在跑的 cloudflared 进程——包括不是总控台启动的、你在终端里手动跑起来的那种。' }));
  body.appendChild(el('div', { class: 'danger-note', text: '停止期间 crew-mind.xyz 会连不上，所有人都打不开工作台，直到你重新点「启动」。域名本身不会失效（DNS 记录还在）。' }));
  showModal({
    title: '停止正式域名隧道',
    body,
    actions: [
      { label: '取消' },
      {
        label: '停止', className: 'danger',
        onClick: async () => {
          try {
            await api('/api/named-tunnel/stop', { method: 'POST' });
            toast('已发送停止请求');
            pollNamedTunnel();
          } catch (e) {
            toast('停止失败：' + e.message);
          }
        },
      },
    ],
  });
});

document.getElementById('btnNamedTunnelRestart').addEventListener('click', () => {
  const body = el('div');
  body.appendChild(el('p', { text: '会杀掉当前正在跑的 cloudflared 进程（包括手动起的），然后用同一个隧道名重新连上。' }));
  body.appendChild(el('div', { class: 'warn-note', text: '地址不会变——crew-mind.xyz 是固定的 DNS 记录，不是进程决定的。重启期间短暂不可用，完成后自动恢复，不用通知任何人换链接。' }));
  showModal({
    title: '重启正式域名隧道（地址不变）',
    body,
    actions: [
      { label: '取消' },
      {
        label: '重启', className: 'danger',
        onClick: async () => {
          try {
            await api('/api/named-tunnel/restart', { method: 'POST' });
            toast('正在重启…');
            document.getElementById('namedTunnelLog').hidden = false;
            pollNamedTunnel();
          } catch (e) {
            toast('重启失败：' + e.message);
          }
        },
      },
    ],
  });
});

let namedTunnelPollTimer = null;
async function pollNamedTunnel() {
  if (namedTunnelPollTimer) clearTimeout(namedTunnelPollTimer);
  const t = await api('/api/named-tunnel/status');
  renderNamedTunnel(t);
  const log = document.getElementById('namedTunnelLog');
  log.textContent = (t.logTail || []).join('\\n');
  log.scrollTop = log.scrollHeight;
  // 一直轮询，不像 quick tunnel 那样只在活着时才轮询：resolveExternalBase()
  // 的「优先用正式域名」判断靠的就是这份最新状态，进程当前没在跑也要知道
  // （下次它自己重新连上时，能在 15 秒内反映出来，而不是停在页面刚加载
  // 那一刻的旧结果）。
  namedTunnelPollTimer = setTimeout(pollNamedTunnel, 15000);
}

// ---------- boot ----------

loadState().then((state) => {
  if (state.tunnel.available && state.tunnel.alive) {
    document.getElementById('tunnelLog').hidden = false;
    pollTunnel();
  }
  pollNamedTunnel();
});
setInterval(() => { loadState().catch(() => {}); }, 8000);

const initialTab = (location.hash || '').slice(1);
activateTab(initialTab || 'server');
</script>
</body>
</html>
`
}
