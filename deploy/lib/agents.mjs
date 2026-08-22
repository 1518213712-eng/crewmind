// 「更新与发布」第一区：把活交给本机的 AI agent CLI。
//
// 两件事，都刻意做得很笨：
//   1. 探测本机装了哪些 agent CLI（claude / codex / grok）。
//   2. 拼「开场白」= docs/AGENT_BRIEF.md 全文 + 用户填的需求 + 固定收尾，
//      写成一个临时文件，再拼一条打开终端窗口执行 CLI 的命令。
//
// 为什么走临时文件而不是把开场白塞进命令行：brief 里有反引号、单双引号、
// 中文和几十行换行，任何一层转义（shell → AppleScript → CLI 参数）出错都会
// 把提示词截断，而截断了还不报错——agent 会拿着半页 brief 开干。文件路径是
// 我们自己生成的纯 ASCII，只有它需要被转义，风险面小得多。
//
// 真正打开终端的动作走 `launchTerminal(..., { exec })` 注入的执行器：默认是
// 真的 spawn osascript，验证/预演时传一个只记录命令的假执行器，这样"命令拼
// 对了没有"可以离线验证，不用真的唤起一个 agent 烧额度。
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { execFile, spawn } from 'node:child_process'

import { REPO_ROOT, AGENT_BRIEF_PATH, AGENT_BRIEF_RUN_DIR } from './paths.mjs'
import { isMac, isLinux } from './platform.mjs'

/** The agent CLIs the console knows how to hand work to. */
export const AGENT_CLIS = [
  {
    id: 'claude',
    label: 'Claude Code',
    bin: 'claude',
    install: '安装：npm i -g @anthropic-ai/claude-code   （或 brew install claude）',
  },
  {
    id: 'codex',
    label: 'Codex CLI',
    bin: 'codex',
    install: '安装：npm i -g @openai/codex',
  },
  {
    id: 'grok',
    label: 'Grok CLI',
    bin: 'grok',
    install: '安装：见 xAI 的 Grok CLI 文档（装完通常在 ~/.grok/bin 或 ~/.local/bin）',
  },
]

/**
 * PATH the console uses when probing for agent CLIs.
 *
 * The console is usually started by double-clicking「Crewmind 控制台.command」,
 * and a GUI-launched process inherits a minimal PATH that does NOT include the
 * places these CLIs actually install to (~/.local/bin, ~/.grok/bin, homebrew).
 * Probing with the bare inherited PATH reports "什么都没装" on a machine that
 * clearly has claude installed — so widen it here, and use the same widened
 * PATH when actually launching, so 探测到的那个 CLI 就是终端里跑起来的那个.
 */
export function widenedPath() {
  const home = os.homedir()
  const extra = [
    path.join(home, '.local', 'bin'),
    path.join(home, '.grok', 'bin'),
    path.join(home, '.claude', 'local'),
    path.join(home, '.bun', 'bin'),
    path.join(home, '.volta', 'bin'),
    path.join(home, '.npm-global', 'bin'),
    path.join(home, 'Library', 'pnpm'),
    path.join(home, '.cargo', 'bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    '/usr/bin',
    '/bin',
  ]
  const current = (process.env.PATH || '').split(path.delimiter).filter(Boolean)
  const seen = new Set()
  const merged = []
  for (const p of [...current, ...extra]) {
    if (!p || seen.has(p)) continue
    seen.add(p)
    merged.push(p)
  }
  return merged.join(path.delimiter)
}

function probe(bin, pathEnv) {
  return new Promise((resolve) => {
    // `command -v` through sh (not `which`) so shell builtins/functions resolve
    // the same way they will inside the terminal window we open.
    execFile(
      '/bin/sh',
      ['-c', `command -v ${bin} 2>/dev/null`],
      { timeout: 4000, env: { ...process.env, PATH: pathEnv } },
      (err, stdout) => {
        const out = String(stdout || '').trim().split('\n')[0] || ''
        resolve(err || !out ? null : out)
      },
    )
  })
}

/** [{ id, label, kind:'cli', bin, available, path, install }] — never throws, never errors on "none installed". */
export async function detectAgentClis() {
  const pathEnv = widenedPath()
  const out = []
  for (const cli of AGENT_CLIS) {
    const found = await probe(cli.bin, pathEnv)
    out.push({ id: cli.id, label: cli.label, kind: 'cli', bin: cli.bin, available: !!found, path: found, install: cli.install })
  }
  return out
}

// ---------------------------------------------------------------------------
// 图形端 agent 应用（不是 CLI，是本机装的 GUI app）
// ---------------------------------------------------------------------------

/**
 * The GUI agent apps the console knows how to hand work to by opening the app
 * and putting the 开场白 on the system clipboard for the user to ⌘V themselves.
 * macOS only for now — `install`-style guidance isn't needed here because
 * there's nothing to auto-launch a terminal for, the user just installs the
 * app from its own site.
 *
 * 风格与 platform.mjs 的 sofficeCandidates() 一致：固定路径表 + existsSync 探测，
 * 想加新应用直接往数组里加一行。
 */
export const AGENT_APPS = [
  { id: 'chatgpt-app', label: 'ChatGPT 桌面版', appPath: '/Applications/ChatGPT.app' },
  { id: 'claude-code-app', label: 'Claude Code 图形端', appPath: '/Applications/Claude Code.app' },
  { id: 'claude-app', label: 'Claude 桌面版', appPath: '/Applications/Claude.app' },
]

/** [{ id, label, kind:'app', available, path }] — never throws. Non-mac: all unavailable. */
export function detectAgentApps() {
  if (!isMac) {
    return AGENT_APPS.map((a) => ({ id: a.id, label: a.label, kind: 'app', available: false, path: null }))
  }
  return AGENT_APPS.map((a) => {
    const found = fs.existsSync(a.appPath)
    return { id: a.id, label: a.label, kind: 'app', available: found, path: found ? a.appPath : null }
  })
}

/** 统一列表：GET /api/release/agents 直接把这个发给前端。CLI 在前，图形端在后。 */
export async function detectAllAgents() {
  const clis = await detectAgentClis()
  const apps = detectAgentApps()
  return [...clis, ...apps]
}

// ---------------------------------------------------------------------------
// 开场白
// ---------------------------------------------------------------------------

const SEPARATOR = '\n\n' + '─'.repeat(60) + '\n\n'

/**
 * The one sentence every dispatch ends with. Hard-coded on purpose: it is the
 * line that keeps 版本与发布 in the user's hands (see AGENT_BRIEF §6). An agent
 * that bumps the version itself would push an update prompt to every client
 * without anyone having clicked 发布.
 */
export function closingLine(requirement) {
  return (
    `以上是项目速览。我的需求：${requirement}。` +
    '请按 docs/AGENT_BRIEF.md 的纪律施工（协议先行、typecheck 必过、模块化 commit、' +
    '不发 @ 消息、不动真实成员与房间生命周期），完成后不要自己 bump 版本或发布——' +
    '回到总控台由我构建测试版本。'
  )
}

export function readBrief() {
  try {
    return fs.readFileSync(AGENT_BRIEF_PATH, 'utf8')
  } catch {
    return null
  }
}

/**
 * 开场白 = AGENT_BRIEF.md 全文 + 分隔线 + 需求 + 固定收尾。
 * Returns { ok, prompt, briefMissing }.
 */
export function buildPrompt(requirement) {
  const req = String(requirement || '').trim()
  const brief = readBrief()
  if (brief === null) {
    return { ok: false, briefMissing: true, prompt: '' }
  }
  const prompt = brief.trimEnd() + SEPARATOR + '## 本次任务\n\n' + closingLine(req) + '\n'
  return { ok: true, briefMissing: false, prompt }
}

/** Atomic write (temp file + rename) so a half-written 开场白 can never be read. */
function writeFileAtomic(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`
  fs.writeFileSync(tmp, content, 'utf8')
  fs.renameSync(tmp, file)
}

/**
 * Writes the 开场白 to deploy/run/agent-brief-<本地时间戳>.txt and returns its
 * path. Local time, not UTC: this filename is something the user reads back to
 * themselves ("刚才那次派活是哪个文件") and a UTC stamp reads as the wrong day.
 */
export function writePromptFile(prompt, now = new Date()) {
  const p = (n) => String(n).padStart(2, '0')
  const stamp =
    now.getFullYear() + p(now.getMonth() + 1) + p(now.getDate()) +
    '-' + p(now.getHours()) + p(now.getMinutes()) + p(now.getSeconds())
  const file = path.join(AGENT_BRIEF_RUN_DIR, `agent-brief-${stamp}.txt`)
  writeFileAtomic(file, prompt)
  return file
}

// ---------------------------------------------------------------------------
// 打开终端
// ---------------------------------------------------------------------------

/** POSIX single-quote: the only characters that matter are `'` themselves. */
function shq(s) {
  return `'` + String(s).replaceAll(`'`, `'\\''`) + `'`
}

/** AppleScript string literal escaping (backslash first, then double quote). */
function osaq(s) {
  return String(s).replaceAll('\\', '\\\\').replaceAll('"', '\\"')
}

/**
 * The shell one-liner the terminal window runs:
 *   cd '<repo>' && '<cli>' "$(cat '<briefFile>')"
 *
 * `"$(cat …)"` keeps the whole multi-line 开场白 as ONE argv entry — no word
 * splitting, no glob expansion, and nothing from the brief's own content ever
 * reaches the shell as syntax.
 */
export function buildShellCommand({ cliBin, briefFile, repoRoot = REPO_ROOT }) {
  return `cd ${shq(repoRoot)} && ${shq(cliBin)} "$(cat ${shq(briefFile)})"`
}

function realExec(command, args) {
  return new Promise((resolve) => {
    execFile(command, args, { timeout: 15000 }, (err, stdout, stderr) => {
      resolve({ ok: !err, stdout: String(stdout || ''), stderr: String(stderr || err?.message || '') })
    })
  })
}

/** Linux terminal emulators tried in order; first one that exists wins. */
const LINUX_TERMINALS = [
  { bin: 'x-terminal-emulator', args: (cmd) => ['-e', 'bash', '-lc', cmd] },
  { bin: 'gnome-terminal', args: (cmd) => ['--', 'bash', '-lc', cmd] },
  { bin: 'konsole', args: (cmd) => ['-e', 'bash', '-lc', cmd] },
  { bin: 'xfce4-terminal', args: (cmd) => ['-e', `bash -lc ${shq(cmd)}`] },
  { bin: 'xterm', args: (cmd) => ['-e', 'bash', '-lc', cmd] },
]

/**
 * Opens a terminal window running `shellCommand`.
 *
 * `exec` is injectable so verification can dry-run this: pass an exec that
 * records (command, args) and returns { ok: true } and nothing is spawned —
 * that's how "命令拼对了没有" gets checked without actually waking an agent
 * and burning quota. Returns
 * { launched, dryRun, degraded, command, args, shellCommand, hint }.
 * `degraded: true` means "no terminal emulator found — 复制开场白 自己跑".
 */
export async function launchTerminal({ shellCommand }, { exec = realExec, dryRun = false } = {}) {
  const runner = dryRun ? async (command, args) => ({ ok: true, dryRun: true, command, args }) : exec

  if (isMac) {
    const script =
      `tell application "Terminal"\n  activate\n  do script "${osaq(shellCommand)}"\nend tell`
    const args = ['-e', script]
    const r = await runner('osascript', args)
    return {
      launched: !!r.ok,
      dryRun,
      degraded: false,
      command: 'osascript',
      args,
      shellCommand,
      hint: r.ok ? '' : `打开 Terminal 失败：${r.stderr || '未知错误'}`,
    }
  }

  if (isLinux) {
    for (const term of LINUX_TERMINALS) {
      const found = await probe(term.bin, widenedPath())
      if (!found) continue
      const args = term.args(shellCommand)
      const r = await runner(term.bin, args)
      return {
        launched: !!r.ok,
        dryRun,
        degraded: false,
        command: term.bin,
        args,
        shellCommand,
        hint: r.ok ? '' : `打开 ${term.bin} 失败：${r.stderr || '未知错误'}`,
      }
    }
    return {
      launched: false,
      dryRun,
      degraded: true,
      command: null,
      args: [],
      shellCommand,
      hint: '没找到可用的终端模拟器（x-terminal-emulator / gnome-terminal / konsole / xfce4-terminal / xterm）—— 用「复制开场白」，自己开一个终端粘贴。',
    }
  }

  return {
    launched: false,
    dryRun,
    degraded: true,
    command: null,
    args: [],
    shellCommand,
    hint: '这个平台不支持自动开终端 —— 用「复制开场白」，自己开一个终端粘贴。',
  }
}

// ---------------------------------------------------------------------------
// 打开图形端应用（kind === 'app' 的分发方式）
// ---------------------------------------------------------------------------

/** Writes `text` to the system clipboard via pbcopy. mac only — callers gate on isMac. */
function realWriteClipboard(text) {
  return new Promise((resolve) => {
    let child
    try {
      child = execFile('pbcopy', [], { timeout: 5000 }, (err, stdout, stderr) => {
        resolve({ ok: !err, stderr: String(stderr || err?.message || '') })
      })
    } catch (e) {
      resolve({ ok: false, stderr: String(e?.message || e) })
      return
    }
    child.stdin.on('error', () => {
      // pbcopy exiting before we finish writing shouldn't throw an unhandled
      // EPIPE — the execFile callback above already reports the failure.
    })
    child.stdin.write(text, 'utf8')
    child.stdin.end()
  })
}

/** Opens (or focuses, if already running) a GUI app by path. detached: we don't wait on it. */
function realOpenApp(appPath) {
  return new Promise((resolve) => {
    try {
      const child = spawn('open', ['-a', appPath], { stdio: 'ignore', detached: true })
      child.on('error', (e) => resolve({ ok: false, stderr: String(e?.message || e) }))
      child.unref()
      resolve({ ok: true, stderr: '' })
    } catch (e) {
      resolve({ ok: false, stderr: String(e?.message || e) })
    }
  })
}

/**
 * Puts 开场白 on the system clipboard and opens the GUI app. Injectable
 * `writeClipboard`/`openApp` so this can be verified without really touching
 * the clipboard or launching an app — same dry-run shape as launchTerminal.
 * Returns { launched, dryRun, appLabel, appPath, hint }.
 */
export async function launchApp(
  { appPath, appLabel, prompt },
  { writeClipboard = realWriteClipboard, openApp = realOpenApp, dryRun = false } = {},
) {
  if (dryRun) {
    return {
      launched: 'app',
      dryRun: true,
      appLabel,
      appPath,
      hint: `【预演】不会真的写剪贴板或打开应用。会执行：pbcopy 写入开场白 → open -a ${appPath}`,
    }
  }
  const copy = await writeClipboard(prompt)
  if (!copy.ok) {
    return { launched: false, dryRun: false, appLabel, appPath, hint: `写入剪贴板失败：${copy.stderr || '未知错误'}` }
  }
  const opened = await openApp(appPath)
  if (!opened.ok) {
    return { launched: false, dryRun: false, appLabel, appPath, hint: `打开 ${appLabel} 失败：${opened.stderr || '未知错误'}` }
  }
  return { launched: 'app', dryRun: false, appLabel, appPath, hint: '' }
}

/**
 * The whole 第一区 action in one call: 拼开场白 → 落盘 → （可选）开终端 / 打开图形端应用。
 * Always writes the file, even in dry-run — the file IS the deliverable, the
 * terminal window / GUI app is just a convenience.
 *
 * `target` carries whichever fields the chosen kind needs: `cliBin` for
 * kind==='cli', `appPath`/`appLabel` for kind==='app'.
 */
export async function dispatchToAgent({ kind = 'cli', cliBin, appPath, appLabel, requirement, dryRun = false }, deps = {}) {
  const built = buildPrompt(requirement)
  if (!built.ok) {
    return { ok: false, briefMissing: true, error: `找不到 ${AGENT_BRIEF_PATH} —— 这份 brief 是开场白的主体，缺了就别派活。` }
  }
  const briefFile = writePromptFile(built.prompt)
  const promptBytes = Buffer.byteLength(built.prompt, 'utf8')

  if (kind === 'app') {
    const launch = await launchApp({ appPath, appLabel, prompt: built.prompt }, { ...deps, dryRun })
    return { ok: true, briefFile, promptBytes, ...launch }
  }

  const shellCommand = buildShellCommand({ cliBin, briefFile })
  const launch = await launchTerminal({ shellCommand }, { ...deps, dryRun })
  return { ok: true, briefFile, promptBytes, ...launch }
}
