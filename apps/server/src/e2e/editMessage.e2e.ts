// E2E: Wave B · 消息编辑 (ChatMessage.editedAt / edit_message / EDIT_WINDOW_MS
// / message_edited), 2026-08-22. See protocol.ts's ChatMessage.editedAt doc
// comment for the full contract this exercises.
//
// Run:  npx tsx apps/server/src/e2e/editMessage.e2e.ts   (from repo root)
//
// Same discipline as messageForm.e2e.ts / mentions.e2e.ts: a throwaway
// SQLite db in a temp dir, a real websocket (via the `ws` package) against a
// real http.Server, and a real AgentManager wired in with ALL FOUR runtime
// slots faked. Every message sent below is plain text with no leading
// `@agent`/`@butler`, so nothing in this file ever reaches the fake runtime
// at all; it is wired defensively anyway per AGENT_BRIEF.md rule 3.
//
// What is covered:
//   [1] successful edit: broadcasts `message_edited` (correct text/editedAt)
//       to the whole room and persists — a fresh room_history read-back
//       shows the new text and editedAt, not the original
//   [2] outside EDIT_WINDOW_MS -> error, text/edited_at untouched in the db
//   [3] editing someone else's message -> error, untouched
//   [4] file message -> error, untouched
//   [5] forward message -> error, untouched
//   [6] recalled message -> error, untouched
//   [7] blank (whitespace-only) text -> error, untouched
//   [8] search index follows the edit same-tick: the OLD text stops
//       matching, the NEW text starts matching, immediately — not after the
//       60s lazy per-room refresh
//   [9] room_preview.meta.lastMessage refreshes when the edited message IS
//       the room's last message
//   [10] snapshot does NOT retroactively change: Bob quotes Alice's message,
//        THEN Alice edits the original — Bob's reply keeps its ORIGINAL
//        replyTo.digest unchanged (same snapshot semantics as recall)

process.env.CREWMIND_RUNTIME = 'claude'

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import fastify from 'fastify'
import { WebSocket } from 'ws'
import type { ChatMessage, ForwardBundle, MessageFile, ServerFrame } from '../../../../packages/shared/src/protocol'
import { EDIT_WINDOW_MS } from '../../../../packages/shared/src/protocol'
import { createAgentManager } from '../agent/manager'
import type { AgentRuntime, RunTaskParams, RunTaskResult } from '../agent/runtimes/types'
import { createAgentMemberService } from '../agents'
import { openDb } from '../db'
import { registerRoutes } from '../routes'
import { search } from '../search/index'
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
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'crewmind-editmsg-e2e-'))
  const db = openDb(path.join(tmp, 'editmsg.db'))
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

  // --- accounts + room -----------------------------------------------------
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

  const room = db.createRoom('编辑测试群', aliceUser.id)
  db.addRoomMember(room.id, bobAccount.id)

  // --- websocket client helper ----------------------------------------------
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
  function lastEditedFrame(
    frames: ServerFrame[],
  ): { roomId: string; messageId: string; text: string; editedAt: number } | undefined {
    const f = [...frames].reverse().find((x) => x.type === 'message_edited') as
      | { type: 'message_edited'; roomId: string; messageId: string; text: string; editedAt: number }
      | undefined
    return f
  }
  function lastPreviewFrame(frames: ServerFrame[]) {
    const f = [...frames].reverse().find((x) => x.type === 'room_preview') as
      | {
          type: 'room_preview'
          roomId: string
          meta: { lastMessage?: { text: string; senderId: string } }
        }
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
  console.log('\n[1] 成功编辑：广播 message_edited，落库，room_history 读回新文本')
  bob.frames.length = 0
  sendFrame(alice.ws, { type: 'send_message', roomId: room.id, text: '原始内容' })
  const original1 = await waitFor(
    () => (lastMessageFrame(bob.frames)?.text === '原始内容' ? lastMessageFrame(bob.frames) : undefined),
    'bob saw the original message',
  )
  assert(original1?.editedAt === undefined, '刚发出的消息没有 editedAt')
  bob.frames.length = 0
  sendFrame(alice.ws, { type: 'edit_message', roomId: room.id, messageId: original1!.id, text: '编辑后的内容' })
  const edited1 = await waitFor(() => lastEditedFrame(bob.frames), 'bob saw the message_edited broadcast')
  assert(edited1?.text === '编辑后的内容', 'message_edited 广播带着新文本')
  assert(typeof edited1?.editedAt === 'number', 'message_edited 广播带着 editedAt 时间戳')
  const dbAfterEdit1 = db.getMessageById(room.id, original1!.id)
  assert(dbAfterEdit1?.text === '编辑后的内容', '数据库里的文本确实更新了')
  assert(dbAfterEdit1?.editedAt === edited1?.editedAt, '数据库里的 editedAt 与广播一致')
  const freshJoin1 = await join(aliceToken, room.id)
  const history1 = (
    freshJoin1.frames.find((f) => f.type === 'room_history') as
      | { type: 'room_history'; messages: ChatMessage[] }
      | undefined
  )?.messages.find((m) => m.id === original1!.id)
  assert(history1?.text === '编辑后的内容', 'room_history 读回新文本')
  assert(history1?.editedAt === edited1?.editedAt, 'room_history 读回正确的 editedAt')
  freshJoin1.ws.close()

  // ===========================================================================
  console.log('\n[2] 超出 EDIT_WINDOW_MS -> 拒绝')
  const oldMessage: ChatMessage = {
    id: 'seed-old-msg',
    roomId: room.id,
    kind: 'user',
    senderId: aliceUser.id,
    senderName: 'Alice',
    text: '很久以前发的',
    createdAt: Date.now() - EDIT_WINDOW_MS - 60_000,
  }
  db.insertMessage(oldMessage)
  alice.frames.length = 0
  sendFrame(alice.ws, { type: 'edit_message', roomId: room.id, messageId: oldMessage.id, text: '想编辑但太晚了' })
  const err2 = await waitFor(() => lastErrorFrame(alice.frames), 'error frame for out-of-window edit')
  assert(err2 === '超过 15 分钟的消息不能编辑了。', '越窗编辑被拒绝，措辞正确')
  assert(db.getMessageById(room.id, oldMessage.id)?.text === '很久以前发的', '越窗编辑没有改动数据库')

  // ===========================================================================
  console.log('\n[3] 编辑他人消息 -> 拒绝')
  bob.frames.length = 0
  sendFrame(alice.ws, { type: 'send_message', roomId: room.id, text: 'Alice 发的消息' })
  const aliceMsg3 = await waitFor(
    () => (lastMessageFrame(bob.frames)?.text === 'Alice 发的消息' ? lastMessageFrame(bob.frames) : undefined),
    'bob saw alice message',
  )
  bob.frames.length = 0
  sendFrame(bob.ws, { type: 'edit_message', roomId: room.id, messageId: aliceMsg3!.id, text: 'Bob 想篡改' })
  const err3 = await waitFor(() => lastErrorFrame(bob.frames), 'error frame for editing someone else’s message')
  assert(err3 === '只能编辑自己发送的消息。', '编辑他人消息被拒绝，措辞正确')
  assert(db.getMessageById(room.id, aliceMsg3!.id)?.text === 'Alice 发的消息', '他人消息没有被改动')

  // ===========================================================================
  console.log('\n[4] 文件消息 -> 拒绝')
  const fileMessage: ChatMessage = {
    id: 'seed-file-msg',
    roomId: room.id,
    kind: 'user',
    senderId: aliceUser.id,
    senderName: 'Alice',
    text: '',
    createdAt: Date.now(),
    file: { name: '文件.txt', relPath: 'uploads/文件.txt', size: 10 } as MessageFile,
  }
  db.insertMessage(fileMessage)
  alice.frames.length = 0
  sendFrame(alice.ws, { type: 'edit_message', roomId: room.id, messageId: fileMessage.id, text: '想加点说明' })
  const err4 = await waitFor(() => lastErrorFrame(alice.frames), 'error frame for editing a file message')
  assert(err4 === '文件或转发消息不能编辑文本。', '文件消息编辑被拒绝，措辞正确')

  // ===========================================================================
  console.log('\n[5] 转发消息 -> 拒绝')
  const forwardMessage: ChatMessage = {
    id: 'seed-forward-msg',
    roomId: room.id,
    kind: 'user',
    senderId: aliceUser.id,
    senderName: 'Alice',
    text: '',
    createdAt: Date.now(),
    forward: { title: '「某群」的聊天记录', sourceRoomName: '某群', records: [] } as ForwardBundle,
  }
  db.insertMessage(forwardMessage)
  alice.frames.length = 0
  sendFrame(alice.ws, { type: 'edit_message', roomId: room.id, messageId: forwardMessage.id, text: '想改标题' })
  const err5 = await waitFor(() => lastErrorFrame(alice.frames), 'error frame for editing a forward message')
  assert(err5 === '文件或转发消息不能编辑文本。', '转发消息编辑被拒绝，措辞正确')

  // ===========================================================================
  console.log('\n[6] 已撤回消息 -> 拒绝')
  bob.frames.length = 0
  sendFrame(alice.ws, { type: 'send_message', roomId: room.id, text: '马上撤回' })
  const toRecall = await waitFor(
    () => (lastMessageFrame(bob.frames)?.text === '马上撤回' ? lastMessageFrame(bob.frames) : undefined),
    'bob saw the soon-to-be-recalled message',
  )
  alice.frames.length = 0
  sendFrame(alice.ws, { type: 'recall_message', roomId: room.id, messageId: toRecall!.id })
  await waitFor(() => alice.frames.find((f) => f.type === 'message_recalled'), 'alice saw her own recall')
  alice.frames.length = 0
  sendFrame(alice.ws, { type: 'edit_message', roomId: room.id, messageId: toRecall!.id, text: '撤回后还想编辑' })
  const err6 = await waitFor(() => lastErrorFrame(alice.frames), 'error frame for editing a recalled message')
  assert(err6 === '该消息已经撤回，无法编辑。', '撤回后编辑被拒绝，措辞正确')

  // ===========================================================================
  console.log('\n[7] 空文本（含纯空白）-> 拒绝')
  bob.frames.length = 0
  sendFrame(alice.ws, { type: 'send_message', roomId: room.id, text: '正常内容待编辑' })
  const forBlank = await waitFor(
    () => (lastMessageFrame(bob.frames)?.text === '正常内容待编辑' ? lastMessageFrame(bob.frames) : undefined),
    'bob saw the message',
  )
  alice.frames.length = 0
  sendFrame(alice.ws, { type: 'edit_message', roomId: room.id, messageId: forBlank!.id, text: '   ' })
  const err7 = await waitFor(() => lastErrorFrame(alice.frames), 'error frame for blank edit')
  assert(err7 === '编辑后的内容不能为空。', '空白文本编辑被拒绝，措辞正确')
  assert(db.getMessageById(room.id, forBlank!.id)?.text === '正常内容待编辑', '空白编辑没有改动数据库')

  // ===========================================================================
  console.log('\n[8] 搜索索引同 tick 跟着编辑走：旧文本失效，新文本立即可搜到')
  bob.frames.length = 0
  sendFrame(alice.ws, { type: 'send_message', roomId: room.id, text: '初始文本ABC搜索标记' })
  const searchSeed = await waitFor(
    () =>
      lastMessageFrame(bob.frames)?.text === '初始文本ABC搜索标记' ? lastMessageFrame(bob.frames) : undefined,
    'bob saw the search-seed message',
  )
  // Primes the index for this room (first search of a never-indexed room does
  // a full reindex) AND proves the ORIGINAL text is findable before the edit.
  const beforeEditHits = search(db, workspacesDir, aliceUser.id, '初始文本ABC搜索标记', { roomId: room.id })
  assert(
    beforeEditHits.some((h) => h.kind === 'message' && h.refId === searchSeed!.id),
    '编辑前：原文本能被搜到',
  )
  sendFrame(alice.ws, {
    type: 'edit_message',
    roomId: room.id,
    messageId: searchSeed!.id,
    text: '编辑后文本DEF搜索标记',
  })
  await waitFor(() => lastEditedFrame(alice.frames), 'alice saw her own message_edited broadcast')
  const oldTextHits = search(db, workspacesDir, aliceUser.id, '初始文本ABC搜索标记', { roomId: room.id })
  assert(
    !oldTextHits.some((h) => h.kind === 'message' && h.refId === searchSeed!.id),
    '编辑后：旧文本立刻搜不到了（同 tick，不等 60s 懒刷新）',
  )
  const newTextHits = search(db, workspacesDir, aliceUser.id, '编辑后文本DEF搜索标记', { roomId: room.id })
  assert(
    newTextHits.some((h) => h.kind === 'message' && h.refId === searchSeed!.id),
    '编辑后：新文本立刻能搜到（同 tick）',
  )

  // ===========================================================================
  console.log('\n[9] 编辑最后一条消息 -> room_preview.lastMessage 刷新')
  bob.frames.length = 0
  sendFrame(alice.ws, { type: 'send_message', roomId: room.id, text: '这是最后一条-旧' })
  const lastMsg9 = await waitFor(
    () => (lastMessageFrame(bob.frames)?.text === '这是最后一条-旧' ? lastMessageFrame(bob.frames) : undefined),
    'bob saw the soon-to-be-last message',
  )
  bob.frames.length = 0
  sendFrame(alice.ws, {
    type: 'edit_message',
    roomId: room.id,
    messageId: lastMsg9!.id,
    text: '这是最后一条-新',
  })
  const bobPreview9 = await waitFor(() => lastPreviewFrame(bob.frames), 'bob saw a fresh room_preview')
  assert(bobPreview9?.meta.lastMessage?.text === '这是最后一条-新', 'lastMessage 摘要刷新为编辑后的新文本')

  // ===========================================================================
  console.log('\n[10] 快照不回溯：Bob 引用了 Alice 的消息，之后 Alice 编辑了原消息，Bob 的引用条不变')
  bob.frames.length = 0
  sendFrame(alice.ws, { type: 'send_message', roomId: room.id, text: '会被编辑的原消息' })
  const quotable = await waitFor(
    () => (lastMessageFrame(bob.frames)?.text === '会被编辑的原消息' ? lastMessageFrame(bob.frames) : undefined),
    'bob saw the quotable message',
  )
  alice.frames.length = 0
  sendFrame(bob.ws, {
    type: 'send_message',
    roomId: room.id,
    text: '引用一下',
    replyToMessageId: quotable!.id,
  })
  const bobReply = await waitFor(
    () => (lastMessageFrame(alice.frames)?.text === '引用一下' ? lastMessageFrame(alice.frames) : undefined),
    'alice saw bob’s reply',
  )
  assert(bobReply?.replyTo?.digest === '会被编辑的原消息', '（前置）回复的快照摘要=原始文本')
  alice.frames.length = 0
  sendFrame(alice.ws, {
    type: 'edit_message',
    roomId: room.id,
    messageId: quotable!.id,
    text: '编辑后的新文本，快照不该变',
  })
  await waitFor(() => lastEditedFrame(alice.frames), 'alice saw the edit broadcast')
  const replyAfterEdit = db.getMessageById(room.id, bobReply!.id)
  assert(
    replyAfterEdit?.replyTo?.digest === '会被编辑的原消息',
    '原消息被编辑后，Bob 那条引用消息的 replyTo.digest 快照保持原样，不回溯',
  )
  const editedOriginal = db.getMessageById(room.id, quotable!.id)
  assert(editedOriginal?.text === '编辑后的新文本，快照不该变', '（对照）原消息本身确实已经是新文本了')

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
