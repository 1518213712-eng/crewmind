// The agent-member service: hiring, retiring, compacting, remembering.
//
// ---------------------------------------------------------------------------
// The concept this module implements
// ---------------------------------------------------------------------------
// An AGENT MEMBER is a named hire inside ONE room, holding its own session, its
// own accumulated context and its own model. 「小王」in room A and 「小王」in
// room B share nothing at all. They are two colleagues, not one agent in two
// places.
//
// NOTE: agents used to be hired FROM A ROLE (调研专员 / 文档专员 / …). Roles are
// gone — see ../roles/principles.ts. Every agent now works by the same global
// 工作准则, and what varies per task is the resources the butler attaches to it.
// What an agent still provides, and the reason it is a named member rather than
// a per-task spawn, is VISIBILITY AND MEMORY: the room can see who did what, and
// each colleague accumulates a conversation.
//
// The mechanical consequence, and the reason this module exists at all: the
// session id moved from the task to the agent. Every task assigned to an agent
// resumes that agent's one conversation, which is what "this colleague
// remembers last week" actually means in an implementation. It also means one
// agent can only run one task at a time — you cannot have two turns open on one
// session — which is not a limitation to be engineered around but the point:
// parallelism comes from hiring more colleagues, exactly like it does with
// people.
//
// This service is shared by routes/agents.ts (the REST surface) and
// agent/manager.ts (dispatch). It is constructed once in index.ts and passed to
// both, so the in-memory warning bookkeeping below has a single owner.

import { nanoid } from 'nanoid'
import { AGENT_SENDER_ID, AGENT_SENDER_NAME, BUTLER_DISPLAY_NAME } from '../../../../packages/shared/src/protocol'
import type {
  AgentEvent,
  AgentMember,
  AgentMemberStatus,
  ChatMessage,
  RoomMemoryEntry,
  TokenUsage,
  User,
} from '../../../../packages/shared/src/protocol'
import { config } from '../config'
import type { Db } from '../db'
import { resolveTaskTarget } from '../providers/resolve'
import { PLACEHOLDER_ROLE_ID, PLACEHOLDER_ROLE_NAME } from '../roles'
import { contextUsageFor } from './contextLimits'
import {
  buildCompactSummary,
  buildFarewell,
  buildModelSwitchSummary,
  buildPackedSummary,
  buildTaskDigest,
} from './memory'
import {
  createAgentMemberStore,
  normalizeAgentName,
  type AgentMemberRow,
  type AgentMemberStore,
  type StatusFilter,
} from './store'

export interface AgentMemberServiceDeps {
  db: Db
  broadcastEvent(roomId: string, event: AgentEvent): void
  broadcastMessage(roomId: string, message: ChatMessage): void
  /** Overrides `config.roomMemoryEntries`. */
  roomMemoryEntries?: number
  /** Overrides `config.contextWarnRatio`. */
  contextWarnRatio?: number
}

export interface HireInput {
  /**
   * COMPATIBILITY ONLY — accepted and IGNORED. Roles were removed as a product
   * concept; the field stays in the signature so `routes/agents.ts` (owned by
   * another workstream) keeps compiling and old clients keep working. Every
   * agent is stored with PLACEHOLDER_ROLE_ID.
   */
  roleId?: string
  /** Required from REST; the server generates one when it hires by itself. */
  name?: string
  avatar?: string
  providerId?: string
  model?: string
}

export type HireFailure = 'room_not_found' | 'unknown_role' | 'name_taken' | 'invalid_name'

export type HireResult =
  | { ok: true; agent: AgentMemberRow }
  | { ok: false; reason: HireFailure; error: string }

export type ArchiveFailure = 'not_found' | 'already_archived' | 'bad_successor'

export type ArchiveResult =
  | { ok: true; agent: AgentMemberRow; successor?: AgentMemberRow }
  | { ok: false; reason: ArchiveFailure; error: string }

export interface SwitchTargetInput {
  providerId?: string
  model: string
  /**
   * The `<runtime>:<providerId>:` prefix the agent's NEXT turn will resume
   * under. Computed by the caller from the new target; when the stored session
   * id does not start with it, that conversation is unreachable and the switch
   * costs the transcript.
   */
  nextSessionPrefix: string
  /**
   * Human-readable "from"/"to" for the injected summary, e.g.
   * `DeepSeek·deepseek-v4-flash` -> `DeepSeek·deepseek-v4-pro`.
   */
  fromLabel: string
  toLabel: string
  /**
   * False when the colleague is mid-task. The row still moves (the queued task
   * runs after the current one — lanes are serial), but the session id and the
   * context estimate are left alone: the running turn is still writing to both,
   * and clobbering them mid-flight would corrupt the very conversation this is
   * trying to preserve.
   */
  idle: boolean
}

export interface SwitchTargetResult {
  agent: AgentMemberRow
  /**
   * True when the switch crossed a provider boundary and the agent's verbatim
   * transcript could NOT be carried over. A digest summary was queued as its
   * next first turn instead (see `buildModelSwitchSummary`). False means the
   * session survives untouched — same provider, different model, full memory.
   */
  sessionReset: boolean
}

export interface AgentMemberService {
  /** Row -> protocol shape, with `contextUsage` derived from the model's window. */
  toPublic(row: AgentMemberRow): AgentMember
  list(roomId: string, status?: StatusFilter): AgentMemberRow[]
  listActive(roomId: string): AgentMemberRow[]
  get(id: string): AgentMemberRow | null
  findActiveByName(roomId: string, name: string): AgentMemberRow | null

  hire(roomId: string, input: HireInput, invitedBy: string): HireResult
  /**
   * The room's single active agent, or null when there are zero or several.
   * Callers that need one either dispatch to it or fall through to the butler.
   */
  soleActiveAgent(roomId: string): AgentMemberRow | null
  hireDefaultAgent(roomId: string, invitedBy: string): AgentMemberRow | null
  /** How full an agent's context is, 0–1. Drives the butler's reuse-vs-hire rule. */
  contextUsageOf(agent: AgentMemberRow): number
  /**
   * A readable, un-taken name for a colleague the SERVER is about to hire.
   * Exposed because the butler hires with its own retry-on-collision loop.
   */
  suggestAgentName(roomId: string): string

  update(roomId: string, agentId: string, patch: { name?: string; avatar?: string | null; providerId?: string | null; model?: string }): HireResult
  /**
   * Moves an EXISTING colleague onto another (provider, model) — the butler's
   * answer to "this task wants a different model" now that the answer is no
   * longer "hire somebody who already runs it".
   *
   * The caller supplies the session-key prefix the agent's next turn will use
   * (it is derived from runtime+provider, which only ../providers/resolve.ts and
   * the butler know how to compute). Everything else is decided here — see
   * {@link SwitchTargetResult} for what continuity actually survives.
   */
  switchTarget(roomId: string, agentId: string, input: SwitchTargetInput): SwitchTargetResult | null
  compact(roomId: string, agentId: string, by: User | null): AgentMemberRow | null
  archive(
    roomId: string,
    agentId: string,
    options: { successorId?: string; hireSuccessor?: boolean },
    by: User | null,
  ): ArchiveResult

  // --- runtime hooks (called from agent/manager.ts) ---
  sessionKeyOf(agentId: string): string | null
  setSessionKey(agentId: string, sessionKey: string): void
  /** Accumulates the context estimate and emits `agent_context_warning` once per fill-up. */
  noteTurnUsage(agentId: string, usage: TokenUsage | undefined): void
  /** Distils a finished task into one room-memory line. Never throws. */
  recordTaskMemory(input: {
    roomId: string
    agentMemberId: string
    authorName: string
    prompt: string
    resultText: string
    files: string[]
  }): void
  /** The injected window, oldest-first. */
  memoryWindow(roomId: string): RoomMemoryEntry[]
  listMemory(roomId: string, limit: number): RoomMemoryEntry[]
  /** Reads and clears the one-shot handoff block for an agent's next first turn. */
  takeHandoff(agentId: string): string | null

  postSystemMessage(roomId: string, text: string): void
}

export function createAgentMemberService(deps: AgentMemberServiceDeps): AgentMemberService {
  const { db } = deps
  const store: AgentMemberStore = createAgentMemberStore(db.sqlite)
  const memoryEntries = deps.roomMemoryEntries ?? config.roomMemoryEntries
  const warnRatio = deps.contextWarnRatio ?? config.contextWarnRatio

  /**
   * Agents already warned about a full context, so the room is told once rather
   * than after every single turn past the threshold.
   *
   * In memory on purpose: the flag's whole job is to suppress repetition within
   * one run, and after a restart one repeated warning is a better failure than
   * a schema column that has to be kept in sync with `context_tokens`. Cleared
   * by compaction, which is the action the warning asks for.
   */
  const warned = new Set<string>()

  /**
   * Persisted first, then broadcast — a lifecycle event that only reached live
   * sockets would vanish on reload, and "小王 joined" disappearing from the
   * transcript is exactly the kind of hole this feature cannot have.
   *
   * THE FALLBACK BELOW IS A WORKAROUND, and the real fix belongs in db.ts.
   * `agent_events.task_id` is declared `TEXT NOT NULL`, but the events this
   * service emits (agent_joined / agent_archived / agent_context_warning) are
   * ROOM-level and carry no task at all — the protocol says so explicitly and
   * ships `isTaskEvent()` to distinguish them. db.ts's own `insertAgentEvent`
   * already writes `null` for them, so the column declaration is simply stale;
   * the constraint fires and the insert is lost.
   *
   * db.ts is owned elsewhere, so rather than let every hire and retirement go
   * unpersisted, a failed insert is retried with an empty task id. Nothing
   * reads that column (history is loaded by room_id and rendered from the JSON
   * blob), so the row is complete and correct where it matters. Once db.ts
   * relaxes the column to nullable this path simply stops being reached — the
   * primary insert is attempted first every time.
   */
  function emit(roomId: string, event: AgentEvent) {
    try {
      db.insertAgentEvent(event)
    } catch (err) {
      try {
        db.sqlite
          .prepare(`INSERT INTO agent_events (id, task_id, room_id, json, created_at) VALUES (?, '', ?, ?, ?)`)
          .run(nanoid(), roomId, JSON.stringify(event), event.createdAt)
      } catch (fallbackErr) {
        console.error(`[agents] failed to persist ${event.type} in room ${roomId}:`, err, fallbackErr)
      }
    }
    deps.broadcastEvent(roomId, event)
  }

  function postSystemMessage(roomId: string, text: string) {
    const message: ChatMessage = {
      id: nanoid(),
      roomId,
      kind: 'system',
      senderId: AGENT_SENDER_ID,
      senderName: AGENT_SENDER_NAME,
      text,
      createdAt: Date.now(),
    }
    try {
      db.insertMessage(message)
    } catch (err) {
      console.error(`[agents] failed to persist system message in room ${roomId}:`, err)
    }
    deps.broadcastMessage(roomId, message)
  }

  function toPublic(row: AgentMemberRow): AgentMember {
    const member: AgentMember = {
      id: row.id,
      roomId: row.roomId,
      // Compatibility fields. The protocol still carries them; the concept is
      // gone, so every agent reports the same placeholder pair.
      roleId: PLACEHOLDER_ROLE_ID,
      roleName: PLACEHOLDER_ROLE_NAME,
      name: row.name,
      model: row.model,
      status: row.status,
      contextUsage: contextUsageFor(row.contextTokens, row.model),
      createdAt: row.createdAt,
    }
    if (row.avatar) member.avatar = row.avatar
    if (row.providerId) member.providerId = row.providerId
    if (row.archivedAt) member.archivedAt = row.archivedAt
    if (row.farewell) member.farewell = row.farewell
    if (row.successorId) member.successorId = row.successorId
    return member
  }

  /**
   * Model/provider a new hire starts on: whatever the room currently resolves
   * to. Snapshotted at hire time rather than read live, so changing the room's
   * default later doesn't silently move an agent (and invalidate its session)
   * underneath a running conversation.
   */
  function defaultTargetFor(roomId: string): { providerId?: string; model: string } {
    const room = db.getRoomById(roomId)
    if (!room) return { model: 'default' }
    try {
      const target = resolveTaskTarget(db, room)
      return target.providerId ? { providerId: target.providerId, model: target.model } : { model: target.model }
    } catch (err) {
      console.error(`[agents] failed to resolve a default model for room ${roomId}:`, err)
      return { model: 'default' }
    }
  }

  // --- hiring --------------------------------------------------------------

  function hire(roomId: string, input: HireInput, invitedBy: string): HireResult {
    if (!db.getRoomById(roomId)) {
      return { ok: false, reason: 'room_not_found', error: 'Room not found' }
    }

    // `input.roleId` is accepted and ignored — see the note on HireInput.
    const name = (input.name ?? suggestAgentName(roomId)).trim()
    if (!name) return { ok: false, reason: 'invalid_name', error: 'name 不能为空' }
    if (normalizeAgentName(name).length === 0) {
      return { ok: false, reason: 'invalid_name', error: 'name 不能只由空白字符组成' }
    }
    // Names are how humans address agents (`@小王`), so two active colleagues
    // answering to the same name would make addressing ambiguous with no way
    // for the sender to disambiguate. Rejected rather than silently suffixed.
    if (store.nameTaken(roomId, name)) {
      return { ok: false, reason: 'name_taken', error: `这个群里已经有一位叫「${name}」的 agent 了，请换个名字` }
    }

    const fallback = defaultTargetFor(roomId)
    const providerId = input.providerId ?? fallback.providerId
    const model = input.model || fallback.model || 'default'

    const created = store.create({
      roomId,
      name,
      ...(input.avatar ? { avatar: input.avatar } : {}),
      ...(providerId ? { providerId } : {}),
      model,
    })

    emit(roomId, {
      type: 'agent_joined',
      roomId,
      agent: toPublic(created),
      invitedBy,
      createdAt: Date.now(),
    })

    return { ok: true, agent: created }
  }

  /**
   * A readable, addressable name for an agent the SERVER is hiring (rather than
   * a human naming a colleague they chose).
   *
   * It has to be a real name, not 「Agent 3」: the whole reason agents are named
   * members is that the room can see who did what, and「@小云 那个报告改好了吗」
   * only works if the name is something a person will actually type. The pool is
   * deliberately neutral — no speciality is implied, because there are none.
   * Renaming is free (`PATCH /agents/:id`), so a team that dislikes the pick can
   * change it.
   */
  const NAME_POOL = [
    '小云', '小舟', '小林', '小夏', '小满', '小安', '小柏',
    '小川', '小禾', '小岚', '小屿', '小穗', '小陶', '小野', '小原',
  ]

  function suggestAgentName(roomId: string): string {
    for (const candidate of NAME_POOL) {
      if (!store.nameTaken(roomId, candidate)) return candidate
    }
    // The pool ran out (15 active colleagues in one room). Fall back to a
    // numbered variant rather than failing the hire.
    const base = NAME_POOL[0] ?? '小云'
    for (let n = 2; n < 200; n++) {
      const candidate = `${base} ${n}`
      if (!store.nameTaken(roomId, candidate)) return candidate
    }
    return `${base} ${Date.now()}`
  }

  function hireDefaultAgent(roomId: string, invitedBy: string): AgentMemberRow | null {
    // A room with nobody hired must not be dead on arrival, so the very first
    // request hires a colleague rather than answering "configure an agent
    // first". The room is TOLD this happened — a colleague appearing silently
    // would be worse than the delay of reading one system line.
    const result = hire(roomId, { name: suggestAgentName(roomId) }, invitedBy)
    if (!result.ok) {
      console.error(`[agents] failed to auto-hire a default agent for room ${roomId}: ${result.error}`)
      return null
    }
    // 2026-08-21 用户实拍报障：这条系统消息通篇是群聊语义（"@Ta"/"不指定人
    // 就 @agent"/`${BUTLER_DISPLAY_NAME}会安排"/"几位同事"），但 workbench
    // 是一人一同事、没有小柯、没有 @ 语法——routes.ts 的 workbench 建房
    // 路径调用这个函数缺省雇人时，用户会在工作台里看到一条完全不适用的
    // 群聊文案。workbench 自己的开场白（routes.ts postWelcomeMessage，
    // 「这是你和 X 的工作台，就你们两个……」）已经把"雇了谁、怎么用"说
    // 清楚了，不需要再叠一条群聊味的系统消息——所以这里按房间 kind 分流，
    // workbench 房间直接跳过，不发精简版也不发别的替代文案，避免开场白
    // 出现两条语义重复的系统消息。群聊路径（kind 不是 'workbench'，包括
    // @agent 触发的缺省雇佣）不受影响，文案原样保留。
    const room = db.getRoomById(roomId)
    if (room?.kind !== 'workbench') {
      postSystemMessage(
        roomId,
        `这个群还没有雇过 agent，已自动为你们雇了一位「${result.agent.name}」。` +
          `以后可以直接 @${result.agent.name} 找 TA；不指定人就 @agent，${BUTLER_DISPLAY_NAME}会安排。` +
          `同时能干几件活，取决于群里有几位同事。`,
      )
    }
    return result.agent
  }

  function soleActiveAgent(roomId: string): AgentMemberRow | null {
    const active = store.listActive(roomId)
    if (active.length === 1) return active[0] ?? null
    return null
  }

  // --- editing -------------------------------------------------------------

  function update(
    roomId: string,
    agentId: string,
    patch: { name?: string; avatar?: string | null; providerId?: string | null; model?: string },
  ): HireResult {
    const existing = store.get(agentId)
    if (!existing || existing.roomId !== roomId) {
      return { ok: false, reason: 'room_not_found', error: 'Agent not found' }
    }
    if (patch.name !== undefined) {
      const name = patch.name.trim()
      if (!name) return { ok: false, reason: 'invalid_name', error: 'name 不能为空' }
      if (
        normalizeAgentName(name) !== normalizeAgentName(existing.name) &&
        store.nameTaken(roomId, name)
      ) {
        return { ok: false, reason: 'name_taken', error: `这个群里已经有一位叫「${name}」的 agent 了，请换个名字` }
      }
    }
    const updated = store.update(agentId, patch)
    if (!updated) return { ok: false, reason: 'room_not_found', error: 'Agent not found' }
    return { ok: true, agent: updated }
  }

  /**
   * Re-points a colleague at another (provider, model), preserving as much of
   * its memory as the vendors allow.
   *
   * WHAT SURVIVES, EXACTLY:
   *   same provider, different model  — everything. The session id is namespaced
   *     by runtime+provider only, so the runtime resumes the identical
   *     conversation and runs the new model against it. Nothing is injected and
   *     nothing is reset; the colleague does not even know it happened.
   *   different provider              — the transcript is unreachable. The row's
   *     digests (room_memory, filtered to this agent) are packed into a one-shot
   *     handoff for its next first turn, the dead session id is dropped and the
   *     context estimate is zeroed so the fresh conversation is not accounted as
   *     if it still held the old one.
   *
   * Any pending handoff (a predecessor's, from a retirement) is PREPENDED rather
   * than overwritten: losing an inheritance because the butler happened to
   * switch models first would be a silent, unrecoverable data loss.
   */
  function switchTarget(roomId: string, agentId: string, input: SwitchTargetInput): SwitchTargetResult | null {
    const before = store.get(agentId)
    if (!before || before.roomId !== roomId) return null

    const sessionReset = Boolean(before.sessionKey) && !before.sessionKey?.startsWith(input.nextSessionPrefix)

    const updated = store.update(agentId, {
      providerId: input.providerId ?? null,
      model: input.model,
    })
    if (!updated) return null

    if (!sessionReset) return { agent: updated, sessionReset: false }

    try {
      const own = store.listMemoryByAgent(agentId, 200)
      const summary = buildModelSwitchSummary(before.name, own, {
        fromLabel: input.fromLabel,
        toLabel: input.toLabel,
      })
      // Read-and-clear, then write the combined block back: `takeHandoff` is the
      // only way to see a pending one, and a retirement's packed summary must
      // not be dropped on the floor here.
      const pending = store.takeHandoff(agentId)
      store.setHandoff(agentId, pending ? `${pending}\n\n${summary}` : summary)
    } catch (err) {
      // Continuity is an enhancement; a colleague that switched model and lost
      // its summary still works. Never fail a dispatch over it.
      console.error(`[agents] failed to carry ${before.name}'s memory across a model switch:`, err)
    }

    if (input.idle) {
      try {
        // The stored id belongs to a conversation the new vendor cannot resume,
        // and the token estimate describes a context that no longer exists.
        store.setSessionKey(agentId, null)
        store.setContextTokens(agentId, 0)
        warned.delete(agentId)
      } catch (err) {
        console.error(`[agents] failed to reset the session for ${before.name} after a model switch:`, err)
      }
    }

    return { agent: store.get(agentId) ?? updated, sessionReset: true }
  }

  // --- context accounting --------------------------------------------------

  /**
   * Updates the running context estimate after a turn.
   *
   * There is no API that reports "how full is this session", so this is an
   * estimate built from two independent signals, whichever is larger:
   *
   *   growth  = uncached input + output. By the convention in
   *             runtimes/types.ts, `inputTokens` EXCLUDES the cached prefix, so
   *             on a cache-hitting vendor this is very close to how much the
   *             conversation actually grew this turn.
   *   floor   = the whole prompt this turn (cached + uncached) + output. The
   *             prompt we just sent is direct evidence of how big the context
   *             already is, and it rescues the estimate on runtimes that report
   *             no cache breakdown at all (where `growth` would double-count
   *             the entire history every turn instead).
   *
   * Taking the max keeps both wires honest: caching vendors accumulate the
   * growth, non-caching vendors get pinned to the last observed prompt size.
   */
  function noteTurnUsage(agentId: string, usage: TokenUsage | undefined) {
    if (!usage) return
    const agent = store.get(agentId)
    if (!agent) return

    const growth = (usage.inputTokens ?? 0) + (usage.outputTokens ?? 0)
    const floor = (usage.inputTokens ?? 0) + (usage.cachedInputTokens ?? 0) + (usage.outputTokens ?? 0)
    try {
      store.addContextTokens(agentId, growth, floor)
    } catch (err) {
      console.error(`[agents] failed to update context tokens for ${agentId}:`, err)
      return
    }

    const after = store.get(agentId)
    if (!after) return
    const usageRatio = contextUsageFor(after.contextTokens, after.model)
    if (usageRatio < warnRatio || warned.has(agentId)) return
    warned.add(agentId)
    emit(after.roomId, {
      type: 'agent_context_warning',
      roomId: after.roomId,
      agentMemberId: after.id,
      agentName: after.name,
      contextUsage: usageRatio,
      createdAt: Date.now(),
    })
  }

  // --- memory --------------------------------------------------------------

  function recordTaskMemory(input: {
    roomId: string
    agentMemberId: string
    authorName: string
    prompt: string
    resultText: string
    files: string[]
  }) {
    try {
      const summary = buildTaskDigest({
        prompt: input.prompt,
        resultText: input.resultText,
        files: input.files,
      })
      store.appendMemory({
        roomId: input.roomId,
        agentMemberId: input.agentMemberId,
        authorName: input.authorName,
        summary,
      })
    } catch (err) {
      // Memory is an enhancement layered on a task that already succeeded;
      // losing one digest must never turn a finished task into a failure.
      console.error(`[agents] failed to record room memory in room ${input.roomId}:`, err)
    }
  }

  function memoryWindow(roomId: string): RoomMemoryEntry[] {
    try {
      return store.listMemory(roomId, memoryEntries)
    } catch (err) {
      console.error(`[agents] failed to read room memory for room ${roomId}:`, err)
      return []
    }
  }

  // --- compaction ----------------------------------------------------------

  function compact(roomId: string, agentId: string, by: User | null): AgentMemberRow | null {
    const agent = store.get(agentId)
    if (!agent || agent.roomId !== roomId) return null

    const own = store.listMemoryByAgent(agentId, 200)
    const summary = buildCompactSummary(agent.name, own)

    // Dropping the session id is what actually frees the context: the next task
    // starts a brand-new conversation. The identity — id, name, avatar, model,
    // accumulated digests — is untouched, which is the difference between
    // compacting a colleague's memory and replacing the colleague.
    store.setHandoff(agentId, summary)
    store.setSessionKey(agentId, null)
    store.setContextTokens(agentId, 0)
    warned.delete(agentId)

    const after = store.get(agentId)
    postSystemMessage(
      roomId,
      `「${agent.name}」整理了记忆：详细对话记录已归档成摘要，上下文占用归零，身份和已完成的工作都保留。` +
        (by ? `（由 ${by.name} 触发）` : ''),
    )
    return after
  }

  // --- retirement ----------------------------------------------------------

  function archive(
    roomId: string,
    agentId: string,
    options: { successorId?: string; hireSuccessor?: boolean },
    by: User | null,
  ): ArchiveResult {
    const agent = store.get(agentId)
    if (!agent || agent.roomId !== roomId) {
      return { ok: false, reason: 'not_found', error: 'Agent not found' }
    }
    if (agent.status === 'archived') {
      return { ok: false, reason: 'already_archived', error: `「${agent.name}」已经归档过了` }
    }

    let successor: AgentMemberRow | null = null
    if (options.successorId) {
      const candidate = store.get(options.successorId)
      if (!candidate || candidate.roomId !== roomId || candidate.status !== 'active') {
        return { ok: false, reason: 'bad_successor', error: '指定的接班人不存在，或不是这个群里在职的 agent' }
      }
      if (candidate.id === agent.id) {
        return { ok: false, reason: 'bad_successor', error: '不能把工作交接给自己' }
      }
      successor = candidate
    } else if (options.hireSuccessor) {
      // The successor inherits the ROLE, not the name: two colleagues answering
      // to 小王 (one retired, one not) reads as one agent that lost its memory,
      // which is precisely the impression a handover is supposed to avoid.
      const baseName = agent.name
      let name = `${baseName} 2`
      for (let n = 2; n < 50 && store.nameTaken(roomId, name); n++) name = `${baseName} ${n + 1}`
      const hired = hire(
        roomId,
        {
          name,
          ...(agent.avatar ? { avatar: agent.avatar } : {}),
          ...(agent.providerId ? { providerId: agent.providerId } : {}),
          model: agent.model,
        },
        by?.name ?? AGENT_SENDER_NAME,
      )
      if (!hired.ok) return { ok: false, reason: 'bad_successor', error: hired.error }
      successor = hired.agent
    }

    const own = store.listMemoryByAgent(agentId, 200)
    const farewell = buildFarewell(agent.name, own, successor?.name)

    if (successor) {
      // The packed summary is queued as the successor's one-shot first-turn
      // context rather than pushed into a live session: the successor may not
      // have run a single task yet, so there is no conversation to push into.
      const packed = buildPackedSummary(agent.name, own)
      store.setHandoff(successor.id, packed)
    }

    const archivedAt = Date.now()
    const updated = store.archive(agentId, {
      farewell,
      ...(successor ? { successorId: successor.id } : {}),
      archivedAt,
    })

    // The farewell also lands in room memory, so the handover survives even if
    // the successor is later compacted and re-primed from digests alone.
    try {
      store.appendMemory({
        roomId,
        agentMemberId: agentId,
        authorName: agent.name,
        summary: `做了：告别与交接 ｜ 结论：${farewell}`,
      })
    } catch (err) {
      console.error(`[agents] failed to record the farewell in room memory for ${agentId}:`, err)
    }

    emit(roomId, {
      type: 'agent_archived',
      roomId,
      agentMemberId: agentId,
      agentName: agent.name,
      farewell,
      ...(successor ? { successorId: successor.id, successorName: successor.name } : {}),
      archivedBy: by?.name ?? AGENT_SENDER_NAME,
      createdAt: archivedAt,
    })

    postSystemMessage(
      roomId,
      successor
        ? `「${agent.name}」已归档，工作交接给「${successor.name}」。${farewell}`
        : `「${agent.name}」已归档，没有指定接班人。${farewell}`,
    )

    return { ok: true, agent: updated ?? agent, ...(successor ? { successor } : {}) }
  }

  return {
    toPublic,
    list: (roomId, status: StatusFilter = 'active') => store.list(roomId, status),
    listActive: (roomId) => store.listActive(roomId),
    get: (id) => store.get(id),
    findActiveByName: (roomId, name) => store.findActiveByName(roomId, name),
    contextUsageOf: (agent) => contextUsageFor(agent.contextTokens, agent.model),
    suggestAgentName,

    hire,
    soleActiveAgent,
    hireDefaultAgent,
    update,
    switchTarget,
    compact,
    archive,

    sessionKeyOf: (agentId) => store.get(agentId)?.sessionKey ?? null,
    setSessionKey: (agentId, sessionKey) => store.setSessionKey(agentId, sessionKey),
    noteTurnUsage,
    recordTaskMemory,
    memoryWindow,
    listMemory: (roomId, limit) => store.listMemory(roomId, limit),
    takeHandoff: (agentId) => {
      try {
        return store.takeHandoff(agentId)
      } catch (err) {
        console.error(`[agents] failed to read the pending handoff for ${agentId}:`, err)
        return null
      }
    },
    postSystemMessage,
  }
}

/** Re-exported so callers don't need to know the row type lives in ./store. */
export type { AgentMemberRow, AgentMemberStatus, StatusFilter }
