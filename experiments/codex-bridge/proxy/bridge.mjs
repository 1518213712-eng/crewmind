/**
 * codex-bridge — a Responses API <-> chat/completions translation proxy.
 *
 * The Codex harness (codex-rs) only speaks the OpenAI Responses API
 * (`WireApi::Responses` is the sole variant left in model-provider-info).
 * This proxy pretends to be `/v1/responses` and translates to and from a
 * plain OpenAI-compatible `/v1/chat/completions` upstream (DeepSeek here).
 *
 * Scope: prototype. Enough to prove the round trip including tool calls.
 * See ../FINDINGS.md for what is deliberately NOT handled.
 *
 * Run:  node bridge.mjs [--port 8791] [--mock] [--model deepseek-v4-flash]
 */
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadProvider } from './secret.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const CAPTURE_DIR = path.join(HERE, '..', 'capture')

const argv = process.argv.slice(2)
const flag = (n, d) => {
  const i = argv.indexOf(`--${n}`)
  return i >= 0 ? argv[i + 1] : d
}
const PORT = Number(flag('port', 8791))
const MOCK = argv.includes('--mock')
const MODEL_OVERRIDE = flag('model', null)
const LABEL = flag('label', 'session')

let upstream = null
if (!MOCK) upstream = loadProvider(process.env.CODEX_BRIDGE_PROVIDER || 'DeepSeek')

let upstreamCalls = 0
const MAX_UPSTREAM_CALLS = Number(process.env.CODEX_BRIDGE_MAX_CALLS || 10)

// ---------------------------------------------------------------- capture ---
fs.mkdirSync(CAPTURE_DIR, { recursive: true })
const wireLog = path.join(CAPTURE_DIR, `${LABEL}.wire.jsonl`)
function record(dir, kind, payload) {
  fs.appendFileSync(
    wireLog,
    JSON.stringify({ t: new Date().toISOString(), dir, kind, payload }) + '\n',
  )
}

// ============================================================== REQUEST IN ===
// Responses request  ->  chat/completions request
// ---------------------------------------------------------------------------

function textFromContent(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((c) => {
      if (c?.type === 'input_text' || c?.type === 'output_text' || c?.type === 'text') return c.text
      if (c?.type === 'summary_text') return c.text
      if (c?.type === 'input_image') return '[image omitted by codex-bridge]'
      return ''
    })
    .filter(Boolean)
    .join('')
}

function outputToText(output) {
  if (typeof output === 'string') return output
  if (Array.isArray(output)) return textFromContent(output)
  if (output && typeof output === 'object') return output.content ?? JSON.stringify(output)
  return String(output ?? '')
}

/** Loss report: things the harness sent that have no chat/completions home. */
const dropped = []
function drop(what, detail) {
  dropped.push({ what, detail })
}

function responsesInputToChatMessages(req) {
  const msgs = []
  if (req.instructions) msgs.push({ role: 'system', content: req.instructions })

  for (const item of req.input || []) {
    switch (item.type) {
      case 'message': {
        // Responses roles: user | assistant | system | developer.
        const role = item.role === 'developer' ? 'system' : item.role
        msgs.push({ role, content: textFromContent(item.content) })
        break
      }
      case 'reasoning': {
        // No chat/completions equivalent. DeepSeek will not accept an echoed
        // reasoning block, and there is nowhere to put encrypted_content.
        drop('reasoning item', { hasEncrypted: Boolean(item.encrypted_content) })
        break
      }
      case 'function_call': {
        const last = msgs[msgs.length - 1]
        const call = {
          id: item.call_id,
          type: 'function',
          function: { name: item.name, arguments: item.arguments },
        }
        // Consecutive parallel calls must collapse into ONE assistant message.
        if (last && last.role === 'assistant' && Array.isArray(last.tool_calls)) {
          last.tool_calls.push(call)
        } else {
          msgs.push({ role: 'assistant', content: null, tool_calls: [call] })
        }
        break
      }
      case 'function_call_output': {
        msgs.push({
          role: 'tool',
          tool_call_id: item.call_id,
          content: outputToText(item.output),
        })
        break
      }
      case 'custom_tool_call': {
        // Freeform/grammar tool. Chat/completions has no `custom` tool type;
        // degrade to a function call carrying the raw text as one argument.
        msgs.push({
          role: 'assistant',
          content: null,
          tool_calls: [
            {
              id: item.call_id,
              type: 'function',
              function: { name: item.name, arguments: JSON.stringify({ input: item.input }) },
            },
          ],
        })
        drop('custom_tool_call (freeform/grammar)', { name: item.name })
        break
      }
      case 'custom_tool_call_output': {
        msgs.push({ role: 'tool', tool_call_id: item.call_id, content: outputToText(item.output) })
        break
      }
      case 'local_shell_call':
      case 'web_search_call':
      case 'image_generation_call':
      case 'tool_search_call':
      case 'tool_search_output':
      case 'additional_tools':
        drop(`unsupported input item: ${item.type}`, {})
        break
      default:
        drop(`unknown input item: ${item.type}`, {})
    }
  }
  return msgs
}

function responsesToolsToChatTools(tools) {
  if (!Array.isArray(tools)) return undefined
  const out = []
  for (const t of tools) {
    if (t.type === 'function') {
      out.push({
        type: 'function',
        function: {
          name: t.name,
          description: t.description,
          parameters: t.parameters ?? { type: 'object', properties: {} },
          // `strict` exists in chat/completions too but DeepSeek ignores it.
        },
      })
    } else if (t.type === 'namespace') {
      // Codex "Responses Lite" namespaced tools: flatten to name-mangled fns.
      for (const nt of t.tools || []) {
        out.push({
          type: 'function',
          function: {
            name: `${t.name}__${nt.name}`,
            description: nt.description,
            parameters: nt.parameters ?? { type: 'object', properties: {} },
          },
        })
      }
      drop('namespace tool flattened', { namespace: t.name, count: (t.tools || []).length })
    } else if (t.type === 'custom') {
      // Freeform grammar tool (lark/regex). No equivalent anywhere else.
      out.push({
        type: 'function',
        function: {
          name: t.name,
          description: `${t.description}\n\n(Freeform tool. Put the raw payload in "input".)`,
          parameters: {
            type: 'object',
            properties: { input: { type: 'string' } },
            required: ['input'],
            additionalProperties: false,
          },
        },
      })
      drop('custom/freeform grammar tool degraded to json function', {
        name: t.name,
        syntax: t.format?.syntax,
      })
    } else {
      drop(`built-in tool with no upstream equivalent: ${t.type}`, {})
    }
  }
  return out.length ? out : undefined
}

function toChatRequest(req) {
  const body = {
    model: MODEL_OVERRIDE || req.model,
    messages: responsesInputToChatMessages(req),
    stream: true,
    stream_options: { include_usage: true },
  }
  const tools = responsesToolsToChatTools(req.tools)
  if (tools) {
    body.tools = tools
    body.tool_choice = req.tool_choice === 'auto' ? 'auto' : req.tool_choice
    if (req.parallel_tool_calls === false) body.parallel_tool_calls = false
  }
  if (req.text?.format?.type === 'json_schema') {
    body.response_format = {
      type: 'json_schema',
      json_schema: {
        name: req.text.format.name,
        strict: req.text.format.strict,
        schema: req.text.format.schema,
      },
    }
  }
  // Silently unrepresentable knobs:
  for (const k of ['reasoning', 'store', 'include', 'service_tier', 'prompt_cache_key',
    'stream_options', 'client_metadata']) {
    if (req[k] !== undefined && req[k] !== null) drop(`request field: ${k}`, req[k])
  }
  if (req.text?.verbosity) drop('request field: text.verbosity', req.text.verbosity)
  return body
}

// ============================================================= RESPONSE OUT ===
// chat/completions SSE  ->  Responses SSE
//
// The harness's SSE reader (codex-api/src/sse/responses.rs) only ACTS on:
//   response.created           (needs a non-null `response`)
//   response.output_text.delta (needs `delta`)
//   response.output_item.done  (needs a parseable `item`)
//   response.completed         (needs `response.id`, optional usage)
//   response.reasoning_*       (optional)
//   response.failed / .incomplete  (error paths)
// Everything else is logged and dropped. So this is the whole surface we owe.
// ---------------------------------------------------------------------------

class ResponsesEmitter {
  constructor(res, responseId) {
    this.res = res
    this.id = responseId
    this.seq = 0
  }
  send(obj) {
    obj.sequence_number = this.seq++
    record('down', obj.type, obj)
    this.res.write(`event: ${obj.type}\ndata: ${JSON.stringify(obj)}\n\n`)
  }
  created(model) {
    this.send({
      type: 'response.created',
      response: { id: this.id, object: 'response', status: 'in_progress', model },
    })
  }
  outputItemAdded(item, index) {
    this.send({ type: 'response.output_item.added', output_index: index, item })
  }
  textDelta(delta, itemId, index) {
    this.send({
      type: 'response.output_text.delta',
      item_id: itemId,
      output_index: index,
      content_index: 0,
      delta,
    })
  }
  reasoningDelta(delta, itemId) {
    this.send({
      type: 'response.reasoning_text.delta',
      item_id: itemId,
      content_index: 0,
      delta,
    })
  }
  outputItemDone(item, index) {
    this.send({ type: 'response.output_item.done', output_index: index, item })
  }
  completed(usage) {
    this.send({
      type: 'response.completed',
      response: {
        id: this.id,
        object: 'response',
        status: 'completed',
        usage: usage ?? {
          input_tokens: 0,
          input_tokens_details: { cached_tokens: 0 },
          output_tokens: 0,
          output_tokens_details: { reasoning_tokens: 0 },
          total_tokens: 0,
        },
      },
    })
  }
  failed(code, message) {
    this.send({
      type: 'response.failed',
      response: { id: this.id, status: 'failed', error: { code, message } },
    })
  }
}

function mapUsage(u) {
  if (!u) return undefined
  return {
    input_tokens: u.prompt_tokens ?? 0,
    input_tokens_details: { cached_tokens: u.prompt_cache_hit_tokens ?? u.prompt_tokens_details?.cached_tokens ?? 0 },
    output_tokens: u.completion_tokens ?? 0,
    output_tokens_details: { reasoning_tokens: u.completion_tokens_details?.reasoning_tokens ?? 0 },
    total_tokens: u.total_tokens ?? 0,
  }
}

/**
 * Consume a chat/completions SSE body, emit Responses SSE onto `em`.
 *
 * CRITICAL: the harness enforces the OpenAI item lifecycle. A delta that
 * arrives before `response.output_item.added` for its item hits
 * `error_or_panic` in codex-core (session/turn.rs) — a hard PANIC in debug
 * builds (the turn then hangs forever with no error frame) and a silently
 * dropped delta in release builds. So every item must be opened before its
 * first delta and closed with `output_item.done`.
 */
async function pump(chatStream, em) {
  let text = ''
  let reasoning = ''
  const toolCalls = new Map() // index -> {id, name, args}
  let usage = null
  let finish = null
  let outputIndex = 0
  const msgItemId = `msg_${em.id}`
  const reasoningItemId = `rs_${em.id}`
  let reasoningIndex = null
  let msgIndex = null

  const decoder = new TextDecoder()
  let buf = ''
  for await (const chunk of chatStream) {
    buf += decoder.decode(chunk, { stream: true })
    let nl
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim()
      buf = buf.slice(nl + 1)
      if (!line.startsWith('data:')) continue
      const data = line.slice(5).trim()
      if (data === '[DONE]') continue
      let ev
      try { ev = JSON.parse(data) } catch { continue }
      record('upstream', 'chat.chunk', ev)
      if (ev.usage) usage = ev.usage
      const d = ev.choices?.[0]?.delta
      if (ev.choices?.[0]?.finish_reason) finish = ev.choices[0].finish_reason
      if (!d) continue

      if (d.reasoning_content) {
        if (reasoningIndex === null) {
          reasoningIndex = outputIndex++
          em.outputItemAdded(
            {
              type: 'reasoning',
              id: reasoningItemId,
              summary: [],
              content: [],
              encrypted_content: null,
            },
            reasoningIndex,
          )
        }
        reasoning += d.reasoning_content
        em.reasoningDelta(d.reasoning_content, reasoningItemId)
      }

      if (d.content) {
        if (msgIndex === null) {
          msgIndex = outputIndex++
          em.outputItemAdded(
            { type: 'message', id: msgItemId, role: 'assistant', status: 'in_progress', content: [] },
            msgIndex,
          )
        }
        text += d.content
        em.textDelta(d.content, msgItemId, msgIndex)
      }

      for (const tc of d.tool_calls || []) {
        const idx = tc.index ?? 0
        const cur = toolCalls.get(idx) || { id: null, name: '', args: '' }
        if (tc.id) cur.id = tc.id
        if (tc.function?.name) cur.name += tc.function.name
        if (tc.function?.arguments) cur.args += tc.function.arguments
        toolCalls.set(idx, cur)
      }
    }
  }

  if (reasoningIndex !== null) {
    em.outputItemDone(
      {
        type: 'reasoning',
        id: reasoningItemId,
        summary: [],
        content: [{ type: 'reasoning_text', text: reasoning }],
        encrypted_content: null,
      },
      reasoningIndex,
    )
  }
  if (msgIndex !== null) {
    em.outputItemDone(
      {
        type: 'message',
        id: msgItemId,
        role: 'assistant',
        status: 'completed',
        content: [{ type: 'output_text', text }],
      },
      msgIndex,
    )
  }
  for (const [, tc] of [...toolCalls.entries()].sort((a, b) => a[0] - b[0])) {
    const idx = outputIndex++
    const item = {
      type: 'function_call',
      id: `fc_${tc.id}`,
      call_id: tc.id,
      name: tc.name,
      arguments: tc.args || '{}',
    }
    // Open then immediately close: chat/completions gives us the name only
    // after the fact, so there is nothing useful to stream in between.
    em.outputItemAdded(item, idx)
    em.outputItemDone(item, idx)
  }
  em.completed(mapUsage(usage))
  return { finish, text, reasoningChars: reasoning.length, toolCalls: toolCalls.size }
}

// ------------------------------------------------------------------- mock ---
/** Deterministic upstream so frames can be captured without spending money. */
function mockChatStream(chatReq) {
  const wantsTool = Array.isArray(chatReq.tools) && chatReq.tools.length > 0
  const alreadyRan = chatReq.messages.some((m) => m.role === 'tool')
  const frames = []
  const mk = (delta, finish_reason = null, usage) => ({
    id: 'chatcmpl-mock', object: 'chat.completion.chunk', model: chatReq.model,
    choices: [{ index: 0, delta, finish_reason }], ...(usage ? { usage } : {}),
  })
  if (wantsTool && !alreadyRan) {
    // Prefer the harness's shell tool so the capture exercises a real
    // command-execution item (and, with require_escalated, an approval).
    const names = chatReq.tools.map((t) => t.function.name)
    const name = names.includes('exec_command') ? 'exec_command' : names[0]
    const args =
      name === 'exec_command'
        ? JSON.stringify({
            cmd: 'echo hello-from-the-bridge',
            sandbox_permissions: process.env.CODEX_BRIDGE_MOCK_ESCALATE ? 'require_escalated' : 'use_default',
            justification: 'Prototype capture: force an approval round-trip.',
          })
        : '{}'
    if (process.env.CODEX_BRIDGE_MOCK_REASONING) {
      frames.push(mk({ role: 'assistant', reasoning_content: 'Let me run that command.' }))
    }
    frames.push(mk({ role: 'assistant', content: '' }))
    frames.push(mk({ tool_calls: [{ index: 0, id: 'call_mock_1', type: 'function', function: { name, arguments: '' } }] }))
    // Split the argument JSON across chunks to exercise delta accumulation.
    const mid = Math.floor(args.length / 2)
    frames.push(mk({ tool_calls: [{ index: 0, function: { arguments: args.slice(0, mid) } }] }))
    frames.push(mk({ tool_calls: [{ index: 0, function: { arguments: args.slice(mid) } }] }))
    frames.push(mk({}, 'tool_calls', { prompt_tokens: 120, completion_tokens: 18, total_tokens: 138 }))
  } else {
    frames.push(mk({ role: 'assistant', content: 'Hello' }))
    frames.push(mk({ content: ' from the mock upstream.' }))
    frames.push(mk({}, 'stop', { prompt_tokens: 140, completion_tokens: 7, total_tokens: 147 }))
  }
  const enc = new TextEncoder()
  return (async function* () {
    for (const f of frames) yield enc.encode(`data: ${JSON.stringify(f)}\n\n`)
    yield enc.encode('data: [DONE]\n\n')
  })()
}

// ----------------------------------------------------------------- server ---
const server = http.createServer(async (req, res) => {
  if (req.method === 'GET' && req.url === '/healthz') {
    res.writeHead(200).end('ok')
    return
  }
  if (req.method !== 'POST' || !req.url.replace(/\?.*/, '').endsWith('/responses')) {
    res.writeHead(404, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ error: { message: `no route for ${req.method} ${req.url}` } }))
    return
  }

  const raw = await new Promise((resolve) => {
    const parts = []
    req.on('data', (c) => parts.push(c))
    req.on('end', () => resolve(Buffer.concat(parts).toString('utf8')))
  })
  let responsesReq
  try {
    responsesReq = JSON.parse(raw)
  } catch (e) {
    res.writeHead(400).end('bad json')
    return
  }
  dropped.length = 0
  record('up', 'responses.request', responsesReq)
  record('meta', 'request.headers', {
    ...req.headers,
    authorization: req.headers.authorization ? '<redacted>' : undefined,
  })

  const chatReq = toChatRequest(responsesReq)
  record('upstream', 'chat.request', chatReq)
  record('meta', 'translation.dropped', dropped)

  const id = `resp_bridge_${Date.now().toString(36)}`
  res.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-cache',
    connection: 'keep-alive',
  })
  const em = new ResponsesEmitter(res, id)
  em.created(chatReq.model)

  try {
    let stream
    if (MOCK) {
      stream = mockChatStream(chatReq)
    } else {
      if (++upstreamCalls > MAX_UPSTREAM_CALLS) throw new Error('upstream call budget exhausted')
      const r = await fetch(`${upstream.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${upstream.apiKey}`,
        },
        body: JSON.stringify(chatReq),
      })
      if (!r.ok) {
        const body = await r.text()
        record('upstream', 'chat.error', { status: r.status, body: body.slice(0, 2000) })
        em.failed(`upstream_${r.status}`, body.slice(0, 500))
        res.end()
        return
      }
      stream = r.body
    }
    const summary = await pump(stream, em)
    record('meta', 'turn.summary', { ...summary, upstreamCalls })
  } catch (e) {
    em.failed('bridge_error', String(e?.message || e))
  }
  res.end()
})

server.listen(PORT, '127.0.0.1', () => {
  console.log(
    `[codex-bridge] :${PORT} ${MOCK ? '(mock upstream)' : `-> ${upstream.baseUrl}`}` +
      ` model=${MODEL_OVERRIDE || '<passthrough>'} wire log=${wireLog}`,
  )
})
