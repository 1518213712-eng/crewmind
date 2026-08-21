// E2E: 管家询问式能力加载 (capability_prompt / resolve_capability /
// capability_resolved) — 2026-08-16.
//
// Run:  npx tsx apps/server/src/e2e/capabilityPrompt.e2e.ts   (from repo root)
//
// Everything is faked below the manager: a throwaway SQLite database in a temp
// dir, ALL THREE runtimes pinned to an in-process fake (the documented lesson —
// routing does not read CREWMIND_RUNTIME, so overriding only one would call a
// real vendor), and the capability registry injected via setCapabilityRegistry.
// No model is ever contacted and no money is spent.
//
// What is covered:
//   1. room-enabled pack        -> attached silently, no prompt
//   2. installed-not-enabled    -> capability_prompt to the requester (persisted
//                                  to agent_events for replay)
//   3. non-asked user answers   -> rejected, prompt stays open
//   4. accept                   -> room_capabilities row + capability_resolved
//                                  + later tasks auto-attach without asking
//   5. accept while queued      -> the pack lands on the asking task itself
//   6. decline                  -> capability_resolved(false) + 24h cooldown
//                                  (second task does not re-ask)
//   7. timeout                  -> resolved as declined (resolvedBy null),
//                                  cooldown applies; racing tasks share ONE prompt
//   8. mcp kind                 -> same flow for MCP servers
//   9. unknown / double resolve -> false

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AgentEvent, SkillPack, User } from '../../../../packages/shared/src/protocol'
import { createAgentManager } from '../agent/manager'
import type { AgentRuntime, RunTaskParams, RunTaskResult } from '../agent/runtimes/types'
import { setCapabilityRegistry } from '../agents/capabilities'
import { openDb } from '../db'
import { createRoomCapabilityStore } from '../roomCapabilities/store'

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

// --- fakes -----------------------------------------------------------------

const FAKE_SKILLS: SkillPack[] = [
  { id: 'sk-room-on', name: '排版技能', description: '', path: '/fake/a', enabled: true, isBuiltin: false, createdAt: 1 },
  { id: 'sk-ask', name: '翻译技能', description: '', path: '/fake/b', enabled: true, isBuiltin: false, createdAt: 1 },
  { id: 'sk-queue', name: '抓取技能', description: '', path: '/fake/c', enabled: true, isBuiltin: false, createdAt: 1 },
  { id: 'sk-decline', name: '画图技能', description: '', path: '/fake/d', enabled: true, isBuiltin: false, createdAt: 1 },
  { id: 'sk-timeout', name: '审计技能', description: '', path: '/fake/e', enabled: true, isBuiltin: false, createdAt: 1 },
  // Origin 'official' pack — must go through exactly the same ask as any other.
  {
    id: 'sk-official', name: '官方技能', description: '', path: '/fake/f', enabled: true, isBuiltin: false,
    origin: 'official', createdAt: 1,
  },
]

const FAKE_MCP = [
  { id: 'm-ask', name: '天气服务', description: '', transport: 'stdio' as const, enabled: true, createdAt: 1 },
]

// Deterministic matcher: a pack matches iff its id literally appears in the
// task text. That gives each test byte-precise control over what the butler
// "finds", independent of the real tokenizer.
setCapabilityRegistry({
  listAvailableSkills: () => FAKE_SKILLS,
  listAvailableMcpServers: () => FAKE_MCP,
  matchCapabilities: (taskText: string) => ({
    skillIds: FAKE_SKILLS.filter((s) => taskText.includes(s.id)).map((s) => s.id),
    mcpServerIds: FAKE_MCP.filter((s) => taskText.includes(s.id)).map((s) => s.id),
    reasons: [],
  }),
  createCapabilityStore: () => ({
    resolveForTask: () => ({ skills: [], mcpServers: [] }),
  }),
})

interface FakeCall {
  prompt: string
  skillIds: string[]
  mcpServerIds: string[]
}

const fakeCalls: FakeCall[] = []
let holdCount = 0
const gateResolvers: Array<() => void> = []
function releaseHeldTurns() {
  for (const r of gateResolvers.splice(0)) r()
}

const fakeRuntime: AgentRuntime = {
  name: 'fake',
  async runTask(params: RunTaskParams): Promise<RunTaskResult> {
    const p = params as RunTaskParams & { skillIds?: string[]; mcpServerIds?: string[] }
    fakeCalls.push({
      prompt: params.prompt,
      skillIds: [...(p.skillIds ?? [])],
      mcpServerIds: [...(p.mcpServerIds ?? [])],
    })
    if (holdCount > 0) {
      holdCount--
      await new Promise<void>((r) => gateResolvers.push(r))
    }
    return { ok: true, resultText: '完成了。', costUsd: null, durationMs: 5 }
  },
}

// --- setup -----------------------------------------------------------------

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'crewmind-cap-e2e-'))
  const db = openDb(path.join(tmp, 'e2e.db'))
  const workspacesDir = path.join(tmp, 'workspaces')
  fs.mkdirSync(workspacesDir, { recursive: true })

  const accountA = db.createAccount({ name: '发起人甲', passwordHash: 'x', salt: 'x', isAdmin: true })
  const accountB = db.createAccount({ name: '路人乙', passwordHash: 'x', salt: 'x' })
  const userA: User = { id: accountA.id, name: accountA.name }
  const userB: User = { id: accountB.id, name: accountB.name }

  const room = db.createRoom('能力测试群', userA.id)
  db.addRoomMember(room.id, userB.id)

  const provider = db.createProvider({
    name: '假API',
    kind: 'api',
    wire: 'openai',
    baseUrl: 'http://127.0.0.1:1/v1',
    apiKey: 'fake-key',
    models: ['deepseek-v4-flash'],
  })
  // Pin the room's model. A pinned room skips the habit table on BOTH sides
  // (no lookup, no remember) — without this, the short test prompts collide in
  // the habit signature's no-keyword length buckets and a later dispatch would
  // inherit an earlier task's matched capability set instead of re-matching.
  // The capability gate itself is exercised identically either way.
  db.updateRoomModel(room.id, provider.id, 'deepseek-v4-flash')

  const events: AgentEvent[] = []
  const CAP_TIMEOUT_MS = 600

  const manager = createAgentManager({
    db,
    workspacesDir,
    broadcastEvent: (_roomId, event) => {
      events.push(event)
    },
    broadcastMessage: () => {},
    maxParallelTasks: 1,
    conflictTimeoutMs: 40,
    capabilityPromptTimeoutMs: CAP_TIMEOUT_MS,
    injectKnowledge: false,
    chatContextMessages: 0,
    // ALL FOUR runtimes are faked. Overriding only the one you expect to be
    // selected is not enough — routing does not read CREWMIND_RUNTIME, and a
    // real vendor call is a real bill.
    runtimeOverrides: { claude: fakeRuntime, codex: fakeRuntime, openai: fakeRuntime, harness: fakeRuntime },
  })

  const roomCaps = createRoomCapabilityStore(db.sqlite)
  // 排版技能 was enabled for this room earlier (an accepted prompt or 群设置).
  roomCaps.setCapability({
    roomId: room.id,
    kind: 'skill',
    capabilityId: 'sk-room-on',
    enabled: true,
    enabledBy: userA.id,
  })

  const promptEvents = (capabilityId: string) =>
    events.filter(
      (e): e is Extract<AgentEvent, { type: 'capability_prompt' }> =>
        e.type === 'capability_prompt' && e.capabilityId === capabilityId,
    )
  const resolvedEvents = (promptId: string) =>
    events.filter(
      (e): e is Extract<AgentEvent, { type: 'capability_resolved' }> =>
        e.type === 'capability_resolved' && e.promptId === promptId,
    )
  const doneCount = () => events.filter((e) => e.type === 'task_done').length

  // --- 1+2: room-enabled attaches silently; installed-not-enabled asks -----
  console.log('\n[1] 已启用直接附加 / [2] 未启用发 capability_prompt')
  manager.startViaButler(room.id, '请按团队规范处理 sk-room-on sk-ask 的这批材料', userA)

  const ask = await waitFor(() => promptEvents('sk-ask')[0], 'capability_prompt for sk-ask')
  assert(ask.askedOfId === userA.id, 'capability_prompt 问的是任务发起人')
  assert(ask.kind === 'skill' && ask.capabilityName === '翻译技能', 'prompt 携带 kind 与包名')
  assert(ask.roomId === room.id && typeof ask.taskId === 'string', 'prompt 携带 roomId/taskId')
  assert(ask.expiresAt - ask.createdAt === CAP_TIMEOUT_MS, 'expiresAt = createdAt + 超时窗口')
  assert(promptEvents('sk-room-on').length === 0, '已启用的包不发 prompt')

  await waitFor(() => (doneCount() >= 1 ? true : undefined), 'first task done')
  const call1 = fakeCalls[0]
  assert(call1 !== undefined && call1.skillIds.includes('sk-room-on'), '已启用的包直接附加到任务')
  assert(call1 !== undefined && !call1.skillIds.includes('sk-ask'), '未启用的包本次任务不附加（不阻塞等待）')

  const persisted = db.listAgentEvents(room.id)
  assert(
    persisted.some((e) => e.type === 'capability_prompt' && e.promptId === ask.promptId),
    'capability_prompt 落库 agent_events 可回放',
  )

  // --- 3: only the asked user may answer -----------------------------------
  console.log('\n[3] 非 askedOf 用户 resolve 被拒')
  assert(manager.resolveCapability(ask.promptId, true, userB) === false, '路人乙的回答被拒绝')
  assert(resolvedEvents(ask.promptId).length === 0, '被拒的回答不产生 capability_resolved')

  // --- 4: accept -> row + resolved + later tasks auto-attach ----------------
  console.log('\n[4] accept：落 room_capabilities + resolved 帧 + 后续任务自动附加')
  assert(manager.resolveCapability(ask.promptId, true, userA) === true, '发起人 accept 成功')
  const resolved = await waitFor(() => resolvedEvents(ask.promptId)[0], 'capability_resolved(accept)')
  assert(resolved.accepted === true && resolved.resolvedBy === userA.name, 'resolved 帧带 accepted/resolvedBy')
  assert(roomCaps.isEnabled(room.id, 'skill', 'sk-ask'), 'room_capabilities 落行')
  const row = db.sqlite
    .prepare(`SELECT enabled_by FROM room_capabilities WHERE room_id=? AND kind='skill' AND capability_id='sk-ask'`)
    .get(room.id) as { enabled_by: string } | undefined
  assert(row?.enabled_by === userA.id, 'enabled_by 记的是回答者')
  assert(manager.resolveCapability(ask.promptId, true, userA) === false, '同一 prompt 二次 resolve 返回 false')

  const callsBefore = fakeCalls.length
  const donesBefore = doneCount()
  manager.startViaButler(room.id, '再帮我翻译一遍 sk-ask 这份稿子', userA)
  await waitFor(() => (doneCount() > donesBefore ? true : undefined), 'second task done')
  const call2 = fakeCalls.slice(callsBefore).find((c) => c.prompt.includes('sk-ask'))
  assert(call2 !== undefined && call2.skillIds.includes('sk-ask'), 'accept 后的新任务自动附加，不再询问')
  assert(promptEvents('sk-ask').length === 1, 'sk-ask 不再被二次询问')

  // --- 5: accept while the asking task is still queued ----------------------
  console.log('\n[5] 任务还在排队时 accept：本次任务即附加')
  holdCount = 1 // the NEXT turn blocks until released — occupies the single lane
  const donesBeforeQueue = doneCount()
  manager.startViaButler(room.id, '先整理 sk-room-on 的第一批数据（长任务）', userA)
  await waitFor(
    () => (fakeCalls.some((c) => c.prompt.includes('第一批数据')) ? true : undefined),
    'blocking task started',
  )
  manager.startViaButler(room.id, '用 sk-queue 抓取第二批资料', userA)
  const queueAsk = await waitFor(() => promptEvents('sk-queue')[0], 'capability_prompt for sk-queue')
  assert(manager.resolveCapability(queueAsk.promptId, true, userA) === true, '排队中 accept 成功')
  releaseHeldTurns()
  await waitFor(() => (doneCount() >= donesBeforeQueue + 2 ? true : undefined), 'both tasks done')
  const queuedCall = fakeCalls.find((c) => c.prompt.includes('第二批资料'))
  assert(
    queuedCall !== undefined && queuedCall.skillIds.includes('sk-queue'),
    'accept 时任务尚未开跑 → 本次任务就带上了该包',
  )

  // --- 6: decline -> cooldown ----------------------------------------------
  console.log('\n[6] decline：resolved(false) + 24h 冷却不再问')
  const donesBeforeDecline = doneCount()
  manager.startViaButler(room.id, '拿 sk-decline 画一张架构图', userA)
  const declineAsk = await waitFor(() => promptEvents('sk-decline')[0], 'capability_prompt for sk-decline')
  assert(manager.resolveCapability(declineAsk.promptId, false, userA) === true, 'decline 成功')
  const declineResolved = await waitFor(() => resolvedEvents(declineAsk.promptId)[0], 'resolved(decline)')
  assert(declineResolved.accepted === false && declineResolved.resolvedBy === userA.name, 'decline 帧语义正确')
  assert(!roomCaps.isEnabled(room.id, 'skill', 'sk-decline'), 'decline 不落 room_capabilities')
  await waitFor(() => (doneCount() > donesBeforeDecline ? true : undefined), 'decline task done')

  const donesBeforeRetry = doneCount()
  manager.startViaButler(room.id, '再用 sk-decline 画一张时序图', userA)
  await waitFor(() => (doneCount() > donesBeforeRetry ? true : undefined), 'retry task done')
  assert(promptEvents('sk-decline').length === 1, '冷却期内二次任务不再询问')

  // --- 7: timeout -> declined by default; racing tasks share one prompt -----
  console.log('\n[7] 超时：默认拒绝（resolvedBy null）+ 冷却；并发任务共享一条 prompt')
  const donesBeforeTimeout = doneCount()
  manager.startViaButler(room.id, '请 sk-timeout 审计一下第一份账目', userA)
  manager.startViaButler(room.id, '请 sk-timeout 审计一下第二份账目', userA)
  await waitFor(() => promptEvents('sk-timeout')[0], 'capability_prompt for sk-timeout')
  await waitFor(() => (doneCount() >= donesBeforeTimeout + 2 ? true : undefined), 'both audit tasks done')
  assert(promptEvents('sk-timeout').length === 1, '同包同群并发任务只问一次')
  const timeoutPromptId = promptEvents('sk-timeout')[0]!.promptId
  const timedOut = await waitFor(
    () => resolvedEvents(timeoutPromptId)[0],
    'capability_resolved(timeout)',
    CAP_TIMEOUT_MS + 2000,
  )
  assert(timedOut.accepted === false && timedOut.resolvedBy === null, '超时=默认拒绝，resolvedBy 为 null')
  assert(manager.resolveCapability(timeoutPromptId, true, userA) === false, '超时后再 resolve 返回 false')

  const donesBeforeTimeout2 = doneCount()
  manager.startViaButler(room.id, '请 sk-timeout 审计一下第三份账目', userA)
  await waitFor(() => (doneCount() > donesBeforeTimeout2 ? true : undefined), 'third audit task done')
  assert(promptEvents('sk-timeout').length === 1, '超时后同样进入冷却，不再询问')

  // --- 8: mcp kind ----------------------------------------------------------
  console.log('\n[8] MCP 包走同一套询问')
  const donesBeforeMcp = doneCount()
  manager.startViaButler(room.id, '查一下 m-ask 今天的天气数据', userA)
  const mcpAsk = await waitFor(() => promptEvents('m-ask')[0], 'capability_prompt for m-ask')
  assert(mcpAsk.kind === 'mcp' && mcpAsk.capabilityName === '天气服务', 'MCP prompt 携带 kind=mcp')
  assert(manager.resolveCapability(mcpAsk.promptId, true, userA) === true, 'MCP accept 成功')
  assert(roomCaps.isEnabled(room.id, 'mcp', 'm-ask'), 'MCP 落行 kind=mcp')
  await waitFor(() => (doneCount() > donesBeforeMcp ? true : undefined), 'mcp task done')
  const donesBeforeMcp2 = doneCount()
  manager.startViaButler(room.id, '再查一次 m-ask 明天的天气', userA)
  await waitFor(() => (doneCount() > donesBeforeMcp2 ? true : undefined), 'second mcp task done')
  const mcpCall = fakeCalls.find((c) => c.prompt.includes('明天的天气'))
  assert(mcpCall !== undefined && mcpCall.mcpServerIds.includes('m-ask'), 'accept 后 MCP 自动附加')

  // --- 9: unknown prompt ----------------------------------------------------
  console.log('\n[9] 未知 promptId')
  assert(manager.resolveCapability('no-such-prompt', true, userA) === false, '未知 promptId 返回 false')

  // --- summary ---------------------------------------------------------------
  console.log(`\n${passed} passed, ${failed} failed`)
  try {
    fs.rmSync(tmp, { recursive: true, force: true })
  } catch {
    // best-effort cleanup
  }
  process.exit(failed === 0 ? 0 : 1)
}

main().catch((err) => {
  console.error('E2E crashed:', err)
  process.exit(1)
})
