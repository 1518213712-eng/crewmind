#!/usr/bin/env node
// Crewmind 控制台 — a zero-third-party-dependency local web GUI for
// deploying and running Crewmind. Binds 127.0.0.1 only. Double-click
// entries: "Crewmind 控制台.command" (mac) / crewmind-console.sh (linux)
// both just `exec node console.mjs`.
import http from 'node:http'
import { URL } from 'node:url'
import fs from 'node:fs'
import crypto from 'node:crypto'

import { REPO_ROOT, RUN_DIR, ENV_PATH } from './lib/paths.mjs'
import { renderPage } from './lib/page.mjs'
import { runAllChecks } from './lib/checks.mjs'
import { detectMigrationBundle } from './lib/migration.mjs'
import { ENV_FIELDS } from './lib/envfields.mjs'
import { readEnvKeys, upsertEnv } from './lib/envfile.mjs'
import { openBrowser } from './lib/platform.mjs'
import {
  ensureEnv,
  getPorts,
  saveEnvValues,
  deployAll,
  dockerComposeStatus,
  serverPidStatus,
  serverHealth,
  webPidStatus,
  webBuildExists,
  webReachable,
  startServer,
  startWeb,
  stopServer,
  stopWeb,
  waitForServerHealth,
  waitForWebReachable,
  tunnelAvailable,
  tunnelPidStatus,
  tunnelUrl,
  tunnelLogTail,
  startTunnel,
  stopTunnel,
  docServiceStatus,
  startDocServices,
  stopDocServices,
} from './lib/runtime.mjs'

fs.mkdirSync(RUN_DIR, { recursive: true })

// .env should exist from the very first page load, even before anyone
// clicks "deploy" — the env panel needs somewhere to read/write values.
ensureEnv()

// ---------------------------------------------------------------------------
// Owner key — the machine credential for the Owner API (总控 → 服务端).
// Read CREWMIND_OWNER_KEY from .env at startup; if missing, generate a random
// 32-byte hex key and write it back. The key never reaches the browser: the
// console proxies /api/owner/* to the Crewmind server and attaches the
// X-Owner-Key header itself.
// ---------------------------------------------------------------------------
function ensureOwnerKey() {
  const { CREWMIND_OWNER_KEY } = readEnvKeys(ENV_PATH, ['CREWMIND_OWNER_KEY'])
  if (CREWMIND_OWNER_KEY) return { key: CREWMIND_OWNER_KEY, generated: false }
  const key = crypto.randomBytes(32).toString('hex')
  upsertEnv(ENV_PATH, { CREWMIND_OWNER_KEY: key })
  console.log('[console] 已生成 CREWMIND_OWNER_KEY 并写入 .env（重启服务端后生效）')
  return { key, generated: true }
}
const ownerKey = ensureOwnerKey()

/**
 * Streams a /api/owner/* request through to the Crewmind server on
 * 127.0.0.1:<PORT>, adding the X-Owner-Key header. Passes the upstream status
 * straight back (the page treats 404 as「服务端未就绪」). When the server
 * itself is unreachable, answers 503 with { notReady: true } so the UI can
 * show the same not-ready state instead of a hard error.
 */
function proxyOwner(req, res, url) {
  const { apiPort } = getPorts()
  const headers = { 'x-owner-key': ownerKey.key }
  if (req.headers['content-type']) headers['content-type'] = req.headers['content-type']
  if (req.headers['content-length']) headers['content-length'] = req.headers['content-length']
  const upstream = http.request(
    { host: '127.0.0.1', port: apiPort, method: req.method, path: url.pathname + url.search, headers, timeout: 30000 },
    (up) => {
      const outHeaders = { 'content-type': up.headers['content-type'] || 'application/octet-stream' }
      // Backup downloads come back as bytes with a filename — keep both.
      if (up.headers['content-disposition']) outHeaders['content-disposition'] = up.headers['content-disposition']
      if (up.headers['content-length']) outHeaders['content-length'] = up.headers['content-length']
      res.writeHead(up.statusCode || 502, outHeaders)
      up.pipe(res)
    },
  )
  upstream.on('timeout', () => upstream.destroy(new Error('upstream timeout')))
  upstream.on('error', () => {
    if (!res.headersSent) sendJson(res, 503, { ok: false, notReady: true, reason: 'server-unreachable' })
    else res.end()
  })
  req.pipe(upstream)
}

function sendJson(res, status, body) {
  const data = JSON.stringify(body)
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(data) })
  res.end(data)
}

function sendHtml(res, status, body) {
  res.writeHead(status, { 'content-type': 'text/html; charset=utf-8' })
  res.end(body)
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = ''
    req.on('data', (c) => {
      data += c
      if (data.length > 2_000_000) req.destroy(new Error('body too large'))
    })
    req.on('end', () => resolve(data))
    req.on('error', reject)
  })
}

/** Starts an SSE response and returns an `emit(eventName, dataObj)` helper. */
function startSse(res) {
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
  })
  res.write(': connected\n\n')
  return (eventNameOrEvent, maybeData) => {
    // Accept either emit(event, data) or emit({type, ...}) called from
    // runtime.mjs, which just does emit({type:'log', line}).
    let event, data
    if (typeof eventNameOrEvent === 'string') {
      event = eventNameOrEvent
      data = maybeData
    } else {
      const obj = eventNameOrEvent
      event = obj.type
      data = obj
    }
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
  }
}

async function buildState() {
  const { apiPort, webPort } = getPorts()
  const envValues = readEnvKeys(ENV_PATH, ENV_FIELDS.map((f) => f.key))

  const sPid = serverPidStatus()
  const sHealth = sPid.alive ? await serverHealth(apiPort) : { healthy: false }

  const wPid = webPidStatus()
  const wReach = wPid.alive ? await webReachable(webPort) : false

  const docker = await dockerComposeStatus()
  const docService = await docServiceStatus()

  const tPid = tunnelAvailable() ? tunnelPidStatus() : { pid: null, alive: false }

  return {
    repoRoot: REPO_ROOT,
    ports: { apiPort, webPort },
    env: { exists: fs.existsSync(ENV_PATH), values: envValues },
    server: { pid: sPid.pid, alive: sPid.alive, healthy: !!sHealth.healthy },
    web: { pid: wPid.pid, alive: wPid.alive, reachable: !!wReach, buildExists: webBuildExists() },
    docker,
    docService,
    tunnel: {
      available: tunnelAvailable(),
      pid: tPid.pid,
      alive: tPid.alive,
      url: tPid.alive ? tunnelUrl() : null,
    },
  }
}

const routes = []
function route(method, pattern, handler) {
  routes.push({ method, pattern, handler })
}

route('GET', '/', async (req, res) => {
  sendHtml(res, 200, renderPage())
})

route('GET', '/api/state', async (req, res) => {
  sendJson(res, 200, await buildState())
})

route('GET', '/api/status', async (req, res) => {
  sendJson(res, 200, await buildState())
})

route('GET', '/api/checks/stream', async (req, res) => {
  const emit = startSse(res)
  try {
    await runAllChecks((result) => emit('result', result))
  } catch (err) {
    emit('result', { id: 'internal', label: '检查过程出错', status: 'fail', detail: err.message })
  }
  emit('done', { ok: true })
  res.end()
})

route('POST', '/api/env', async (req, res) => {
  const body = await readBody(req)
  let parsed
  try {
    parsed = JSON.parse(body || '{}')
  } catch {
    return sendJson(res, 400, { ok: false, error: 'invalid JSON' })
  }
  const values = parsed.values && typeof parsed.values === 'object' ? parsed.values : {}
  const allowedKeys = new Set(ENV_FIELDS.map((f) => f.key))
  const filtered = {}
  for (const [k, v] of Object.entries(values)) {
    if (allowedKeys.has(k)) filtered[k] = String(v ?? '')
  }
  saveEnvValues(filtered)
  sendJson(res, 200, { ok: true })
})

route('GET', '/api/deploy/stream', async (req, res) => {
  const emit = startSse(res)
  let result
  try {
    result = await deployAll((e) => emit(e))
  } catch (err) {
    emit('log', { line: `[控制台] 部署过程出现未捕获的错误: ${err.stack || err.message}` })
    result = { ok: false, failedAt: 'internal' }
  }
  emit('done', result)
  res.end()
})

route('GET', '/api/start/stream', async (req, res) => {
  const emit = startSse(res)
  try {
    const { apiPort, webPort } = getPorts()
    const serverResult = startServer({ apiPort })
    emit('log', {
      line: serverResult.alreadyRunning
        ? `服务端已在运行 (pid ${serverResult.pid})`
        : `服务端已启动 (pid ${serverResult.pid})，端口 ${apiPort}，等待健康检查...`,
    })
    const healthy = await waitForServerHealth(apiPort, { timeoutMs: 30000 })
    emit('log', { line: healthy ? '健康检查通过' : '健康检查超时，看 deploy/run/server.log' })

    if (webBuildExists()) {
      const webResult = startWeb({ webPort })
      emit('log', {
        line: webResult.alreadyRunning
          ? `Web 已在运行 (pid ${webResult.pid})`
          : `Web 已启动 (pid ${webResult.pid})，端口 ${webPort}，等待就绪...`,
      })
      const reachable = await waitForWebReachable(webPort, { timeoutMs: 15000 })
      emit('log', { line: reachable ? 'Web 已就绪' : 'Web 还没响应，看 deploy/run/web.log' })
      emit('done', { ok: healthy && reachable, apiPort, webPort })
    } else {
      emit('log', { line: '还没有 apps/web/dist —— 先跑一次"一键部署"或 npm run build' })
      emit('done', { ok: healthy, apiPort, webPort })
    }
  } catch (err) {
    emit('log', { line: `[控制台] 启动过程出错: ${err.stack || err.message}` })
    emit('done', { ok: false })
  }
  res.end()
})

route('POST', '/api/stop', async (req, res) => {
  const server = await stopServer()
  const web = await stopWeb()
  sendJson(res, 200, { ok: true, server, web })
})

route('POST', '/api/tunnel/start', async (req, res) => {
  if (!tunnelAvailable()) return sendJson(res, 404, { ok: false, error: 'tunnel script not found' })
  const result = startTunnel()
  sendJson(res, 200, { ok: true, ...result })
})

route('POST', '/api/tunnel/stop', async (req, res) => {
  const result = await stopTunnel()
  sendJson(res, 200, { ok: true, ...result })
})

route('GET', '/api/tunnel/status', async (req, res) => {
  if (!tunnelAvailable()) return sendJson(res, 200, { available: false, alive: false, pid: null, url: null, logTail: [] })
  const t = tunnelPidStatus()
  sendJson(res, 200, {
    available: true,
    alive: t.alive,
    pid: t.pid,
    url: t.alive ? tunnelUrl() : null,
    logTail: tunnelLogTail(60),
  })
})

route('GET', '/api/docservice/start/stream', async (req, res) => {
  const emit = startSse(res)
  let result
  try {
    result = await startDocServices((e) => emit(e))
  } catch (err) {
    emit('log', { line: `[控制台] 启动文档服务时出错: ${err.stack || err.message}` })
    result = { ok: false, reason: 'internal' }
  }
  emit('done', result)
  res.end()
})

route('GET', '/api/docservice/stop/stream', async (req, res) => {
  const emit = startSse(res)
  let result
  try {
    result = await stopDocServices((e) => emit(e))
  } catch (err) {
    emit('log', { line: `[控制台] 停止文档服务时出错: ${err.stack || err.message}` })
    result = { ok: false }
  }
  emit('done', result)
  res.end()
})

route('GET', '/api/owner-meta', async (req, res) => {
  const { apiPort } = getPorts()
  sendJson(res, 200, { keyGenerated: ownerKey.generated, apiPort })
})

// Local-only detection (no server/owner-key needed) so the restore banner can
// show up even before the server has ever been deployed on this machine —
// see lib/migration.mjs for the exact convention it checks.
route('GET', '/api/migration-status', async (req, res) => {
  sendJson(res, 200, detectMigrationBundle())
})

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://127.0.0.1')
    if (url.pathname.startsWith('/api/owner/')) {
      proxyOwner(req, res, url)
      return
    }
    const match = routes.find((r) => r.method === req.method && r.pattern === url.pathname)
    if (!match) {
      sendJson(res, 404, { error: 'not found' })
      return
    }
    await match.handler(req, res)
  } catch (err) {
    console.error('[console] request error:', err)
    if (!res.headersSent) sendJson(res, 500, { error: err.message })
    else res.end()
  }
})

function pickPort(preferred, cb) {
  const tryPort = (p, attemptsLeft) => {
    const probe = http.createServer()
    probe.once('error', () => {
      if (attemptsLeft <= 0) return cb(preferred)
      tryPort(p + 1, attemptsLeft - 1)
    })
    probe.once('listening', () => probe.close(() => cb(p)))
    probe.listen(p, '127.0.0.1')
  }
  tryPort(preferred, 20)
}

const PREFERRED_CONSOLE_PORT = Number(process.env.CREWMIND_CONSOLE_PORT) || 4321

pickPort(PREFERRED_CONSOLE_PORT, (port) => {
  server.listen(port, '127.0.0.1', () => {
    const url = `http://127.0.0.1:${port}/`
    console.log('')
    console.log('  Crewmind 控制台已启动')
    console.log(`  ${url}`)
    console.log('  只监听本机 (127.0.0.1)，按 Ctrl-C 关闭控制台本身')
    console.log('  （关闭控制台不会停掉已经启动的 Crewmind 服务端/Web —— 那些用页面里的"停止"按钮管）')
    console.log('')
    if (process.env.CREWMIND_CONSOLE_NO_OPEN !== '1') openBrowser(url)
  })
})

process.on('SIGINT', () => process.exit(0))
process.on('SIGTERM', () => process.exit(0))
