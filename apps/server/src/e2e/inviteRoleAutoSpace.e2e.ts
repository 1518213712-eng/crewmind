// E2E: 邀请码分型（member/admin）+ owner 直建账号 + 管理员自动建空间
// (2026-08-23, see docs/AGENT_BRIEF.md's hand-off and
// packages/shared/src/protocol.ts's "邀请码分型" / "直接新增账号" /
// "自动建空间规则" sections for the full contract this suite verifies).
//
// Covers, end to end over app.inject() against a throwaway SQLite db:
//   [1] admin-role invite code registration -> isAdmin=true + auto-created
//       team space ("<name> 的空间", adminUserId=新用户, memberIds=[本人]).
//   [2] member-role invite code registration -> no team created, not admin.
//   [3] Space-name collision -> numeric suffix ("<name> 的空间 2").
//   [4] POST /api/owner/users: with an explicit password, without one
//       (temporary password echoed exactly once), isAdmin true/false, and
//       the name-conflict 409.
//   [5] PATCH /api/owner/users/:id (promote an EXISTING member) does NOT
//       auto-create a space.
//   [6] A legacy invite code with no `role` column value (simulates a
//       pre-migration row) registers as an ordinary member.
//   [7] GET /api/owner/invites and POST /api/invites both carry `role`.
//   [8] Every owner endpoint added/touched here -> 401 with no X-Owner-Key.
//
// No agent runtime is ever invoked (`createAgentMemberService` is wired only
// because routes/teams.ts's TeamRoutesDeps requires it for GET /api/teams —
// the same "pure DB writes, no model call" service teams.e2e.ts uses; see
// its own doc comment). No @ mention, no task, no money spent.
//
// Run:  npx tsx apps/server/src/e2e/inviteRoleAutoSpace.e2e.ts   (from repo root)

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import fastify from 'fastify'
import { createAgentMemberService } from '../agents'
import { normalizeInviteCode } from '../accounts/codes'
import { openDb } from '../db'
import { registerOwnerRoutes } from '../routes/owner'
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

interface Team {
  id: string
  name: string
  adminUserId: string
  memberIds: string[]
  createdAt: number
}

async function main() {
  process.env.CREWMIND_OWNER_KEY = 'e2e-owner-key'

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'crewmind-invite-role-e2e-'))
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
  registerOwnerRoutes(app, { db, dbPath, workspacesDir, broadcastAnnouncement: () => {} })
  await app.ready()

  const OWNER_HEADERS = { 'x-owner-key': 'e2e-owner-key' }
  function authHeader(token: string) {
    return { authorization: `Bearer ${token}` }
  }

  async function register(name: string, inviteCode?: string) {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { name, password: 'password123', ...(inviteCode ? { inviteCode } : {}) },
    })
    const body = JSON.parse(res.body) as {
      token?: string
      user?: { id: string; isAdmin: boolean; name: string }
      error?: string
    }
    return { status: res.statusCode, token: body.token, user: body.user, error: body.error }
  }

  async function issueInvite(adminToken: string, role?: 'member' | 'admin') {
    const res = await app.inject({
      method: 'POST',
      url: '/api/invites',
      headers: authHeader(adminToken),
      payload: role ? { role } : {},
    })
    return JSON.parse(res.body) as { code: string; expiresAt: number; role: string }
  }

  async function ownerIssueInvite(role?: 'member' | 'admin') {
    const res = await app.inject({
      method: 'POST',
      url: '/api/owner/invites',
      headers: OWNER_HEADERS,
      payload: role ? { role } : {},
    })
    return { status: res.statusCode, body: JSON.parse(res.body) as { code: string; role: string } }
  }

  async function listTeamsAsAdmin(adminToken: string): Promise<Team[]> {
    const res = await app.inject({ method: 'GET', url: '/api/teams', headers: authHeader(adminToken) })
    return (JSON.parse(res.body) as { teams: Team[] }).teams
  }

  // --- bootstrap: first registrant becomes the server's admin, invite-free. ---
  const admin1 = await register('创始管理员')
  assert(admin1.status === 200 && admin1.user?.isAdmin === true, '(setup) first registrant is admin, no invite needed')
  // Bootstrap must NOT auto-create a space (no invite code / role involved).
  {
    const teams = await listTeamsAsAdmin(admin1.token!)
    assert(teams.length === 0, '(setup) bootstrap registration does not auto-create a team space')
  }

  // ===========================================================================
  console.log('\n[1] admin 邀请码注册 -> isAdmin=true + 自动建空间')
  // ===========================================================================
  {
    const invite = await issueInvite(admin1.token!, 'admin')
    assert(invite.role === 'admin', 'POST /api/invites { role: "admin" } echoes role=admin')

    const reg = await register('小柯', invite.code)
    assert(reg.status === 200, 'admin-role invite registration -> 200')
    assert(reg.user?.isAdmin === true, 'redeemer becomes isAdmin=true')

    const teams = await listTeamsAsAdmin(admin1.token!)
    const space = teams.find((t) => t.adminUserId === reg.user!.id)
    assert(space !== undefined, 'a team space now exists, owned by the new admin')
    assert(space?.name === '小柯 的空间', 'space is named "<用户名> 的空间"')
    assert(
      space?.memberIds.length === 1 && space.memberIds[0] === reg.user!.id,
      'space membership is exactly the new admin (本人)',
    )
  }

  // ===========================================================================
  console.log('\n[2] member 邀请码注册 -> 无空间，不是管理员')
  // ===========================================================================
  {
    const beforeCount = (await listTeamsAsAdmin(admin1.token!)).length

    const memberInvite = await issueInvite(admin1.token!, 'member')
    assert(memberInvite.role === 'member', 'POST /api/invites { role: "member" } echoes role=member')
    const defaultInvite = await issueInvite(admin1.token!)
    assert(defaultInvite.role === 'member', 'POST /api/invites with no role field defaults to member')

    const reg = await register('普通成员甲', memberInvite.code)
    assert(reg.status === 200 && reg.user?.isAdmin === false, 'member-role invite registration -> ordinary member')

    const afterCount = (await listTeamsAsAdmin(admin1.token!)).length
    assert(afterCount === beforeCount, 'member-role registration creates no team space')
  }

  // ===========================================================================
  console.log('\n[3] 自动建空间名字冲突 -> 追加序号')
  // ===========================================================================
  {
    // Pre-seed a team already named the way the next admin's auto-space would be.
    const preseed = await app.inject({
      method: 'POST',
      url: '/api/teams',
      headers: authHeader(admin1.token!),
      payload: { name: '老鹰 的空间' },
    })
    assert(preseed.statusCode === 201, '(setup) pre-seed a colliding team name')

    const invite = await issueInvite(admin1.token!, 'admin')
    const reg = await register('老鹰', invite.code)
    assert(reg.status === 200 && reg.user?.isAdmin === true, '(setup) second admin named 老鹰 registers fine')

    const teams = await listTeamsAsAdmin(admin1.token!)
    const space = teams.find((t) => t.adminUserId === reg.user!.id)
    assert(space?.name === '老鹰 的空间 2', 'colliding auto-space name gets " 2" suffix')
  }

  // ===========================================================================
  console.log('\n[4] POST /api/owner/users — 直建账号')
  // ===========================================================================
  {
    // With an explicit password: no temporaryPassword in the response.
    const withPw = await app.inject({
      method: 'POST',
      url: '/api/owner/users',
      headers: OWNER_HEADERS,
      payload: { name: '直建成员甲', password: 'explicitpw123', isAdmin: false },
    })
    const withPwBody = JSON.parse(withPw.body) as { user?: { id: string; isAdmin: boolean }; temporaryPassword?: string }
    assert(withPw.statusCode === 200, 'POST /api/owner/users with password -> 200')
    assert(withPwBody.temporaryPassword === undefined, 'no temporaryPassword echoed when caller supplied one')
    assert(withPwBody.user?.isAdmin === false, 'isAdmin defaults/false -> ordinary member')

    const teamsBefore = (await listTeamsAsAdmin(admin1.token!)).length

    // Without a password: server mints one, echoed exactly once.
    const noPw = await app.inject({
      method: 'POST',
      url: '/api/owner/users',
      headers: OWNER_HEADERS,
      payload: { name: '直建管理员乙', isAdmin: true },
    })
    const noPwBody = JSON.parse(noPw.body) as {
      user?: { id: string; isAdmin: boolean; name: string }
      temporaryPassword?: string
    }
    assert(noPw.statusCode === 200, 'POST /api/owner/users without password -> 200')
    assert(
      typeof noPwBody.temporaryPassword === 'string' && noPwBody.temporaryPassword.length >= 8,
      'a temporary password is generated and returned once',
    )
    assert(noPwBody.user?.isAdmin === true, 'isAdmin: true -> account created as admin')

    // That new temp password must actually work for login.
    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { name: '直建管理员乙', password: noPwBody.temporaryPassword },
    })
    assert(loginRes.statusCode === 200, 'the generated temporary password logs the new admin in')

    const teamsAfter = await listTeamsAsAdmin(admin1.token!)
    assert(teamsAfter.length === teamsBefore + 1, 'isAdmin:true owner-direct-create auto-creates exactly one space')
    const space = teamsAfter.find((t) => t.adminUserId === noPwBody.user!.id)
    assert(space?.name === '直建管理员乙 的空间', 'owner-direct admin space uses the same "<name> 的空间" naming rule')
    assert(space?.memberIds.length === 1, 'owner-direct admin space has exactly one member (本人)')

    // Name conflict -> 409.
    const conflict = await app.inject({
      method: 'POST',
      url: '/api/owner/users',
      headers: OWNER_HEADERS,
      payload: { name: '直建成员甲', password: 'anotherpw123' },
    })
    assert(conflict.statusCode === 409, 'POST /api/owner/users with a taken name -> 409')
  }

  // ===========================================================================
  console.log('\n[5] PATCH /api/owner/users/:id 升级为管理员 — 不建空间')
  // ===========================================================================
  {
    const memberInviteForPromote = await issueInvite(admin1.token!, 'member')
    const promoteTarget = await register('待升级成员', memberInviteForPromote.code)
    assert(promoteTarget.status === 200 && promoteTarget.user?.isAdmin === false, '(setup) ordinary member registered')

    const teamsBefore = (await listTeamsAsAdmin(admin1.token!)).length

    const patch = await app.inject({
      method: 'PATCH',
      url: `/api/owner/users/${promoteTarget.user!.id}`,
      headers: OWNER_HEADERS,
      payload: { isAdmin: true },
    })
    assert(patch.statusCode === 200, 'PATCH /api/owner/users/:id { isAdmin: true } -> 200')
    const patchBody = JSON.parse(patch.body) as { user: { isAdmin: boolean } }
    assert(patchBody.user.isAdmin === true, 'target is now isAdmin')

    const teamsAfter = (await listTeamsAsAdmin(admin1.token!)).length
    assert(teamsAfter === teamsBefore, 'promoting an EXISTING member does NOT auto-create a team space')
  }

  // ===========================================================================
  console.log('\n[6] 老无 role 邀请码 -> 按 member 解释')
  // ===========================================================================
  {
    // Simulate a pre-migration row: written directly, bypassing issueInvite,
    // so its `role` column is genuinely NULL rather than the string 'member'.
    // Storage always uses the canonical normalized form (see
    // accounts/codes.ts) — registerAccount normalizes the caller's input the
    // same way before lookup, so the stored row must already be in that form.
    const legacyCode = normalizeInviteCode('CREW-LEGACYTESTCD')
    db.sqlite
      .prepare(
        `INSERT INTO invite_codes (code, created_by, created_at, used_by, used_at, expires_at, role)
         VALUES (?, ?, ?, NULL, NULL, ?, NULL)`,
      )
      .run(legacyCode, admin1.user!.id, Date.now(), Date.now() + 999999999)

    const listed = await app.inject({ method: 'GET', url: '/api/owner/invites', headers: OWNER_HEADERS })
    const invites = (JSON.parse(listed.body) as { invites: { code: string; role: string }[] }).invites
    const legacyListed = invites.find((i) => i.code === legacyCode)
    assert(legacyListed?.role === 'member', 'a NULL-role row lists back as role: "member"')

    const teamsBefore = (await listTeamsAsAdmin(admin1.token!)).length
    const reg = await register('老码注册用户', legacyCode)
    assert(reg.status === 200 && reg.user?.isAdmin === false, 'registering with a legacy no-role code -> ordinary member')
    const teamsAfter = (await listTeamsAsAdmin(admin1.token!)).length
    assert(teamsAfter === teamsBefore, 'legacy no-role code registration creates no space')
  }

  // ===========================================================================
  console.log('\n[7] owner invites 列表带 role')
  // ===========================================================================
  {
    const memberIssued = await ownerIssueInvite('member')
    assert(memberIssued.status === 200 && memberIssued.body.role === 'member', 'POST /api/owner/invites { role: "member" }')
    const adminIssued = await ownerIssueInvite('admin')
    assert(adminIssued.status === 200 && adminIssued.body.role === 'admin', 'POST /api/owner/invites { role: "admin" }')

    const listed = await app.inject({ method: 'GET', url: '/api/owner/invites', headers: OWNER_HEADERS })
    const invites = (JSON.parse(listed.body) as { invites: { code: string; role: string }[] }).invites
    assert(
      invites.some((i) => i.code === memberIssued.body.code && i.role === 'member'),
      'GET /api/owner/invites lists the member code with role=member',
    )
    assert(
      invites.some((i) => i.code === adminIssued.body.code && i.role === 'admin'),
      'GET /api/owner/invites lists the admin code with role=admin',
    )
  }

  // ===========================================================================
  console.log('\n[8] 无鉴权 -> 401')
  // ===========================================================================
  {
    const noKeyUsers = await app.inject({ method: 'POST', url: '/api/owner/users', payload: { name: '不该被建' } })
    assert(noKeyUsers.statusCode === 401, 'POST /api/owner/users with no X-Owner-Key -> 401')

    const noKeyInvites = await app.inject({ method: 'POST', url: '/api/owner/invites' })
    assert(noKeyInvites.statusCode === 401, 'POST /api/owner/invites with no X-Owner-Key -> 401')

    const noKeyList = await app.inject({ method: 'GET', url: '/api/owner/invites' })
    assert(noKeyList.statusCode === 401, 'GET /api/owner/invites with no X-Owner-Key -> 401')

    const noKeyPatch = await app.inject({
      method: 'PATCH',
      url: `/api/owner/users/${admin1.user!.id}`,
      payload: { isAdmin: true },
    })
    assert(noKeyPatch.statusCode === 401, 'PATCH /api/owner/users/:id with no X-Owner-Key -> 401')
  }

  console.log(`\n${passed} passed, ${failed} failed`)
  db.sqlite.close()
  fs.rmSync(tmp, { recursive: true, force: true })
  if (failed > 0) process.exit(1)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
