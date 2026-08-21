// E2E: 路线 1 · workbench / WorkItem / approval 契约的服务端落地 — 2026-08-21.
//
// Run:  npx tsx apps/server/src/e2e/workbench.e2e.ts   (from repo root)
//
// Same discipline as capabilityPrompt.e2e.ts / ownerAndCapabilities.e2e.ts:
// throwaway SQLite databases in a temp dir, ALL FOUR runtimes pinned to an
// in-process fake (routing does not read CREWMIND_RUNTIME, so overriding only
// one would risk calling a real vendor), no websocket, no model ever
// contacted, no money spent. `process.env.CREWMIND_RUNTIME` is pinned before
// any server module import for the same reason the brief calls out — belt and
// suspenders alongside the runtimeOverrides below, which are what actually
// guarantee no real runtime is ever selected.
//
// What is covered:
//   [1] REST: POST /api/rooms { kind: 'workbench' } — single member, a hired
//       bound colleague, invalid agentMemberId rejected, member-add refused
//   [2] item stream ordering guard (tasks/itemStream.ts), pure unit coverage
//   [3] tool_use -> item_started/item_completed ('tool') mapping, same itemId,
//       tool_use itself still fires unchanged (manager.ts onToolUse)
//   [4] approval round trip: request -> accept; request -> reject; idempotent
//       double-resolve; non-asked user refused
//   [5] cancelling a task voids its pending approval (decision 'reject',
//       resolvedBy null)
//   [6] workbench steer: send_message into a running task injects directly
//       (no conflict_prompt); group room keeps the conflict_prompt behavior
//   [7] migration idempotency: reopening a db that already has the new
//       schema is a clean no-op (the real-db-copy verification for THIS
//       change was done manually against apps/server/crewmind.db and is not
//       repeated here — see the hand-off report)
//   [8] harness routing switch (B1): CREWMIND_HARNESS off => nothing changes;
//       on => ONLY a workbench room on a DeepSeek provider moves
//   [9] S4 · workbench 免 @ 直达 (wsHub.ts send_message): a plain message with
//       no `@` in a workbench room starts a task addressed to the bound
//       colleague directly (no butler, no roster guess); the identical `@` +
//       name spelling routes to the exact same place; a plain message sent
//       while that colleague is already running steers into the SAME task
//       (S1 directMerge) instead of forking a second one; an empty/blank
//       message does nothing at all; a plain message in an ordinary GROUP
//       room still does nothing (regression, unchanged since before this
//       change) — real websocket, same discipline as dm.e2e.ts §4.

process.env.CREWMIND_RUNTIME = 'claude'

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import fastify from 'fastify'
import { WebSocket } from 'ws'
import type {
  AgentEvent,
  ApprovalDecision,
  ChatMessage,
  ServerFrame,
  User,
} from '../../../../packages/shared/src/protocol'
import { createAgentManager } from '../agent/manager'
import type { AgentRuntime, RunTaskParams, RunTaskResult } from '../agent/runtimes/types'
import { createAgentMemberService } from '../agents'
import { openDb } from '../db'
import { resolveTaskTarget } from '../providers/resolve'
import { registerRoutes } from '../routes'
import { createItemStreamTracker } from '../tasks/itemStream'
import { createWsHub, type WsHub } from '../wsHub'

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

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'crewmind-workbench-e2e-'))

  // ===========================================================================
  // [2] item stream ordering guard — pure unit coverage, no server needed.
  // ===========================================================================
  console.log('\n[2] item 流顺序契约（tasks/itemStream.ts）')
  {
    const tracker = createItemStreamTracker()
    assert(tracker.isOpen('t1', 'i1') === false, '未 open 的 item 不算 open')
    tracker.open('t1', 'i1')
    assert(tracker.isOpen('t1', 'i1') === true, 'open 之后 isOpen 为 true —— delta 允许通过')
    assert(tracker.isOpen('t1', 'i2') === false, '同任务下另一个未 open 的 itemId 仍不算 open')
    tracker.close('t1', 'i1')
    assert(tracker.isOpen('t1', 'i1') === false, 'close（completed）之后 isOpen 变回 false —— 之后的 delta 会被丢')
    // clearTask drops everything still open for a task at once (turn ended).
    tracker.open('t2', 'ia')
    tracker.open('t2', 'ib')
    tracker.clearTask('t2')
    assert(tracker.isOpen('t2', 'ia') === false && tracker.isOpen('t2', 'ib') === false, 'clearTask 一次性丢弃任务下所有未完成 item')
    // Independent tasks don't leak into each other.
    tracker.open('t3', 'ix')
    assert(tracker.isOpen('t4', 'ix') === false, '不同 taskId 下相同 itemId 互不影响')
  }

  // ===========================================================================
  // Shared fake runtime for the manager-level tests ([3][4][5][6]).
  //
  // Behavior is selected by a marker substring in the prompt so one fake can
  // drive every scenario without a side channel — same trick
  // capabilityPrompt.e2e.ts uses for skill ids.
  // ===========================================================================
  const HOLD_MARKERS = ['WB_HOLD', 'GROUP_HOLD'] as const
  const holdGates = new Map<string, Array<() => void>>()
  function holdOn(marker: string): Promise<void> {
    return new Promise<void>((resolve) => {
      let list = holdGates.get(marker)
      if (!list) {
        list = []
        holdGates.set(marker, list)
      }
      list.push(resolve)
    })
  }
  function release(marker: string) {
    const list = holdGates.get(marker) ?? []
    holdGates.set(marker, [])
    for (const r of list) r()
  }

  const approvalDecisions: ApprovalDecision[] = []

  const fakeRuntime: AgentRuntime = {
    name: 'fake',
    async runTask(params: RunTaskParams): Promise<RunTaskResult> {
      const { prompt } = params
      if (prompt.includes('TOOLUSE')) {
        params.onToolUse('bash', '运行了一个命令')
      }
      if (prompt.includes('APPROVAL_ACCEPT')) {
        const decision = await params.onApprovalRequest!('command', '要跑一条命令', '细节：echo hi')
        approvalDecisions.push(decision)
        if (decision !== 'accept') return { ok: false, resultText: '', costUsd: null, durationMs: 1, error: 'approval rejected' }
      }
      if (prompt.includes('APPROVAL_REJECT')) {
        const decision = await params.onApprovalRequest!('patch', '要写一个补丁', undefined)
        approvalDecisions.push(decision)
        if (decision !== 'accept') return { ok: false, resultText: '', costUsd: null, durationMs: 1, error: 'approval rejected' }
      }
      if (prompt.includes('APPROVAL_CANCEL')) {
        const decision = await params.onApprovalRequest!('network', '要访问网络', undefined)
        approvalDecisions.push(decision)
        return { ok: false, resultText: '', costUsd: null, durationMs: 1, error: 'aborted' }
      }
      for (const marker of HOLD_MARKERS) {
        if (prompt.includes(marker)) await holdOn(marker)
      }
      if (params.abortSignal.aborted) return { ok: false, resultText: '', costUsd: null, durationMs: 1, error: 'aborted' }
      return { ok: true, resultText: '完成了。', costUsd: null, durationMs: 5 }
    },
  }

  const db2 = openDb(path.join(tmp, 'manager.db'))
  const workspacesDir2 = path.join(tmp, 'workspaces2')
  fs.mkdirSync(workspacesDir2, { recursive: true })

  const accountA = db2.createAccount({ name: '甲', passwordHash: 'x', salt: 'x', isAdmin: true })
  const userA: User = { id: accountA.id, name: accountA.name }
  const accountB = db2.createAccount({ name: '乙', passwordHash: 'x', salt: 'x' })
  const userB: User = { id: accountB.id, name: accountB.name }

  const events: AgentEvent[] = []
  const messages: ChatMessage[] = []

  const agents = createAgentMemberService({
    db: db2,
    broadcastEvent: (_roomId, event) => events.push(event),
    broadcastMessage: (_roomId, message) => messages.push(message),
    // Room memory (agents/memory.ts) injects prior tasks' PROMPT TEXT into
    // every later task's composed prompt, unconditionally, room-wide (see
    // manager.ts composeInitialPrompt: `sections.roomMemory` is not gated by
    // chatContextMessages). Several scenarios below reuse the same agent/room
    // and their marker substrings (APPROVAL_ACCEPT, TOOLUSE, ...) would
    // otherwise bleed into later prompts and make the fake runtime take the
    // wrong branch. Zeroing the window is the test-only fix; production keeps
    // the default.
    roomMemoryEntries: 0,
  })

  const manager = createAgentManager({
    db: db2,
    workspacesDir: workspacesDir2,
    agents,
    broadcastEvent: (_roomId, event) => events.push(event),
    broadcastMessage: (_roomId, message) => messages.push(message),
    broadcastItemDelta: () => {}, // nothing streams deltas yet — see the note in manager.ts
    maxParallelTasks: 4,
    conflictTimeoutMs: 800,
    injectKnowledge: false,
    chatContextMessages: 0,
    // ALL FOUR runtimes are faked. Overriding only the one you expect to be
    // selected is not enough — routing does not read CREWMIND_RUNTIME, and a
    // real vendor call is a real bill.
    runtimeOverrides: { claude: fakeRuntime, codex: fakeRuntime, openai: fakeRuntime, harness: fakeRuntime },
  })

  const groupRoom = db2.createRoom('普通群', userA.id)
  const groupAgentHire = agents.hire(groupRoom.id, { name: '群同事' }, userA.id)
  if (!groupAgentHire.ok) throw new Error('setup: failed to hire group agent')
  const groupAgentId = groupAgentHire.agent.id

  const workbenchRoom = db2.createRoom('测试工作台', userA.id, false, { kind: 'workbench' })
  const wbAgentHire = agents.hire(workbenchRoom.id, { name: '工作台同事' }, userA.id)
  if (!wbAgentHire.ok) throw new Error('setup: failed to hire workbench agent')
  const wbAgentId = wbAgentHire.agent.id
  db2.setRoomBoundAgent(workbenchRoom.id, wbAgentId)

  const eventsOfType = <T extends AgentEvent['type']>(type: T) =>
    events.filter((e): e is Extract<AgentEvent, { type: T }> => e.type === type)
  const taskIdOf = (prompt: string) => {
    const started = events.find(
      (e): e is Extract<AgentEvent, { type: 'task_started' }> => e.type === 'task_started' && e.prompt === prompt,
    )
    return started?.taskId
  }

  // ===========================================================================
  // [3] tool_use -> item_started/item_completed('tool') mapping
  // ===========================================================================
  console.log('\n[3] tool_use -> item_started/item_completed 映射（manager.ts onToolUse）')
  {
    const before = events.length
    const ok = manager.startTaskForAgent(groupRoom.id, groupAgentId, 'TOOLUSE 请跑个命令', userA)
    assert(ok === true, 'startTaskForAgent 接受了任务')
    await waitFor(() => (eventsOfType('task_done').length > 0 ? true : undefined), 'TOOLUSE task done')
    const slice = events.slice(before)
    const toolUseEvents = slice.filter((e): e is Extract<AgentEvent, { type: 'tool_use' }> => e.type === 'tool_use')
    const startedEvents = slice.filter(
      (e): e is Extract<AgentEvent, { type: 'item_started' }> => e.type === 'item_started' && e.item.kind === 'tool',
    )
    const completedEvents = slice.filter(
      (e): e is Extract<AgentEvent, { type: 'item_completed' }> => e.type === 'item_completed' && e.item.kind === 'tool',
    )
    assert(toolUseEvents.length === 1, 'tool_use 事件继续照发（协议兼容）')
    assert(startedEvents.length === 1 && completedEvents.length === 1, '同时发出一条 item_started + item_completed')
    assert(
      startedEvents[0]!.item.itemId === completedEvents[0]!.item.itemId,
      'started/completed 共享同一个 itemId',
    )
    assert(completedEvents[0]!.item.ok === true, 'completed item 标记 ok:true')
    assert(completedEvents[0]!.item.toolName === 'bash' && completedEvents[0]!.item.summary === '运行了一个命令', 'item 携带 toolName/summary（沿用现有人话摘要）')
    const startedIdx = slice.indexOf(startedEvents[0]!)
    const completedIdx = slice.indexOf(completedEvents[0]!)
    assert(startedIdx < completedIdx, 'item_started 先于 item_completed 出现在事件流里')
  }

  // ===========================================================================
  // [4] approval round trip
  // ===========================================================================
  console.log('\n[4] approval 全流程：问 -> 批 / 拒 -> 幂等 -> 非本人拒绝')
  {
    // --- accept ---------------------------------------------------------------
    manager.startTaskForAgent(groupRoom.id, groupAgentId, 'APPROVAL_ACCEPT 请求批准', userA)
    const promptEvt = await waitFor(
      () => eventsOfType('approval_prompt').find((e) => e.summary === '要跑一条命令'),
      'approval_prompt(accept case)',
    )
    assert(promptEvt.action === 'command' && promptEvt.detail === '细节：echo hi', 'approval_prompt 携带 action/summary/detail')
    assert(promptEvt.askedOfId === userA.id, '群聊房里问的是任务发起人')
    const persisted = db2.getApproval(promptEvt.approvalId)
    assert(persisted !== null && persisted.decision === null, 'approval 落库，decision 初始为 null（待批）')

    assert(manager.resolveApproval(promptEvt.approvalId, 'accept', userB) === false, '非 askedOfId 的用户不能批准')
    assert(manager.resolveApproval(promptEvt.approvalId, 'accept', userA) === true, 'askedOfId 本人批准成功')
    const resolvedEvt = await waitFor(
      () => eventsOfType('approval_resolved').find((e) => e.approvalId === promptEvt.approvalId),
      'approval_resolved(accept)',
    )
    assert(resolvedEvt.decision === 'accept' && resolvedEvt.resolvedBy === userA.name, 'approval_resolved 帧带 decision/resolvedBy')
    assert(db2.getApproval(promptEvt.approvalId)?.decision === 'accept', '落库 decision 改为 accept')
    assert(manager.resolveApproval(promptEvt.approvalId, 'accept', userA) === false, '二次 resolve 同一 approvalId 返回 false（幂等）')
    await waitFor(
      () => (approvalDecisions.includes('accept') ? true : undefined),
      'fake runtime observed accept',
    )

    // --- reject -----------------------------------------------------------
    manager.startTaskForAgent(groupRoom.id, groupAgentId, 'APPROVAL_REJECT 请求批准', userA)
    const rejectPrompt = await waitFor(
      () => eventsOfType('approval_prompt').find((e) => e.summary === '要写一个补丁'),
      'approval_prompt(reject case)',
    )
    assert(rejectPrompt.action === 'patch', 'reject 用例的 action 正确')
    assert(manager.resolveApproval(rejectPrompt.approvalId, 'reject', userA) === true, '本人拒绝成功')
    const rejectResolved = await waitFor(
      () => eventsOfType('approval_resolved').find((e) => e.approvalId === rejectPrompt.approvalId),
      'approval_resolved(reject)',
    )
    assert(rejectResolved.decision === 'reject' && rejectResolved.resolvedBy === userA.name, 'reject 也走同一条 resolvedBy 记录路径')
    const taskId = taskIdOf('APPROVAL_REJECT 请求批准')
    await waitFor(
      () => (eventsOfType('task_error').find((e) => e.taskId === taskId) ? true : undefined),
      'rejected task ends in error (fake runtime honors the decision)',
    )
  }

  // ===========================================================================
  // [5] cancelling a task voids its pending approval
  // ===========================================================================
  console.log('\n[5] cancel 任务时挂起的 approval 一并作废')
  {
    manager.startTaskForAgent(groupRoom.id, groupAgentId, 'APPROVAL_CANCEL 请求批准', userA)
    const cancelPrompt = await waitFor(
      () => eventsOfType('approval_prompt').find((e) => e.summary === '要访问网络'),
      'approval_prompt(cancel case)',
    )
    const taskId = cancelPrompt.taskId
    assert(manager.cancelTask(groupRoom.id, taskId, userA) === true, '取消任务成功')
    const cancelResolved = await waitFor(
      () => eventsOfType('approval_resolved').find((e) => e.approvalId === cancelPrompt.approvalId),
      'approval_resolved(cancel case)',
    )
    assert(cancelResolved.decision === 'reject' && cancelResolved.resolvedBy === null, 'cancel 触发的作废：decision reject，resolvedBy null')
    assert(db2.getApproval(cancelPrompt.approvalId)?.decision === 'reject', '落库同步更新')
    assert(manager.resolveApproval(cancelPrompt.approvalId, 'accept', userA) === false, '作废之后这个 approvalId 不能再被人为 resolve')
    await waitFor(() => (approvalDecisions.includes('reject') ? true : undefined), 'fake runtime observed the forced reject')
  }

  // ===========================================================================
  // [6] workbench steer vs group-room conflict_prompt
  // ===========================================================================
  console.log('\n[6] workbench steer 直接注入，不弹 conflict_prompt；群聊房行为不变')
  {
    // --- workbench: direct merge, no conflict_prompt --------------------------
    const conflictsBefore = eventsOfType('conflict_prompt').length
    const ok = manager.startTaskForAgent(workbenchRoom.id, wbAgentId, 'WB_HOLD 先做第一件事', userA)
    assert(ok === true, 'workbench 任务已下发')
    await sleep(30) // let the turn actually enter runTask and start waiting on the hold gate
    const wbTaskId = await waitFor(() => taskIdOf('WB_HOLD 先做第一件事'), 'workbench task_started')
    const steered = manager.sendToThread(workbenchRoom.id, wbTaskId, '追加要求：顺便也把这个也做了', userA)
    assert(steered === true, 'sendToThread 在 workbench 房间里成功')
    assert(eventsOfType('conflict_prompt').length === conflictsBefore, 'workbench 房间没有弹出新的 conflict_prompt')
    const steerMsg = await waitFor(
      () => messages.find((m) => m.roomId === workbenchRoom.id && m.text.includes('已将新指令追加进当前任务')),
      'workbench 合并系统消息',
    )
    assert(steerMsg.taskId === wbTaskId, '合并系统消息挂在同一个 taskId 下')
    // Releasing once unblocks the ABORTED first attempt (its prompt still
    // contains the WB_HOLD marker). The merge then restarts the turn with a
    // combined prompt that STILL embeds the original "WB_HOLD 先做第一件事"
    // text inside its 「原指令」section (see mergeTurn in tasks/scheduler.ts),
    // so the restarted attempt re-enters the same hold and needs a second
    // release.
    release('WB_HOLD')
    await sleep(30)
    release('WB_HOLD')
    await waitFor(
      () => (eventsOfType('task_done').find((e) => e.taskId === wbTaskId && e.resultText === '完成了。') ? true : undefined),
      'workbench merged turn finished',
    )

    // --- group room: conflict_prompt still fires, unchanged -------------------
    const ok2 = manager.startTaskForAgent(groupRoom.id, groupAgentId, 'GROUP_HOLD 先做第一件事', userA)
    assert(ok2 === true, '群聊任务已下发')
    await sleep(30)
    const groupTaskId = await waitFor(() => taskIdOf('GROUP_HOLD 先做第一件事'), 'group task_started')
    const conflictsBefore2 = eventsOfType('conflict_prompt').length
    const sent = manager.sendToThread(groupRoom.id, groupTaskId, '追加要求', userA)
    assert(sent === true, 'sendToThread 在群聊房间里也返回成功（走 conflict 分支）')
    const conflict = await waitFor(
      () => eventsOfType('conflict_prompt').find((e) => e.taskId === groupTaskId),
      '群聊房间弹出 conflict_prompt（行为回归，未被 workbench 改动影响）',
    )
    assert(eventsOfType('conflict_prompt').length === conflictsBefore2 + 1, '恰好新增一条 conflict_prompt')
    assert(manager.resolveConflict(conflict.promptId, 'queue', userA) === true, 'resolveConflict 仍然可用')
    release('GROUP_HOLD')
    await waitFor(
      () => (eventsOfType('task_done').find((e) => e.taskId === groupTaskId) ? true : undefined),
      'group task finished',
    )
  }

  db2.sqlite.close()

  // ===========================================================================
  // [1] REST: POST /api/rooms { kind: 'workbench' }
  // ===========================================================================
  console.log('\n[1] REST：POST /api/rooms workbench 扩展')
  {
    const db1 = openDb(path.join(tmp, 'rest.db'))
    const workspacesDir1 = path.join(tmp, 'workspaces1')
    fs.mkdirSync(workspacesDir1, { recursive: true })
    const restAgents = createAgentMemberService({
      db: db1,
      broadcastEvent: () => {},
      broadcastMessage: () => {},
    })
    const app = fastify({ logger: false })
    registerRoutes(app, {
      db: db1,
      workspacesDir: workspacesDir1,
      listRoomTasks: () => [],
      hireDefaultAgent: (roomId, invitedBy) => restAgents.hireDefaultAgent(roomId, invitedBy),
      getAgentMember: (agentMemberId) => restAgents.get(agentMemberId),
    })
    await app.ready()

    const reg = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { name: '工作台测试用户', password: 'password123' },
    })
    const { token } = JSON.parse(reg.body) as { token: string }
    const authHeader = { authorization: `Bearer ${token}` }

    // -- plain chat room: regression, kind stays unset --------------------
    const plainRes = await app.inject({
      method: 'POST',
      url: '/api/rooms',
      headers: authHeader,
      payload: { name: '普通群' },
    })
    const plainBody = JSON.parse(plainRes.body) as { room: { kind?: string; memberIds: string[] } }
    assert(plainRes.statusCode === 200, '普通建群请求仍然 200')
    assert(plainBody.room.kind === undefined, '不带 kind 的房间 kind 缺省（不是 workbench）')

    // -- workbench room, no agentMemberId: server hires one ----------------
    const wbRes = await app.inject({
      method: 'POST',
      url: '/api/rooms',
      headers: authHeader,
      payload: { name: '我的工作台', kind: 'workbench' },
    })
    assert(wbRes.statusCode === 200, 'workbench 建房请求 200')
    const wbBody = JSON.parse(wbRes.body) as {
      room: { id: string; kind?: string; boundAgentMemberId?: string; memberIds: string[] }
    }
    assert(wbBody.room.kind === 'workbench', 'room.kind 落地为 workbench')
    assert(wbBody.room.memberIds.length === 1, 'workbench 房强制单人成员')
    assert(typeof wbBody.room.boundAgentMemberId === 'string' && wbBody.room.boundAgentMemberId.length > 0, '缺省 agentMemberId 时服务端自动雇了一位并绑定')
    const boundAgent = restAgents.get(wbBody.room.boundAgentMemberId!)
    assert(boundAgent !== null && boundAgent.roomId === wbBody.room.id && boundAgent.status === 'active', '绑定的 agent 真实存在、属于这个房间、状态 active')

    // -- 用户实拍报障回归：workbench 缺省雇人不发群聊语义的系统消息 --------
    // hireDefaultAgent（agents/service.ts）以前无论房间 kind 都发同一条
    // "已自动为你们雇了…不指定人就 @agent，小柯会安排…几位同事" 的系统
    // 消息，这条文案全是群聊语义，workbench 是一人一同事、没有 @、没有
    // 小柯——用户截图实锤在工作台里看到了这条不适用的文案。workbench 房
    // 自己的开场白（下面单独断言）已经把话说清楚了，这里断言那条群聊系统
    // 消息没有出现，只有一条开场白。
    const wbMessages = db1.listRecentMessages(wbBody.room.id, 20)
    assert(
      !wbMessages.some((m) => m.text.includes('已自动为你们雇了')),
      'workbench 房间缺省雇人不发群聊语义的系统消息',
    )
    assert(
      wbMessages.some((m) => m.text.includes('这是你和') && m.text.includes('的工作台')),
      'workbench 开场白仍然照常发出（唯一说明"雇了谁"的那条消息）',
    )

    // -- adding a second member to a workbench room is refused -------------
    // Registration after bootstrap requires an invite code (accounts/service.ts)
    // — irrelevant to what this test is checking, so the second user is
    // created directly against the db rather than through the invite flow.
    const otherAccount = db1.createAccount({ name: '路人', passwordHash: 'x', salt: 'x' })
    const addMemberRes = await app.inject({
      method: 'POST',
      url: `/api/rooms/${wbBody.room.id}/members`,
      headers: authHeader,
      payload: { userId: otherAccount.id },
    })
    assert(addMemberRes.statusCode === 400, 'workbench 房间拒绝添加第二个成员')

    // -- invalid agentMemberId is rejected, not silently ignored -----------
    const badAgentRes = await app.inject({
      method: 'POST',
      url: '/api/rooms',
      headers: authHeader,
      payload: { name: '另一个工作台', kind: 'workbench', agentMemberId: 'bogus-agent-id' },
    })
    assert(badAgentRes.statusCode === 400, '不存在/不属于本房间的 agentMemberId 被拒绝而不是静默忽略')

    db1.sqlite.close()
  }

  // ===========================================================================
  // [7] migration idempotency
  // ===========================================================================
  console.log('\n[7] 迁移幂等（临时库；真库副本验证结果见交接报告）')
  {
    const migPath = path.join(tmp, 'migration.db')
    const first = openDb(migPath)
    const room = first.createRoom('迁移测试群', first.createAccount({ name: '迁移用户', passwordHash: 'x', salt: 'x' }).id, false, {
      kind: 'workbench',
    })
    first.sqlite.close()

    // Reopening the SAME db file simulates a second server boot against an
    // already-migrated database — every ensureColumn/CREATE TABLE IF NOT
    // EXISTS call must be a clean no-op.
    const second = openDb(migPath)
    const reread = second.getRoomByIdIncludingArchived(room.id)
    assert(reread?.kind === 'workbench', '二次打开后 workbench 房间的 kind 读回正确')
    const cols = second.sqlite.prepare('PRAGMA table_info(rooms)').all() as { name: string }[]
    assert(
      cols.some((c) => c.name === 'kind') && cols.some((c) => c.name === 'bound_agent_member_id'),
      '二次打开后 rooms 表列仍然存在（未重复添加导致报错）',
    )
    const approvalsCols = second.sqlite.prepare('PRAGMA table_info(approvals)').all() as { name: string }[]
    assert(approvalsCols.length === 11, 'approvals 表结构在二次打开后保持 11 列')
    second.sqlite.close()

    // Third open: byte-for-byte nothing should error even with no changes at all.
    const third = openDb(migPath)
    assert(third.getRoomByIdIncludingArchived(room.id)?.kind === 'workbench', '三次打开仍然读回一致')
    third.sqlite.close()
  }

  // ===========================================================================
  // [8] harness routing switch (B1)
  // ===========================================================================
  //
  // The point of this block is the DEFAULT: with CREWMIND_HARNESS unset, every
  // combination must resolve exactly as it did before the harness existed. The
  // switch is only allowed to move a workbench room on a provider the bridge
  // has an adapter for — DeepSeek (B1) or Anthropic (B2).
  console.log('\n[8] harness 路由开关（默认关，只挪 workbench × DeepSeek/Anthropic）')
  {
    const routePath = path.join(tmp, 'routing.db')
    const db3 = openDb(routePath)
    const owner = db3.createAccount({ name: '路由用户', passwordHash: 'x', salt: 'x' })
    const deepseek = db3.createProvider({
      name: 'DeepSeek',
      kind: 'api',
      wire: 'openai',
      baseUrl: 'https://api.deepseek.com/v1',
      apiKey: 'sk-routing-test-key-0000000000',
      models: ['deepseek-v4-flash'],
    })
    const other = db3.createProvider({
      name: '别家 OpenAI 兼容',
      kind: 'api',
      wire: 'openai',
      baseUrl: 'https://api.moonshot.cn/v1',
      apiKey: 'sk-routing-test-key-1111111111',
      models: ['kimi'],
    })
    const bench = db3.createRoom('测试工作台路由', owner.id, false, { kind: 'workbench' })
    const chat = db3.createRoom('普通群路由', owner.id)
    db3.updateRoomModel(bench.id, deepseek.id, 'deepseek-v4-flash')
    db3.updateRoomModel(chat.id, deepseek.id, 'deepseek-v4-flash')

    const benchRoom = () => db3.getRoomById(bench.id)!
    const chatRoom = () => db3.getRoomById(chat.id)!

    delete process.env.CREWMIND_HARNESS
    assert(resolveTaskTarget(db3, benchRoom()).runtimeName === 'openai', '开关未打开时 workbench × DeepSeek 仍走既有 openai 运行时')
    assert(resolveTaskTarget(db3, chatRoom()).runtimeName === 'openai', '开关未打开时群聊房不变')

    process.env.CREWMIND_HARNESS = '1'
    assert(resolveTaskTarget(db3, benchRoom()).runtimeName === 'harness', '开关打开后 workbench × DeepSeek 走 harness')
    assert(resolveTaskTarget(db3, chatRoom()).runtimeName === 'openai', '开关打开后群聊房一律不变')

    db3.updateRoomModel(bench.id, other.id, 'kimi')
    assert(
      resolveTaskTarget(db3, benchRoom()).runtimeName === 'openai',
      '开关打开但 provider 是没验过的 OpenAI 兼容厂商时仍走既有运行时',
    )

    // --- Anthropic (B2) ---------------------------------------------------
    // Note the EMPTY base URL: for wire 'anthropic' that is the documented way
    // to say "the vendor's own endpoint" (providers/presets.ts), so routing has
    // to treat it as api.anthropic.com rather than as "no endpoint".
    const anthropic = db3.createProvider({
      name: 'Anthropic',
      kind: 'api',
      wire: 'anthropic',
      baseUrl: '',
      apiKey: 'sk-ant-routing-test-key-000000',
      models: ['claude-haiku-4-5'],
    })
    db3.updateRoomModel(bench.id, anthropic.id, 'claude-haiku-4-5')
    db3.updateRoomModel(chat.id, anthropic.id, 'claude-haiku-4-5')
    assert(
      resolveTaskTarget(db3, benchRoom()).runtimeName === 'harness',
      '开关打开后 workbench × Anthropic（空 baseUrl = 官方端点）走 harness',
    )
    assert(
      resolveTaskTarget(db3, chatRoom()).runtimeName === 'claude',
      '开关打开后 Anthropic 的群聊房仍走既有 claude 运行时',
    )

    const relay = db3.createProvider({
      name: 'Anthropic 兼容中转',
      kind: 'api',
      wire: 'anthropic',
      baseUrl: 'https://api.z.ai/api/anthropic',
      apiKey: 'sk-ant-routing-test-key-111111',
      models: ['glm-4'],
    })
    db3.updateRoomModel(bench.id, relay.id, 'glm-4')
    assert(
      resolveTaskTarget(db3, benchRoom()).runtimeName === 'claude',
      'Anthropic 兼容中转站不自动进 harness（端点没实跑过，宁可不接管）',
    )

    delete process.env.CREWMIND_HARNESS
    db3.updateRoomModel(bench.id, anthropic.id, 'claude-haiku-4-5')
    assert(
      resolveTaskTarget(db3, benchRoom()).runtimeName === 'claude',
      '开关关掉后 workbench × Anthropic 回到既有 claude 运行时',
    )
    db3.sqlite.close()
  }

  // ===========================================================================
  // [9] S4 · workbench 免 @ 直达 —— real websocket against wsHub.ts.
  // ===========================================================================
  console.log('\n[9] workbench 免 @ 直达（wsHub.ts send_message 分流）')
  {
    const db4 = openDb(path.join(tmp, 'ws9.db'))
    const workspacesDir4 = path.join(tmp, 'workspaces9')
    fs.mkdirSync(workspacesDir4, { recursive: true })

    const agents4 = createAgentMemberService({
      db: db4,
      broadcastEvent: () => {},
      broadcastMessage: () => {},
    })

    // Marker-gated fake runtime: a prompt containing 'HOLD' blocks until
    // released, so the test controls exactly when a task is "still running" —
    // same trick as HOLD_MARKERS above, scoped to this manager instance.
    const holdGate: { release: (() => void) | null } = { release: null }
    const holdPromise = new Promise<void>((resolve) => {
      holdGate.release = resolve
    })
    // Every dispatched prompt is recorded, in order — used below to inspect
    // the actual composed prompt (tasks/context.ts + manager.ts
    // composeInitialPrompt) for the room-memory slimming assertions.
    const capturedPrompts4: string[] = []
    const fakeRuntime4: AgentRuntime = {
      name: 'fake',
      async runTask(params: RunTaskParams): Promise<RunTaskResult> {
        capturedPrompts4.push(params.prompt)
        if (params.prompt.includes('HOLD')) await holdPromise
        if (params.abortSignal.aborted) return { ok: false, resultText: '', costUsd: null, durationMs: 1, error: 'aborted' }
        return { ok: true, resultText: '好的，收到。', costUsd: null, durationMs: 1 }
      },
    }

    // Late-bound closure (same pattern as index.ts): the manager's system
    // messages (e.g. the merge/steer notice) go out via `broadcastMessage`,
    // which must reach connected sockets through the hub — a no-op here
    // would make the steer assertion below unobservable over the wire even
    // though the merge itself happened correctly server-side.
    let hub4: WsHub
    const manager4 = createAgentManager({
      db: db4,
      workspacesDir: workspacesDir4,
      agents: agents4,
      broadcastEvent: (roomId, event) => hub4.broadcastEvent(roomId, event),
      broadcastMessage: (roomId, message) => hub4.broadcastMessage(roomId, message),
      broadcastItemDelta: () => {},
      maxParallelTasks: 4,
      conflictTimeoutMs: 800,
      injectKnowledge: false,
      chatContextMessages: 0,
      runtimeOverrides: { claude: fakeRuntime4, codex: fakeRuntime4, openai: fakeRuntime4, harness: fakeRuntime4 },
    })

    const wsApp4 = fastify({ logger: false })
    await wsApp4.listen({ port: 0, host: '127.0.0.1' })
    const address4 = wsApp4.server.address()
    if (!address4 || typeof address4 === 'string') throw new Error('expected a bound TCP address')
    const port4 = address4.port

    hub4 = createWsHub(wsApp4.server, {
      db: db4,
      onAgentMention: (roomId, prompt, requestedBy, triggerMessageId) =>
        manager4.startViaButler(roomId, prompt, requestedBy, triggerMessageId),
      onButlerMention: (roomId, prompt, requestedBy, triggerMessageId) =>
        manager4.startViaButler(roomId, prompt, requestedBy, triggerMessageId),
      onAgentMessage: (roomId, agentMemberId, prompt, requestedBy, triggerMessageId) =>
        manager4.startTaskForAgent(roomId, agentMemberId, prompt, requestedBy, triggerMessageId),
      listActiveAgents: (roomId) => manager4.listActiveAgents(roomId),
      onThreadMessage: (roomId, taskId, prompt, requestedBy) =>
        manager4.sendToThread(roomId, taskId, prompt, requestedBy),
      onCancelTask: (roomId, taskId, by) => manager4.cancelTask(roomId, taskId, by),
      listRoomTasks: (roomId) => manager4.listRoomTasks(roomId),
    })

    const owner4 = db4.createAccount({ name: '丙', passwordHash: 'x', salt: 'x' })
    const ownerUser4: User = { id: owner4.id, name: owner4.name }
    const { token: ownerToken4 } = db4.createSession(owner4.id)

    const wbRoom4 = db4.createRoom('免 @ 工作台', owner4.id, false, { kind: 'workbench' })
    const wbHire4 = agents4.hire(wbRoom4.id, { name: '小云' }, owner4.id)
    if (!wbHire4.ok) throw new Error('setup: failed to hire workbench agent')
    db4.setRoomBoundAgent(wbRoom4.id, wbHire4.agent.id)

    const groupRoom4 = db4.createRoom('对照群4', owner4.id)

    function connect4(): Promise<{ ws: WebSocket; frames: ServerFrame[] }> {
      return new Promise((resolve, reject) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port4}/ws`)
        const frames: ServerFrame[] = []
        ws.on('message', (data) => {
          try {
            frames.push(JSON.parse(data.toString('utf8')) as ServerFrame)
          } catch {
            // ignore malformed frames — none expected in this test
          }
        })
        ws.on('open', () => resolve({ ws, frames }))
        ws.on('error', reject)
      })
    }
    function sendFrame4(ws: WebSocket, frame: Record<string, unknown>) {
      ws.send(JSON.stringify(frame))
    }

    const owner = await connect4()
    sendFrame4(owner.ws, { type: 'auth', token: ownerToken4 })
    await waitFor(() => owner.frames.find((f) => f.type === 'authed'), 'owner authed')
    sendFrame4(owner.ws, { type: 'join_room', roomId: wbRoom4.id })
    await waitFor(() => owner.frames.find((f) => f.type === 'room_history'), 'owner joined workbench room')

    // -- 空消息 / 纯空白消息：什么都不发生 -------------------------------------
    owner.frames.length = 0
    sendFrame4(owner.ws, { type: 'send_message', roomId: wbRoom4.id, text: '   ' })
    await sleep(200)
    assert(
      !owner.frames.some((f) => f.type === 'message'),
      '空白消息：不广播任何消息（早退，未落库）',
    )
    assert(manager4.listRoomTasks(wbRoom4.id).length === 0, '空白消息：不起任务')

    // -- 无 @ 的普通消息：无任务在跑 -> 直接派给绑定同事（不经过管家）------------
    owner.frames.length = 0
    sendFrame4(owner.ws, { type: 'send_message', roomId: wbRoom4.id, text: 'HOLD 你好' })
    await waitFor(
      () => (manager4.listRoomTasks(wbRoom4.id).length > 0 ? true : undefined),
      '无 @ 消息在 workbench 里起了任务',
    )
    const tasksAfterFirst = manager4.listRoomTasks(wbRoom4.id)
    assert(tasksAfterFirst.length === 1, '无 @ 消息：只起了一个任务')
    assert(
      tasksAfterFirst[0]!.agentMemberId === wbHire4.agent.id,
      '无 @ 消息：任务直接指到房间绑定的那位同事',
    )
    assert(tasksAfterFirst[0]!.status === 'running', '无 @ 消息：任务已经在跑（fakeRuntime HOLD 住）')

    // -- 任务运行中再发一条（仍不带 @、不带 threadId）：steer 进同一个任务 -------
    owner.frames.length = 0
    sendFrame4(owner.ws, { type: 'send_message', roomId: wbRoom4.id, text: '再补充一句' })
    await waitFor(
      () =>
        owner.frames.find(
          (f) => f.type === 'message' && (f as { message: ChatMessage }).message.text.includes('已将新指令追加进当前任务'),
        ),
      'steer：出现了「已将新指令追加进当前任务」的系统消息（S1 directMerge 生效）',
    )
    assert(
      manager4.listRoomTasks(wbRoom4.id).length === 1,
      'steer：追加指令之后任务数量仍然是 1——没有新开任务，是原地追加',
    )
    assert(
      manager4.listRoomTasks(wbRoom4.id)[0]!.taskId === tasksAfterFirst[0]!.taskId,
      'steer：还是同一个 taskId',
    )

    holdGate.release?.()
    await waitFor(
      () => (manager4.listRoomTasks(wbRoom4.id)[0]!.status === 'done' ? true : undefined),
      'HOLD 释放后任务跑完',
      4000,
    )

    // -- @ 前缀兼容：同一间工作台，带 @ 的写法落到完全相同的地方 -----------------
    const wbRoom4b = db4.createRoom('免 @ 工作台 2', owner4.id, false, { kind: 'workbench' })
    const wbHire4b = agents4.hire(wbRoom4b.id, { name: '小柯二号' }, owner4.id)
    if (!wbHire4b.ok) throw new Error('setup: failed to hire second workbench agent')
    db4.setRoomBoundAgent(wbRoom4b.id, wbHire4b.agent.id)
    sendFrame4(owner.ws, { type: 'join_room', roomId: wbRoom4b.id })
    await waitFor(
      () => owner.frames.find((f) => f.type === 'room_history' && (f as { roomId: string }).roomId === wbRoom4b.id),
      'owner joined second workbench room',
    )
    sendFrame4(owner.ws, { type: 'send_message', roomId: wbRoom4b.id, text: '@小柯二号 你好呀' })
    await waitFor(
      () => (manager4.listRoomTasks(wbRoom4b.id).length > 0 ? true : undefined),
      '带 @ 前缀的消息同样在 workbench 里起了任务',
    )
    const wb4bTasks = manager4.listRoomTasks(wbRoom4b.id)
    assert(wb4bTasks.length === 1, '@ 前缀：只起了一个任务')
    assert(wb4bTasks[0]!.agentMemberId === wbHire4b.agent.id, '@ 前缀：同样直接指到绑定同事')
    assert(wb4bTasks[0]!.prompt === '你好呀', '@ 前缀：mention 被剥掉，任务 prompt 和不带 @ 时一样干净')

    // -- 群聊房回归：不带 @ 的消息在普通群聊房里什么都不触发（行为零变化）--------
    sendFrame4(owner.ws, { type: 'join_room', roomId: groupRoom4.id })
    await waitFor(
      () => owner.frames.find((f) => f.type === 'room_history' && (f as { roomId: string }).roomId === groupRoom4.id),
      'owner joined group room',
    )
    sendFrame4(owner.ws, { type: 'send_message', roomId: groupRoom4.id, text: '你好，这是普通群聊' })
    await sleep(300)
    assert(manager4.listRoomTasks(groupRoom4.id).length === 0, '群聊房：不带 @ 的消息不起任何任务（未受这次改动影响）')

    // -- S4 任务二 · 【群公共记忆】瘦身：workbench 拼装不含它，群聊拼装原样 -------
    // 一个 workbench 只有一位同事，【群公共记忆】的存在理由（"让同事 B 看到同事
    // A 刚做完什么"）在这里不成立——那份历史要么已经在这个 agent 正在恢复的会话
    // 里，要么已经通过 handoff 交接过一次。第一条任务先攒出一条记忆，第二条任务
    // 检查它有没有被再注入一遍；群聊房同样走两条任务，用来证明群聊拼装零改动。
    const wbMemRoom = db4.createRoom('记忆瘦身-workbench', owner4.id, false, { kind: 'workbench' })
    const wbMemHire = agents4.hire(wbMemRoom.id, { name: '记忆瘦身同事' }, owner4.id)
    if (!wbMemHire.ok) throw new Error('setup: failed to hire memory-test workbench agent')
    db4.setRoomBoundAgent(wbMemRoom.id, wbMemHire.agent.id)

    const groupMemRoom = db4.createRoom('记忆瘦身-群聊', owner4.id)
    const groupMemHire = agents4.hire(groupMemRoom.id, { name: '记忆瘦身群同事' }, owner4.id)
    if (!groupMemHire.ok) throw new Error('setup: failed to hire memory-test group agent')

    const okWbMem1 = manager4.startTaskForAgent(wbMemRoom.id, wbMemHire.agent.id, '第一条任务', ownerUser4)
    assert(okWbMem1, 'workbench 记忆测试：第一条任务下发成功')
    await waitFor(
      () => (manager4.listRoomTasks(wbMemRoom.id)[0]?.status === 'done' ? true : undefined),
      'workbench 记忆测试：第一条任务跑完',
    )
    const okGroupMem1 = manager4.startTaskForAgent(groupMemRoom.id, groupMemHire.agent.id, '第一条任务', ownerUser4)
    assert(okGroupMem1, '群聊记忆测试：第一条任务下发成功')
    await waitFor(
      () => (manager4.listRoomTasks(groupMemRoom.id)[0]?.status === 'done' ? true : undefined),
      '群聊记忆测试：第一条任务跑完',
    )

    const promptsBeforeSecond = capturedPrompts4.length
    const okWbMem2 = manager4.startTaskForAgent(wbMemRoom.id, wbMemHire.agent.id, '第二条任务', ownerUser4)
    assert(okWbMem2, 'workbench 记忆测试：第二条任务下发成功')
    await waitFor(
      () => (manager4.listRoomTasks(wbMemRoom.id).find((t) => t.prompt === '第二条任务')?.status === 'done' ? true : undefined),
      'workbench 记忆测试：第二条任务跑完',
    )
    const okGroupMem2 = manager4.startTaskForAgent(groupMemRoom.id, groupMemHire.agent.id, '第二条任务', ownerUser4)
    assert(okGroupMem2, '群聊记忆测试：第二条任务下发成功')
    await waitFor(
      () => (manager4.listRoomTasks(groupMemRoom.id).find((t) => t.prompt === '第二条任务')?.status === 'done' ? true : undefined),
      '群聊记忆测试：第二条任务跑完',
    )

    const newPrompts = capturedPrompts4.slice(promptsBeforeSecond)
    const wbMem2Prompt = newPrompts.find((p) => p.includes('第二条任务'))
    if (!wbMem2Prompt) throw new Error('未能从 fakeRuntime4 捕获到 workbench 第二条任务的 prompt')
    // 群聊那条紧随其后被捕获，两条互不相同（不同房间/不同 prompt 文本）即可区分。
    const groupMem2Prompt = newPrompts.find((p) => p.includes('第二条任务') && p !== wbMem2Prompt)
    if (!groupMem2Prompt) throw new Error('未能从 fakeRuntime4 捕获到群聊第二条任务的 prompt')

    assert(
      !wbMem2Prompt.includes('【群公共记忆】'),
      'workbench 第二条任务的拼装 prompt 不含【群公共记忆】——瘦身生效',
    )
    assert(
      groupMem2Prompt.includes('【群公共记忆】'),
      '群聊第二条任务的拼装 prompt 仍含【群公共记忆】——群聊拼装零改动',
    )

    owner.ws.close()
    await wsApp4.close()
    db4.sqlite.close()
  }

  console.log(`\n${passed} passed, ${failed} failed`)
  if (failed > 0) process.exit(1)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
