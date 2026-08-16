// Orchestrates the actual work: npm install/build, .env bootstrap, docker
// compose, and starting/stopping the production server + web preview.
// Every function here is safe to call repeatedly (idempotent) — the console
// buttons can be clicked again without side effects piling up.
import fs from 'node:fs'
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
import { dockerRunning, commandExists } from './platform.mjs'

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
  try {
    const text = fs.readFileSync(TUNNEL_LOG, 'utf8')
    const lines = text.split('\n').filter(Boolean)
    return lines.slice(-maxLines)
  } catch {
    return []
  }
}

/** Pulls the https://*.trycloudflare.com URL out of the tunnel log, if present. */
export function tunnelUrl() {
  const text = tunnelLogTail(200).join('\n')
  const m = text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/)
  return m ? m[0] : null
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
