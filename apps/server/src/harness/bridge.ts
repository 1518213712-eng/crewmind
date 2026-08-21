// The local Responses-API endpoint the harness talks to.
//
// One loopback HTTP server per Crewmind process, bound to 127.0.0.1 on an
// EPHEMERAL port. The app-server is configured with it as a custom model
// provider (`base_url = http://127.0.0.1:<port>/v1`, `wire_api = "responses"`),
// so every model call the harness makes lands here and is translated by
// translate.ts into a plain chat/completions call to the room's real vendor.
//
// ---------------------------------------------------------------------------
// CREDENTIALS
// ---------------------------------------------------------------------------
// The API key is handed in per THREAD via `register()` and lives ONLY in this
// module's in-memory map and in the outbound Authorization header. It is never
// written to a log line, never put into an error string, and never returned to
// the harness — every upstream error body is run through `redact()` with the
// key we are holding before it is forwarded. The audit that preceded this
// module closed four leak paths; this file must not open a fifth.
//
// Requests carry the harness's own `thread-id` header (verified against a real
// capture — experiments/codex-bridge/capture/deepseek.wire.jsonl), which is how
// one shared bridge serves rooms on different providers at the same time.
//
// The bridge additionally requires the shared bearer token it generated at
// startup, so nothing else on the box can post a request through it even
// though the port is loopback-only.

import http from 'node:http'
import crypto from 'node:crypto'
import type { AddressInfo } from 'node:net'
import { redact } from '../crypto/redact'
import {
  ResponsesEmitter,
  pumpChatStream,
  toChatRequest,
  toSseFrame,
  type DroppedField,
} from './translate'
import {
  ANTHROPIC_DEFAULT_BASE_URL,
  ANTHROPIC_VERSION,
  anthropicErrorCode,
  maxTokensFor,
  pumpAnthropicStream,
  toAnthropicRequest,
} from './anthropic'
import {
  anthropicCacheEnabled,
  anthropicMaxTokensOverride,
  anthropicThinkingEnabled,
  type HarnessDialect,
} from './config'

/** Where one thread's model calls actually go. */
export interface ThreadUpstream {
  /**
   * e.g. https://api.deepseek.com/v1 — no trailing slash.
   *
   * The two dialects use different conventions, matching what each vendor
   * documents and what providers/types.ts already promises:
   *   - 'chat'      -> base ends in the version segment; we append
   *                    "/chat/completions".
   *   - 'anthropic' -> base is the API root WITHOUT "/v1"; we append
   *                    "/v1/messages". Empty means api.anthropic.com.
   */
  baseUrl: string
  /** Raw secret. In memory only. */
  apiKey: string
  /** The model the room picked; replaces the harness's own slug. */
  model: string
  /** Which translation module handles this thread. Defaults to 'chat'. */
  dialect?: HarnessDialect
}

/** One turn's translation bookkeeping, for the runtime's diagnostics. */
export interface BridgeCallStat {
  threadId: string
  model: string
  instructionsBytes: number
  requestBytes: number
  lite: boolean
  dropped: DroppedField[]
  droppedDeltas: number
  malformedToolArgs: string[]
  status: 'ok' | 'upstream_error' | 'bridge_error' | 'refused'
  /** Which adapter ran this turn. */
  dialect: HarnessDialect
  /** Anthropic only: the answer was cut off by the invented `max_tokens`. */
  truncated?: boolean
}

export interface BridgeOptions {
  /**
   * Hard ceiling on real upstream calls for this process. Exists because the
   * verification budget for this work was six DeepSeek calls; unset = no cap.
   * Reads CREWMIND_HARNESS_MAX_CALLS when not passed explicitly.
   */
  maxUpstreamCalls?: number
  /** Test seam: replaces `fetch` for the upstream call. */
  fetchImpl?: typeof fetch
  /** Called after every translated turn. Never receives credentials. */
  onCall?: (stat: BridgeCallStat) => void
}

export interface BridgeHandle {
  /** Base URL to give the harness, INCLUDING the `/v1` prefix. */
  url: string
  /** Bearer token the harness must present. Not a credential for anything else. */
  token: string
  register(threadId: string, upstream: ThreadUpstream): void
  unregister(threadId: string): void
  upstreamCalls(): number
  close(): Promise<void>
}

const MAX_ERROR_BODY = 600

export async function startBridge(options: BridgeOptions = {}): Promise<BridgeHandle> {
  const threads = new Map<string, ThreadUpstream>()
  const token = crypto.randomBytes(24).toString('base64url')
  const doFetch = options.fetchImpl ?? fetch
  const envCap = Number(process.env.CREWMIND_HARNESS_MAX_CALLS)
  const maxCalls =
    options.maxUpstreamCalls ?? (Number.isFinite(envCap) && envCap > 0 ? envCap : Number.POSITIVE_INFINITY)
  let calls = 0

  const server = http.createServer((req, res) => {
    void handle(req, res).catch((err) => {
      // Nothing here may surface a credential; this is the last-resort path.
      console.error('[harness/bridge] unhandled request failure:', redact(String(err)))
      if (!res.headersSent) res.writeHead(500, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: { message: 'bridge failure' } }))
    })
  })

  async function handle(req: http.IncomingMessage, res: http.ServerResponse) {
    const url = (req.url ?? '').replace(/\?.*$/, '')
    if (req.method === 'GET' && url === '/healthz') {
      res.writeHead(200, { 'content-type': 'text/plain' }).end('ok')
      return
    }
    if (req.method !== 'POST' || !url.endsWith('/responses')) {
      res.writeHead(404, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: { message: `no route for ${req.method} ${url}` } }))
      return
    }
    const auth = req.headers.authorization ?? ''
    if (auth !== `Bearer ${token}`) {
      res.writeHead(401, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: { message: 'bridge token mismatch' } }))
      return
    }

    const threadId = String(req.headers['thread-id'] ?? '')
    const upstream = threads.get(threadId)

    const raw = await readBody(req)
    let responsesReq: Record<string, unknown>
    try {
      responsesReq = JSON.parse(raw) as Record<string, unknown>
    } catch {
      res.writeHead(400, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: { message: 'invalid JSON body' } }))
      return
    }

    const responseId = `resp_cm_${crypto.randomBytes(8).toString('hex')}`
    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
    })
    const emitter = new ResponsesEmitter((event) => res.write(toSseFrame(event)), responseId)

    // A thread we were never told about must NOT fall back to some ambient
    // credential — that is how one room ends up billing another room's key.
    if (!upstream) {
      emitter.created(String(responsesReq.model ?? 'unknown'))
      emitter.failed('crewmind_unregistered_thread', '这个会话没有登记模型凭据，任务无法继续。')
      res.end()
      options.onCall?.({
        threadId,
        model: '',
        instructionsBytes: 0,
        requestBytes: raw.length,
        lite: false,
        dropped: [],
        droppedDeltas: 0,
        malformedToolArgs: [],
        status: 'refused',
        dialect: 'chat',
      })
      return
    }

    const dialect: HarnessDialect = upstream.dialect ?? 'chat'
    // Both adapters are kept in their own binding rather than a union: the
    // Anthropic result carries a `toolNames` map and a `max_tokens` the
    // chat/completions one has no equivalent for, and narrowing a union by a
    // sibling variable is exactly the kind of cast that rots.
    const anthropic =
      dialect === 'anthropic'
        ? toAnthropicRequest(responsesReq, upstream.model, {
            maxTokens: anthropicMaxTokensOverride() ?? maxTokensFor(upstream.model),
            thinking: anthropicThinkingEnabled(),
            cacheSystem: anthropicCacheEnabled(),
          })
        : null
    const chat = anthropic ? null : toChatRequest(responsesReq, upstream.model)
    const translated = (anthropic ?? chat)!
    emitter.created(translated.body.model)

    const stat: BridgeCallStat = {
      threadId,
      model: upstream.model,
      instructionsBytes: translated.instructionsBytes,
      requestBytes: raw.length,
      lite: translated.lite,
      dropped: translated.dropped,
      droppedDeltas: 0,
      malformedToolArgs: [],
      status: 'ok',
      dialect,
    }

    try {
      if (calls >= maxCalls) throw new Error(`upstream call budget exhausted (${maxCalls})`)
      calls++
      const target = upstreamTarget(dialect, upstream)
      const response = await doFetch(target.url, {
        method: 'POST',
        headers: target.headers,
        body: JSON.stringify(translated.body),
      })
      if (!response.ok || !response.body) {
        const body = await response.text().catch(() => '')
        // The vendor happily echoes the key it rejected. Redact BEFORE this
        // string can reach a log, the harness, or a chat bubble.
        const safe = redact(body.slice(0, MAX_ERROR_BODY), upstream.apiKey)
        stat.status = 'upstream_error'
        // The vendor's OWN words reach the room. The harness branches on eight
        // codes and RETRIES everything it does not recognise (see the note on
        // `anthropicErrorCode`), so the code decides retry-or-not and the
        // message decides what the human reads. A wrong code either replaces a
        // precise vendor message with a confident lie, or retries a request
        // that can never succeed.
        console.warn(
          `[harness/bridge] 上游 HTTP ${response.status} dialect=${dialect} model=${upstream.model}: ${safe.slice(0, 300)}`,
        )
        const code =
          dialect === 'anthropic'
            ? anthropicErrorCode(response.status, safe)
            : upstreamErrorCode(response.status, safe)
        emitter.failed(code, safe || `upstream HTTP ${response.status}`)
        res.end()
        options.onCall?.(stat)
        return
      }
      const stream = response.body as unknown as AsyncIterable<Uint8Array>
      if (anthropic) {
        const summary = await pumpAnthropicStream(stream, emitter, responseId, {
          toolNames: anthropic.toolNames,
        })
        stat.droppedDeltas = summary.droppedDeltas
        stat.malformedToolArgs = summary.malformedToolArgs
        stat.truncated = summary.truncated
        if (summary.streamError) stat.status = 'upstream_error'
        if (summary.truncated) {
          // Not a failure — the turn completed, the answer is just short. Said
          // out loud because `max_tokens` is a number WE invented (the
          // Responses side never sends one) and a truncation is the signal that
          // the number is too small for this room's work.
          console.warn(
            `[harness/bridge] Anthropic 回复被 max_tokens=${anthropic.body.max_tokens} 截断 ` +
              `model=${upstream.model}；需要更长回复就调 CREWMIND_HARNESS_ANTHROPIC_MAX_TOKENS。`,
          )
        }
      } else {
        const summary = await pumpChatStream(stream, emitter, responseId)
        stat.droppedDeltas = summary.droppedDeltas
        stat.malformedToolArgs = summary.malformedToolArgs
      }
    } catch (err) {
      stat.status = 'bridge_error'
      const safe = redact(err instanceof Error ? err.message : String(err), upstream.apiKey)
      if (!emitter.finished) emitter.failed('crewmind_bridge_error', safe)
    }
    res.end()
    if (stat.status !== 'ok') {
      // An operator needs to see this: a turn that dies on an upstream error
      // otherwise shows up only as a task failure with no cause.
      console.warn(`[harness/bridge] 上游调用失败 status=${stat.status} model=${stat.model}`)
    }
    if (stat.droppedDeltas > 0) {
      console.warn(`[harness/bridge] 丢弃了 ${stat.droppedDeltas} 个乱序 delta（转译层 bug，见 translate.ts 顺序契约）`)
    }
    options.onCall?.(stat)
  }

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', reject)
      resolve()
    })
  })
  const port = (server.address() as AddressInfo).port

  return {
    url: `http://127.0.0.1:${port}/v1`,
    token,
    register(threadId, upstream) {
      threads.set(threadId, upstream)
    },
    unregister(threadId) {
      threads.delete(threadId)
    },
    upstreamCalls: () => calls,
    close: () =>
      new Promise<void>((resolve) => {
        threads.clear()
        server.close(() => resolve())
        server.closeAllConnections?.()
      }),
  }
}

/**
 * The URL and headers for one upstream call.
 *
 * The two dialects authenticate differently and it is not interchangeable:
 * Anthropic wants `x-api-key` plus a mandatory `anthropic-version`, and
 * `Authorization: Bearer` on api.anthropic.com means an OAuth token, not an API
 * key — sending a key that way is a 401 that reads like a bad key.
 */
function upstreamTarget(
  dialect: HarnessDialect,
  upstream: ThreadUpstream,
): { url: string; headers: Record<string, string> } {
  const base = upstream.baseUrl.trim().replace(/\/+$/, '')
  if (dialect === 'anthropic') {
    return {
      url: `${base || ANTHROPIC_DEFAULT_BASE_URL}/v1/messages`,
      headers: {
        'content-type': 'application/json',
        'x-api-key': upstream.apiKey,
        'anthropic-version': ANTHROPIC_VERSION,
      },
    }
  }
  return {
    url: `${base}/chat/completions`,
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${upstream.apiKey}`,
    },
  }
}

/**
 * Maps a DeepSeek/chat-completions failure onto a Responses `error.code`.
 *
 * WHICH CODES MATTER: same eight codes documented on `anthropicErrorCode` in
 * ./anthropic.ts — codex-api/src/sse/responses.rs (`response.failed` handler)
 * branches on exactly those, and EVERYTHING ELSE falls through to `Retryable`.
 * That fall-through is why an unrecognised code is not a safe default here: a
 * bad request or a revoked key would be retried forever.
 *
 * FIXED 2026-08 (B2 post-mortem): this function used to return
 * `invalid_api_key` for 401/403 and `upstream_<status>` for every other
 * non-2xx status. Neither code is one of the eight codex-rs recognises, so
 * both fell into the `Retryable` bucket — a 401 with a bad key, or a 400 with
 * a malformed request, got retried forever instead of failing the turn once.
 * The Anthropic dialect (anthropic.ts) had already been fixed the same way;
 * this brings the chat/completions dialect in line with it.
 *
 * WHY THE BODY IS INSPECTED AND NOT JUST THE STATUS: DeepSeek returns HTTP 400
 * for a malformed request AND for an over-long context. An earlier version
 * mapped every 400 to `context_length_exceeded`, and a plain bad-request bug
 * surfaced to the user as 「上下文窗口不够，请开新会话」 — a wrong diagnosis
 * that sends people to clear history instead of reporting a bug.
 */
export function upstreamErrorCode(status: number, body: string): string {
  const text = body.toLowerCase()
  if (status === 429) return 'rate_limit_exceeded'
  if (
    status === 503 ||
    text.includes('server_is_overloaded') ||
    text.includes('server is overloaded') ||
    text.includes('slow_down') ||
    text.includes('overloaded')
  ) {
    return 'server_is_overloaded'
  }
  if (text.includes('context_length_exceeded') || text.includes('context length') || text.includes('maximum context')) {
    return 'context_length_exceeded'
  }
  if (status === 402 || text.includes('insufficient_quota') || text.includes('insufficient balance') || text.includes('billing')) {
    return 'insufficient_quota'
  }
  // 400 / 401 / 403 / 404 / 422: all permanent, all pointless to retry — a
  // bad/revoked key or a malformed request will never succeed no matter how
  // many times the harness tries it. Deliberately mapped onto `invalid_prompt`
  // (not left as an unrecognised code) so the harness stops AND surfaces the
  // vendor's own message verbatim, same as the Anthropic dialect does.
  if (status >= 400 && status < 500) return 'invalid_prompt'
  if (status >= 500) return 'server_error'
  return 'server_error'
}

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = []
    req.on('data', (c: Buffer) => parts.push(c))
    req.on('end', () => resolve(Buffer.concat(parts).toString('utf8')))
    req.on('error', reject)
  })
}
