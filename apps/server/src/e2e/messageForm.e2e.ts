// E2E: Wave A · 消息形态服务端 — A1 引用回复 (ChatMessage.replyTo /
// send_message.replyToMessageId) + A2 表情回应 (message_reactions 表 /
// react_message / message_reactions 帧), 2026-08-21. See protocol.ts's
// ChatMessage.replyTo doc comment and the "表情回应 reactions" section for the
// full contract this exercises.
//
// Run:  npx tsx apps/server/src/e2e/messageForm.e2e.ts   (from repo root)
//
// Same discipline as dm.e2e.ts: a throwaway SQLite db in a temp dir, a real
// websocket (via the `ws` package) against a real http.Server, and a real
// AgentManager wired in with ALL FOUR runtime slots faked (claude/codex/
// openai/harness) — routing does not read CREWMIND_RUNTIME, so overriding
// only one would still risk a real vendor call. Every message sent below is
// plain text with no leading `@`, so nothing in this file ever reaches the
// fake runtime at all; it is wired defensively anyway per AGENT_BRIEF.md
// rule 3.
//
// What is covered:
//
// A1 引用回复:
//   [1] plain-text digest: reply to a short message -> replyTo.digest equals
//       the original text verbatim, replyTo.senderName is the original
//       sender's name
//   [2] long-text digest: reply to a >80-codepoint message -> digest is
//       truncated to exactly 80 Unicode code points
//   [3] file-kind digest: reply to a message with `file` set -> digest is
//       «[文件] <name>»
//   [4] forward-kind digest: reply to a message with `forward` set -> digest
//       is the bundle's title
//   [5] reply to a nonexistent messageId -> error frame, nothing broadcast/
//       persisted
//   [6] reply across rooms (id real, but in a DIFFERENT room) -> error frame,
//       same opacity as [5], nothing persisted
//   [7] reply to an already-recalled message -> error frame ("已经撤回，无法
//       引用")
//   [8] snapshot does NOT retroactively change: reply succeeds, THEN the
//       original gets recalled — the reply's replyTo keeps its original
//       senderName/digest unchanged, both on the live broadcast path already
//       received and on a fresh room_history read after reconnecting
//   [9] the reply message's own recall omits replyTo on read-back (existing
//       recall semantics — text blanked, replyTo not carried either)
//
// A2 表情回应:
//   [10] first reaction -> message_reactions frame with one group, one member
//   [11] same user, same emoji again -> cancels (empty aggregation)
//   [12] same user, different emoji -> replaces (old group gone, new group
//        with just that user)
//   [13] two different users, same emoji -> one group, both userIds in click
//        order
//   [14] two different users, different emoji -> two groups, ordered by which
//        emoji was clicked first
//   [15] emoji outside REACTION_EMOJIS -> error frame, no broadcast
//   [16] non-member reacting -> error frame ("Room not found"), opaque
//   [17] reacting to a nonexistent messageId -> error frame
//   [18] reacting to an already-recalled message -> error frame
//   [19] recalling a message clears its reactions: empty message_reactions
//        frame broadcast, and the aggregation reads back empty afterward
//
// Serialization round-trip (both features):
//   [20] room_history (a fresh join_room on a NEW socket) carries the exact
//        same replyTo AND reactions that the live broadcasts showed —
//        proving messageRowToChatMessage(), not just the in-memory broadcast
//        payload, is what actually persisted them

process.env.CREWMIND_RUNTIME = 'claude'

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import fastify from 'fastify'
import { WebSocket } from 'ws'
import type {
  ChatMessage,
  ForwardBundle,
  MessageFile,
  ServerFrame,
} from '../../../../packages/shared/src/protocol'
import { createAgentManager } from '../agent/manager'
import type { AgentRuntime, RunTaskParams, RunTaskResult } from '../agent/runtimes/types'
import { createAgentMemberService } from '../agents'
import { openDb } from '../db'
import { registerRoutes } from '../routes'
import { createWsHub } from '../wsHub'

// --- tiny harness ------------------------------------------------------------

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

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

async function waitFor<T>(fn: () => T | undefined, what: string, timeoutMs = 4000): Promise<T> {
  const start = Date.now()
  for (;;) {
    const v = fn()
    if (v !== undefined) return v
    if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for: ${what}`)
    await sleep(10)
  }
}

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'crewmind-msgform-e2e-'))
  const db = openDb(path.join(tmp, 'msgform.db'))
  const workspacesDir = path.join(tmp, 'workspaces')
  fs.mkdirSync(workspacesDir, { recursive: true })

  const agents = createAgentMemberService({ db, broadcastEvent: () => {}, broadcastMessage: () => {} })

  // Same "no real vendor ever" discipline as dm.e2e.ts / workbench.e2e.ts:
  // this test only cares whether messages/reactions round-trip, never runs a
  // real task, but all four runtime slots are faked anyway.
  const fakeRuntime: AgentRuntime = {
    name: 'fake',
    async runTask(_params: RunTaskParams): Promise<RunTaskResult> {
      return { ok: true, resultText: '完成了。', costUsd: null, durationMs: 1 }
    },
  }
  const manager = createAgentManager({
    db,
    workspacesDir,
    agents,
    broadcastEvent: () => {},
    broadcastMessage: () => {},
    broadcastItemDelta: () => {},
    maxParallelTasks: 4,
    conflictTimeoutMs: 800,
    injectKnowledge: false,
    chatContextMessages: 0,
    runtimeOverrides: { claude: fakeRuntime, codex: fakeRuntime, openai: fakeRuntime, harness: fakeRuntime },
  })

  const app = fastify({ logger: false })
  registerRoutes(app, {
    db,
    workspacesDir,
    listRoomTasks: (roomId) => manager.listRoomTasks(roomId),
    getAgentMember: (agentMemberId) => agents.get(agentMemberId),
  })
  await app.listen({ port: 0, host: '127.0.0.1' })
  const address = app.server.address()
  if (!address || typeof address === 'string') throw new Error('expected a bound TCP address')
  const port = address.port

  const hub = createWsHub(app.server, {
    db,
    onAgentMention: (roomId, prompt, requestedBy, triggerMessageId) =>
      manager.startViaButler(roomId, prompt, requestedBy, triggerMessageId),
    onButlerMention: (roomId, prompt, requestedBy, triggerMessageId) =>
      manager.startViaButler(roomId, prompt, requestedBy, triggerMessageId),
    onAgentMessage: (roomId, agentMemberId, prompt, requestedBy, triggerMessageId) =>
      manager.startTaskForAgent(roomId, agentMemberId, prompt, requestedBy, triggerMessageId),
    listActiveAgents: (roomId) => manager.listActiveAgents(roomId),
    onThreadMessage: (roomId, taskId, prompt, requestedBy) =>
      manager.sendToThread(roomId, taskId, prompt, requestedBy),
    onCancelTask: (roomId, taskId, by) => manager.cancelTask(roomId, taskId, by),
    listRoomTasks: (roomId) => manager.listRoomTasks(roomId),
  })
  void hub

  // --- accounts + rooms -------------------------------------------------------
  const aliceReg = await app.inject({
    method: 'POST',
    url: '/api/auth/register',
    payload: { name: 'Alice', password: 'password123' },
  })
  const { token: aliceToken, user: aliceUser } = JSON.parse(aliceReg.body) as {
    token: string
    user: { id: string; name: string }
  }
  const bobAccount = db.createAccount({ name: 'Bob', passwordHash: 'x', salt: 'x' })
  const { token: bobToken } = db.createSession(bobAccount.id)
  // Carol never joins the main room — used for the non-member reaction/reply case.
  const carolAccount = db.createAccount({ name: 'Carol', passwordHash: 'x', salt: 'x' })
  const { token: carolToken } = db.createSession(carolAccount.id)

  const room = db.createRoom('测试群', aliceUser.id)
  db.addRoomMember(room.id, bobAccount.id)

  // A second, disjoint room (Alice is a member, Bob/Carol are not) — the
  // target for the cross-room reply rejection in [6].
  const otherRoom = db.createRoom('另一个群', aliceUser.id)

  // --- websocket client helper ------------------------------------------------
  function connect(): Promise<{ ws: WebSocket; frames: ServerFrame[] }> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`)
      const frames: ServerFrame[] = []
      ws.on('message', (data) => {
        try {
          frames.push(JSON.parse(data.toString('utf8')) as ServerFrame)
        } catch {
          // ignore malformed frames — none expected in this test
        }
      })
      ws.on('open', () => resolve({ ws, frames }))
      ws.on('error', reject)
    })
  }
  function sendFrame(ws: WebSocket, frame: Record<string, unknown>) {
    ws.send(JSON.stringify(frame))
  }
  async function join(token: string, roomId: string) {
    const c = await connect()
    sendFrame(c.ws, { type: 'auth', token })
    await waitFor(() => c.frames.find((f) => f.type === 'authed'), 'authed')
    sendFrame(c.ws, { type: 'join_room', roomId })
    await waitFor(() => c.frames.find((f) => f.type === 'room_history'), 'room_history')
    return c
  }

  const alice = await join(aliceToken, room.id)
  const bob = await join(bobToken, room.id)

  function lastMessageFrame(frames: ServerFrame[]): ChatMessage | undefined {
    const f = [...frames].reverse().find((x) => x.type === 'message') as
      | { type: 'message'; message: ChatMessage }
      | undefined
    return f?.message
  }
  function lastReactionsFrame(
    frames: ServerFrame[],
  ): { roomId: string; messageId: string; reactions: unknown[] } | undefined {
    const f = [...frames].reverse().find((x) => x.type === 'message_reactions') as
      | { type: 'message_reactions'; roomId: string; messageId: string; reactions: unknown[] }
      | undefined
    return f
  }
  function lastErrorFrame(frames: ServerFrame[]): string | undefined {
    const f = [...frames].reverse().find((x) => x.type === 'error') as
      | { type: 'error'; error: string }
      | undefined
    return f?.error
  }

  // ===========================================================================
  console.log('\n[1] 引用回复：短文本摘要原样带出')
  alice.frames.length = 0
  bob.frames.length = 0
  sendFrame(alice.ws, { type: 'send_message', roomId: room.id, text: '原始消息，很短' })
  const original = await waitFor(
    () => lastMessageFrame(bob.frames)?.text === '原始消息，很短' ? lastMessageFrame(bob.frames) : undefined,
    'bob saw the original message',
  )
  if (!original) throw new Error('setup failed: original message never arrived')

  bob.frames.length = 0
  sendFrame(alice.ws, { type: 'send_message', roomId: room.id, text: '回复一下', replyToMessageId: original.id })
  const reply1 = await waitFor(
    () => lastMessageFrame(bob.frames)?.text === '回复一下' ? lastMessageFrame(bob.frames) : undefined,
    'bob saw the reply',
  )
  assert(Boolean(reply1?.replyTo), 'reply1 carries replyTo')
  assert(reply1?.replyTo?.messageId === original.id, 'replyTo.messageId 指向原消息')
  assert(reply1?.replyTo?.senderName === 'Alice', 'replyTo.senderName 是原消息发送者')
  assert(reply1?.replyTo?.digest === '原始消息，很短', '短文本摘要原样带出（未截断）')

  // ===========================================================================
  console.log('\n[2] 引用回复：长文本摘要截到 80 个码点')
  const longText = '龙'.repeat(120) // 120 code points, well over the 80-char cap
  bob.frames.length = 0
  sendFrame(alice.ws, { type: 'send_message', roomId: room.id, text: longText })
  const longOriginal = await waitFor(
    () => (lastMessageFrame(bob.frames)?.text === longText ? lastMessageFrame(bob.frames) : undefined),
    'bob saw the long original message',
  )
  bob.frames.length = 0
  sendFrame(alice.ws, {
    type: 'send_message',
    roomId: room.id,
    text: '引用长的',
    replyToMessageId: longOriginal!.id,
  })
  const reply2 = await waitFor(
    () => (lastMessageFrame(bob.frames)?.text === '引用长的' ? lastMessageFrame(bob.frames) : undefined),
    'bob saw the reply to the long message',
  )
  assert(reply2?.replyTo?.digest === '龙'.repeat(80), '长文本摘要精确截断到 80 个码点')
  assert((reply2?.replyTo?.digest?.length ?? 0) === 80, '摘要长度恰好 80')

  // ===========================================================================
  console.log('\n[3] 引用回复：文件消息摘要 «[文件] 名称»')
  const fileMessage: ChatMessage = {
    id: 'seed-file-msg',
    roomId: room.id,
    kind: 'user',
    senderId: aliceUser.id,
    senderName: 'Alice',
    text: '',
    createdAt: Date.now(),
    file: { name: '设计稿.fig', relPath: 'uploads/设计稿.fig', size: 1024 } as MessageFile,
  }
  db.insertMessage(fileMessage)
  bob.frames.length = 0
  sendFrame(alice.ws, { type: 'send_message', roomId: room.id, text: '引用文件', replyToMessageId: fileMessage.id })
  const reply3 = await waitFor(
    () => (lastMessageFrame(bob.frames)?.text === '引用文件' ? lastMessageFrame(bob.frames) : undefined),
    'bob saw the reply to the file message',
  )
  assert(reply3?.replyTo?.digest === '«[文件] 设计稿.fig»', '文件消息摘要格式正确')

  // ===========================================================================
  console.log('\n[4] 引用回复：转发消息摘要=标题')
  const forwardBundle: ForwardBundle = {
    title: '「产品调研项目」的聊天记录',
    sourceRoomName: '产品调研项目',
    records: [],
  }
  const forwardMessage: ChatMessage = {
    id: 'seed-forward-msg',
    roomId: room.id,
    kind: 'user',
    senderId: aliceUser.id,
    senderName: 'Alice',
    text: '',
    createdAt: Date.now(),
    forward: forwardBundle,
  }
  db.insertMessage(forwardMessage)
  bob.frames.length = 0
  sendFrame(alice.ws, {
    type: 'send_message',
    roomId: room.id,
    text: '引用转发',
    replyToMessageId: forwardMessage.id,
  })
  const reply4 = await waitFor(
    () => (lastMessageFrame(bob.frames)?.text === '引用转发' ? lastMessageFrame(bob.frames) : undefined),
    'bob saw the reply to the forward message',
  )
  assert(reply4?.replyTo?.digest === forwardBundle.title, '转发消息摘要等于 bundle.title')

  // ===========================================================================
  console.log('\n[5] 引用回复：引用不存在的 messageId -> error 帧，不广播不落库')
  alice.frames.length = 0
  bob.frames.length = 0
  const beforeCount5 = db.listRecentMessages(room.id, 1000).length
  sendFrame(alice.ws, {
    type: 'send_message',
    roomId: room.id,
    text: '引用不存在',
    replyToMessageId: 'no-such-message-id',
  })
  const err5 = await waitFor(() => lastErrorFrame(alice.frames), 'error frame for nonexistent replyTo')
  assert(err5 === '引用的消息不存在。', '错误信息正确')
  await sleep(200)
  assert(!lastMessageFrame(bob.frames), 'bob 没有收到任何广播')
  assert(db.listRecentMessages(room.id, 1000).length === beforeCount5, '没有新消息落库')

  // ===========================================================================
  console.log('\n[6] 引用回复：跨房引用 -> error 帧，与不存在同一措辞（不泄露房间存在与否）')
  bob.frames.length = 0
  sendFrame(alice.ws, { type: 'send_message', roomId: otherRoom.id, text: '另一个群里的消息' })
  const otherRoomMsg = await waitFor(() => {
    const rows = db.listRecentMessages(otherRoom.id, 10)
    return rows.find((m) => m.text === '另一个群里的消息')
  }, 'the other-room seed message landed')
  alice.frames.length = 0
  const beforeCount6 = db.listRecentMessages(room.id, 1000).length
  sendFrame(alice.ws, {
    type: 'send_message',
    roomId: room.id,
    text: '跨房引用',
    replyToMessageId: otherRoomMsg!.id,
  })
  const err6 = await waitFor(() => lastErrorFrame(alice.frames), 'error frame for cross-room replyTo')
  assert(err6 === '引用的消息不存在。', '跨房引用与不存在同一措辞')
  assert(db.listRecentMessages(room.id, 1000).length === beforeCount6, '跨房引用没有落库')

  // ===========================================================================
  console.log('\n[7] 引用回复：引用已撤回的消息 -> 拒绝')
  bob.frames.length = 0
  sendFrame(alice.ws, { type: 'send_message', roomId: room.id, text: '马上要撤回的消息' })
  const toRecall = await waitFor(
    () => (lastMessageFrame(bob.frames)?.text === '马上要撤回的消息' ? lastMessageFrame(bob.frames) : undefined),
    'bob saw the soon-to-be-recalled message',
  )
  alice.frames.length = 0
  bob.frames.length = 0
  sendFrame(alice.ws, { type: 'recall_message', roomId: room.id, messageId: toRecall!.id })
  await waitFor(() => bob.frames.find((f) => f.type === 'message_recalled'), 'bob saw the recall')
  alice.frames.length = 0
  sendFrame(alice.ws, {
    type: 'send_message',
    roomId: room.id,
    text: '引用已撤回的',
    replyToMessageId: toRecall!.id,
  })
  const err7 = await waitFor(() => lastErrorFrame(alice.frames), 'error frame for replying to a recalled message')
  assert(err7 === '引用的消息已经撤回，无法引用。', '引用已撤回消息被拒绝，措辞正确')

  // ===========================================================================
  console.log('\n[8] 快照不回溯：先成功引用，之后原消息被撤回，引用条保持原样')
  bob.frames.length = 0
  sendFrame(alice.ws, { type: 'send_message', roomId: room.id, text: '稍后会被撤回的原消息' })
  const willBeRecalledLater = await waitFor(
    () =>
      lastMessageFrame(bob.frames)?.text === '稍后会被撤回的原消息' ? lastMessageFrame(bob.frames) : undefined,
    'bob saw the message that will be recalled later',
  )
  bob.frames.length = 0
  sendFrame(alice.ws, {
    type: 'send_message',
    roomId: room.id,
    text: '先引用你',
    replyToMessageId: willBeRecalledLater!.id,
  })
  const replyBeforeRecall = await waitFor(
    () => (lastMessageFrame(bob.frames)?.text === '先引用你' ? lastMessageFrame(bob.frames) : undefined),
    'bob saw the reply before the original gets recalled',
  )
  assert(replyBeforeRecall?.replyTo?.digest === '稍后会被撤回的原消息', '（前置）引用成功，快照正确')

  bob.frames.length = 0
  sendFrame(alice.ws, { type: 'recall_message', roomId: room.id, messageId: willBeRecalledLater!.id })
  await waitFor(() => bob.frames.find((f) => f.type === 'message_recalled'), 'bob saw the later recall')

  // Re-check via a FRESH socket's room_history — proves the persisted row,
  // not just the earlier in-memory broadcast, kept the frozen snapshot.
  // (Carol is never added to `room` — she's reserved for the non-member
  // negative cases below — so the fresh socket is Alice's own reconnect.)
  const aliceReconnect = await join(aliceToken, room.id)
  const historyMsg = (
    aliceReconnect.frames.find((f) => f.type === 'room_history') as
      | { type: 'room_history'; messages: ChatMessage[] }
      | undefined
  )?.messages.find((m) => m.id === replyBeforeRecall!.id)
  assert(Boolean(historyMsg), '重新拉取 room_history 能找到这条回复消息')
  assert(
    historyMsg?.replyTo?.digest === '稍后会被撤回的原消息' && historyMsg?.replyTo?.senderName === 'Alice',
    '原消息事后撤回，引用条快照不回溯，room_history 读回的仍是发送时刻的样子',
  )
  aliceReconnect.ws.close()

  // ===========================================================================
  console.log('\n[9] 引用消息本身被撤回：读回时 replyTo 一并省略（既有撤回逻辑覆盖新字段）')
  sendFrame(alice.ws, { type: 'recall_message', roomId: room.id, messageId: replyBeforeRecall!.id })
  await sleep(150)
  const recalledReplyRow = db.getMessageById(room.id, replyBeforeRecall!.id)
  assert(recalledReplyRow?.recalledAt !== undefined, '（前置）这条回复消息确实撤回了')
  assert(recalledReplyRow?.replyTo === undefined, '撤回后的消息读回 replyTo 被省略')
  assert(recalledReplyRow?.text === '', '撤回后文本照常清空（既有逻辑未被新字段破坏）')

  // ===========================================================================
  console.log('\n[10] 表情回应：首次回应 -> 一个分组一个成员')
  bob.frames.length = 0
  sendFrame(alice.ws, { type: 'send_message', roomId: room.id, text: '给这条点个表情' })
  const reactTarget = await waitFor(
    () => (lastMessageFrame(bob.frames)?.text === '给这条点个表情' ? lastMessageFrame(bob.frames) : undefined),
    'bob saw the reaction target message',
  )
  alice.frames.length = 0
  bob.frames.length = 0
  sendFrame(bob.ws, { type: 'react_message', roomId: room.id, messageId: reactTarget!.id, emoji: '👍' })
  const react10 = await waitFor(() => lastReactionsFrame(alice.frames), 'alice saw the first reaction aggregation')
  assert(react10?.messageId === reactTarget!.id, 'message_reactions.messageId 指向目标消息')
  const groups10 = react10!.reactions as { emoji: string; userIds: string[]; userNames: string[] }[]
  assert(groups10.length === 1 && groups10[0]!.emoji === '👍', '一个 👍 分组')
  assert(
    groups10[0]!.userIds.length === 1 &&
      groups10[0]!.userIds[0] === bobAccount.id &&
      groups10[0]!.userNames[0] === 'Bob',
    '分组里恰好是 Bob 一人',
  )

  // ===========================================================================
  console.log('\n[11] 表情回应：同一用户同一表情再点一次 -> 取消')
  alice.frames.length = 0
  sendFrame(bob.ws, { type: 'react_message', roomId: room.id, messageId: reactTarget!.id, emoji: '👍' })
  const react11 = await waitFor(() => lastReactionsFrame(alice.frames), 'alice saw the cancellation aggregation')
  assert((react11!.reactions as unknown[]).length === 0, '再点同一表情后聚合清空')

  // ===========================================================================
  console.log('\n[12] 表情回应：同一用户换一个表情 -> 替换（旧分组消失，新分组只有他）')
  // Every step below clears the OBSERVER's frame buffer immediately before
  // the send that is expected to produce exactly one message_reactions frame,
  // then waits for that one frame — never a fixed sleep — so two reactions
  // fired back-to-back can't have their frames observed out of order.
  alice.frames.length = 0
  sendFrame(bob.ws, { type: 'react_message', roomId: room.id, messageId: reactTarget!.id, emoji: '👍' })
  await waitFor(() => lastReactionsFrame(alice.frames), 'alice saw bob back on 👍 before the switch')
  alice.frames.length = 0
  sendFrame(bob.ws, { type: 'react_message', roomId: room.id, messageId: reactTarget!.id, emoji: '❤️' })
  const react12 = await waitFor(() => lastReactionsFrame(alice.frames), 'alice saw the switch aggregation')
  const groups12 = react12!.reactions as { emoji: string; userIds: string[] }[]
  assert(groups12.length === 1 && groups12[0]!.emoji === '❤️', '切换后只剩 ❤️ 一个分组')
  assert(groups12[0]!.userIds.length === 1 && groups12[0]!.userIds[0] === bobAccount.id, '分组里还是 Bob 一人')

  // ===========================================================================
  console.log('\n[13] 表情回应：两个用户同一表情 -> 一个分组，成员按点击先后排列')
  bob.frames.length = 0
  sendFrame(bob.ws, { type: 'react_message', roomId: room.id, messageId: reactTarget!.id, emoji: '👍' }) // Bob: ❤️ -> 👍
  await waitFor(() => lastReactionsFrame(bob.frames), 'bob saw his own switch back to 👍')
  bob.frames.length = 0
  sendFrame(alice.ws, { type: 'react_message', roomId: room.id, messageId: reactTarget!.id, emoji: '👍' }) // Alice joins with 👍
  const react13 = await waitFor(() => lastReactionsFrame(bob.frames), 'bob saw the two-user same-emoji aggregation')
  const groups13 = react13!.reactions as { emoji: string; userIds: string[] }[]
  assert(groups13.length === 1 && groups13[0]!.emoji === '👍', '仍是一个 👍 分组')
  assert(
    groups13[0]!.userIds.length === 2 &&
      groups13[0]!.userIds[0] === bobAccount.id &&
      groups13[0]!.userIds[1] === aliceUser.id,
    '成员顺序 = 点击先后（Bob 先点，Alice 后点）',
  )

  // ===========================================================================
  console.log('\n[14] 表情回应：两个用户不同表情 -> 两个分组，分组顺序=先出现的表情在前')
  // Reset from [13]'s {👍:[Bob,Alice]} down to {} — both cancel their 👍,
  // each step confirmed via its own broadcast before the next send fires.
  bob.frames.length = 0
  sendFrame(bob.ws, { type: 'react_message', roomId: room.id, messageId: reactTarget!.id, emoji: '👍' }) // Bob cancels
  await waitFor(() => lastReactionsFrame(bob.frames), 'bob saw his own cancellation')
  bob.frames.length = 0
  sendFrame(alice.ws, { type: 'react_message', roomId: room.id, messageId: reactTarget!.id, emoji: '👍' }) // Alice cancels
  await waitFor(() => lastReactionsFrame(bob.frames), 'bob saw alice cancel too (aggregation now empty)')
  bob.frames.length = 0
  sendFrame(bob.ws, { type: 'react_message', roomId: room.id, messageId: reactTarget!.id, emoji: '😮' }) // Bob first with 😮
  await waitFor(() => lastReactionsFrame(bob.frames), 'bob saw his own 😮')
  bob.frames.length = 0
  sendFrame(alice.ws, { type: 'react_message', roomId: room.id, messageId: reactTarget!.id, emoji: '😂' }) // Alice second with 😂
  const react14 = await waitFor(() => lastReactionsFrame(bob.frames), 'bob saw the two-group aggregation')
  const groups14 = react14!.reactions as { emoji: string; userIds: string[] }[]
  assert(groups14.length === 2, '两个分组')
  assert(groups14[0]!.emoji === '😮' && groups14[0]!.userIds[0] === bobAccount.id, '先点击的 😮 分组在前')
  assert(groups14[1]!.emoji === '😂' && groups14[1]!.userIds[0] === aliceUser.id, '后点击的 😂 分组在后')

  // ===========================================================================
  console.log('\n[15] 表情回应：白名单外的 emoji -> error 帧，不广播')
  alice.frames.length = 0
  sendFrame(alice.ws, { type: 'react_message', roomId: room.id, messageId: reactTarget!.id, emoji: '🔥' })
  const err15 = await waitFor(() => lastErrorFrame(alice.frames), 'error frame for out-of-whitelist emoji')
  assert(err15 === '不支持的表情。', '白名单外表情被拒绝，措辞正确')
  // Negative check: give a wrongly-accepted reaction every chance to show up
  // before asserting its absence (same "sleep before asserting a negative"
  // discipline as dm.e2e.ts's `@agent`-in-dm-room guard).
  await sleep(150)
  assert(!lastReactionsFrame(alice.frames), '白名单外表情之后没有任何新的 message_reactions 广播')
  const reactionsAfterBadEmoji = db.getReactionsForMessage(reactTarget!.id)
  assert(!reactionsAfterBadEmoji.some((g) => (g.emoji as string) === '🔥'), '白名单外表情没有落库')
  // State unchanged from [14]: still {😮:[Bob], 😂:[Alice]}.
  assert(reactionsAfterBadEmoji.length === 2, '白名单外表情没有改变既有聚合（仍是两个分组）')

  // ===========================================================================
  console.log('\n[16] 表情回应：非本房成员 -> error 帧（Room not found，不泄露房间是否存在）')
  const carol = await connect()
  sendFrame(carol.ws, { type: 'auth', token: carolToken })
  await waitFor(() => carol.frames.find((f) => f.type === 'authed'), 'carol authed')
  sendFrame(carol.ws, { type: 'react_message', roomId: room.id, messageId: reactTarget!.id, emoji: '👍' })
  const err16 = await waitFor(() => lastErrorFrame(carol.frames), 'error frame for non-member reaction')
  assert(err16 === 'Room not found', '非成员回应被拒绝，与 join_room 同一措辞')
  carol.ws.close()

  // ===========================================================================
  console.log('\n[17] 表情回应：消息不存在 -> error 帧')
  alice.frames.length = 0
  sendFrame(alice.ws, { type: 'react_message', roomId: room.id, messageId: 'no-such-message', emoji: '👍' })
  const err17 = await waitFor(() => lastErrorFrame(alice.frames), 'error frame for reacting to a missing message')
  assert(err17 === '消息不存在，无法回应。', '消息不存在的措辞正确')

  // ===========================================================================
  console.log('\n[18] 表情回应：已撤回的消息 -> error 帧')
  alice.frames.length = 0
  sendFrame(alice.ws, { type: 'react_message', roomId: room.id, messageId: toRecall!.id, emoji: '👍' })
  const err18 = await waitFor(() => lastErrorFrame(alice.frames), 'error frame for reacting to a recalled message')
  assert(err18 === '该消息已经撤回，无法回应。', '已撤回消息的措辞正确')

  // ===========================================================================
  console.log('\n[19] 撤回消息顺带清空其回应，广播一次空聚合')
  bob.frames.length = 0
  sendFrame(alice.ws, { type: 'send_message', roomId: room.id, text: '点了表情马上撤回' })
  const toRecallWithReaction = await waitFor(
    () =>
      lastMessageFrame(bob.frames)?.text === '点了表情马上撤回' ? lastMessageFrame(bob.frames) : undefined,
    'bob saw the message that will be recalled with a reaction on it',
  )
  alice.frames.length = 0
  sendFrame(bob.ws, {
    type: 'react_message',
    roomId: room.id,
    messageId: toRecallWithReaction!.id,
    emoji: '🙏',
  })
  await waitFor(() => lastReactionsFrame(alice.frames), 'alice saw the reaction before recall')
  assert(
    db.getReactionsForMessage(toRecallWithReaction!.id).length === 1,
    '（前置）撤回前这条消息确实有 1 个回应分组',
  )
  alice.frames.length = 0
  sendFrame(alice.ws, { type: 'recall_message', roomId: room.id, messageId: toRecallWithReaction!.id })
  const reactionsClearFrame = await waitFor(
    () => lastReactionsFrame(alice.frames),
    'alice saw the empty aggregation after recall',
  )
  assert((reactionsClearFrame!.reactions as unknown[]).length === 0, '撤回后广播了一次空聚合')
  assert(
    db.getReactionsForMessage(toRecallWithReaction!.id).length === 0,
    '撤回后 db 里这条消息的回应确实清空了',
  )

  // ===========================================================================
  console.log('\n[20] 序列化往返：room_history 里 replyTo 与 reactions 都能读回')
  // Coming in from [14]: {😮:[Bob], 😂:[Alice]}. Collapse that down to a
  // single durable 👍 from Bob for this check, each step confirmed via its
  // own broadcast (same discipline as [12]-[14] above).
  bob.frames.length = 0
  sendFrame(alice.ws, { type: 'react_message', roomId: room.id, messageId: reactTarget!.id, emoji: '😂' }) // Alice cancels her 😂
  await waitFor(() => lastReactionsFrame(bob.frames), 'bob saw alice cancel 😂')
  bob.frames.length = 0
  sendFrame(bob.ws, { type: 'react_message', roomId: room.id, messageId: reactTarget!.id, emoji: '👍' }) // Bob: 😮 -> 👍
  await waitFor(() => lastReactionsFrame(bob.frames), 'bob saw his own switch to 👍')
  const freshJoin = await join(aliceToken, room.id)
  const historyFrame = freshJoin.frames.find((f) => f.type === 'room_history') as
    | { type: 'room_history'; messages: ChatMessage[] }
    | undefined
  assert(Boolean(historyFrame), '拿到了 room_history 帧')
  const historyReply = historyFrame?.messages.find((m) => m.id === reply1!.id)
  assert(
    historyReply?.replyTo?.messageId === original!.id && historyReply?.replyTo?.digest === '原始消息，很短',
    'room_history 里的历史消息带着正确的 replyTo',
  )
  const historyReactTarget = historyFrame?.messages.find((m) => m.id === reactTarget!.id)
  assert(
    Array.isArray(historyReactTarget?.reactions) &&
      historyReactTarget!.reactions!.length === 1 &&
      historyReactTarget!.reactions![0]!.emoji === '👍' &&
      historyReactTarget!.reactions![0]!.userIds.includes(bobAccount.id),
    'room_history 里的历史消息带着正确的 reactions 聚合',
  )
  freshJoin.ws.close()

  // ===========================================================================
  console.log(`\n${passed} passed, ${failed} failed`)
  alice.ws.close()
  bob.ws.close()
  await app.close()
  db.sqlite.close()
  fs.rmSync(tmp, { recursive: true, force: true })
  if (failed > 0) process.exit(1)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
