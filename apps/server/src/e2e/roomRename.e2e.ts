// E2E: 体验补全 F1 · 房间重命名 — PATCH /api/rooms/:id (2026-08-21).
//
// Run:  npx tsx apps/server/src/e2e/roomRename.e2e.ts   (from repo root)
//
// Same discipline as dm.e2e.ts: a throwaway SQLite db in a temp dir, no real
// model ever contacted. This endpoint never reaches the agent manager or any
// runtime at all — it is a pure REST/db path — so CREWMIND_RUNTIME pinning
// is defensive only (routes.ts imports nothing runtime-shaped), and there is
// no need for AgentManager or a live websocket here: `sendRoomUpsert` is a
// plain injected callback, stubbed and asserted on directly via app.inject.
//
// What is covered:
//   [1] 'chat' room: any member (not just the creator) can rename; a
//       kind:'system' "X 将群名改为“Y”" message lands in the room; every
//       member (including ones who did NOT make the call) gets a
//       `sendRoomUpsert` push
//   [2] 'workbench' room: the sole member can rename; no system message is
//       posted (a session renaming itself needs no announcement); a second
//       "member" manually forced into the room's membership row (bypassing
//       the normal 400 that POST /members would give) gets 403 — the
//       invariant is enforced by the endpoint itself, not just inferred from
//       membership
//   [3] 'dm' room: PATCH always 400, regardless of who calls it
//   [4] validation: empty/whitespace-only name 400, 61-char name 400,
//       exactly-60-char name 200 (boundary), unchanged name (no-op rename)
//       still 200 but does NOT post a duplicate system message
//   [5] cross-cutting: a non-member gets 404 (existing requireRoomMembership
//       convention — never confirms a room exists to an outsider)

process.env.CREWMIND_RUNTIME = 'claude'

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import fastify from 'fastify'
import { openDb } from '../db'
import { registerRoutes } from '../routes'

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

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'crewmind-rename-e2e-'))
  const db = openDb(path.join(tmp, 'rename.db'))
  const workspacesDir = path.join(tmp, 'workspaces')
  fs.mkdirSync(workspacesDir, { recursive: true })

  const roomUpsertCalls: Array<{ userId: string; roomId: string }> = []

  const app = fastify({ logger: false })
  registerRoutes(app, {
    db,
    workspacesDir,
    listRoomTasks: () => [],
    sendRoomUpsert: (userId, roomId) => {
      roomUpsertCalls.push({ userId, roomId })
    },
  })
  await app.ready()

  // Alice is the bootstrap account (no invite code needed on a fresh db).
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

  const bobAccount = db.createAccount({ name: 'Bob', passwordHash: 'x', salt: 'x' })
  const { token: bobToken } = db.createSession(bobAccount.id)
  const bobAuth = { authorization: `Bearer ${bobToken}` }

  const carolAccount = db.createAccount({ name: 'Carol', passwordHash: 'x', salt: 'x' })
  // Carol never joins any room below — used for the "non-member gets 404" case.

  // ===========================================================================
  console.log("\n[1] 'chat' 房：任何成员可改 + system 消息 + 全员 room_upsert")
  const chatRoomRes = await app.inject({
    method: 'POST',
    url: '/api/rooms',
    headers: aliceAuth,
    payload: { name: '原始群名' },
  })
  const { room: chatRoom } = JSON.parse(chatRoomRes.body) as { room: { id: string } }
  await app.inject({
    method: 'POST',
    url: `/api/rooms/${chatRoom.id}/members`,
    headers: aliceAuth,
    payload: { userId: bobAccount.id },
  })

  roomUpsertCalls.length = 0
  // Bob (NOT the creator) renames — chat semantics: any member may.
  const bobRenameRes = await app.inject({
    method: 'PATCH',
    url: `/api/rooms/${chatRoom.id}`,
    headers: bobAuth,
    payload: { name: '  新群名  ' },
  })
  assert(bobRenameRes.statusCode === 200, 'chat 房：非创建者成员 PATCH 200')
  const { room: renamedChatRoom } = JSON.parse(bobRenameRes.body) as { room: { name: string } }
  assert(renamedChatRoom.name === '新群名', 'chat 房：名字落地且两端空白已 trim')

  const chatMessagesAfterRename = db.listRecentMessages(chatRoom.id, 50)
  const systemMsg = chatMessagesAfterRename.find((m) => m.kind === 'system')
  assert(Boolean(systemMsg), 'chat 房：重命名后出现一条 kind:system 消息')
  assert(
    Boolean(systemMsg?.text.includes('Bob') && systemMsg?.text.includes('新群名')),
    'chat 房：system 消息文案含操作者名字与新群名',
  )

  assert(
    roomUpsertCalls.some((c) => c.userId === aliceUser.id && c.roomId === chatRoom.id) &&
      roomUpsertCalls.some((c) => c.userId === bobAccount.id && c.roomId === chatRoom.id),
    'chat 房：room_upsert 推送覆盖到全体成员（含没有发起改名的 Alice）',
  )

  // ===========================================================================
  console.log("\n[2] 'workbench' 房：唯一成员自改，无 system 消息；越权 403")
  const wbRoomRes = await app.inject({
    method: 'POST',
    url: '/api/rooms',
    headers: aliceAuth,
    payload: { name: '工作台会话', kind: 'workbench' },
  })
  const { room: wbRoom } = JSON.parse(wbRoomRes.body) as { room: { id: string; kind?: string } }
  assert(wbRoom.kind === 'workbench', '（前置条件）新建房 kind 落地为 workbench')

  const wbMessagesBefore = db.listRecentMessages(wbRoom.id, 50).length

  const wbSelfRenameRes = await app.inject({
    method: 'PATCH',
    url: `/api/rooms/${wbRoom.id}`,
    headers: aliceAuth,
    payload: { name: '合同对照表' },
  })
  assert(wbSelfRenameRes.statusCode === 200, 'workbench 房：唯一成员自改 200')
  const { room: renamedWbRoom } = JSON.parse(wbSelfRenameRes.body) as { room: { name: string } }
  assert(renamedWbRoom.name === '合同对照表', 'workbench 房：名字落地')

  const wbMessagesAfter = db.listRecentMessages(wbRoom.id, 50)
  assert(
    wbMessagesAfter.length === wbMessagesBefore,
    'workbench 房：重命名不新增任何消息（不发 system 消息）',
  )

  // Force a second "member" directly into the row — bypassing POST
  // /members's own 400 for workbench — to prove PATCH enforces the
  // sole-member invariant itself rather than trusting room shape.
  db.addRoomMember(wbRoom.id, carolAccount.id)
  const carolAccount2 = db.createAccount({ name: 'Carol2', passwordHash: 'x', salt: 'x' })
  void carolAccount2
  const { token: carolTokenForWb } = db.createSession(carolAccount.id)
  const carolRenameWbRes = await app.inject({
    method: 'PATCH',
    url: `/api/rooms/${wbRoom.id}`,
    headers: { authorization: `Bearer ${carolTokenForWb}` },
    payload: { name: '想改别人的会话' },
  })
  assert(carolRenameWbRes.statusCode === 403, 'workbench 房：非所有者（即便被强行塞进成员表）PATCH 403')
  db.removeRoomMember(wbRoom.id, carolAccount.id)

  // ===========================================================================
  console.log("\n[3] 'dm' 房：一律 400")
  const groupForDmRes = await app.inject({
    method: 'POST',
    url: '/api/rooms',
    headers: aliceAuth,
    payload: { name: '共同群（供 dm 可见性满足）' },
  })
  const { room: groupForDm } = JSON.parse(groupForDmRes.body) as { room: { id: string } }
  await app.inject({
    method: 'POST',
    url: `/api/rooms/${groupForDm.id}/members`,
    headers: aliceAuth,
    payload: { userId: bobAccount.id },
  })
  const dmRes = await app.inject({
    method: 'POST',
    url: '/api/dm',
    headers: aliceAuth,
    payload: { userId: bobAccount.id },
  })
  const { room: dmRoom } = JSON.parse(dmRes.body) as { room: { id: string } }
  const dmRenameRes = await app.inject({
    method: 'PATCH',
    url: `/api/rooms/${dmRoom.id}`,
    headers: aliceAuth,
    payload: { name: '想给 dm 起名' },
  })
  assert(dmRenameRes.statusCode === 400, 'dm 房：PATCH 一律 400')

  // ===========================================================================
  console.log('\n[4] 校验：空白、超长、边界 60 字、未改名不重复发消息')
  const emptyNameRes = await app.inject({
    method: 'PATCH',
    url: `/api/rooms/${chatRoom.id}`,
    headers: aliceAuth,
    payload: { name: '   ' },
  })
  assert(emptyNameRes.statusCode === 400, '空白/去空白后为空 400')

  const tooLongRes = await app.inject({
    method: 'PATCH',
    url: `/api/rooms/${chatRoom.id}`,
    headers: aliceAuth,
    payload: { name: '一'.repeat(61) },
  })
  assert(tooLongRes.statusCode === 400, '61 字超长 400')

  const exactly60Res = await app.inject({
    method: 'PATCH',
    url: `/api/rooms/${chatRoom.id}`,
    headers: aliceAuth,
    payload: { name: '一'.repeat(60) },
  })
  assert(exactly60Res.statusCode === 200, '恰好 60 字 200（边界内）')

  const messagesBeforeNoop = db.listRecentMessages(chatRoom.id, 50).length
  const noopRes = await app.inject({
    method: 'PATCH',
    url: `/api/rooms/${chatRoom.id}`,
    headers: aliceAuth,
    payload: { name: '一'.repeat(60) },
  })
  assert(noopRes.statusCode === 200, '改成同名（无变化）仍 200')
  const messagesAfterNoop = db.listRecentMessages(chatRoom.id, 50).length
  assert(messagesAfterNoop === messagesBeforeNoop, '改成同名不重复发 system 消息')

  // ===========================================================================
  console.log('\n[5] 非成员 PATCH 一个存在的房间 → 404（不暴露房间是否存在）')
  const carolAuth = { authorization: `Bearer ${db.createSession(carolAccount.id).token}` }
  const outsiderRes = await app.inject({
    method: 'PATCH',
    url: `/api/rooms/${chatRoom.id}`,
    headers: carolAuth,
    payload: { name: '外人改名' },
  })
  assert(outsiderRes.statusCode === 404, '非成员 PATCH 404')

  // ===========================================================================
  console.log(`\n${passed} passed, ${failed} failed`)
  db.sqlite.close()
  fs.rmSync(tmp, { recursive: true, force: true })
  if (failed > 0) process.exit(1)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
