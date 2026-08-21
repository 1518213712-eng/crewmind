/**
 * Minimal app-server driver: speaks JSON-RPC over stdio to `codex-app-server`,
 * runs one turn, auto-answers approval requests, and records EVERY frame in
 * both directions to capture/<label>.rpc.jsonl.
 *
 * Usage: node drive.mjs --label mock-toolcall --prompt "..." [--approve accept]
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const argv = process.argv.slice(2)
const flag = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d }

const LABEL = flag('label', 'session')
const PROMPT = flag('prompt', 'Say hello.')
const APPROVE = flag('approve', 'accept')
const CODEX_HOME = flag('codex-home', process.env.CODEX_HOME)
const BIN = flag('bin', path.join(os.homedir(), 'dev/codex-harness/codex-rs/target/dev-small/codex-app-server'))
const CWD = flag('cwd', process.cwd())
const TIMEOUT_MS = Number(flag('timeout', 60000))

const out = path.join(HERE, `${LABEL}.rpc.jsonl`)
fs.writeFileSync(out, '')
const rec = (dir, msg) =>
  fs.appendFileSync(out, JSON.stringify({ t: new Date().toISOString(), dir, msg }) + '\n')

const child = spawn(BIN, ['--listen', 'stdio://'], {
  env: {
    ...process.env,
    CODEX_HOME,
    CODEX_BRIDGE_KEY: 'not-a-real-key-bridge-injects-its-own',
    RUST_LOG: process.env.RUST_LOG || 'error',
  },
  stdio: ['pipe', 'pipe', 'pipe'],
})
child.stderr.on('data', (d) => process.stderr.write(`[app-server] ${d}`))

let nextId = 1
const pending = new Map()
function send(msg) {
  rec('client->server', msg)
  child.stdin.write(JSON.stringify(msg) + '\n')
}
function request(method, params) {
  const id = nextId++
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject })
    send({ id, method, params })
  })
}
function notify(method, params) { send({ method, params }) }
function respond(id, result) { send({ id, result }) }

let done
const finished = new Promise((r) => (done = r))

let buf = ''
child.stdout.on('data', (chunk) => {
  buf += chunk.toString('utf8')
  let nl
  while ((nl = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, nl).trim()
    buf = buf.slice(nl + 1)
    if (!line) continue
    let msg
    try { msg = JSON.parse(line) } catch { continue }
    rec('server->client', msg)

    if (msg.id !== undefined && (msg.result !== undefined || msg.error !== undefined)) {
      const p = pending.get(msg.id)
      pending.delete(msg.id)
      if (p) (msg.error ? p.reject(new Error(JSON.stringify(msg.error))) : p.resolve(msg.result))
      continue
    }
    if (msg.id !== undefined && msg.method) {
      // Server-initiated request (approvals, elicitations, ...)
      const m = msg.method
      if (m.endsWith('requestApproval')) respond(msg.id, { decision: APPROVE })
      else if (m === 'item/tool/requestUserInput') respond(msg.id, { response: 'ok' })
      else respond(msg.id, {})
      continue
    }
    if (msg.method === 'turn/completed' || msg.method === 'turn/failed') {
      setTimeout(() => done(), 400)
    }
  }
})

const t = setTimeout(() => { console.error('TIMEOUT'); done() }, TIMEOUT_MS)

try {
  const init = await request('initialize', {
    clientInfo: { name: 'crewmind_codex_bridge_probe', title: 'Crewmind bridge probe', version: '0.0.1' },
  })
  console.log('initialize ok:', JSON.stringify(init).slice(0, 300))
  notify('initialized', {})
  const thread = await request('thread/start', { cwd: CWD, approvalPolicy: 'on-request', sandbox: 'read-only' })
  const threadId = thread.thread.id
  console.log('thread:', threadId)
  const turn = await request('turn/start', {
    threadId,
    input: [{ type: 'text', text: PROMPT }],
  })
  console.log('turn:', turn.turn.id)
  await finished
} catch (e) {
  console.error('DRIVER ERROR:', e.message)
} finally {
  clearTimeout(t)
  child.kill('SIGKILL')
  console.log('frames written to', out)
}
