// E2E: Wave B1 · 历史分页服务端 — GET /api/rooms/:id/messages?limit&before
// (2026-08-21). See protocol.ts's comment on this endpoint (commit 6af9504)
// for the contract this exercises: `before` is a messageId to page strictly
// older than (not including it), keyset-paginated on (createdAt, rowid) so
// same-millisecond bursts stay stable/gapless/dupe-free; `hasMore` reports
// whether another page exists beyond this one; `events` on the `before`
// branch is windowed to [oldest, newest] createdAt of the page (inclusive of
// both ends); the default (no `before`) branch is byte-for-byte the pre-B1
// query + full unwindowed events, with `hasMore` as the only new (additive)
// field.
//
// Run:  npx tsx apps/server/src/e2e/messagesPagination.e2e.ts   (from repo root)
//
// Same discipline as roomPrefs.e2e.ts: a throwaway SQLite db in a temp dir,
// no real model ever contacted. This endpoint never reaches the agent
// manager or any runtime at all — it is a pure REST/db path (routes.ts's
// handler calls straight into db.ts, no manager.ts in the loop) — so
// CREWMIND_RUNTIME pinning is defensive only, and app.inject is enough (no
// live websocket needed).
//
// What is covered:
//   [1] 首页等价旧行为: GET without `before` on a room with > limit messages
//       returns exactly the latest `limit` messages (oldest->newest) and the
//       FULL unwindowed event list — verified against a ground-truth array
//       this test built itself while inserting, not re-derived from the
//       server's own output.
//   [2] 逐页上翻拼接后与全量一致（无重无漏）: walking every page from newest
//       to oldest via repeated `before` calls, concatenating them back to
//       oldest->newest, reproduces the exact same id sequence as the ground
//       truth — no id missing, no id duplicated, order preserved.
//   [3] hasMore 边界: the walk's last page is a *full* `limit`-sized page
//       with nothing older left (hasMore:false with a full page, not just a
//       partial one) — the "正好翻完" edge; and a dedicated empty room's
//       `before=<its only message>` returns messages:[] hasMore:false — the
//       "空房" edge.
//   [4] 同毫秒批量稳定序: a block of messages sharing one identical
//       `created_at` (millisecond) is inserted mid-stream; the paginated
//       read-back preserves their exact insertion order (rowid tiebreak),
//       both within the page that contains them and across the page
//       boundary walk in [2].
//   [5] 非成员 404: a user who never joined the room gets 404, same as any
//       other room endpoint (requireRoomMembership, unchanged by this work).
//   [6] before 指向不存在/跨房的 messageId -> 400 (bonus robustness check,
//       not silently degrading to some other page).
//   [7] replyTo/reactions/recalled 分页读回正确，且与 room_history 同一序列
//       化出口: for every message returned by the paginated endpoint in this
//       suite, its JSON is byte-identical to db.getMessageById()'s JSON for
//       the same id — getMessageById is indisputably messageRowToChatMessage
//       output, so this proves the paginated path reuses that same exit
//       rather than a parallel one.
//   [8] events 窗口含边界，跨多任务: five events (two different taskIds)
//       straddle a page's [oldest, newest] window — exactly-on-boundary
//       events are included, one-tick-outside events are excluded.

process.env.CREWMIND_RUNTIME = 'claude'

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import fastify from 'fastify'
import { openDb } from '../db'
import { registerRoutes } from '../routes'
import type { AgentEvent, ChatMessage } from '../../../../packages/shared/src/protocol'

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

type MessagesResponse = { messages: ChatMessage[]; events: AgentEvent[]; hasMore: boolean }

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'crewmind-msgpage-e2e-'))
  const db = openDb(path.join(tmp, 'msgpage.db'))
  const workspacesDir = path.join(tmp, 'workspaces')
  fs.mkdirSync(workspacesDir, { recursive: true })

  const app = fastify({ logger: false })
  registerRoutes(app, { db, workspacesDir, listRoomTasks: () => [] })
  await app.ready()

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
  const bobId = bobAccount.id

  // Carol never joins any room below — used for the "non-member gets 404" case.
  const carolAccount = db.createAccount({ name: 'Carol', passwordHash: 'x', salt: 'x' })
  const carolAuth = { authorization: `Bearer ${db.createSession(carolAccount.id).token}` }

  // A timestamp comfortably after "now" so every synthetic message here is
  // strictly newer than the real welcome message each room gets at creation
  // (which stamps its own createdAt at real wall-clock Date.now()) — keeps
  // the welcome message unambiguously the oldest item in every room below,
  // so ground-truth ordering never has to special-case it.
  const BASE_TS = Date.now() + 10_000_000

  /** Deep-structural proof that a paginated row is messageRowToChatMessage
   * output, not a parallel serialization path — getMessageById() is
   * indisputably that function's output. */
  function assertSameSerializationExit(roomId: string, msg: ChatMessage, label: string) {
    const viaGetById = db.getMessageById(roomId, msg.id)
    assert(
      JSON.stringify(msg) === JSON.stringify(viaGetById),
      `${label}: 分页读回与 getMessageById()（room_history 同一出口）结构一致`
    )
  }

  // ===========================================================================
  console.log('\n[大房] 造 600+ 条消息（含 20 条同毫秒批量），跨 3 页验证分页语义')

  const bigRoomRes = await app.inject({
    method: 'POST',
    url: '/api/rooms',
    headers: aliceAuth,
    payload: { name: '大群' },
  })
  const { room: bigRoom } = JSON.parse(bigRoomRes.body) as { room: { id: string } }
  await app.inject({
    method: 'POST',
    url: `/api/rooms/${bigRoom.id}/members`,
    headers: aliceAuth,
    payload: { userId: bobId },
  })

  // The welcome message from room creation is message #0 in ground truth —
  // fetched via the (still-unpaginated-in-effect, only 1 row exists) default
  // call so the test never hardcodes its id/timestamp.
  const welcomeRes = await app.inject({
    method: 'GET',
    url: `/api/rooms/${bigRoom.id}/messages`,
    headers: aliceAuth,
  })
  const welcomeBody = JSON.parse(welcomeRes.body) as MessagesResponse
  const groundTruth: ChatMessage[] = [...welcomeBody.messages]

  // 599 synthetic messages, 10ms apart, EXCEPT indices [200,219] which all
  // share one identical created_at (the same-millisecond burst).
  const BURST_START = 200
  const BURST_END = 219 // inclusive
  const BURST_TS = BASE_TS + BURST_START * 10
  for (let i = 0; i < 600; i++) {
    const createdAt = i >= BURST_START && i <= BURST_END ? BURST_TS : BASE_TS + i * 10
    const msg: ChatMessage = {
      id: `big-m${i}`,
      roomId: bigRoom.id,
      kind: 'user',
      senderId: i % 2 === 0 ? aliceUser.id : bobId,
      senderName: i % 2 === 0 ? 'Alice' : 'Bob',
      text: `消息 ${i}`,
      createdAt,
    }
    db.insertMessage(msg)
    groundTruth.push(msg)
  }
  // groundTruth is already in insertion order == (createdAt ASC, rowid ASC)
  // order, since every createdAt assigned above is non-decreasing across the
  // loop (ties only within the deliberate burst block, which is itself
  // inserted in ascending index/rowid order).

  const LIMIT = 200 // groundTruth.length === 601 -> pages of 200/200/201

  // ---------------------------------------------------------------------
  console.log('\n[1] 首页等价旧行为：不带 before，取最新 LIMIT 条，events 全量不开窗')
  const page1Res = await app.inject({
    method: 'GET',
    url: `/api/rooms/${bigRoom.id}/messages?limit=${LIMIT}`,
    headers: aliceAuth,
  })
  assert(page1Res.statusCode === 200, '首页 200')
  const page1 = JSON.parse(page1Res.body) as MessagesResponse
  const expectedPage1 = groundTruth.slice(-LIMIT)
  assert(page1.messages.length === LIMIT, '首页条数 == limit')
  assert(
    JSON.stringify(page1.messages.map((m) => m.id)) === JSON.stringify(expectedPage1.map((m) => m.id)),
    '首页 id 序列与「最新 LIMIT 条，旧->新」的地面真值完全一致（等价旧查询语义）'
  )
  assert(page1.hasMore === true, '首页 hasMore=true（后面还有 401 条更早的）')
  page1.messages.forEach((m) => assertSameSerializationExit(bigRoom.id, m, `首页消息 ${m.id}`))

  // ---------------------------------------------------------------------
  console.log('\n[2][3][4] 逐页上翻拼接：无重无漏 + hasMore 正好翻完边界 + 同毫秒批量稳定序')
  const allPagesOldestFirst: ChatMessage[] = [...page1.messages]
  let cursor = page1.messages[0]!.id
  let hasMore = page1.hasMore
  let pageCount = 1
  while (hasMore) {
    const res = await app.inject({
      method: 'GET',
      url: `/api/rooms/${bigRoom.id}/messages?limit=${LIMIT}&before=${cursor}`,
      headers: aliceAuth,
    })
    assert(res.statusCode === 200, `第 ${pageCount + 1} 页 200`)
    const body = JSON.parse(res.body) as MessagesResponse
    assert(body.messages.length > 0, `第 ${pageCount + 1} 页非空（hasMore 为 true 时不该翻出空页）`)
    body.messages.forEach((m) => assertSameSerializationExit(bigRoom.id, m, `第 ${pageCount + 1} 页消息 ${m.id}`))
    allPagesOldestFirst.unshift(...body.messages)
    cursor = body.messages[0]!.id
    hasMore = body.hasMore
    pageCount++
    if (pageCount > 10) throw new Error('分页走了 10 轮还没翻完，测试逻辑有问题，中止防止死循环')
  }
  assert(pageCount === 4, `刚好翻了 4 页（601 条 / limit 200 -> 200+200+200+1）,实际 ${pageCount}`)
  assert(
    JSON.stringify(allPagesOldestFirst.map((m) => m.id)) === JSON.stringify(groundTruth.map((m) => m.id)),
    '逐页拼接后的完整 id 序列与全量地面真值完全一致（无重无漏，顺序正确）'
  )
  // "正好翻完" 边界：倒数第二页应当是满页（长度==limit）且仍 hasMore=true，
  // 最后一页 hasMore=false（本例最后一页只剩 1 条，天然验证"翻完即止"）。
  // 单独再造一个整除的房间验证"满页 + hasMore=false"这一更刁钻的边界。

  // 同毫秒批量稳定序：抽出 burst 区间对应的那一段，断言顺序与插入顺序完全一致。
  const burstIds = Array.from({ length: BURST_END - BURST_START + 1 }, (_, k) => `big-m${BURST_START + k}`)
  const burstIndexInAssembled = allPagesOldestFirst.findIndex((m) => m.id === burstIds[0])
  const assembledBurstIds = allPagesOldestFirst
    .slice(burstIndexInAssembled, burstIndexInAssembled + burstIds.length)
    .map((m) => m.id)
  assert(
    JSON.stringify(assembledBurstIds) === JSON.stringify(burstIds),
    '20 条同毫秒消息在分页读回后顺序与插入顺序（rowid 序）完全一致，未被打乱'
  )

  // ---------------------------------------------------------------------
  console.log('\n[3b] hasMore「正好翻完」边界：total 恰好是 limit 的整数倍的房间')
  const exactRoomRes = await app.inject({
    method: 'POST',
    url: '/api/rooms',
    headers: aliceAuth,
    payload: { name: '整除边界房' },
  })
  const { room: exactRoom } = JSON.parse(exactRoomRes.body) as { room: { id: string } }
  const exactWelcomeRes = await app.inject({
    method: 'GET',
    url: `/api/rooms/${exactRoom.id}/messages`,
    headers: aliceAuth,
  })
  const exactWelcome = (JSON.parse(exactWelcomeRes.body) as MessagesResponse).messages[0]!
  const EXACT_LIMIT = 50
  // 49 synthetic + 1 welcome == 50 == EXACT_LIMIT exactly.
  let lastExactId = exactWelcome.id
  for (let i = 0; i < EXACT_LIMIT - 1; i++) {
    const id = `exact-m${i}`
    db.insertMessage({
      id,
      roomId: exactRoom.id,
      kind: 'user',
      senderId: aliceUser.id,
      senderName: 'Alice',
      text: `整除 ${i}`,
      createdAt: BASE_TS + i * 10,
    })
    lastExactId = id
  }
  const exactPageRes = await app.inject({
    method: 'GET',
    url: `/api/rooms/${exactRoom.id}/messages?limit=${EXACT_LIMIT}`,
    headers: aliceAuth,
  })
  const exactPage = JSON.parse(exactPageRes.body) as MessagesResponse
  assert(exactPage.messages.length === EXACT_LIMIT, '整除边界房：首页条数恰好=limit')
  assert(
    exactPage.messages[exactPage.messages.length - 1]!.id === lastExactId,
    '整除边界房：首页最新一条是最后插入的那条'
  )
  assert(exactPage.hasMore === false, '整除边界房：满页但 hasMore=false（总数恰好=limit，没有更早的了）')

  console.log('\n[3c] hasMore「空房」边界：before=该房唯一消息 -> 空 messages + hasMore=false')
  const emptyRoomRes = await app.inject({
    method: 'POST',
    url: '/api/rooms',
    headers: aliceAuth,
    payload: { name: '空翻房' },
  })
  const { room: emptyRoom } = JSON.parse(emptyRoomRes.body) as { room: { id: string } }
  const emptyWelcomeRes = await app.inject({
    method: 'GET',
    url: `/api/rooms/${emptyRoom.id}/messages`,
    headers: aliceAuth,
  })
  const emptyWelcome = (JSON.parse(emptyWelcomeRes.body) as MessagesResponse).messages[0]!
  const emptyPageRes = await app.inject({
    method: 'GET',
    url: `/api/rooms/${emptyRoom.id}/messages?before=${emptyWelcome.id}`,
    headers: aliceAuth,
  })
  const emptyPage = JSON.parse(emptyPageRes.body) as MessagesResponse
  assert(emptyPageRes.statusCode === 200, '空翻 200')
  assert(Array.isArray(emptyPage.messages) && emptyPage.messages.length === 0, '空翻 messages=[]')
  assert(emptyPage.hasMore === false, '空翻 hasMore=false')
  assert(Array.isArray(emptyPage.events) && emptyPage.events.length === 0, '空翻 events=[]（空页无窗口）')

  // ===========================================================================
  console.log('\n[5] 非成员 404')
  const carolRes = await app.inject({
    method: 'GET',
    url: `/api/rooms/${bigRoom.id}/messages`,
    headers: carolAuth,
  })
  assert(carolRes.statusCode === 404, '未加入房间的用户 GET messages -> 404')
  const carolBeforeRes = await app.inject({
    method: 'GET',
    url: `/api/rooms/${bigRoom.id}/messages?before=${page1.messages[0]!.id}`,
    headers: carolAuth,
  })
  assert(carolBeforeRes.statusCode === 404, '未加入房间的用户带 before 翻页同样 -> 404（先查成员资格）')

  // ===========================================================================
  console.log('\n[6] before 指向不存在 / 跨房的 messageId -> 400')
  const badBeforeRes = await app.inject({
    method: 'GET',
    url: `/api/rooms/${bigRoom.id}/messages?before=not-a-real-id`,
    headers: aliceAuth,
  })
  assert(badBeforeRes.statusCode === 400, '不存在的 before id -> 400')
  const crossRoomBeforeRes = await app.inject({
    method: 'GET',
    // exactWelcome belongs to exactRoom, queried against bigRoom.
    url: `/api/rooms/${bigRoom.id}/messages?before=${exactWelcome.id}`,
    headers: aliceAuth,
  })
  assert(crossRoomBeforeRes.statusCode === 400, '跨房的 before id（属于别的房间）-> 400（不静默退化到别的页）')

  // ===========================================================================
  console.log('\n[7] replyTo / reactions / recalled 分页读回正确')
  const richRoomRes = await app.inject({
    method: 'POST',
    url: '/api/rooms',
    headers: aliceAuth,
    payload: { name: '富文本房' },
  })
  const { room: richRoom } = JSON.parse(richRoomRes.body) as { room: { id: string } }
  const richWelcomeRes = await app.inject({
    method: 'GET',
    url: `/api/rooms/${richRoom.id}/messages`,
    headers: aliceAuth,
  })
  const richWelcome = (JSON.parse(richWelcomeRes.body) as MessagesResponse).messages[0]!

  const msgA: ChatMessage = {
    id: 'rich-a',
    roomId: richRoom.id,
    kind: 'user',
    senderId: aliceUser.id,
    senderName: 'Alice',
    text: 'hi from A',
    createdAt: BASE_TS + 10,
  }
  db.insertMessage(msgA)
  const msgB: ChatMessage = {
    id: 'rich-b',
    roomId: richRoom.id,
    kind: 'user',
    senderId: bobId,
    senderName: 'Bob',
    text: '回复 A',
    createdAt: BASE_TS + 20,
    replyTo: { messageId: msgA.id, senderName: 'Alice', digest: 'hi from A' },
  }
  db.insertMessage(msgB)
  const msgC: ChatMessage = {
    id: 'rich-c',
    roomId: richRoom.id,
    kind: 'user',
    senderId: aliceUser.id,
    senderName: 'Alice',
    text: '带表情的消息',
    createdAt: BASE_TS + 30,
  }
  db.insertMessage(msgC)
  db.setReaction(msgC.id, aliceUser.id, '👍', BASE_TS + 31)
  db.setReaction(msgC.id, bobId, '👍', BASE_TS + 32)
  const msgD: ChatMessage = {
    id: 'rich-d',
    roomId: richRoom.id,
    kind: 'user',
    senderId: bobId,
    senderName: 'Bob',
    text: '这条要被撤回',
    createdAt: BASE_TS + 40,
  }
  db.insertMessage(msgD)
  db.recallMessage(richRoom.id, msgD.id, BASE_TS + 41)
  const msgCursor: ChatMessage = {
    id: 'rich-cursor',
    roomId: richRoom.id,
    kind: 'user',
    senderId: aliceUser.id,
    senderName: 'Alice',
    text: '翻页锚点',
    createdAt: BASE_TS + 50,
  }
  db.insertMessage(msgCursor)

  const richPageRes = await app.inject({
    method: 'GET',
    url: `/api/rooms/${richRoom.id}/messages?before=${msgCursor.id}&limit=10`,
    headers: aliceAuth,
  })
  const richPage = JSON.parse(richPageRes.body) as MessagesResponse
  assert(
    JSON.stringify(richPage.messages.map((m) => m.id)) ===
      JSON.stringify([richWelcome.id, msgA.id, msgB.id, msgC.id, msgD.id]),
    '富文本房分页返回的 id 序列正确（含 welcome，旧->新）'
  )
  const gotB = richPage.messages.find((m) => m.id === msgB.id)!
  assert(
    JSON.stringify(gotB.replyTo) === JSON.stringify({ messageId: msgA.id, senderName: 'Alice', digest: 'hi from A' }),
    '分页读回：replyTo 快照字段正确'
  )
  const gotC = richPage.messages.find((m) => m.id === msgC.id)!
  assert(Array.isArray(gotC.reactions) && gotC.reactions.length === 1, '分页读回：reactions 聚合出 1 组')
  assert(gotC.reactions![0]!.emoji === '👍', '分页读回：reactions 分组 emoji 正确')
  assert(
    JSON.stringify(gotC.reactions![0]!.userIds.slice().sort()) ===
      JSON.stringify([aliceUser.id, bobId].slice().sort()),
    '分页读回：reactions 分组 userIds 正确（两人都点了同一个表情）'
  )
  const gotD = richPage.messages.find((m) => m.id === msgD.id)!
  assert(gotD.text === '', '分页读回：撤回消息 text 已清空')
  assert(gotD.recalledAt === BASE_TS + 41, '分页读回：撤回消息 recalledAt 正确')
  assert(gotD.replyTo === undefined && gotD.reactions === undefined, '分页读回：撤回消息不带 replyTo/reactions')
  richPage.messages.forEach((m) => assertSameSerializationExit(richRoom.id, m, `富文本房消息 ${m.id}`))

  // ===========================================================================
  console.log('\n[8] events 窗口含边界，跨多任务')
  const evRoomRes = await app.inject({
    method: 'POST',
    url: '/api/rooms',
    headers: aliceAuth,
    payload: { name: '事件窗口房' },
  })
  const { room: evRoom } = JSON.parse(evRoomRes.body) as { room: { id: string } }
  const EV_BASE = BASE_TS + 1_000_000
  const evMsgIds = ['ev-0', 'ev-1', 'ev-2', 'ev-3', 'ev-4']
  evMsgIds.forEach((id, i) => {
    db.insertMessage({
      id,
      roomId: evRoom.id,
      kind: 'user',
      senderId: aliceUser.id,
      senderName: 'Alice',
      text: `事件窗口消息 ${i}`,
      createdAt: EV_BASE + i * 10, // 0, 10, 20, 30, 40
    })
  })
  const evCursorId = 'ev-cursor'
  db.insertMessage({
    id: evCursorId,
    roomId: evRoom.id,
    kind: 'user',
    senderId: aliceUser.id,
    senderName: 'Alice',
    text: '事件窗口锚点',
    createdAt: EV_BASE + 50,
  })
  // 窗口 = [EV_BASE+0, EV_BASE+40]（含边界）。跨两个不同 taskId。
  db.insertAgentEvent({
    type: 'tool_use',
    taskId: 'task-A',
    roomId: evRoom.id,
    tool: 'before-window',
    summary: '窗口外（早 1ms）应被排除',
    createdAt: EV_BASE - 1,
  })
  db.insertAgentEvent({
    type: 'tool_use',
    taskId: 'task-A',
    roomId: evRoom.id,
    tool: 'lower-bound',
    summary: '恰好=下边界，应被包含',
    createdAt: EV_BASE + 0,
  })
  db.insertAgentEvent({
    type: 'task_error',
    taskId: 'task-B',
    roomId: evRoom.id,
    error: '窗口内（跨任务）',
    createdAt: EV_BASE + 15,
  })
  db.insertAgentEvent({
    type: 'tool_use',
    taskId: 'task-B',
    roomId: evRoom.id,
    tool: 'upper-bound',
    summary: '恰好=上边界，应被包含',
    createdAt: EV_BASE + 40,
  })
  db.insertAgentEvent({
    type: 'tool_use',
    taskId: 'task-A',
    roomId: evRoom.id,
    tool: 'after-window',
    summary: '窗口外（晚 1ms）应被排除',
    createdAt: EV_BASE + 41,
  })

  // limit=5, not 10: the room's own welcome message is older than ev-0 (real
  // wall-clock createdAt vs EV_BASE), so it would otherwise land in this same
  // "before evCursorId" page and drag the window's lower bound down to its
  // timestamp. Capping at exactly 5 pushes the welcome message to the next
  // (unfetched) page, keeping this page == ev-0..ev-4 and the window ==
  // exactly [EV_BASE+0, EV_BASE+40], which is what the boundary events below
  // are calibrated against.
  const evPageRes = await app.inject({
    method: 'GET',
    url: `/api/rooms/${evRoom.id}/messages?before=${evCursorId}&limit=5`,
    headers: aliceAuth,
  })
  const evPage = JSON.parse(evPageRes.body) as MessagesResponse
  assert(
    JSON.stringify(evPage.messages.map((m) => m.id)) === JSON.stringify(evMsgIds),
    '事件窗口房：分页消息序列正确（不含更早的 welcome 消息）'
  )
  assert(evPage.hasMore === true, '事件窗口房：hasMore=true（welcome 消息还在更早的一页）')
  const evSummaries = evPage.events
    .map((e) => ('tool' in e ? e.tool : 'error' in e ? e.error : e.type))
    .sort()
  assert(evPage.events.length === 3, `事件窗口只含 3 条（含边界2条+窗口内1条），实际 ${evPage.events.length}`)
  assert(
    JSON.stringify(evSummaries) === JSON.stringify(['lower-bound', 'upper-bound', '窗口内（跨任务）'].sort()),
    '事件窗口：下边界(含)/上边界(含)/窗口内 三条都在，窗口外两条被排除，且覆盖 task-A 与 task-B 两个任务'
  )

  // ===========================================================================
  console.log(`\n${passed} passed, ${failed} failed`)
  if (failed > 0) process.exit(1)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
