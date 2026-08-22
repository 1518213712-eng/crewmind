// E2E: GET /api/usage/quota team-scoping (2026-08-22 fix).
//
// Background: teams.e2e.ts already proves providers/resolve.ts's
// `providerVisibleToRoom` keeps a team-scoped provider's KEY unreachable from
// another team's room. But GET /api/usage/quota (routes/usage.ts ->
// providers/quota.ts's getProviderQuotas) used to skip that gate entirely —
// it called `db.listProviders()` unfiltered and handed every logged-in member
// the full list's name/kind/balance/usage% for EVERY provider on the server,
// including another team's private one. That leaks the private provider's
// existence and spend pattern even though its key stays hidden.
//
// Fix: getProviderQuotas gained an optional `{ visibleTeamIds }` filter
// (providers/quota.ts), and the route now passes it for every non-admin
// caller — isAdmin still gets the full, unfiltered list (the operator view).
//
// This suite proves the HTTP-level contract with three team compositions:
// a member scoped to Alpha only, one scoped to Beta only, and isAdmin. No
// agent runtime, no websocket, no real vendor call — the fixture providers
// all use wire 'anthropic' with a fake key and no baseUrl, so
// providers/quota.ts's BALANCE_PROBES table (deepseek/openrouter/moonshot
// hosts only) never matches api.anthropic.com and every probe short-circuits
// to `unavailableReason` before touching the network (see quota.ts's
// probeApiBalance: no match in BALANCE_PROBES -> return before `fetch`).
//
// Run:  npx tsx apps/server/src/e2e/usageQuotaScope.e2e.ts   (from repo root)

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import fastify from 'fastify'
import { createAgentMemberService } from '../agents'
import { openDb } from '../db'
import { registerOwnerRoutes } from '../routes/owner'
import { registerRoutes } from '../routes'
import { registerTeamRoutes } from '../routes/teams'
import { registerUsageRoutes } from '../routes/usage'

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

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'crewmind-usage-quota-scope-e2e-'))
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
  registerRoutes(app, { db, workspacesDir, listRoomTasks: () => [] })
  registerTeamRoutes(app, { db, agents })
  registerUsageRoutes(app, { db })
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

  // --- bootstrap: one admin, two members each in their own single team ------
  const admin = await register('管理员')
  assert(admin.isAdmin === true, '(setup) first registrant is admin')
  const memberAlpha = await register('Alpha 成员', await invite(admin.token))
  const memberBeta = await register('Beta 成员', await invite(admin.token))

  async function createTeam(name: string) {
    const res = await app.inject({ method: 'POST', url: '/api/teams', headers: authHeader(admin.token), payload: { name } })
    return (JSON.parse(res.body) as { team: { id: string } }).team
  }
  async function addMember(teamId: string, userId: string) {
    await app.inject({
      method: 'POST',
      url: `/api/teams/${teamId}/members`,
      headers: authHeader(admin.token),
      payload: { userId },
    })
  }

  const teamAlpha = await createTeam('Alpha 团队')
  const teamBeta = await createTeam('Beta 团队')
  await addMember(teamAlpha.id, memberAlpha.userId)
  await addMember(teamBeta.id, memberBeta.userId)

  async function createOwnerProvider(name: string, apiKey: string, models: string[], teamId?: string) {
    const res = await app.inject({
      method: 'POST',
      url: '/api/owner/providers',
      headers: OWNER_HEADERS,
      payload: { name, kind: 'api', wire: 'anthropic', apiKey, models, ...(teamId ? { teamId } : {}) },
    })
    return (JSON.parse(res.body) as { provider: { id: string } }).provider
  }

  const globalProvider = await createOwnerProvider('全局共享 provider', 'sk-global-quota', ['global-model'])
  const alphaProvider = await createOwnerProvider('Alpha 私有 provider', 'sk-alpha-quota', ['alpha-model'], teamAlpha.id)
  const betaProvider = await createOwnerProvider('Beta 私有 provider', 'sk-beta-quota', ['beta-model'], teamBeta.id)

  console.log('\n[1] GET /api/usage/quota 的团队作用域')
  {
    async function quotaIds(token: string): Promise<string[]> {
      const res = await app.inject({ method: 'GET', url: '/api/usage/quota', headers: authHeader(token) })
      assert(res.statusCode === 200, 'GET /api/usage/quota -> 200')
      const body = JSON.parse(res.body) as { quotas: { providerId: string }[] }
      return body.quotas.map((q) => q.providerId)
    }

    const alphaIds = await quotaIds(memberAlpha.token)
    assert(
      alphaIds.includes(globalProvider.id) && alphaIds.includes(alphaProvider.id),
      'Alpha 成员：看得到全局 provider + 本队 provider',
    )
    assert(!alphaIds.includes(betaProvider.id), '普通成员看不见别队私有条目：Alpha 成员看不到 Beta 团队的私有 provider')

    const betaIds = await quotaIds(memberBeta.token)
    assert(
      betaIds.includes(globalProvider.id) && betaIds.includes(betaProvider.id),
      'Beta 成员：看得到全局 provider + 本队 provider',
    )
    assert(!betaIds.includes(alphaProvider.id), '普通成员看不见别队私有条目：Beta 成员看不到 Alpha 团队的私有 provider')

    const adminIds = await quotaIds(admin.token)
    assert(
      adminIds.includes(globalProvider.id) && adminIds.includes(alphaProvider.id) && adminIds.includes(betaProvider.id),
      'isAdmin：全量，三个 provider（全局 + 两个团队私有）都在返回里',
    )

    const noAuth = await app.inject({ method: 'GET', url: '/api/usage/quota' })
    assert(noAuth.statusCode === 401, 'GET /api/usage/quota 无鉴权头 -> 401')
  }

  console.log(`\n${passed} passed, ${failed} failed`)
  if (failed > 0) process.exit(1)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
