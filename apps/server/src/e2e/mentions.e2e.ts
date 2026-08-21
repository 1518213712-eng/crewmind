// E2E: Wave B · 结构化提及 (ChatMessage.mentions / send_message.mentions),
// 2026-08-22. See protocol.ts's ChatMessage.mentions doc comment and db.ts's
// getRoomListMeta() "双轨判定" comment for the full contract this exercises.
//
// Run:  npx tsx apps/server/src/e2e/mentions.e2e.ts   (from repo root)
//
// Same discipline as messageForm.e2e.ts: a throwaway SQLite db in a temp dir,
// a real websocket (via the `ws` package) against a real http.Server, and a
// real AgentManager wired in with ALL FOUR runtime slots faked. Every message
// sent below is plain text with no leading `@agent`/`@butler`, so nothing in
// this file ever reaches the fake runtime at all; it is wired defensively
// anyway per AGENT_BRIEF.md rule 3.
//
// What is covered:
//   [1] structured hit: mentions.userIds includes Bob -> Bob's next
//       room_preview.meta.unreadMention is true; Carol (not mentioned) stays
//       false
//   [2] all=true hits every human member (Bob, Bobby, Carol all flip true)
//   [3] out-of-bounds silently dropped: mentioning a non-member id alongside
//       a valid one -> the broadcast message's mentions.userIds carries ONLY
//       the valid id, no error frame, nothing rejected
//   [4] rename does not break a structured mention: Bob is mentioned by id,
//       THEN renamed, THEN a later unrelated send forces the server to
//       recompute his room_preview fresh — unreadMention is still true
//       (the R2 bug this feature retires: a substring judgment keyed off the
//       CURRENT display name would have gone stale the moment the name
//       changed)
//   [5] legacy substring fallback still works for messages that predate this
//       column: a message inserted directly via db.insertMessage() (no
//       `mentions` field, i.e. mentions_json stays NULL) with "@Carol" in
//       its text still flips Carol's unreadMention via the old LIKE scan
//   [6] names that are substrings of each other no longer cross-fire on a
//       NEW (structured) message: Bob's name ("Bob") is a literal substring
//       of Bobby's ("Bobby"); a structured message that mentions ONLY Bobby,
//       with text that happens to contain "@Bob" as a substring of "@Bobby",
//       does NOT flip Bob's unreadMention — judged by id, text never scanned
//       for a mentions_json-bearing message
//   [7] room_history round-trip: a fresh join_room on a NEW socket carries
//       the exact same `mentions` the live broadcast showed, proving
//       messageRowToChatMessage() (not just the in-memory broadcast payload)
//       persisted it

process.env.CREWMIND_RUNTIME = 'claude'

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import fastify from 'fastify'
import { WebSocket } from 'ws'
import type { ChatMessage, ServerFrame } from '../../../../packages/shared/src/protocol'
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
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'crewmind-mentions-e2e-'))
  const db = openDb(path.join(tmp, 'mentions.db'))
  const workspacesDir = path.join(tmp, 'workspaces')
  fs.mkdirSync(workspacesDir, { recursive: true })

  const agents = createAgentMemberService({ db, broadcastEvent: () => {}, broadcastMessage: () => {} })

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

  // --- accounts + room ---------------------------------------------------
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
  const bobbyAccount = db.createAccount({ name: 'Bobby', passwordHash: 'x', salt: 'x' })
  const { token: bobbyToken } = db.createSession(bobbyAccount.id)
  const carolAccount = db.createAccount({ name: 'Carol', passwordHash: 'x', salt: 'x' })
  const { token: carolToken } = db.createSession(carolAccount.id)
  // Dave never joins the room — the out-of-bounds target for [3].
  const daveAccount = db.createAccount({ name: 'Dave', passwordHash: 'x', salt: 'x' })

  const room = db.createRoom('提及测试群', aliceUser.id)
  db.addRoomMember(room.id, bobAccount.id)
  db.addRoomMember(room.id, bobbyAccount.id)
  db.addRoomMember(room.id, carolAccount.id)

  // --- websocket client helper --------------------------------------------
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
  const bobby = await join(bobbyToken, room.id)
  const carol = await join(carolToken, room.id)

  function lastMessageFrame(frames: ServerFrame[]): ChatMessage | undefined {
    const f = [...frames].reverse().find((x) => x.type === 'message') as
      | { type: 'message'; message: ChatMessage }
      | undefined
    return f?.message
  }
  function lastPreviewFrame(
    frames: ServerFrame[],
  ): { roomId: string; meta: { unreadCount: number; unreadMention: boolean } } | undefined {
    const f = [...frames].reverse().find((x) => x.type === 'room_preview') as
      | { type: 'room_preview'; roomId: string; meta: { unreadCount: number; unreadMention: boolean } }
      | undefined
    return f
  }
  function lastErrorFrame(frames: ServerFrame[]): string | undefined {
    const f = [...frames].reverse().find((x) => x.type === 'error') as
      | { type: 'error'; error: string }
      | undefined
    return f?.error
  }

  /** Resets bob/bobby/carol's read cursor to `messageId` so the next scenario starts from a clean unreadMention=false baseline. */
  async function resetReaders(messageId: string) {
    for (const c of [bob, bobby, carol]) {
      c.frames.length = 0
      sendFrame(c.ws, { type: 'mark_read', roomId: room.id, messageId })
      await waitFor(() => lastPreviewFrame(c.frames), 'reader saw post-mark_read preview')
    }
  }

  // ===========================================================================
  console.log('\n[1] 结构化命中：mentions.userIds 指向 Bob -> 只有 Bob 的 unreadMention 翻真')
  bob.frames.length = 0
  bobby.frames.length = 0
  carol.frames.length = 0
  sendFrame(alice.ws, {
    type: 'send_message',
    roomId: room.id,
    text: '开会了',
    mentions: { userIds: [bobAccount.id] },
  })
  const msg1 = await waitFor(
    () => (lastMessageFrame(bob.frames)?.text === '开会了' ? lastMessageFrame(bob.frames) : undefined),
    'bob saw the mention message',
  )
  assert(
    Array.isArray(msg1?.mentions?.userIds) && msg1!.mentions!.userIds!.includes(bobAccount.id),
    '广播的消息带着结构化 mentions.userIds',
  )
  const bobPreview1 = await waitFor(() => lastPreviewFrame(bob.frames), 'bob saw a room_preview')
  assert(bobPreview1?.meta.unreadMention === true, 'Bob 被结构化提及 -> unreadMention=true')
  const bobbyPreview1 = await waitFor(() => lastPreviewFrame(bobby.frames), 'bobby saw a room_preview')
  assert(bobbyPreview1?.meta.unreadMention === false, 'Bobby 没被提及 -> unreadMention=false')
  const carolPreview1 = await waitFor(() => lastPreviewFrame(carol.frames), 'carol saw a room_preview')
  assert(carolPreview1?.meta.unreadMention === false, 'Carol 没被提及 -> unreadMention=false')
  await resetReaders(msg1!.id)

  // ===========================================================================
  console.log('\n[2] all=true 命中所有人类成员')
  bob.frames.length = 0
  bobby.frames.length = 0
  carol.frames.length = 0
  sendFrame(alice.ws, {
    type: 'send_message',
    roomId: room.id,
    text: '所有人注意',
    mentions: { all: true },
  })
  const msg2 = await waitFor(
    () => (lastMessageFrame(bob.frames)?.text === '所有人注意' ? lastMessageFrame(bob.frames) : undefined),
    'bob saw the @all message',
  )
  assert(msg2?.mentions?.all === true, '广播的消息带着 mentions.all=true')
  const bobPreview2 = await waitFor(() => lastPreviewFrame(bob.frames), 'bob saw a room_preview')
  const bobbyPreview2 = await waitFor(() => lastPreviewFrame(bobby.frames), 'bobby saw a room_preview')
  const carolPreview2 = await waitFor(() => lastPreviewFrame(carol.frames), 'carol saw a room_preview')
  assert(bobPreview2?.meta.unreadMention === true, '@all -> Bob unreadMention=true')
  assert(bobbyPreview2?.meta.unreadMention === true, '@all -> Bobby unreadMention=true')
  assert(carolPreview2?.meta.unreadMention === true, '@all -> Carol unreadMention=true')
  await resetReaders(msg2!.id)

  // ===========================================================================
  console.log('\n[3] 越界剔除：提及一个不在本房的 id -> 静默剔除，无 error 帧')
  alice.frames.length = 0
  bob.frames.length = 0
  sendFrame(alice.ws, {
    type: 'send_message',
    roomId: room.id,
    text: '带一个越界 id',
    mentions: { userIds: [bobAccount.id, daveAccount.id] },
  })
  const msg3 = await waitFor(
    () => (lastMessageFrame(bob.frames)?.text === '带一个越界 id' ? lastMessageFrame(bob.frames) : undefined),
    'bob saw the message with an out-of-room id mixed in',
  )
  assert(
    JSON.stringify(msg3?.mentions?.userIds) === JSON.stringify([bobAccount.id]),
    '越界的 daveAccount.id 被静默剔除，只留下 bobAccount.id',
  )
  await sleep(150)
  assert(!lastErrorFrame(alice.frames), '没有因为越界 id 收到任何 error 帧')
  await resetReaders(msg3!.id)

  // ===========================================================================
  console.log('\n[4] 改名后结构化提及依然命中（R2 子串匹配的实锤坏 case，现在必须过）')
  bob.frames.length = 0
  sendFrame(alice.ws, {
    type: 'send_message',
    roomId: room.id,
    text: '改名前先艾特你', // deliberately does NOT even say "@Bob" in the text — proves it's id-driven, not text-driven
    mentions: { userIds: [bobAccount.id] },
  })
  const msg4 = await waitFor(
    () => (lastMessageFrame(bob.frames)?.text === '改名前先艾特你' ? lastMessageFrame(bob.frames) : undefined),
    'bob saw the pre-rename mention',
  )
  void msg4
  // Bob renames himself. Under the OLD substring scheme, the needle used for
  // HIS unreadMention lookup is derived from his CURRENT name every time —
  // so a rename between "mentioned" and "checked" would have made an
  // already-sent substring mention undetectable retroactively. Structured
  // mentions don't have this failure mode: judgment never touches the name.
  db.updateUserName(bobAccount.id, 'Bob改名后')
  // Force the server to recompute Bob's room_preview fresh (not just replay
  // a frame it already sent): have Carol send an unrelated plain message,
  // which fans a fresh room_preview out to every online member, Bob
  // included, computed against his CURRENT (renamed) account row.
  bob.frames.length = 0
  sendFrame(carol.ws, { type: 'send_message', roomId: room.id, text: '（无关消息，触发刷新）' })
  const bobPreview4 = await waitFor(() => lastPreviewFrame(bob.frames), 'renamed bob saw a fresh room_preview')
  assert(bobPreview4?.meta.unreadMention === true, '改名后，Bob 之前被结构化提及的消息依然让 unreadMention=true')
  const afterRenameLast = await waitFor(
    () => db.listRecentMessages(room.id, 1).find((m) => m.text === '（无关消息，触发刷新）'),
    'the unrelated message landed',
  )
  await resetReaders(afterRenameLast!.id)

  // ===========================================================================
  console.log('\n[5] 老消息子串兜底仍工作：无 mentions 字段的消息，文本子串命中依然生效')
  const legacyMessage: ChatMessage = {
    id: 'legacy-mention-msg',
    roomId: room.id,
    kind: 'user',
    senderId: aliceUser.id,
    senderName: 'Alice',
    text: '@Carol 老式子串提及',
    createdAt: Date.now(),
    // Deliberately NOT setting `mentions` — this simulates a message sent
    // before this column existed (mentions_json stays NULL at the storage
    // layer), which is exactly the fallback branch under test.
  }
  db.insertMessage(legacyMessage)
  carol.frames.length = 0
  sendFrame(alice.ws, { type: 'send_message', roomId: room.id, text: '（触发刷新2）' })
  const carolPreview5 = await waitFor(() => lastPreviewFrame(carol.frames), 'carol saw a fresh room_preview')
  assert(carolPreview5?.meta.unreadMention === true, '老消息的 "@Carol" 子串兜底依然让 Carol 的 unreadMention=true')
  const afterLegacyLast = await waitFor(
    () => db.listRecentMessages(room.id, 1).find((m) => m.text === '（触发刷新2）'),
    'the refresh-trigger message landed',
  )
  await resetReaders(afterLegacyLast!.id)

  // ===========================================================================
  console.log('\n[6] 名字互为子串不再误命中（新消息）：只结构化提及 Bobby，文本含 "@Bob" 子串，Bob 不应命中')
  bob.frames.length = 0
  bobby.frames.length = 0
  sendFrame(alice.ws, {
    type: 'send_message',
    roomId: room.id,
    text: '@Bobby 早上好', // "@Bobby" contains "@Bob" as a literal substring
    mentions: { userIds: [bobbyAccount.id] }, // structurally targets ONLY Bobby
  })
  const msg6 = await waitFor(
    () => (lastMessageFrame(bobby.frames)?.text === '@Bobby 早上好' ? lastMessageFrame(bobby.frames) : undefined),
    'bobby saw the structured mention',
  )
  const bobPreview6 = await waitFor(() => lastPreviewFrame(bob.frames), 'bob saw a room_preview')
  const bobbyPreview6 = await waitFor(() => lastPreviewFrame(bobby.frames), 'bobby saw a room_preview')
  assert(
    bobPreview6?.meta.unreadMention === false,
    '结构化消息只信 id：Bob 的名字虽是 "@Bobby" 的子串，但没被列进 userIds，不误命中',
  )
  assert(bobbyPreview6?.meta.unreadMention === true, 'Bobby 确实被结构化提及了')
  await resetReaders(msg6!.id)

  // ===========================================================================
  console.log('\n[7] 序列化往返：room_history 里的 mentions 与live 广播一致')
  const freshJoin = await join(aliceToken, room.id)
  const historyFrame = freshJoin.frames.find((f) => f.type === 'room_history') as
    | { type: 'room_history'; messages: ChatMessage[] }
    | undefined
  assert(Boolean(historyFrame), '拿到了 room_history 帧')
  const historyMsg1 = historyFrame?.messages.find((m) => m.id === msg1!.id)
  assert(
    Array.isArray(historyMsg1?.mentions?.userIds) && historyMsg1!.mentions!.userIds!.includes(bobAccount.id),
    'room_history 里 [1] 的消息带着正确的 mentions.userIds',
  )
  const historyMsg2 = historyFrame?.messages.find((m) => m.id === msg2!.id)
  assert(historyMsg2?.mentions?.all === true, 'room_history 里 [2] 的消息带着正确的 mentions.all')
  const historyLegacy = historyFrame?.messages.find((m) => m.id === legacyMessage.id)
  assert(historyLegacy?.mentions === undefined, 'room_history 里老消息没有 mentions 字段')
  freshJoin.ws.close()

  // ===========================================================================
  console.log(`\n${passed} passed, ${failed} failed`)
  alice.ws.close()
  bob.ws.close()
  bobby.ws.close()
  carol.ws.close()
  await app.close()
  db.sqlite.close()
  fs.rmSync(tmp, { recursive: true, force: true })
  if (failed > 0) process.exit(1)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
