// Supervises the `codex-app-server` child process and speaks JSON-RPC to it
// over stdio.
//
// ONE process per Crewmind server, shared by every harness task: the app-server
// is thread-oriented (`thread/start` per task) and holds a session store, so a
// process per task would multiply a 255 MB binary by the parallelism limit for
// no benefit.
//
// ---------------------------------------------------------------------------
// WHAT THE CONFIG OVERRIDES ARE FOR — read before changing any of them
// ---------------------------------------------------------------------------
// `-c key=value` overrides mean we never write a config.toml, so nothing about
// this deployment can leak into (or be influenced by) a file a human edits.
//
//   CODEX_HOME                    isolated dir under the server's data dir. The
//                                 operator's own ~/.codex is NEVER touched — no
//                                 read, no write, no personal ChatGPT login.
//   model_provider(s).*           points the harness at our loopback bridge.
//   project_doc_max_bytes=0       disables AGENTS.md discovery. Crewmind's
//                                 persona comes from base_instructions and the
//                                 composed prompt; a stray AGENTS.md in a room's
//                                 shared folder must not be able to reprogram a
//                                 colleague.
//   features.plugins / .remote_plugin / .recommended_plugins = false
//   check_for_update_on_startup=false
//   chatgpt_base_url=<blackhole>  the four together are the OUTBOUND BLOCK. A
//                                 stock app-server phones chatgpt.com on startup
//                                 (`GET /backend-api/plugins/featured`, 401) and
//                                 can check for updates. A self-hosted product
//                                 does not get to call home. The base URL points
//                                 at a closed loopback port so that anything we
//                                 failed to switch off fails INSTANTLY and
//                                 LOCALLY instead of reaching the internet.
//   web_search=disabled           the OpenAI server-side web_search tool has no
//                                 upstream equivalent (FINDINGS §3.3); turning
//                                 it off is better than shipping a tool that
//                                 silently never works.
//   otel.* left alone             defaults to disabled upstream.

import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import fs from 'node:fs'
import { appServerBin, harnessAvailability, harnessHomeDir } from './config'
import { startBridge, type BridgeHandle, type BridgeOptions } from './bridge'

/** Env var name the app-server reads the bridge's bearer token from. */
const BRIDGE_KEY_ENV = 'CREWMIND_HARNESS_BRIDGE_KEY'
/** Provider id registered inside the harness for our bridge. */
export const BRIDGE_PROVIDER_ID = 'crewmind_bridge'
/**
 * A loopback port nothing listens on. Any outbound call we failed to disable
 * fails here in microseconds rather than reaching OpenAI.
 */
const BLACKHOLE_URL = 'http://127.0.0.1:9/crewmind-outbound-blocked'

type Json = Record<string, unknown>

export type NotificationHandler = (method: string, params: Json) => void
/** Return true to claim a server-initiated request; false to let another try. */
export type ServerRequestHandler = (method: string, id: number | string, params: Json) => boolean

export interface AppServerClient {
  request(method: string, params: Json): Promise<Json>
  notify(method: string, params: Json): void
  respond(id: number | string, result: Json): void
  respondError(id: number | string, code: number, message: string): void
  onNotification(handler: NotificationHandler): () => void
  onServerRequest(handler: ServerRequestHandler): () => void
  /** Fired when the child dies; every in-flight request has already rejected. */
  onDown(handler: (reason: string) => void): () => void
  readonly bridge: BridgeHandle
  stop(): Promise<void>
}

interface Pending {
  resolve: (value: Json) => void
  reject: (err: Error) => void
}

export interface StartAppServerOptions {
  bridge?: BridgeOptions
  /** Backoff ceiling for restarts. Overridable so tests don't wait 30s. */
  maxBackoffMs?: number
}

class Supervisor implements AppServerClient {
  private child: ChildProcessWithoutNullStreams | null = null
  private buffer = ''
  private nextId = 1
  private readonly pending = new Map<number, Pending>()
  private readonly notificationHandlers = new Set<NotificationHandler>()
  private readonly serverRequestHandlers = new Set<ServerRequestHandler>()
  private readonly downHandlers = new Set<(reason: string) => void>()
  private backoffMs = 500
  private stopping = false
  private restartTimer: NodeJS.Timeout | null = null
  private readyPromise: Promise<void> | null = null

  constructor(
    private readonly bin: string,
    private readonly codexHome: string,
    public readonly bridge: BridgeHandle,
    private readonly maxBackoffMs: number,
  ) {}

  // --- lifecycle -----------------------------------------------------------

  /** Spawns (if needed) and completes the `initialize` handshake. */
  ready(): Promise<void> {
    if (this.readyPromise) return this.readyPromise
    this.readyPromise = this.spawnAndInitialize().catch((err) => {
      this.readyPromise = null
      throw err
    })
    return this.readyPromise
  }

  private async spawnAndInitialize(): Promise<void> {
    fs.mkdirSync(this.codexHome, { recursive: true })
    const args = ['--listen', 'stdio://', '--session-source', 'vscode']
    for (const override of this.configOverrides()) args.push('-c', override)

    const child = spawn(this.bin, args, {
      // A DELIBERATELY NARROW env. The child inherits PATH (it shells out to
      // run commands) and the bridge token, and nothing else from this
      // process — in particular none of Crewmind's own secrets, and no
      // OPENAI_API_KEY / CODEX_* that might exist on the operator's box.
      env: {
        PATH: process.env.PATH ?? '',
        HOME: process.env.HOME ?? '',
        SHELL: process.env.SHELL ?? '/bin/zsh',
        TMPDIR: process.env.TMPDIR ?? '/tmp',
        LANG: process.env.LANG ?? 'en_US.UTF-8',
        CODEX_HOME: this.codexHome,
        [BRIDGE_KEY_ENV]: this.bridge.token,
        RUST_LOG: process.env.CREWMIND_HARNESS_RUST_LOG || 'error',
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    this.child = child
    this.buffer = ''

    child.stdout.on('data', (chunk: Buffer) => this.onStdout(chunk))
    child.stderr.on('data', (chunk: Buffer) => {
      const line = chunk.toString('utf8').trim()
      if (line) console.warn(`[harness/app-server] ${line.slice(0, 2000)}`)
    })
    child.on('exit', (code, signal) => this.onExit(`exit code=${code} signal=${signal}`))
    child.on('error', (err) => this.onExit(`spawn error: ${err.message}`))

    await this.request('initialize', {
      clientInfo: { name: 'crewmind', title: 'Crewmind', version: '0.0.1' },
    })
    this.notify('initialized', {})
    // A process that stayed up long enough to handshake is a healthy one.
    this.backoffMs = 500
  }

  private configOverrides(): string[] {
    return [
      `model_provider=${BRIDGE_PROVIDER_ID}`,
      `model_providers.${BRIDGE_PROVIDER_ID}.name=Crewmind Bridge`,
      `model_providers.${BRIDGE_PROVIDER_ID}.base_url=${this.bridge.url}`,
      `model_providers.${BRIDGE_PROVIDER_ID}.env_key=${BRIDGE_KEY_ENV}`,
      `model_providers.${BRIDGE_PROVIDER_ID}.wire_api=responses`,
      `model_providers.${BRIDGE_PROVIDER_ID}.requires_openai_auth=false`,
      // Retries are Crewmind's job: the harness retrying a translated request
      // would double-bill the room without anyone seeing why.
      `model_providers.${BRIDGE_PROVIDER_ID}.request_max_retries=0`,
      `model_providers.${BRIDGE_PROVIDER_ID}.stream_max_retries=0`,
      'disable_response_storage=true',
      // --- outbound block (see header) ---
      'features.plugins=false',
      'features.remote_plugin=false',
      'features.recommended_plugins=false',
      'check_for_update_on_startup=false',
      `chatgpt_base_url=${BLACKHOLE_URL}`,
      'web_search=disabled',
      // --- persona ownership ---
      'project_doc_max_bytes=0',
    ]
  }

  private onExit(reason: string) {
    const child = this.child
    this.child = null
    this.readyPromise = null
    child?.stdout.removeAllListeners()
    child?.stderr.removeAllListeners()

    const err = new Error(`codex-app-server 已退出（${reason}）`)
    for (const [, pending] of this.pending) pending.reject(err)
    this.pending.clear()
    for (const handler of this.downHandlers) {
      try {
        handler(reason)
      } catch (e) {
        console.error('[harness/app-server] down handler threw:', e)
      }
    }
    if (this.stopping) return

    console.error(`[harness/app-server] ${reason}; ${this.backoffMs}ms 后重启`)
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null
      this.ready().catch((e) => console.error('[harness/app-server] 重启失败:', e))
    }, this.backoffMs)
    this.restartTimer.unref?.()
    this.backoffMs = Math.min(this.backoffMs * 2, this.maxBackoffMs)
  }

  async stop(): Promise<void> {
    this.stopping = true
    if (this.restartTimer) clearTimeout(this.restartTimer)
    this.child?.kill('SIGTERM')
    this.child = null
    this.readyPromise = null
    await this.bridge.close()
  }

  // --- wire ----------------------------------------------------------------

  private onStdout(chunk: Buffer) {
    this.buffer += chunk.toString('utf8')
    let newline: number
    while ((newline = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, newline).trim()
      this.buffer = this.buffer.slice(newline + 1)
      if (!line) continue
      let msg: Json
      try {
        msg = JSON.parse(line) as Json
      } catch {
        console.warn('[harness/app-server] 收到非 JSON 行，已忽略')
        continue
      }
      this.dispatch(msg)
    }
  }

  private dispatch(msg: Json) {
    const id = msg.id as number | undefined
    // A response to something we asked.
    if (id !== undefined && (msg.result !== undefined || msg.error !== undefined)) {
      const pending = this.pending.get(id)
      this.pending.delete(id)
      if (!pending) return
      if (msg.error) pending.reject(new Error(JSON.stringify(msg.error)))
      else pending.resolve((msg.result ?? {}) as Json)
      return
    }
    const method = msg.method as string | undefined
    if (!method) return
    const params = (msg.params ?? {}) as Json

    // A request FROM the server (approvals, elicitations). It MUST be answered
    // or the turn hangs forever — so an unclaimed one gets an explicit refusal
    // rather than silence.
    if (msg.id !== undefined) {
      for (const handler of this.serverRequestHandlers) {
        try {
          if (handler(method, msg.id as number | string, params)) return
        } catch (err) {
          console.error(`[harness/app-server] server request handler threw for ${method}:`, err)
        }
      }
      console.warn(`[harness/app-server] 无人认领的服务端请求 ${method}，按拒绝处理`)
      this.respondError(msg.id as number | string, -32601, `unhandled server request: ${method}`)
      return
    }

    for (const handler of this.notificationHandlers) {
      try {
        handler(method, params)
      } catch (err) {
        console.error(`[harness/app-server] notification handler threw for ${method}:`, err)
      }
    }
  }

  private write(msg: Json) {
    const child = this.child
    if (!child || child.killed) throw new Error('codex-app-server 未在运行')
    child.stdin.write(`${JSON.stringify(msg)}\n`)
  }

  request(method: string, params: Json): Promise<Json> {
    const id = this.nextId++
    return new Promise<Json>((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      try {
        this.write({ id, method, params })
      } catch (err) {
        this.pending.delete(id)
        reject(err instanceof Error ? err : new Error(String(err)))
      }
    })
  }

  notify(method: string, params: Json): void {
    this.write({ method, params })
  }

  respond(id: number | string, result: Json): void {
    this.write({ id, result })
  }

  respondError(id: number | string, code: number, message: string): void {
    this.write({ id, error: { code, message } })
  }

  onNotification(handler: NotificationHandler): () => void {
    this.notificationHandlers.add(handler)
    return () => this.notificationHandlers.delete(handler)
  }

  onServerRequest(handler: ServerRequestHandler): () => void {
    this.serverRequestHandlers.add(handler)
    return () => this.serverRequestHandlers.delete(handler)
  }

  onDown(handler: (reason: string) => void): () => void {
    this.downHandlers.add(handler)
    return () => this.downHandlers.delete(handler)
  }
}

// --- process-wide lazy singleton -------------------------------------------

let instance: Supervisor | null = null
let starting: Promise<AppServerClient> | null = null

/**
 * Starts (or returns) the shared app-server. Rejects with a readable Chinese
 * message when the harness is not configured — the runtime turns that into a
 * normal task failure rather than a crash.
 */
export function getAppServer(options: StartAppServerOptions = {}): Promise<AppServerClient> {
  if (instance) return instance.ready().then(() => instance as AppServerClient)
  if (starting) return starting
  starting = (async () => {
    const availability = harnessAvailability()
    if (!availability.available) throw new Error(availability.reason)
    const bridge = await startBridge(options.bridge)
    const supervisor = new Supervisor(
      appServerBin() as string,
      harnessHomeDir(),
      bridge,
      options.maxBackoffMs ?? 30_000,
    )
    try {
      await supervisor.ready()
    } catch (err) {
      await bridge.close()
      throw err
    }
    instance = supervisor
    return supervisor as AppServerClient
  })()
  starting = starting.finally(() => {
    starting = null
  })
  return starting
}

/** Tears the shared process down. Used by tests and by graceful shutdown. */
export async function stopAppServer(): Promise<void> {
  const current = instance
  instance = null
  await current?.stop()
}
