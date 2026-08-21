// Responses API  <->  OpenAI-compatible chat/completions translation.
//
// ONE OF TWO DIALECTS. This file is the chat/completions one (DeepSeek today,
// the other OpenAI-compatible vendors when somebody verifies them). The
// Anthropic Messages dialect lives in ./anthropic.ts and REUSES the
// `ResponsesEmitter` defined at the bottom of this file — the ordering contract
// below is the whole reason there is exactly one of those, and a second dialect
// must never grow a second copy.
//
// The Codex harness speaks exactly one model wire: `POST {base_url}/responses`
// with `WireApi::Responses`. `chat/completions` was removed upstream on
// purpose, so the way to drive the harness with a DeepSeek-style vendor is to
// stand in front of it and translate. Everything in this file is PURE — no
// sockets, no credentials, no process state — so the whole frame chain can be
// exercised by a unit test against a fake upstream.
//
// Evolved from experiments/codex-bridge/proxy/bridge.mjs; the mapping tables
// and the failure modes are documented in experiments/codex-bridge/FINDINGS.md
// (§3 for the field-by-field mapping, §4.1 for the ordering contract below).
//
// ---------------------------------------------------------------------------
// THE ORDERING CONTRACT — the single most dangerous thing in this module
// ---------------------------------------------------------------------------
// codex-core enforces the OpenAI item lifecycle in `session/turn.rs` via
// `error_or_panic`: a delta whose item was never opened with
// `response.output_item.added` is a hard PANIC in a debug build (the tokio
// worker dies, the client gets NO error frame, and the turn hangs forever) and
// a silently dropped delta in a release build. Both failure modes are worse
// than an error.
//
// So: every item is opened before its first delta, closed with
// `response.output_item.done`, and `output_index` increases monotonically and
// is never reused. `ResponsesEmitter` below is a state machine that makes
// violating that impossible rather than merely unlikely — an out-of-order delta
// is dropped HERE (and counted) instead of being forwarded to the harness.

/** A single Responses SSE event, ready to be serialized. */
export interface ResponsesEvent {
  type: string
  sequence_number?: number
  [key: string]: unknown
}

/** Something the harness sent that has no home in chat/completions. */
export interface DroppedField {
  what: string
  detail?: unknown
}

// ===========================================================================
// Request direction: Responses -> chat/completions
// ===========================================================================

type Json = Record<string, unknown>

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function textFromContent(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((raw) => {
      const c = raw as Json
      const type = c?.type
      if (type === 'input_text' || type === 'output_text' || type === 'text') return String(c.text ?? '')
      if (type === 'summary_text' || type === 'reasoning_text') return String(c.text ?? '')
      // DeepSeek's chat/completions is text-only in this deployment; an image
      // becomes a visible placeholder rather than silently vanishing, so the
      // model can say "I can't see it" instead of hallucinating its contents.
      if (type === 'input_image') return '[图片已省略：当前模型不支持图像输入]'
      return ''
    })
    .filter(Boolean)
    .join('')
}

function outputToText(output: unknown): string {
  if (typeof output === 'string') return output
  if (Array.isArray(output)) return textFromContent(output)
  if (output && typeof output === 'object') {
    const o = output as Json
    return typeof o.content === 'string' ? o.content : JSON.stringify(output)
  }
  return output === undefined || output === null ? '' : String(output)
}

export interface ChatMessageOut {
  role: string
  content: string | null
  tool_calls?: { id: string; type: 'function'; function: { name: string; arguments: string } }[]
  tool_call_id?: string
}

export interface ChatRequestOut {
  model: string
  messages: ChatMessageOut[]
  stream: true
  stream_options: { include_usage: true }
  tools?: { type: 'function'; function: { name: string; description?: string; parameters: unknown } }[]
  tool_choice?: unknown
  parallel_tool_calls?: boolean
  response_format?: unknown
}

export interface TranslateRequestResult {
  body: ChatRequestOut
  dropped: DroppedField[]
  /** True when the harness used the "Responses Lite" request shape (FINDINGS §3.4). */
  lite: boolean
  /** Byte size of the `instructions` the harness sent, for cost bookkeeping. */
  instructionsBytes: number
}

/**
 * Codex's private `namespace` tool type has no equivalent anywhere else, so it
 * is flattened to `<namespace>__<tool>`. This is the separator, exported so the
 * un-flattening on the way back stays in sync.
 */
export const NAMESPACE_SEPARATOR = '__'

function toolsFromSpecs(tools: unknown[], dropped: DroppedField[]): ChatRequestOut['tools'] {
  const out: NonNullable<ChatRequestOut['tools']> = []
  for (const raw of tools) {
    const t = raw as Json
    if (t.type === 'function') {
      out.push({
        type: 'function',
        function: {
          name: String(t.name),
          description: t.description as string | undefined,
          parameters: t.parameters ?? { type: 'object', properties: {} },
        },
      })
    } else if (t.type === 'namespace') {
      // Private Codex extension. `ProviderCapabilities::namespace_tools`
      // defaults to true and a custom provider has no config knob to turn it
      // off, so flattening in the translation layer is the only option.
      for (const rawNested of asArray(t.tools)) {
        const nt = rawNested as Json
        out.push({
          type: 'function',
          function: {
            name: `${String(t.name)}${NAMESPACE_SEPARATOR}${String(nt.name)}`,
            description: nt.description as string | undefined,
            parameters: nt.parameters ?? { type: 'object', properties: {} },
          },
        })
      }
      dropped.push({ what: 'namespace tool flattened', detail: { namespace: t.name, count: asArray(t.tools).length } })
    } else if (t.type === 'custom') {
      // Freeform/lark-grammar tool. Degrades to a one-string function: the
      // model keeps the tool but loses the grammar constraint.
      out.push({
        type: 'function',
        function: {
          name: String(t.name),
          description: `${String(t.description ?? '')}\n\n(自由格式工具：把原始内容放进 "input" 字段。)`,
          parameters: {
            type: 'object',
            properties: { input: { type: 'string' } },
            required: ['input'],
            additionalProperties: false,
          },
        },
      })
      dropped.push({ what: 'custom/freeform grammar tool degraded', detail: { name: t.name } })
    } else {
      // web_search / tool_search: OpenAI server-side built-ins. Nothing to
      // translate to; stripped so the upstream doesn't reject the request.
      dropped.push({ what: `built-in tool with no upstream equivalent: ${String(t.type)}`, detail: { name: t.name } })
    }
  }
  return out.length > 0 ? out : undefined
}

/**
 * Last-pass repairs on the message list, all of them things a strict
 * OpenAI-compatible endpoint rejects with a bare HTTP 400:
 *
 *   - consecutive `system` messages (the harness sends `instructions` AND a
 *     `developer` message, which both map to system) are merged into one;
 *   - a `tool` message whose `tool_call_id` was never announced by a preceding
 *     assistant `tool_calls` entry is dropped — an orphan tool result is a hard
 *     error everywhere, and dropping it costs one turn of context rather than
 *     the whole task.
 */
function normalizeMessages(messages: ChatMessageOut[]): ChatMessageOut[] {
  const out: ChatMessageOut[] = []
  const announced = new Set<string>()
  for (const message of messages) {
    if (message.role === 'assistant') {
      for (const call of message.tool_calls ?? []) announced.add(call.id)
    }
    if (message.role === 'tool' && message.tool_call_id && !announced.has(message.tool_call_id)) {
      continue
    }
    const last = out[out.length - 1]
    if (last && last.role === 'system' && message.role === 'system') {
      last.content = `${last.content ?? ''}\n\n${message.content ?? ''}`
      continue
    }
    out.push(message)
  }
  return out
}

/**
 * Translates one Responses request body into a chat/completions body.
 *
 * `modelOverride` is what the room's provider actually offers — the `model` the
 * harness sends is its own slug and is meaningless to DeepSeek.
 */
export function toChatRequest(req: Json, modelOverride?: string): TranslateRequestResult {
  const dropped: DroppedField[] = []
  const messages: ChatMessageOut[] = []

  const instructions = typeof req.instructions === 'string' ? req.instructions : ''
  const instructionsBytes = Buffer.byteLength(instructions, 'utf8')
  if (instructions) messages.push({ role: 'system', content: instructions })

  let liteTools: unknown[] | null = null

  for (const raw of asArray(req.input)) {
    const item = raw as Json
    switch (item.type) {
      case 'message': {
        // Responses roles: user | assistant | system | developer.
        const role = item.role === 'developer' ? 'system' : String(item.role ?? 'user')
        messages.push({ role, content: textFromContent(item.content) })
        break
      }
      case 'additional_tools': {
        // Responses Lite (FINDINGS §3.4): tools ride inside `input` instead of
        // the top-level `tools` field. Handling both shapes here is what stops
        // a remotely-changed model catalog from silently removing every tool.
        liteTools = asArray(item.tools)
        break
      }
      case 'reasoning': {
        // No chat/completions home: DeepSeek explicitly asks callers NOT to
        // echo `reasoning_content` back. Cost is that the model re-derives its
        // reasoning each turn (FINDINGS §4.2) — accepted, not a bug.
        dropped.push({ what: 'reasoning item', detail: { hasEncrypted: Boolean(item.encrypted_content) } })
        break
      }
      case 'function_call': {
        const call = {
          id: String(item.call_id),
          type: 'function' as const,
          function: { name: String(item.name), arguments: String(item.arguments ?? '{}') },
        }
        // Everything the assistant did in one step belongs to ONE assistant
        // message: the sentence it said AND the calls it made. Two things force
        // this and both were learned the hard way:
        //
        //   - parallel calls: several `function_call` items in a row must share
        //     one `tool_calls` array (splitting them is rejected outright), and
        //   - a preamble: the harness replays the agent's own 「收到，我看一下」
        //     as a separate `message` item BEFORE the `function_call`. Emitting
        //     that as its own assistant message leaves two consecutive assistant
        //     turns in the history, which DeepSeek answers with HTTP 400 on the
        //     SECOND request of a turn — i.e. only after a tool has run, which
        //     is exactly the case a single-shot test never reaches.
        const last = messages[messages.length - 1]
        if (last && last.role === 'assistant') {
          if (!Array.isArray(last.tool_calls)) last.tool_calls = []
          last.tool_calls.push(call)
        } else {
          messages.push({ role: 'assistant', content: null, tool_calls: [call] })
        }
        break
      }
      case 'custom_tool_call': {
        messages.push({
          role: 'assistant',
          content: null,
          tool_calls: [
            {
              id: String(item.call_id),
              type: 'function',
              function: { name: String(item.name), arguments: JSON.stringify({ input: item.input ?? '' }) },
            },
          ],
        })
        dropped.push({ what: 'custom_tool_call (freeform)', detail: { name: item.name } })
        break
      }
      case 'function_call_output':
      case 'custom_tool_call_output': {
        messages.push({ role: 'tool', tool_call_id: String(item.call_id), content: outputToText(item.output) })
        break
      }
      default:
        dropped.push({ what: `unsupported input item: ${String(item.type)}` })
    }
  }

  const body: ChatRequestOut = {
    model: modelOverride || String(req.model ?? ''),
    messages: normalizeMessages(messages),
    stream: true,
    stream_options: { include_usage: true },
  }

  const specs = liteTools ?? (Array.isArray(req.tools) ? req.tools : [])
  const tools = toolsFromSpecs(specs, dropped)
  if (tools) {
    body.tools = tools
    body.tool_choice = req.tool_choice ?? 'auto'
    // Responses Lite forces this false upstream; carry the harness's value.
    if (req.parallel_tool_calls === false || liteTools) body.parallel_tool_calls = false
  }

  const text = req.text as Json | undefined
  const format = text?.format as Json | undefined
  if (format?.type === 'json_schema') {
    body.response_format = {
      type: 'json_schema',
      json_schema: { name: format.name, strict: format.strict, schema: format.schema },
    }
  }

  // Knobs with no representation upstream. Recorded rather than ignored so a
  // future "why did the model behave differently" question has an answer.
  for (const key of ['reasoning', 'store', 'include', 'service_tier', 'prompt_cache_key', 'client_metadata']) {
    if (req[key] !== undefined && req[key] !== null) dropped.push({ what: `request field: ${key}` })
  }

  return { body, dropped, lite: liteTools !== null, instructionsBytes }
}

// ===========================================================================
// Response direction: chat/completions SSE -> Responses SSE
// ===========================================================================

export function mapUsage(u: Json | null | undefined): Json {
  const promptDetails = (u?.prompt_tokens_details ?? {}) as Json
  const completionDetails = (u?.completion_tokens_details ?? {}) as Json
  return {
    input_tokens: Number(u?.prompt_tokens ?? 0),
    input_tokens_details: {
      cached_tokens: Number(u?.prompt_cache_hit_tokens ?? promptDetails.cached_tokens ?? 0),
      cache_write_tokens: 0,
    },
    output_tokens: Number(u?.completion_tokens ?? 0),
    output_tokens_details: { reasoning_tokens: Number(completionDetails.reasoning_tokens ?? 0) },
    total_tokens: Number(u?.total_tokens ?? 0),
  }
}

/**
 * Emits Responses SSE events while ENFORCING the item lifecycle (see the header
 * note). Nothing else in this module is allowed to write an event directly.
 */
export class ResponsesEmitter {
  private seq = 0
  private nextIndex = 0
  /** itemId -> output_index, for items currently open. */
  private open = new Map<string, number>()
  /** Items that have been closed, so a late delta can be identified as such. */
  private closed = new Set<string>()
  /** Count of deltas refused because their item was not open. */
  public droppedDeltas = 0
  public finished = false

  constructor(
    private readonly sink: (event: ResponsesEvent) => void,
    private readonly responseId: string,
  ) {}

  private send(event: ResponsesEvent) {
    event.sequence_number = this.seq++
    this.sink(event)
  }

  created(model: string) {
    this.send({
      type: 'response.created',
      response: { id: this.responseId, object: 'response', status: 'in_progress', model },
    })
  }

  /** Opens an item. Returns its `output_index`. Re-opening an id is refused. */
  itemAdded(item: Json): number {
    const id = String(item.id)
    if (this.open.has(id)) return this.open.get(id)!
    const index = this.nextIndex++
    this.open.set(id, index)
    this.send({ type: 'response.output_item.added', output_index: index, item })
    return index
  }

  /** Text delta for an OPEN message item. Dropped (counted) otherwise. */
  textDelta(itemId: string, delta: string) {
    const index = this.open.get(itemId)
    if (index === undefined) {
      this.droppedDeltas++
      return false
    }
    this.send({
      type: 'response.output_text.delta',
      item_id: itemId,
      output_index: index,
      content_index: 0,
      delta,
    })
    return true
  }

  /** Reasoning delta for an OPEN reasoning item. Dropped (counted) otherwise. */
  reasoningDelta(itemId: string, delta: string) {
    const index = this.open.get(itemId)
    if (index === undefined) {
      this.droppedDeltas++
      return false
    }
    this.send({
      type: 'response.reasoning_text.delta',
      item_id: itemId,
      output_index: index,
      content_index: 0,
      delta,
    })
    return true
  }

  /** Closes an open item. Closing something that was never opened is refused. */
  itemDone(item: Json): boolean {
    const id = String(item.id)
    const index = this.open.get(id)
    if (index === undefined) return false
    this.open.delete(id)
    this.closed.add(id)
    this.send({ type: 'response.output_item.done', output_index: index, item })
    return true
  }

  /**
   * Closes anything still open, then ends the response. Called on EVERY exit
   * path: an item left open at `response.completed` is exactly the state that
   * makes the next turn's delta land on a dead item.
   *
   * Takes chat/completions-shaped usage and maps it. A dialect that already
   * speaks the Responses usage shape (anthropic.ts) calls `completeWith`.
   */
  completed(usage: Json | null | undefined, closer?: (itemId: string) => Json) {
    this.completeWith(mapUsage(usage), closer)
  }

  /** Same, for a caller that has already produced Responses-shaped usage. */
  completeWith(usage: Json, closer?: (itemId: string) => Json) {
    for (const id of [...this.open.keys()]) {
      const item = closer?.(id) ?? { type: 'message', id, role: 'assistant', status: 'incomplete', content: [] }
      this.itemDone(item)
    }
    this.finished = true
    this.send({
      type: 'response.completed',
      response: { id: this.responseId, object: 'response', status: 'completed', usage },
    })
  }

  failed(code: string, message: string) {
    // No dangling items across a failure either.
    for (const id of [...this.open.keys()]) {
      this.itemDone({ type: 'message', id, role: 'assistant', status: 'incomplete', content: [] })
    }
    this.finished = true
    this.send({
      type: 'response.failed',
      response: { id: this.responseId, object: 'response', status: 'failed', error: { code, message } },
    })
  }
}

export interface PumpSummary {
  finishReason: string | null
  text: string
  reasoning: string
  toolCalls: number
  droppedDeltas: number
  usage: Json | null
  /** Tool-call argument strings the model produced that were not valid JSON. */
  malformedToolArgs: string[]
}

interface PendingToolCall {
  id: string | null
  name: string
  args: string
}

/**
 * Consumes a chat/completions SSE byte stream and drives `emitter`.
 *
 * `chunks` is anything async-iterable over Uint8Array — a `fetch` body, or a
 * generator in the tests. It never throws for upstream content problems; a
 * malformed tool-argument string is repaired to `{}` and reported in the
 * summary, because the alternative (passing invalid JSON to the harness) makes
 * the tool call fail with an error the model cannot interpret.
 */
export async function pumpChatStream(
  chunks: AsyncIterable<Uint8Array>,
  emitter: ResponsesEmitter,
  responseId: string,
): Promise<PumpSummary> {
  let text = ''
  let reasoning = ''
  let usage: Json | null = null
  let finishReason: string | null = null
  const toolCalls = new Map<number, PendingToolCall>()
  const malformedToolArgs: string[] = []

  const messageItemId = `msg_${responseId}`
  const reasoningItemId = `rs_${responseId}`
  let messageOpen = false
  let reasoningOpen = false

  const decoder = new TextDecoder()
  let buffer = ''

  const handleEvent = (ev: Json) => {
    if (ev.usage) usage = ev.usage as Json
    const choice = asArray(ev.choices)[0] as Json | undefined
    if (!choice) return
    if (choice.finish_reason) finishReason = String(choice.finish_reason)
    const delta = choice.delta as Json | undefined
    if (!delta) return

    // Reasoning first: DeepSeek emits reasoning_content before content, and the
    // harness renders the two as separate items.
    const reasoningPiece = delta.reasoning_content
    if (typeof reasoningPiece === 'string' && reasoningPiece.length > 0) {
      if (!reasoningOpen) {
        emitter.itemAdded({ type: 'reasoning', id: reasoningItemId, summary: [], content: [], encrypted_content: null })
        reasoningOpen = true
      }
      reasoning += reasoningPiece
      emitter.reasoningDelta(reasoningItemId, reasoningPiece)
    }

    const contentPiece = delta.content
    if (typeof contentPiece === 'string' && contentPiece.length > 0) {
      // A reasoning item must be closed before the message item opens: indices
      // are monotonic, and an interleaved reopen would reuse one.
      if (reasoningOpen) {
        emitter.itemDone({
          type: 'reasoning',
          id: reasoningItemId,
          summary: [],
          content: [{ type: 'reasoning_text', text: reasoning }],
          encrypted_content: null,
        })
        reasoningOpen = false
      }
      if (!messageOpen) {
        emitter.itemAdded({ type: 'message', id: messageItemId, role: 'assistant', status: 'in_progress', content: [] })
        messageOpen = true
      }
      text += contentPiece
      emitter.textDelta(messageItemId, contentPiece)
    }

    for (const rawCall of asArray(delta.tool_calls)) {
      const tc = rawCall as Json
      const index = Number(tc.index ?? 0)
      const cur = toolCalls.get(index) ?? { id: null, name: '', args: '' }
      if (tc.id) cur.id = String(tc.id)
      const fn = tc.function as Json | undefined
      if (fn?.name) cur.name += String(fn.name)
      if (typeof fn?.arguments === 'string') cur.args += fn.arguments
      toolCalls.set(index, cur)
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
      if (data === '[DONE]') continue
      let parsed: Json
      try {
        parsed = JSON.parse(data) as Json
      } catch {
        continue
      }
      handleEvent(parsed)
    }
  }

  if (reasoningOpen) {
    emitter.itemDone({
      type: 'reasoning',
      id: reasoningItemId,
      summary: [],
      content: [{ type: 'reasoning_text', text: reasoning }],
      encrypted_content: null,
    })
  }
  if (messageOpen) {
    emitter.itemDone({
      type: 'message',
      id: messageItemId,
      role: 'assistant',
      status: 'completed',
      content: [{ type: 'output_text', text }],
    })
  }

  // Tool calls last, in upstream index order. chat/completions only reveals the
  // function name after the fact and the harness IGNORES
  // `response.function_call_arguments.delta` outright, so each call is opened
  // and closed back to back — there is genuinely nothing to stream between.
  let callIndex = 0
  for (const [, call] of [...toolCalls.entries()].sort((a, b) => a[0] - b[0])) {
    const callId = call.id ?? `call_${responseId}_${callIndex++}`
    let args = call.args || '{}'
    try {
      JSON.parse(args)
    } catch {
      malformedToolArgs.push(args.slice(0, 200))
      args = '{}'
    }
    const item = {
      type: 'function_call',
      id: `fc_${callId}`,
      call_id: callId,
      name: call.name,
      arguments: args,
    }
    emitter.itemAdded(item)
    emitter.itemDone(item)
  }

  emitter.completed(usage)

  return {
    finishReason,
    text,
    reasoning,
    toolCalls: toolCalls.size,
    droppedDeltas: emitter.droppedDeltas,
    usage,
    malformedToolArgs,
  }
}

/** Serializes one Responses event as an SSE frame. */
export function toSseFrame(event: ResponsesEvent): string {
  return `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`
}
