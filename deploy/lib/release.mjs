// 「更新与发布」第二~四区：构建测试版本 / 发布 / 回滚。
//
// 一句话的设计：**发布是唯一的推送开关**。构建测试版本只在本机产生一个候选
// 版本，用户端一无所知；只有用户亲手点「确认发布」，才会去改 version-policy
// 的 latestVersions（客户端据此提示更新）和发站内公告。这条边界不许被绕开
// ——见 docs/AGENT_BRIEF.md §6 和 deploy/README.md「更新与发布」。
//
// minVersions（硬门禁，低于即锁死旧客户端）**永远不由常规发布改动**：PUT
// /api/owner/version-policy 是 patch 语义，body 里不带 minVersions 服务端就
// 原样保留。要动硬门禁请去「版本发布」页签手动改，那是一次有意识的决定。
import fs from 'node:fs'
import path from 'node:path'
import net from 'node:net'
import { execFile } from 'node:child_process'

import {
  REPO_ROOT,
  WEB_DIR,
  WEB_DIST,
  VITE_BIN,
  ROOT_PKG_JSON,
  CANDIDATES_JSON,
  RELEASE_PREFS_JSON,
  PREVIEW_PID,
  PREVIEW_LOG,
  PREVIEW_DEFAULT_PORT,
  SERVER_PID,
  WEB_PID,
} from './paths.mjs'
import { spawnStream } from './exec.mjs'
import { startDaemon, stopDaemon, isAlive, readPid, httpGetJson } from './proc.mjs'

// ---------------------------------------------------------------------------
// 原子写：临时文件 + rename。一个被写坏的 candidates.json 会让整页打不开。
// ---------------------------------------------------------------------------

function writeJsonAtomic(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n', 'utf8')
  fs.renameSync(tmp, file)
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return fallback
  }
}

// ---------------------------------------------------------------------------
// git — read-only. The console NEVER runs checkout/reset/commit: a rollback is
// printed as three commands for the user to run, not executed (回滚指引，四区).
// ---------------------------------------------------------------------------

function git(args) {
  return new Promise((resolve) => {
    execFile('git', args, { cwd: REPO_ROOT, timeout: 8000 }, (err, stdout) => {
      resolve({ ok: !err, out: String(stdout || '').trim() })
    })
  })
}

export async function gitInfo() {
  const [hash, subject, status] = await Promise.all([
    git(['rev-parse', '--short', 'HEAD']),
    git(['log', '-1', '--format=%s']),
    git(['status', '--porcelain']),
  ])
  // Raw porcelain lines (status code + path), trimmed, capped at 20 — enough
  // to tell a human "go find whoever touched these" without the candidate
  // record growing unbounded on a very messy tree.
  const dirtyFiles = status.ok
    ? status.out.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 20)
    : []
  return {
    available: hash.ok,
    commit: hash.ok ? hash.out : null,
    subject: subject.ok ? subject.out : null,
    // A dirty tree means the candidate is NOT reproducible from its commit —
    // worth showing, because the 回滚指引 (git checkout <hash>) would not
    // reproduce these bytes.
    dirty: status.ok ? status.out.length > 0 : false,
    dirtyFiles,
  }
}

// ---------------------------------------------------------------------------
// 发布管线自留的脏源 #1：写了版本号却从不提交，每次发布后工作树必脏一次。
// 让发布原子化——版本号写入 + 构建成功后自动提交这一个文件。
// 用 `git commit -- package.json` 的 pathspec 限定提交内容：即便这次发布
// 发生时索引里还留着别人正在暂存的其它文件，这条提交也只会打包 package.json
// 的改动，不会把别人的暂存区一起卷进来——绝不 add / commit 别的路径。
// ---------------------------------------------------------------------------

function gitVersionDirty() {
  return new Promise((resolve) => {
    execFile('git', ['status', '--porcelain', '--', 'package.json'], { cwd: REPO_ROOT, timeout: 8000 }, (err, stdout) => {
      resolve(!err && String(stdout || '').trim().length > 0)
    })
  })
}

// cwd 可注入（默认真仓库）——只为了让 commitAllChanges 能在自测时指向一个
// 临时仓库，不然没有任何办法在不动真仓库历史的前提下验证"一键提交"的行为。
function gitRun(args, cwd = REPO_ROOT) {
  return new Promise((resolve) => {
    execFile('git', args, { cwd, timeout: 8000 }, (err, stdout, stderr) => {
      resolve({ ok: !err, out: String(stdout || '').trim(), err: String(stderr || err || '').trim() })
    })
  })
}

/**
 * 只提交 package.json 这一个文件。非致命——提交失败不该拦住真正的发布
 * （version-policy 才是用户端真正在意的那一步），只把原因打进日志。
 */
async function commitVersionBump(emit, version) {
  const dirty = await gitVersionDirty()
  if (!dirty) {
    emit({ type: 'log', line: 'package.json 相对 git 没有改动（版本号跟上次提交一致）—— 跳过自动提交。' })
    return { ok: true, skipped: true }
  }
  const add = await gitRun(['add', '--', 'package.json'])
  if (!add.ok) {
    emit({ type: 'log', line: `git add package.json 失败：${add.err}（工作树会带着这次版本号脏下去，回头手动提交）` })
    return { ok: false }
  }
  const message = `release: v${version} 版本号入库（发布管线自动提交）`
  const commit = await gitRun(['commit', '-m', message, '--', 'package.json'])
  if (!commit.ok) {
    emit({ type: 'log', line: `git commit package.json 失败：${commit.err}（工作树会带着这次版本号脏下去，回头手动提交）` })
    return { ok: false }
  }
  emit({ type: 'log', line: `已自动提交：${message}` })
  return { ok: true }
}

/**
 * 「工作树状态」小节的一键提交：`git add -A && git commit`，把当前工作树里
 * 全部未提交改动打成一个提交。这是用户在总控台界面上亲手点的按钮 —— 与
 * AGENT_BRIEF「不自动动别人半成品」的红线不冲突（那条红线管的是 agent/脚本
 * 自作主张，不是人自己点的按钮），但正因为会把并行施工的其它 agent 半成品
 * 一起打包进去，UI 确认文案必须把这句话说清楚，这里只负责执行。
 *
 * 文件数在 add 之前用 `git status --porcelain` 重新数一遍而不是信任调用方
 * 传来的清单——页面上展示的清单为了不撑爆界面做过截断（见 gitInfo 的
 * dirtyFiles 截 20 条），这里要的是准确数字。
 */
export async function commitAllChanges(message, { cwd = REPO_ROOT } = {}) {
  const trimmed = String(message || '').trim() || 'chore: 总控台一键提交未跟踪改动'
  const status = await gitRun(['status', '--porcelain'], cwd)
  if (!status.ok) return { ok: false, error: `git status 失败：${status.err}` }
  const files = status.out.split('\n').map((l) => l.trim()).filter(Boolean)
  if (files.length === 0) return { ok: false, error: '工作树是干净的，没有可提交的改动' }
  const add = await gitRun(['add', '-A'], cwd)
  if (!add.ok) return { ok: false, error: `git add -A 失败：${add.err}` }
  const commit = await gitRun(['commit', '-m', trimmed], cwd)
  if (!commit.ok) return { ok: false, error: `git commit 失败：${commit.err}` }
  const hash = await gitRun(['rev-parse', '--short', 'HEAD'], cwd)
  return { ok: true, commit: hash.ok ? hash.out : null, filesCount: files.length, message: trimmed }
}

// ---------------------------------------------------------------------------
// 版本号
// ---------------------------------------------------------------------------

export function currentVersion() {
  const pkg = readJson(ROOT_PKG_JSON, null)
  return pkg && typeof pkg.version === 'string' ? pkg.version : '0.0.0'
}

const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)$/

export function bumpVersion(version, kind) {
  const m = SEMVER_RE.exec(String(version || ''))
  if (!m) return null
  const [major, minor, patch] = [Number(m[1]), Number(m[2]), Number(m[3])]
  if (kind === 'major') return `${major + 1}.0.0`
  if (kind === 'minor') return `${major}.${minor + 1}.0`
  return `${major}.${minor}.${patch + 1}`
}

export function versionInfo() {
  const current = currentVersion()
  return {
    current,
    next: {
      patch: bumpVersion(current, 'patch'),
      minor: bumpVersion(current, 'minor'),
      major: bumpVersion(current, 'major'),
    },
  }
}

export function isValidVersion(v) {
  return SEMVER_RE.test(String(v || ''))
}

/**
 * Rewrites ONLY the top-level "version" field of the root package.json,
 * by string surgery on the exact `"version": "<old>"` occurrence rather than
 * JSON.parse → JSON.stringify: re-serialising would silently reformat the
 * whole file (key order, indentation, trailing newline) and produce a diff
 * nobody asked for in a file several tools read.
 */
export function setRootVersion(nextVersion) {
  if (!isValidVersion(nextVersion)) return { ok: false, error: '版本号必须是 x.y.z' }
  const raw = fs.readFileSync(ROOT_PKG_JSON, 'utf8')
  const parsed = JSON.parse(raw)
  const old = parsed.version
  const needle = new RegExp(`("version"\\s*:\\s*)"${String(old).replace(/\./g, '\\.')}"`)
  if (!needle.test(raw)) return { ok: false, error: `package.json 里找不到 "version": "${old}"，没有改动` }
  const next = raw.replace(needle, `$1"${nextVersion}"`)
  // Parse the result before writing — never leave a broken package.json behind.
  const check = JSON.parse(next)
  if (check.version !== nextVersion) return { ok: false, error: '改写后的 package.json 版本号对不上，已放弃' }
  const tmp = `${ROOT_PKG_JSON}.tmp-${process.pid}-${Date.now()}`
  fs.writeFileSync(tmp, next, 'utf8')
  fs.renameSync(tmp, ROOT_PKG_JSON)
  return { ok: true, from: old, to: nextVersion }
}

// ---------------------------------------------------------------------------
// 偏好（记住上次选的 agent CLI 等）
// ---------------------------------------------------------------------------

export function readPrefs() {
  return readJson(RELEASE_PREFS_JSON, {})
}

export function savePrefs(patch) {
  const next = { ...readPrefs(), ...patch }
  writeJsonAtomic(RELEASE_PREFS_JSON, next)
  return next
}

// ---------------------------------------------------------------------------
// 候选版本登记簿
// ---------------------------------------------------------------------------

const MAX_CANDIDATES = 20

export function readCandidates() {
  const data = readJson(CANDIDATES_JSON, null)
  if (!data || !Array.isArray(data.candidates)) return []
  return data.candidates
}

function writeCandidates(list) {
  writeJsonAtomic(CANDIDATES_JSON, { version: 1, candidates: list.slice(0, MAX_CANDIDATES) })
}

/**
 * 候选版本记录：
 * {
 *   id: 'cand-20260821-101530',
 *   createdAt: 1756...,          构建完成时刻
 *   gitCommit: 'e1ae032',        构建时 HEAD 的短 hash
 *   gitSubject: 'feat: …',       该 commit 的标题
 *   dirty: true,                 构建时工作树是否有未提交改动
 *   dirtyFiles: ['M package.json', '?? foo.tmp'],  dirty 时 git status
 *                                 --porcelain 的原始行，最多 20 条 —— 不自动
 *                                 处理未知脏源，但至少让人一眼看出该找谁收拾。
 *   builtDesktop: false,         有没有一并 build:desktop
 *   baseVersion: '0.0.1',        构建时根 package.json 的版本
 *   published: false,            发布后置 true
 *   publishedAt, publishedVersion, notes, announced
 * }
 */
function newCandidateId(now = new Date()) {
  const p = (n) => String(n).padStart(2, '0')
  return (
    'cand-' +
    now.getFullYear() + p(now.getMonth() + 1) + p(now.getDate()) + '-' +
    p(now.getHours()) + p(now.getMinutes()) + p(now.getSeconds())
  )
}

export async function registerCandidate({ builtDesktop }) {
  const info = await gitInfo()
  const candidate = {
    id: newCandidateId(),
    createdAt: Date.now(),
    gitCommit: info.commit,
    gitSubject: info.subject,
    dirty: info.dirty,
    dirtyFiles: info.dirtyFiles || [],
    builtDesktop: !!builtDesktop,
    baseVersion: currentVersion(),
    published: false,
  }
  writeCandidates([candidate, ...readCandidates()])
  return candidate
}

function patchCandidate(id, patch) {
  const list = readCandidates()
  const idx = list.findIndex((c) => c.id === id)
  if (idx === -1) return null
  list[idx] = { ...list[idx], ...patch }
  writeCandidates(list)
  return list[idx]
}

/**
 * 删除一条候选版本记录（未发布的直接删；已发布的只删这条历史记录本身 ——
 * 不碰 version-policy，不影响线上用户端已经收到的更新提示，见 console.mjs
 * 的路由注释和 page.mjs 的确认文案）。原子写，惯例照抄 writeCandidates。
 */
export function deleteCandidate(id) {
  const list = readCandidates()
  const idx = list.findIndex((c) => c.id === id)
  if (idx === -1) return { ok: false, error: '找不到这条候选版本记录' }
  const [removed] = list.splice(idx, 1)
  writeCandidates(list)
  return { ok: true, removed }
}

// ---------------------------------------------------------------------------
// 二区：构建测试版本
// ---------------------------------------------------------------------------

async function runStep(emit, label, command, args) {
  emit({ type: 'log', line: `$ ${command} ${args.join(' ')}` })
  const { code } = await spawnStream(command, args, { cwd: REPO_ROOT }, (line) => emit({ type: 'log', line }))
  const ok = code === 0
  emit({ type: 'step', id: label, status: ok ? 'ok' : 'fail' })
  return ok
}

/**
 * npm run typecheck → npm run build →（可选）npm run build:desktop。
 * 成功才登记候选；失败什么都不登记，日志留在页面上给人看。
 *
 * 注意这一步 **不碰版本号，也不碰 version-policy** —— 用户端在这一刻完全
 * 不知道有新东西存在，这正是"测试版本"的定义。
 */
export async function buildTestVersion(emit, { desktop = false } = {}) {
  emit({ type: 'step', id: 'typecheck', status: 'running' })
  if (!(await runStep(emit, 'typecheck', 'npm', ['run', 'typecheck']))) {
    emit({ type: 'log', line: 'typecheck 没过 —— 不登记候选版本。把上面的报错原样丢给 agent 让它修。' })
    return { ok: false, failedAt: 'typecheck' }
  }

  emit({ type: 'step', id: 'build', status: 'running' })
  if (!(await runStep(emit, 'build', 'npm', ['run', 'build']))) {
    emit({ type: 'log', line: '构建失败 —— 不登记候选版本。' })
    return { ok: false, failedAt: 'build' }
  }

  let builtDesktop = false
  if (desktop) {
    emit({ type: 'step', id: 'desktop', status: 'running' })
    builtDesktop = await runStep(emit, 'desktop', 'npm', ['run', 'build:desktop'])
    if (!builtDesktop) {
      emit({ type: 'log', line: 'build:desktop 失败 —— web 构建是好的，仍然登记候选版本，只是没有 .app。' })
    }
  }

  const candidate = await registerCandidate({ builtDesktop })
  emit({ type: 'log', line: `已登记候选版本 ${candidate.id}（commit ${candidate.gitCommit || '未知'}${candidate.dirty ? '，工作树有未提交改动' : ''}）` })
  emit({ type: 'log', line: '现在可以点「打开测试版」自己先试。用户端在你点「发布」之前收不到任何更新提示。' })
  return { ok: true, candidate }
}

// ---------------------------------------------------------------------------
// 二区：测试版实例（独立端口 / 独立 pid / 独立日志，与生产实例并存）
// ---------------------------------------------------------------------------

function portFree(port) {
  return new Promise((resolve) => {
    const srv = net.createServer()
    srv.once('error', () => resolve(false))
    srv.once('listening', () => srv.close(() => resolve(true)))
    srv.listen(port, '127.0.0.1')
  })
}

/** 4180，占用则顺延（最多 20 个），生产实例的端口永远跳过。 */
export async function pickPreviewPort(preferred = PREVIEW_DEFAULT_PORT, avoid = []) {
  for (let p = preferred; p < preferred + 20; p++) {
    if (avoid.includes(p)) continue
    if (await portFree(p)) return p
  }
  return preferred
}

export function previewStatus() {
  const pid = readPid(PREVIEW_PID)
  const prefs = readPrefs()
  return { pid, alive: isAlive(pid), port: prefs.previewPort || null, candidateId: prefs.previewCandidateId || null }
}

export async function previewReachable(port) {
  const r = await httpGetJson(`http://127.0.0.1:${port}/`, { timeoutMs: 2500 })
  return r.ok
}

/**
 * `vite preview` on its own port over apps/web/dist. Deliberately a SEPARATE
 * daemon from startWeb(): its own pid file and log file, so 停止测试版 can
 * never take production down with it, and both can be alive at once.
 *
 * apps/web/vite.config.ts's `preview.proxy` already points /api and /ws at the
 * production API port, so the test build talks to the real server — that is the
 * point: you are testing the new UI against your actual data.
 */
export async function startPreview({ candidateId, avoidPorts = [] }) {
  if (!fs.existsSync(path.join(WEB_DIST, 'index.html'))) {
    return { ok: false, error: '还没有 apps/web/dist —— 先点「构建测试版本」。' }
  }
  const existing = previewStatus()
  if (existing.alive) {
    return { ok: true, alreadyRunning: true, pid: existing.pid, port: existing.port, candidateId: existing.candidateId }
  }
  const port = await pickPreviewPort(PREVIEW_DEFAULT_PORT, avoidPorts)
  const started = startDaemon({
    pidFile: PREVIEW_PID,
    logFile: PREVIEW_LOG,
    command: process.execPath,
    args: [VITE_BIN, 'preview', '--host', '--strictPort', '--port', String(port)],
    cwd: WEB_DIR,
    env: process.env,
  })
  savePrefs({ previewPort: port, previewCandidateId: candidateId || null })
  const deadline = Date.now() + 15000
  let reachable = false
  while (Date.now() < deadline) {
    if (await previewReachable(port)) { reachable = true; break }
    await new Promise((r) => setTimeout(r, 400))
  }
  return { ok: true, alreadyRunning: false, pid: started.pid, port, candidateId: candidateId || null, reachable }
}

export async function stopPreview() {
  const r = await stopDaemon({ pidFile: PREVIEW_PID })
  savePrefs({ previewPort: null, previewCandidateId: null })
  return r
}

// ---------------------------------------------------------------------------
// 当前运行模式（dev 还是生产）
// ---------------------------------------------------------------------------

function listeningPid(port) {
  return new Promise((resolve) => {
    execFile('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'], { timeout: 4000 }, (err, stdout) => {
      const pid = Number(String(stdout || '').trim().split('\n')[0])
      resolve(Number.isInteger(pid) && pid > 0 ? pid : null)
    })
  })
}

function psField(pid, field) {
  return new Promise((resolve) => {
    execFile('ps', ['-o', `${field}=`, '-p', String(pid)], { timeout: 4000 }, (err, stdout) => {
      resolve(String(stdout || '').trim())
    })
  })
}

/**
 * The process listening on the port plus its parent's command line.
 *
 * The parent matters: `tsx watch src/index.ts` re-execs the app as a CHILD, and
 * the child's argv has no "watch" in it at all — looking only at the listener
 * makes a dev server indistinguishable from a production one. The giveaway is
 * one level up.
 */
async function pidCommands(pid) {
  const command = await psField(pid, 'command')
  const ppidRaw = await psField(pid, 'ppid')
  const ppid = Number(ppidRaw)
  const parent = Number.isInteger(ppid) && ppid > 1 ? await psField(ppid, 'command') : ''
  return { command, parent }
}

const DEV_RE = /tsx\b[^\n]*\bwatch\b|\bvite\b(?![^\n]*preview)/

/**
 * "谁占着 8787 / 5173？" —— 四种答案：
 *   none     没人监听
 *   managed  控制台自己起的生产实例（pid 文件对得上）
 *   dev      别人起的 tsx watch / vite dev（发布流程不去重启它，只提示）
 *   other    有人监听，但认不出是什么（同样不去动）
 * 发布时重启生产实例**只**针对 managed —— 控制台没起的进程一律不碰。
 */
export async function detectRunMode({ apiPort, webPort }) {
  async function one(port, managedPidFile) {
    const managedPid = readPid(managedPidFile)
    if (isAlive(managedPid)) return { port, occupied: true, kind: 'managed', pid: managedPid, command: null }
    const pid = await listeningPid(port)
    if (!pid) return { port, occupied: false, kind: 'none', pid: null, command: null }
    const { command, parent } = await pidCommands(pid)
    const isDev = DEV_RE.test(command) || DEV_RE.test(parent)
    return { port, occupied: true, kind: isDev ? 'dev' : 'other', pid, command }
  }
  const api = await one(apiPort, SERVER_PID)
  const web = await one(webPort, WEB_PID)
  return { api, web, devMode: api.kind === 'dev' || web.kind === 'dev' }
}

// ---------------------------------------------------------------------------
// 三区：发布 —— 唯一会让用户端收到更新提示的地方
// ---------------------------------------------------------------------------

const PUBLISH_PLATFORMS = ['web', 'ios', 'macos']

/**
 * 把一次发布会发出的请求原样算出来，不发送。给 UI 的确认面板展示，也是
 * 自动化验证唯一该走的路径 —— 真发一次就等于给所有用户端推送了更新提示。
 */
export function planPublish({ version, notes, announce }) {
  const trimmedNotes = String(notes || '').trim()
  const latestVersions = {}
  for (const p of PUBLISH_PLATFORMS) latestVersions[p] = version
  const plan = {
    packageJson: { path: ROOT_PKG_JSON, from: currentVersion(), to: version },
    build: 'npm run build',
    // minVersions 刻意不在 body 里：PUT 是 patch 语义，不带就不动硬门禁。
    versionPolicy: {
      method: 'PUT',
      path: '/api/owner/version-policy',
      body: { latestVersions, notes: trimmedNotes },
    },
    announcement: null,
  }
  if (announce) {
    const firstLine = trimmedNotes.split('\n').map((l) => l.trim()).find(Boolean) || '有新版本可用'
    plan.announcement = {
      method: 'POST',
      path: '/api/owner/announcements',
      body: { text: `${firstLine}（v${version}）`, level: 'info' },
    }
  }
  return plan
}

/**
 * 真发布。ownerRequest 由 console.mjs 注入（它才持有 X-Owner-Key），
 * 签名 (method, path, bodyObj) -> { ok, status, json }.
 *
 * 顺序有意如此：先改版本号 → 重建（版本号由 vite 在构建时注入，不重建就
 * 是"说了新版本，发的还是旧字节"）→ 重启生产实例 → 最后才通知客户端。
 * 通知放在最后，是为了"用户端被告知有新版本时，新版本已经真的在服务器上"。
 */
export async function publish(emit, { candidateId, version, notes, announce, restartServer = false }, deps) {
  const { ownerRequest, restartWeb, restartServerFn, getPorts } = deps
  const plan = planPublish({ version, notes, announce })

  if (!isValidVersion(version)) {
    emit({ type: 'log', line: `版本号 "${version}" 不是 x.y.z 格式，发布中止。` })
    return { ok: false, failedAt: 'version' }
  }

  emit({ type: 'step', id: 'version', status: 'running' })
  const set = setRootVersion(version)
  if (!set.ok) {
    emit({ type: 'log', line: `改写 package.json 失败：${set.error}` })
    emit({ type: 'step', id: 'version', status: 'fail' })
    return { ok: false, failedAt: 'version' }
  }
  emit({ type: 'log', line: `package.json: ${set.from} → ${set.to}（只改了 version 这一个字段）` })
  emit({ type: 'step', id: 'version', status: 'ok' })

  emit({ type: 'step', id: 'build', status: 'running' })
  emit({ type: 'log', line: '$ npm run build   （版本号由 vite 在构建时注入，必须重建）' })
  const { code } = await spawnStream('npm', ['run', 'build'], { cwd: REPO_ROOT }, (line) => emit({ type: 'log', line }))
  if (code !== 0) {
    emit({ type: 'step', id: 'build', status: 'fail' })
    emit({ type: 'log', line: `构建失败 —— package.json 已经是 ${version} 了，但没有发出任何更新通知；修好后重新点发布即可。` })
    return { ok: false, failedAt: 'build' }
  }
  emit({ type: 'step', id: 'build', status: 'ok' })

  // 让发布原子化：版本号写入 + 构建都成功之后，立刻把 package.json 的版本号
  // 改动提交掉，不要再留到下一次发布才发现工作树是脏的。只 add/commit 这一
  // 个文件；提交失败不拦发布（详见 commitVersionBump 的注释）。
  emit({ type: 'step', id: 'commit', status: 'running' })
  const committed = await commitVersionBump(emit, version)
  emit({ type: 'step', id: 'commit', status: committed.ok ? 'ok' : 'fail' })

  emit({ type: 'step', id: 'restart', status: 'running' })
  const ports = getPorts()
  const mode = await detectRunMode(ports)
  if (mode.web.kind === 'managed') {
    await restartWeb(ports)
    emit({ type: 'log', line: `生产 Web 实例已重启（端口 ${ports.webPort}）` })
  } else if (mode.web.kind === 'dev') {
    emit({ type: 'log', line: `端口 ${ports.webPort} 上跑的是 dev 模式的 vite（pid ${mode.web.pid}）—— 不去动它，dev 会自己热更新。` })
  } else if (mode.web.kind === 'other') {
    emit({ type: 'log', line: `端口 ${ports.webPort} 上有个不是控制台起的进程（pid ${mode.web.pid}）—— 不去动它。要让生产实例跑起来，去「部署运维」页签处理。` })
  } else {
    emit({ type: 'log', line: '生产 Web 实例没在跑，跳过重启（要对外服务的话去「部署运维」点启动）。' })
  }
  if (restartServer) {
    if (mode.api.kind === 'managed') {
      const healthy = await restartServerFn(ports)
      emit({ type: 'log', line: healthy ? `生产服务端已重启并通过健康检查（端口 ${ports.apiPort}）` : '生产服务端重启后没通过健康检查，看 deploy/run/server.log' })
    } else if (mode.api.kind === 'dev') {
      emit({ type: 'log', line: `端口 ${ports.apiPort} 上是 dev 模式的 tsx watch（pid ${mode.api.pid}）—— 不去动它，它自己会重启。` })
    } else if (mode.api.kind === 'other') {
      emit({ type: 'log', line: `端口 ${ports.apiPort} 上有个不是控制台起的进程（pid ${mode.api.pid}）—— 不去动它。` })
    } else {
      emit({ type: 'log', line: '生产服务端没在跑，跳过重启。' })
    }
  }
  emit({ type: 'step', id: 'restart', status: 'ok' })

  emit({ type: 'step', id: 'policy', status: 'running' })
  emit({ type: 'log', line: `PUT /api/owner/version-policy  latestVersions = ${PUBLISH_PLATFORMS.map((p) => `${p}:${version}`).join(' ')}（minVersions 不动）` })
  const policyRes = await ownerRequest('PUT', plan.versionPolicy.path, plan.versionPolicy.body)
  if (!policyRes.ok) {
    emit({ type: 'step', id: 'policy', status: 'fail' })
    emit({ type: 'log', line: `更新版本策略失败（HTTP ${policyRes.status ?? '无响应'}）：${policyRes.error || JSON.stringify(policyRes.json)}` })
    emit({ type: 'log', line: '新代码已经在跑了，只是客户端还没被告知 —— 服务端起来后回到这一页重新发布即可。' })
    return { ok: false, failedAt: 'policy' }
  }
  emit({ type: 'step', id: 'policy', status: 'ok' })
  emit({ type: 'log', line: '版本策略已更新 —— 从这一刻起用户端会看到更新提示。' })

  let announced = false
  if (plan.announcement) {
    emit({ type: 'step', id: 'announce', status: 'running' })
    const annRes = await ownerRequest('POST', plan.announcement.path, plan.announcement.body)
    announced = !!annRes.ok
    emit({ type: 'step', id: 'announce', status: announced ? 'ok' : 'fail' })
    emit({
      type: 'log',
      line: announced
        ? `站内公告已发布：${plan.announcement.body.text}`
        : `公告发布失败（HTTP ${annRes.status ?? '无响应'}）—— 版本策略已经生效，公告可以去「公告」页签补发。`,
    })
  }

  const updated = candidateId
    ? patchCandidate(candidateId, {
        published: true,
        publishedAt: Date.now(),
        publishedVersion: version,
        notes: String(notes || '').trim(),
        announced,
      })
    : null

  emit({ type: 'log', line: `发布完成：v${version}` })
  return { ok: true, version, candidate: updated, announced }
}

// ---------------------------------------------------------------------------
// 四区：历史与回滚
// ---------------------------------------------------------------------------

export function publishedHistory() {
  return readCandidates()
    .filter((c) => c.published)
    .sort((a, b) => (b.publishedAt || 0) - (a.publishedAt || 0))
}

/**
 * 回滚指引 —— 命令给出来，由人自己跑。
 * 控制台不做自动 `git checkout` / `git reset`：工作树可能有别人没提交的改动，
 * 一个自动 reset 能把它们连根删掉。
 */
export function rollbackGuide(candidate) {
  const hash = candidate.gitCommit || '<该版本的 commit>'
  return {
    commit: candidate.gitCommit,
    dirty: candidate.dirty,
    commands: [
      `git checkout ${hash}`,
      'npm run build',
      '回到「部署运维」页签点「停止」再点「启动」（或本页发布流程里的重启）',
    ],
    warning:
      '只回代码，不回数据库。这之后产生的聊天、文件、账号都还在 —— 如果那期间发生过 schema 迁移，回到旧代码可能读不了新库，那种情况要走「备份」页签恢复对应时间点的备份。',
  }
}

/**
 * 真正能立刻止血的动作：把 version-policy 的 latestVersions 改回上一个版本，
 * 新客户端就不再被提示升级。同样不碰 minVersions。
 */
export async function rollbackLatestVersion(version, { ownerRequest }) {
  if (!isValidVersion(version)) return { ok: false, error: '版本号必须是 x.y.z' }
  const latestVersions = {}
  for (const p of PUBLISH_PLATFORMS) latestVersions[p] = version
  const res = await ownerRequest('PUT', '/api/owner/version-policy', { latestVersions })
  if (!res.ok) return { ok: false, error: `HTTP ${res.status ?? '无响应'}：${res.error || ''}` }
  return { ok: true, version, policy: res.json && res.json.policy }
}
