// Orchestrates the actual work: npm install/build, .env bootstrap, docker
// compose, and starting/stopping the production server + web preview.
// Every function here is safe to call repeatedly (idempotent) — the console
// buttons can be clicked again without side effects piling up.
import fs from 'node:fs'
import http from 'node:http'
import https from 'node:https'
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
} from './paths.mjs'
import { ensureEnvFromExample, readEnvKeys, upsertEnv } from './envfile.mjs'
import { spawnStream } from './exec.mjs'
import { startDaemon, stopDaemon, isAlive, readPid, httpGetJson } from './proc.mjs'
import { dockerRunning, commandExists, dockerInstallHint, dockerStartHint } from './platform.mjs'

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

/** 用 Cloudflare 的 DoH（DNS over HTTPS）查一次 A 记录，拿到一个可以直连的
 * IP——不依赖本机解析器。查不到 / 超时就返回 null，调用方原样降级。 */
async function dohLookupIp(hostname, { timeoutMs = 4000 } = {}) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const resp = await fetch(
      `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(hostname)}&type=A`,
      { headers: { Accept: 'application/dns-json' }, signal: ctrl.signal },
    )
    if (!resp.ok) return null
    const data = await resp.json()
    const answers = Array.isArray(data.Answer) ? data.Answer : []
    const a = answers.find((x) => x && x.type === 1 && x.data)
    return a ? a.data : null
  } catch {
    return null
  } finally {
    clearTimeout(timer)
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

/**
 * HEAD 探测一个 URL，判断是不是真的可达（超时/证书/5xx 一律算不可达）。
 * 本机解析失败（ENOTFOUND/EAI_AGAIN）时不直接判死刑：借 DoH 拿一个 IP 再
 * 探一次边缘（见上面 dohLookupIp/probeViaIp 的注释）。三态结果：
 *   reachable=true,  dnsPending=false —— 本机解析+探测都正常，真可达
 *   reachable=true,  dnsPending=true  —— 本机解析不通，但边缘证实隧道活着
 *   reachable=false                   —— 边缘也确认不通（或 DoH 查不到/查不动），真不可达
 */
export function probeUrl(url, { timeoutMs = 5000 } = {}) {
  return new Promise((resolve) => {
    let parsed
    try {
      parsed = new URL(url)
    } catch {
      resolve({ reachable: false, status: null, error: '不是合法 URL', dnsPending: false })
      return
    }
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
        done({ reachable: res.statusCode < 500, status: res.statusCode, error: null, dnsPending: false })
      },
    )
    req.on('timeout', () => {
      req.destroy()
      done({ reachable: false, status: null, error: '超时', dnsPending: false })
    })
    req.on('error', async (err) => {
      const isDnsErr = err.code === 'ENOTFOUND' || err.code === 'EAI_AGAIN'
      if (!isDnsErr || parsed.protocol !== 'https:') {
        done({ reachable: false, status: null, error: err.message, dnsPending: false })
        return
      }
      const ip = await dohLookupIp(parsed.hostname)
      if (!ip) {
        // DoH 本身也查不到/查不动——老实报本机结果，不编造"传播中"
        done({ reachable: false, status: null, error: err.message, dnsPending: false })
        return
      }
      const viaEdge = await probeViaIp(parsed.hostname, ip, {
        path: parsed.pathname + parsed.search,
        timeoutMs,
      })
      done({
        reachable: viaEdge.reachable,
        status: viaEdge.status,
        error: viaEdge.reachable ? null : (viaEdge.error || (viaEdge.status ? `HTTP ${viaEdge.status}` : '边缘探测也不通')),
        // 只有"边缘证实活着，本机解析没跟上"才是这个态；边缘也不通 = 真死，
        // 不该再挂着"传播中"的乐观提示。
        dnsPending: viaEdge.reachable,
      })
    })
    req.end()
  })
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
  const serverResult = startServer({ apiPort })
  emit({
    type: 'log',
    line: serverResult.alreadyRunning
      ? `服务端已在运行 (pid ${serverResult.pid})，跳过重启`
      : `服务端已启动 (pid ${serverResult.pid})，端口 ${apiPort}，等待健康检查...`,
  })
  const healthy = await waitForServerHealth(apiPort, { timeoutMs: 30000 })
  if (!healthy) {
    step('start', 'fail')
    emit({ type: 'log', line: `服务端在 30 秒内没有通过健康检查，看看日志：deploy/run/server.log` })
    return { ok: false, failedAt: 'start', apiPort, webPort }
  }
  emit({ type: 'log', line: '服务端健康检查通过（数据库迁移在启动时自动完成）' })

  if (webBuildExists()) {
    const webResult = startWeb({ webPort })
    emit({
      type: 'log',
      line: webResult.alreadyRunning
        ? `Web 已在运行 (pid ${webResult.pid})，跳过重启`
        : `Web 已启动 (pid ${webResult.pid})，端口 ${webPort}，等待就绪...`,
    })
    const reachable = await waitForWebReachable(webPort, { timeoutMs: 15000 })
    emit({ type: 'log', line: reachable ? 'Web 已就绪' : 'Web 启动后仍未就绪，看看日志：deploy/run/web.log' })
  } else {
    emit({ type: 'log', line: '未找到 apps/web/dist，构建似乎没有产出 —— 检查上面的构建日志' })
  }
  step('start', 'ok')

  return { ok: true, apiPort, webPort }
}
