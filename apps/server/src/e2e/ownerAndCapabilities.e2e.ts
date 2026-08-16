// E2E: invite deletion, owner user-role management, skill-zip upload,
// MCP-manifest import, owner capability library, room-capability REST, purge
// cascade, and the migration bundle — 2026-08-16 additions to the server's
// owner/skills/routes surface.
//
// Run:  npx tsx apps/server/src/e2e/ownerAndCapabilities.e2e.ts   (from repo root)
//
// No agent runtime, no websocket, no model call and no money spent: every
// endpoint here is plain REST over a Fastify instance driven with
// `app.inject()` against a throwaway SQLite database in a temp dir. Zip
// fixtures are built with the real `zip`/`python3` binaries so the
// zip-slip/frontmatter validation is exercised against genuine archives, not
// hand-rolled buffers that might not match the real format's edge cases.

import { execFileSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import fastify from 'fastify'
import multipart from '@fastify/multipart'
import { openDb } from '../db'
import { registerRoutes } from '../routes'
import { registerOwnerRoutes } from '../routes/owner'
import { registerSkillRoutes } from '../routes/skills'
import { registerRoomCapabilityRoutes } from '../routes/roomCapabilities'
import { registerPurgeRoutes } from '../routes/purge'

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

// --- multipart helper ---------------------------------------------------------

function multipartZipBody(filename: string, content: Buffer): { body: Buffer; contentType: string } {
  const boundary = `----crewmindE2E${crypto.randomBytes(8).toString('hex')}`
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\n` +
      `Content-Type: application/zip\r\n\r\n`,
  )
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`)
  return { body: Buffer.concat([head, content, tail]), contentType: `multipart/form-data; boundary=${boundary}` }
}

// --- zip fixtures (built with the real `zip`/`python3` binaries) -------------

function sh(cmd: string, args: string[], cwd: string) {
  execFileSync(cmd, args, { cwd })
}

function buildGoodSkillZip(scratch: string): Buffer {
  const dir = path.join(scratch, 'good-src')
  fs.mkdirSync(path.join(dir, 'skilldir'), { recursive: true })
  fs.writeFileSync(
    path.join(dir, 'skilldir', 'SKILL.md'),
    '---\nname: E2E 测试技能\ndescription: 专供 e2e 使用的技能包\n---\n\n正文。\n',
  )
  const zipPath = path.join(scratch, 'good.zip')
  sh('zip', ['-q', '-r', zipPath, 'skilldir'], dir)
  return fs.readFileSync(zipPath)
}

function buildMissingFrontmatterZip(scratch: string): Buffer {
  const dir = path.join(scratch, 'bad-fm-src')
  fs.mkdirSync(path.join(dir, 'skilldir'), { recursive: true })
  // No frontmatter at all — parseSkillFrontmatter returns {} for this.
  fs.writeFileSync(path.join(dir, 'skilldir', 'SKILL.md'), '# 没有 frontmatter\n\n正文。\n')
  const zipPath = path.join(scratch, 'bad-fm.zip')
  sh('zip', ['-q', '-r', zipPath, 'skilldir'], dir)
  return fs.readFileSync(zipPath)
}

function buildZipSlipZip(scratch: string): Buffer {
  const zipPath = path.join(scratch, 'slip.zip')
  const pyScript = path.join(scratch, 'make_slip.py')
  fs.writeFileSync(
    pyScript,
    [
      'import zipfile',
      `with zipfile.ZipFile(${JSON.stringify(zipPath)}, "w") as z:`,
      '    z.writestr("../../etc/evil.txt", "pwned")',
      '    z.writestr("skilldir/SKILL.md", "---\\nname: X\\ndescription: Y\\n---\\n")',
    ].join('\n'),
  )
  execFileSync('python3', [pyScript])
  return fs.readFileSync(zipPath)
}

/** A zip whose FILE SIZE (not uncompressed content) exceeds the 20MB cap — random bytes barely compress. */
function buildOversizedZip(scratch: string): Buffer {
  const dir = path.join(scratch, 'big-src', 'skilldir')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'SKILL.md'), '---\nname: 大技能\ndescription: 超出上限的技能包\n---\n')
  fs.writeFileSync(path.join(dir, 'blob.bin'), crypto.randomBytes(21 * 1024 * 1024))
  const zipPath = path.join(scratch, 'big.zip')
  sh('zip', ['-q', '-r', zipPath, 'skilldir'], path.join(scratch, 'big-src'))
  return fs.readFileSync(zipPath)
}

// --- setup ---------------------------------------------------------------------

async function main() {
  process.env.CREWMIND_OWNER_KEY = 'e2e-owner-key'

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'crewmind-owner-e2e-'))
  const dbPath = path.join(tmp, 'e2e.db')
  const db = openDb(dbPath)
  const workspacesDir = path.join(tmp, 'workspaces')
  fs.mkdirSync(workspacesDir, { recursive: true })
  const scratch = path.join(tmp, 'zip-fixtures')
  fs.mkdirSync(scratch, { recursive: true })

  const app = fastify({ logger: false })
  await app.register(multipart, { limits: { fileSize: 200 * 1024 * 1024 } })
  registerRoutes(app, { db, workspacesDir, listRoomTasks: () => [] })
  registerOwnerRoutes(app, { db, dbPath, workspacesDir, broadcastAnnouncement: () => {} })
  registerSkillRoutes(app, { db, workspacesDir })
  registerRoomCapabilityRoutes(app, { db })
  registerPurgeRoutes(app, { db, workspacesDir })
  await app.ready()

  const OWNER_HEADERS = { 'x-owner-key': 'e2e-owner-key' }

  async function register(name: string, inviteCode?: string) {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { name, password: 'password123', ...(inviteCode ? { inviteCode } : {}) },
    })
    const body = JSON.parse(res.body) as { token: string; user: { id: string; isAdmin: boolean } }
    return { token: body.token, userId: body.user.id }
  }

  function authHeader(token: string) {
    return { authorization: `Bearer ${token}` }
  }

  // --- bootstrap: user1 becomes the first admin ------------------------------
  const user1 = await register('Admin壹')

  // ===========================================================================
  // 1. Invite deletion
  // ===========================================================================
  console.log('\n[1] 邀请码删除')
  {
    const issued = await app.inject({ method: 'POST', url: '/api/invites', headers: authHeader(user1.token) })
    const { code: unusedCode } = JSON.parse(issued.body) as { code: string }

    const nonAdminIssued = await app.inject({
      method: 'POST',
      url: '/api/invites',
      headers: authHeader(user1.token),
    })
    const { code: codeToConsume } = JSON.parse(nonAdminIssued.body) as { code: string }
    const user2 = await register('普通乙', codeToConsume) // consumes codeToConsume

    // Unused code: admin deletes -> ok.
    const delUnused = await app.inject({
      method: 'DELETE',
      url: `/api/invites/${encodeURIComponent(unusedCode)}`,
      headers: authHeader(user1.token),
    })
    assert(delUnused.statusCode === 200, 'DELETE unused invite -> 200')
    assert(db.listUnusedInviteCodes().every((i) => i.code !== unusedCode), '删除后邀请码不再出现在未用列表')

    // Used code: admin deletes -> 400.
    const delUsed = await app.inject({
      method: 'DELETE',
      url: `/api/invites/${encodeURIComponent(codeToConsume)}`,
      headers: authHeader(user1.token),
    })
    assert(delUsed.statusCode === 400, 'DELETE already-used invite -> 400')

    // Non-admin -> 403.
    const issuedAgain = await app.inject({ method: 'POST', url: '/api/invites', headers: authHeader(user1.token) })
    const { code: anotherCode } = JSON.parse(issuedAgain.body) as { code: string }
    const delAsNonAdmin = await app.inject({
      method: 'DELETE',
      url: `/api/invites/${encodeURIComponent(anotherCode)}`,
      headers: authHeader(user2.token),
    })
    assert(delAsNonAdmin.statusCode === 403, 'DELETE invite as non-admin -> 403')

    // Owner-side mirror wraps the same service function: unused -> ok.
    const ownerDel = await app.inject({
      method: 'DELETE',
      url: `/api/owner/invites/${encodeURIComponent(anotherCode)}`,
      headers: OWNER_HEADERS,
    })
    assert(ownerDel.statusCode === 200, 'DELETE /api/owner/invites/:code (unused) -> 200')

    // Unknown code -> 404.
    const delUnknown = await app.inject({
      method: 'DELETE',
      url: '/api/invites/CREW-ZZZZZ-ZZZZZ',
      headers: authHeader(user1.token),
    })
    assert(delUnknown.statusCode === 404, 'DELETE unknown invite -> 404')

    // Stash user2 for the role tests below.
    ;(globalThis as unknown as { __user2: typeof user2 }).__user2 = user2
  }

  // ===========================================================================
  // 2. Owner user-role management
  // ===========================================================================
  console.log('\n[2] owner 用户角色升降级')
  const user2 = (globalThis as unknown as { __user2: { token: string; userId: string } }).__user2
  {
    // Promote user2 -> now two admins.
    const promote = await app.inject({
      method: 'PATCH',
      url: `/api/owner/users/${user2.userId}`,
      headers: OWNER_HEADERS,
      payload: { isAdmin: true },
    })
    assert(promote.statusCode === 200, 'PATCH isAdmin:true (promote) -> 200')
    const promoteBody = JSON.parse(promote.body) as { user: { isAdmin: boolean } }
    assert(promoteBody.user.isAdmin === true, '响应体 user.isAdmin 已更新')

    // Demote user1 (not the last admin, since user2 is now admin too) -> ok.
    const demoteUser1 = await app.inject({
      method: 'PATCH',
      url: `/api/owner/users/${user1.userId}`,
      headers: OWNER_HEADERS,
      payload: { isAdmin: false },
    })
    assert(demoteUser1.statusCode === 200, 'PATCH isAdmin:false on non-last admin -> 200')

    // Immediate effect: user1's EXISTING session token is now non-admin —
    // no separate invalidation step needed (isAdmin is read live per request).
    const stillAdminCheck = await app.inject({ method: 'GET', url: '/api/invites', headers: authHeader(user1.token) })
    assert(stillAdminCheck.statusCode === 403, "降级立即生效：user1 的旧 token 立刻失去 admin 权限")

    // Demote user2 now -> would leave zero admins -> 400.
    const demoteLast = await app.inject({
      method: 'PATCH',
      url: `/api/owner/users/${user2.userId}`,
      headers: OWNER_HEADERS,
      payload: { isAdmin: false },
    })
    assert(demoteLast.statusCode === 400, 'PATCH isAdmin:false on the LAST admin -> 400')

    // Restore user1 to admin (now two admins again), then demote user2 back
    // to a plain member — the rest of the test relies on user1 being admin
    // and user2 NOT being admin (for the various "non-admin -> 403" checks).
    const restore = await app.inject({
      method: 'PATCH',
      url: `/api/owner/users/${user1.userId}`,
      headers: OWNER_HEADERS,
      payload: { isAdmin: true },
    })
    assert(restore.statusCode === 200, '恢复 user1 为 admin，供后续测试使用')
    const demoteUser2Back = await app.inject({
      method: 'PATCH',
      url: `/api/owner/users/${user2.userId}`,
      headers: OWNER_HEADERS,
      payload: { isAdmin: false },
    })
    assert(demoteUser2Back.statusCode === 200, 'user2 降回普通成员（此时非最后一名管理员），供后续 403 测试使用')

    // Bad input -> 400.
    const badBody = await app.inject({
      method: 'PATCH',
      url: `/api/owner/users/${user2.userId}`,
      headers: OWNER_HEADERS,
      payload: { isAdmin: 'yes' },
    })
    assert(badBody.statusCode === 400, 'isAdmin 非 boolean -> 400')

    // Unknown user -> 404.
    const unknownUser = await app.inject({
      method: 'PATCH',
      url: '/api/owner/users/no-such-user',
      headers: OWNER_HEADERS,
      payload: { isAdmin: true },
    })
    assert(unknownUser.statusCode === 404, '未知用户 -> 404')
  }

  // ===========================================================================
  // 3. Skill zip upload (admin)
  // ===========================================================================
  console.log('\n[3] 技能包 zip 上传')
  let uploadedTeamSkillId = ''
  {
    const good = buildGoodSkillZip(scratch)
    const { body, contentType } = multipartZipBody('good.zip', good)
    const okRes = await app.inject({
      method: 'POST',
      url: '/api/skills/upload',
      headers: { ...authHeader(user1.token), 'content-type': contentType },
      payload: body,
    })
    assert(okRes.statusCode === 201, '合法 zip 上传 -> 201')
    const okBody = JSON.parse(okRes.body) as { skill: { id: string; name: string; origin?: string; uploadedBy?: string } }
    assert(okBody.skill.name === 'E2E 测试技能', 'frontmatter name 被正确读取')
    assert(okBody.skill.origin === 'team', "origin === 'team'")
    assert(okBody.skill.uploadedBy === 'Admin壹', 'uploadedBy 记录了上传者显示名')
    uploadedTeamSkillId = okBody.skill.id

    const slip = buildZipSlipZip(scratch)
    const slipReq = multipartZipBody('slip.zip', slip)
    const slipRes = await app.inject({
      method: 'POST',
      url: '/api/skills/upload',
      headers: { ...authHeader(user1.token), 'content-type': slipReq.contentType },
      payload: slipReq.body,
    })
    assert(slipRes.statusCode === 400, 'zip-slip 路径穿越 -> 400')

    const badFm = buildMissingFrontmatterZip(scratch)
    const badFmReq = multipartZipBody('bad-fm.zip', badFm)
    const badFmRes = await app.inject({
      method: 'POST',
      url: '/api/skills/upload',
      headers: { ...authHeader(user1.token), 'content-type': badFmReq.contentType },
      payload: badFmReq.body,
    })
    assert(badFmRes.statusCode === 400, '缺少 SKILL.md frontmatter -> 400')

    console.log('  (构建超限 zip 测试用例，约 21MB，可能需要几秒钟...)')
    const big = buildOversizedZip(scratch)
    assert(big.length > 20 * 1024 * 1024, `测试夹具本身确实超过 20MB (实际 ${(big.length / 1024 / 1024).toFixed(1)}MB)`)
    const bigReq = multipartZipBody('big.zip', big)
    const bigRes = await app.inject({
      method: 'POST',
      url: '/api/skills/upload',
      headers: { ...authHeader(user1.token), 'content-type': bigReq.contentType },
      payload: bigReq.body,
    })
    assert(bigRes.statusCode === 400, '超过 20MB -> 400')

    const nonAdminReq = multipartZipBody('good.zip', good)
    const nonAdminRes = await app.inject({
      method: 'POST',
      url: '/api/skills/upload',
      headers: { ...authHeader(user2.token), 'content-type': nonAdminReq.contentType },
      payload: nonAdminReq.body,
    })
    assert(nonAdminRes.statusCode === 403, '非 admin 上传 -> 403')
  }

  // ===========================================================================
  // 4. MCP manifest import (admin)
  // ===========================================================================
  console.log('\n[4] MCP manifest 导入')
  let importedMcpId = ''
  {
    const okRes = await app.inject({
      method: 'POST',
      url: '/api/mcp-servers/import',
      headers: authHeader(user1.token),
      payload: {
        manifest: {
          name: 'E2E 天气服务',
          description: '测试用',
          transport: 'stdio',
          command: 'weather-mcp',
          args: ['--stdio'],
          envKeys: ['WEATHER_API_KEY'],
        },
      },
    })
    assert(okRes.statusCode === 201, '合法 manifest 导入 -> 201')
    const okBody = JSON.parse(okRes.body) as { server: { id: string; envKeys?: string[] } }
    assert(
      Array.isArray(okBody.server.envKeys) && okBody.server.envKeys.includes('WEATHER_API_KEY'),
      'envKeys 出现在响应中，且没有夹带值',
    )
    assert(!('env' in okBody.server), '响应体不含 env 字段（原始值绝不外泄）')
    importedMcpId = okBody.server.id

    const badRes = await app.inject({
      method: 'POST',
      url: '/api/mcp-servers/import',
      headers: authHeader(user1.token),
      payload: { manifest: { name: '缺 transport 的服务' } },
    })
    assert(badRes.statusCode === 400, '缺少 transport -> 400')

    const nonAdminRes = await app.inject({
      method: 'POST',
      url: '/api/mcp-servers/import',
      headers: authHeader(user2.token),
      payload: { manifest: { name: 'x', transport: 'http', url: 'http://example.com' } },
    })
    assert(nonAdminRes.statusCode === 403, '非 admin 导入 -> 403')
  }

  // ===========================================================================
  // 5. Owner capability library
  // ===========================================================================
  console.log('\n[5] owner 能力库 CRUD')
  {
    const listRes = await app.inject({ method: 'GET', url: '/api/owner/library', headers: OWNER_HEADERS })
    assert(listRes.statusCode === 200, 'GET /api/owner/library -> 200')
    const listBody = JSON.parse(listRes.body) as {
      skills: { id: string }[]
      mcpServers: { id: string }[]
    }
    assert(
      listBody.skills.some((s) => s.id === uploadedTeamSkillId),
      '全量登记簿包含此前团队上传的技能',
    )
    assert(
      listBody.mcpServers.some((s) => s.id === importedMcpId),
      '全量登记簿包含此前导入的 MCP',
    )

    const good = buildGoodSkillZip(scratch)
    const { body, contentType } = multipartZipBody('official.zip', good)
    const officialRes = await app.inject({
      method: 'POST',
      url: '/api/owner/library/skills',
      headers: { ...OWNER_HEADERS, 'content-type': contentType },
      payload: body,
    })
    assert(officialRes.statusCode === 201, 'POST /api/owner/library/skills -> 201')
    const officialBody = JSON.parse(officialRes.body) as { skill: { id: string; origin?: string } }
    assert(officialBody.skill.origin === 'official', "官方上传 origin === 'official'")

    const officialMcpRes = await app.inject({
      method: 'POST',
      url: '/api/owner/library/mcp',
      headers: OWNER_HEADERS,
      payload: { manifest: { name: '官方 MCP', transport: 'http', url: 'https://example.com/mcp' } },
    })
    assert(officialMcpRes.statusCode === 201, 'POST /api/owner/library/mcp -> 201')
    const officialMcpBody = JSON.parse(officialMcpRes.body) as { server: { id: string } }

    const delSkill = await app.inject({
      method: 'DELETE',
      url: `/api/owner/library/skills/${officialBody.skill.id}`,
      headers: OWNER_HEADERS,
    })
    assert(delSkill.statusCode === 200, 'DELETE /api/owner/library/skills/:id -> 200')

    const delMcp = await app.inject({
      method: 'DELETE',
      url: `/api/owner/library/mcp/${officialMcpBody.server.id}`,
      headers: OWNER_HEADERS,
    })
    assert(delMcp.statusCode === 200, 'DELETE /api/owner/library/mcp/:id -> 200')

    const badKind = await app.inject({
      method: 'DELETE',
      url: `/api/owner/library/bogus/${officialMcpBody.server.id}`,
      headers: OWNER_HEADERS,
    })
    assert(badKind.statusCode === 400, "kind 不是 'skills'/'mcp' -> 400")

    const noKey = await app.inject({ method: 'GET', url: '/api/owner/library' })
    assert(noKey.statusCode === 401, '缺少 X-Owner-Key -> 401')
  }

  // ===========================================================================
  // 6. Room capability GET/PUT + purge cascade
  // ===========================================================================
  console.log('\n[6] 房间能力表 GET/PUT + purge 级联清理')
  {
    const roomRes = await app.inject({
      method: 'POST',
      url: '/api/rooms',
      headers: authHeader(user1.token),
      payload: { name: 'E2E 能力测试群' },
    })
    const { room } = JSON.parse(roomRes.body) as { room: { id: string } }

    const emptyGet = await app.inject({
      method: 'GET',
      url: `/api/rooms/${room.id}/capabilities`,
      headers: authHeader(user1.token),
    })
    assert(emptyGet.statusCode === 200, 'GET capabilities (空) -> 200')
    const emptyBody = JSON.parse(emptyGet.body) as { skillIds: string[]; mcpServerIds: string[] }
    assert(emptyBody.skillIds.length === 0 && emptyBody.mcpServerIds.length === 0, '初始为空')

    const putOn = await app.inject({
      method: 'PUT',
      url: `/api/rooms/${room.id}/capabilities`,
      headers: authHeader(user1.token),
      payload: { kind: 'skill', capabilityId: uploadedTeamSkillId, enabled: true },
    })
    assert(putOn.statusCode === 200, 'PUT enable -> 200')

    const afterOn = await app.inject({
      method: 'GET',
      url: `/api/rooms/${room.id}/capabilities`,
      headers: authHeader(user1.token),
    })
    const afterOnBody = JSON.parse(afterOn.body) as { skillIds: string[] }
    assert(afterOnBody.skillIds.includes(uploadedTeamSkillId), 'PUT 后 GET 能看到已启用的技能')

    const putOff = await app.inject({
      method: 'PUT',
      url: `/api/rooms/${room.id}/capabilities`,
      headers: authHeader(user1.token),
      payload: { kind: 'skill', capabilityId: uploadedTeamSkillId, enabled: false },
    })
    assert(putOff.statusCode === 200, 'PUT disable -> 200')
    const afterOff = await app.inject({
      method: 'GET',
      url: `/api/rooms/${room.id}/capabilities`,
      headers: authHeader(user1.token),
    })
    const afterOffBody = JSON.parse(afterOff.body) as { skillIds: string[] }
    assert(!afterOffBody.skillIds.includes(uploadedTeamSkillId), 'PUT disable 后从列表消失')

    const bogusPut = await app.inject({
      method: 'PUT',
      url: `/api/rooms/${room.id}/capabilities`,
      headers: authHeader(user1.token),
      payload: { kind: 'skill', capabilityId: 'no-such-skill', enabled: true },
    })
    assert(bogusPut.statusCode === 404, 'PUT 未知 capabilityId -> 404')

    const nonMemberPut = await app.inject({
      method: 'PUT',
      url: `/api/rooms/${room.id}/capabilities`,
      headers: authHeader(user2.token),
      payload: { kind: 'skill', capabilityId: uploadedTeamSkillId, enabled: true },
    })
    // user2 is not a member of this room.
    assert(nonMemberPut.statusCode === 404, '非成员 PUT -> 404')

    // Re-enable, then purge the room and verify the room_capabilities table is swept.
    await app.inject({
      method: 'PUT',
      url: `/api/rooms/${room.id}/capabilities`,
      headers: authHeader(user1.token),
      payload: { kind: 'skill', capabilityId: uploadedTeamSkillId, enabled: true },
    })
    const rowsBefore = db.sqlite
      .prepare(`SELECT COUNT(*) AS n FROM room_capabilities WHERE room_id = ?`)
      .get(room.id) as { n: number }
    assert(rowsBefore.n === 1, 'purge 前 room_capabilities 确有一行')

    const archiveRes = await app.inject({
      method: 'DELETE',
      url: `/api/rooms/${room.id}`,
      headers: authHeader(user1.token),
    })
    assert(archiveRes.statusCode === 200, '归档房间 -> 200')

    const purgeRes = await app.inject({
      method: 'DELETE',
      url: `/api/rooms/${room.id}/purge`,
      headers: authHeader(user1.token),
    })
    assert(purgeRes.statusCode === 200, 'purge 房间 -> 200')

    const rowsAfter = db.sqlite
      .prepare(`SELECT COUNT(*) AS n FROM room_capabilities WHERE room_id = ?`)
      .get(room.id) as { n: number }
    assert(rowsAfter.n === 0, 'purge 后 room_capabilities 该房间的行已清空')
  }

  // ===========================================================================
  // 7. Migration bundle
  // ===========================================================================
  console.log('\n[7] 迁移包生成 (会实际跑一次 git archive / 全量备份，稍慢)')
  {
    const res = await app.inject({
      method: 'POST',
      url: '/api/owner/migration-bundle',
      headers: OWNER_HEADERS,
    })
    assert(res.statusCode === 200, 'POST /api/owner/migration-bundle -> 200')
    assert((res.headers['content-type'] as string)?.includes('gzip'), 'Content-Type: application/gzip')
    assert(
      typeof res.headers['content-disposition'] === 'string' &&
        (res.headers['content-disposition'] as string).includes('.tar.gz'),
      'Content-Disposition 附件名以 .tar.gz 结尾',
    )

    const bundlePath = path.join(tmp, 'downloaded-migration.tar.gz')
    fs.writeFileSync(bundlePath, res.rawPayload)
    assert(fs.statSync(bundlePath).size > 0, '下载到的压缩包非空')

    // Entries come out `./`-prefixed (createArchive tars with `-C srcDir .`).
    const entries = execFileSync('tar', ['-tzf', bundlePath], { encoding: 'utf8' })
      .split('\n')
      .map((l) => l.replace(/^\.\//, ''))
    assert(entries.some((l) => l.startsWith('source/')), 'tar 内含 source/ 目录')
    assert(entries.some((l) => l.startsWith('backup/') && l.endsWith('.tar.gz')), 'tar 内含 backup/*.tar.gz')
    assert(entries.includes('MIGRATE.md'), 'tar 内含 MIGRATE.md')

    const extractDir = path.join(tmp, 'extracted-migration')
    fs.mkdirSync(extractDir, { recursive: true })
    execFileSync('tar', ['-xzf', bundlePath, '-C', extractDir])
    assert(fs.existsSync(path.join(extractDir, 'MIGRATE.md')), '解开后 MIGRATE.md 真实存在')
    assert(
      fs.existsSync(path.join(extractDir, 'source', 'package.json')) ||
        fs.existsSync(path.join(extractDir, 'source', 'apps', 'server', 'package.json')),
      '解开后 source/ 里能找到仓库的 package.json',
    )
    const backupFiles = fs.readdirSync(path.join(extractDir, 'backup'))
    assert(backupFiles.some((f) => f.endsWith('.tar.gz')), '解开后 backup/ 目录里有一个全量备份压缩包')
  }

  console.log(`\n${passed} passed, ${failed} failed`)
  await app.close()
  db.sqlite.close()
  fs.rmSync(tmp, { recursive: true, force: true })
  if (failed > 0) process.exit(1)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
