// E2E: 会话层线 Wave A3/A4 · 置顶 + 免打扰 — GET/PUT /api/me/room-prefs
// (2026-08-21). See protocol.ts's GET/PUT /api/me/room-prefs comment for the
// contract this exercises: per-user, per-room, pure presentation, REST only
// (no WS frames), idempotent upsert with partial-field merge semantics.
//
// Run:  npx tsx apps/server/src/e2e/roomPrefs.e2e.ts   (from repo root)
//
// Same discipline as roomRename.e2e.ts: a throwaway SQLite db in a temp dir,
// no real model ever contacted. This endpoint never reaches the agent
// manager or any runtime at all — it is a pure REST/db path — so
// CREWMIND_RUNTIME pinning is defensive only, and app.inject is enough (no
// live websocket needed).
//
// What is covered:
//   [1] GET on a fresh user returns an empty list
//   [2] PUT { pinned: true } on a room the caller is a member of -> 200,
//       returned pref has pinned:true, muted:false (untouched field defaults)
//   [3] GET now includes that room
//   [4] partial update: PUT { muted: true } alone leaves pinned untouched
//       (round-trips the previously-set pinned:true)
//   [5] partial update the other way: PUT { pinned: false } alone leaves
//       muted untouched (round-trips muted:true from [4])
//   [6] idempotent: re-applying the same PUT body twice yields the same
//       result and does not create a second row for the same (user, room)
//   [7] non-member PUT -> 404 (never confirms the room exists to an outsider)
//   [8] validation: non-boolean pinned/muted -> 400
//   [9] a 'dm' room is just a room to this endpoint — PUT/GET work on it
//       exactly like a 'chat' room
//   [10] per-user isolation: a second member's prefs for the SAME room are
//        independent of the first member's

process.env.CREWMIND_RUNTIME = 'claude'

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import fastify from 'fastify'
import { openDb } from '../db'
import { registerRoutes } from '../routes'
import { registerRoomPrefRoutes } from '../routes/roomPrefs'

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
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'crewmind-roomprefs-e2e-'))
  const db = openDb(path.join(tmp, 'roomprefs.db'))
  const workspacesDir = path.join(tmp, 'workspaces')
  fs.mkdirSync(workspacesDir, { recursive: true })

  const app = fastify({ logger: false })
  registerRoutes(app, {
    db,
    workspacesDir,
    listRoomTasks: () => [],
  })
  registerRoomPrefRoutes(app, { db })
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
  const carolAuth = { authorization: `Bearer ${db.createSession(carolAccount.id).token}` }
  // Carol never joins any room below — used for the "non-member gets 404" case.

  const roomRes = await app.inject({
    method: 'POST',
    url: '/api/rooms',
    headers: aliceAuth,
    payload: { name: '测试群' },
  })
  const { room } = JSON.parse(roomRes.body) as { room: { id: string } }
  await app.inject({
    method: 'POST',
    url: `/api/rooms/${room.id}/members`,
    headers: aliceAuth,
    payload: { userId: bobAccount.id },
  })

  // ===========================================================================
  console.log('\n[1] 新用户 GET /api/me/room-prefs -> 空列表')
  const emptyRes = await app.inject({ method: 'GET', url: '/api/me/room-prefs', headers: aliceAuth })
  assert(emptyRes.statusCode === 200, 'GET 200')
  const emptyBody = JSON.parse(emptyRes.body) as { prefs: unknown[] }
  assert(Array.isArray(emptyBody.prefs) && emptyBody.prefs.length === 0, '新用户 prefs 为空数组')

  // ===========================================================================
  console.log('\n[2] PUT { pinned: true } -> 200，muted 保持默认 false')
  const pinRes = await app.inject({
    method: 'PUT',
    url: `/api/me/room-prefs/${room.id}`,
    headers: aliceAuth,
    payload: { pinned: true },
  })
  assert(pinRes.statusCode === 200, 'PUT pinned:true 200')
  const pinBody = JSON.parse(pinRes.body) as { pref: { roomId: string; pinned: boolean; muted: boolean } }
  assert(pinBody.pref.roomId === room.id, 'pref.roomId 回显正确')
  assert(pinBody.pref.pinned === true, 'pref.pinned === true')
  assert(pinBody.pref.muted === false, '未触碰的 muted 落地为默认 false')

  // ===========================================================================
  console.log('\n[3] GET 现在包含该房间')
  const afterPinRes = await app.inject({ method: 'GET', url: '/api/me/room-prefs', headers: aliceAuth })
  const afterPinBody = JSON.parse(afterPinRes.body) as {
    prefs: { roomId: string; pinned: boolean; muted: boolean }[]
  }
  assert(afterPinBody.prefs.length === 1, 'GET 列表长度为 1')
  assert(
    afterPinBody.prefs[0]?.roomId === room.id && afterPinBody.prefs[0]?.pinned === true,
    'GET 列表项内容正确',
  )

  // ===========================================================================
  console.log('\n[4] 部分字段更新：单独 PUT { muted: true }，pinned 应保持 true（读写往返）')
  const muteRes = await app.inject({
    method: 'PUT',
    url: `/api/me/room-prefs/${room.id}`,
    headers: aliceAuth,
    payload: { muted: true },
  })
  assert(muteRes.statusCode === 200, 'PUT muted:true 200')
  const muteBody = JSON.parse(muteRes.body) as { pref: { pinned: boolean; muted: boolean } }
  assert(muteBody.pref.pinned === true, '未触碰的 pinned 从旧值 true 原样保留')
  assert(muteBody.pref.muted === true, 'muted 落地为 true')

  // ===========================================================================
  console.log('\n[5] 反向部分更新：单独 PUT { pinned: false }，muted 应保持 true')
  const unpinRes = await app.inject({
    method: 'PUT',
    url: `/api/me/room-prefs/${room.id}`,
    headers: aliceAuth,
    payload: { pinned: false },
  })
  assert(unpinRes.statusCode === 200, 'PUT pinned:false 200')
  const unpinBody = JSON.parse(unpinRes.body) as { pref: { pinned: boolean; muted: boolean } }
  assert(unpinBody.pref.pinned === false, 'pinned 落地为 false')
  assert(unpinBody.pref.muted === true, '未触碰的 muted 从旧值 true 原样保留')

  // ===========================================================================
  console.log('\n[6] 幂等：重复 PUT 相同 body 结果一致，且不会为同一 (user, room) 产生第二行')
  const idempotent1 = await app.inject({
    method: 'PUT',
    url: `/api/me/room-prefs/${room.id}`,
    headers: aliceAuth,
    payload: { pinned: true, muted: true },
  })
  const idempotent2 = await app.inject({
    method: 'PUT',
    url: `/api/me/room-prefs/${room.id}`,
    headers: aliceAuth,
    payload: { pinned: true, muted: true },
  })
  assert(idempotent1.statusCode === 200 && idempotent2.statusCode === 200, '两次 PUT 均 200')
  assert(idempotent1.body === idempotent2.body, '两次 PUT 响应体一致')
  const idempotentListRes = await app.inject({ method: 'GET', url: '/api/me/room-prefs', headers: aliceAuth })
  const idempotentListBody = JSON.parse(idempotentListRes.body) as { prefs: unknown[] }
  assert(idempotentListBody.prefs.length === 1, '重复 PUT 后该用户仍只有 1 条 pref（同房间未产生第二行）')

  // ===========================================================================
  console.log('\n[7] 非成员 PUT -> 404（不暴露房间是否存在）')
  const outsiderRes = await app.inject({
    method: 'PUT',
    url: `/api/me/room-prefs/${room.id}`,
    headers: carolAuth,
    payload: { pinned: true },
  })
  assert(outsiderRes.statusCode === 404, '非成员 PUT 404')
  const outsiderGetRes = await app.inject({ method: 'GET', url: '/api/me/room-prefs', headers: carolAuth })
  const outsiderGetBody = JSON.parse(outsiderGetRes.body) as { prefs: unknown[] }
  assert(outsiderGetBody.prefs.length === 0, '非成员 GET 仍为空（404 的 PUT 没有偷偷落库）')

  // ===========================================================================
  console.log('\n[8] 校验：非布尔值 pinned/muted -> 400')
  const badPinnedRes = await app.inject({
    method: 'PUT',
    url: `/api/me/room-prefs/${room.id}`,
    headers: aliceAuth,
    payload: { pinned: 'yes' },
  })
  assert(badPinnedRes.statusCode === 400, 'pinned 非布尔值 400')
  const badMutedRes = await app.inject({
    method: 'PUT',
    url: `/api/me/room-prefs/${room.id}`,
    headers: aliceAuth,
    payload: { muted: 1 },
  })
  assert(badMutedRes.statusCode === 400, 'muted 非布尔值 400')

  // ===========================================================================
  console.log("\n[9] 'dm' 房：与普通群一样可读写")
  const dmRes = await app.inject({
    method: 'POST',
    url: '/api/dm',
    headers: aliceAuth,
    payload: { userId: bobAccount.id },
  })
  const { room: dmRoom } = JSON.parse(dmRes.body) as { room: { id: string; kind?: string } }
  assert(dmRoom.kind === 'dm', '（前置条件）新建的是 dm 房')
  const dmPinRes = await app.inject({
    method: 'PUT',
    url: `/api/me/room-prefs/${dmRoom.id}`,
    headers: aliceAuth,
    payload: { pinned: true },
  })
  assert(dmPinRes.statusCode === 200, 'dm 房 PUT pinned:true 200')
  const dmPinBody = JSON.parse(dmPinRes.body) as { pref: { pinned: boolean } }
  assert(dmPinBody.pref.pinned === true, 'dm 房 pref 落地正确')

  // ===========================================================================
  console.log('\n[10] 按用户隔离：Bob 对同一房间的偏好与 Alice 互不影响')
  const bobGetBeforeRes = await app.inject({ method: 'GET', url: '/api/me/room-prefs', headers: bobAuth })
  const bobGetBeforeBody = JSON.parse(bobGetBeforeRes.body) as { prefs: unknown[] }
  assert(bobGetBeforeBody.prefs.length === 0, 'Bob 尚未设置任何偏好，即便 Alice 已置顶同一间房')
  const bobPinRes = await app.inject({
    method: 'PUT',
    url: `/api/me/room-prefs/${room.id}`,
    headers: bobAuth,
    payload: { muted: true },
  })
  assert(bobPinRes.statusCode === 200, 'Bob PUT muted:true 200')
  const bobPinBody = JSON.parse(bobPinRes.body) as { pref: { pinned: boolean; muted: boolean } }
  assert(bobPinBody.pref.pinned === false, "Bob 自己的 pinned 是全新默认 false（不是 Alice 的 true）")
  const aliceStillRes = await app.inject({ method: 'GET', url: '/api/me/room-prefs', headers: aliceAuth })
  const aliceStillBody = JSON.parse(aliceStillRes.body) as {
    prefs: { roomId: string; pinned: boolean; muted: boolean }[]
  }
  const aliceRoomPref = aliceStillBody.prefs.find((p) => p.roomId === room.id)
  assert(
    aliceRoomPref?.pinned === true && aliceRoomPref?.muted === true,
    "Alice 自己的偏好未被 Bob 的写入影响",
  )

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
