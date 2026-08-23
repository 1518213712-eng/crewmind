// Orchestrates the actual work: npm install/build, .env bootstrap, docker
// compose, and starting/stopping the production server + web preview.
// Every function here is safe to call repeatedly (idempotent) — the console
// buttons can be clicked again without side effects piling up.
import fs from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import dns from 'node:dns'
import { execFile } from 'node:child_process'
import {
  REPO_ROOT,
  ENV_PATH,
  ENV_EXAMPLE_PATH,
  SERVER_DIR,
  WEB_DIR,
  WEB_DIST,
  TSX_BIN,
  VITE_BIN,
  SERVER_PID,
  SERVER_LOG,
  WEB_PID,
  WEB_LOG,
  TUNNEL_SCRIPT,
  TUNNEL_PID,
  TUNNEL_LOG,
  NAMED_TUNNEL_PID,
  NAMED_TUNNEL_LOG,
} from './paths.mjs'
import { ensureEnvFromExample, readEnvKeys, upsertEnv } from './envfile.mjs'
import { spawnStream } from './exec.mjs'
import { startDaemon, stopDaemon, isAlive, readPid, httpGetJson } from './proc.mjs'
import { dockerRunning, commandExists, dockerInstallHint, dockerStartHint } from './platform.mjs'
import { detectRunMode } from './release.mjs'

/** The two containers docker-compose.yml defines for 文档服务 (see its own comments for what each does). */
const DOC_SERVICES = ['gotenberg', 'onlyoffice']

export function ensureEnv() {
  const created = ensureEnvFromExample(ENV_PATH, ENV_EXAMPLE_PATH)
  return { created }
}

export function getPorts() {
  const values = readEnvKeys(ENV_PATH, ['PORT', 'CREWMIND_WEB_PORT'])
  const apiPort = Number(values.PORT) || 8787
  const webPort = Number(values.CREWMIND_WEB_PORT) || 5173
  return { apiPort, webPort }
}

export function saveEnvValues(values) {
  const clean = {}
  for (const [k, v] of Object.entries(values)) {
    if (typeof v === 'string') clean[k] = v
  }
  upsertEnv(ENV_PATH, clean)
  return clean
}

export async function npmInstall(emit) {
  emit({ type: 'log', line: '$ npm install' })
  const { code } = await spawnStream('npm', ['install'], { cwd: REPO_ROOT }, (line) => emit({ type: 'log', line }))
  return code === 0
}

export async function npmBuild(emit) {
  emit({ type: 'log', line: '$ npm run build' })
  const { code } = await spawnStream('npm', ['run', 'build'], { cwd: REPO_ROOT }, (line) => emit({ type: 'log', line }))
  return code === 0
}

export async function dockerComposeUp(emit) {
  const has = await commandExists('docker')
  if (!has) {
    emit({ type: 'log', line: '未检测到 docker 命令，跳过容器服务（Gotenberg / OnlyOffice）。文档预览会退化为本机 soffice（如果有）或不可用。' })
    return { skipped: true }
  }
  const running = await dockerRunning()
  if (!running) {
    emit({ type: 'log', line: 'docker 已安装但守护进程未运行，跳过容器服务。启动 docker 后回到"环境检查"重新确认，再点一次部署即可补上。' })
    return { skipped: true }
  }
  emit({ type: 'log', line: '$ docker compose up -d gotenberg onlyoffice' })
  const { code } = await spawnStream(
    'docker',
    ['compose', 'up', '-d', 'gotenberg', 'onlyoffice'],
    { cwd: REPO_ROOT },
    (line) => emit({ type: 'log', line }),
  )
  return { skipped: false, ok: code === 0 }
}

export async function dockerComposeStatus() {
  const has = await commandExists('docker')
  if (!has) return { available: false, services: [] }
  const running = await dockerRunning()
  if (!running) return { available: false, services: [] }
  return await new Promise((resolve) => {
    let out = ''
    spawnStream('docker', ['compose', 'ps', '--format', 'json'], { cwd: REPO_ROOT }, (line) => {
      out += line + '\n'
    }).then(() => {
      const services = []
      for (const line of out.split('\n')) {
        const trimmed = line.trim()
        if (!trimmed) continue
        try {
          const obj = JSON.parse(trimmed)
          services.push({ name: obj.Service, state: obj.State, status: obj.Status })
        } catch {
          // docker compose ps sometimes prints a single JSON array instead of
          // ndjson depending on version; try that too.
          try {
            const arr = JSON.parse(trimmed)
            if (Array.isArray(arr)) {
              for (const obj of arr) services.push({ name: obj.Service, state: obj.State, status: obj.Status })
            }
          } catch {
            // give up on this line
          }
        }
      }
      resolve({ available: true, services })
    })
  })
}

// --- 文档服务 (Gotenberg + OnlyOffice) --------------------------------------
//
// Separate from the "一键部署" docker step above (dockerComposeUp) so the
// console can offer a dedicated start/stop for just these two containers —
// the root cause this exists for is "docker/colima was never started, so
// docx preview/编辑 fails with an opaque `fetch failed`" (see
// apps/server/src/preview/index.ts's isDocServiceUnavailableError). Bringing
// docker itself up only ever runs `colima start` — never anything requiring
// sudo, and never an attempt to launch Docker Desktop programmatically.

/** Snapshot of just the two 文档服务 containers, plus enough about docker itself to explain a "not running" state. */
export async function docServiceStatus() {
  const dockerInstalled = await commandExists('docker')
  const colima = await commandExists('colima')
  if (!dockerInstalled) {
    return { dockerInstalled: false, dockerRunning: false, colimaInstalled: colima, services: [] }
  }
  const running = await dockerRunning()
  if (!running) {
    return { dockerInstalled: true, dockerRunning: false, colimaInstalled: colima, services: [] }
  }
  const status = await dockerComposeStatus()
  const services = status.services.filter((s) => DOC_SERVICES.includes(s.name))
  return { dockerInstalled: true, dockerRunning: true, colimaInstalled: colima, services }
}

/**
 * Brings docker itself up if needed (via `colima start` — ONLY when colima
 * is actually installed; otherwise this stops and tells the caller what to
 * run, it never touches Docker Desktop or anything needing sudo), then
 * `docker compose up -d gotenberg onlyoffice`.
 */
export async function startDocServices(emit) {
  const dockerInstalled = await commandExists('docker')
  if (!dockerInstalled) {
    emit({ type: 'log', line: `未检测到 docker 命令。${dockerInstallHint()}` })
    return { ok: false, reason: 'docker-not-installed' }
  }

  let running = await dockerRunning()
  if (!running) {
    const hasColima = await commandExists('colima')
    if (!hasColima) {
      emit({ type: 'log', line: `docker 已安装但未运行，且未检测到 colima —— ${dockerStartHint()}` })
      return { ok: false, reason: 'docker-not-running' }
    }
    emit({ type: 'log', line: '$ colima start   （首次启动可能要 30~60 秒，请耐心等待…）' })
    const { code } = await spawnStream('colima', ['start'], { cwd: REPO_ROOT }, (line) => emit({ type: 'log', line }))
    if (code !== 0) {
      emit({ type: 'log', line: `colima start 失败（退出码 ${code}）—— 看看上面的输出，或手动跑一次 colima start 排查` })
      return { ok: false, reason: 'colima-start-failed' }
    }
    running = await dockerRunning()
    if (!running) {
      emit({ type: 'log', line: 'colima start 报告成功，但 docker 仍未就绪 —— 稍等几秒，点「刷新状态」再试' })
      return { ok: false, reason: 'docker-still-down' }
    }
    emit({ type: 'log', line: 'docker 已就绪' })
  }

  emit({ type: 'log', line: `$ docker compose up -d ${DOC_SERVICES.join(' ')}` })
  const { code } = await spawnStream(
    'docker',
    ['compose', 'up', '-d', ...DOC_SERVICES],
    { cwd: REPO_ROOT },
    (line) => emit({ type: 'log', line }),
  )
  if (code !== 0) {
    emit({ type: 'log', line: `docker compose up 失败（退出码 ${code}）` })
    return { ok: false, reason: 'compose-up-failed' }
  }
  emit({ type: 'log', line: '文档服务容器已启动' })
  return { ok: true }
}

export async function stopDocServices(emit) {
  const dockerInstalled = await commandExists('docker')
  if (!dockerInstalled || !(await dockerRunning())) {
    emit({ type: 'log', line: 'docker 未运行，无需停止' })
    return { ok: true, skipped: true }
  }
  emit({ type: 'log', line: `$ docker compose stop ${DOC_SERVICES.join(' ')}` })
  const { code } = await spawnStream(
    'docker',
    ['compose', 'stop', ...DOC_SERVICES],
    { cwd: REPO_ROOT },
    (line) => emit({ type: 'log', line }),
  )
  if (code !== 0) {
    emit({ type: 'log', line: `docker compose stop 失败（退出码 ${code}）` })
    return { ok: false }
  }
  emit({ type: 'log', line: '文档服务容器已停止' })
  return { ok: true }
}

// --- server (API) -----------------------------------------------------------

export function serverPidStatus() {
  const pid = readPid(SERVER_PID)
  return { pid, alive: isAlive(pid) }
}

export async function serverHealth(apiPort) {
  const r = await httpGetJson(`http://127.0.0.1:${apiPort}/api/auth/bootstrap-status`, { timeoutMs: 2500 })
  return { healthy: r.ok, detail: r.json ?? r.error ?? null }
}

export function startServer({ apiPort }) {
  return startDaemon({
    pidFile: SERVER_PID,
    logFile: SERVER_LOG,
    command: process.execPath,
    args: [TSX_BIN, 'src/index.ts'],
    cwd: SERVER_DIR,
    env: { ...process.env, PORT: String(apiPort) },
  })
}

export async function stopServer() {
  return stopDaemon({ pidFile: SERVER_PID })
}

export async function waitForServerHealth(apiPort, { timeoutMs = 30000, intervalMs = 500 } = {}) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const { healthy } = await serverHealth(apiPort)
    if (healthy) return true
    await new Promise((r) => setTimeout(r, intervalMs))
  }
  return false
}

// --- web (production preview of the Vite build) -----------------------------

export function webPidStatus() {
  const pid = readPid(WEB_PID)
  return { pid, alive: isAlive(pid) }
}

export function webBuildExists() {
  return fs.existsSync(WEB_DIST) && fs.existsSync(`${WEB_DIST}/index.html`)
}

export async function webReachable(webPort) {
  const r = await httpGetJson(`http://127.0.0.1:${webPort}/`, { timeoutMs: 2500 })
  // index.html isn't JSON, so `ok` (2xx status) is the signal we care about.
  return r.ok
}

export function startWeb({ webPort }) {
  return startDaemon({
    pidFile: WEB_PID,
    logFile: WEB_LOG,
    command: process.execPath,
    args: [VITE_BIN, 'preview', '--host', '--strictPort', '--port', String(webPort)],
    cwd: WEB_DIR,
    env: process.env,
  })
}

export async function stopWeb() {
  return stopDaemon({ pidFile: WEB_PID })
}

export async function waitForWebReachable(webPort, { timeoutMs = 15000, intervalMs = 400 } = {}) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await webReachable(webPort)) return true
    await new Promise((r) => setTimeout(r, intervalMs))
  }
  return false
}

// ---------------------------------------------------------------------------
// 端口占用自动清理 —— 「服务器」页签的「启动」按钮 / 「一键部署」的启动步骤
//
// 根因（c0bdbac 那次只做了一半）：8787/5173 被别的进程占着时，以前的做法是
// 探测到占用就拒绝启动，把"清理端口"这件事扔给用户手动去做。这里把它接管
// 过来——探测到占用（复用 release.mjs 的 detectRunMode，它已经会区分
// none/managed/dev/other 四种情况）之后，除了两种情况都直接动手清理再启动：
//   1. 占用者其实就是总控台自己（console.mjs 进程或它的父进程链）——理论上
//      不可能发生（总控台监听的是 4321，不是 8787/5173），但做成显式护栏，
//      绝不能杀自己。
//   2. 占用者虽然不是"受管"（pid 文件对不上——比如 pid 文件丢了、或者是开发
//      者手动 npm run dev:server / dev:web 起的），但命令特征像这个服务本身
//      （server 命令行含 index.ts / tsx，web 命令行含 vite）且真的能通过健康
//      检查 / 可达性探测——说明它已经在健康地提供这个服务了，不杀不重启，
//      直接报告"已在运行"。
// 除此之外，占用者被视为"该清理的垃圾"（残留的旧实例、被随便起来占了端口的
// 别的程序……）：把它的完整命令行记进启动日志，SIGTERM，轮询到退出或 3 秒
// 超时后 SIGKILL 兜底，再确认端口真的空出来了，才把控制权交还调用方去启动。
// ---------------------------------------------------------------------------

function psPpid(pid) {
  return new Promise((resolve) => {
    execFile('ps', ['-o', 'ppid=', '-p', String(pid)], { timeout: 2000 }, (err, stdout) => {
      const n = Number(String(stdout || '').trim())
      resolve(Number.isInteger(n) && n > 1 ? n : null)
    })
  })
}

/** 总控台自己（当前这个 Node 进程，即 console.mjs）+ 它的全部父进程链（终端 /
 * login shell 等）。护栏①用：绝不杀这条链上的任何 pid。 */
async function ownPidChain(maxDepth = 16) {
  const chain = new Set([process.pid])
  let current = process.pid
  for (let i = 0; i < maxDepth; i++) {
    const ppid = await psPpid(current)
    if (!ppid || chain.has(ppid)) break
    chain.add(ppid)
    current = ppid
  }
  return chain
}

/** 占用者命令行长得像不像"这个服务本身"——不是精确匹配，只是给"健康实例"
 * 护栏加一道命令特征门槛，避免仅凭健康检查一项就放行。 */
const SERVICE_CMD_PATTERN = {
  api: /index\.ts|\btsx\b/,
  web: /\bvite\b/,
}

async function isOwnHealthyInstance(kind, port) {
  if (kind === 'api') return !!(await serverHealth(port)).healthy
  return await webReachable(port)
}

/** SIGTERM → 轮询到退出或 3 秒超时 → 仍活着就 SIGKILL 兜底，再等最多 2 秒确认
 * 真的死了。返回 true 表示这个 pid 现在确实不在了。 */
async function killOccupant(pid, emit, label) {
  emit({ type: 'log', line: `$ kill -TERM ${pid}   （清理占用 ${label} 端口的进程）` })
  try {
    process.kill(pid, 'SIGTERM')
  } catch {
    return true // 已经不在了
  }
  const termDeadline = Date.now() + 3000
  while (Date.now() < termDeadline) {
    if (!isAlive(pid)) return true
    await new Promise((r) => setTimeout(r, 150))
  }
  if (!isAlive(pid)) return true
  emit({ type: 'log', line: `pid ${pid} 在 3 秒内没有响应 SIGTERM，SIGKILL 兜底` })
  try {
    process.kill(pid, 'SIGKILL')
  } catch {
    return true
  }
  const killDeadline = Date.now() + 2000
  while (Date.now() < killDeadline) {
    if (!isAlive(pid)) return true
    await new Promise((r) => setTimeout(r, 100))
  }
  return !isAlive(pid)
}

/**
 * 端口占用时自动清理，供 console.mjs 的「启动」路由和 deployAll() 的启动步骤
 * 共用。`kind` 是 'api' 或 'web'，`port` 是它对应的端口，`apiPort`/`webPort`
 * 传完整的一对是因为 detectRunMode() 本来就要两个都探测一遍。
 *
 * 返回 { status, occupant, killedPid?, killedCommand? }，status 是下面五种
 * 之一：
 *   'clear'           没人占用（或者占用者就是总控台自己受管的实例）—— 调用方
 *                      照常走 startServer()/startWeb()
 *   'already-healthy' 占用者是这个服务自己健康在跑的实例（pid 文件对不上而
 *                      已）—— 不杀不重启，调用方应该跳过 start，直接当成功
 *   'cleaned'          清理干净了，端口现在真的空出来了 —— 调用方照常 start
 *   'guard-self'       占用者是总控台自己的进程链，拒绝清理，也别 start
 *   'cleanup-failed'   杀不掉，或者杀完发现端口又被别的进程占了 —— 别 start
 */
export async function reclaimPortIfNeeded({ kind, port, apiPort, webPort, emit = () => {} }) {
  const mode = await detectRunMode({ apiPort, webPort })
  const occupant = kind === 'api' ? mode.api : mode.web
  const label = kind === 'api' ? '服务端' : 'Web'

  if (!occupant.occupied || occupant.kind === 'managed') {
    return { status: 'clear', occupant }
  }

  const pid = occupant.pid
  const command = occupant.command || '未知命令'

  const chain = await ownPidChain()
  if (chain.has(pid)) {
    emit({ type: 'log', line: `[护栏] 端口 ${port} 的占用进程 pid ${pid} 是总控台自身进程链的一部分，拒绝清理，也不会启动${label}。` })
    return { status: 'guard-self', occupant }
  }

  const looksLikeSelf = SERVICE_CMD_PATTERN[kind].test(command)
  const healthy = looksLikeSelf && (await isOwnHealthyInstance(kind, port))
  if (looksLikeSelf && healthy) {
    emit({ type: 'log', line: `端口 ${port} 上已经是${label}的健康运行实例（pid ${pid}，命令：${command}）—— 已在运行，不清理、不重启。` })
    return { status: 'already-healthy', occupant }
  }

  emit({ type: 'log', line: `端口 ${port} 被占用（pid ${pid}，命令：${command}）—— 自动清理占用进程后启动${label}。` })
  const cleaned = await killOccupant(pid, emit, label)
  if (!cleaned) {
    emit({ type: 'log', line: `清理 pid ${pid} 失败（SIGKILL 后仍存活）—— 放弃启动${label}，请手动检查。` })
    return { status: 'cleanup-failed', occupant }
  }

  // 确认端口真的空出来了（极小概率的竞态：清理期间被别的进程抢占）。
  const after = await detectRunMode({ apiPort, webPort })
  const afterOccupant = kind === 'api' ? after.api : after.web
  if (afterOccupant.occupied) {
    emit({ type: 'log', line: `端口 ${port} 清理后仍被占用（pid ${afterOccupant.pid}）—— 放弃启动${label}，请手动检查。` })
    return { status: 'cleanup-failed', occupant: afterOccupant }
  }

  emit({ type: 'log', line: `已清理占用端口 ${port} 的进程 ${pid}（${command}）→ 正在启动${label}` })
  return { status: 'cleaned', occupant, killedPid: pid, killedCommand: command }
}

/** Generic "last N non-empty lines of a log file" — used to surface a real
 * error (not just "看日志") straight into the UI when a start attempt fails. */
function logTail(file, maxLines) {
  try {
    const text = fs.readFileSync(file, 'utf8')
    return text.split('\n').filter(Boolean).slice(-maxLines)
  } catch {
    return []
  }
}

export function serverLogTail(maxLines = 20) {
  return logTail(SERVER_LOG, maxLines)
}

export function webLogTail(maxLines = 20) {
  return logTail(WEB_LOG, maxLines)
}

export function tunnelAvailable() {
  return fs.existsSync(TUNNEL_SCRIPT)
}

// The tunnel script blocks forever (it waits on cloudflared until Ctrl-C), so
// it's managed as a background daemon like the server/web processes, not a
// one-shot streamed command. Its progress is read back from its log file.
export function tunnelPidStatus() {
  const pid = readPid(TUNNEL_PID)
  return { pid, alive: isAlive(pid) }
}

export function startTunnel() {
  return startDaemon({
    pidFile: TUNNEL_PID,
    logFile: TUNNEL_LOG,
    command: 'bash',
    args: [TUNNEL_SCRIPT],
    cwd: REPO_ROOT,
    env: process.env,
  })
}

export async function stopTunnel() {
  return stopDaemon({ pidFile: TUNNEL_PID })
}

export function tunnelLogTail(maxLines = 40) {
  return logTail(TUNNEL_LOG, maxLines)
}

/** Pulls the https://*.trycloudflare.com URL out of the tunnel log, if present. */
export function tunnelUrl() {
  const text = tunnelLogTail(200).join('\n')
  const m = text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/)
  return m ? m[0] : null
}

// ---------------------------------------------------------------------------
// 隧道实时探活 —— 根因：quick tunnel 每次重启域名都变，且进程一死 URL 就永久
// 失效。console 原来只看"控制台自己起的那个 pid 还活不活"，这在两个地方会
// 撒谎：
//   1. 隧道是用户在终端里手动跑 `./scripts/tunnel.sh` 起的（不受这里的 pid
//      文件管理），控制台会以为"没在跑"，即便它真的活着。
//   2. 进程还在（cloudflared 没崩），但它和 Cloudflare 边缘的连接掉了 ——
//      pid 存活 ≠ 域名可达（僵尸态：进程在、域名 000）。
// 权威 URL 来源是 `.env` 的 CREWMIND_ALLOWED_ORIGINS —— scripts/tunnel.sh
// 每次成功起隧道都会重写它，不管这次是控制台按钮起的还是用户手动跑的；
// TUNNEL_LOG 只在"控制台按钮启动"这条路径下才有内容，仅用作兜底。
// ---------------------------------------------------------------------------

/** .env 里 tunnel.sh 写入的公网地址（权威源，见上）。 */
export function tunnelEnvUrl() {
  const values = readEnvKeys(ENV_PATH, ['CREWMIND_ALLOWED_ORIGINS'])
  const raw = String(values.CREWMIND_ALLOWED_ORIGINS || '').trim()
  return raw ? raw.split(',')[0].trim() : null
}

// --- 本机 DNS 滞后 vs 隧道真死 --------------------------------------------
//
// 根因：本机（或本机上游路由器/ISP）解析器对一个刚出现的新 trycloudflare
// 子域名有几分钟的首次解析滞后，哪怕这条隧道在 Cloudflare 全球边缘早就能
// 访问了。probeUrl 之前只走本机解析，滞后期间会报 ENOTFOUND，UI 判"僵尸
// 态"，用户被引导去点"重启隧道"——重启会换一个新域名，滞后期从头计时，
// 于是死循环。
//
// 现场验证过一个关键、推翻最初设想的事实：*.trycloudflare.com 是泛域名
// （wildcard）DNS，所有子域名（不管隧道死活、甚至域名根本没被 cloudflared
// 用过）解析出来的 A 记录都是同一小撮 Cloudflare edge IP（如
// 104.16.230.132）。也就是说"DoH 查得到 A 记录"这件事本身分辨不出"隧道
// 活着但本机解析没跟上"和"隧道真的死了"——两种情况 DoH 给的答案完全一样
// （用一条当前活隧道的域名和一条已经作废的旧隧道域名各查一次 DoH 验证过，
// 结果一模一样）。
//
// 真正能分辨死活的信号是"拿 DoH 给的 IP、带着正确的 TLS SNI 和 HTTP Host
// 头直接发一次请求"——边缘认得这条隧道就 200，认不得就 530。这等价于
// `curl --resolve host:443:ip`。所以下面的 DoH 兜底不是"查一下记录存不存
// 在"，而是绕开本机解析器、用 DoH 给的 IP 做一次真实的边缘探测。
// ---------------------------------------------------------------------------

/** 用 Cloudflare 的 DoH（DNS over HTTPS）查一次 A 记录，返回全部 IP（去重后
 * 的字符串数组）——不依赖本机解析器。查不到 / 超时就返回空数组，调用方原样
 * 降级。 */
async function dohLookupIps(hostname, { timeoutMs = 4000 } = {}) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const resp = await fetch(
      `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(hostname)}&type=A`,
      { headers: { Accept: 'application/dns-json' }, signal: ctrl.signal },
    )
    if (!resp.ok) return []
    const data = await resp.json()
    const answers = Array.isArray(data.Answer) ? data.Answer : []
    const ips = answers.filter((x) => x && x.type === 1 && x.data).map((x) => x.data)
    return [...new Set(ips)]
  } catch {
    return []
  } finally {
    clearTimeout(timer)
  }
}

/** 只要第一个 A 记录——ENOTFOUND 兜底路径（历史上唯一需要的形状）用这个。 */
async function dohLookupIp(hostname, opts) {
  const ips = await dohLookupIps(hostname, opts)
  return ips[0] || null
}

/** 本机解析器（含本机上游路由器/ISP 的缓存）眼里这个域名是什么 IP——不经过
 * DoH，就是 Node 默认的 dns.lookup。查不到就返回 null，调用方原样降级（说明
 * 本机自己都解析不出来，走既有的 ENOTFOUND 分支，不归这里管）。 */
async function localResolvedIp(hostname) {
  try {
    const { address } = await dns.promises.lookup(hostname)
    return address || null
  } catch {
    return null
  }
}

/** 对一个 IP 直接发 HTTPS HEAD 请求，但 TLS SNI（servername）和 HTTP Host 头
 * 都用 hostname —— 绕开本机 DNS，等价于 `curl --resolve host:443:ip`，同时
 * 证书校验仍然按 hostname 走（Node 的 TLS 校验用的是 servername，不是连接
 * 目标 IP），不会因为直连 IP 就误报证书错误。 */
function probeViaIp(hostname, ip, { path = '/', timeoutMs = 5000 } = {}) {
  return new Promise((resolve) => {
    let settled = false
    const done = (result) => {
      if (settled) return
      settled = true
      resolve(result)
    }
    const req = https.request(
      {
        host: ip,
        port: 443,
        path,
        method: 'HEAD',
        servername: hostname,
        headers: { Host: hostname },
        timeout: timeoutMs,
      },
      (res) => {
        res.resume()
        done({ reachable: res.statusCode < 500, status: res.statusCode, error: null })
      },
    )
    req.on('timeout', () => {
      req.destroy()
      done({ reachable: false, status: null, error: '超时' })
    })
    req.on('error', (err) => done({ reachable: false, status: null, error: err.message }))
    req.end()
  })
}

/** 本机 HEAD 探测的原始结果，不做任何 DNS 校验——probeUrl 的第一步。 */
function localHeadProbe(parsed, timeoutMs) {
  return new Promise((resolve) => {
    const lib = parsed.protocol === 'https:' ? https : http
    let settled = false
    const done = (result) => {
      if (settled) return
      settled = true
      resolve(result)
    }
    const req = lib.request(
      parsed,
      { method: 'HEAD', timeout: timeoutMs },
      (res) => {
        res.resume()
        // trycloudflare 隧道死掉时，Cloudflare 边缘节点会返回 502/530 这类
        // "上游连不上"错误——那也是不可达，不能只看"有没有响应"。
        done({ reachable: res.statusCode < 500, status: res.statusCode, error: null, isDnsErr: false })
      },
    )
    req.on('timeout', () => {
      req.destroy()
      done({ reachable: false, status: null, error: '超时', isDnsErr: false })
    })
    req.on('error', (err) => {
      const isDnsErr = err.code === 'ENOTFOUND' || err.code === 'EAI_AGAIN'
      done({ reachable: false, status: null, error: err.message, isDnsErr })
    })
    req.end()
  })
}

/**
 * HEAD 探测一个 URL，判断是不是真的可达（超时/证书/5xx 一律算不可达）。
 * 四态结果：
 *   reachable=true,  dnsPending=false, staleLocalDns=false —— 本机解析+探测都正常，真可达
 *   reachable=true,  dnsPending=true,  staleLocalDns=false —— 本机彻底解析不到域名（ENOTFOUND），
 *                                                              但边缘证实隧道活着（老三态，不动）
 *   reachable=true,  staleLocalDns=true                    —— 本机解析出了一个 IP，但这个 IP 不在
 *                                                              DoH 权威记录里（本机/路由器缓存旧
 *                                                              地址），用权威 IP 直连验证过，真的
 *                                                              全球在线，只是本机连错了节点
 *   reachable=false                                         —— 边缘也确认不通（或 DoH 查不到/查
 *                                                              不动/两边都对不上），真不可达
 *
 * 本机解析失败（ENOTFOUND/EAI_AGAIN）走老的 DoH 兜底分支，原样不动。本机
 * 解析出了 IP 的情况（不管这次 HEAD 是 200、TLS 错、连接拒绝还是超时）都要
 * 拿这个 IP 跟 DoH 权威 A 记录核对一遍——路由器/ISP 换 NS 前缓存的停靠页 IP
 * 可能会让本机连上完全无关的节点，TLS 报错是这样，停靠页 200（但内容不对）
 * 也是这样，两种都不能直接采信本机探测结果。
 */
export async function probeUrl(url, { timeoutMs = 5000 } = {}) {
  let parsed
  try {
    parsed = new URL(url)
  } catch {
    return { reachable: false, status: null, error: '不是合法 URL', dnsPending: false, staleLocalDns: false }
  }

  const local = await localHeadProbe(parsed, timeoutMs)

  // 本机彻底解析不到域名——老的"DNS 传播中"分支，不动。
  if (local.isDnsErr) {
    if (parsed.protocol !== 'https:') {
      return { reachable: false, status: null, error: local.error, dnsPending: false, staleLocalDns: false }
    }
    const edgeIp = await dohLookupIp(parsed.hostname)
    if (!edgeIp) {
      // DoH 本身也查不到/查不动——老实报本机结果，不编造"传播中"
      return { reachable: false, status: null, error: local.error, dnsPending: false, staleLocalDns: false }
    }
    const viaEdge = await probeViaIp(parsed.hostname, edgeIp, {
      path: parsed.pathname + parsed.search,
      timeoutMs,
    })
    return {
      reachable: viaEdge.reachable,
      status: viaEdge.status,
      error: viaEdge.reachable ? null : (viaEdge.error || (viaEdge.status ? `HTTP ${viaEdge.status}` : '边缘探测也不通')),
      // 只有"边缘证实活着，本机解析没跟上"才是这个态；边缘也不通 = 真死，
      // 不该再挂着"传播中"的乐观提示。
      dnsPending: viaEdge.reachable,
      staleLocalDns: false,
    }
  }

  // 本机解析出了一个 IP——不管刚才这次 HEAD 是成功还是失败，都要跟 DoH 权威
  // 记录核对一下这个 IP 对不对，才能决定采不采信本机结果。
  const [localIp, edgeIps] = await Promise.all([
    localResolvedIp(parsed.hostname),
    dohLookupIps(parsed.hostname, { timeoutMs: Math.max(timeoutMs, 4000) }),
  ])

  if (!localIp || edgeIps.length === 0) {
    // 没法核对（本机反常地查不到，或 DoH 查不到/查不动）——老实报本机结果，
    // 不编造新状态。
    return { reachable: local.reachable, status: local.status, error: local.error, dnsPending: false, staleLocalDns: false }
  }

  if (edgeIps.includes(localIp)) {
    // 本机解析的 IP 就在权威记录里——本机结果可信，不管它是成功还是失败。
    return { reachable: local.reachable, status: local.status, error: local.error, dnsPending: false, staleLocalDns: false }
  }

  // IP 对不上权威记录：本机（或本机上游路由器/ISP）缓存了旧地址，连的是
  // 完全无关的节点——刚才那次本机探测不管是 TLS 错、连接拒绝，还是"看着像
  // 200 但其实是停靠页"，都不能采信，一律走这条分支重新用权威 IP 验证。
  const edgeIp = edgeIps[0]
  const viaEdge = await probeViaIp(parsed.hostname, edgeIp, {
    path: parsed.pathname + parsed.search,
    timeoutMs,
  })
  if (viaEdge.reachable) {
    return {
      reachable: true,
      status: viaEdge.status,
      error: null,
      dnsPending: false,
      staleLocalDns: true,
      localIp,
      edgeIp,
    }
  }
  // 权威 IP 直连也不通——没法证明"全球已上线"，只能老实报不可达；但绝不能
  // 把刚才那次可能是假象的本机结果（比如停靠页 200）当真。
  return {
    reachable: false,
    status: null,
    error: local.error || viaEdge.error || (viaEdge.status ? `边缘 HTTP ${viaEdge.status}` : '本机解析地址与权威记录不一致，边缘也探测不通'),
    dnsPending: false,
    staleLocalDns: false,
  }
}

/** 扫描系统里*任何*正在跑的 cloudflared 隧道进程，不限于控制台自己起的那个
 * ——用户手动在终端跑的 `./scripts/tunnel.sh` 也要能被看见。pgrep 在极少数
 * 精简 Linux 上可能没装，探测失败就当没找到，不影响其余状态判断。 */
export function anyCloudflaredPids() {
  return new Promise((resolve) => {
    execFile('pgrep', ['-f', 'cloudflared tunnel'], { timeout: 3000 }, (err, stdout) => {
      if (err && err.code !== 1) {
        // code 1 = pgrep 正常运作但没匹配到任何进程；其它错误（如命令不存在）
        // 就老实说“不知道”，不要谎报 0 个。
        resolve(null)
        return
      }
      const pids = String(stdout || '')
        .trim()
        .split('\n')
        .filter(Boolean)
        .map(Number)
        .filter((n) => Number.isInteger(n) && n > 0)
      resolve(pids)
    })
  })
}

/** 批量查父 pid（ppid），一次 `ps` 调用查完，不逐个查。查不到的 pid 不会出
 * 现在返回的 Map 里。 */
function getPpids(pids) {
  return new Promise((resolve) => {
    if (!pids || pids.length === 0) {
      resolve(new Map())
      return
    }
    execFile('ps', ['-o', 'pid=,ppid=', '-p', pids.join(',')], { timeout: 3000 }, (err, stdout) => {
      const map = new Map()
      if (!err) {
        for (const line of String(stdout || '').trim().split('\n')) {
          const parts = line.trim().split(/\s+/)
          if (parts.length < 2) continue
          const p = Number(parts[0])
          const pp = Number(parts[1])
          if (Number.isInteger(p) && Number.isInteger(pp)) map.set(p, pp)
        }
      }
      resolve(map)
    })
  })
}

/**
 * 把 anyCloudflaredPids() 找到的 cloudflared 进程，按"是不是总控台自己管的
 * 那条隧道的子进程"分类——根因：startTunnel() 起的是 `bash
 * scripts/tunnel.sh`（这个 pid 才写进 TUNNEL_PID），tunnel.sh 自己在脚本里
 * 又 `cloudflared tunnel ... &` 出另一个 pid。pgrep -f "cloudflared tunnel"
 * 只认得后者，于是同一条受管隧道被拆成"总控台 pid"（tunnel.sh）+ "游离
 * pid"（其实是它自己的 cloudflared 子进程）两条，界面看着像多了一条陌生
 * 隧道。用 ppid 把"确实是这个受管 tunnel.sh 生出来的 cloudflared"合并回受
 * 管那条，剩下 ppid 对不上受管 pid 的才是真游离（比如在另一个终端手动另
 * 起的隧道）。
 *
 * managedPid 传 null（或对应进程已经不在跑）时，不做任何合并，pgrep 找到
 * 的全都算游离——这本来就是"没有受管隧道在跑"的情况。
 */
export async function classifyCloudflaredPids(managedPid) {
  const raw = await anyCloudflaredPids()
  if (raw === null) return { pids: null, managedChildPids: [], strayPids: null }
  if (!managedPid || raw.length === 0) return { pids: raw, managedChildPids: [], strayPids: raw }
  const ppidMap = await getPpids(raw)
  const managedChildPids = raw.filter((p) => ppidMap.get(p) === managedPid)
  const strayPids = raw.filter((p) => ppidMap.get(p) !== managedPid)
  return { pids: raw, managedChildPids, strayPids }
}

/**
 * 隧道的完整实时状态：进程 + 权威 URL + 真实可达性。给「服务器」页签用。
 *   managedAlive     — 控制台自己管的那个隧道进程（tunnel.sh 本身）是否还活着
 *   managedChildPids — tunnel.sh 自己生出来的 cloudflared 子进程（同一条受管
 *                      隧道，不是游离——见 classifyCloudflaredPids 的注释）
 *   strayPids        — 真正跟受管隧道无亲缘关系的 cloudflared 隧道进程
 *   url              — 当前应该有效的公网地址（.env 权威，兜底读 TUNNEL_LOG）
 *   reachable        — 对 url 的探测结果（本机探测，或本机 DNS 没跟上时借
 *                      DoH 直连边缘验证——见 probeUrl 顶部注释）
 *   dnsPending       — true 时表示"本机解析没跟上，但边缘证实隧道其实活着"，
 *                      不是"该重启"的信号
 *   zombie           — 进程（受管或游离）都在跑，但边缘也确认不通 —— 该重启了
 */
export async function tunnelStatus() {
  if (!tunnelAvailable()) return { available: false }
  const { pid, alive: managedAlive } = tunnelPidStatus()
  const classified = await classifyCloudflaredPids(managedAlive ? pid : null)
  const strayPids = classified.strayPids || []
  const managedChildPids = classified.managedChildPids || []
  const anyProcessAlive = managedAlive || strayPids.length > 0 || managedChildPids.length > 0
  const url = tunnelEnvUrl() || tunnelUrl()
  let reach = { reachable: false, status: null, error: url ? null : '没有已知地址', dnsPending: false }
  if (url) reach = await probeUrl(url)
  return {
    available: true,
    managedPid: pid,
    managedAlive,
    strayPids,
    managedChildPids,
    anyProcessAlive,
    url,
    reachable: reach.reachable,
    reachStatus: reach.status,
    reachError: reach.error,
    dnsPending: !!reach.dnsPending,
    staleLocalDns: !!reach.staleLocalDns,
    zombie: anyProcessAlive && !reach.reachable,
    logTail: tunnelLogTail(60),
  }
}

/**
 * 重启隧道：杀掉旧的（受管的 + 任何游离的 cloudflared 隧道进程）→ 重新跑
 * scripts/tunnel.sh → 新地址覆盖 .env。这就是为什么按钮必须在 UI 上明示
 * "重启后地址会变，旧链接作废" —— 这是这个操作的本意，不是副作用。
 *
 * 依赖全部可注入（deps），方便在不真正杀队友隧道、不真正起新隧道的前提下
 * 用桩函数验证编排顺序（详见 deploy 自测报告）。默认值就是真实实现。
 */
export async function restartTunnel({
  findStray = anyCloudflaredPids,
  killPid = (pid) => {
    try {
      process.kill(pid, 'SIGTERM')
      return true
    } catch {
      return false
    }
  },
  stopManaged = stopTunnel,
  start = startTunnel,
  waitMs = 500,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
} = {}) {
  const before = (await findStray()) || []
  await stopManaged()
  const killed = []
  for (const pid of before) {
    if (killPid(pid)) killed.push(pid)
  }
  if (killed.length > 0) await sleep(waitMs)
  const result = start()
  return { ...result, killedPids: killed }
}

// ---------------------------------------------------------------------------
// 正式域名（Cloudflare named tunnel）—— crew-mind.xyz
//
// 和上面的 quick tunnel 是两条完全独立的通道，别搞混：
//   - quick tunnel（scripts/tunnel.sh）：每次启动换一个随机 trycloudflare.com
//     域名，只在总控台按钮这一条路径下起，进程一定是总控台自己 spawn 的。
//   - named tunnel：域名固定（.env 的 CREWMIND_PUBLIC_DOMAIN，缺省
//     crew-mind.xyz），配置在 ~/.cloudflared/config.yml（隧道名 .env 的
//     CREWMIND_NAMED_TUNNEL，缺省 crewmind）。**多半不是总控台起的**——
//     常见情况是用户自己在终端里手动 `cloudflared tunnel run crewmind`
//     跑着，总控台只是去"看见"它、并且提供一个按钮方便重启/停止。
//
// 这决定了这里的 pid 管理策略必须和 quick tunnel 不一样：quick tunnel 的
// stopTunnel() 只管自己 pid 文件里那个，游离的交给 restartTunnel() 单独
// 处理；这里 stopNamedTunnel()/restartNamedTunnel() 默认就会去杀 pgrep 能
// 找到的任何匹配进程（不只是总控台自己起的），因为对 named tunnel 而言
// "游离"才是常态，只处理受管 pid 会让停止/重启按钮在最常见的场景下什么
// 都不做。**这也是为什么这几个函数全部把依赖做成可注入参数**——真实实现
// 会杀掉真实进程，自动化验证必须传桩函数（见 docs/PUBLISH.md 和这次改动
// 的验证报告），绝不能真的对着用户手动起的隧道跑一遍。
// ---------------------------------------------------------------------------

/** .env 的 CREWMIND_PUBLIC_DOMAIN，缺省 crew-mind.xyz。 */
export function publicDomain() {
  const { CREWMIND_PUBLIC_DOMAIN } = readEnvKeys(ENV_PATH, ['CREWMIND_PUBLIC_DOMAIN'])
  return String(CREWMIND_PUBLIC_DOMAIN || '').trim() || 'crew-mind.xyz'
}

/** .env 的 CREWMIND_NAMED_TUNNEL，缺省 crewmind。 */
export function namedTunnelName() {
  const { CREWMIND_NAMED_TUNNEL } = readEnvKeys(ENV_PATH, ['CREWMIND_NAMED_TUNNEL'])
  return String(CREWMIND_NAMED_TUNNEL || '').trim() || 'crewmind'
}

/** 总控台自己按钮启动的那个 named tunnel 进程（如果有）。 */
export function namedTunnelPidStatus() {
  const pid = readPid(NAMED_TUNNEL_PID)
  return { pid, alive: isAlive(pid) }
}

/**
 * pgrep 系统里*任何*匹配 `cloudflared tunnel run <name>` 的进程 —— 不限于
 * 总控台自己起的那个。startNamedTunnel() 直接 spawn `cloudflared` 本体
 * （不像 quick tunnel 那样套一层 bash 脚本），所以受管 pid 就是 cloudflared
 * 自己的 pid，会原样出现在这份列表里，不需要再做 ppid 归并。
 *
 * 根因排查过一个坑：`pgrep -f "cloudflared tunnel run <name>"` 的搜索模式
 * 本身，一字不差地出现在 pgrep 这次调用自己的命令行里（argv 就是
 * `pgrep -f cloudflared tunnel run <name>`）。这份心跳每 8/15 秒都会调用
 * 一次，一旦有两次调用前后脚并发（多个页签同时开着「服务器」页签、或者
 * 心跳轮询和用户手动点刷新撞在一起），先跑的那个 pgrep 进程还没退出，后
 * 跑的那个就会把前一个 pgrep 自己的 argv 当成"匹配上的隧道进程"，互相当
 * 成对方的"游离 pid"——现场验证过，并发跑三次 pgrep 能看到彼此的 pid 混进
 * 结果里。加一个 `^` 锚定开头就能根治：`cloudflared tunnel run <name>` 是
 * 真隧道进程命令行的第一个词，而 pgrep 自己的命令行永远以 `pgrep` 开头，
 * 锚定后两者不可能互相匹配（现场验证过：并发跑多次只返回真实的隧道 pid）。
 */
export function namedCloudflaredPids(name) {
  return new Promise((resolve) => {
    execFile('pgrep', ['-f', `^cloudflared tunnel run ${name}`], { timeout: 3000 }, (err, stdout) => {
      if (err && err.code !== 1) {
        resolve(null) // 探测失败（比如没装 pgrep），老实说"不知道"
        return
      }
      const pids = String(stdout || '')
        .trim()
        .split('\n')
        .filter(Boolean)
        .map(Number)
        .filter((n) => Number.isInteger(n) && n > 0)
      resolve(pids)
    })
  })
}

/** 进程状态摘要：受管 pid + 游离 pid（多半是用户手动起的）+ 综合的"有没有在跑"。 */
export async function namedTunnelProcessSummary() {
  const name = namedTunnelName()
  const { pid, alive: managedAlive } = namedTunnelPidStatus()
  const all = await namedCloudflaredPids(name)
  const pidsKnown = all !== null
  const strayPids = pidsKnown ? all.filter((p) => p !== pid) : []
  const alive = managedAlive || strayPids.length > 0
  return { name, pid, managedAlive, strayPids, pidsKnown, alive }
}

/**
 * 完整状态：进程 + 真实可达性探测（复用 quick tunnel 用的同一个 probeUrl，
 * 四态：可达 / DNS 传播中（边缘已确认但本机彻底解析不到域名）/ 本机 DNS
 * 缓存旧地址（staleLocalDns：本机解析出的 IP 跟 DoH 权威记录对不上，但用
 * 权威 IP 直连验证过，全球确实在线）/ 真不可达）。这个探测比进程检查贵，
 * 只在「服务器」页签自己的轮询或用户点刷新时调用，不挂在常规 8 秒心跳上
 * （同 quick tunnel 的设计取舍）。
 */
export async function namedTunnelStatus() {
  const domain = publicDomain()
  const url = `https://${domain}`
  const proc = await namedTunnelProcessSummary()
  let reach = { reachable: false, status: null, error: '进程未运行', dnsPending: false }
  if (proc.alive) reach = await probeUrl(url)
  return {
    domain,
    tunnelName: proc.name,
    url,
    pid: proc.pid,
    managedAlive: proc.managedAlive,
    strayPids: proc.strayPids,
    pidsKnown: proc.pidsKnown,
    alive: proc.alive,
    reachable: reach.reachable,
    reachStatus: reach.status,
    reachError: reach.error,
    dnsPending: !!reach.dnsPending,
    staleLocalDns: !!reach.staleLocalDns,
    localIp: reach.localIp || null,
    edgeIp: reach.edgeIp || null,
    zombie: proc.alive && !reach.reachable,
    logTail: logTail(NAMED_TUNNEL_LOG, 60),
  }
}

/**
 * 启动 named tunnel：先看有没有任何匹配进程已经在跑（不管是不是总控台起
 * 的）——有就报「已在运行」，不重复 spawn 第二个连到同一条隧道的
 * cloudflared（同一条隧道可以有多个 connector，但总控台没有理由主动制造
 * 这种冗余）。真的要新起才 nohup 拉起 `cloudflared tunnel run <name>`。
 *
 * 依赖可注入，默认值就是真实实现——自动化验证传桩函数，见文件顶部说明。
 */
export async function startNamedTunnel({
  findExisting = () => namedCloudflaredPids(namedTunnelName()),
  spawn = () =>
    startDaemon({
      pidFile: NAMED_TUNNEL_PID,
      logFile: NAMED_TUNNEL_LOG,
      command: 'cloudflared',
      args: ['tunnel', 'run', namedTunnelName()],
      cwd: REPO_ROOT,
      env: process.env,
    }),
} = {}) {
  const existing = (await findExisting()) || []
  if (existing.length > 0) return { alreadyRunning: true, pid: existing[0], external: true }
  return spawn()
}

/**
 * 停止 named tunnel：先停总控台自己 pid 文件管的那个（如果有），再杀
 * pgrep 找到的任何匹配进程——**包括用户自己在终端起的那个**，这是有意的
 * （见文件顶部说明：对 named tunnel 而言"游离"才是常态）。域名本身不受
 * 影响（DNS 记录指向隧道，不是指向某个进程），下次「启动」会用同一个域名
 * 重新连上。
 */
export async function stopNamedTunnel({
  managedStop = () => stopDaemon({ pidFile: NAMED_TUNNEL_PID }),
  findStray = () => namedCloudflaredPids(namedTunnelName()),
  killPid = (pid) => {
    try {
      process.kill(pid, 'SIGTERM')
      return true
    } catch {
      return false
    }
  },
} = {}) {
  const managed = await managedStop()
  const stray = (await findStray()) || []
  const killedStray = stray.filter((pid) => killPid(pid))
  return { ...managed, killedStray }
}

/**
 * 重启 = 停止 + 重新启动。和 quick tunnel 的重启不同，**地址不会变**——
 * DNS 记录（crew-mind.xyz → 这条 named tunnel）是固定配置，不是进程决定
 * 的，杀掉重连用的还是同一个域名。UI 文案要把这一点说清楚，这是 named
 * tunnel 相对 quick tunnel 的核心优势。
 */
export async function restartNamedTunnel({ stop = stopNamedTunnel, start = startNamedTunnel, waitMs = 800, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const stopped = await stop()
  await sleep(waitMs)
  const started = await start()
  return { stopped, started }
}

// --- the whole "一键部署" flow -----------------------------------------------

/**
 * Runs the full deploy sequence, emitting {type:'step', id, status} and
 * {type:'log', line} events as it goes. Every step is safe to re-run: npm
 * install/build are naturally idempotent, ensureEnv() never overwrites an
 * existing .env, docker compose up -d only touches what changed, and
 * starting an already-running server/web process is a no-op.
 */
export async function deployAll(emit) {
  const step = (id, status, detail) => emit({ type: 'step', id, status, detail })

  step('env', 'running')
  const { created } = ensureEnv()
  emit({ type: 'log', line: created ? '已从 .env.example 生成 .env（请在"环境变量"里检查/补全）' : '.env 已存在，不覆盖，跳过生成' })
  step('env', 'ok')

  step('install', 'running')
  const installOk = await npmInstall(emit)
  step('install', installOk ? 'ok' : 'fail')
  if (!installOk) return { ok: false, failedAt: 'install' }

  step('build', 'running')
  const buildOk = await npmBuild(emit)
  step('build', buildOk ? 'ok' : 'fail')
  if (!buildOk) return { ok: false, failedAt: 'build' }

  step('docker', 'running')
  const dockerResult = await dockerComposeUp(emit)
  step('docker', dockerResult.skipped ? 'skipped' : dockerResult.ok ? 'ok' : 'fail')

  step('start', 'running')
  const { apiPort, webPort } = getPorts()

  // 端口被占用（残留旧实例、开发者手动起的 dev 进程……）时自动清理再启动，
  // 不用手动 —— 见 reclaimPortIfNeeded() 顶部注释。护栏拦下或清理失败时中止
  // 整个「一键部署」，不去 spawn 一个绑不上端口、秒退的托管实例。
  const apiReclaim = await reclaimPortIfNeeded({ kind: 'api', port: apiPort, apiPort, webPort, emit })
  if (apiReclaim.status === 'guard-self' || apiReclaim.status === 'cleanup-failed') {
    step('start', 'fail')
    return { ok: false, failedAt: 'port-guard', apiPort, webPort, occupiedBy: apiReclaim.occupant }
  }

  let healthy
  if (apiReclaim.status === 'already-healthy') {
    healthy = true
  } else {
    const serverResult = startServer({ apiPort })
    emit({
      type: 'log',
      line: serverResult.alreadyRunning
        ? `服务端已在运行 (pid ${serverResult.pid})，跳过重启`
        : `服务端已启动 (pid ${serverResult.pid})，端口 ${apiPort}，等待健康检查...`,
    })
    healthy = await waitForServerHealth(apiPort, { timeoutMs: 30000 })
    if (!healthy) {
      step('start', 'fail')
      emit({ type: 'log', line: `服务端在 30 秒内没有通过健康检查，看看日志：deploy/run/server.log` })
      return { ok: false, failedAt: 'start', apiPort, webPort }
    }
    emit({ type: 'log', line: '服务端健康检查通过（数据库迁移在启动时自动完成）' })
  }

  if (webBuildExists()) {
    const webReclaim = await reclaimPortIfNeeded({ kind: 'web', port: webPort, apiPort, webPort, emit })
    if (webReclaim.status === 'guard-self' || webReclaim.status === 'cleanup-failed') {
      step('start', 'fail')
      return { ok: false, failedAt: 'port-guard', apiPort, webPort, occupiedBy: webReclaim.occupant }
    }
    if (webReclaim.status === 'already-healthy') {
      emit({ type: 'log', line: `Web 已在运行（pid ${webReclaim.occupant.pid}），跳过重启` })
    } else {
      const webResult = startWeb({ webPort })
      emit({
        type: 'log',
        line: webResult.alreadyRunning
          ? `Web 已在运行 (pid ${webResult.pid})，跳过重启`
          : `Web 已启动 (pid ${webResult.pid})，端口 ${webPort}，等待就绪...`,
      })
      const reachable = await waitForWebReachable(webPort, { timeoutMs: 15000 })
      emit({ type: 'log', line: reachable ? 'Web 已就绪' : 'Web 启动后仍未就绪，看看日志：deploy/run/web.log' })
    }
  } else {
    emit({ type: 'log', line: '未找到 apps/web/dist，构建似乎没有产出 —— 检查上面的构建日志' })
  }
  step('start', 'ok')

  return { ok: true, apiPort, webPort }
}
