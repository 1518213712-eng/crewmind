/*
 * Unit tests for the Codex harness bridge — B1.
 *
 * Run:  npx tsx apps/server/src/harness/harness.test.ts   (from the repo root)
 *
 * NOTHING here talks to a real model, a real app-server or a real vendor:
 *   - the chat/completions upstream is a mock `fetch` (evolved from the
 *     prototype's mock upstream, experiments/codex-bridge/proxy/bridge.mjs),
 *   - the app-server is a fake JSON-RPC client that replays the frame chain
 *     captured in experiments/codex-bridge/capture/mock-full.rpc.jsonl.
 *
 * The two things most worth testing are the two that fail SILENTLY in
 * production: the Responses item-lifecycle ordering contract (a violation is a
 * hang, not an error — FINDINGS §4.1), and credential leakage through an
 * upstream error body.
 */

process.env.CREWMIND_RUNTIME = 'claude'

import { createHarnessRuntime } from '../agent/runtimes/harness'
import type { AppServerClient, NotificationHandler, ServerRequestHandler } from './appServer'
import { startBridge, upstreamErrorCode } from './bridge'
import { diffStatOf, mapThreadItem } from './items'
import { ResponsesEmitter, toChatRequest, type ResponsesEvent } from './translate'
import type { ApprovalDecision } from '../../../../packages/shared/src/protocol'
import type { RuntimeWorkItem } from '../agent/runtimes/types'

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

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

// ===========================================================================
// [1] Request translation: Responses -> chat/completions
// ===========================================================================
function testRequestTranslation() {
  console.log('\n[1] 请求方向转译（Responses → chat/completions）')

  const req = {
    model: 'bridge-test-model',
    instructions: 'SYSTEM PROMPT',
    input: [
      { type: 'message', role: 'developer', content: [{ type: 'input_text', text: 'dev note' }] },
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: '你好' }] },
      { type: 'reasoning', id: 'rs_1', encrypted_content: 'blob', summary: [] },
      { type: 'function_call', call_id: 'c1', name: 'exec_command', arguments: '{"cmd":"ls"}' },
      { type: 'function_call', call_id: 'c2', name: 'exec_command', arguments: '{"cmd":"pwd"}' },
      { type: 'function_call_output', call_id: 'c1', output: 'a.txt' },
      { type: 'message', role: 'user', content: [{ type: 'input_image', image_url: 'x' }] },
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

  const { body, dropped, lite, instructionsBytes } = toChatRequest(req, 'deepseek-v4-flash')
  eq(body.model, 'deepseek-v4-flash', 'model 被房间的模型覆盖')
  eq(instructionsBytes, Buffer.byteLength('SYSTEM PROMPT'), 'instructions 字节数被记录')
  assert(lite === false, '非 Responses Lite 形状')
  eq(
    body.messages.map((m) => m.role),
    ['system', 'user', 'assistant', 'tool', 'user'],
    'instructions 与 developer 并成一条 system，其余角色逐一对应',
  )
  eq(body.messages[0]!.content, 'SYSTEM PROMPT\n\ndev note', 'developer 角色降级成 system 并与 instructions 合并')
  eq(body.messages[1], { role: 'user', content: '你好' }, 'user 消息一一对应')
  assert(
    body.messages[2]!.role === 'assistant' && body.messages[2]!.tool_calls?.length === 2,
    '连续两个 function_call 合并进同一条 assistant 消息',
  )
  eq(body.messages[3], { role: 'tool', tool_call_id: 'c1', content: 'a.txt' }, 'function_call_output → tool 消息')

  // The preamble + tool call case: the harness replays the agent's 「收到」
  // sentence as its own `message` item right before the `function_call`. They
  // must land in ONE assistant message — two consecutive assistant turns is a
  // hard 400 on DeepSeek, and only on the SECOND request of a turn.
  const withPreamble = toChatRequest(
    {
      model: 'm',
      instructions: 'sys',
      input: [
        { type: 'message', role: 'developer', content: [{ type: 'input_text', text: 'dev' }] },
        { type: 'message', role: 'user', content: [{ type: 'input_text', text: '干活' }] },
        { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '收到，我看一下。' }] },
        { type: 'function_call', call_id: 'c9', name: 'exec_command', arguments: '{}' },
        { type: 'function_call_output', call_id: 'c9', output: 'done' },
      ],
    },
    'deepseek-v4-flash',
  ).body
  eq(withPreamble.messages.map((m) => m.role), ['system', 'user', 'assistant', 'tool'], '开场白与工具调用合并成一条 assistant 消息，且相邻 system 合并')
  eq(withPreamble.messages[2]!.content, '收到，我看一下。', '合并后 assistant 的正文保留')
  eq(withPreamble.messages[2]!.tool_calls?.length, 1, '合并后 assistant 带 tool_calls')
  assert(
    (withPreamble.messages[0]!.content ?? '').includes('sys') && (withPreamble.messages[0]!.content ?? '').includes('dev'),
    'instructions 与 developer 消息并成同一条 system',
  )

  // An orphan tool result (no matching announced call) is dropped, not sent.
  const orphan = toChatRequest(
    { model: 'm', input: [{ type: 'function_call_output', call_id: 'nope', output: 'x' }] },
    'deepseek-v4-flash',
  ).body
  eq(orphan.messages.length, 0, '没有对应调用的 tool 结果被丢弃（否则上游必 400）')
  assert(
    typeof body.messages[4]!.content === 'string' && body.messages[4]!.content!.includes('图片已省略'),
    '图片降级成可见占位文本而不是消失',
  )
  assert(
    dropped.some((d) => d.what === 'reasoning item'),
    'reasoning item 被丢弃并记录（DeepSeek 明确要求不要回灌）',
  )

  const names = (body.tools ?? []).map((t) => t.function.name)
  eq(
    names,
    ['exec_command', 'multi_agent_v1__spawn_agent', 'multi_agent_v1__wait_agent', 'freeform'],
    'namespace 压平、custom 降级、web_search 剥掉',
  )
  const freeform = body.tools!.find((t) => t.function.name === 'freeform')!
  eq(
    (freeform.function.parameters as Record<string, unknown>).required,
    ['input'],
    'freeform 工具降级成单 string 参数',
  )

  // Responses Lite (FINDINGS §3.4): tools ride inside `input`.
  const liteReq = {
    model: 'm',
    instructions: '',
    input: [
      { type: 'additional_tools', role: 'developer', tools: [{ type: 'function', name: 'only_tool' }] },
      { type: 'message', role: 'developer', content: [{ type: 'input_text', text: 'sys' }] },
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'hi' }] },
    ],
  }
  const liteOut = toChatRequest(liteReq, 'deepseek-v4-flash')
  assert(liteOut.lite, 'Responses Lite 形状被识别')
  eq(liteOut.body.tools?.map((t) => t.function.name), ['only_tool'], 'Lite 形状里的工具被取出来')
  eq(liteOut.body.parallel_tool_calls, false, 'Lite 强制 parallel_tool_calls=false')
}

// ===========================================================================
// [2] The ordering contract (FINDINGS §4.1) — the one that hangs the harness
// ===========================================================================
function testOrderingContract() {
  console.log('\n[2] item 生命周期顺序契约')
  const events: ResponsesEvent[] = []
  const em = new ResponsesEmitter((e) => events.push(e), 'resp_test')

  em.created('m')
  // A delta whose item was never opened: this is the exact frame that panics a
  // debug-build app-server and hangs the turn forever. It must die HERE.
  assert(em.textDelta('never_opened', 'x') === false, '未 added 的 item 上的 delta 被拒绝')
  eq(em.droppedDeltas, 1, '被丢弃的 delta 被计数')

  const i0 = em.itemAdded({ type: 'reasoning', id: 'rs_1' })
  const i1Delta = em.reasoningDelta('rs_1', 'thinking')
  assert(i1Delta, 'added 之后的 delta 被放行')
  em.itemDone({ type: 'reasoning', id: 'rs_1', content: [] })
  const i1 = em.itemAdded({ type: 'message', id: 'msg_1' })
  eq([i0, i1], [0, 1], 'output_index 单调递增且不复用')
  assert(em.textDelta('rs_1', 'late') === false, '已 done 的 item 上的迟到 delta 被拒绝')

  // An item left open at the end is closed for us — never leaked into the next turn.
  em.completed({ prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 })
  const types = events.map((e) => e.type)
  const lastDone = types.lastIndexOf('response.output_item.done')
  assert(lastDone < types.length - 1 && types[types.length - 1] === 'response.completed', 'completed 之前所有 item 都已关闭')
  const seqs = events.map((e) => e.sequence_number)
  assert(
    seqs.every((n, index) => n === index),
    'sequence_number 连续',
  )
  const usage = (events[events.length - 1]!.response as Record<string, unknown>).usage as Record<string, number>
  eq(usage.input_tokens, 10, 'usage 字段名被翻译（prompt_tokens → input_tokens）')
}

// ===========================================================================
// [3] The bridge, over real loopback HTTP, against a mock upstream
// ===========================================================================
interface SseEvent {
  type: string
  data: Record<string, unknown>
}

function parseSse(text: string): SseEvent[] {
  const out: SseEvent[] = []
  for (const block of text.split('\n\n')) {
    const line = block.split('\n').find((l) => l.startsWith('data:'))
    if (!line) continue
    const data = JSON.parse(line.slice(5).trim()) as Record<string, unknown>
    out.push({ type: String(data.type), data })
  }
  return out
}

function mockUpstream(frames: Record<string, unknown>[]): typeof fetch {
  return (async () => {
    async function* body() {
      const enc = new TextEncoder()
      for (const frame of frames) yield enc.encode(`data: ${JSON.stringify(frame)}\n\n`)
      yield enc.encode('data: [DONE]\n\n')
    }
    return { ok: true, status: 200, body: body() } as unknown as Response
  }) as unknown as typeof fetch
}

async function testBridge() {
  console.log('\n[3] bridge（真实 loopback HTTP + mock 上游）')

  const chunk = (delta: Record<string, unknown>, finish: string | null = null, usage?: unknown) => ({
    id: 'chatcmpl-mock',
    object: 'chat.completion.chunk',
    model: 'deepseek-v4-flash',
    choices: [{ index: 0, delta, finish_reason: finish }],
    ...(usage ? { usage } : {}),
  })

  const bridge = await startBridge({
    fetchImpl: mockUpstream([
      chunk({ role: 'assistant', reasoning_content: '先看看文件。' }),
      chunk({ content: '好的' }),
      chunk({ content: '，我看一下。' }),
      chunk({ tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'exec_command', arguments: '{"cmd":' } }] }),
      chunk({ tool_calls: [{ index: 0, function: { arguments: '"ls"}' } }] }),
      chunk({}, 'tool_calls', {
        prompt_tokens: 1000,
        prompt_cache_hit_tokens: 900,
        completion_tokens: 20,
        total_tokens: 1020,
      }),
    ]),
  })

  const post = (threadId: string) =>
    fetch(`${bridge.url}/responses`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${bridge.token}`,
        'thread-id': threadId,
      },
      body: JSON.stringify({ model: 'x', instructions: 'sys', input: [], tools: [] }),
    })

  // A thread nobody registered must NOT fall through to some ambient key.
  const refused = parseSse(await (await post('unknown-thread')).text())
  eq(refused.map((e) => e.type), ['response.created', 'response.failed'], '未登记的会话被拒绝而不是借用别人的凭据')

  bridge.register('t1', { baseUrl: 'https://api.deepseek.com/v1', apiKey: 'sk-not-a-real-key-000000000000', model: 'deepseek-v4-flash' })
  const events = parseSse(await (await post('t1')).text())
  const types = events.map((e) => e.type)
  eq(types[0], 'response.created', '第一帧是 response.created')
  eq(types[types.length - 1], 'response.completed', '最后一帧是 response.completed')

  // THE contract: every delta sits between its item's added and done.
  const openAt = new Map<string, number>()
  let violations = 0
  events.forEach((e, index) => {
    if (e.type === 'response.output_item.added') openAt.set(String((e.data.item as Record<string, unknown>).id), index)
    if (e.type === 'response.output_item.done') openAt.delete(String((e.data.item as Record<string, unknown>).id))
    if (e.type.endsWith('.delta') && !openAt.has(String(e.data.item_id))) violations++
  })
  eq(violations, 0, '每个 delta 都落在自己 item 的 added…done 之间')

  const doneItems = events
    .filter((e) => e.type === 'response.output_item.done')
    .map((e) => (e.data.item as Record<string, unknown>).type)
  eq(doneItems, ['reasoning', 'message', 'function_call'], 'done 顺序：reasoning → message → function_call')
  const call = events.find(
    (e) => e.type === 'response.output_item.done' && (e.data.item as Record<string, unknown>).type === 'function_call',
  )!
  eq((call.data.item as Record<string, unknown>).arguments, '{"cmd":"ls"}', '分片的工具参数被拼回完整 JSON')

  const completed = events[events.length - 1]!.data.response as Record<string, unknown>
  const usage = completed.usage as Record<string, unknown>
  eq(usage.input_tokens, 1000, 'prompt_tokens → input_tokens')
  eq((usage.input_tokens_details as Record<string, number>).cached_tokens, 900, 'prompt_cache_hit_tokens → cached_tokens')

  await bridge.close()

  // --- upstream error must not carry the credential out ---------------------
  const leaky = await startBridge({
    fetchImpl: (async () =>
      ({
        ok: false,
        status: 401,
        text: async () => '{"error":{"message":"Incorrect API key provided: sk-leaked-abcdefghijklmnop"}}',
      }) as unknown as Response) as unknown as typeof fetch,
  })
  leaky.register('t2', { baseUrl: 'https://api.deepseek.com/v1', apiKey: 'sk-leaked-abcdefghijklmnop', model: 'm' })
  const errorEvents = parseSse(
    await (
      await fetch(`${leaky.url}/responses`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${leaky.token}`,
          'thread-id': 't2',
        },
        body: JSON.stringify({ model: 'x', input: [] }),
      })
    ).text(),
  )
  const failure = errorEvents.find((e) => e.type === 'response.failed')!
  const err = (failure.data.response as Record<string, unknown>).error as Record<string, string>
  eq(err.code, 'invalid_prompt', '401 映射成不可重试的码（未知码 invalid_api_key 会让 harness 无限重试一个永远不会成功的请求，B2 post-mortem）')
  assert(!JSON.stringify(errorEvents).includes('sk-leaked-abcdefghijklmnop'), '上游回显的密钥被 redact 掉')

  // Wrong bearer token: nothing else on the box can post through the bridge.
  const unauthorized = await fetch(`${leaky.url}/responses`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer wrong' },
    body: '{}',
  })
  eq(unauthorized.status, 401, 'bridge token 不对的请求被拒绝')
  await leaky.close()

  // --- upstreamErrorCode: status+body -> a code codex-rs actually recognises ---
  // B2 post-mortem: 401 used to map to `invalid_api_key` and other non-2xx
  // statuses to `upstream_<status>` — neither code is one of the eight
  // codex-api/src/sse/responses.rs branches on, so both fell into the
  // catch-all `Retryable` bucket and a 401/400 that can never succeed got
  // retried forever. These assertions pin the fix the same way
  // anthropicErrorCode's are pinned in anthropic.test.ts.
  eq(upstreamErrorCode(429, '{"error":{"message":"rate limit"}}'), 'rate_limit_exceeded', '429 → 限流（harness 会退避重试）')
  eq(
    upstreamErrorCode(401, '{"error":{"message":"Incorrect API key provided"}}'),
    'invalid_prompt',
    '401 → 不可重试（未知码 invalid_api_key 会被 harness 无限重试一个永远不会成功的请求）',
  )
  eq(upstreamErrorCode(403, '{"error":{"message":"forbidden"}}'), 'invalid_prompt', '403 → 不可重试，同 401')
  eq(
    upstreamErrorCode(400, '{"error":{"message":"messages.1: unexpected role"}}'),
    'invalid_prompt',
    '普通的 400 请求错误 → 不可重试（B1 的教训：不能把所有 400 都当上下文超限）',
  )
  eq(
    upstreamErrorCode(400, '{"error":{"message":"This model max context length is 65536 tokens"}}'),
    'context_length_exceeded',
    '400 但响应体说的是上下文超限 → 走上下文超限分支，不是笼统的不可重试',
  )
  eq(
    upstreamErrorCode(402, '{"error":{"message":"insufficient balance"}}'),
    'insufficient_quota',
    '402 余额不足 → 配额耗尽（停下来告诉人类，而不是重试）',
  )
  eq(upstreamErrorCode(503, '{"error":{"message":"server is overloaded"}}'), 'server_is_overloaded', '503 过载 → 专门的过载分支，不是限流')
  eq(upstreamErrorCode(404, '{"error":{"message":"model not found: deepseek-nope"}}'), 'invalid_prompt', '模型名写错（404）→ 不可重试')
  eq(upstreamErrorCode(500, '{"error":{"message":"internal error"}}'), 'server_error', '500 → 未知码，落到 harness 的可重试分支（真正的瞬时故障值得重试）')
}

// ===========================================================================
// [4] item mapping
// ===========================================================================
function testItemMapping() {
  console.log('\n[4] app-server item → Crewmind WorkItem')
  const at = 1_700_000_000_000
  const ws = '/tmp/ws'

  const command = mapThreadItem({
    workspaceDir: ws,
    at,
    phase: 'completed',
    item: {
      type: 'commandExecution',
      id: 'call_1',
      command: "/bin/zsh -lc 'ls -la'",
      status: 'completed',
      aggregatedOutput: 'a.txt\nb.txt\n',
      exitCode: 0,
    },
  })
  eq(command.length, 1, 'commandExecution → 一条 item')
  eq(command[0]!.kind, 'command', 'kind 是 command，不是笼统的 tool')
  eq(command[0]!.exitCode, 0, 'exitCode 带出来')
  eq(command[0]!.outputTail, 'a.txt\nb.txt\n', 'outputTail 带出来')
  eq(command[0]!.ok, true, 'exit 0 = ok')

  const failedCommand = mapThreadItem({
    workspaceDir: ws,
    at,
    phase: 'completed',
    item: { type: 'commandExecution', id: 'c2', command: 'false', status: 'completed', exitCode: 1 },
  })
  eq(failedCommand[0]!.ok, false, '非零退出码 = 失败')

  const patch = mapThreadItem({
    workspaceDir: ws,
    at,
    phase: 'completed',
    item: {
      type: 'fileChange',
      id: 'fc_1',
      status: 'completed',
      changes: [
        { path: `${ws}/产出/报告.md`, kind: { type: 'add' }, diff: '--- a\n+++ b\n+一行\n+两行\n-旧的\n' },
        { path: `${ws}/产出/附录.md`, kind: { type: 'update' }, diff: '+x\n' },
      ],
    },
  })
  eq(patch.length, 2, '多文件 fileChange 拆成每个文件一条 item')
  eq(patch[0]!.relPath, '产出/报告.md', 'relPath 相对工作区')
  eq(patch[0]!.diffStat, { added: 2, removed: 1 }, 'diffStat 忽略 +++/--- 头')
  eq(patch[0]!.itemId, 'fc_1#0', '多文件时 itemId 加序号，避免两行共用一个 id')
  eq(patch.map((p) => p.kind), ['patch', 'patch'], 'kind 是 patch')

  const reasoning = mapThreadItem({
    workspaceDir: ws,
    at,
    phase: 'started',
    item: { type: 'reasoning', id: 'rs_1', summary: [], content: [] },
  })
  eq(reasoning[0]!.kind, 'reasoning', 'reasoning → kind reasoning')
  eq(reasoning[0]!.completedAt, undefined, 'started 阶段没有 completedAt')

  eq(mapThreadItem({ workspaceDir: ws, at, phase: 'started', item: { type: 'userMessage', id: 'u1' } }).length, 0,
    'userMessage 不进 item 流（群里已经有这条消息了）')
  eq(diffStatOf('+++ b\n--- a\n+1\n+2\n-3\n'), { added: 2, removed: 1 }, 'diffStat 单独可用')
}

// ===========================================================================
// [5] The runtime, against a fake app-server replaying the captured chain
// ===========================================================================
class FakeAppServer implements AppServerClient {
  readonly sent: { method: string; params: Record<string, unknown> }[] = []
  readonly responses: { id: number | string; result: Record<string, unknown> }[] = []
  private notificationHandlers = new Set<NotificationHandler>()
  private serverRequestHandlers = new Set<ServerRequestHandler>()
  private downHandlers = new Set<(reason: string) => void>()
  readonly registeredThreads = new Map<string, unknown>()
  readonly bridge: AppServerClient['bridge'] = {
    url: 'http://127.0.0.1:0/v1',
    token: 'fake',
    register: (threadId: string, upstream: unknown) => {
      this.registeredThreads.set(threadId, upstream)
    },
    unregister: (threadId: string) => {
      this.registeredThreads.delete(threadId)
    },
    upstreamCalls: () => 0,
    close: async () => {},
  }

  threadId = 'thread-1'
  turnId = 'turn-1'

  async request(method: string, params: Record<string, unknown>) {
    this.sent.push({ method, params })
    if (method === 'initialize') return {}
    if (method === 'thread/start' || method === 'thread/resume') return { thread: { id: this.threadId } }
    if (method === 'turn/start') return { turn: { id: this.turnId, status: 'inProgress' } }
    return {}
  }
  notify(method: string, params: Record<string, unknown>) {
    this.sent.push({ method, params })
  }
  respond(id: number | string, result: Record<string, unknown>) {
    this.responses.push({ id, result })
  }
  respondError() {}
  onNotification(handler: NotificationHandler) {
    this.notificationHandlers.add(handler)
    return () => this.notificationHandlers.delete(handler)
  }
  onServerRequest(handler: ServerRequestHandler) {
    this.serverRequestHandlers.add(handler)
    return () => this.serverRequestHandlers.delete(handler)
  }
  onDown(handler: (reason: string) => void) {
    this.downHandlers.add(handler)
    return () => this.downHandlers.delete(handler)
  }
  async stop() {}

  emit(method: string, params: Record<string, unknown>) {
    for (const handler of [...this.notificationHandlers]) handler(method, { threadId: this.threadId, ...params })
  }
  serverRequest(method: string, id: number, params: Record<string, unknown>) {
    for (const handler of [...this.serverRequestHandlers]) {
      if (handler(method, id, { threadId: this.threadId, turnId: this.turnId, ...params })) return true
    }
    return false
  }
  crash(reason: string) {
    for (const handler of [...this.downHandlers]) handler(reason)
  }
}

interface RunRecord {
  started: RuntimeWorkItem[]
  completed: RuntimeWorkItem[]
  deltas: { itemId: string; delta: string }[]
  approvals: { action: string; summary: string }[]
  toolUses: string[]
}

function runParams(fake: FakeAppServer, decision: ApprovalDecision, record: RunRecord, abort: AbortController) {
  let steerFn: ((text: string) => boolean) | null = null
  const params = {
    prompt: '把 hello.txt 的内容整理成一份小结。',
    workspaceDir: '/tmp/ws',
    sessionId: null,
    abortSignal: abort.signal,
    onSessionId: () => {},
    onToolUse: (tool: string) => record.toolUses.push(tool),
    onAssistantText: () => {},
    onApprovalRequest: async (action: 'command' | 'patch' | 'network', summary: string) => {
      record.approvals.push({ action, summary })
      return decision
    },
    onItemStarted: (item: RuntimeWorkItem) => record.started.push(item),
    onItemCompleted: (item: RuntimeWorkItem) => record.completed.push(item),
    onItemDelta: (itemId: string, delta: string) => record.deltas.push({ itemId, delta }),
    registerSteer: (fn: (text: string) => boolean) => {
      steerFn = fn
    },
    provider: {
      id: 'p1',
      name: 'DeepSeek',
      kind: 'api' as const,
      wire: 'openai' as const,
      baseUrl: 'https://api.deepseek.com/v1',
      apiKey: 'sk-fake-key-for-tests-000000',
      model: 'deepseek-v4-flash',
    },
  }
  return { params, steer: () => steerFn }
}

async function playChain(fake: FakeAppServer, approvalDecision: ApprovalDecision) {
  fake.emit('turn/started', { turn: { id: fake.turnId } })
  fake.emit('item/started', { item: { type: 'userMessage', id: 'u1' }, startedAtMs: 1 })
  fake.emit('item/completed', { item: { type: 'userMessage', id: 'u1' }, completedAtMs: 1 })

  fake.emit('item/started', { item: { type: 'reasoning', id: 'rs_1', summary: [], content: [] }, startedAtMs: 2 })
  fake.emit('item/reasoning/textDelta', { itemId: 'rs_1', delta: '先读文件。' })
  // A delta for an item nobody opened — the manager would drop it; the runtime
  // must not even forward it.
  fake.emit('item/reasoning/textDelta', { itemId: 'ghost', delta: '不该出现' })
  fake.emit('item/completed', {
    item: { type: 'reasoning', id: 'rs_1', summary: [], content: ['先读文件。'] },
    completedAtMs: 3,
  })

  fake.emit('item/started', {
    item: { type: 'commandExecution', id: 'cmd_1', command: "/bin/zsh -lc 'cat hello.txt'", status: 'inProgress' },
    startedAtMs: 4,
  })
  fake.serverRequest('item/commandExecution/requestApproval', 7, {
    itemId: 'cmd_1',
    command: "/bin/zsh -lc 'cat hello.txt'",
    cwd: '/tmp/ws',
    reason: '需要读取 hello.txt',
  })
  await sleep(5)
  fake.emit('item/commandExecution/outputDelta', { itemId: 'cmd_1', delta: 'bridge-probe\n' })
  fake.emit('item/completed', {
    item: {
      type: 'commandExecution',
      id: 'cmd_1',
      command: "/bin/zsh -lc 'cat hello.txt'",
      status: approvalDecision === 'accept' ? 'completed' : 'failed',
      aggregatedOutput: approvalDecision === 'accept' ? 'bridge-probe\n' : '',
      exitCode: approvalDecision === 'accept' ? 0 : 1,
    },
    completedAtMs: 5,
  })

  fake.emit('item/started', { item: { type: 'fileChange', id: 'fc_1', status: 'inProgress', changes: [] }, startedAtMs: 6 })
  fake.emit('item/completed', {
    item: {
      type: 'fileChange',
      id: 'fc_1',
      status: 'completed',
      changes: [{ path: '/tmp/ws/产出/小结.md', kind: { type: 'add' }, diff: '--- a\n+++ b\n+小结\n' }],
    },
    completedAtMs: 7,
  })

  fake.emit('item/started', { item: { type: 'agentMessage', id: 'msg_1', text: '' }, startedAtMs: 8 })
  fake.emit('item/agentMessage/delta', { itemId: 'msg_1', delta: '小结写好了' })
  fake.emit('item/completed', { item: { type: 'agentMessage', id: 'msg_1', text: '小结写好了，放在「产出」区。' }, completedAtMs: 9 })

  fake.emit('thread/tokenUsage/updated', {
    tokenUsage: {
      last: { totalTokens: 1020, inputTokens: 1000, cachedInputTokens: 900, outputTokens: 20, reasoningOutputTokens: 0 },
      total: { totalTokens: 1020, inputTokens: 1000, cachedInputTokens: 900, outputTokens: 20 },
    },
  })
  fake.emit('turn/completed', { turn: { id: fake.turnId, status: 'completed', items: [] } })
}

async function testRuntimeAccept() {
  console.log('\n[5] harness 运行时 · 完整帧链（审批通过）')
  const fake = new FakeAppServer()
  const runtime = createHarnessRuntime({ getClient: async () => fake })
  const record: RunRecord = { started: [], completed: [], deltas: [], approvals: [], toolUses: [] }
  const abort = new AbortController()
  const { params, steer } = runParams(fake, 'accept', record, abort)

  const running = runtime.runTask(params as never)
  await sleep(10)
  await playChain(fake, 'accept')
  const result = await running

  const startParams = fake.sent.find((s) => s.method === 'thread/start')!.params
  eq(startParams.approvalPolicy, 'on-request', 'thread/start 用 on-request（人不批就不跑）')
  eq(startParams.sandbox, 'workspace-write', 'sandbox 是 workspace-write')
  assert(
    typeof startParams.baseInstructions === 'string' && (startParams.baseInstructions as string).includes('Crewmind'),
    'Codex 的编码 agent 人设被 Crewmind 人设替换',
  )
  assert(
    !(startParams.baseInstructions as string).toLowerCase().includes('codex cli'),
    '替换后的人设里不再出现 Codex CLI',
  )
  assert(
    (startParams.baseInstructions as string).length < 4_000,
    `人设体积远小于 Codex 自带的 20 751 字节（实际 ${Buffer.byteLength(startParams.baseInstructions as string)} 字节）`,
  )

  eq(record.approvals.length, 1, '命令执行触发了一次审批')
  eq(record.approvals[0]!.action, 'command', '审批类型是 command')
  eq(fake.responses[0]!.result, { decision: 'accept' }, '人批了 accept 就回 accept')

  const kinds = record.started.map((i) => i.kind)
  eq(kinds, ['reasoning', 'command', 'patch', 'message'], 'item 流覆盖 reasoning/command/patch/message')
  const completedCommand = record.completed.find((i) => i.kind === 'command')!
  eq(completedCommand.exitCode, 0, 'command item 带 exitCode')
  eq(completedCommand.outputTail, 'bridge-probe\n', 'command item 带 outputTail')
  const patch = record.completed.find((i) => i.kind === 'patch')!
  eq(patch.relPath, '产出/小结.md', 'patch item 带工作区相对路径')
  eq(patch.diffStat, { added: 1, removed: 0 }, 'patch item 带 diffStat')
  assert(typeof patch.diff === 'string' && patch.diff.includes('+小结'), 'patch item 带 unified diff')

  eq(
    record.deltas.map((d) => d.itemId),
    ['rs_1', 'cmd_1', 'msg_1'],
    'delta 只发给已 started 的 item —— ghost item 的 delta 被丢弃',
  )
  eq(record.toolUses, ['shell', 'apply_patch'], '既有 tool_use 出口继续兼容')

  assert(result.ok, '任务成功')
  eq(result.resultText, '小结写好了，放在「产出」区。', 'agentMessage 成为最终回复')
  eq(result.usage, { inputTokens: 100, outputTokens: 20, cachedInputTokens: 900 }, 'usage 按 inputTokens 不含 cached 的约定归一')

  // Steering is registered while the turn runs.
  assert(typeof steer() === 'function', '运行中注册了原生 steer 通道')
}

async function testRuntimeReject() {
  console.log('\n[6] harness 运行时 · 审批被拒绝')
  const fake = new FakeAppServer()
  const runtime = createHarnessRuntime({ getClient: async () => fake })
  const record: RunRecord = { started: [], completed: [], deltas: [], approvals: [], toolUses: [] }
  const abort = new AbortController()
  const { params } = runParams(fake, 'reject', record, abort)

  const running = runtime.runTask(params as never)
  await sleep(10)
  await playChain(fake, 'reject')
  const result = await running

  eq(fake.responses[0]!.result, { decision: 'decline' }, '拒绝回的是 decline —— turn 继续，模型换个做法')
  const command = record.completed.find((i) => i.kind === 'command')!
  eq(command.ok, false, '被拒的命令记为失败')
  assert(result.ok, '一次审批被拒不等于整个任务失败')
}

async function testRuntimeCancelAndSteer() {
  console.log('\n[7] harness 运行时 · 取消与 steer')
  const fake = new FakeAppServer()
  const runtime = createHarnessRuntime({ getClient: async () => fake })
  const record: RunRecord = { started: [], completed: [], deltas: [], approvals: [], toolUses: [] }
  const abort = new AbortController()
  const { params, steer } = runParams(fake, 'accept', record, abort)

  const running = runtime.runTask(params as never)
  await sleep(10)
  fake.emit('turn/started', { turn: { id: fake.turnId } })
  await sleep(5)

  const steerFn = steer()!
  eq(steerFn('再补一段背景'), true, 'steer 被接受')
  const steerCall = fake.sent.find((s) => s.method === 'turn/steer')!
  eq(steerCall.params.expectedTurnId, fake.turnId, 'turn/steer 带当前 turnId 作为前置条件')
  eq((steerCall.params.input as { text: string }[])[0]!.text, '再补一段背景', 'steer 内容原样注入')

  abort.abort()
  const result = await running
  assert(fake.sent.some((s) => s.method === 'turn/interrupt'), 'cancel_task → turn/interrupt')
  assert(!result.ok && result.error === 'Task aborted', '取消后任务以中止收尾')
}

async function testRuntimeUnconfigured() {
  console.log('\n[8] 未配置时优雅不可用')
  const saved = process.env.CREWMIND_CODEX_APPSERVER_BIN
  delete process.env.CREWMIND_CODEX_APPSERVER_BIN
  const runtime = createHarnessRuntime({
    getClient: async () => {
      throw new Error('不该走到这里')
    },
  })
  const result = await runtime.runTask({
    prompt: 'x',
    workspaceDir: '/tmp/ws',
    sessionId: null,
    abortSignal: new AbortController().signal,
    onSessionId: () => {},
    onToolUse: () => {},
  } as never)
  assert(!result.ok, '未配置时任务失败而不是崩')
  assert(
    typeof result.error === 'string' && result.error.includes('CREWMIND_CODEX_APPSERVER_BIN'),
    '错误信息直接告诉运维要配哪个环境变量',
  )
  if (saved !== undefined) process.env.CREWMIND_CODEX_APPSERVER_BIN = saved
}

async function testProcessCrash() {
  console.log('\n[9] app-server 中途崩溃')
  const fake = new FakeAppServer()
  const runtime = createHarnessRuntime({ getClient: async () => fake })
  const record: RunRecord = { started: [], completed: [], deltas: [], approvals: [], toolUses: [] }
  const { params } = runParams(fake, 'accept', record, new AbortController())
  const running = runtime.runTask(params as never)
  await sleep(10)
  fake.crash('exit code=101 signal=null')
  const result = await running
  assert(!result.ok, '进程崩溃时任务失败')
  assert(typeof result.error === 'string' && result.error.includes('harness 进程中断'), '失败原因说清是进程中断')
}

async function main() {
  // The fake app-server tests still go through the real availability gate, so
  // point it at something absolute and executable. Nothing ever spawns it —
  // `getClient` is replaced — but the gate must see a plausible binary.
  process.env.CREWMIND_CODEX_APPSERVER_BIN = '/bin/echo'

  testRequestTranslation()
  testOrderingContract()
  await testBridge()
  testItemMapping()
  await testRuntimeAccept()
  await testRuntimeReject()
  await testRuntimeCancelAndSteer()
  await testRuntimeUnconfigured()
  await testProcessCrash()

  console.log(`\n${passed} passed, ${failed} failed`)
  process.exit(failed === 0 ? 0 : 1)
}

void main()
