// E2E: Teams — 团队空间 (2026-08-22, see docs/AGENT_BRIEF.md's hand-off and
// packages/shared/src/protocol.ts's "Teams — 团队空间" section for the full
// contract this suite verifies).
//
// Covers, end to end over app.inject() against a throwaway SQLite db:
//   [1] Team CRUD (in-app door): create/list/patch/delete, all isAdmin-gated,
//       non-admin -> 403.
//   [2] Team membership: add/remove, userId-must-exist validation.
//   [3] deleteTeam's cascade: a team-scoped provider row is ACTUALLY DELETED
//       (never promoted to global), and a member room's teamId is cleared.
//   [4] Scoping: a team's provider is invisible to another team's room
//       (GET /api/models?roomId=, PATCH /api/rooms/:id/model -> 400,
//       resolveTaskTarget/targetForProvider skip it at the function level) —
//       while a GLOBAL (teamId-less) provider stays visible everywhere
//       (existing-data backward compatibility).
//   [4b] The butler's own cheap-classification-model pick (classifyTask ->
//        pickCheapestApiProvider) is scoped the same way: a team's private
//        key is never spent classifying another team's — or a teamless —
//        room's prompt, while a global provider stays selectable everywhere.
//   [5] PATCH /api/rooms/:id/team's own cascade: a room/agent pin that falls
//       outside the new scope is cleared back to unspecified.
//   [6] Owner endpoints: auth (missing X-Owner-Key -> 401), and hasApiKey
//       never leaks the plaintext key.
//   [7] 建群自动归属: creator in 0 / 1 / >1 teams at room-creation time.
//   [8] Existing server e2e suites still pass (see the report — run
//       separately, not from this file).
//
// No agent runtime is ever constructed here: resolveTaskTarget/
// targetForProvider are pure (db, room) -> TaskTarget functions that never
// call a model, so team-scoping can be proven with zero risk of a real
// model call. hireDefaultAgent (used for one workbench-room assertion) is
// like`wise pure DB writes — see agents/service.ts's doc comment.
//
// Run:  npx tsx apps/server/src/e2e/teams.e2e.ts   (from repo root)

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import fastify from 'fastify'
import type { AgentEvent, ChatMessage, Room } from '../../../../packages/shared/src/protocol'
import { classifyTask, targetForProvider } from '../agent/butler'
import { createAgentMemberService } from '../agents'
import { openDb } from '../db'
import { providerVisibleToRoom, resolveTaskTarget } from '../providers/resolve'
import { registerAgentRoutes } from '../routes/agents'
import { registerOwnerRoutes } from '../routes/owner'
import { registerProviderRoutes } from '../routes/providers'
import { registerRoutes } from '../routes'
import { registerTeamRoutes } from '../routes/teams'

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

async function main() {
  process.env.CREWMIND_OWNER_KEY = 'e2e-owner-key'

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'crewmind-teams-e2e-'))
  const dbPath = path.join(tmp, 'e2e.db')
  const db = openDb(dbPath)
  const workspacesDir = path.join(tmp, 'workspaces')
  fs.mkdirSync(workspacesDir, { recursive: true })

  const events: AgentEvent[] = []
  const messages: ChatMessage[] = []
  const agents = createAgentMemberService({
    db,
    broadcastEvent: (_roomId, event) => events.push(event),
    broadcastMessage: (_roomId, message) => messages.push(message),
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
  registerProviderRoutes(app, { db })
  registerAgentRoutes(app, { db, agents })
  registerTeamRoutes(app, { db, agents })
  registerOwnerRoutes(app, { db, dbPath, workspacesDir, broadcastAnnouncement: () => {} })
  await app.ready()

  const OWNER_HEADERS = { 'x-owner-key': 'e2e-owner-key' }

  async function register(name: string, inviteCode?: string) {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { name, password: 'password123', ...(inviteCode ? { inviteCode } : {}) },
    })
    const body = JSON.parse(res.body) as { token: string; user: { id: string; isAdmin: boolean } }
    return { token: body.token, userId: body.user.id, isAdmin: body.user.isAdmin }
  }
  function authHeader(token: string) {
    return { authorization: `Bearer ${token}` }
  }
  async function invite(adminToken: string) {
    const res = await app.inject({ method: 'POST', url: '/api/invites', headers: authHeader(adminToken) })
    return (JSON.parse(res.body) as { code: string }).code
  }

  // --- bootstrap: two admins (one is the server's first registrant), two
  // ordinary members, so team-membership tests have real distinct people.
  const admin1 = await register('管理员甲')
  assert(admin1.isAdmin === true, '(setup) first registrant is admin')
  const promoteCode = await invite(admin1.token)
  const admin2Reg = await register('管理员乙', promoteCode)
  await app.inject({
    method: 'PATCH',
    url: `/api/owner/users/${admin2Reg.userId}`,
    headers: OWNER_HEADERS,
    payload: { isAdmin: true },
  })
  const admin2 = { ...admin2Reg, isAdmin: true }
  const memberA = await register('成员甲', await invite(admin1.token))
  const memberB = await register('成员乙', await invite(admin1.token))

  // ===========================================================================
  console.log('\n[1] 团队 CRUD（in-app，isAdmin 门禁）')
  // ===========================================================================
  let teamAlpha: { id: string; name: string; adminUserId: string; memberIds: string[] }
  {
    const forbidden = await app.inject({
      method: 'POST',
      url: '/api/teams',
      headers: authHeader(memberA.token),
      payload: { name: '越权团队' },
    })
    assert(forbidden.statusCode === 403, 'POST /api/teams as non-admin -> 403')

    const created = await app.inject({
      method: 'POST',
      url: '/api/teams',
      headers: authHeader(admin1.token),
      payload: { name: 'Alpha 团队' },
    })
    assert(created.statusCode === 201, 'POST /api/teams as admin -> 201')
    teamAlpha = (JSON.parse(created.body) as { team: typeof teamAlpha }).team
    assert(teamAlpha.adminUserId === admin1.userId, 'adminUserId defaults to the caller (本人)')
    assert(teamAlpha.memberIds.includes(admin1.userId), 'creator is seeded as a member')

    const listAsAdmin = await app.inject({ method: 'GET', url: '/api/teams', headers: authHeader(admin1.token) })
    const adminTeams = (JSON.parse(listAsAdmin.body) as { teams: { id: string }[] }).teams
    assert(adminTeams.some((t) => t.id === teamAlpha.id), 'GET /api/teams as isAdmin sees every team')

    const listAsMember = await app.inject({ method: 'GET', url: '/api/teams', headers: authHeader(memberA.token) })
    const memberTeams = (JSON.parse(listAsMember.body) as { teams: { id: string }[] }).teams
    assert(memberTeams.length === 0, 'GET /api/teams as a non-member returns only own teams (none yet)')

    const renamed = await app.inject({
      method: 'PATCH',
      url: `/api/teams/${teamAlpha.id}`,
      headers: authHeader(admin1.token),
      payload: { name: 'Alpha 团队（改名）' },
    })
    assert(renamed.statusCode === 200, 'PATCH /api/teams/:id as admin -> 200')
    assert((JSON.parse(renamed.body) as { team: { name: string } }).team.name === 'Alpha 团队（改名）', 'rename applied')

    const patchForbidden = await app.inject({
      method: 'PATCH',
      url: `/api/teams/${teamAlpha.id}`,
      headers: authHeader(memberA.token),
      payload: { name: '越权改名' },
    })
    assert(patchForbidden.statusCode === 403, 'PATCH /api/teams/:id as non-admin -> 403')

    const deleteForbidden = await app.inject({
      method: 'DELETE',
      url: `/api/teams/${teamAlpha.id}`,
      headers: authHeader(memberA.token),
    })
    assert(deleteForbidden.statusCode === 403, 'DELETE /api/teams/:id as non-admin -> 403')
  }

  // ===========================================================================
  console.log('\n[2] 团队成员增删 + userId 存在性校验')
  // ===========================================================================
  {
    const addUnknown = await app.inject({
      method: 'POST',
      url: `/api/teams/${teamAlpha.id}/members`,
      headers: authHeader(admin1.token),
      payload: { userId: 'nonexistent-user-id' },
    })
    assert(addUnknown.statusCode === 400, 'POST .../members with unknown userId -> 400')

    const added = await app.inject({
      method: 'POST',
      url: `/api/teams/${teamAlpha.id}/members`,
      headers: authHeader(admin1.token),
      payload: { userId: memberA.userId },
    })
    assert(added.statusCode === 200, 'POST .../members with a real userId -> 200')
    assert(
      (JSON.parse(added.body) as { team: { memberIds: string[] } }).team.memberIds.includes(memberA.userId),
      'memberA is now in the team',
    )

    const listAsMemberAfter = await app.inject({ method: 'GET', url: '/api/teams', headers: authHeader(memberA.token) })
    const memberTeamsAfter = (JSON.parse(listAsMemberAfter.body) as { teams: { id: string }[] }).teams
    assert(memberTeamsAfter.some((t) => t.id === teamAlpha.id), 'GET /api/teams now shows memberA their own team')

    const removed = await app.inject({
      method: 'DELETE',
      url: `/api/teams/${teamAlpha.id}/members/${memberA.userId}`,
      headers: authHeader(admin1.token),
    })
    assert(removed.statusCode === 200, 'DELETE .../members/:userId -> 200')
    assert(
      !(JSON.parse(removed.body) as { team: { memberIds: string[] } }).team.memberIds.includes(memberA.userId),
      'memberA is removed',
    )

    // Re-add for the scoping tests below.
    await app.inject({
      method: 'POST',
      url: `/api/teams/${teamAlpha.id}/members`,
      headers: authHeader(admin1.token),
      payload: { userId: memberA.userId },
    })
  }

  // ===========================================================================
  console.log('\n[3] deleteTeam 级联：团队 provider 真删（不升格全局）+ 房间 teamId 置空')
  // ===========================================================================
  {
    const teamToDelete = (
      JSON.parse(
        (
          await app.inject({
            method: 'POST',
            url: '/api/teams',
            headers: authHeader(admin1.token),
            payload: { name: '待删除团队' },
          })
        ).body,
      ) as { team: { id: string } }
    ).team

    const scopedProviderRes = await app.inject({
      method: 'POST',
      url: '/api/owner/providers',
      headers: OWNER_HEADERS,
      payload: {
        name: '待删除团队的私有 provider',
        kind: 'api',
        wire: 'anthropic',
        apiKey: 'sk-team-private',
        models: ['team-model'],
        teamId: teamToDelete.id,
      },
    })
    const scopedProvider = (JSON.parse(scopedProviderRes.body) as { provider: { id: string; teamId?: string } }).provider
    assert(scopedProvider.teamId === teamToDelete.id, '(setup) provider created scoped to the doomed team')

    const roomRes = await app.inject({
      method: 'POST',
      url: '/api/rooms',
      headers: authHeader(admin1.token),
      payload: { name: '待删除团队的房间' },
    })
    const room = (JSON.parse(roomRes.body) as { room: Room }).room
    await app.inject({
      method: 'PATCH',
      url: `/api/rooms/${room.id}/team`,
      headers: authHeader(admin1.token),
      payload: { teamId: teamToDelete.id },
    })
    const pinRes = await app.inject({
      method: 'PATCH',
      url: `/api/rooms/${room.id}/model`,
      headers: authHeader(admin1.token),
      payload: { providerId: scopedProvider.id, model: 'team-model' },
    })
    assert(pinRes.statusCode === 200, '(setup) room pinned to the team-scoped provider')

    const del = await app.inject({ method: 'DELETE', url: `/api/teams/${teamToDelete.id}`, headers: authHeader(admin1.token) })
    assert(del.statusCode === 200, 'DELETE /api/teams/:id -> 200')

    // The provider must be GONE, not merely unscoped — GET /api/providers is
    // admin-only (commit 1), so read via the owner mirror.
    const providersAfter = JSON.parse(
      (await app.inject({ method: 'GET', url: '/api/owner/providers', headers: OWNER_HEADERS })).body,
    ) as { providers: { id: string }[] }
    assert(
      !providersAfter.providers.some((p) => p.id === scopedProvider.id),
      "the team's provider row is ACTUALLY DELETED, not left behind as a global row",
    )

    const roomAfter = JSON.parse(
      (await app.inject({ method: 'GET', url: '/api/rooms', headers: authHeader(admin1.token) })).body,
    ) as { rooms: Room[] }
    const found = roomAfter.rooms.find((r) => r.id === room.id)
    assert(found?.teamId === undefined, "the room's teamId was cleared back to unassigned")
    assert(found?.providerId === undefined, "the room's dangling providerId pin was cleared too")
  }

  // ===========================================================================
  console.log('\n[4] 作用域：A 团队 provider 对 B 团队房间不可见；全局 provider 处处可见')
  // ===========================================================================
  let teamBeta: { id: string }
  let alphaProvider: { id: string; models: string[] }
  let globalProvider: { id: string; models: string[] }
  let alphaRoom: Room
  let betaRoom: Room
  {
    teamBeta = (
      JSON.parse(
        (
          await app.inject({
            method: 'POST',
            url: '/api/teams',
            headers: authHeader(admin1.token),
            payload: { name: 'Beta 团队' },
          })
        ).body,
      ) as { team: { id: string } }
    ).team
    await app.inject({
      method: 'POST',
      url: `/api/teams/${teamBeta.id}/members`,
      headers: authHeader(admin1.token),
      payload: { userId: memberB.userId },
    })

    const alphaProviderRes = await app.inject({
      method: 'POST',
      url: '/api/owner/providers',
      headers: OWNER_HEADERS,
      payload: {
        name: 'Alpha 私有 provider',
        kind: 'api',
        wire: 'anthropic',
        apiKey: 'sk-alpha-secret',
        models: ['alpha-model'],
        teamId: teamAlpha.id,
      },
    })
    alphaProvider = (JSON.parse(alphaProviderRes.body) as { provider: typeof alphaProvider }).provider

    const globalProviderRes = await app.inject({
      method: 'POST',
      url: '/api/providers',
      headers: authHeader(admin1.token),
      payload: { name: '全局共享 provider', kind: 'api', wire: 'anthropic', apiKey: 'sk-global', models: ['global-model'] },
    })
    globalProvider = (JSON.parse(globalProviderRes.body) as { provider: typeof globalProvider }).provider

    // A room in each team.
    const alphaRoomRes = await app.inject({
      method: 'POST',
      url: '/api/rooms',
      headers: authHeader(memberA.token),
      payload: { name: 'Alpha 的房间' },
    })
    alphaRoom = (JSON.parse(alphaRoomRes.body) as { room: Room }).room
    assert(alphaRoom.teamId === teamAlpha.id, '(setup) 建群自动归属: memberA belongs to exactly one team -> inherited')

    const betaRoomRes = await app.inject({
      method: 'POST',
      url: '/api/rooms',
      headers: authHeader(memberB.token),
      payload: { name: 'Beta 的房间' },
    })
    betaRoom = (JSON.parse(betaRoomRes.body) as { room: Room }).room
    assert(betaRoom.teamId === teamBeta.id, '(setup) memberB belongs to exactly one team -> inherited')

    // --- function-level: providerVisibleToRoom / resolveTaskTarget / targetForProvider ---
    assert(providerVisibleToRoom(alphaProvider as never, alphaRoom) === true, "providerVisibleToRoom: Alpha's own room sees it")
    assert(providerVisibleToRoom(alphaProvider as never, betaRoom) === false, "providerVisibleToRoom: Beta's room does NOT see Alpha's provider")
    assert(providerVisibleToRoom(globalProvider as never, alphaRoom) === true, 'providerVisibleToRoom: global provider visible to Alpha room')
    assert(providerVisibleToRoom(globalProvider as never, betaRoom) === true, 'providerVisibleToRoom: global provider visible to Beta room too')

    const betaResolved = resolveTaskTarget(db, betaRoom)
    assert(betaResolved.providerId !== alphaProvider.id, "resolveTaskTarget never resolves Beta's room onto Alpha's provider")

    const stolen = targetForProvider(db, alphaProvider.id, 'alpha-model', betaRoom)
    assert(stolen === null, "targetForProvider(alphaProvider, betaRoom) -> null (treated as missing)")
    const legit = targetForProvider(db, alphaProvider.id, 'alpha-model', alphaRoom)
    assert(legit !== null && legit.providerId === alphaProvider.id, "targetForProvider(alphaProvider, alphaRoom) -> resolves fine")

    // --- HTTP: GET /api/models?roomId= -------------------------------------
    const betaModels = JSON.parse(
      (await app.inject({ method: 'GET', url: `/api/models?roomId=${betaRoom.id}`, headers: authHeader(memberB.token) })).body,
    ) as { models: { providerId: string }[] }
    assert(!betaModels.models.some((m) => m.providerId === alphaProvider.id), "GET /api/models?roomId=<beta room> excludes Alpha's provider")
    assert(betaModels.models.some((m) => m.providerId === globalProvider.id), 'GET /api/models?roomId=<beta room> includes the global provider')

    const alphaModels = JSON.parse(
      (await app.inject({ method: 'GET', url: `/api/models?roomId=${alphaRoom.id}`, headers: authHeader(memberA.token) })).body,
    ) as { models: { providerId: string }[] }
    assert(alphaModels.models.some((m) => m.providerId === alphaProvider.id), "GET /api/models?roomId=<alpha room> includes Alpha's own provider")

    // No roomId at all -> isAdmin only (commit 3).
    const noRoomIdAsMember = await app.inject({ method: 'GET', url: '/api/models', headers: authHeader(memberA.token) })
    assert(noRoomIdAsMember.statusCode === 403, 'GET /api/models with no roomId as non-admin -> 403')
    const noRoomIdAsAdmin = await app.inject({ method: 'GET', url: '/api/models', headers: authHeader(admin1.token) })
    assert(noRoomIdAsAdmin.statusCode === 200, 'GET /api/models with no roomId as isAdmin -> 200 (full list)')

    // --- HTTP: PATCH /api/rooms/:id/model with a foreign-team provider -----
    const crossPatch = await app.inject({
      method: 'PATCH',
      url: `/api/rooms/${betaRoom.id}/model`,
      headers: authHeader(memberB.token),
      payload: { providerId: alphaProvider.id, model: 'alpha-model' },
    })
    assert(crossPatch.statusCode === 400, "PATCH /api/rooms/:id/model onto another team's provider -> 400")

    const globalPatch = await app.inject({
      method: 'PATCH',
      url: `/api/rooms/${betaRoom.id}/model`,
      headers: authHeader(memberB.token),
      payload: { providerId: globalProvider.id, model: 'global-model' },
    })
    assert(globalPatch.statusCode === 200, 'PATCH /api/rooms/:id/model onto the GLOBAL provider -> 200 (backward-compatible)')

    // --- HTTP: hiring/pinning an agent onto a foreign-team provider -> 400 --
    const hireForeign = await app.inject({
      method: 'POST',
      url: `/api/rooms/${betaRoom.id}/agents`,
      headers: authHeader(memberB.token),
      payload: { name: '试图越权的同事', providerId: alphaProvider.id },
    })
    assert(hireForeign.statusCode === 400, "POST /api/rooms/:id/agents pinned to another team's provider -> 400")
  }

  // ===========================================================================
  console.log('\n[4b] 管家分类调用 (classifyTask -> pickCheapestApiProvider) 遵守团队作用域')
  // ===========================================================================
  {
    // Stub fetch so classifyTask's LLM classification path never leaves the
    // process — this only asserts WHICH provider/key it reaches for, never
    // actually spends a token. Reused fixtures: alphaProvider (teamAlpha-only,
    // apiKey 'sk-alpha-secret') and globalProvider (teamId-less, apiKey
    // 'sk-global') from section [4]; alphaRoom/betaRoom still carry the
    // teamIds section [4] gave them (section [5] only untethers alphaRoom
    // afterwards).
    const originalFetch = global.fetch
    const fetchCalls: { url: string; apiKey: string | null }[] = []
    global.fetch = (async (url: string, init?: RequestInit) => {
      const headers = (init?.headers ?? {}) as Record<string, string>
      fetchCalls.push({ url: String(url), apiKey: headers['x-api-key'] ?? null })
      return {
        ok: true,
        json: async () => ({
          content: [{ type: 'text', text: JSON.stringify({ type: 'chat', difficulty: 'low', rationale: 'stub' }) }],
        }),
      } as Response
    }) as typeof fetch
    process.env.CREWMIND_BUTLER_LLM_CLASSIFY = '1'
    // No keyword hits in any classifier bucket -> heuristic is unconfident ->
    // classifyTask actually reaches for the cheap-model path below.
    const ambiguousPrompt = '帮我看看这周的安排然后告诉我结果'

    try {
      fetchCalls.length = 0
      const betaResult = await classifyTask(ambiguousPrompt, db, betaRoom)
      assert(
        fetchCalls.length === 1 && fetchCalls[0]?.apiKey === 'sk-global',
        "classifyTask(betaRoom)：分类调用只碰全局 provider 的 key，绝不用 Alpha 团队私有 key",
      )
      assert(betaResult.source === 'llm', 'classifyTask(betaRoom)：全局 provider 仍然可用，分类走通了 LLM 路径')

      fetchCalls.length = 0
      const noTeamResult = await classifyTask(ambiguousPrompt, db, null)
      assert(
        fetchCalls.length === 1 && fetchCalls[0]?.apiKey === 'sk-global',
        'classifyTask(无团队房间)：同样只碰全局 provider 的 key',
      )
      assert(noTeamResult.source === 'llm', 'classifyTask(无团队房间)：全局 provider 处处可选')

      fetchCalls.length = 0
      const alphaResult = await classifyTask(ambiguousPrompt, db, alphaRoom)
      assert(
        fetchCalls.length === 1 && fetchCalls[0]?.apiKey === 'sk-alpha-secret',
        'classifyTask(alphaRoom)：本团队房间仍可用本团队私有 provider 做分类（作用域内，非全局也一样可选）',
      )
      assert(alphaResult.source === 'llm', 'classifyTask(alphaRoom)：分类走通了 LLM 路径')
    } finally {
      global.fetch = originalFetch
      delete process.env.CREWMIND_BUTLER_LLM_CLASSIFY
    }
  }

  // ===========================================================================
  console.log('\n[5] PATCH /api/rooms/:id/team 自身级联：脱离作用域的钉选清回默认')
  // ===========================================================================
  {
    // alphaRoom is currently pinned to nothing in particular from section 4 —
    // pin it to Alpha's provider, then move it OUT of team Alpha and confirm
    // the pin is cleared.
    await app.inject({
      method: 'PATCH',
      url: `/api/rooms/${alphaRoom.id}/model`,
      headers: authHeader(memberA.token),
      payload: { providerId: alphaProvider.id, model: 'alpha-model' },
    })

    // Also hire a colleague pinned to Alpha's provider, to prove the agent
    // cascade fires too.
    const hireRes = await app.inject({
      method: 'POST',
      url: `/api/rooms/${alphaRoom.id}/agents`,
      headers: authHeader(memberA.token),
      payload: { name: '钉选 Alpha 的同事', providerId: alphaProvider.id },
    })
    assert(hireRes.statusCode === 201, '(setup) hired a colleague pinned to Alpha provider')
    const pinnedAgent = (JSON.parse(hireRes.body) as { agent: { id: string; providerId?: string } }).agent
    assert(pinnedAgent.providerId === alphaProvider.id, '(setup) the colleague is indeed pinned')

    const retTeam = await app.inject({
      method: 'PATCH',
      url: `/api/rooms/${alphaRoom.id}/team`,
      headers: authHeader(admin1.token),
      payload: { teamId: null },
    })
    assert(retTeam.statusCode === 200, 'PATCH /api/rooms/:id/team { teamId: null } -> 200')
    const untethered = (JSON.parse(retTeam.body) as { room: Room }).room
    assert(untethered.teamId === undefined, "the room's own teamId is cleared")
    assert(untethered.providerId === undefined, "the room's own model pin was cleared (Alpha's provider fell out of scope)")

    const agentsAfter = JSON.parse(
      (await app.inject({ method: 'GET', url: `/api/rooms/${alphaRoom.id}/agents`, headers: authHeader(memberA.token) })).body,
    ) as { agents: { id: string; providerId?: string }[] }
    const survivingAgent = agentsAfter.agents.find((a) => a.id === pinnedAgent.id)
    assert(survivingAgent?.providerId === undefined, "the colleague's provider pin was cleared by the same cascade")

    // Non-admin -> 403; unknown teamId -> 400.
    const teamPatchForbidden = await app.inject({
      method: 'PATCH',
      url: `/api/rooms/${alphaRoom.id}/team`,
      headers: authHeader(memberA.token),
      payload: { teamId: teamAlpha.id },
    })
    assert(teamPatchForbidden.statusCode === 403, 'PATCH /api/rooms/:id/team as non-admin -> 403')
    const teamPatchUnknown = await app.inject({
      method: 'PATCH',
      url: `/api/rooms/${alphaRoom.id}/team`,
      headers: authHeader(admin1.token),
      payload: { teamId: 'not-a-real-team' },
    })
    assert(teamPatchUnknown.statusCode === 400, 'PATCH /api/rooms/:id/team with unknown teamId -> 400')
  }

  // ===========================================================================
  console.log('\n[6] owner 端点鉴权 + hasApiKey 不含明文')
  // ===========================================================================
  {
    const noKey = await app.inject({ method: 'GET', url: '/api/owner/teams' })
    assert(noKey.statusCode === 401, 'GET /api/owner/teams with no X-Owner-Key -> 401')

    const wrongKey = await app.inject({ method: 'GET', url: '/api/owner/teams', headers: { 'x-owner-key': 'wrong' } })
    assert(wrongKey.statusCode === 401, 'GET /api/owner/teams with a wrong X-Owner-Key -> 401')

    const ok = await app.inject({ method: 'GET', url: '/api/owner/teams', headers: OWNER_HEADERS })
    assert(ok.statusCode === 200, 'GET /api/owner/teams with the right key -> 200')
    const ownerTeams = JSON.parse(ok.body) as { teams: { id: string }[]; unassignedUserIds: string[] }
    assert(Array.isArray(ownerTeams.unassignedUserIds), 'GET /api/owner/teams returns unassignedUserIds')
    // admin2 was never added to any team -> must show up as unassigned.
    assert(ownerTeams.unassignedUserIds.includes(admin2.userId), 'a user in no team appears in unassignedUserIds')

    const providersRaw = await app.inject({ method: 'GET', url: '/api/owner/providers', headers: OWNER_HEADERS })
    assert(!providersRaw.body.includes('sk-alpha-secret'), 'owner providers response never contains a raw stored API key')
    assert(!providersRaw.body.includes('sk-global'), 'owner providers response never contains a raw stored API key (2nd row)')
    const ownerProviders = JSON.parse(providersRaw.body) as { providers: { id: string; hasApiKey?: boolean }[] }
    const globalRow = ownerProviders.providers.find((p) => p.id === globalProvider.id)
    assert(globalRow?.hasApiKey === true, "hasApiKey correctly reports true without exposing the key itself")

    // teamId filter.
    const filtered = JSON.parse(
      (await app.inject({ method: 'GET', url: `/api/owner/providers?teamId=${teamAlpha.id}`, headers: OWNER_HEADERS })).body,
    ) as { providers: { id: string }[] }
    assert(
      filtered.providers.every((p) => p.id !== globalProvider.id),
      'GET /api/owner/providers?teamId=<alpha> excludes the global row',
    )
    const globalFiltered = JSON.parse(
      (await app.inject({ method: 'GET', url: '/api/owner/providers?teamId=global', headers: OWNER_HEADERS })).body,
    ) as { providers: { id: string }[] }
    assert(
      globalFiltered.providers.some((p) => p.id === globalProvider.id),
      "GET /api/owner/providers?teamId=global includes the global row",
    )

    const subs = await app.inject({ method: 'GET', url: '/api/owner/subscriptions', headers: OWNER_HEADERS })
    assert(subs.statusCode === 200, 'GET /api/owner/subscriptions -> 200')
    const subsBody = JSON.parse(subs.body) as { runtimes: { runtime?: string; kind: string }[] }
    assert(subsBody.runtimes.length === 2, 'GET /api/owner/subscriptions reports both known runtimes (claude-code, codex)')
    assert(subsBody.runtimes.every((r) => r.kind === 'subscription'), 'every synthesized entry is kind: subscription')

    // owner POST/PATCH team with a bad adminUserId (not an admin) -> 400.
    const badAdminTeam = await app.inject({
      method: 'POST',
      url: '/api/owner/teams',
      headers: OWNER_HEADERS,
      payload: { name: '坏管理员团队', adminUserId: memberA.userId },
    })
    assert(badAdminTeam.statusCode === 400, 'POST /api/owner/teams with a non-admin adminUserId -> 400')

    const goodOwnerTeam = await app.inject({
      method: 'POST',
      url: '/api/owner/teams',
      headers: OWNER_HEADERS,
      payload: { name: 'Owner 创建的团队', adminUserId: admin2.userId },
    })
    assert(goodOwnerTeam.statusCode === 201, 'POST /api/owner/teams with a real admin adminUserId -> 201')
  }

  // ===========================================================================
  console.log('\n[7] 建群自动归属：0 / 1 / 多个团队三种情形')
  // ===========================================================================
  {
    // memberB belongs to exactly Beta at this point in the suite.
    const oneTeamRoom = JSON.parse(
      (
        await app.inject({
          method: 'POST',
          url: '/api/rooms',
          headers: authHeader(memberB.token),
          payload: { name: 'memberB 的第二个房间' },
        })
      ).body,
    ) as { room: Room }
    assert(oneTeamRoom.room.teamId === teamBeta.id, '恰好 1 个团队 -> 新房间自动归入该团队')

    // Add memberB into Alpha too -> now 2 teams -> next room stays unassigned.
    await app.inject({
      method: 'POST',
      url: `/api/teams/${teamAlpha.id}/members`,
      headers: authHeader(admin1.token),
      payload: { userId: memberB.userId },
    })
    const twoTeamsRoom = JSON.parse(
      (
        await app.inject({
          method: 'POST',
          url: '/api/rooms',
          headers: authHeader(memberB.token),
          payload: { name: 'memberB 在两个团队时建的房间' },
        })
      ).body,
    ) as { room: Room }
    assert(twoTeamsRoom.room.teamId === undefined, '属于 >1 个团队 -> 新房间不自动归属，留空')

    // A brand new user in zero teams.
    const memberC = await register('成员丙', await invite(admin1.token))
    const zeroTeamsRoom = JSON.parse(
      (
        await app.inject({
          method: 'POST',
          url: '/api/rooms',
          headers: authHeader(memberC.token),
          payload: { name: 'memberC 的房间' },
        })
      ).body,
    ) as { room: Room }
    assert(zeroTeamsRoom.room.teamId === undefined, '属于 0 个团队 -> 新房间不自动归属，留空')

    // Uniformity across room kinds — workbench, still memberC (0 teams).
    const workbenchRoom = JSON.parse(
      (
        await app.inject({
          method: 'POST',
          url: '/api/rooms',
          headers: authHeader(memberC.token),
          payload: { name: 'memberC 的工作台', kind: 'workbench' },
        })
      ).body,
    ) as { room: Room }
    assert(workbenchRoom.room.teamId === undefined, 'workbench 房间遵循同一条自动归属规则（0 个团队 -> 留空）')

    // Now put memberC into exactly one team and prove a workbench room picks it up too.
    const soloTeam = (
      JSON.parse(
        (
          await app.inject({
            method: 'POST',
            url: '/api/teams',
            headers: authHeader(admin1.token),
            payload: { name: 'memberC 独属团队' },
          })
        ).body,
      ) as { team: { id: string } }
    ).team
    await app.inject({
      method: 'POST',
      url: `/api/teams/${soloTeam.id}/members`,
      headers: authHeader(admin1.token),
      payload: { userId: memberC.userId },
    })
    const workbenchRoom2 = JSON.parse(
      (
        await app.inject({
          method: 'POST',
          url: '/api/rooms',
          headers: authHeader(memberC.token),
          payload: { name: 'memberC 的工作台 2', kind: 'workbench' },
        })
      ).body,
    ) as { room: Room }
    assert(workbenchRoom2.room.teamId === soloTeam.id, 'workbench 房间同样在恰好 1 个团队时自动归属（与普通群规则一致）')

    // And a dm room, same rule.
    const memberD = await register('成员丁', await invite(admin1.token))
    // dm requires the two users to already share a live room — add memberD
    // into memberC's solo team's... actually dm visibility is keyed off
    // ROOM membership, not team membership, so put them in a shared room first.
    const sharedRoomRes = await app.inject({
      method: 'POST',
      url: '/api/rooms',
      headers: authHeader(memberC.token),
      payload: { name: 'C 和 D 的共同群' },
    })
    const sharedRoom = (JSON.parse(sharedRoomRes.body) as { room: Room }).room
    await app.inject({
      method: 'POST',
      url: `/api/rooms/${sharedRoom.id}/members`,
      headers: authHeader(memberC.token),
      payload: { userId: memberD.userId },
    })
    const dmRes = await app.inject({
      method: 'POST',
      url: '/api/dm',
      headers: authHeader(memberC.token),
      payload: { userId: memberD.userId },
    })
    const dmRoom = (JSON.parse(dmRes.body) as { room: Room }).room
    assert(dmRoom.teamId === soloTeam.id, 'dm 房间同样遵循自动归属规则（创建者 memberC 恰好 1 个团队）')
  }

  console.log(`\n${passed} passed, ${failed} failed`)
  if (failed > 0) process.exit(1)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
