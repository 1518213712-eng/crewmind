// E2E: S2 · 成员私聊服务端 — protocol.ts Room.kind 'dm' + POST /api/dm (2026-08-21).
//
// Run:  npx tsx apps/server/src/e2e/dm.e2e.ts   (from repo root)
//
// Same discipline as workbench.e2e.ts / capabilityPrompt.e2e.ts: throwaway
// SQLite databases in a temp dir, no real model ever contacted, no money
// spent. `process.env.CREWMIND_RUNTIME` is pinned before any server module
// import, and every one of the four runtime slots (claude/codex/openai/
// harness) is overridden with an in-process fake — overriding only one would
// still risk a real vendor call, since routing does not read
// CREWMIND_RUNTIME.
//
// Unlike workbench.e2e.ts, section [4] below DOES open a real websocket (via
// the `ws` package, already a server dependency) against a real
// `http.Server` — because the one thing worth distrusting here is whether a
// bare `@agent`/`@butler` mention inside a dm room actually fails to start a
// task. That path lives in wsHub.ts's `send_message` handler, not behind any
// REST surface, so it can only be exercised end-to-end. The AgentManager
// underneath is real (same fake-runtime trick as workbench.e2e.ts) so the
// assertion is "no task ever gets created", not "the fake never got called".
//
// What is covered:
//   [1] REST: POST /api/dm — idempotent creation, all four rejection paths
//       (self / not-found / not-visible / agent), no welcome message, no
//       agent hired
//   [2] Guards at the routes layer: add/remove member 400, hire-agent 400,
//       model-switch (PATCH) 400, compact 400, archive 400, room-capability
//       PUT 400 — all against a dm room, none of it touching manager.ts
//   [3] REST regression: messages history, files (write + list), forward
//       into a dm room, search covering a dm room — existing room mechanics,
//       unmodified, exercised against a 'dm' room
//   [4] Live websocket regression + guard: plain message send, mark_read,
//       room_preview and recall all work in a dm room exactly like any other
//       room; a bare `@agent` mention in a dm room persists as plain text and
//       starts NO task, while the identical mention in an ordinary group room
//       (same server, same fake runtime) DOES start one — proving the guard
//       is dm-specific, not a global regression

process.env.CREWMIND_RUNTIME = 'claude'

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import multipart from '@fastify/multipart'
import fastify from 'fastify'
import { WebSocket } from 'ws'
import type { ChatMessage, ServerFrame } from '../../../../packages/shared/src/protocol'
import { createAgentManager } from '../agent/manager'
import type { AgentRuntime, RunTaskParams, RunTaskResult } from '../agent/runtimes/types'
import { createAgentMemberService } from '../agents'
import { openDb } from '../db'
import { registerRoutes } from '../routes'
import { registerAgentRoutes } from '../routes/agents'
import { registerRoomCapabilityRoutes } from '../routes/roomCapabilities'
import { registerSearchRoutes } from '../routes/search'
import { createWsHub } from '../wsHub'

// --- tiny harness ----------------------------------------------------------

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

/** Hand-built multipart/form-data body — small enough not to need a dependency. */
function buildMultipartBody(fieldName: string, filename: string, content: string) {
  const boundary = `----crewmindE2eBoundary${Math.random().toString(16).slice(2)}`
  const CRLF = '\r\n'
  const body =
    `--${boundary}${CRLF}` +
    `Content-Disposition: form-data; name="${fieldName}"; filename="${filename}"${CRLF}` +
    `Content-Type: text/plain${CRLF}${CRLF}` +
    content +
    CRLF +
    `--${boundary}--${CRLF}`
  return { body: Buffer.from(body, 'utf8'), contentType: `multipart/form-data; boundary=${boundary}` }
}

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'crewmind-dm-e2e-'))

  // ===========================================================================
  // [1] + [2] + [3]: REST, over app.inject — no network, no websocket.
  // ===========================================================================
  console.log('\n[1] REST：POST /api/dm 行为矩阵')
  const restDb = openDb(path.join(tmp, 'rest.db'))
  const workspacesDir1 = path.join(tmp, 'workspaces1')
  fs.mkdirSync(workspacesDir1, { recursive: true })
  const restAgents = createAgentMemberService({
    db: restDb,
    broadcastEvent: () => {},
    broadcastMessage: () => {},
  })
  const app = fastify({ logger: false })
  await app.register(multipart, { limits: { fileSize: 200 * 1024 * 1024 } })
  registerRoutes(app, {
    db: restDb,
    workspacesDir: workspacesDir1,
    listRoomTasks: () => [],
    hireDefaultAgent: (roomId, invitedBy) => restAgents.hireDefaultAgent(roomId, invitedBy),
    getAgentMember: (agentMemberId) => restAgents.get(agentMemberId),
  })
  registerAgentRoutes(app, { db: restDb, agents: restAgents })
  registerRoomCapabilityRoutes(app, { db: restDb })
  registerSearchRoutes(app, { db: restDb, workspacesDir: workspacesDir1 })
  await app.ready()

  // Alice is the bootstrap account (first registration on a fresh db needs no
  // invite code — accounts/service.ts).
  const aliceReg = await app.inject({
    method: 'POST',
    url: '/api/auth/register',
    payload: { name: 'Alice', password: 'password123' },
  })
  const { token: aliceToken, user: aliceUser } = JSON.parse(aliceReg.body) as {
    token: string
    user: { id: string; name: string }
  }
  const aliceAuth = { authorization: `Bearer ${aliceToken}` }

  // Bob and Carol are minted directly against the db (same trick
  // workbench.e2e.ts uses for its 「路人」 account) so post-bootstrap
  // invite-code gating never enters into it.
  const bobAccount = restDb.createAccount({ name: 'Bob', passwordHash: 'x', salt: 'x' })
  const { token: bobToken } = restDb.createSession(bobAccount.id)
  const bobAuth = { authorization: `Bearer ${bobToken}` }
  // Carol shares NO room with Alice — the "not visible" case.
  const carolAccount = restDb.createAccount({ name: 'Carol', passwordHash: 'x', salt: 'x' })

  // A plain group room with Alice + Bob so the two of them satisfy the
  // "share at least one live room" visibility gate.
  const groupRes = await app.inject({
    method: 'POST',
    url: '/api/rooms',
    headers: aliceAuth,
    payload: { name: '共同群' },
  })
  const { room: groupRoom } = JSON.parse(groupRes.body) as { room: { id: string } }
  await app.inject({
    method: 'POST',
    url: `/api/rooms/${groupRoom.id}/members`,
    headers: aliceAuth,
    payload: { userId: bobAccount.id },
  })

  // A real hired colleague in that group room, to exercise the "against an
  // agent" rejection with the actual agent-lookup path (getAgentMember),
  // not a hand-rolled id.
  const hiredAgent = restAgents.hireDefaultAgent(groupRoom.id, aliceUser.name)
  if (!hiredAgent) throw new Error('setup failed: could not hire a default agent for the group room')

  // 回归（workbench.e2e.ts 加了对称的"workbench 不发这条"断言）：普通群聊
  // 缺省雇人的路径不受影响，群聊语义的系统消息照常发出。
  const groupHireMessages = restDb.listRecentMessages(groupRoom.id, 20)
  assert(
    groupHireMessages.some((m) => m.text.includes('已自动为你们雇了') && m.text.includes('小柯会安排')),
    '普通群聊缺省雇人仍然发群聊语义的系统消息（workbench 分流不影响这条路径）',
  )

  // -- self --------------------------------------------------------------
  const selfRes = await app.inject({
    method: 'POST',
    url: '/api/dm',
    headers: aliceAuth,
    payload: { userId: aliceUser.id },
  })
  assert(selfRes.statusCode === 400, 'POST /api/dm 对自己 400')

  // -- not found -----------------------------------------------------------
  const notFoundRes = await app.inject({
    method: 'POST',
    url: '/api/dm',
    headers: aliceAuth,
    payload: { userId: 'no-such-user-id-at-all' },
  })
  assert(notFoundRes.statusCode === 404, 'POST /api/dm 对不存在的 userId 404')

  // -- not visible (Carol is a real user, but shares no room with Alice) --
  const notVisibleRes = await app.inject({
    method: 'POST',
    url: '/api/dm',
    headers: aliceAuth,
    payload: { userId: carolAccount.id },
  })
  assert(notVisibleRes.statusCode === 404, 'POST /api/dm 对可见性隔离之外的用户 404（真实存在但不同房）')

  // -- agent ----------------------------------------------------------------
  const agentRes = await app.inject({
    method: 'POST',
    url: '/api/dm',
    headers: aliceAuth,
    payload: { userId: hiredAgent.id },
  })
  assert(agentRes.statusCode === 400, 'POST /api/dm 对 agent id 400')

  // -- happy path + idempotency + no welcome + no agent ----------------------
  const dmRes1 = await app.inject({
    method: 'POST',
    url: '/api/dm',
    headers: aliceAuth,
    payload: { userId: bobAccount.id },
  })
  assert(dmRes1.statusCode === 200, 'POST /api/dm 正常创建 200')
  const { room: dmRoom1 } = JSON.parse(dmRes1.body) as {
    room: { id: string; kind?: string; name: string; memberIds: string[] }
  }
  assert(dmRoom1.kind === 'dm', 'room.kind 落地为 dm')
  assert(
    dmRoom1.memberIds.length === 2 &&
      dmRoom1.memberIds.includes(aliceUser.id) &&
      dmRoom1.memberIds.includes(bobAccount.id),
    'dm 房成员恰好是双方两人',
  )
  assert(
    dmRoom1.name.includes('Alice') && dmRoom1.name.includes('Bob'),
    'name 兜底存两人名字组合',
  )

  const dmRes2 = await app.inject({
    method: 'POST',
    url: '/api/dm',
    headers: aliceAuth,
    payload: { userId: bobAccount.id },
  })
  const { room: dmRoom2 } = JSON.parse(dmRes2.body) as { room: { id: string } }
  assert(dmRes2.statusCode === 200 && dmRoom2.id === dmRoom1.id, '重复调用幂等，返回同一间 dm 房')

  // Idempotency from the OTHER direction too — order of the pair must not matter.
  const dmRes3 = await app.inject({
    method: 'POST',
    url: '/api/dm',
    headers: bobAuth,
    payload: { userId: aliceUser.id },
  })
  const { room: dmRoom3 } = JSON.parse(dmRes3.body) as { room: { id: string } }
  assert(dmRes3.statusCode === 200 && dmRoom3.id === dmRoom1.id, '反方向调用同样幂等，还是同一间房')

  const dmMessagesAfterCreate = restDb.listRecentMessages(dmRoom1.id, 50)
  assert(dmMessagesAfterCreate.length === 0, '创建 dm 房不发任何管家欢迎消息（消息数为 0）')
  assert(restAgents.list(dmRoom1.id, 'all').length === 0, '创建 dm 房不雇任何 agent（agent 列表为空）')
  const agentsListRes = await app.inject({
    method: 'GET',
    url: `/api/rooms/${dmRoom1.id}/agents`,
    headers: aliceAuth,
  })
  assert(
    agentsListRes.statusCode === 200 && (JSON.parse(agentsListRes.body) as { agents: unknown[] }).agents.length === 0,
    'GET .../agents 对 dm 房返回空列表（只读端点，未被 dm 守卫拦截，属预期）',
  )

  console.log('\n[2] 守卫：dm 房的成员/agent 相关端点一律 400')
  const addMemberRes = await app.inject({
    method: 'POST',
    url: `/api/rooms/${dmRoom1.id}/members`,
    headers: aliceAuth,
    payload: { userId: carolAccount.id },
  })
  assert(addMemberRes.statusCode === 400, 'POST .../members 对 dm 房 400')

  const removeMemberRes = await app.inject({
    method: 'DELETE',
    url: `/api/rooms/${dmRoom1.id}/members/${bobAccount.id}`,
    headers: aliceAuth,
  })
  assert(removeMemberRes.statusCode === 400, 'DELETE .../members/:userId 对 dm 房 400')

  const hireRes = await app.inject({
    method: 'POST',
    url: `/api/rooms/${dmRoom1.id}/agents`,
    headers: aliceAuth,
    payload: { name: '想硬雇一个' },
  })
  assert(hireRes.statusCode === 400, 'POST .../agents（雇 agent）对 dm 房 400')

  const patchRes = await app.inject({
    method: 'PATCH',
    url: `/api/rooms/${dmRoom1.id}/agents/bogus-agent-id`,
    headers: aliceAuth,
    payload: { model: 'gpt-5' },
  })
  assert(patchRes.statusCode === 400, 'PATCH .../agents/:id（换模型）对 dm 房 400（守卫先于 agent 是否存在的检查）')

  const compactRes = await app.inject({
    method: 'POST',
    url: `/api/rooms/${dmRoom1.id}/agents/bogus-agent-id/compact`,
    headers: aliceAuth,
  })
  assert(compactRes.statusCode === 400, 'POST .../agents/:id/compact 对 dm 房 400')

  const archiveRes = await app.inject({
    method: 'POST',
    url: `/api/rooms/${dmRoom1.id}/agents/bogus-agent-id/archive`,
    headers: aliceAuth,
  })
  assert(archiveRes.statusCode === 400, 'POST .../agents/:id/archive 对 dm 房 400')

  const capRes = await app.inject({
    method: 'PUT',
    url: `/api/rooms/${dmRoom1.id}/capabilities`,
    headers: aliceAuth,
    payload: { kind: 'skill', capabilityId: 'whatever', enabled: true },
  })
  assert(capRes.statusCode === 400, 'PUT .../capabilities 对 dm 房 400')

  console.log('\n[3] REST 回归：既有房间机制在 dm 房里照常工作')

  // -- files: write straight into the workspace (same dir the real upload
  //    handler writes into), then confirm the read path (GET .../files) sees
  //    it — proves files.ts carries no kind gate, without needing to hand-roll
  //    a full multipart round trip for JUST the write side too.
  const filesListEmptyRes = await app.inject({
    method: 'GET',
    url: `/api/rooms/${dmRoom1.id}/files`,
    headers: aliceAuth,
  })
  assert(filesListEmptyRes.statusCode === 200, 'GET .../files 对 dm 房 200（workspace 已就绪）')

  const { body: uploadBody, contentType } = buildMultipartBody('file', 'note.txt', 'dm 房文件回归测试')
  const uploadRes = await app.inject({
    method: 'POST',
    url: `/api/rooms/${dmRoom1.id}/files`,
    headers: { ...aliceAuth, 'content-type': contentType },
    payload: uploadBody,
  })
  assert(uploadRes.statusCode === 200, 'POST .../files 真实 multipart 上传对 dm 房 200')
  const filesListRes = await app.inject({
    method: 'GET',
    url: `/api/rooms/${dmRoom1.id}/files`,
    headers: aliceAuth,
  })
  const { files: dmFiles } = JSON.parse(filesListRes.body) as { files: { relPath: string }[] }
  assert(
    dmFiles.some((f) => f.relPath.endsWith('note.txt')),
    'GET .../files 上传后能看到刚才那份文件',
  )

  // -- forward: source is the group room (has real messages already:
  //    hireDefaultAgent posted a system-ish "hired somebody" chat message),
  //    target is the dm room.
  const groupMessages = restDb.listRecentMessages(groupRoom.id, 50)
  assert(groupMessages.length > 0, '（前置条件）共同群里已有至少一条消息可供转发')
  const forwardRes = await app.inject({
    method: 'POST',
    url: `/api/rooms/${groupRoom.id}/forward`,
    headers: aliceAuth,
    payload: { targetRoomId: dmRoom1.id, messageIds: [groupMessages[0]!.id] },
  })
  assert(forwardRes.statusCode === 200, 'POST .../forward 群聊转发进 dm 房 200')
  const dmMessagesAfterForward = restDb.listRecentMessages(dmRoom1.id, 50)
  assert(
    dmMessagesAfterForward.some((m) => m.forward),
    'dm 房收到了一条带 forward 记录的转发消息',
  )

  // -- search: a distinctive keyword planted via the forwarded message's
  //    source text should be findable, scoped to the dm room.
  const searchRes = await app.inject({
    method: 'GET',
    url: `/api/search?q=${encodeURIComponent('note.txt')}&roomId=${dmRoom1.id}`,
    headers: aliceAuth,
  })
  assert(searchRes.statusCode === 200, 'GET /api/search 限定 dm 房 200')
  const { results: searchResults } = JSON.parse(searchRes.body) as { results: { kind: string }[] }
  assert(searchResults.length > 0, '搜索在 dm 房范围内命中了刚上传的文件')

  restDb.sqlite.close()

  // ===========================================================================
  // [4] Live websocket: plain IM mechanics + the `@agent`-in-a-dm-room guard.
  // ===========================================================================
  console.log('\n[4] 实时 ws：消息/已读/room_preview/撤回回归 + dm 房 @ 不起任务的守卫')
  {
    const wsDb = openDb(path.join(tmp, 'ws.db'))
    const workspacesDir2 = path.join(tmp, 'workspaces2')
    fs.mkdirSync(workspacesDir2, { recursive: true })

    const wsAgents = createAgentMemberService({
      db: wsDb,
      broadcastEvent: () => {},
      broadcastMessage: () => {},
    })

    // A fake runtime that just succeeds instantly — this test only cares
    // WHETHER a task gets created, not how it runs. Same "no real vendor
    // ever" discipline as workbench.e2e.ts: all four runtime slots faked.
    const fakeRuntime: AgentRuntime = {
      name: 'fake',
      async runTask(_params: RunTaskParams): Promise<RunTaskResult> {
        return { ok: true, resultText: '完成了。', costUsd: null, durationMs: 1 }
      },
    }

    const manager = createAgentManager({
      db: wsDb,
      workspacesDir: workspacesDir2,
      agents: wsAgents,
      broadcastEvent: () => {},
      broadcastMessage: () => {},
      broadcastItemDelta: () => {},
      maxParallelTasks: 4,
      conflictTimeoutMs: 800,
      injectKnowledge: false,
      chatContextMessages: 0,
      runtimeOverrides: { claude: fakeRuntime, codex: fakeRuntime, openai: fakeRuntime, harness: fakeRuntime },
    })

    const wsApp = fastify({ logger: false })
    registerRoutes(wsApp, {
      db: wsDb,
      workspacesDir: workspacesDir2,
      listRoomTasks: (roomId) => manager.listRoomTasks(roomId),
      getAgentMember: (agentMemberId) => wsAgents.get(agentMemberId),
    })
    await wsApp.listen({ port: 0, host: '127.0.0.1' })
    const address = wsApp.server.address()
    if (!address || typeof address === 'string') throw new Error('expected a bound TCP address')
    const port = address.port

    const hub = createWsHub(wsApp.server, {
      db: wsDb,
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
    void hub // referenced only to keep it alive / satisfy lint; all wiring is via the deps callbacks above.

    // -- accounts + rooms ----------------------------------------------------
    const aliceReg2 = await wsApp.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { name: 'Alice2', password: 'password123' },
    })
    const { token: aliceToken2, user: aliceUser2 } = JSON.parse(aliceReg2.body) as {
      token: string
      user: { id: string; name: string }
    }
    const bobAccount2 = wsDb.createAccount({ name: 'Bob2', passwordHash: 'x', salt: 'x' })
    const { token: bobToken2 } = wsDb.createSession(bobAccount2.id)

    // Ordinary group room, Alice2 + Bob2 both members, so (a) they satisfy the
    // dm visibility gate and (b) it doubles as the "control" room proving
    // `@agent` normally DOES start a task on this exact server/manager.
    const groupRoom2 = wsDb.createRoom('对照组的普通群', aliceUser2.id)
    wsDb.addRoomMember(groupRoom2.id, bobAccount2.id)
    const provider = wsDb.createProvider({
      name: '假 provider',
      kind: 'api',
      wire: 'openai',
      baseUrl: 'https://example.invalid/v1',
      apiKey: 'sk-fake-0000000000000000',
      models: ['fake-model'],
    })
    wsDb.updateRoomModel(groupRoom2.id, provider.id, 'fake-model')

    const dmRoom2 = wsDb.createRoom(`${aliceUser2.name} / ${bobAccount2.name}`, aliceUser2.id, false, {
      kind: 'dm',
    })
    wsDb.addRoomMember(dmRoom2.id, bobAccount2.id)
    // Same provider pin on the dm room so, if the guard in wsHub.ts were
    // somehow absent, the fake runtime really would be reachable — the
    // absence of a task is NOT explained by "no provider configured".
    wsDb.updateRoomModel(dmRoom2.id, provider.id, 'fake-model')

    // -- websocket client helper ---------------------------------------------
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

    const alice = await connect()
    sendFrame(alice.ws, { type: 'auth', token: aliceToken2 })
    await waitFor(() => alice.frames.find((f) => f.type === 'authed'), 'alice authed')
    sendFrame(alice.ws, { type: 'join_room', roomId: dmRoom2.id })
    await waitFor(() => alice.frames.find((f) => f.type === 'room_history'), 'alice joined dm room')

    const bob = await connect()
    sendFrame(bob.ws, { type: 'auth', token: bobToken2 })
    await waitFor(() => bob.frames.find((f) => f.type === 'authed'), 'bob authed')
    sendFrame(bob.ws, { type: 'join_room', roomId: dmRoom2.id })
    await waitFor(() => bob.frames.find((f) => f.type === 'room_history'), 'bob joined dm room')

    // -- plain message: send + broadcast + room_preview -----------------------
    sendFrame(alice.ws, { type: 'send_message', roomId: dmRoom2.id, text: '在吗，dm 里说句话' })
    const bobSawMessage = await waitFor(
      () => bob.frames.find((f) => f.type === 'message' && (f as { message: ChatMessage }).message.text === '在吗，dm 里说句话'),
      'bob received the plain dm message',
    )
    assert(Boolean(bobSawMessage), '普通消息：dm 房广播到对方 socket')
    const aliceSawPreview = await waitFor(
      () => alice.frames.find((f) => f.type === 'room_preview' && (f as { roomId: string }).roomId === dmRoom2.id),
      'alice got a room_preview after sending',
    )
    assert(Boolean(aliceSawPreview), 'room_preview：发送方发完立刻收到自己房间的预览刷新')

    // -- mark_read -------------------------------------------------------------
    const sentMessage = (
      bob.frames.find((f) => f.type === 'message' && (f as { message: ChatMessage }).message.text === '在吗，dm 里说句话') as
        | { type: 'message'; message: ChatMessage }
        | undefined
    )?.message
    if (!sentMessage) throw new Error('setup failed: could not recover the sent message id')
    bob.frames.length = 0
    sendFrame(bob.ws, { type: 'mark_read', roomId: dmRoom2.id, messageId: sentMessage.id })
    const bobPreviewAfterRead = await waitFor(
      () => bob.frames.find((f) => f.type === 'room_preview'),
      'bob got a room_preview after mark_read',
    )
    assert(
      Boolean(bobPreviewAfterRead) &&
        (bobPreviewAfterRead as { meta: { unreadCount: number } }).meta.unreadCount === 0,
      'mark_read：已读后 dm 房 unreadCount 归零',
    )

    // -- recall ------------------------------------------------------------
    alice.frames.length = 0
    bob.frames.length = 0
    sendFrame(alice.ws, { type: 'recall_message', roomId: dmRoom2.id, messageId: sentMessage.id })
    const bobSawRecall = await waitFor(
      () => bob.frames.find((f) => f.type === 'message_recalled'),
      'bob saw the recall broadcast',
    )
    assert(Boolean(bobSawRecall), '撤回：dm 房里撤回消息正常广播')
    assert(
      wsDb.getMessageById(dmRoom2.id, sentMessage.id)?.recalledAt !== undefined,
      '撤回：db 里的消息标记了 recalledAt',
    )

    // -- the guard: `@agent` in the dm room must NOT start a task -------------
    alice.frames.length = 0
    bob.frames.length = 0
    sendFrame(alice.ws, { type: 'send_message', roomId: dmRoom2.id, text: '@agent 帮我看看这份文档' })
    const dmMentionEcho = await waitFor(
      () =>
        bob.frames.find(
          (f) => f.type === 'message' && (f as { message: ChatMessage }).message.text === '@agent 帮我看看这份文档',
        ),
      'bob received the @agent text as a plain message',
    )
    assert(Boolean(dmMentionEcho), '`@agent` 在 dm 房里作为普通文本消息送达（不被特殊拦截，只是不触发派单）')
    // Give the (deliberately fake, near-instant) task pipeline every chance
    // to misbehave before asserting its absence.
    await sleep(300)
    assert(manager.listRoomTasks(dmRoom2.id).length === 0, 'dm 房里 `@agent` 之后任务列表仍为空——没有起任何任务')
    assert(wsAgents.list(dmRoom2.id, 'all').length === 0, 'dm 房里 `@agent` 之后 agent 列表仍为空——没有自动雇人')
    const taskUpdateFrame = [...alice.frames, ...bob.frames].find((f) => f.type === 'task_update')
    assert(!taskUpdateFrame, 'dm 房里 `@agent` 之后没有任何 task_update 帧广播出来')

    // -- control: the identical mention in an ordinary GROUP room DOES start
    //    a task on this same server/manager — proves the guard is scoped to
    //    dm rooms specifically, not a global regression that happens to make
    //    section [4] pass vacuously.
    const aliceInGroup = await connect()
    sendFrame(aliceInGroup.ws, { type: 'auth', token: aliceToken2 })
    await waitFor(() => aliceInGroup.frames.find((f) => f.type === 'authed'), 'alice authed (group)')
    sendFrame(aliceInGroup.ws, { type: 'join_room', roomId: groupRoom2.id })
    await waitFor(() => aliceInGroup.frames.find((f) => f.type === 'room_history'), 'alice joined group room')
    sendFrame(aliceInGroup.ws, { type: 'send_message', roomId: groupRoom2.id, text: '@agent 帮我看看这份文档' })
    const groupTaskStarted = await waitFor(
      () => manager.listRoomTasks(groupRoom2.id).length > 0 ? true : undefined,
      'a task actually starting in the plain group room',
    )
    assert(groupTaskStarted === true, '对照组：同一句 `@agent` 在普通群里确实起了任务（证明守卫是 dm 专属，不是整体失灵）')

    aliceInGroup.ws.close()
    alice.ws.close()
    bob.ws.close()
    await wsApp.close()
    wsDb.sqlite.close()
  }

  // ===========================================================================
  console.log(`\n${passed} passed, ${failed} failed`)
  fs.rmSync(tmp, { recursive: true, force: true })
  if (failed > 0) process.exit(1)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
