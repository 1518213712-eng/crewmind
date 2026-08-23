// E2E: GET /api/owner/usage/teams — see packages/shared/src/protocol.ts's
// comment on this route (commit cb43d42) for the frozen contract this suite
// verifies against.
//
// Covers, end to end over app.inject() against a throwaway SQLite db:
//   [1] Auth: missing X-Owner-Key -> 401.
//   [2] Multi-team × multi-room × multi-day aggregation: tokens and costUsd
//       sum correctly per (team, day), across two teams with two rooms each.
//   [3] 归属规则是**当前**归属，不是历史时点归属: a room's team reassignment
//       moves its ENTIRE pre-existing usage history to the new team column.
//   [4] 房间已删 -> 未归属: usage recorded against a room whose row is later
//       hard-deleted folds into the teamId:null "未归属" bucket.
//   [5] 房间从未归属（team_id 一直是 NULL）同样落入未归属，与已删房间合并
//       为同一行。
//   [6] 零用量团队仍然出现，daily 为空数组（供前端画满热力图行）。
//   [7] since/until 过滤：范围外的记录不计入。
//   [8] costUsd 语义: 纯订阅桶 -> null；混合桶 -> 只求和 API 部分。
//
// No agent runtime is ever constructed and no model is ever called: usage
// rows are written directly via usage/store.ts's recordTaskUsage (the same
// function agent/manager.ts calls after a REAL task finishes) with created_at
// backdated by a raw UPDATE afterwards, so day-bucketing can be tested
// deterministically without waiting on the clock or touching any runtime.
//
// Run:  npx tsx apps/server/src/e2e/ownerUsageTeams.e2e.ts   (from repo root)

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import fastify from 'fastify'
import type { Room } from '../../../../packages/shared/src/protocol'
import { createAgentMemberService } from '../agents'
import { openDb } from '../db'
import { registerOwnerRoutes } from '../routes/owner'
import { registerRoutes } from '../routes'
import { recordTaskUsage } from '../usage/store'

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

// A fixed anchor far from any local-timezone midnight edge, so "which
// calendar day" is unambiguous regardless of the machine running this suite.
const DAY_MS = 24 * 60 * 60 * 1000
const ANCHOR = new Date('2026-06-15T12:00:00').getTime()
function dayOffset(days: number): number {
  return ANCHOR + days * DAY_MS
}
function localDateString(ms: number): string {
  const d = new Date(ms)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

async function main() {
  process.env.CREWMIND_OWNER_KEY = 'e2e-owner-key'

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'crewmind-owner-usage-teams-e2e-'))
  const dbPath = path.join(tmp, 'e2e.db')
  const db = openDb(dbPath)
  const workspacesDir = path.join(tmp, 'workspaces')
  fs.mkdirSync(workspacesDir, { recursive: true })

  const agents = createAgentMemberService({
    db,
    broadcastEvent: () => {},
    broadcastMessage: () => {},
    roomMemoryEntries: 0,
  })

  const app = fastify({ logger: false })
  registerRoutes(app, {
    db,
    workspacesDir,
    listRoomTasks: () => [],
    hireDefaultAgent: (roomId, invitedBy) => agents.hireDefaultAgent(roomId, invitedBy),
    getAgentMember: (id) => agents.get(id),
  })
  registerOwnerRoutes(app, { db, dbPath, workspacesDir, broadcastAnnouncement: () => {} })
  await app.ready()

  const OWNER_HEADERS = { 'x-owner-key': 'e2e-owner-key' }

  async function register(name: string) {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { name, password: 'password123' },
    })
    const body = JSON.parse(res.body) as { token: string; user: { id: string; isAdmin: boolean } }
    return { token: body.token, userId: body.user.id }
  }

  // One bootstrap admin (first registrant) purely to own rooms/teams — this
  // suite never exercises isAdmin gating, that is teams.e2e.ts's job.
  const admin = await register('管理员')

  /** Writes one usage row, then backdates created_at to `atMs` with a raw UPDATE. */
  function writeUsage(opts: {
    roomId: string
    model: string
    inputTokens: number
    outputTokens: number
    cachedInputTokens?: number
    costUsd: number | null
    atMs: number
  }) {
    const record = recordTaskUsage(db, {
      roomId: opts.roomId,
      taskId: `task-${Math.random().toString(36).slice(2)}`,
      userId: admin.userId,
      userName: '管理员',
      model: opts.model,
      usage: {
        inputTokens: opts.inputTokens,
        outputTokens: opts.outputTokens,
        cachedInputTokens: opts.cachedInputTokens ?? 0,
      },
      costUsd: opts.costUsd,
      costEstimated: opts.costUsd !== null,
    })
    db.sqlite.prepare(`UPDATE usage_records SET created_at = ? WHERE id = ?`).run(opts.atMs, record.id)
  }

  interface TeamUsageDailyRow {
    date: string
    tokens: number
    costUsd: number | null
  }
  interface TeamUsageRow {
    teamId: string | null
    name: string
    daily: TeamUsageDailyRow[]
  }

  async function fetchTeamUsage(since?: number, until?: number) {
    const qs = new URLSearchParams()
    if (since !== undefined) qs.set('since', String(since))
    if (until !== undefined) qs.set('until', String(until))
    const url = `/api/owner/usage/teams${qs.toString() ? `?${qs}` : ''}`
    const res = await app.inject({ method: 'GET', url, headers: OWNER_HEADERS })
    return { status: res.statusCode, body: JSON.parse(res.body) as { teams: TeamUsageRow[] } }
  }

  // ===========================================================================
  console.log('\n[1] 鉴权：无 X-Owner-Key -> 401')
  // ===========================================================================
  {
    const noKey = await app.inject({ method: 'GET', url: '/api/owner/usage/teams' })
    assert(noKey.statusCode === 401, 'GET /api/owner/usage/teams 无 X-Owner-Key -> 401')

    const wrongKey = await app.inject({
      method: 'GET',
      url: '/api/owner/usage/teams',
      headers: { 'x-owner-key': 'wrong' },
    })
    assert(wrongKey.statusCode === 401, 'GET /api/owner/usage/teams 错误 X-Owner-Key -> 401')
  }

  // ===========================================================================
  console.log('\n[2] 多团队 × 多房间 × 多天聚合正确性')
  // ===========================================================================
  const teamAlpha = db.createTeam('Alpha 团队', admin.userId)
  const teamBeta = db.createTeam('Beta 团队', admin.userId)
  const alphaRoom1 = db.createRoom('Alpha 房间 1', admin.userId)
  const alphaRoom2 = db.createRoom('Alpha 房间 2', admin.userId)
  const betaRoom1 = db.createRoom('Beta 房间 1', admin.userId)
  db.updateRoomTeam(alphaRoom1.id, teamAlpha.id)
  db.updateRoomTeam(alphaRoom2.id, teamAlpha.id)
  db.updateRoomTeam(betaRoom1.id, teamBeta.id)

  {
    // Day D0: Alpha room1 (API, cost) + Alpha room2 (API, cost) -> summed into one Alpha/D0 bucket.
    writeUsage({ roomId: alphaRoom1.id, model: 'claude-sonnet-4-5', inputTokens: 1000, outputTokens: 500, costUsd: 0.01, atMs: dayOffset(0) })
    writeUsage({ roomId: alphaRoom2.id, model: 'claude-sonnet-4-5', inputTokens: 2000, outputTokens: 1000, costUsd: 0.02, atMs: dayOffset(0) })
    // Day D1: Alpha room1 again -> a second date row for Alpha.
    writeUsage({ roomId: alphaRoom1.id, model: 'claude-sonnet-4-5', inputTokens: 500, outputTokens: 500, costUsd: 0.005, atMs: dayOffset(1) })
    // Beta, day D0: independent bucket, must not mix with Alpha's.
    writeUsage({ roomId: betaRoom1.id, model: 'claude-sonnet-4-5', inputTokens: 300, outputTokens: 200, costUsd: 0.003, atMs: dayOffset(0) })

    const { status, body } = await fetchTeamUsage(dayOffset(-1), dayOffset(3))
    assert(status === 200, 'GET /api/owner/usage/teams 鉴权通过 -> 200')

    const alpha = body.teams.find((t) => t.teamId === teamAlpha.id)
    const beta = body.teams.find((t) => t.teamId === teamBeta.id)
    assert(!!alpha, '响应中含 Alpha 团队行')
    assert(!!beta, '响应中含 Beta 团队行')
    assert(alpha?.name === 'Alpha 团队', 'Alpha 行 name 正确')

    const d0 = localDateString(dayOffset(0))
    const d1 = localDateString(dayOffset(1))
    const alphaD0 = alpha?.daily.find((r) => r.date === d0)
    const alphaD1 = alpha?.daily.find((r) => r.date === d1)
    const betaD0 = beta?.daily.find((r) => r.date === d0)

    assert(alphaD0?.tokens === 1000 + 500 + 2000 + 1000, 'Alpha/D0 tokens = 两个房间的 input+output 之和')
    assert(Math.abs((alphaD0?.costUsd ?? 0) - 0.03) < 1e-9, 'Alpha/D0 costUsd = 两条 API 记录求和 (0.01+0.02)')
    assert(alphaD1?.tokens === 1000, 'Alpha/D1 是独立的一天，tokens 不与 D0 混算')
    assert(betaD0?.tokens === 500, 'Beta/D0 与 Alpha/D0 互不干扰（各自独立分组）')
  }

  // ===========================================================================
  console.log('\n[3] 房间改队后，其历史用量整体随之改列（当前归属，非历史快照）')
  // ===========================================================================
  {
    // alphaRoom2's D0 usage was written while it belonged to teamAlpha.
    // Reassign it to teamBeta now and confirm the SAME historical row moves.
    db.updateRoomTeam(alphaRoom2.id, teamBeta.id)

    const { body } = await fetchTeamUsage(dayOffset(-1), dayOffset(3))
    const alpha = body.teams.find((t) => t.teamId === teamAlpha.id)
    const beta = body.teams.find((t) => t.teamId === teamBeta.id)
    const d0 = localDateString(dayOffset(0))

    const alphaD0 = alpha?.daily.find((r) => r.date === d0)
    const betaD0 = beta?.daily.find((r) => r.date === d0)

    // Alpha/D0 now only holds alphaRoom1's contribution (1500 tokens, cost 0.01).
    assert(alphaD0?.tokens === 1000 + 500, 'alphaRoom2 改队后，Alpha/D0 只剩 alphaRoom1 的用量')
    assert(Math.abs((alphaD0?.costUsd ?? 0) - 0.01) < 1e-9, 'Alpha/D0 costUsd 同步回落到只剩 alphaRoom1 那一笔')
    // Beta/D0 now holds betaRoom1's original 500 tokens PLUS alphaRoom2's 3000 that moved over.
    assert(betaD0?.tokens === 500 + 3000, 'Beta/D0 吸收了 alphaRoom2 改队前写下的全部历史用量')
    assert(Math.abs((betaD0?.costUsd ?? 0) - (0.003 + 0.02)) < 1e-9, 'Beta/D0 costUsd 同样吸收了改队房间的历史成本')

    // Move it back so later sections' Alpha assertions stay simple.
    db.updateRoomTeam(alphaRoom2.id, teamAlpha.id)
  }

  // ===========================================================================
  console.log('\n[4]/[5] 已删房间 + 从未归属房间 -> 合并进同一条「未归属」行')
  // ===========================================================================
  const unassignedRoom = db.createRoom('从未归属的房间', admin.userId) // team_id stays NULL
  const doomedRoom = db.createRoom('即将被删的房间', admin.userId)
  db.updateRoomTeam(doomedRoom.id, teamAlpha.id) // had a team once...
  {
    writeUsage({ roomId: unassignedRoom.id, model: 'claude-sonnet-4-5', inputTokens: 100, outputTokens: 50, costUsd: 0.001, atMs: dayOffset(2) })
    writeUsage({ roomId: doomedRoom.id, model: 'claude-sonnet-4-5', inputTokens: 200, outputTokens: 100, costUsd: 0.002, atMs: dayOffset(2) })

    // Hard-delete the room row — same end state as purge.ts's `DELETE FROM rooms`.
    db.sqlite.prepare(`DELETE FROM rooms WHERE id = ?`).run(doomedRoom.id)

    const { body } = await fetchTeamUsage(dayOffset(-1), dayOffset(3))
    const unassigned = body.teams.find((t) => t.teamId === null)
    assert(!!unassigned, '响应含 teamId: null 的未归属行')
    assert(unassigned?.name === '未归属', '未归属行 name 固定为「未归属」')
    const d2 = localDateString(dayOffset(2))
    const row = unassigned?.daily.find((r) => r.date === d2)
    assert(
      row?.tokens === 100 + 50 + 200 + 100,
      '已删房间（曾属 Alpha）与从未归属的房间，用量合并进同一条未归属/同一天',
    )
  }

  // ===========================================================================
  console.log('\n[6] 零用量团队仍然出现，daily 为空数组')
  // ===========================================================================
  {
    const emptyTeam = db.createTeam('零用量团队', admin.userId)
    const { body } = await fetchTeamUsage(dayOffset(-1), dayOffset(3))
    const empty = body.teams.find((t) => t.teamId === emptyTeam.id)
    assert(!!empty, '零用量团队出现在响应里（不是被过滤掉）')
    assert(Array.isArray(empty?.daily) && empty?.daily.length === 0, '零用量团队的 daily 是空数组')
  }

  // ===========================================================================
  console.log('\n[7] since/until 过滤')
  // ===========================================================================
  {
    // Window that only covers day 0 — day 1's Alpha row and day 2's
    // unassigned rows must be excluded.
    const { body } = await fetchTeamUsage(dayOffset(0) - 1000, dayOffset(0) + DAY_MS - 1000)
    const alpha = body.teams.find((t) => t.teamId === teamAlpha.id)
    const d1 = localDateString(dayOffset(1))
    assert(
      !alpha?.daily.some((r) => r.date === d1),
      'since/until 窗口只覆盖 day0：day1 的记录被过滤掉，不出现在结果里',
    )
    const totalAlphaTokens = alpha?.daily.reduce((sum, r) => sum + r.tokens, 0) ?? 0
    assert(totalAlphaTokens === 1000 + 500 + 2000 + 1000, '窗口内 Alpha 的 token 总数只含 day0 的两条 API 记录')
  }

  // ===========================================================================
  console.log('\n[8] costUsd 语义：纯订阅桶 -> null；混合桶 -> 只求和 API 部分')
  // ===========================================================================
  const subsTeam = db.createTeam('订阅团队', admin.userId)
  const subsRoom = db.createRoom('订阅房间', admin.userId)
  db.updateRoomTeam(subsRoom.id, subsTeam.id)
  const mixedTeam = db.createTeam('混合团队', admin.userId)
  const mixedRoom = db.createRoom('混合房间', admin.userId)
  db.updateRoomTeam(mixedRoom.id, mixedTeam.id)
  {
    // Pure subscription: costUsd always null on the row itself.
    writeUsage({ roomId: subsRoom.id, model: 'claude-code', inputTokens: 1000, outputTokens: 1000, costUsd: null, atMs: dayOffset(5) })
    writeUsage({ roomId: subsRoom.id, model: 'claude-code', inputTokens: 500, outputTokens: 500, costUsd: null, atMs: dayOffset(5) })

    // Mixed: one subscription row (null) + one API row (priced) on the same day.
    writeUsage({ roomId: mixedRoom.id, model: 'claude-code', inputTokens: 800, outputTokens: 200, costUsd: null, atMs: dayOffset(5) })
    writeUsage({ roomId: mixedRoom.id, model: 'claude-sonnet-4-5', inputTokens: 100, outputTokens: 100, costUsd: 0.007, atMs: dayOffset(5) })

    const { body } = await fetchTeamUsage(dayOffset(4), dayOffset(6))
    const subs = body.teams.find((t) => t.teamId === subsTeam.id)
    const mixed = body.teams.find((t) => t.teamId === mixedTeam.id)
    const d5 = localDateString(dayOffset(5))

    const subsRow = subs?.daily.find((r) => r.date === d5)
    assert(subsRow?.costUsd === null, '纯订阅桶 costUsd -> null（不是 0，不是被吞掉）')
    assert(subsRow?.tokens === 1000 + 1000 + 500 + 500, '纯订阅桶的 tokens 仍然正常求和')

    const mixedRow = mixed?.daily.find((r) => r.date === d5)
    assert(mixedRow?.costUsd !== null && Math.abs((mixedRow?.costUsd ?? 0) - 0.007) < 1e-9, '混合桶 costUsd 只求和 API 部分（订阅行的 null 被跳过而非计为 0）')
    assert(mixedRow?.tokens === 800 + 200 + 100 + 100, '混合桶 tokens 仍然是全部行（订阅+API）之和')
  }

  console.log(`\n${passed} passed, ${failed} failed`)
  if (failed > 0) process.exit(1)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
