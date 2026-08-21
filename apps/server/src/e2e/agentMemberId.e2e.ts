// E2E: ChatMessage.agentMemberId — 2026-08-21.
//
// Background: agent task-reply messages have always persisted `senderId:
// 'agent'` (the historical placeholder) with no way to tell WHICH hired
// colleague actually said it. Web could only reverse-engineer the author by
// scanning butler_plan events — a self-heal, not a real fix. The protocol
// now carries `ChatMessage.agentMemberId?: string` (see protocol.ts, added
// 2026-08-21) and this change makes the server populate it on the two real
// write points (agent/manager.ts: publishAck's "收到" line, and the final
// task-reply chatMessage) while leaving the butler's own messages (welcome
// messages, system messages) without it — identity there still goes through
// `senderId`/`senderName` exactly as before.
//
// Run:  npx tsx apps/server/src/e2e/agentMemberId.e2e.ts   (from repo root)
//
// Same discipline as workbench.e2e.ts / capabilityPrompt.e2e.ts: a throwaway
// SQLite database in a temp dir, ALL FOUR runtimes pinned to an in-process
// fake (routing does not read CREWMIND_RUNTIME, so overriding only one would
// risk calling a real vendor), no websocket, no model ever contacted, no
// money spent. `process.env.CREWMIND_RUNTIME` is pinned before any server
// module import for the same reason the brief calls out.
//
// The messages.agent_member_id column migration itself was verified by hand
// against a COPY of the real dev db (apps/server/crewmind.db) — see the
// hand-off report for that run's output. This suite covers the write/read
// contract on a throwaway db, not the migration against real data.
//
// What is covered:
//   [1] A hired agent's task produces two agent-authored messages — the
//       "收到" ack (publishAck) and the final reply — and BOTH carry
//       `agentMemberId` equal to the hired agent's id.
//   [2] The butler's own message (registerAccount -> ensurePersonalRoom ->
//       postWelcomeMessage, the real production write path, not a stand-in)
//       carries no `agentMemberId` at all.
//   [3] A message written the way every pre-migration row looks (no value
//       ever set for `agent_member_id`) reads back through the same
//       serialization path (`db.getMessageById` / `db.listRecentMessages`)
//       without throwing, with `agentMemberId === undefined` — the shape the
//       web client's existing butler_plan self-heal is written to expect.

process.env.CREWMIND_RUNTIME = 'claude'

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AgentEvent, ChatMessage, User } from '../../../../packages/shared/src/protocol'
import { issueInvite, registerAccount } from '../accounts/service'
import { createAgentManager } from '../agent/manager'
import type { AgentRuntime, RunTaskParams, RunTaskResult } from '../agent/runtimes/types'
import { createAgentMemberService } from '../agents'
import { openDb } from '../db'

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
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'crewmind-agentmemberid-e2e-'))
  const workspacesDir = path.join(tmp, 'workspaces')
  fs.mkdirSync(workspacesDir, { recursive: true })

  const db = openDb(path.join(tmp, 'test.db'))

  const events: AgentEvent[] = []
  const messages: ChatMessage[] = []

  const owner = db.createAccount({ name: '甲', passwordHash: 'x', salt: 'x', isAdmin: true })
  const userA: User = { id: owner.id, name: owner.name }

  const agents = createAgentMemberService({
    db,
    broadcastEvent: (_roomId, event) => events.push(event),
    broadcastMessage: (_roomId, message) => messages.push(message),
    roomMemoryEntries: 0,
  })

  // The fake runtime: calls onAssistantText (the model's own "收到" line,
  // which is what triggers publishAck in manager.ts) before returning the
  // final result. Both are real production code paths in manager.ts — this
  // only replaces the actual model call underneath them.
  const fakeRuntime: AgentRuntime = {
    name: 'fake',
    async runTask(params: RunTaskParams): Promise<RunTaskResult> {
      params.onAssistantText?.('收到，我这就去处理。')
      return { ok: true, resultText: '已完成任务，结果如下。', costUsd: null, durationMs: 5 }
    },
  }

  const manager = createAgentManager({
    db,
    workspacesDir,
    agents,
    broadcastEvent: (_roomId, event) => events.push(event),
    broadcastMessage: (_roomId, message) => messages.push(message),
    broadcastItemDelta: () => {},
    maxParallelTasks: 4,
    conflictTimeoutMs: 800,
    injectKnowledge: false,
    chatContextMessages: 0,
    // ALL FOUR runtimes are faked — routing does not read CREWMIND_RUNTIME,
    // so overriding only one risks a real vendor call.
    runtimeOverrides: { claude: fakeRuntime, codex: fakeRuntime, openai: fakeRuntime, harness: fakeRuntime },
  })

  const room = db.createRoom('测试群', userA.id)
  const hire = agents.hire(room.id, { name: '小王' }, userA.id)
  if (!hire.ok) throw new Error('setup: failed to hire agent')
  const agentId = hire.agent.id

  const eventsOfType = <T extends AgentEvent['type']>(type: T) =>
    events.filter((e): e is Extract<AgentEvent, { type: T }> => e.type === type)

  // ===========================================================================
  // [1] Task reply messages carry the real agentMemberId
  // ===========================================================================
  console.log('\n[1] agent 任务回复消息带 agentMemberId')
  {
    const before = messages.length
    const ok = manager.startTaskForAgent(room.id, agentId, '帮我写一份周报', userA)
    assert(ok === true, 'startTaskForAgent 接受了任务')
    await waitFor(() => (eventsOfType('task_done').length > 0 ? true : undefined), 'task_done')
    // Give the async publish path (persist + broadcast) a beat to settle.
    await sleep(20)

    const slice = messages.slice(before)
    const ack = slice.find((m) => m.text.includes('收到'))
    const reply = slice.find((m) => m.text === '已完成任务，结果如下。')

    assert(ack !== undefined, '收到 ack 消息确实发出了')
    assert(ack?.agentMemberId === agentId, 'ack 消息的 agentMemberId 等于被指派的同事 id')
    assert(ack?.senderId === 'agent', 'ack 消息的 senderId 仍是历史占位符 "agent"（语义不变）')

    assert(reply !== undefined, '最终回复消息确实发出了')
    assert(reply?.agentMemberId === agentId, '最终回复消息的 agentMemberId 等于被指派的同事 id')
    assert(reply?.senderId === 'agent', '最终回复消息的 senderId 仍是历史占位符 "agent"（语义不变）')
    assert(reply?.threadId === reply?.taskId, '最终回复挂在对应的任务线程下')

    // Round-trip through the DB read path too (room_history / REST use this).
    const persisted = reply ? db.getMessageById(room.id, reply.id) : null
    assert(persisted?.agentMemberId === agentId, '从库里读回同一条消息，agentMemberId 原样落地（db.getMessageById）')
    const recent = db.listRecentMessages(room.id, 200)
    const persistedInList = recent.find((m) => m.id === reply?.id)
    assert(persistedInList?.agentMemberId === agentId, 'listRecentMessages（room_history 用的这条路径）同样带上 agentMemberId')
  }

  // ===========================================================================
  // [2] The butler's own message carries no agentMemberId
  // ===========================================================================
  console.log('\n[2] 管家（小柯）消息不带 agentMemberId')
  {
    const before = messages.length
    // Bootstrap is already consumed (userA above holds a password), so a
    // second registration needs a real invite code — issue one from the
    // admin, same as routes.ts would.
    const invite = issueInvite(db, owner.id)
    // Real production path: registering a brand new account creates a
    // personal workspace and posts the butler's welcome message into it
    // (accounts/service.ts ensurePersonalRoom -> postWelcomeMessage).
    const result = registerAccount(
      { db, workspacesDir },
      { name: '乙', password: 'a-fine-password-1', inviteCode: invite.code },
    )
    assert(result.ok === true, '注册新账号成功')
    if (!result.ok) console.error('  registerAccount error:', result.error)

    // postWelcomeMessage doesn't broadcast (accounts/service.ts inserts
    // directly, no ws hub in this harness), so read it back from the DB
    // instead of the captured `messages` array.
    void before
    const personalRoom = db.sqlite
      .prepare(`SELECT id FROM rooms WHERE is_personal = 1 ORDER BY created_at DESC LIMIT 1`)
      .get() as { id: string } | undefined
    assert(personalRoom !== undefined, '新账号的个人工作台确实创建了')
    if (personalRoom) {
      const welcome = db.listRecentMessages(personalRoom.id, 10)[0]
      assert(welcome !== undefined, '欢迎消息确实落库了')
      assert(welcome?.senderId === 'agent', '欢迎消息的 senderId 是 "agent"（渲染成小柯）')
      assert(welcome?.agentMemberId === undefined, '欢迎消息（小柯说的话）不带 agentMemberId')
    }
  }

  // ===========================================================================
  // [3] A pre-migration-shaped row (agent_member_id never set) still
  // serializes cleanly through the same read path.
  // ===========================================================================
  console.log('\n[3] 存量消息（无 agent_member_id）序列化不炸')
  {
    // Insert exactly the way db.insertMessage would for an OLD ChatMessage
    // that has no `agentMemberId` field at all (the historical shape) —
    // going through the real insertMessage() API, since TypeScript's
    // `agentMemberId?: string` already models "field absent".
    const historical: ChatMessage = {
      id: 'historical-msg-1',
      roomId: room.id,
      kind: 'agent',
      senderId: 'agent',
      senderName: '小王',
      text: '这是一条模拟的存量消息（迁移前产生，从未写过 agent_member_id）。',
      createdAt: Date.now(),
    }
    db.insertMessage(historical)

    let threw = false
    let byId: ChatMessage | null = null
    let byList: ChatMessage | undefined
    try {
      byId = db.getMessageById(room.id, historical.id)
      byList = db.listRecentMessages(room.id, 500).find((m) => m.id === historical.id)
    } catch (err) {
      threw = true
      console.error('  unexpected throw:', err)
    }

    assert(threw === false, '读取存量消息不抛异常')
    assert(byId?.agentMemberId === undefined, 'getMessageById 读回的存量消息 agentMemberId 为 undefined')
    assert(byList?.agentMemberId === undefined, 'listRecentMessages 读回的存量消息 agentMemberId 为 undefined')
    assert(byId?.text === historical.text, '存量消息的正文原样读回（没有被这次改动误伤）')
  }

  console.log(`\n${passed} passed, ${failed} failed`)
  fs.rmSync(tmp, { recursive: true, force: true })
  if (failed > 0) process.exit(1)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
