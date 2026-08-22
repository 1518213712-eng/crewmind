// E2E: /api/providers CRUD admin-gating — 安全修复 (2026-08-22).
//
// Background (see the hand-off report / docs/AGENT_BRIEF.md for the fuller
// story): routes/providers.ts's GET/POST/PATCH/DELETE /api/providers and
// POST /api/providers/:id/test used to check only "is this a logged-in
// user", not isAdmin — so any team member could read (and rewrite, and
// delete) every provider's configuration, including whether an API key was
// set. This suite locks that door and proves the two endpoints that stay
// login-only on purpose (GET /api/models, PATCH /api/rooms/:id/model) still
// work for a non-admin member.
//
// Run:  npx tsx apps/server/src/e2e/providerAdminGate.e2e.ts   (from repo root)
//
// Pure REST over app.inject() against a throwaway SQLite db. No agent
// runtime is ever constructed, no websocket, no model call, no money spent —
// every assertion here is about HTTP status codes on the provider/model
// endpoints.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import fastify from 'fastify'
import { openDb } from '../db'
import { registerRoutes } from '../routes'
import { registerProviderRoutes } from '../routes/providers'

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
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'crewmind-provideradmin-e2e-'))
  const dbPath = path.join(tmp, 'e2e.db')
  const db = openDb(dbPath)
  const workspacesDir = path.join(tmp, 'workspaces')
  fs.mkdirSync(workspacesDir, { recursive: true })

  const app = fastify({ logger: false })
  registerRoutes(app, { db, workspacesDir, listRoomTasks: () => [] })
  registerProviderRoutes(app, { db })
  await app.ready()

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

  // First registration on an empty db becomes the admin (db.ts's bootstrap rule).
  const admin = await register('管理员')
  assert(admin.isAdmin === true, 'first registrant is bootstrapped as admin')

  // Every registration after the first admin requires an invite code.
  const inviteRes = await app.inject({ method: 'POST', url: '/api/invites', headers: authHeader(admin.token) })
  const { code: inviteCode } = JSON.parse(inviteRes.body) as { code: string }
  const member = await register('普通成员', inviteCode)
  assert(member.isAdmin === false, 'second registrant is an ordinary member')

  console.log('\n[1] 非管理员调用 provider CRUD -> 403')
  {
    const getRes = await app.inject({ method: 'GET', url: '/api/providers', headers: authHeader(member.token) })
    assert(getRes.statusCode === 403, 'GET /api/providers as non-admin -> 403')

    const postRes = await app.inject({
      method: 'POST',
      url: '/api/providers',
      headers: authHeader(member.token),
      payload: { name: '越权 provider', kind: 'api', wire: 'anthropic', apiKey: 'sk-nope' },
    })
    assert(postRes.statusCode === 403, 'POST /api/providers as non-admin -> 403')
    assert(
      db.listProviders().every((p) => p.name !== '越权 provider'),
      'the unauthorized POST did not actually create a row',
    )

    // Need a real row to attack PATCH/DELETE/test — create it as the admin.
    const created = await app.inject({
      method: 'POST',
      url: '/api/providers',
      headers: authHeader(admin.token),
      payload: { name: '被攻击的 provider', kind: 'api', wire: 'anthropic', apiKey: 'sk-real', models: ['m1'] },
    })
    assert(created.statusCode === 201, '(setup) admin can create a provider')
    const providerId = (JSON.parse(created.body) as { provider: { id: string } }).provider.id

    const patchRes = await app.inject({
      method: 'PATCH',
      url: `/api/providers/${providerId}`,
      headers: authHeader(member.token),
      payload: { name: '改名' },
    })
    assert(patchRes.statusCode === 403, 'PATCH /api/providers/:id as non-admin -> 403')
    assert(db.getProviderById(providerId)?.name === '被攻击的 provider', 'the unauthorized PATCH did not change the row')

    const testRes = await app.inject({
      method: 'POST',
      url: `/api/providers/${providerId}/test`,
      headers: authHeader(member.token),
    })
    assert(testRes.statusCode === 403, 'POST /api/providers/:id/test as non-admin -> 403')

    const deleteRes = await app.inject({
      method: 'DELETE',
      url: `/api/providers/${providerId}`,
      headers: authHeader(member.token),
    })
    assert(deleteRes.statusCode === 403, 'DELETE /api/providers/:id as non-admin -> 403')
    assert(db.getProviderById(providerId) !== null, 'the unauthorized DELETE did not remove the row')

    // Sanity: the admin CAN do all of the above (proves the 403s above are
    // really about isAdmin, not a bug that blocks everyone).
    const adminPatch = await app.inject({
      method: 'PATCH',
      url: `/api/providers/${providerId}`,
      headers: authHeader(admin.token),
      payload: { name: '管理员改名' },
    })
    assert(adminPatch.statusCode === 200, 'PATCH /api/providers/:id as admin -> 200')
    const adminDelete = await app.inject({
      method: 'DELETE',
      url: `/api/providers/${providerId}`,
      headers: authHeader(admin.token),
    })
    assert(adminDelete.statusCode === 200, 'DELETE /api/providers/:id as admin -> 200')

    // Unauthenticated -> 401, not 403 (no session at all).
    const noAuth = await app.inject({ method: 'GET', url: '/api/providers' })
    assert(noAuth.statusCode === 401, 'GET /api/providers with no token -> 401')
  }

  console.log('\n[2] PATCH /api/rooms/:id/model 对普通成员保持登录即用（不要求 isAdmin）')
  {
    // A fresh provider + a room the member belongs to, to exercise the
    // still-login-only endpoint end to end.
    const providerRes = await app.inject({
      method: 'POST',
      url: '/api/providers',
      headers: authHeader(admin.token),
      payload: { name: '公用 provider', kind: 'api', wire: 'anthropic', apiKey: 'sk-shared', models: ['shared-model'] },
    })
    const providerId = (JSON.parse(providerRes.body) as { provider: { id: string } }).provider.id

    const roomRes = await app.inject({
      method: 'POST',
      url: '/api/rooms',
      headers: authHeader(member.token),
      payload: { name: '成员自己的房间' },
    })
    const roomId = (JSON.parse(roomRes.body) as { room: { id: string } }).room.id

    const patchModel = await app.inject({
      method: 'PATCH',
      url: `/api/rooms/${roomId}/model`,
      headers: authHeader(member.token),
      payload: { providerId, model: 'shared-model' },
    })
    assert(patchModel.statusCode === 200, 'PATCH /api/rooms/:id/model as non-admin room member -> 200 (unaffected by the CRUD gate)')

    // GET /api/models scoped to this room (?roomId=) is likewise a member
    // door, not admin-only — see teams.e2e.ts for the full scoping suite
    // (roomId filtering, the no-roomId isAdmin-only branch added in commit 3).
    const modelsScoped = await app.inject({
      method: 'GET',
      url: `/api/models?roomId=${roomId}`,
      headers: authHeader(member.token),
    })
    assert(modelsScoped.statusCode === 200, 'GET /api/models?roomId=<own room> as non-admin -> 200')
  }

  console.log(`\n${passed} passed, ${failed} failed`)
  if (failed > 0) process.exit(1)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
