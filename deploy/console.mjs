#!/usr/bin/env node
// Crewmind 控制台 — a zero-third-party-dependency local web GUI for
// deploying and running Crewmind. Binds 127.0.0.1 only. Double-click
// entries: "Crewmind 控制台.command" (mac) / crewmind-console.sh (linux)
// both just `exec node console.mjs`.
import http from 'node:http'
import { URL } from 'node:url'
import fs from 'node:fs'
import crypto from 'node:crypto'

import { REPO_ROOT, RUN_DIR, ENV_PATH, RELEASES_DIR } from './lib/paths.mjs'
import { renderPage } from './lib/page.mjs'
import { runAllChecks } from './lib/checks.mjs'
import { detectMigrationBundle, isFreshInstall } from './lib/migration.mjs'
import { ENV_FIELDS } from './lib/envfields.mjs'
import { readEnvKeys, upsertEnv } from './lib/envfile.mjs'
import { openBrowser } from './lib/platform.mjs'
import { detectAllAgents, buildPrompt, dispatchToAgent } from './lib/agents.mjs'
import {
  versionInfo,
  gitInfo,
  readCandidates,
  deleteCandidate,
  publishedHistory,
  buildTestVersion,
  startPreview,
  stopPreview,
  previewStatus,
  detectRunMode,
  planPublish,
  publish,
  rollbackGuide,
  rollbackLatestVersion,
  readPrefs,
  savePrefs,
  isValidVersion,
  commitAllChanges,
} from './lib/release.mjs'
import {
  ensureEnv,
  getPorts,
  saveEnvValues,
  deployAll,
  dockerComposeStatus,
  serverPidStatus,
  serverHealth,
  serverLogTail,
  webPidStatus,
  webBuildExists,
  webReachable,
  webLogTail,
  startServer,
  startWeb,
  stopServer,
  stopWeb,
  waitForServerHealth,
  waitForWebReachable,
  reclaimPortIfNeeded,
  tunnelAvailable,
  tunnelPidStatus,
  tunnelUrl,
  tunnelEnvUrl,
  tunnelStatus,
  classifyCloudflaredPids,
  startTunnel,
  stopTunnel,
  restartTunnel,
  publicDomain,
  namedTunnelName,
  namedTunnelProcessSummary,
  namedTunnelStatus,
  startNamedTunnel,
  stopNamedTunnel,
  restartNamedTunnel,
  docServiceStatus,
  startDocServices,
  stopDocServices,
} from './lib/runtime.mjs'

fs.mkdirSync(RUN_DIR, { recursive: true })
fs.mkdirSync(RELEASES_DIR, { recursive: true })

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

/**
 * Same destination as proxyOwner(), but called from console code rather than
 * piped from the browser — the 发布 flow has to talk to the Owner API itself
 * (PUT version-policy / POST announcements) and only this process holds the key.
 * Never throws: returns { ok, status, json, error }.
 */
function ownerRequest(method, apiPath, bodyObj) {
  const { apiPort } = getPorts()
  const payload = bodyObj === undefined ? null : Buffer.from(JSON.stringify(bodyObj), 'utf8')
  return new Promise((resolve) => {
    const headers = { 'x-owner-key': ownerKey.key }
    if (payload) {
      headers['content-type'] = 'application/json'
      headers['content-length'] = payload.length
    }
    const req = http.request(
      { host: '127.0.0.1', port: apiPort, method, path: apiPath, headers, timeout: 30000 },
      (up) => {
        let data = ''
        up.on('data', (c) => (data += c))
        up.on('end', () => {
          let json = null
          try { json = JSON.parse(data) } catch { /* non-JSON body */ }
          const ok = (up.statusCode || 0) >= 200 && (up.statusCode || 0) < 300
          resolve({ ok, status: up.statusCode, json, error: ok ? null : (json && (json.error || json.message)) || data.slice(0, 300) })
        })
      },
    )
    req.on('timeout', () => req.destroy(new Error('upstream timeout')))
    req.on('error', (err) => resolve({ ok: false, status: null, json: null, error: err.message }))
    if (payload) req.write(payload)
    req.end()
  })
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

  // 常规 8 秒轮询用的隧道摘要——只做本机进程检查（含"游离"的、不是控制台
  // pid 文件管的那个），不带网络探测：网络 HEAD 请求放在下面独立的
  // /api/tunnel/status 里，避免仪表盘的常规心跳被一次隧道请求的超时拖慢。
  let tunnelSummary = { available: false }
  if (tunnelAvailable()) {
    const tPid = tunnelPidStatus()
    // classifyCloudflaredPids 把 tunnel.sh 自己生出来的 cloudflared 子进程
    // 合并回受管那条，不再当"游离"重复计一遍——见 runtime.mjs 里的注释。
    const classified = await classifyCloudflaredPids(tPid.alive ? tPid.pid : null)
    const strayPids = classified.strayPids || []
    const managedChildPids = classified.managedChildPids || []
    const anyProcessAlive = tPid.alive || strayPids.length > 0 || managedChildPids.length > 0
    tunnelSummary = {
      available: true,
      pid: tPid.pid,
      alive: anyProcessAlive, // "有隧道进程在跑"，不代表隧道真的可达——可达性看 /api/tunnel/status
      managedAlive: tPid.alive,
      strayPids,
      managedChildPids,
      url: tunnelEnvUrl() || (anyProcessAlive ? tunnelUrl() : null),
    }
  }

  // 正式域名（named tunnel）的常规心跳摘要——同 quick tunnel 的取舍，只做
  // 本机进程检查（pid 文件 + pgrep，含用户自己在终端起的那种），真实网络
  // 探测（HEAD）放在下面独立的 /api/named-tunnel/status 里，避免拖慢仪表盘。
  const namedProc = await namedTunnelProcessSummary()
  const namedTunnelSummary = {
    domain: publicDomain(),
    tunnelName: namedProc.name,
    pid: namedProc.pid,
    managedAlive: namedProc.managedAlive,
    strayPids: namedProc.strayPids,
    pidsKnown: namedProc.pidsKnown,
    alive: namedProc.alive,
    url: `https://${publicDomain()}`,
  }

  // 服务端/Web 是不是被别人（多半是 dev 的 tsx watch / vite dev）占着端口——
  // 点「启动」前先看这个，避免起了又因为 EADDRINUSE 立刻死掉。
  const runMode = await detectRunMode({ apiPort, webPort })

  return {
    repoRoot: REPO_ROOT,
    ports: { apiPort, webPort },
    // 数据库不存在或为空 = 这台机器从没部署过 —— 服务器页签据此显示首次使用引导卡。
    firstRun: isFreshInstall(),
    env: { exists: fs.existsSync(ENV_PATH), values: envValues },
    server: { pid: sPid.pid, alive: sPid.alive, healthy: !!sHealth.healthy },
    web: { pid: wPid.pid, alive: wPid.alive, reachable: !!wReach, buildExists: webBuildExists() },
    runMode,
    docker,
    docService,
    tunnel: tunnelSummary,
    namedTunnel: namedTunnelSummary,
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
    // 根因复现过：:8787 被 dev 的 tsx watch 占着时，这里以前会照样 spawn 一个
    // 托管实例，它绑不上端口，几乎立刻 EADDRINUSE 退出，pid 文件却已经写过
    // 了——UI 体感就是"点启动，起来又停"。以前的做法是探测到占用就拒绝启
    // 动，把清理甩给用户手动去做；现在改成自动清理占用进程再启动（见
    // runtime.mjs 的 reclaimPortIfNeeded()），除非：①占用者是总控台自己的
    // 进程链（护栏，绝不误杀），②占用者其实已经是这个服务自己的健康实例
    // （命令特征像 + 响应健康检查/可达性探测）——这种直接算「已在运行」，
    // 不杀不重启。

    const apiReclaim = await reclaimPortIfNeeded({ kind: 'api', port: apiPort, apiPort, webPort, emit })
    if (apiReclaim.status === 'guard-self' || apiReclaim.status === 'cleanup-failed') {
      emit('done', { ok: false, failedAt: 'port-guard', occupiedBy: apiReclaim.occupant })
      res.end()
      return
    }

    let healthy
    if (apiReclaim.status === 'already-healthy') {
      healthy = true
      emit('log', { line: `服务端已在运行（pid ${apiReclaim.occupant.pid}），跳过重启` })
    } else {
      const serverResult = startServer({ apiPort })
      emit('log', {
        line: serverResult.alreadyRunning
          ? `服务端已在运行 (pid ${serverResult.pid})`
          : `服务端已启动 (pid ${serverResult.pid})，端口 ${apiPort}，等待健康检查...`,
      })
      healthy = await waitForServerHealth(apiPort, { timeoutMs: 30000 })
      if (!healthy) {
        emit('log', { line: '健康检查超时 —— deploy/run/server.log 最后几行：' })
        const tail = serverLogTail(15)
        if (tail.length === 0) emit('log', { line: '（日志是空的）' })
        for (const line of tail) emit('log', { line })
      } else {
        emit('log', { line: '健康检查通过' })
      }
    }

    const webReclaim = await reclaimPortIfNeeded({ kind: 'web', port: webPort, apiPort, webPort, emit })
    if (webReclaim.status === 'guard-self' || webReclaim.status === 'cleanup-failed') {
      emit('done', { ok: false, apiPort, webPort, failedAt: 'port-guard', webOccupiedBy: webReclaim.occupant })
      res.end()
      return
    }
    if (webReclaim.status === 'already-healthy') {
      emit('log', { line: `Web 已在运行（pid ${webReclaim.occupant.pid}），跳过重启` })
      emit('done', { ok: healthy, apiPort, webPort })
      res.end()
      return
    }

    if (webBuildExists()) {
      const webResult = startWeb({ webPort })
      emit('log', {
        line: webResult.alreadyRunning
          ? `Web 已在运行 (pid ${webResult.pid})`
          : `Web 已启动 (pid ${webResult.pid})，端口 ${webPort}，等待就绪...`,
      })
      const reachable = await waitForWebReachable(webPort, { timeoutMs: 15000 })
      if (!reachable) {
        emit('log', { line: 'Web 还没响应 —— deploy/run/web.log 最后几行：' })
        const tail = webLogTail(15)
        if (tail.length === 0) emit('log', { line: '（日志是空的）' })
        for (const line of tail) emit('log', { line })
      } else {
        emit('log', { line: 'Web 已就绪' })
      }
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

/**
 * 重启隧道：杀掉旧的（受管 + 游离的 cloudflared）→ 重新跑 scripts/tunnel.sh
 * → 新地址覆盖 .env。UI 必须在点击前明示"地址会变，旧链接作废" —— 这是
 * runtime.mjs 里 restartTunnel() 的设计意图，不是这里加的免责声明。
 */
route('POST', '/api/tunnel/restart', async (req, res) => {
  if (!tunnelAvailable()) return sendJson(res, 404, { ok: false, error: 'tunnel script not found' })
  const result = await restartTunnel()
  sendJson(res, 200, { ok: true, ...result })
})

route('POST', '/api/tunnel/stop', async (req, res) => {
  const result = await stopTunnel()
  sendJson(res, 200, { ok: true, ...result })
})

/**
 * 隧道的完整实时状态，含真实网络探测——比 /api/state 里那份摘要贵（一次
 * HEAD 请求，最多等 5 秒），所以只在打开「服务器」页签、点「刷新」、以及
 * 隧道卡片自己的轮询里调用，不挂在常规 8 秒心跳上。
 */
route('GET', '/api/tunnel/status', async (req, res) => {
  if (!tunnelAvailable()) return sendJson(res, 200, { available: false, alive: false, pid: null, url: null, logTail: [] })
  const t = await tunnelStatus()
  sendJson(res, 200, {
    available: true,
    alive: t.anyProcessAlive,
    pid: t.managedPid,
    managedAlive: t.managedAlive,
    strayPids: t.strayPids,
    managedChildPids: t.managedChildPids,
    url: t.url,
    reachable: t.reachable,
    reachStatus: t.reachStatus,
    reachError: t.reachError,
    dnsPending: t.dnsPending,
    staleLocalDns: t.staleLocalDns,
    zombie: t.zombie,
    logTail: t.logTail,
  })
})

// ---------------------------------------------------------------------------
// 正式域名（Cloudflare named tunnel）—— crew-mind.xyz。见 lib/runtime.mjs
// 顶部注释：这条隧道多半不是总控台起的（常见是用户在终端手动
// `cloudflared tunnel run crewmind` 跑着），启停/重启默认会作用于 pgrep
// 找到的任何匹配进程，不只是总控台自己管的那个。
// ---------------------------------------------------------------------------

route('GET', '/api/named-tunnel/status', async (req, res) => {
  sendJson(res, 200, await namedTunnelStatus())
})

route('POST', '/api/named-tunnel/start', async (req, res) => {
  const result = await startNamedTunnel()
  sendJson(res, 200, { ok: true, ...result })
})

route('POST', '/api/named-tunnel/stop', async (req, res) => {
  const result = await stopNamedTunnel()
  sendJson(res, 200, { ok: true, ...result })
})

route('POST', '/api/named-tunnel/restart', async (req, res) => {
  const result = await restartNamedTunnel()
  sendJson(res, 200, { ok: true, ...result })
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

// ===========================================================================
// 更新与发布（页签九）
//
// 三段流水线，边界很硬：
//   /api/release/agent-*    把活交给本机 agent CLI —— 只写文件、开终端，
//                           不碰版本号，不碰服务端。
//   /api/release/build/*    构建测试版本 + 独立端口的测试实例 —— 完全本地，
//                           用户端一无所知。
//   /api/release/publish/*  **唯一**会让用户端收到更新提示的路径。为了不让
//                           一个 GET 就能触发发布，它分两步：先 POST /arm
//                           拿一次性 token，再用 token 开 SSE 流。
// ===========================================================================

/**
 * 「工作树状态」小节的一键提交——用户在总控台界面上亲手点的按钮，
 * `git add -A && git commit`。会把并行施工的其它 agent 半成品一起打包进
 * 去，这句话由 page.mjs 的确认弹窗负责说清楚，这里只管执行 + 回显结果。
 */
route('POST', '/api/worktree/commit', async (req, res) => {
  let parsed = {}
  try { parsed = JSON.parse((await readBody(req)) || '{}') } catch { /* keep defaults */ }
  const message = typeof parsed.message === 'string' ? parsed.message : ''
  const result = await commitAllChanges(message)
  sendJson(res, result.ok ? 200 : 400, result)
})

route('GET', '/api/release/state', async (req, res) => {
  const ports = getPorts()
  const [git, runMode] = await Promise.all([gitInfo(), detectRunMode(ports)])
  const preview = previewStatus()
  sendJson(res, 200, {
    version: versionInfo(),
    git,
    runMode,
    ports,
    preview,
    candidates: readCandidates().slice(0, 5),
    published: publishedHistory(),
    prefs: readPrefs(),
  })
})

route('GET', '/api/release/agents', async (req, res) => {
  const agents = await detectAllAgents()
  const prefs = readPrefs()
  sendJson(res, 200, { agents, lastChoice: prefs.agentCli || null })
})

route('POST', '/api/release/prefs', async (req, res) => {
  let parsed = {}
  try { parsed = JSON.parse((await readBody(req)) || '{}') } catch { /* keep defaults */ }
  const patch = {}
  if (typeof parsed.agentCli === 'string') patch.agentCli = parsed.agentCli
  if (typeof parsed.buildDesktop === 'boolean') patch.buildDesktop = parsed.buildDesktop
  sendJson(res, 200, { ok: true, prefs: savePrefs(patch) })
})

/** 开场白全文，给「复制开场白」用（不写文件、不开终端）。 */
route('POST', '/api/release/agent-prompt', async (req, res) => {
  let parsed = {}
  try { parsed = JSON.parse((await readBody(req)) || '{}') } catch { /* keep defaults */ }
  const built = buildPrompt(parsed.requirement)
  if (!built.ok) return sendJson(res, 200, { ok: false, error: '找不到 docs/AGENT_BRIEF.md —— 开场白的主体就是这份文件。' })
  sendJson(res, 200, { ok: true, prompt: built.prompt })
})

/**
 * 唤起 agent 开工。`dryRun: true`（或环境变量 CREWMIND_CONSOLE_DRY_RUN=1）
 * 只把开场白落盘并把将要执行的命令原样回给页面，不真的开终端 —— 自动化验证
 * 走的就是这条路，真开一个终端等于真的唤起 agent 烧额度。
 */
route('POST', '/api/release/agent-dispatch', async (req, res) => {
  let parsed = {}
  try { parsed = JSON.parse((await readBody(req)) || '{}') } catch { /* keep defaults */ }
  const requirement = String(parsed.requirement || '').trim()
  if (!requirement) return sendJson(res, 400, { ok: false, error: '先写一句需求。' })
  const agents = await detectAllAgents()
  const chosen = agents.find((a) => a.id === parsed.cli)
  if (!chosen || !chosen.available) return sendJson(res, 400, { ok: false, error: '选中的 agent 在本机不可用。' })
  savePrefs({ agentCli: chosen.id })
  const dryRun = parsed.dryRun === true || process.env.CREWMIND_CONSOLE_DRY_RUN === '1'
  const result = await dispatchToAgent({
    kind: chosen.kind,
    cliBin: chosen.path || chosen.bin,
    appPath: chosen.path,
    appLabel: chosen.label,
    requirement,
    dryRun,
  })
  sendJson(res, result.ok ? 200 : 500, result)
})

route('GET', '/api/release/build/stream', async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1')
  const desktop = url.searchParams.get('desktop') === '1'
  const emit = startSse(res)
  let result
  try {
    result = await buildTestVersion((e) => emit(e), { desktop })
  } catch (err) {
    emit('log', { line: `[控制台] 构建测试版本时出错: ${err.stack || err.message}` })
    result = { ok: false, failedAt: 'internal' }
  }
  emit('done', result)
  res.end()
})

route('POST', '/api/release/preview/start', async (req, res) => {
  let parsed = {}
  try { parsed = JSON.parse((await readBody(req)) || '{}') } catch { /* keep defaults */ }
  const { apiPort, webPort } = getPorts()
  const result = await startPreview({ candidateId: parsed.candidateId, avoidPorts: [apiPort, webPort] })
  sendJson(res, 200, result)
})

route('POST', '/api/release/preview/stop', async (req, res) => {
  sendJson(res, 200, { ok: true, ...(await stopPreview()) })
})

/**
 * 发布预演：把这次发布**将要**发出的每一个请求原样算出来返回，一个都不发。
 * 确认面板照着它渲染，自动化验证也只该看这里。
 */
route('POST', '/api/release/publish/plan', async (req, res) => {
  let parsed = {}
  try { parsed = JSON.parse((await readBody(req)) || '{}') } catch { /* keep defaults */ }
  if (!isValidVersion(parsed.version)) return sendJson(res, 400, { ok: false, error: '版本号必须是 x.y.z' })
  sendJson(res, 200, {
    ok: true,
    plan: planPublish({ version: parsed.version, notes: parsed.notes, announce: parsed.announce !== false }),
  })
})

// One-shot tokens for the armed publish. In memory only: restarting the
// console cancels anything that was armed but never fired.
const armedPublishes = new Map()

route('POST', '/api/release/publish/arm', async (req, res) => {
  let parsed = {}
  try { parsed = JSON.parse((await readBody(req)) || '{}') } catch { /* keep defaults */ }
  if (!isValidVersion(parsed.version)) return sendJson(res, 400, { ok: false, error: '版本号必须是 x.y.z' })
  const token = crypto.randomBytes(16).toString('hex')
  armedPublishes.set(token, {
    candidateId: typeof parsed.candidateId === 'string' ? parsed.candidateId : null,
    version: parsed.version,
    notes: String(parsed.notes || ''),
    announce: parsed.announce !== false,
    restartServer: parsed.restartServer === true,
    armedAt: Date.now(),
  })
  // 5 分钟不点就作废 —— 一个躺在内存里的"随时可发布"没有存在的理由。
  setTimeout(() => armedPublishes.delete(token), 5 * 60 * 1000).unref?.()
  sendJson(res, 200, { ok: true, token })
})

route('GET', '/api/release/publish/stream', async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1')
  const token = url.searchParams.get('token') || ''
  const armed = armedPublishes.get(token)
  const emit = startSse(res)
  if (!armed) {
    emit('log', { line: '这次发布没有被确认（token 无效或已过期）—— 回到确认面板重新走一遍。' })
    emit('done', { ok: false, failedAt: 'not-armed' })
    res.end()
    return
  }
  armedPublishes.delete(token) // 一次性
  let result
  try {
    result = await publish((e) => emit(e), armed, {
      ownerRequest,
      getPorts,
      restartWeb: async ({ webPort }) => {
        await stopWeb()
        startWeb({ webPort })
        return waitForWebReachable(webPort, { timeoutMs: 20000 })
      },
      restartServerFn: async ({ apiPort }) => {
        await stopServer()
        startServer({ apiPort })
        return waitForServerHealth(apiPort, { timeoutMs: 40000 })
      },
    })
  } catch (err) {
    emit('log', { line: `[控制台] 发布过程出错: ${err.stack || err.message}` })
    result = { ok: false, failedAt: 'internal' }
  }
  emit('done', result)
  res.end()
})

route('POST', '/api/release/rollback-guide', async (req, res) => {
  let parsed = {}
  try { parsed = JSON.parse((await readBody(req)) || '{}') } catch { /* keep defaults */ }
  const candidate = readCandidates().find((c) => c.id === parsed.candidateId)
  if (!candidate) return sendJson(res, 404, { ok: false, error: '找不到这个版本记录' })
  sendJson(res, 200, { ok: true, guide: rollbackGuide(candidate) })
})

/** 止血键：把 latestVersions 改回上一个版本，新客户端不再被提示升级。 */
route('POST', '/api/release/rollback-latest', async (req, res) => {
  let parsed = {}
  try { parsed = JSON.parse((await readBody(req)) || '{}') } catch { /* keep defaults */ }
  const result = await rollbackLatestVersion(parsed.version, { ownerRequest })
  sendJson(res, result.ok ? 200 : 400, result)
})

/**
 * 删除一条候选版本记录。未发布的直接删；已发布的也能删——只删这条历史记
 * 录，不碰 version-policy，线上用户端该看到的更新提示不受影响（确认文案由
 * page.mjs 负责说清楚，这里只管落盘）。
 */
route('POST', '/api/release/candidate-delete', async (req, res) => {
  let parsed = {}
  try { parsed = JSON.parse((await readBody(req)) || '{}') } catch { /* keep defaults */ }
  const id = typeof parsed.candidateId === 'string' ? parsed.candidateId : null
  if (!id) return sendJson(res, 400, { ok: false, error: '缺少 candidateId' })
  const result = deleteCandidate(id)
  sendJson(res, result.ok ? 200 : 404, result)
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
