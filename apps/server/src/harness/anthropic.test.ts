/*
 * Unit tests for the Anthropic Messages adapter — B2.
 *
 * Run:  npx tsx apps/server/src/harness/anthropic.test.ts   (from the repo root)
 *
 * NOTHING here talks to a real model or a real vendor: the Anthropic endpoint is
 * a mock `fetch` that replays a hand-written SSE frame chain built from the
 * Messages API streaming spec.
 *
 * NOT VERIFIED AGAINST THE REAL API. There is no Anthropic key in this
 * deployment (the providers table has DeepSeek and a Codex subscription, and
 * .env's ANTHROPIC_API_KEY is empty), so every frame shape below is written
 * from the spec, exactly as FINDINGS §3.5's Anthropic column was. What these
 * tests DO prove is that our translation is self-consistent and that the
 * item-lifecycle ordering contract holds; what they CANNOT prove is that
 * Anthropic accepts our request bodies. Treat a green run as "the bridge does
 * what we designed", not as "the Anthropic line works".
 *
 * The three things most worth testing here:
 *   1. the thinking/signature round-trip (§[4]) — the whole reason this line
 *      can turn thinking on at all;
 *   2. the item-lifecycle ordering contract, which fails SILENTLY in production
 *      (a delta with no open item hangs a debug-build harness forever);
 *   3. credential leakage through an upstream error body.
 */

process.env.CREWMIND_RUNTIME = 'claude'

import {
  ANTHROPIC_VERSION,
  anthropicErrorCode,
  anthropicErrorTypeToCode,
  decodeThinkingBlob,
  encodeThinkingBlob,
  mapAnthropicUsage,
  maxTokensFor,
  pumpAnthropicStream,
  toAnthropicRequest,
  type AnthropicBlock,
  type AnthropicMessageOut,
} from './anthropic'
import { startBridge } from './bridge'
import { harnessDialect, isAnthropicEndpoint, chatVendorOf } from './config'
import { ResponsesEmitter, type ResponsesEvent } from './translate'

let passed = 0
let failed = 0
function assert(cond: unknown, label: string) {
  if (cond) {
    passed++
    console.log(`  ok  ${label}`)
  } else {
    failed++
    console.error(`FAIL  ${label}`)
  }
}
function eq(actual: unknown, expected: unknown, label: string) {
  const same = JSON.stringify(actual) === JSON.stringify(expected)
  assert(same, `${label}${same ? '' : ` (got ${JSON.stringify(actual)})`}`)
}

type Json = Record<string, unknown>

/** What codex-core does to an item between turns: serialize, store, replay. */
function replayThroughHarness<T>(item: T): T {
  return JSON.parse(JSON.stringify(item)) as T
}

const blocksOf = (m: AnthropicMessageOut | undefined): string[] => (m?.content ?? []).map((b) => b.type)
const findBlock = (m: AnthropicMessageOut | undefined, type: string): AnthropicBlock | undefined =>
  (m?.content ?? []).find((b) => b.type === type)

// ===========================================================================
// [1] Request translation: Responses -> Anthropic Messages
// ===========================================================================
function testRequestTranslation() {
  console.log('\n[1] 请求方向转译（Responses → Anthropic Messages）')

  const req = {
    model: 'bridge-test-model',
    instructions: 'SYSTEM PROMPT',
    input: [
      { type: 'message', role: 'developer', content: [{ type: 'input_text', text: 'dev note' }] },
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: '你好' }] },
      { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '收到，我看一下。' }] },
      { type: 'function_call', call_id: 'toolu_1', name: 'exec_command', arguments: '{"cmd":"ls"}' },
      { type: 'function_call', call_id: 'toolu_2', name: 'exec_command', arguments: '{"cmd":"pwd"}' },
      { type: 'function_call_output', call_id: 'toolu_1', output: 'a.txt' },
      { type: 'function_call_output', call_id: 'toolu_2', output: '/tmp' },
    ],
    tools: [
      { type: 'function', name: 'exec_command', description: 'run', parameters: { type: 'object' } },
      { type: 'namespace', name: 'multi_agent_v1', tools: [{ name: 'spawn_agent' }, { name: 'wait_agent' }] },
      { type: 'custom', name: 'freeform', description: 'lark', format: { syntax: 'lark' } },
      { type: 'web_search', external_web_access: false },
    ],
    tool_choice: 'auto',
    parallel_tool_calls: true,
    reasoning: { summary: 'auto' },
    include: ['reasoning.encrypted_content'],
    prompt_cache_key: 'thread-1',
  }

  const { body, dropped, lite, instructionsBytes } = toAnthropicRequest(req, 'claude-haiku-4-5')
  eq(body.model, 'claude-haiku-4-5', 'model 被房间的模型覆盖')
  eq(instructionsBytes, Buffer.byteLength('SYSTEM PROMPT'), 'instructions 字节数被记录')
  assert(lite === false, '非 Responses Lite 形状')

  // max_tokens: the field Responses never sends and Anthropic always requires.
  eq(body.max_tokens, 32_000, 'max_tokens 按模型表凭空造出来（haiku）')
  eq(maxTokensFor('some-unknown-model'), 8192, '没见过的模型落到保守的 max_tokens')
  eq(maxTokensFor('claude-opus-5'), 64_000, 'opus 家族用更大的 max_tokens')

  // system is a TOP-LEVEL parameter, and developer merges into it — Anthropic
  // has no system message and rejects more than one system channel.
  eq(body.system, 'SYSTEM PROMPT\n\ndev note', 'instructions 与 developer 并进顶层 system')
  assert(
    body.messages.every((m) => m.role === 'user' || m.role === 'assistant'),
    'messages 里没有 system 角色',
  )

  // Strict alternation, first message is user.
  eq(body.messages.map((m) => m.role), ['user', 'assistant', 'user'], '角色严格交替，且第一条是 user')

  // Parallel calls: both tool_use blocks in ONE assistant message.
  eq(blocksOf(body.messages[1]), ['text', 'tool_use', 'tool_use'], '开场白与两个并行 tool_use 合并进同一条 assistant')
  const call = findBlock(body.messages[1], 'tool_use') as Json
  eq(call.input, { cmd: 'ls' }, 'tool 参数从 JSON 字符串解析成对象（Anthropic 要对象）')
  eq(call.id, 'toolu_1', 'call_id 原样成为 tool_use.id')

  // Tool results are USER messages and must lead their message.
  eq(blocksOf(body.messages[2]), ['tool_result', 'tool_result'], '工具结果是 user 消息，且两个结果并在一条里')
  eq((findBlock(body.messages[2], 'tool_result') as Json).tool_use_id, 'toolu_1', 'tool_result 绑回 tool_use_id')

  // Tools.
  const names = (body.tools ?? []).map((t) => t.name)
  eq(
    names,
    ['exec_command', 'multi_agent_v1__spawn_agent', 'multi_agent_v1__wait_agent', 'freeform'],
    'namespace 压平、custom 降级、web_search 剥掉',
  )
  eq((body.tools ?? [])[0]?.input_schema, { type: 'object', properties: {} }, 'parameters → input_schema，且补全 object 形状')
  eq(body.tool_choice, { type: 'auto' }, 'tool_choice 变成对象形状')
  assert(body.thinking === undefined, '默认不开 thinking（请求侧开关默认关）')
  assert(
    dropped.some((d) => d.what === 'request field: prompt_cache_key'),
    '没有对应物的请求字段被记录而不是无声吞掉',
  )

  // --- ordering repairs --------------------------------------------------
  const leadingAssistant = toAnthropicRequest(
    {
      model: 'm',
      input: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '先说一句' }] }],
    },
    'claude-haiku-4-5',
  )
  eq(leadingAssistant.body.messages[0]?.role, 'user', '历史以 assistant 开头时补一条 user（Anthropic 硬性要求）')

  const orphan = toAnthropicRequest(
    { model: 'm', input: [{ type: 'function_call_output', call_id: 'nope', output: 'x' }] },
    'claude-haiku-4-5',
  )
  assert(
    orphan.dropped.some((d) => d.what === 'tool_result with no announced tool_use'),
    '没有对应调用的 tool_result 被丢弃（否则上游必 400）',
  )

  const unpaired = toAnthropicRequest(
    {
      model: 'm',
      input: [
        { type: 'message', role: 'user', content: [{ type: 'input_text', text: '干活' }] },
        { type: 'function_call', call_id: 'toolu_x', name: 'exec_command', arguments: '{}' },
      ],
    },
    'claude-haiku-4-5',
  )
  assert(
    unpaired.dropped.some((d) => d.what === 'tool_use without a matching tool_result'),
    '没有结果的 tool_use 被丢弃（Anthropic 要求成对）',
  )
  eq(unpaired.body.messages.map((m) => m.role), ['user'], '丢掉孤儿 tool_use 后不留空 assistant 消息')

  // --- malformed replayed arguments --------------------------------------
  const bad = toAnthropicRequest(
    {
      model: 'm',
      input: [
        { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'x' }] },
        { type: 'function_call', call_id: 'toolu_b', name: 'exec_command', arguments: '{"cmd":' },
        { type: 'function_call_output', call_id: 'toolu_b', output: 'ok' },
      ],
    },
    'claude-haiku-4-5',
  )
  eq((findBlock(bad.body.messages[1], 'tool_use') as Json).input, {}, '上一轮的非法 JSON 参数修成 {} 而不是让整轮死掉')

  // --- parallel_tool_calls is an INVERSE boolean upstream -----------------
  const serial = toAnthropicRequest(
    {
      model: 'm',
      parallel_tool_calls: false,
      tools: [{ type: 'function', name: 'f', parameters: { type: 'object' } }],
      input: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'x' }] }],
    },
    'claude-haiku-4-5',
  )
  eq(serial.body.tool_choice, { type: 'auto', disable_parallel_tool_use: true }, 'parallel_tool_calls:false → 反向布尔')

  // --- Responses Lite: tools ride inside input ---------------------------
  const liteReq = toAnthropicRequest(
    {
      model: 'm',
      instructions: '',
      input: [
        { type: 'additional_tools', role: 'developer', tools: [{ type: 'function', name: 'f', parameters: { type: 'object' } }] },
        { type: 'message', role: 'developer', content: [{ type: 'input_text', text: 'sys' }] },
        { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'x' }] },
      ],
    },
    'claude-haiku-4-5',
  )
  assert(liteReq.lite, 'Responses Lite 形状被识别')
  eq((liteReq.body.tools ?? []).map((t) => t.name), ['f'], 'Lite 形状下工具从 input 里取出来')
  eq(liteReq.body.system, 'sys', 'Lite 形状下 developer 消息成为 system')
  eq(liteReq.body.tool_choice, { type: 'auto', disable_parallel_tool_use: true }, 'Lite 强制串行工具调用')

  // --- thinking request shape differs by model family --------------------
  const adaptive = toAnthropicRequest(
    { model: 'm', reasoning: { summary: 'auto' }, input: [{ type: 'message', role: 'user', content: 'x' }] },
    'claude-opus-5',
    { thinking: true },
  )
  eq(adaptive.body.thinking, { type: 'adaptive', display: 'summarized' }, '新模型用 adaptive thinking（budget_tokens 会被 400）')
  const budgeted = toAnthropicRequest(
    { model: 'm', reasoning: { summary: 'auto' }, input: [{ type: 'message', role: 'user', content: 'x' }] },
    'claude-haiku-4-5',
    { thinking: true },
  )
  const thinking = budgeted.body.thinking as Json
  eq(thinking.type, 'enabled', '旧模型仍用固定预算的 thinking')
  assert(
    Number(thinking.budget_tokens) >= 1024 && Number(thinking.budget_tokens) < Number(budgeted.body.max_tokens),
    'budget_tokens ≥1024 且严格小于 max_tokens',
  )

  // --- system prompt cache breakpoint (opt-in) ---------------------------
  const big = 'x'.repeat(5000)
  const cached = toAnthropicRequest({ model: 'm', instructions: big, input: [] }, 'claude-haiku-4-5', {
    cacheSystem: true,
  })
  eq(
    (cached.body.system as Json[])[0]?.cache_control,
    { type: 'ephemeral' },
    '开了缓存开关且系统提示词够长时，system 带 cache_control 断点',
  )
  const uncached = toAnthropicRequest({ model: 'm', instructions: big, input: [] }, 'claude-haiku-4-5')
  assert(typeof uncached.body.system === 'string', '缓存开关默认关，system 是纯字符串')
}

// ===========================================================================
// [2] The reasoning blob codec
// ===========================================================================
function testBlobCodec() {
  console.log('\n[2] signature 信封编解码')

  const blob = { t: 'thinking' as const, g: 'ErUBCkYIBBgCKkC/sig+with/base64==', x: '先看看文件。\n再决定。' }
  const encoded = encodeThinkingBlob(blob)
  assert(encoded.startsWith('cma1.'), '信封带版本前缀')
  assert(!encoded.includes('/') && !encoded.includes('+'), 'base64url 编码，不会跟任何分隔符打架')
  eq(decodeThinkingBlob(encoded), blob, '往返无损（含换行与 base64 特殊字符的 signature）')

  eq(decodeThinkingBlob('gAAAAABm-some-real-openai-blob'), null, '别家的 encrypted_content 被识别为「不是我们的」')
  eq(decodeThinkingBlob(null), null, '空 encrypted_content 安全返回 null')
  eq(decodeThinkingBlob('cma1.!!!not-base64!!!'), null, '损坏的信封返回 null 而不是抛异常')
  eq(decodeThinkingBlob('cma1.' + Buffer.from('{"t":"other"}').toString('base64url')), null, '未知信封类型返回 null')
}

// ===========================================================================
// [3] The stream pump + the ordering contract
// ===========================================================================
interface SseEvent {
  type: string
  data: Json
}

function collect(): { events: ResponsesEvent[]; emitter: ResponsesEmitter } {
  const events: ResponsesEvent[] = []
  const emitter = new ResponsesEmitter((e) => events.push(e), 'resp_test')
  return { events, emitter }
}

async function* frames(list: Json[]): AsyncGenerator<Uint8Array> {
  const enc = new TextEncoder()
  for (const frame of list) yield enc.encode(`event: ${String(frame.type)}\ndata: ${JSON.stringify(frame)}\n\n`)
}

/** The frame chain a thinking + tool-calling Anthropic turn produces. */
function thinkingAndToolFrames(stopReason = 'tool_use'): Json[] {
  return [
    { type: 'message_start', message: { id: 'msg_01', model: 'claude-haiku-4-5', usage: { input_tokens: 100, cache_read_input_tokens: 900, cache_creation_input_tokens: 30, output_tokens: 1 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: '先看看文件，' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: '再决定怎么做。' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'ErUBCkYIBBgCKkC' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: '/sig+tail==' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: '好的' } },
    { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: '，我看一下。' } },
    { type: 'content_block_stop', index: 1 },
    { type: 'content_block_start', index: 2, content_block: { type: 'tool_use', id: 'toolu_abc', name: 'exec_command' } },
    { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '{"cmd":' } },
    { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '"ls"}' } },
    { type: 'content_block_stop', index: 2 },
    { type: 'message_delta', delta: { stop_reason: stopReason }, usage: { output_tokens: 42 } },
    { type: 'message_stop' },
  ]
}

async function testPump() {
  console.log('\n[3] 响应方向转译 + item 生命周期顺序契约')

  const { events, emitter } = collect()
  emitter.created('claude-haiku-4-5')
  const summary = await pumpAnthropicStream(frames(thinkingAndToolFrames()), emitter, 'resp_test')

  const types = events.map((e) => e.type)
  eq(types[0], 'response.created', '第一帧是 response.created')
  eq(types[types.length - 1], 'response.completed', '最后一帧是 response.completed')

  // THE contract: every delta sits between its item's added and done, and
  // output_index is monotonic and never reused.
  const open = new Map<string, number>()
  let violations = 0
  const indices: number[] = []
  events.forEach((e, i) => {
    if (e.type === 'response.output_item.added') {
      open.set(String((e.item as Json).id), i)
      indices.push(Number(e.output_index))
    }
    if (e.type === 'response.output_item.done') open.delete(String((e.item as Json).id))
    if (e.type.endsWith('.delta') && !open.has(String(e.item_id))) violations++
  })
  eq(violations, 0, '每个 delta 都落在自己 item 的 added…done 之间')
  eq(indices, [0, 1, 2], 'output_index 单调递增且不复用')
  eq(open.size, 0, 'completed 之前所有 item 都已关闭')
  const seqs = events.map((e) => e.sequence_number)
  assert(seqs.every((n, i) => n === i), 'sequence_number 连续')

  const doneItems = events
    .filter((e) => e.type === 'response.output_item.done')
    .map((e) => (e.item as Json).type)
  eq(doneItems, ['reasoning', 'message', 'function_call'], 'content_block_start/stop → output_item.added/done，块顺序原样保留')

  // FINDINGS §3.5 predicted this; here it is actually happening.
  const toolAdded = events.find(
    (e) => e.type === 'response.output_item.added' && (e.item as Json).type === 'function_call',
  )!
  const toolDone = events.find(
    (e) => e.type === 'response.output_item.done' && (e.item as Json).type === 'function_call',
  )!
  eq((toolAdded.item as Json).arguments, '', 'tool_use 在 content_block_start 就开了 item（参数还没到）')
  eq((toolDone.item as Json).arguments, '{"cmd":"ls"}', '分片的 input_json_delta 在 content_block_stop 拼回完整 JSON')
  eq((toolDone.item as Json).call_id, 'toolu_abc', 'Anthropic 的 tool_use id 原样成为 call_id')

  eq(summary.text, '好的，我看一下。', '正文被拼全')
  eq(summary.reasoning, '先看看文件，再决定怎么做。', 'thinking 文本被拼全')
  eq(summary.stopReason, 'tool_use', 'stop_reason 被记录')
  eq(summary.truncated, false, 'tool_use 不算截断')
  eq(summary.droppedDeltas, 0, '没有被丢弃的乱序 delta')

  // usage: Anthropic's input_tokens EXCLUDES cache; Responses' includes it.
  const usage = (events[events.length - 1]!.response as Json).usage as Json
  eq(usage.input_tokens, 1030, 'input_tokens = 新增 + 缓存读 + 缓存写（Anthropic 的 input_tokens 不含缓存）')
  eq((usage.input_tokens_details as Json).cached_tokens, 900, 'cache_read_input_tokens → cached_tokens')
  eq((usage.input_tokens_details as Json).cache_write_tokens, 30, 'cache_creation_input_tokens → cache_write_tokens')
  eq(usage.output_tokens, 42, 'message_delta 的 output_tokens 覆盖 message_start 的占位值')
  eq(usage.total_tokens, 1072, 'total_tokens 要自己加（Anthropic 不给）')
  eq(
    mapAnthropicUsage({ input_tokens: 5 }),
    {
      input_tokens: 5,
      input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 },
      output_tokens: 0,
      output_tokens_details: { reasoning_tokens: 0 },
      total_tokens: 5,
    },
    'usage 缺字段时补 0，不产生 NaN',
  )

  // --- out-of-order protection -------------------------------------------
  const stray = collect()
  stray.emitter.created('m')
  const strayOut = await pumpAnthropicStream(
    frames([
      { type: 'message_start', message: { model: 'm', usage: {} } },
      // A delta for an index that was never started: in the DeepSeek path this
      // is the frame that panics a debug-build app-server. It must die HERE.
      { type: 'content_block_delta', index: 7, delta: { type: 'text_delta', text: 'ghost' } },
      { type: 'content_block_stop', index: 7 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 1 } },
      { type: 'message_stop' },
    ]),
    stray.emitter,
    'resp_stray',
  )
  eq(strayOut.text, '', '没有 content_block_start 的 delta 不产生正文')
  assert(
    !stray.events.some((e) => e.type.endsWith('.delta')),
    'ghost delta 一帧都没转发给 harness',
  )

  // --- unknown block types are ignored, not mistaken for violations -------
  const unknown = collect()
  unknown.emitter.created('m')
  await pumpAnthropicStream(
    frames([
      { type: 'message_start', message: { model: 'm', usage: {} } },
      { type: 'content_block_start', index: 0, content_block: { type: 'server_tool_use', id: 'srv_1', name: 'web_search' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"q":"x"}' } },
      { type: 'content_block_stop', index: 0 },
      { type: 'ping' },
      { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: '结果如下' } },
      { type: 'content_block_stop', index: 1 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 3 } },
      { type: 'message_stop' },
    ]),
    unknown.emitter,
    'resp_unknown',
  )
  const unknownAdded = unknown.events.filter((e) => e.type === 'response.output_item.added')
  eq(unknownAdded.length, 1, '没有对应物的块（server_tool_use）不开 item')
  eq(unknownAdded.map((e) => Number(e.output_index)), [0], '跳过一个块之后 output_index 依然从 0 开始且连续')

  // --- truncation by our invented max_tokens ------------------------------
  const cut = collect()
  cut.emitter.created('m')
  const cutOut = await pumpAnthropicStream(
    frames([
      { type: 'message_start', message: { model: 'm', usage: { input_tokens: 10 } } },
      { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'toolu_cut', name: 'f' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"path":"/very/lo' } },
      { type: 'message_delta', delta: { stop_reason: 'max_tokens' }, usage: { output_tokens: 32000 } },
      { type: 'message_stop' },
    ]),
    cut.emitter,
    'resp_cut',
  )
  assert(cutOut.truncated, 'stop_reason=max_tokens 被识别为截断')
  eq(cutOut.malformedToolArgs.length, 1, '被截断的工具参数被记为畸形而不是原样送进 harness')
  const cutDone = cut.events.find((e) => e.type === 'response.output_item.done')!
  eq((cutDone.item as Json).arguments, '{}', '截断的参数修成 {}，模型能读懂的失败好过读不懂的')
  assert(
    cut.events[cut.events.length - 1]!.type === 'response.completed',
    '流被截断时 item 仍被关闭并正常收尾（不留悬挂 item 给下一轮）',
  )

  const halfSentence = collect()
  halfSentence.emitter.created('m')
  await pumpAnthropicStream(
    frames([
      { type: 'message_start', message: { model: 'm', usage: {} } },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '结论是这份表格里' } },
      { type: 'message_delta', delta: { stop_reason: 'max_tokens' }, usage: { output_tokens: 8192 } },
      { type: 'message_stop' },
    ]),
    halfSentence.emitter,
    'resp_half',
  )
  const halfDone = halfSentence.events.find((e) => e.type === 'response.output_item.done')!
  eq(
    (halfDone.item as Json).status,
    'incomplete',
    '被截断的正文标成 incomplete —— 半句话不能当成模型写完的答复',
  )

  // --- a mid-stream error frame ------------------------------------------
  const errored = collect()
  errored.emitter.created('m')
  const errOut = await pumpAnthropicStream(
    frames([
      { type: 'message_start', message: { model: 'm', usage: {} } },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '开始' } },
      { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } },
    ]),
    errored.emitter,
    'resp_err',
  )
  eq(errOut.streamError?.code, 'server_is_overloaded', '流中途的 overloaded_error 被映射成 harness 认得的过载码')
  const last = errored.events[errored.events.length - 1]!
  eq(last.type, 'response.failed', '流内错误以 response.failed 收尾')
  const stillOpen = errored.events.filter((e) => e.type === 'response.output_item.done')
  eq(stillOpen.length, 1, '失败前把开着的 item 关掉')

  // --- B1's lossy boundary does NOT exist in this dialect -----------------
  //
  // The chat/completions pump drops `reasoning_content` that arrives after
  // `content` has started: one message item and one reasoning item per
  // response, and output_index cannot be reused, so an interleaved reopen is
  // impossible and the delta has to be thrown away. Anthropic's block model
  // does not have that shape — every block carries its own index with an
  // explicit start and stop, so thinking AFTER text is just the next item.
  const interleaved = collect()
  interleaved.emitter.created('m')
  const interOut = await pumpAnthropicStream(
    frames([
      { type: 'message_start', message: { model: 'm', usage: {} } },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '我先说一句。' } },
      { type: 'content_block_stop', index: 0 },
      // Thinking arriving AFTER text — the exact interleaving the DeepSeek
      // adapter has to discard.
      { type: 'content_block_start', index: 1, content_block: { type: 'thinking', thinking: '' } },
      { type: 'content_block_delta', index: 1, delta: { type: 'thinking_delta', thinking: '等等，再想想。' } },
      { type: 'content_block_delta', index: 1, delta: { type: 'signature_delta', signature: 'sig2' } },
      { type: 'content_block_stop', index: 1 },
      { type: 'content_block_start', index: 2, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 2, delta: { type: 'text_delta', text: '结论是这样。' } },
      { type: 'content_block_stop', index: 2 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 9 } },
      { type: 'message_stop' },
    ]),
    interleaved.emitter,
    'resp_inter',
  )
  eq(interOut.droppedDeltas, 0, '正文之后再来的 thinking 一个 delta 都没被丢（B1 在 DeepSeek 上的有损边界这里不存在）')
  eq(interOut.reasoning, '等等，再想想。', '交错的 thinking 文本完整保留')
  eq(
    interleaved.events.filter((e) => e.type === 'response.output_item.done').map((e) => (e.item as Json).type),
    ['message', 'reasoning', 'message'],
    'text → thinking → text 各自成 item，顺序原样保留',
  )
  eq(
    interleaved.events.filter((e) => e.type === 'response.output_item.added').map((e) => Number(e.output_index)),
    [0, 1, 2],
    '交错时 output_index 依然单调递增且不复用',
  )

  // --- parallel tool_use blocks ------------------------------------------
  const parallel = collect()
  parallel.emitter.created('m')
  await pumpAnthropicStream(
    frames([
      { type: 'message_start', message: { model: 'm', usage: {} } },
      { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'toolu_p1', name: 'f' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"a":1}' } },
      { type: 'content_block_stop', index: 0 },
      { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'toolu_p2', name: 'g' } },
      { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"b":2}' } },
      { type: 'content_block_stop', index: 1 },
      { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 5 } },
      { type: 'message_stop' },
    ]),
    parallel.emitter,
    'resp_par',
  )
  const calls = parallel.events
    .filter((e) => e.type === 'response.output_item.done')
    .map((e) => [(e.item as Json).call_id, (e.item as Json).arguments])
  eq(calls, [['toolu_p1', '{"a":1}'], ['toolu_p2', '{"b":2}']], '并行工具调用各自成 item，参数不串味')
}

// ===========================================================================
// [4] THE ROUND TRIP — thinking + signature survive a full turn
// ===========================================================================
//
// This is the test the whole Anthropic line hangs on. It runs the response
// direction, takes the `reasoning` item the harness would have stored, replays
// it through JSON exactly as codex-core does between turns, and feeds it back
// into the request direction. The thinking text and the signature must come out
// byte-identical, because Anthropic validates the signature and rejects a
// modified block.
// ===========================================================================
async function testThinkingRoundTrip() {
  console.log('\n[4] thinking / signature 往返（本任务的核心交付）')

  const { events, emitter } = collect()
  emitter.created('claude-haiku-4-5')
  await pumpAnthropicStream(frames(thinkingAndToolFrames()), emitter, 'resp_rt')

  const reasoningItem = events.find(
    (e) => e.type === 'response.output_item.done' && (e.item as Json).type === 'reasoning',
  )!.item as Json
  const callItem = events.find(
    (e) => e.type === 'response.output_item.done' && (e.item as Json).type === 'function_call',
  )!.item as Json

  // What the harness actually stores and replays.
  eq(
    (reasoningItem.content as Json[])[0],
    { type: 'reasoning_text', text: '先看看文件，再决定怎么做。' },
    'reasoning item 带 reasoning_text —— codex 的 should_serialize_reasoning_content 才会把 content 序列化回来',
  )
  assert(
    typeof reasoningItem.encrypted_content === 'string' &&
      (reasoningItem.encrypted_content as string).startsWith('cma1.'),
    'signature 被塞进 encrypted_content（codex 对非 OpenAI 供应商唯一不清空的字段）',
  )

  // Turn 2: the harness replays the reasoning item and the call, plus a result.
  const nextRequest = toAnthropicRequest(
    {
      model: 'bridge-test-model',
      instructions: 'SYSTEM',
      input: [
        { type: 'message', role: 'developer', content: [{ type: 'input_text', text: 'dev' }] },
        { type: 'message', role: 'user', content: [{ type: 'input_text', text: '看看有什么文件' }] },
        replayThroughHarness(reasoningItem),
        replayThroughHarness(callItem),
        { type: 'function_call_output', call_id: 'toolu_abc', output: 'a.txt\nb.txt' },
      ],
    },
    'claude-haiku-4-5',
    { thinking: true },
  )

  eq(
    nextRequest.body.messages.map((m) => m.role),
    ['user', 'assistant', 'user'],
    '第二轮：user → assistant(thinking+tool_use) → user(tool_result)',
  )
  eq(blocksOf(nextRequest.body.messages[1]), ['thinking', 'tool_use'], 'thinking 块排在 assistant 消息的最前面（Anthropic 硬性要求）')

  const thinkingBlock = findBlock(nextRequest.body.messages[1], 'thinking') as Json
  eq(thinkingBlock.thinking, '先看看文件，再决定怎么做。', 'thinking 正文逐字回灌')
  eq(thinkingBlock.signature, 'ErUBCkYIBBgCKkC/sig+tail==', 'signature 逐字回灌 —— 这条通了，Anthropic 线才敢开 thinking')
  assert(
    !JSON.stringify(nextRequest.body).includes('cma1.'),
    '我们的信封只活在 harness 侧，不会漏进发给 Anthropic 的请求体',
  )

  // --- redacted_thinking round-trips too ---------------------------------
  const red = collect()
  red.emitter.created('m')
  await pumpAnthropicStream(
    frames([
      { type: 'message_start', message: { model: 'm', usage: {} } },
      { type: 'content_block_start', index: 0, content_block: { type: 'redacted_thinking', data: 'EroBQ29tcGxldGU=' } },
      { type: 'content_block_stop', index: 0 },
      { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: '好' } },
      { type: 'content_block_stop', index: 1 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 1 } },
      { type: 'message_stop' },
    ]),
    red.emitter,
    'resp_red',
  )
  const redItem = red.events.find(
    (e) => e.type === 'response.output_item.done' && (e.item as Json).type === 'reasoning',
  )!.item as Json
  const redBack = toAnthropicRequest(
    {
      model: 'm',
      input: [
        { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'x' }] },
        replayThroughHarness(redItem),
        { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '好' }] },
      ],
    },
    'claude-haiku-4-5',
    { thinking: true },
  )
  eq(blocksOf(redBack.body.messages[1]), ['redacted_thinking', 'text'], 'redacted_thinking 也能往返，且排在最前')
  eq((findBlock(redBack.body.messages[1], 'redacted_thinking') as Json).data, 'EroBQ29tcGxldGU=', 'redacted 的不透明 data 逐字回灌')

  // --- SAFE DISCARD 1: reasoning older than the last user turn -----------
  const stale = toAnthropicRequest(
    {
      model: 'm',
      input: [
        { type: 'message', role: 'user', content: [{ type: 'input_text', text: '第一件事' }] },
        replayThroughHarness(reasoningItem),
        { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '做完了' }] },
        // A NEW user turn: everything above is now a previous turn, and
        // Anthropic strips those thinking blocks server-side anyway.
        { type: 'message', role: 'user', content: [{ type: 'input_text', text: '再来一件' }] },
      ],
    },
    'claude-haiku-4-5',
    { thinking: true },
  )
  eq(blocksOf(stale.body.messages[1]), ['text'], '上一轮的 thinking 被丢掉（Anthropic 本来就会剥掉它）')
  assert(
    stale.dropped.some((d) => d.what.includes('before the last user turn')),
    '丢弃被记录，并说明理由是「Anthropic 本来就会剥掉」',
  )

  // --- SAFE DISCARD 2: an assistant turn that is nothing but thinking ----
  const lonely = toAnthropicRequest(
    {
      model: 'm',
      input: [
        { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'x' }] },
        replayThroughHarness(reasoningItem),
      ],
    },
    'claude-haiku-4-5',
    { thinking: true },
  )
  eq(lonely.body.messages.map((m) => m.role), ['user'], '只剩 thinking 的 assistant 轮被整条丢掉（没有要签名的东西了）')
  assert(
    lonely.dropped.some((d) => d.what.includes('only thinking blocks')),
    '这条丢弃也被记录',
  )

  // --- THE DANGEROUS CASE: a foreign blob inside the live tool loop ------
  const foreign = toAnthropicRequest(
    {
      model: 'm',
      input: [
        { type: 'message', role: 'user', content: [{ type: 'input_text', text: '看看有什么文件' }] },
        // What a room that switched from OpenAI to Anthropic mid-thread has in
        // its history: a real OpenAI blob we can neither read nor re-sign.
        { type: 'reasoning', id: 'rs_old', summary: [], content: [], encrypted_content: 'gAAAAABmOPENAI' },
        replayThroughHarness(callItem),
        { type: 'function_call_output', call_id: 'toolu_abc', output: 'a.txt' },
      ],
    },
    'claude-haiku-4-5',
    { thinking: true },
  )
  eq(blocksOf(foreign.body.messages[1]), ['tool_use'], '认不出的 signature 信封 → 丢掉 thinking 块，绝不伪造签名')
  assert(
    foreign.dropped.some((d) => d.what.includes('no Crewmind signature envelope')),
    '这是有损边界，必须记成一条明确的 dropped 而不是静默',
  )
}

// ===========================================================================
// [5] Error mapping — the codes decide retry-or-not
// ===========================================================================
function testErrorMapping() {
  console.log('\n[5] 错误映射')

  eq(anthropicErrorCode(429, '{"error":{"type":"rate_limit_error"}}'), 'rate_limit_exceeded', '429 → 限流（harness 会退避重试）')
  eq(anthropicErrorCode(529, '{"error":{"type":"overloaded_error"}}'), 'server_is_overloaded', '529 → 过载（harness 有专门的分支，不必冒充限流）')
  eq(
    anthropicErrorCode(400, '{"error":{"type":"invalid_request_error","message":"prompt is too long: 250000 tokens > 200000 maximum"}}'),
    'context_length_exceeded',
    '400 + prompt is too long → 上下文超限（harness 去压缩历史）',
  )
  eq(
    anthropicErrorCode(400, '{"error":{"type":"invalid_request_error","message":"messages.1: unexpected role"}}'),
    'invalid_prompt',
    '400 的普通请求错误 → 不可重试（B1 的教训：看响应体，别把所有 400 都当上下文超限）',
  )
  eq(
    anthropicErrorCode(400, '{"error":{"message":"Your credit balance is too low to access the API"}}'),
    'insufficient_quota',
    '余额不足 → 配额分支，而不是「请求写错了」',
  )
  eq(anthropicErrorCode(401, '{"error":{"type":"authentication_error"}}'), 'invalid_prompt', '401 → 不可重试（未知码会被 harness 无限重试）')
  eq(anthropicErrorCode(404, '{"error":{"type":"not_found_error","message":"model: claude-nope"}}'), 'invalid_prompt', '模型名写错 → 不可重试')
  eq(anthropicErrorCode(413, ''), 'context_length_exceeded', '413 请求过大 → 上下文超限')
  eq(anthropicErrorCode(500, '{"error":{"type":"api_error"}}'), 'server_error', '500 → 未知码，落到 harness 的可重试分支')
  eq(anthropicErrorTypeToCode('overloaded_error'), 'server_is_overloaded', '流内 error 帧的 type 也能映射')
  eq(anthropicErrorTypeToCode('something_new'), 'server_error', '没见过的错误类型走可重试，而不是假装知道')
}

// ===========================================================================
// [6] The bridge, over real loopback HTTP, against a mock Anthropic endpoint
// ===========================================================================
function parseSse(text: string): SseEvent[] {
  const out: SseEvent[] = []
  for (const block of text.split('\n\n')) {
    const line = block.split('\n').find((l) => l.startsWith('data:'))
    if (!line) continue
    const data = JSON.parse(line.slice(5).trim()) as Json
    out.push({ type: String(data.type), data })
  }
  return out
}

async function testBridgeAnthropic() {
  console.log('\n[6] bridge 走 Anthropic 方言（真实 loopback HTTP + mock 上游）')

  const seen: { url: string; headers: Record<string, string>; body: Json }[] = []
  const mock: typeof fetch = (async (url: string, init: RequestInit) => {
    seen.push({
      url: String(url),
      headers: init.headers as Record<string, string>,
      body: JSON.parse(String(init.body)) as Json,
    })
    return { ok: true, status: 200, body: frames(thinkingAndToolFrames()) } as unknown as Response
  }) as unknown as typeof fetch

  const bridge = await startBridge({ fetchImpl: mock })
  // Empty base URL: the documented way to say "Anthropic's own endpoint".
  bridge.register('t1', { baseUrl: '', apiKey: 'sk-ant-not-a-real-key-0000', model: 'claude-haiku-4-5', dialect: 'anthropic' })

  const stats: Json[] = []
  const post = () =>
    fetch(`${bridge.url}/responses`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${bridge.token}`, 'thread-id': 't1' },
      body: JSON.stringify({
        model: 'bridge-test-model',
        instructions: 'sys',
        input: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: '看看文件' }] }],
        tools: [{ type: 'function', name: 'exec_command', parameters: { type: 'object' } }],
      }),
    })

  const events = parseSse(await (await post()).text())
  void stats

  eq(seen[0]!.url, 'https://api.anthropic.com/v1/messages', '空 baseUrl 落到官方端点，且路径是 /v1/messages 而不是 /chat/completions')
  eq(seen[0]!.headers['x-api-key'], 'sk-ant-not-a-real-key-0000', '密钥走 x-api-key')
  eq(seen[0]!.headers['anthropic-version'], ANTHROPIC_VERSION, 'anthropic-version 必发')
  assert(seen[0]!.headers.authorization === undefined, '不发 Authorization: Bearer —— 那是 OAuth 令牌的位置，用它送 API key 会 401')
  eq(seen[0]!.body.max_tokens, 32_000, '请求体带上必填的 max_tokens')
  assert(seen[0]!.body.system === 'sys', 'instructions 变成顶层 system')

  const types = events.map((e) => e.type)
  eq(types[0], 'response.created', '第一帧是 response.created')
  eq(types[types.length - 1], 'response.completed', '最后一帧是 response.completed')
  eq(
    events.filter((e) => e.type === 'response.output_item.done').map((e) => (e.data.item as Json).type),
    ['reasoning', 'message', 'function_call'],
    '整条帧链穿过真实 HTTP 之后仍然完整',
  )
  await bridge.close()

  // --- an upstream error must not carry the credential out ---------------
  const leaky = await startBridge({
    fetchImpl: (async () =>
      ({
        ok: false,
        status: 401,
        text: async () =>
          '{"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key: sk-ant-leaked-abcdefghijklmnop"}}',
      }) as unknown as Response) as unknown as typeof fetch,
  })
  leaky.register('t2', { baseUrl: '', apiKey: 'sk-ant-leaked-abcdefghijklmnop', model: 'claude-haiku-4-5', dialect: 'anthropic' })
  const errorEvents = parseSse(
    await (
      await fetch(`${leaky.url}/responses`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${leaky.token}`, 'thread-id': 't2' },
        body: JSON.stringify({ model: 'x', input: [] }),
      })
    ).text(),
  )
  const failure = errorEvents.find((e) => e.type === 'response.failed')!
  const err = (failure.data.response as Json).error as Record<string, string>
  eq(err.code, 'invalid_prompt', '401 映射成不可重试的码（未知码会让 harness 无限重试一个永远不会成功的请求）')
  assert(!JSON.stringify(errorEvents).includes('sk-ant-leaked-abcdefghijklmnop'), '上游回显的密钥被 redact 掉')
  await leaky.close()
}

// ===========================================================================
// [7] Routing
// ===========================================================================
function testRouting() {
  console.log('\n[7] 路由判定')

  eq(harnessDialect('anthropic', ''), 'anthropic', 'wire=anthropic + 空 baseUrl（=官方端点）走 Anthropic 适配器')
  eq(harnessDialect('anthropic', 'https://api.anthropic.com'), 'anthropic', 'api.anthropic.com 走 Anthropic 适配器')
  eq(harnessDialect('openai', 'https://api.deepseek.com/v1'), 'chat', 'DeepSeek 仍走 chat/completions 适配器')
  eq(harnessDialect('anthropic', 'https://api.z.ai/api/anthropic'), undefined, 'Anthropic 兼容中转站不自动接管（没实跑过，宁可不接）')
  eq(harnessDialect('openai', 'https://api.moonshot.cn/v1'), undefined, 'Moonshot 认得出但不路由（FINDINGS §5 还欠它 0.5–1 人日验证）')
  eq(harnessDialect('openai', 'https://api.openai.com/v1'), undefined, 'OpenAI 自己不进 harness 桥接')
  eq(harnessDialect(undefined, 'https://api.deepseek.com/v1'), undefined, '没有 wire 的供应商不路由')

  eq(chatVendorOf('https://api.moonshot.ai/v1'), 'moonshot', 'Moonshot 的两个域名都认')
  eq(chatVendorOf('https://open.bigmodel.cn/api/paas/v4'), 'zhipu', 'GLM 认得出')
  eq(chatVendorOf('https://openrouter.ai/api/v1'), 'openrouter', 'OpenRouter 认得出')
  eq(chatVendorOf('https://example.com/v1'), undefined, '没见过的域名返回 undefined')

  assert(isAnthropicEndpoint(''), '空 baseUrl 算 Anthropic 官方端点')
  assert(!isAnthropicEndpoint('https://anthropic.com.evil.test'), '域名后缀匹配不能被 anthropic.com.evil.test 骗过去')
}

async function main() {
  testRequestTranslation()
  testBlobCodec()
  await testPump()
  await testThinkingRoundTrip()
  testErrorMapping()
  await testBridgeAnthropic()
  testRouting()

  console.log(`\n${passed} passed, ${failed} failed`)
  process.exit(failed === 0 ? 0 : 1)
}

void main()
