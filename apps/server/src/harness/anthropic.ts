// Responses API  <->  Anthropic Messages API translation.
//
// The second vendor dialect behind the harness bridge. Everything here is PURE
// (no sockets, no credentials, no env reads, no process state) for exactly the
// reason translate.ts is: the whole frame chain has to be exercisable by a unit
// test against a fake upstream. bridge.ts owns the socket and the key; this
// file owns the shapes.
//
// It REUSES `ResponsesEmitter` from translate.ts. The item-lifecycle ordering
// contract described in that file's header (a delta whose item was never opened
// PANICS a debug-build app-server and hangs the turn forever) applies here
// identically, and there must be exactly one state machine enforcing it.
//
// FINDINGS §3.5 predicted that Anthropic would be EASIER to translate than
// chat/completions because `content_block_start/stop` is already an item
// lifecycle. That prediction held for the streaming direction and did not hold
// for the request direction — see the notes on §"REQUEST DIRECTION" below.
//
// ---------------------------------------------------------------------------
// THE THINKING / SIGNATURE ROUND-TRIP — the reason this file is interesting
// ---------------------------------------------------------------------------
// Anthropic returns `thinking` content blocks carrying an opaque `signature`.
// When extended thinking is on AND the assistant turn contains a `tool_use`,
// those blocks must be replayed on the NEXT request byte-for-byte, signature
// included, or the API rejects the request. The harness's history is in
// Responses shape, which has no thinking block — it has a `reasoning` item.
//
// The channel we use is `reasoning.encrypted_content`, and it works because of
// three facts verified in the harness source (not assumed):
//
//   1. codex-core clears `FunctionCall.encrypted_function_args` for every
//      non-OpenAI provider, but does NOT touch `Reasoning.encrypted_content`
//      (core/src/client.rs, `build_responses_request`). The field survives.
//   2. `ResponseItem::Reasoning.encrypted_content` is `Option<String>` with no
//      `skip_serializing_if`, so it is always serialized back out
//      (protocol/src/models.rs).
//   3. `Reasoning.content` is skipped on serialization UNLESS it contains at
//      least one `reasoning_text` entry (`should_serialize_reasoning_content`,
//      same file). We always emit one, so the human-readable text survives too
//      and items.ts can render a real reasoning row in the workbench.
//
// So one Anthropic thinking block becomes one Responses reasoning item:
//
//   { type: "reasoning", id, summary: [],
//     content: [{ type: "reasoning_text", text: <thinking text> }],
//     encrypted_content: "cma1.<base64url JSON {t,g,x}>" }
//
// The envelope carries BOTH the signature and the thinking text. Carrying the
// text twice is deliberate: codex-core's context accountant
// (`estimate_response_item_model_visible_bytes`) sizes a reasoning item from
// `encrypted_content.len() * 3/4 - 650` and IGNORES `content` entirely. A
// signature-only blob would therefore be estimated at ~0 bytes, the harness
// would under-count the context it is sending, and it would fail to compact
// until Anthropic returned a real "prompt is too long". Base64 of the text puts
// the estimate back in the right order of magnitude, and the duplicate bytes
// never leave this process — the envelope is stripped on the way out.
//
// WHEN A THINKING BLOCK MAY BE DROPPED (the other half of the answer):
// Anthropic strips thinking blocks that precede the last real user message
// server-side, so replaying them is pointless and dropping them is free. We
// drop them ourselves, and only insist on the round-trip for reasoning items
// that appear AFTER the last user-role message — i.e. the current tool-use
// loop, which is the only window where the signature is load-bearing. Inside
// that window a reasoning item whose blob we cannot decode (a foreign blob left
// over from a provider switch) is dropped AND reported as a lossy boundary,
// because fabricating a signature is not an option and sending an unsigned
// thinking block is a hard 400.

import {
  NAMESPACE_SEPARATOR,
  type DroppedField,
  type PumpSummary,
  type ResponsesEmitter,
} from './translate'

type Json = Record<string, unknown>

/** Official API root. NOTE: no `/v1` — this dialect appends `/v1/messages`. */
export const ANTHROPIC_DEFAULT_BASE_URL = 'https://api.anthropic.com'
/** The only `anthropic-version` this adapter has been written against. */
export const ANTHROPIC_VERSION = '2023-06-01'

/** Envelope marker for a Crewmind-authored reasoning blob. Versioned. */
export const THINKING_BLOB_PREFIX = 'cma1.'

// ===========================================================================
// max_tokens — a required field the Responses side never sends
// ===========================================================================
//
// FINDINGS §3.1: "max_tokens Responses 侧根本不发 / Anthropic 必填 / 要凭空造一个".
// Too small truncates every long answer; too large is a 400 on models with a
// lower output ceiling. The table is per-family and deliberately well under
// each family's documented cap, so a model id we have never seen still lands on
// a value that cannot be rejected for being too big.

const MAX_TOKENS_FALLBACK = 8192

const MAX_TOKENS_BY_FAMILY: [RegExp, number][] = [
  [/^claude-(fable|mythos)-/, 64_000],
  [/^claude-opus-(5|4-[678])/, 64_000],
  [/^claude-sonnet-(5|4-6)/, 64_000],
  [/^claude-haiku-4-5/, 32_000],
]

/** Models whose `thinking` parameter is the adaptive shape, not budget_tokens. */
const ADAPTIVE_THINKING = /^claude-(fable-5|mythos-5|opus-(5|4-[678])|sonnet-(5|4-6))/

/**
 * A `max_tokens` for this model. Conservative on purpose: a value that is too
 * low costs one truncated answer (reported as a lossy boundary), a value that
 * is too high costs every request on that model with a hard 400.
 */
export function maxTokensFor(model: string): number {
  for (const [pattern, value] of MAX_TOKENS_BY_FAMILY) {
    if (pattern.test(model)) return value
  }
  return MAX_TOKENS_FALLBACK
}

// ===========================================================================
// The reasoning blob codec
// ===========================================================================

export type ThinkingBlob =
  | { t: 'thinking'; /** signature */ g: string; /** text */ x: string }
  | { t: 'redacted'; /** opaque data */ d: string }

/** Wraps a thinking block into something that survives a Responses round-trip. */
export function encodeThinkingBlob(blob: ThinkingBlob): string {
  return THINKING_BLOB_PREFIX + Buffer.from(JSON.stringify(blob), 'utf8').toString('base64url')
}

/**
 * Unwraps one. Returns null for anything that is not ours — a real OpenAI
 * `encrypted_content`, a blob written by a future version, or corruption. Null
 * always means "drop the thinking block", never "guess".
 */
export function decodeThinkingBlob(raw: unknown): ThinkingBlob | null {
  if (typeof raw !== 'string' || !raw.startsWith(THINKING_BLOB_PREFIX)) return null
  try {
    const json = Buffer.from(raw.slice(THINKING_BLOB_PREFIX.length), 'base64url').toString('utf8')
    const parsed = JSON.parse(json) as ThinkingBlob
    if (parsed?.t === 'thinking' && typeof parsed.g === 'string' && typeof parsed.x === 'string') return parsed
    if (parsed?.t === 'redacted' && typeof parsed.d === 'string') return parsed
    return null
  } catch {
    return null
  }
}

// ===========================================================================
// REQUEST DIRECTION: Responses -> Anthropic Messages
// ===========================================================================
//
// Harder than chat/completions, contrary to FINDINGS' overall prediction, for
// four reasons that all live here and nowhere else:
//   - tool results are USER messages, and must be the first blocks of one;
//   - tool arguments are a parsed OBJECT, not a JSON string;
//   - roles must strictly alternate and the first message must be `user`;
//   - thinking blocks must lead their assistant message.

export interface AnthropicBlock {
  type: string
  [key: string]: unknown
}

export interface AnthropicMessageOut {
  role: 'user' | 'assistant'
  content: AnthropicBlock[]
}

export interface AnthropicToolOut {
  name: string
  description?: string
  input_schema: unknown
}

export interface AnthropicRequestOut {
  model: string
  max_tokens: number
  stream: true
  system?: unknown
  messages: AnthropicMessageOut[]
  tools?: AnthropicToolOut[]
  tool_choice?: Json
  thinking?: Json
}

export interface AnthropicTranslateOptions {
  /** Overrides the per-model table. */
  maxTokens?: number
  /**
   * Ask for extended thinking. OFF by default: on models where thinking is
   * on regardless (Opus 5, Fable 5) the round-trip still has to work, so this
   * switch controls the REQUEST only, never the response handling.
   */
  thinking?: boolean
  /** Put a `cache_control` breakpoint on a large system prompt. */
  cacheSystem?: boolean
}

export interface AnthropicTranslateResult {
  body: AnthropicRequestOut
  dropped: DroppedField[]
  /** True when the harness used the "Responses Lite" request shape (§3.4). */
  lite: boolean
  instructionsBytes: number
  /** Sanitized tool name -> the name the harness used. Empty when identical. */
  toolNames: Map<string, string>
}

/** Anthropic's tool-name grammar. Anything else is a 400. */
const TOOL_NAME_OK = /^[a-zA-Z0-9_-]{1,64}$/
/** Below this, a `cache_control` breakpoint cannot pay for itself (~1k tokens). */
const CACHE_MIN_CHARS = 4_000

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

/** Responses `content[]` -> one plain string. Mirrors translate.ts. */
function textFromContent(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((raw) => {
      const c = raw as Json
      const type = c?.type
      if (type === 'input_text' || type === 'output_text' || type === 'text') return String(c.text ?? '')
      if (type === 'summary_text' || type === 'reasoning_text') return String(c.text ?? '')
      return ''
    })
    .filter(Boolean)
    .join('')
}

/**
 * Responses `content[]` -> Anthropic blocks, keeping images. Unlike the
 * DeepSeek path (text-only, image becomes a placeholder), Anthropic is
 * multimodal, so an `input_image` is carried across when it is a data URL we
 * can split into media type + base64.
 */
function blocksFromContent(content: unknown, dropped: DroppedField[]): AnthropicBlock[] {
  if (typeof content === 'string') return content ? [{ type: 'text', text: content }] : []
  const out: AnthropicBlock[] = []
  for (const raw of asArray(content)) {
    const c = raw as Json
    const type = c?.type
    if (type === 'input_text' || type === 'output_text' || type === 'text' || type === 'summary_text' || type === 'reasoning_text') {
      const text = String(c.text ?? '')
      if (text) out.push({ type: 'text', text })
      continue
    }
    if (type === 'input_image') {
      const url = typeof c.image_url === 'string' ? c.image_url : ''
      const match = /^data:([^;,]+);base64,(.+)$/s.exec(url)
      if (match) {
        out.push({ type: 'image', source: { type: 'base64', media_type: match[1], data: match[2] } })
      } else if (url) {
        out.push({ type: 'image', source: { type: 'url', url } })
      } else {
        dropped.push({ what: 'input_image without a usable source' })
      }
      continue
    }
    dropped.push({ what: `unsupported content part: ${String(type)}` })
  }
  return out
}

/** `function_call_output.output` -> tool_result content (always a string). */
function outputToText(output: unknown): string {
  if (typeof output === 'string') return output
  if (Array.isArray(output)) return textFromContent(output)
  if (output && typeof output === 'object') {
    const o = output as Json
    return typeof o.content === 'string' ? o.content : JSON.stringify(output)
  }
  return output === undefined || output === null ? '' : String(output)
}

function sanitizeToolName(name: string, seen: Map<string, string>): string {
  if (TOOL_NAME_OK.test(name)) return name
  let cleaned = name.replace(/[^a-zA-Z0-9_-]/g, '_')
  if (cleaned.length > 64) {
    // Deterministic, collision-resistant, and reversible via `seen`.
    let hash = 0
    for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) >>> 0
    cleaned = `${cleaned.slice(0, 55)}_${hash.toString(16).padStart(8, '0')}`
  }
  if (!cleaned) cleaned = 'tool'
  seen.set(cleaned, name)
  return cleaned
}

function toolsFromSpecs(
  tools: unknown[],
  dropped: DroppedField[],
  names: Map<string, string>,
): AnthropicToolOut[] | undefined {
  const out: AnthropicToolOut[] = []
  const push = (name: string, description: string | undefined, schema: unknown) => {
    out.push({
      name: sanitizeToolName(name, names),
      ...(description ? { description } : {}),
      // Anthropic insists on an object schema; a bare `{}` is rejected.
      input_schema: normalizeSchema(schema),
    })
  }
  for (const raw of tools) {
    const t = raw as Json
    if (t.type === 'function') {
      push(String(t.name), t.description as string | undefined, t.parameters)
    } else if (t.type === 'namespace') {
      // Same flattening as the chat/completions path, same separator, so the
      // two dialects can never disagree about what a flattened name looks like.
      for (const rawNested of asArray(t.tools)) {
        const nt = rawNested as Json
        push(
          `${String(t.name)}${NAMESPACE_SEPARATOR}${String(nt.name)}`,
          nt.description as string | undefined,
          nt.parameters,
        )
      }
      dropped.push({ what: 'namespace tool flattened', detail: { namespace: t.name, count: asArray(t.tools).length } })
    } else if (t.type === 'custom') {
      push(String(t.name), `${String(t.description ?? '')}\n\n(自由格式工具：把原始内容放进 "input" 字段。)`, {
        type: 'object',
        properties: { input: { type: 'string' } },
        required: ['input'],
        additionalProperties: false,
      })
      dropped.push({ what: 'custom/freeform grammar tool degraded', detail: { name: t.name } })
    } else {
      // web_search / tool_search: Anthropic has server tools of its own, but
      // with different parameters AND a different result shape, so wiring the
      // Codex spec onto them would be a lie. Stripped, same as DeepSeek.
      dropped.push({ what: `built-in tool with no upstream equivalent: ${String(t.type)}`, detail: { name: t.name } })
    }
  }
  return out.length > 0 ? out : undefined
}

function normalizeSchema(schema: unknown): unknown {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) {
    return { type: 'object', properties: {} }
  }
  const s = schema as Json
  return { ...s, type: 'object', properties: s.properties ?? {} }
}

/**
 * `function_call.arguments` is a JSON *string* on the Responses side and a
 * parsed *object* on the Anthropic side (FINDINGS §3.2). A model that emitted
 * malformed JSON last turn must not take the whole conversation down this turn,
 * so an unparseable argument string replays as `{}` and is reported.
 */
function parseToolInput(raw: unknown, dropped: DroppedField[], name: string): Json {
  const text = typeof raw === 'string' ? raw : ''
  if (!text.trim()) return {}
  try {
    const parsed = JSON.parse(text) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Json
    dropped.push({ what: 'replayed tool arguments were not a JSON object', detail: { name } })
    return {}
  } catch {
    dropped.push({ what: 'replayed tool arguments were not valid JSON', detail: { name } })
    return {}
  }
}

interface Entry {
  role: 'user' | 'assistant'
  block: AnthropicBlock
  /** Sort key within one assistant message: thinking < text < tool_use. */
  rank: number
}

export function toAnthropicRequest(
  req: Json,
  modelOverride?: string,
  options: AnthropicTranslateOptions = {},
): AnthropicTranslateResult {
  const dropped: DroppedField[] = []
  const toolNames = new Map<string, string>()
  const model = modelOverride || String(req.model ?? '')

  const instructions = typeof req.instructions === 'string' ? req.instructions : ''
  const instructionsBytes = Buffer.byteLength(instructions, 'utf8')
  const systemParts: string[] = instructions ? [instructions] : []

  const input = asArray(req.input)
  let liteTools: unknown[] | null = null

  // --- pass 1: which tool calls actually have a result, and where does the
  // last real user turn sit? Both answers change what pass 2 is allowed to do.
  const satisfied = new Set<string>()
  let lastUserTurn = -1
  input.forEach((raw, index) => {
    const item = raw as Json
    if (item.type === 'function_call_output' || item.type === 'custom_tool_call_output') {
      satisfied.add(String(item.call_id))
    }
    if (item.type === 'message' && item.role === 'user') lastUserTurn = index
  })

  // --- pass 2 -------------------------------------------------------------
  const entries: Entry[] = []
  const announced = new Set<string>()

  input.forEach((raw, index) => {
    const item = raw as Json
    switch (item.type) {
      case 'message': {
        const role = String(item.role ?? 'user')
        if (role === 'developer' || role === 'system') {
          // Anthropic has ONE system channel and it is a top-level parameter.
          const text = textFromContent(item.content)
          if (text) systemParts.push(text)
          return
        }
        const blocks = blocksFromContent(item.content, dropped)
        for (const block of blocks) {
          entries.push({ role: role === 'assistant' ? 'assistant' : 'user', block, rank: 1 })
        }
        return
      }

      case 'additional_tools': {
        liteTools = asArray(item.tools)
        return
      }

      case 'reasoning': {
        // Anything before the last user turn: Anthropic strips it server-side,
        // so replaying it buys nothing and costs context. Drop it quietly.
        if (index < lastUserTurn) {
          dropped.push({ what: 'reasoning item before the last user turn (Anthropic strips these anyway)' })
          return
        }
        const blob = decodeThinkingBlob(item.encrypted_content)
        if (!blob) {
          // Inside the live tool-use loop this is the failure that matters: we
          // hold thinking text but no signature, and an unsigned thinking block
          // is a hard 400. Dropping is the only safe move; say so loudly.
          dropped.push({
            what: 'reasoning item in the live turn had no Crewmind signature envelope — thinking block dropped',
            detail: { hasEncrypted: Boolean(item.encrypted_content) },
          })
          return
        }
        if (blob.t === 'redacted') {
          entries.push({ role: 'assistant', block: { type: 'redacted_thinking', data: blob.d }, rank: 0 })
        } else {
          entries.push({
            role: 'assistant',
            block: { type: 'thinking', thinking: blob.x, signature: blob.g },
            rank: 0,
          })
        }
        return
      }

      case 'function_call':
      case 'custom_tool_call': {
        const callId = String(item.call_id)
        // An announced call with no result anywhere is a 400 on Anthropic
        // ("tool_use ids must have a corresponding tool_result"). One lost step
        // of context beats a dead turn.
        if (!satisfied.has(callId)) {
          dropped.push({ what: 'tool_use without a matching tool_result', detail: { call_id: callId } })
          return
        }
        announced.add(callId)
        const name = String(item.name)
        const sanitized = sanitizeToolName(name, toolNames)
        const rawInput =
          item.type === 'custom_tool_call' ? JSON.stringify({ input: item.input ?? '' }) : item.arguments
        entries.push({
          role: 'assistant',
          block: { type: 'tool_use', id: callId, name: sanitized, input: parseToolInput(rawInput, dropped, name) },
          rank: 2,
        })
        return
      }

      case 'function_call_output':
      case 'custom_tool_call_output': {
        const callId = String(item.call_id)
        if (!announced.has(callId)) {
          // Orphan result: hard error everywhere. Same call as translate.ts.
          dropped.push({ what: 'tool_result with no announced tool_use', detail: { call_id: callId } })
          return
        }
        entries.push({
          role: 'user',
          // rank 0: a tool_result must be the FIRST block of its user message.
          block: { type: 'tool_result', tool_use_id: callId, content: outputToText(item.output) },
          rank: 0,
        })
        return
      }

      default:
        dropped.push({ what: `unsupported input item: ${String(item.type)}` })
    }
  })

  // --- group into strictly alternating messages ---------------------------
  const messages: AnthropicMessageOut[] = []
  for (const entry of entries) {
    const last = messages[messages.length - 1]
    if (last && last.role === entry.role) {
      last.content.push(entry.block)
    } else {
      messages.push({ role: entry.role, content: [entry.block] })
    }
  }
  // Within a message, block order is a hard constraint on both sides: thinking
  // leads an assistant turn, tool_result leads a user turn. A stable sort keeps
  // everything else in arrival order.
  const rankOf = (block: AnthropicBlock): number => {
    if (block.type === 'thinking' || block.type === 'redacted_thinking') return 0
    if (block.type === 'tool_result') return 0
    if (block.type === 'tool_use') return 2
    return 1
  }
  for (const message of messages) {
    message.content = message.content
      .map((block, index) => ({ block, index, rank: rankOf(block) }))
      .sort((a, b) => a.rank - b.rank || a.index - b.index)
      .map((x) => x.block)
  }

  // --- last-pass repairs, all of them things Anthropic 400s on ------------
  const repaired: AnthropicMessageOut[] = []
  for (const message of messages) {
    // An empty `text` block is rejected; so is a message with no blocks.
    const content = message.content.filter((b) => b.type !== 'text' || String(b.text ?? '').length > 0)
    if (content.length === 0) continue
    // An assistant message that is nothing but thinking has no turn to sign:
    // this is the second place a thinking block may safely be discarded.
    if (
      message.role === 'assistant' &&
      content.every((b) => b.type === 'thinking' || b.type === 'redacted_thinking')
    ) {
      dropped.push({ what: 'assistant turn with only thinking blocks dropped (nothing left to sign)' })
      continue
    }
    repaired.push({ role: message.role, content })
  }
  if (repaired.length > 0 && repaired[0]!.role !== 'user') {
    // "The first message must use the user role."
    repaired.unshift({ role: 'user', content: [{ type: 'text', text: '（继续）' }] })
    dropped.push({ what: 'synthetic leading user message (history started on assistant)' })
  }
  if (repaired.length === 0) {
    repaired.push({ role: 'user', content: [{ type: 'text', text: '（无内容）' }] })
    dropped.push({ what: 'every input item was dropped; sent a placeholder user turn' })
  }

  const maxTokens = options.maxTokens ?? maxTokensFor(model)
  const body: AnthropicRequestOut = { model, max_tokens: maxTokens, stream: true, messages: repaired }

  const systemText = systemParts.join('\n\n')
  if (systemText) {
    body.system =
      options.cacheSystem && systemText.length >= CACHE_MIN_CHARS
        ? [{ type: 'text', text: systemText, cache_control: { type: 'ephemeral' } }]
        : systemText
  }

  const specs = liteTools ?? (Array.isArray(req.tools) ? req.tools : [])
  const tools = toolsFromSpecs(specs, dropped, toolNames)
  if (tools) {
    body.tools = tools
    body.tool_choice = mapToolChoice(req.tool_choice)
    // Inverse boolean, and Responses Lite forces it off upstream.
    if (req.parallel_tool_calls === false || liteTools) {
      body.tool_choice = { ...body.tool_choice, disable_parallel_tool_use: true }
    }
  }

  if (options.thinking && req.reasoning) {
    body.thinking = ADAPTIVE_THINKING.test(model)
      ? { type: 'adaptive', display: 'summarized' }
      : // Pre-adaptive models still take a fixed budget, which must be at least
        // 1024 and strictly less than max_tokens.
        { type: 'enabled', budget_tokens: Math.max(1024, Math.min(8192, maxTokens - 1024)) }
  }

  // Knobs with no representation upstream. Recorded, not silently ignored.
  for (const key of ['store', 'include', 'service_tier', 'prompt_cache_key', 'client_metadata', 'text']) {
    if (req[key] !== undefined && req[key] !== null) dropped.push({ what: `request field: ${key}` })
  }
  if (req.reasoning && !options.thinking) {
    dropped.push({ what: 'reasoning request field: extended thinking is off for this bridge' })
  }

  return { body, dropped, lite: liteTools !== null, instructionsBytes, toolNames }
}

function mapToolChoice(raw: unknown): Json {
  if (raw === 'required' || raw === 'any') return { type: 'any' }
  if (raw === 'none') return { type: 'none' }
  if (raw && typeof raw === 'object') {
    const c = raw as Json
    if (c.type === 'function' && c.name) return { type: 'tool', name: String(c.name) }
    if (c.type === 'allowed_tools') return { type: 'auto' }
  }
  return { type: 'auto' }
}

// ===========================================================================
// RESPONSE DIRECTION: Anthropic SSE -> Responses SSE
// ===========================================================================

/**
 * Anthropic's `usage` is NOT drop-in compatible with the Responses shape, and
 * the difference is easy to miss because both fields are called `input_tokens`.
 *
 *   Anthropic: input_tokens EXCLUDES cache reads and cache writes.
 *   Responses: input_tokens INCLUDES them, and
 *              input_tokens_details.cached_tokens is a SUBSET of it.
 *
 * codex-core copies both across verbatim into its TokenUsage, and the Crewmind
 * runtime then computes `inputTokens = input - cached` to satisfy its own
 * "inputTokens excludes cached" convention (agent/runtimes/harness.ts). Passing
 * Anthropic's number straight through would therefore under-report every cached
 * prefix twice over. FINDINGS §3.5's usage table gets this wrong; this is the
 * corrected mapping.
 */
export function mapAnthropicUsage(u: Json | null | undefined): Json {
  const fresh = Number(u?.input_tokens ?? 0)
  const cacheRead = Number(u?.cache_read_input_tokens ?? 0)
  const cacheWrite = Number(u?.cache_creation_input_tokens ?? 0)
  const output = Number(u?.output_tokens ?? 0)
  const input = fresh + cacheRead + cacheWrite
  return {
    input_tokens: input,
    input_tokens_details: { cached_tokens: cacheRead, cache_write_tokens: cacheWrite },
    output_tokens: output,
    // Anthropic bills thinking inside output_tokens and never breaks it out.
    output_tokens_details: { reasoning_tokens: 0 },
    total_tokens: input + output,
  }
}

interface OpenBlock {
  kind: 'text' | 'thinking' | 'redacted' | 'tool_use' | 'ignored'
  itemId: string
  text: string
  signature: string
  data: string
  toolId: string
  toolName: string
  args: string
}

export interface AnthropicPumpSummary extends PumpSummary {
  /** Anthropic's own stop_reason, before it is mapped onto anything. */
  stopReason: string | null
  /** True when `max_tokens` cut the answer off mid-sentence. */
  truncated: boolean
  /** A mid-stream `event: error` frame, already mapped to a Responses code. */
  streamError: { code: string; message: string } | null
}

export interface AnthropicPumpOptions {
  /** Sanitized tool name -> original, from the request translation. */
  toolNames?: Map<string, string>
}

/**
 * Consumes an Anthropic Messages SSE byte stream and drives `emitter`.
 *
 * The mapping FINDINGS §3.5 predicted, now actually implemented:
 *
 *   content_block_start        -> response.output_item.added
 *   content_block_delta        -> response.output_text.delta
 *                              /  response.reasoning_text.delta
 *                              /  (input_json_delta is accumulated, not sent —
 *                                  the harness ignores tool-argument deltas)
 *   content_block_stop         -> response.output_item.done
 *   message_delta + message_stop -> response.completed
 *
 * `emitter.created()` is NOT called here: the bridge already opened the
 * response before the upstream fetch, so that an upstream failure still
 * produces a well-formed created -> failed pair.
 */
export async function pumpAnthropicStream(
  chunks: AsyncIterable<Uint8Array>,
  emitter: ResponsesEmitter,
  responseId: string,
  options: AnthropicPumpOptions = {},
): Promise<AnthropicPumpSummary> {
  let text = ''
  let reasoning = ''
  let usage: Json | null = null
  let stopReason: string | null = null
  let toolCalls = 0
  const malformedToolArgs: string[] = []
  // Held in a box, not a bare `let`: it is only ever written from inside the
  // event closure, and TypeScript's flow analysis narrows such a variable to
  // `null` at every read that follows the loop.
  const errorBox: { value: { code: string; message: string } | null } = { value: null }

  const open = new Map<number, OpenBlock>()
  const decoder = new TextDecoder()
  let buffer = ''

  /**
   * `viaTail` marks a block the stream never closed — a `max_tokens` cut, or a
   * connection that died. Such a message is reported as `incomplete` rather
   * than `completed`, so nothing downstream treats a truncated sentence as the
   * model's finished answer.
   */
  const closeBlock = (index: number, viaTail = false) => {
    const block = open.get(index)
    if (!block) return
    open.delete(index)
    switch (block.kind) {
      case 'text':
        emitter.itemDone({
          type: 'message',
          id: block.itemId,
          role: 'assistant',
          status: viaTail ? 'incomplete' : 'completed',
          content: [{ type: 'output_text', text: block.text }],
        })
        return
      case 'thinking':
        emitter.itemDone({
          type: 'reasoning',
          id: block.itemId,
          summary: [],
          // Both halves on purpose — see the header note. `content` is what the
          // workbench renders; `encrypted_content` is what goes back upstream.
          content: [{ type: 'reasoning_text', text: block.text }],
          encrypted_content: encodeThinkingBlob({ t: 'thinking', g: block.signature, x: block.text }),
        })
        return
      case 'redacted':
        emitter.itemDone({
          type: 'reasoning',
          id: block.itemId,
          summary: [],
          content: [{ type: 'reasoning_text', text: '（本段思考被上游隐去）' }],
          encrypted_content: encodeThinkingBlob({ t: 'redacted', d: block.data }),
        })
        return
      case 'tool_use': {
        let args = block.args || '{}'
        try {
          JSON.parse(args)
        } catch {
          // A `max_tokens` cut mid-JSON lands here. Handing the harness invalid
          // JSON makes the tool fail with an error the model cannot interpret.
          malformedToolArgs.push(args.slice(0, 200))
          args = '{}'
        }
        toolCalls++
        emitter.itemDone({
          type: 'function_call',
          id: block.itemId,
          call_id: block.toolId,
          name: options.toolNames?.get(block.toolName) ?? block.toolName,
          arguments: args,
        })
        return
      }
      default:
        return
    }
  }

  const handleEvent = (ev: Json) => {
    switch (ev.type) {
      case 'message_start': {
        const message = ev.message as Json | undefined
        if (message?.usage) usage = message.usage as Json
        return
      }

      case 'content_block_start': {
        const index = Number(ev.index ?? 0)
        const cb = (ev.content_block ?? {}) as Json
        const type = String(cb.type ?? '')
        if (type === 'text') {
          const itemId = `msg_${responseId}_${index}`
          emitter.itemAdded({ type: 'message', id: itemId, role: 'assistant', status: 'in_progress', content: [] })
          open.set(index, blank('text', itemId))
          return
        }
        if (type === 'thinking' || type === 'redacted_thinking') {
          const itemId = `rs_${responseId}_${index}`
          emitter.itemAdded({ type: 'reasoning', id: itemId, summary: [], content: [], encrypted_content: null })
          const block = blank(type === 'thinking' ? 'thinking' : 'redacted', itemId)
          // A redacted block carries everything on the start frame; there are
          // no deltas for it.
          block.data = String(cb.data ?? '')
          block.signature = String(cb.signature ?? '')
          block.text = String(cb.thinking ?? '')
          open.set(index, block)
          return
        }
        if (type === 'tool_use') {
          const toolId = String(cb.id ?? `toolu_${responseId}_${index}`)
          const itemId = `fc_${toolId}`
          const block = blank('tool_use', itemId)
          block.toolId = toolId
          block.toolName = String(cb.name ?? '')
          // Opened here, closed at content_block_stop with the accumulated
          // arguments. This is the started/completed gap FINDINGS predicted the
          // block model would give us for free, and it is real.
          emitter.itemAdded({
            type: 'function_call',
            id: itemId,
            call_id: toolId,
            name: options.toolNames?.get(block.toolName) ?? block.toolName,
            arguments: '',
          })
          open.set(index, block)
          return
        }
        // server_tool_use, web_search_tool_result, anything Anthropic adds
        // later: registered as `ignored` so its deltas are recognised as
        // deliberate no-ops rather than being counted as ordering violations.
        open.set(index, blank('ignored', ''))
        return
      }

      case 'content_block_delta': {
        const index = Number(ev.index ?? 0)
        const block = open.get(index)
        const delta = (ev.delta ?? {}) as Json
        if (!block) return
        switch (delta.type) {
          case 'text_delta': {
            const piece = String(delta.text ?? '')
            if (!piece) return
            block.text += piece
            text += piece
            emitter.textDelta(block.itemId, piece)
            return
          }
          case 'thinking_delta': {
            const piece = String(delta.thinking ?? '')
            if (!piece) return
            block.text += piece
            reasoning += piece
            emitter.reasoningDelta(block.itemId, piece)
            return
          }
          case 'signature_delta':
            // No Responses equivalent; this is precisely what the envelope in
            // `encrypted_content` exists to carry.
            block.signature += String(delta.signature ?? '')
            return
          case 'input_json_delta':
            block.args += String(delta.partial_json ?? '')
            return
          default:
            return
        }
      }

      case 'content_block_stop':
        closeBlock(Number(ev.index ?? 0))
        return

      case 'message_delta': {
        const delta = (ev.delta ?? {}) as Json
        if (delta.stop_reason) stopReason = String(delta.stop_reason)
        if (ev.usage) usage = { ...(usage ?? {}), ...(ev.usage as Json) }
        return
      }

      case 'error': {
        const err = (ev.error ?? {}) as Json
        errorBox.value = {
          code: anthropicErrorTypeToCode(String(err.type ?? '')),
          message: String(err.message ?? 'upstream stream error'),
        }
        return
      }

      default:
        return
    }
  }

  for await (const chunk of chunks) {
    buffer += decoder.decode(chunk, { stream: true })
    let newline: number
    while ((newline = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, newline).trim()
      buffer = buffer.slice(newline + 1)
      if (!line.startsWith('data:')) continue
      const data = line.slice(5).trim()
      if (!data || data === '[DONE]') continue
      let parsed: Json
      try {
        parsed = JSON.parse(data) as Json
      } catch {
        continue
      }
      handleEvent(parsed)
    }
  }

  // Anything the stream left open (a truncated response, a dropped connection)
  // is closed here. An item still open at response.completed is exactly the
  // state that makes the NEXT turn's delta land on a dead item.
  for (const index of [...open.keys()].sort((a, b) => a - b)) closeBlock(index, true)

  const streamError = errorBox.value
  if (streamError) {
    emitter.failed(streamError.code, streamError.message)
  } else {
    emitter.completeWith(mapAnthropicUsage(usage))
  }

  return {
    finishReason: stopReason,
    stopReason,
    truncated: stopReason === 'max_tokens',
    streamError,
    text,
    reasoning,
    toolCalls,
    droppedDeltas: emitter.droppedDeltas,
    usage,
    malformedToolArgs,
  }
}

function blank(kind: OpenBlock['kind'], itemId: string): OpenBlock {
  return { kind, itemId, text: '', signature: '', data: '', toolId: '', toolName: '', args: '' }
}

// ===========================================================================
// Errors
// ===========================================================================

/**
 * Maps an Anthropic failure onto a Responses `error.code`.
 *
 * WHICH CODES MATTER: codex-api/src/sse/responses.rs branches on EIGHT codes,
 * not the three the DeepSeek path assumed —
 *   context_length_exceeded -> ContextWindowExceeded  (compact and retry)
 *   insufficient_quota      -> QuotaExceeded          (stop, tell the human)
 *   usage_not_included      -> UsageNotIncluded
 *   cyber_policy / misalignment_policy_violation -> policy errors
 *   invalid_prompt / bio_policy -> InvalidRequest     (NOT retried)
 *   server_is_overloaded / slow_down -> ServerOverloaded (backoff)
 *   rate_limit_exceeded     -> Retryable, with the delay parsed out of the text
 * and EVERYTHING ELSE falls through to `Retryable`.
 *
 * That fall-through is why an unknown code is not a safe default here: a bad
 * request, a wrong model id or a revoked key would be retried forever. So the
 * permanent failures are deliberately mapped onto `invalid_prompt`, which is
 * the only code that makes the harness stop AND surface the vendor's own
 * message verbatim.
 *
 * WHY THE BODY IS READ AND NOT JUST THE STATUS: Anthropic returns HTTP 400 for
 * a malformed request, for an over-long prompt, AND for a credit balance that
 * ran out. Those need three different answers (fix the bug / compact / top up),
 * and calling all of them "context too long" is the same mistake the DeepSeek
 * path already made once.
 */
export function anthropicErrorCode(status: number, body: string): string {
  const text = body.toLowerCase()
  if (status === 429) return 'rate_limit_exceeded'
  if (status === 529 || text.includes('overloaded_error')) return 'server_is_overloaded'
  if (text.includes('credit balance') || text.includes('insufficient_quota') || text.includes('billing')) {
    return 'insufficient_quota'
  }
  if (
    text.includes('prompt is too long') ||
    text.includes('context window') ||
    text.includes('exceed context limit') ||
    text.includes('context_length_exceeded')
  ) {
    return 'context_length_exceeded'
  }
  if (status === 413) return 'context_length_exceeded'
  // 400 / 401 / 403 / 404 / 422: all permanent, all pointless to retry.
  if (status >= 400 && status < 500) return 'invalid_prompt'
  if (status >= 500) return 'server_error'
  return 'server_error'
}

/** Mid-stream `event: error` frames carry a type instead of a status code. */
export function anthropicErrorTypeToCode(type: string): string {
  switch (type) {
    case 'overloaded_error':
      return 'server_is_overloaded'
    case 'rate_limit_error':
      return 'rate_limit_exceeded'
    case 'invalid_request_error':
    case 'authentication_error':
    case 'permission_error':
    case 'not_found_error':
      return 'invalid_prompt'
    case 'request_too_large':
      return 'context_length_exceeded'
    default:
      return 'server_error'
  }
}
