import { nanoid } from 'nanoid'
import { AGENT_SENDER_ID, AGENT_SENDER_NAME, BUTLER_DISPLAY_NAME } from '../../../../packages/shared/src/protocol'
import type {
  AgentEvent,
  ApprovalDecision,
  ChatMessage,
  ConflictChoice,
  ModelChoice,
  TaskPlan,
  TaskSummary,
  User,
  WorkItem,
} from '../../../../packages/shared/src/protocol'
import {
  createAgentMemberService,
  renderRoomMemory,
  type AgentMemberRow,
  type AgentMemberService,
} from '../agents'
import {
  listCapabilities,
  namesForCapabilities,
  resolveCapabilities,
  setCapabilityDatabase,
} from '../agents/capabilities'
import { config } from '../config'
import type { Db } from '../db'
import { ensureRoomWorkspace, listWorkspaceFiles, roomWorkspaceDir } from '../files'
import { createHabitStore, isHabitFresh, type HabitStore } from '../habits'
import { isKnowledgeFile, readRoomKnowledge } from '../knowledge/store'
import { captureVersionsForTask } from '../preview/versionStore'
import { estimateCostUsd } from '../providers/pricing'
import { extractSessionId, resolveTaskTarget, type RuntimeName, type TaskTarget } from '../providers/resolve'
import { createSettingsStore, type SettingsStore } from '../roles'
import { buildChatContext, commitContext, composePrompt, type PromptSections } from '../tasks/context'
import {
  createTaskScheduler,
  type TaskScheduler,
  type TurnContext,
  type TurnDisposition,
  type TurnOutcome,
} from '../tasks/scheduler'
import { createItemStreamTracker } from '../tasks/itemStream'
import { createTaskStore, type TaskStore } from '../tasks/store'
import {
  createRoomCapabilityStore,
  type CapabilityKind,
  type RoomCapabilityStore,
} from '../roomCapabilities/store'
import {
  CAPABILITY_DECLINE_COOLDOWN_MS,
  createAskCooldownStore,
  type AskCooldownStore,
} from '../skills/askCooldown'
import { pendingLockWaits, waitForLocksToClear } from '../sharedfolder/agentLocks'
import { getLock } from '../sharedfolder/locks'
import { PARTITION_DIRS } from '../sharedfolder/partitions'
import { recordTaskUsage } from '../usage/store'
import { planTask, signatureFor, targetForProvider } from './butler'
import { createClaudeRuntime } from './runtimes/claude'
import { createCodexRuntime } from './runtimes/codex'
import { createHarnessRuntime } from './runtimes/harness'
import { createOpenAiRuntime } from './runtimes/openai'
import type { AgentRuntime, RunTaskParams, RuntimeWorkItem } from './runtimes/types'

const TASK_TIMEOUT_MS = 10 * 60 * 1000

// ---------------------------------------------------------------------------
// 接活即回 — the acknowledgement a colleague says before disappearing to work
// ---------------------------------------------------------------------------
//
// A person who is handed a job says "收到，我看一下这份文档" and then goes quiet.
// An agent used to say nothing at all until it was finished, which — on a task
// that takes four minutes — reads as nobody having picked the work up.
//
// The preferred source for that sentence is the MODEL: every runtime we have can
// surface the text it writes just before its first tool call (see
// RunTaskParams.onAssistantText), and the model's own sentence is specific
// ("我看下第三节的数据"), which a template can never be. The first one is
// published as a chat message and every later one is dropped — a working
// colleague does not narrate.
//
// THE FALLBACK EXISTS BECAUSE THE MODEL IS NOT OBLIGED TO COOPERATE. Nothing in
// any wire guarantees a preamble; a model that goes straight to a tool call
// produces no text to publish, and the room would be back to silence. So a timer
// starts with the turn, and if nothing has been said by the time it fires, the
// server says the templated line itself. It costs nothing and it is a floor, not
// the intended path: whichever comes first wins, and the other is discarded.
//
// The delay is a deliberate compromise. Too short and it beats a slow first
// token, replacing a specific sentence with a generic one; too long and the room
// waits. Tasks routinely run for minutes, so erring towards letting the model
// speak for itself is the cheaper mistake. The timer is cleared when the turn
// ends, so a task that finishes quickly never emits the template at all.
const ACK_FALLBACK_MS = 20_000

/** Trims the instruction down to something that fits in a spoken sentence. */
const ACK_PROMPT_SUMMARY_CHARS = 40

/** An acknowledgement is one line, not a report; a runaway one is clipped. */
const MAX_ACK_CHARS = 300

/**
 * The server-authored acknowledgement, used only when the model produced none.
 *
 * Exported for the same reason the alert protocol is: it is product copy, and
 * product copy that is buried in a closure cannot be reviewed.
 */
export function templateAckText(prompt: string): string {
  const collapsed = prompt.replace(/\s+/g, ' ').trim()
  if (!collapsed) return '收到，我这就开始处理。'
  const summary =
    collapsed.length > ACK_PROMPT_SUMMARY_CHARS ? `${collapsed.slice(0, ACK_PROMPT_SUMMARY_CHARS)}…` : collapsed
  return `收到，我来处理：${summary}`
}

/**
 * Prepended to the first turn of every new task.
 *
 * This block is load-bearing for the shared folder's partition design. The
 * agent's cwd is the workspace ROOT and stays that way, so nothing forces
 * output into `outputs/`. Files left at the root are still CLASSIFIED as the
 * outputs partition (see ../sharedfolder/partitions.ts), so the room's folder
 * view is correct either way — but an agent that follows this convention makes
 * the layout physically true as well, which is how the directory tidies itself
 * without anyone relocating files behind a running agent's back. The rationale
 * for not moving them is in ../sharedfolder/migrate.ts.
 *
 * It costs ~120 input tokens per new task, which buys a shared folder people
 * can navigate. Later turns of a thread don't re-send it — the session holds it.
 */
const SHARED_FOLDER_CONVENTION = [
  '【共享文件夹约定】这个工作目录是整个群共享的，按来源分成三个子目录：',
  `- \`${PARTITION_DIRS.uploads}/\`：群成员上传的素材，供你阅读参考；除非明确要求，不要改写这里的文件。`,
  `- \`${PARTITION_DIRS.outputs}/\`：你产出的文件请写在这里。`,
  `- \`${PARTITION_DIRS.archive}/\`：成员手动归档的定稿，不要改动。`,
  '直接写在根目录也能被正常收录，但优先写进 `outputs/`，群成员更容易找到。',
  '根目录的 `CREWMIND.md` 是团队知识文档，属于长期规范，不要当作本次任务的产物去改写。',
].join('\n')

// ---------------------------------------------------------------------------
// 举手与主动提醒 — the two markers an agent may put in its final reply
// ---------------------------------------------------------------------------
//
// The product decision this implements: an agent that judges it cannot do a job
// well does NOT go looking for another agent and does NOT create one. It RAISES
// ITS HAND — reports the difficulty and offers the human a one-click way out.
// That keeps every escalation in front of a person, which is the same reason
// there is no agent-to-agent relay (see the long note in the protocol).
//
// The escape hatches are a CLOSED SET on purpose. "什么都可以建议" produces
// suggestions nobody can act on; four fixed options can each be a button.
export const AGENT_ALERT_SUGGESTIONS = [
  '换更强的模型',
  '拆成两步，先出中间结果',
  '压缩记忆后重试',
  '缺少某项能力',
] as const

/**
 * The instruction block that teaches an agent the two markers.
 *
 * Injected on a FRESH session only, next to {@link SHARED_FOLDER_CONVENTION} —
 * a resumed session already holds it, and re-sending it every task would be
 * pure cost. Exported so `tasks/context.ts` can adopt it as a prompt section
 * later; today it is prepended here, which needs no change to that file.
 */
export const AGENT_ALERT_PROTOCOL = [
  '【遇到困难时怎么说】如果你判断这件事你做不好，不要硬着头皮编，也不要去找别的同事或新建同事——举手告诉群里的人。',
  '在你最终回复的正文里，单独起一行写：',
  '[[CREWMIND:BLOCKED]] 一句话说明卡在哪里 | 你的建议',
  `建议只能从这四个里挑一个：${AGENT_ALERT_SUGGESTIONS.join(' / ')}。`,
  '',
  '【顺手发现的问题】如果你在干活时发现了跟本次任务无关、但群里应该知道的事（数据对不上、和团队规范冲突、材料自相矛盾等），单独起一行写：',
  '[[CREWMIND:NOTE]] 你发现的问题',
  '',
  '这两个标记都可以不写、也可以写多条。系统会把它们摘出来单独展示给群成员，所以标记那一行不用再在正文里重复解释一遍。',
].join('\n')

/** One parsed marker, ready to become an `agent_alert` event. */
export interface ParsedAgentAlert {
  severity: 'info' | 'warning'
  message: string
}

export interface AlertScanResult {
  /** The reply with every marker line removed — what the room actually sees. */
  text: string
  alerts: ParsedAgentAlert[]
}

/** Runaway output must not turn into a hundred cards in the timeline. */
const MAX_ALERTS_PER_TURN = 10
const MAX_ALERT_CHARS = 500

// Tolerant on purpose: whitespace anywhere inside the brackets, either case,
// and any amount of trailing text on the line. Anything that does NOT match —
// a marker with no closing brackets, a marker split across lines, a typo in the
// keyword — simply is not a marker, so the text passes through untouched and the
// task still succeeds. Nothing in this file may fail a task over a marker.
const ALERT_PATTERN = /\[\[\s*CREWMIND\s*:\s*(BLOCKED|NOTE)\s*\]\][ \t]*([^\n]*)/gi

function clampAlertMessage(text: string): string {
  const collapsed = text.replace(/\s+/g, ' ').trim()
  return collapsed.length > MAX_ALERT_CHARS ? `${collapsed.slice(0, MAX_ALERT_CHARS)}…` : collapsed
}

/**
 * Pulls `[[CREWMIND:BLOCKED]]` / `[[CREWMIND:NOTE]]` markers out of an agent's
 * final reply and strips them from the text.
 *
 * Stripping is not cosmetic: the marker is a machine channel, and leaving it in
 * the transcript would show the room a piece of protocol instead of a sentence.
 *
 * Pure and total — it never throws, and text with no markers comes back
 * byte-identical apart from the returned object.
 */
export function parseAgentAlerts(raw: string): AlertScanResult {
  if (typeof raw !== 'string' || raw.length === 0) return { text: raw ?? '', alerts: [] }
  if (!raw.includes('[[')) return { text: raw, alerts: [] }

  const alerts: ParsedAgentAlert[] = []

  const stripped = raw.replace(ALERT_PATTERN, (_match, kindRaw: string, restRaw: string) => {
    if (alerts.length >= MAX_ALERTS_PER_TURN) return ''
    const kind = String(kindRaw).toUpperCase()
    const rest = String(restRaw ?? '')

    if (kind === 'NOTE') {
      const message = clampAlertMessage(rest)
      // A NOTE with nothing after it carries no information; drop the marker
      // rather than push an empty card into the room.
      if (message) alerts.push({ severity: 'info', message })
      return ''
    }

    // BLOCKED: `原因 | 建议`. A missing separator, a missing suggestion or a
    // missing reason are all tolerated — a hand raised badly is still a hand
    // raised, and swallowing it would hide the one thing worth surfacing.
    const separator = rest.indexOf('|')
    const reason = clampAlertMessage(separator === -1 ? rest : rest.slice(0, separator))
    const suggestion = clampAlertMessage(separator === -1 ? '' : rest.slice(separator + 1))

    const message = reason
      ? suggestion
        ? `${reason}（建议：${suggestion}）`
        : reason
      : suggestion
        ? `这件事做不好（建议：${suggestion}）`
        : '这位同事表示这件事做不好，但没有说明原因。'
    alerts.push({ severity: 'warning', message: clampAlertMessage(message) })
    return ''
  })

  if (alerts.length === 0) return { text: raw, alerts: [] }

  // Removing a whole line leaves its blank line behind; collapse runs of them so
  // the reply doesn't gain a hole where the marker used to be.
  const text = stripped
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

  // A reply that was ONLY a marker would otherwise be published as an empty
  // message. Fall back to the alert text so the room still sees something.
  return { text: text || (alerts[0]?.message ?? ''), alerts }
}

// Runtimes are module-level singletons rather than per-task instances: the
// OpenAI runtime keeps its conversation histories in instance state, so a
// fresh instance per task would break session continuity.
const runtimes: Record<RuntimeName, AgentRuntime> = {
  claude: createClaudeRuntime(),
  codex: createCodexRuntime(),
  openai: createOpenAiRuntime(),
  // Only ever selected when CREWMIND_HARNESS is on (providers/resolve.ts).
  // Constructing it is free — it spawns nothing until a task actually runs.
  harness: createHarnessRuntime(),
}

export interface AgentManagerDeps {
  db: Db
  workspacesDir: string
  /**
   * The room's hired colleagues.
   *
   * PASS THIS. It should be constructed once in index.ts and handed to both
   * this manager and routes/agents.ts, so hiring over REST and hiring via an
   * `@agent` mention share one instance — and with it the in-memory
   * "already warned about a full context" bookkeeping.
   *
   * Optional only so index.ts (owned by another workstream) keeps compiling
   * before it is wired. When omitted the manager builds its own instance from
   * the same database and broadcast callbacks: fully functional, since every
   * piece of state that matters lives in SQLite, but a second instance would
   * re-warn about a context that the first one already reported.
   */
  agents?: AgentMemberService
  broadcastEvent: (roomId: string, event: AgentEvent) => void
  broadcastMessage: (roomId: string, message: ChatMessage) => void
  /** Pushes a single changed task to the room. Optional so index.ts can wire it later. */
  broadcastTaskUpdate?: (task: TaskSummary) => void
  /**
   * Sends an `item_delta` frame — WS-only, never persisted (see protocol.ts,
   * "Work items & approvals"). Optional so index.ts can wire it once WsHub
   * grows the method; a manager built without it simply never streams deltas
   * (item_started/item_completed still work — they ride `broadcastEvent`).
   */
  broadcastItemDelta?: (roomId: string, taskId: string, itemId: string, delta: string) => void
  /** Overrides for tests; production reads config.ts. Server-wide, not per room. */
  maxParallelTasks?: number
  chatContextMessages?: number
  conflictTimeoutMs?: number
  /**
   * Overrides `config.capabilityPromptTimeoutMs` — how long a
   * `capability_prompt` waits for the asked user before defaulting to declined.
   */
  capabilityPromptTimeoutMs?: number
  /**
   * Overrides the 24h re-ask cooldown after a declined/expired
   * `capability_prompt`. TESTS ONLY in practice.
   */
  capabilityCooldownMs?: number
  /** Overrides `config.injectKnowledge` (CREWMIND_INJECT_KNOWLEDGE). */
  injectKnowledge?: boolean
  /** Overrides `config.habitTtlMs`. 0 = habits never go stale. */
  habitTtlMs?: number
  /**
   * Overrides `config.agentReuseMaxContext` — how full a colleague's context may
   * be and still be given new work instead of hiring somebody.
   */
  agentReuseMaxContext?: number
  /**
   * Replaces one or more runtimes. TESTS ONLY — it exists so the prompt
   * assembly and output-scanning paths can be exercised end to end without
   * spending money on a real model. Production leaves it unset.
   */
  runtimeOverrides?: Partial<Record<RuntimeName, AgentRuntime>>
}

export interface AgentManager {
  /**
   * `@agent` — IDENTICAL to {@link startViaButler}.
   *
   * There is one dispatch path now. Users always talk to the butler; the butler
   * arranges everything. `@agent` and `@butler` are two spellings of the same
   * request, kept apart only because both words are in the frozen protocol and
   * people already type both. The only way to bypass the butler is to name a
   * colleague: `@<name>` (see {@link startTaskForAgent}).
   *
   * Fire-and-forget: planning is async and the caller (a websocket frame
   * handler) has nothing to await on.
   */
  startTask(roomId: string, prompt: string, requestedBy: User, triggerMessageId?: string): void
  /**
   * Direct dispatch to a named colleague — `@<agent name>` resolved in the hub,
   * or an explicit `agentMemberId` from the UI. Returns false when the agent is
   * unknown, archived or belongs to another room, so the sender can be told.
   */
  startTaskForAgent(
    roomId: string,
    agentMemberId: string,
    prompt: string,
    requestedBy: User,
    triggerMessageId?: string,
  ): boolean
  /**
   * The one dispatch path: look the request up in the room's routing habits,
   * derive a `TaskPlan` when nothing matches, then REUSE an on-duty colleague
   * that already runs that plan's model — hiring one only when none fits. The
   * butler never does the work itself; it is a dispatcher.
   *
   * The `butler_plan` card and the task it plans share a taskId so the client
   * can render the assignment above the task.
   */
  startViaButler(roomId: string, prompt: string, requestedBy: User, triggerMessageId?: string): void
  /**
   * A standing instruction firing on a timer (see ../schedules/**).
   *
   * IDENTICAL to {@link startViaButler} except that it returns the task id
   * synchronously, so the schedule row can record `lastTaskId` and the UI can
   * link a schedule to the run it produced. That identity is the feature: a
   * schedule is not an agent and not a role, it is a person's instruction
   * arriving without the person, and everything downstream must not be able to
   * tell the difference.
   *
   * Returns null only when the room is gone or archived.
   */
  startScheduledTask(roomId: string, prompt: string, requestedBy: User): string | null
  /**
   * Stops every live task in a room and returns how many were stopped. Used when
   * a room is archived — leaving agents working inside a room nobody can open
   * would burn budget on output no one will ever read.
   */
  cancelRoomTasks(roomId: string, by: User): number
  /**
   * Routes a message carrying `threadId` into that task's agent. If the task is
   * currently running this opens a `conflict_prompt` instead of dispatching.
   */
  sendToThread(roomId: string, taskId: string, prompt: string, requestedBy: User): boolean
  cancelTask(roomId: string, taskId: string, by: User): boolean
  resolveConflict(promptId: string, choice: ConflictChoice, by: User): boolean
  /**
   * Answers an `approval_prompt`. Only `askedOfId` may resolve it (checked
   * against the stored row, not the event — the row is the idempotency
   * guard). Returns false when the approval is unknown, already resolved, or
   * the caller is not the asked user — the ws layer turns that into the
   * generic `error` frame documented on `resolve_approval` so the reply never
   * leaks which case it was.
   */
  resolveApproval(approvalId: string, decision: ApprovalDecision, by: User): boolean
  /**
   * Answers a `capability_prompt` (管家询问式能力加载). Only the user the
   * question was addressed to (`askedOfId`) may answer; anybody else gets
   * `false` and the prompt stays open. Accepting enables the pack for the whole
   * room and attaches it to the asking task if that task has not started yet;
   * declining starts the 24h re-ask cooldown. Returns false when the prompt is
   * unknown, already settled, or the caller is not the asked user.
   */
  resolveCapability(promptId: string, accept: boolean, by: User): boolean
  listRoomTasks(roomId: string): TaskSummary[]
  /** Active colleagues in a room. The hub uses this to resolve `@<name>`. */
  listActiveAgents(roomId: string): { id: string; name: string }[]
  /** Records that a chat message belongs to a task thread (keeps it out of injected context). */
  noteThreadMessage(message: ChatMessage, taskId: string): void

  // --- legacy aliases -----------------------------------------------------
  /** @deprecated use {@link startTask}. */
  enqueue(roomId: string, prompt: string, requestedBy: User): void
  /** @deprecated use {@link startViaButler}. */
  enqueueViaButler(roomId: string, prompt: string, requestedBy: User): void
}

/**
 * Owns the scheduler and everything an agent turn needs around it: which
 * colleague runs it, that colleague's provider and session, prompt assembly,
 * result events, usage accounting, room memory and workspace output scanning.
 *
 * The scheduling STATE MACHINE lives in ../tasks/scheduler.ts and knows nothing
 * about runtimes or SQLite; this module is the part that actually spends money.
 */
export function createAgentManager(deps: AgentManagerDeps): AgentManager {
  const { db, workspacesDir, broadcastEvent, broadcastMessage } = deps
  const agents: AgentMemberService =
    deps.agents ?? createAgentMemberService({ db, broadcastEvent, broadcastMessage })
  const chatContextMessages = deps.chatContextMessages ?? config.chatContextMessages
  const injectKnowledge = deps.injectKnowledge ?? config.injectKnowledge
  const habitTtlMs = deps.habitTtlMs ?? config.habitTtlMs
  const agentReuseMaxContext = deps.agentReuseMaxContext ?? config.agentReuseMaxContext

  // The single global 「工作准则」 that replaced the four role prompts, and the
  // room's remembered routing decisions. Both are self-contained tables created
  // lazily by their stores (see ../roles/principles.ts, ../habits/store.ts).
  const settings: SettingsStore = createSettingsStore(db.sqlite)
  const habits: HabitStore = createHabitStore(db.sqlite)

  // The skills registry (../skills/**, another workstream) is store-based, so it
  // needs the SQLite handle. Handed over here rather than threaded through every
  // butler call because it is process-wide, exactly like the registry itself.
  setCapabilityDatabase(db.sqlite)

  // Which packs each ROOM has switched on. ONE table shared with the REST
  // 群设置 path (roomCapabilities/store.ts owns it; an accepted
  // capability_prompt writes through the same store), plus the prompt flow's
  // own don't-re-ask cooldown (skills/askCooldown.ts).
  const roomCaps: RoomCapabilityStore = createRoomCapabilityStore(db.sqlite)
  const askCooldowns: AskCooldownStore = createAskCooldownStore(db.sqlite)
  const capabilityPromptTimeoutMs = deps.capabilityPromptTimeoutMs ?? config.capabilityPromptTimeoutMs
  const capabilityCooldownMs = deps.capabilityCooldownMs ?? CAPABILITY_DECLINE_COOLDOWN_MS

  /**
   * Workspace paths each running task actually wrote, so output can be
   * attributed to the right task when several share the workspace. Cleared
   * when the task's outputs are scanned.
   */
  const writtenByTask = new Map<string, Set<string>>()

  const store: TaskStore = createTaskStore(db.sqlite)
  // Nothing that claimed to be running or queued survived the restart that got
  // us here; close those rows out before any client can ask for them.
  store.sweepStale()
  {
    // One-time cleanup of the pre-agent-member design: sessions used to be
    // per-task and are now per-agent. Those ids are unreachable — the tasks
    // that owned them are finished and nothing will resume them — so they are
    // dropped rather than migrated. Nothing is lost that could have been kept:
    // there is no honest way to decide which retired task's conversation should
    // become which colleague's memory.
    const discarded = store.discardLegacySessions()
    if (discarded > 0) {
      console.log(
        `[agent] discarded ${discarded} legacy per-task session id(s); sessions now belong to agent members ` +
          `(agent_members.session_key). Existing task history and events are untouched.`,
      )
    }
  }

  // Which (runtime, provider, model) each live task runs on. Resolved once at
  // dispatch so every turn of a thread — including merge/replace re-runs —
  // stays on the same vendor and session namespace even if the room's model
  // selection changes mid-flight.
  const targets = new Map<string, TaskTarget>()

  // The plan each live task runs under (skills, MCP servers, effort). Resolved
  // once at dispatch and held for the thread's whole life, exactly like
  // `targets`: the capabilities were attached to turn 1, so later turns of the
  // same thread must not silently gain or lose tools because a habit changed
  // mid-flight.
  const taskPlans = new Map<string, TaskPlan>()

  function emit(roomId: string, event: AgentEvent) {
    try {
      db.insertAgentEvent(event)
    } catch (err) {
      console.error(`[agent] failed to persist event in room ${roomId}:`, err)
    }
    broadcastEvent(roomId, event)
  }

  // --- item stream (路线 1 · 工作台 harness 对齐, 2026-08-21) ----------------
  //
  // See protocol.ts "Work items & approvals" for the vocabulary and the
  // ordering contract this enforces. `emitItemStarted`/`emitItemCompleted` are
  // persisted AgentEvents (same emit() path as everything else); `emitItemDelta`
  // is WS-only and gated on the item actually being open — an out-of-order
  // delta is dropped with a warning rather than forwarded or persisted, which
  // is the whole point of `itemStream` (see tasks/itemStream.ts for why this
  // matters even though nothing streaming exists yet).
  const itemStream = createItemStreamTracker()

  /**
   * Runtimes that can inject into a RUNNING turn, keyed by task. Registered at
   * the start of a turn and dropped when it settles, so presence here means
   * "this task is running on something that can steer natively right now".
   * Only the harness runtime ever registers (see runtimes/types.ts).
   */
  const nativeSteer = new Map<string, (text: string) => boolean>()

  /**
   * Tasks whose runtime reports its OWN items. For those, `onToolUse` must not
   * ALSO synthesize a `kind: 'tool'` item — the harness already emitted a
   * `command`/`patch` item for the same action, and two rows for one command is
   * exactly the kind of duplicate the workbench timeline cannot explain to a
   * human. The `tool_use` EVENT still fires either way: group-room task cards
   * and file-contention detection are built on it.
   */
  const runtimeReportsItems = new Set<string>()

  /** Adds the ids a runtime is not allowed to know to a reported item. */
  function stampItem(ctx: TurnContext, item: RuntimeWorkItem): WorkItem {
    return { ...item, taskId: ctx.taskId, roomId: ctx.roomId }
  }

  function emitItemStarted(roomId: string, taskId: string, item: WorkItem) {
    itemStream.open(taskId, item.itemId)
    emit(roomId, { type: 'item_started', taskId, roomId, item, createdAt: item.createdAt })
  }

  function emitItemCompleted(roomId: string, taskId: string, item: WorkItem) {
    if (!itemStream.isOpen(taskId, item.itemId)) {
      console.warn(
        `[agent] item_completed for item ${item.itemId} (task ${taskId}) had no matching ` +
          'item_started — emitting anyway since it carries the item\'s final state, but this ' +
          'indicates a runtime bug (an item must always be started before it completes).',
      )
    }
    itemStream.close(taskId, item.itemId)
    emit(roomId, { type: 'item_completed', taskId, roomId, item, createdAt: item.completedAt ?? Date.now() })
  }

  function emitItemDelta(roomId: string, taskId: string, itemId: string, delta: string) {
    if (!itemStream.isOpen(taskId, itemId)) {
      console.warn(
        `[agent] dropping out-of-order item_delta for item ${itemId} (task ${taskId}): ` +
          'no active item_started for it. See tasks/itemStream.ts.',
      )
      return
    }
    deps.broadcastItemDelta?.(roomId, taskId, itemId, delta)
  }

  // --- approvals (路线 1 · 工作台) -------------------------------------------
  //
  // `requestApproval` is what a runtime calls (via RunTaskParams.onApprovalRequest,
  // see runtimes/types.ts) to gate something behind a human decision. NO
  // runtime does this yet (2026-08-21) — this is the seam a future harness
  // bridge hangs off of; today it is exercised only by test fakes. No timeout,
  // no auto-accept: the returned promise resolves only when `resolveApproval`
  // is called for this id, or when the owning task is cancelled (which force-
  // resolves every pending approval to 'reject', resolvedBy null).
  const pendingApprovals = new Map<string, { taskId: string; resolve: (decision: ApprovalDecision) => void }>()
  /** Which pending approvalIds belong to a task, so cancelTask can void them all. */
  const approvalsByTask = new Map<string, Set<string>>()

  function requestApproval(
    roomId: string,
    taskId: string,
    requestedBy: User,
    action: 'command' | 'patch' | 'network',
    summary: string,
    detail?: string,
  ): Promise<ApprovalDecision> {
    const room = db.getRoomById(roomId)
    // workbench: the session owner (its one human member) is asked. Group
    // room: the task's own requester — see the note on `approval_prompt` in
    // the protocol.
    const askedOfId =
      room?.kind === 'workbench' && room.memberIds.length > 0 ? room.memberIds[0]! : requestedBy.id
    const approvalId = nanoid()
    const createdAt = Date.now()
    try {
      db.insertApproval({ approvalId, taskId, roomId, askedOfId, action, summary, detail, createdAt })
    } catch (err) {
      console.error(`[agent] failed to persist approval request for task ${taskId}:`, err)
    }
    emit(roomId, { type: 'approval_prompt', approvalId, taskId, roomId, askedOfId, action, summary, detail, createdAt })
    let set = approvalsByTask.get(taskId)
    if (!set) {
      set = new Set()
      approvalsByTask.set(taskId, set)
    }
    set.add(approvalId)
    return new Promise<ApprovalDecision>((resolve) => {
      pendingApprovals.set(approvalId, { taskId, resolve })
    })
  }

  function resolveApproval(approvalId: string, decision: ApprovalDecision, by: User): boolean {
    const row = db.getApproval(approvalId)
    if (!row || row.decision !== null) return false
    // Only the asked user may resolve it.
    if (row.askedOfId !== by.id) return false
    const resolvedAt = Date.now()
    if (!db.resolveApproval(approvalId, decision, by.name, resolvedAt)) return false
    emit(row.roomId, {
      type: 'approval_resolved',
      approvalId,
      taskId: row.taskId,
      roomId: row.roomId,
      decision,
      resolvedBy: by.name,
      createdAt: resolvedAt,
    })
    approvalsByTask.get(row.taskId)?.delete(approvalId)
    const pending = pendingApprovals.get(approvalId)
    pendingApprovals.delete(approvalId)
    pending?.resolve(decision)
    return true
  }

  /** Voids every still-pending approval of a cancelled task: decision 'reject', resolvedBy null. */
  function cancelPendingApprovalsForTask(taskId: string) {
    const set = approvalsByTask.get(taskId)
    approvalsByTask.delete(taskId)
    if (!set || set.size === 0) return
    for (const approvalId of set) {
      const row = db.getApproval(approvalId)
      if (!row || row.decision !== null) continue
      const resolvedAt = Date.now()
      if (!db.resolveApproval(approvalId, 'reject', null, resolvedAt)) continue
      emit(row.roomId, {
        type: 'approval_resolved',
        approvalId,
        taskId,
        roomId: row.roomId,
        decision: 'reject',
        resolvedBy: null,
        createdAt: resolvedAt,
      })
      const pending = pendingApprovals.get(approvalId)
      pendingApprovals.delete(approvalId)
      pending?.resolve('reject')
    }
  }

  function postSystemMessage(roomId: string, text: string, threadId?: string) {
    const message: ChatMessage = {
      id: nanoid(),
      roomId,
      kind: 'system',
      senderId: AGENT_SENDER_ID,
      senderName: AGENT_SENDER_NAME,
      text,
      createdAt: Date.now(),
      ...(threadId ? { taskId: threadId, threadId } : {}),
    }
    try {
      db.insertMessage(message)
      if (threadId) store.markThreadMessage(message.id, threadId, roomId, message.createdAt)
    } catch (err) {
      console.error(`[agent] failed to persist system message in room ${roomId}:`, err)
    }
    broadcastMessage(roomId, message)
  }

  // --- 接活即回 -------------------------------------------------------------

  /**
   * The acknowledgement each live task has already published, so a duplicate can
   * be recognised. Only ever holds an entry between a turn starting and its
   * result being published; `publishTurn` clears it.
   */
  const ackTextByTask = new Map<string, string>()

  /**
   * Posts the "收到…" line into the room's MAIN flow.
   *
   * Note what it is not: it carries no `threadId`, so it renders as an ordinary
   * chat bubble from the colleague rather than being folded inside the task card
   * (which is collapsible, and collapsed is exactly where an acknowledgement is
   * useless — see apps/web/src/utils/timeline.ts for that grouping rule). The
   * task id still rides along for attribution.
   *
   * It IS registered as a thread message in the task store, though, which is a
   * different mechanism with a different job: it keeps the line out of the chat
   * background injected into later tasks (../tasks/context.ts filters on exactly
   * that set). An agent saying "收到" is not context anybody needs to re-read.
   */
  function publishAck(ctx: TurnContext, rawText: string): void {
    if (ackTextByTask.has(ctx.taskId)) return

    // A preamble should never carry the alert markers, but it is the same text
    // channel the final reply uses, so it is scrubbed the same way; the alerts
    // themselves are dropped rather than published twice (the final reply is
    // where a raised hand belongs).
    let text = rawText
    try {
      text = parseAgentAlerts(rawText).text
    } catch {
      // The parser is total; if it somehow throws, the raw text is still fine.
    }
    text = text.replace(/\s+/g, ' ').trim()
    if (!text) return
    if (text.length > MAX_ACK_CHARS) text = `${text.slice(0, MAX_ACK_CHARS)}…`

    ackTextByTask.set(ctx.taskId, text)

    const message: ChatMessage = {
      id: nanoid(),
      roomId: ctx.roomId,
      kind: 'agent',
      senderId: AGENT_SENDER_ID,
      senderName: ctx.agentName ?? AGENT_SENDER_NAME,
      ...(ctx.agentMemberId ? { agentMemberId: ctx.agentMemberId } : {}),
      text,
      createdAt: Date.now(),
      taskId: ctx.taskId,
    }
    try {
      db.insertMessage(message)
      store.markThreadMessage(message.id, ctx.taskId, ctx.roomId, message.createdAt)
    } catch (err) {
      // An acknowledgement is a courtesy; failing to store it must not fail the
      // task that is already running.
      console.error(`[agent] failed to persist the acknowledgement for task ${ctx.taskId}:`, err)
    }
    broadcastMessage(ctx.roomId, message)
  }

  // --- editor locks: yielding to a human -----------------------------------

  /**
   * Waits, before the turn starts, for any locked file the instruction names.
   *
   * This is best effort and its limits are spelled out in
   * ../sharedfolder/agentLocks.ts — read that before relying on it. In short:
   * it matches locked filenames against the instruction text, so it catches
   * "把 方案.docx 改一下" and misses everything that doesn't name the file. The
   * wait is bounded; when the budget runs out the task runs anyway, because a
   * forgotten browser tab must not be able to stall a room forever.
   */
  async function waitForHumanEditors(ctx: TurnContext): Promise<void> {
    const budgetMs = config.fileLockWaitMs
    if (budgetMs <= 0) return

    let pending: ReturnType<typeof pendingLockWaits>
    try {
      pending = pendingLockWaits(db, ctx.roomId, ctx.runPrompt)
    } catch (err) {
      // Never let lock bookkeeping stop a task from running.
      console.error(`[agent] failed to check editor locks for task ${ctx.taskId}:`, err)
      return
    }
    if (pending.length === 0) return

    for (const { relPath, lock } of pending) {
      emit(ctx.roomId, {
        type: 'file_lock_wait',
        taskId: ctx.taskId,
        roomId: ctx.roomId,
        relPath,
        heldBy: lock.userName,
        createdAt: Date.now(),
      })
    }

    const outcomes = await waitForLocksToClear({
      db,
      roomId: ctx.roomId,
      relPaths: pending.map((p) => p.relPath),
      timeoutMs: budgetMs,
      signal: ctx.signal,
    })

    for (const { relPath, proceeded } of outcomes) {
      emit(ctx.roomId, {
        type: 'file_lock_resolved',
        taskId: ctx.taskId,
        roomId: ctx.roomId,
        relPath,
        proceeded,
        createdAt: Date.now(),
      })
    }
  }

  /** `${taskId}\u0000${relPath}` pairs already warned about, so one loop doesn't spam the room. */
  const lockClashesReported = new Set<string>()

  /**
   * Fires when a task is reported to have written a file a human has open.
   *
   * This is a NOTIFICATION, not an intervention, and the event name overstates
   * it slightly: by the time a runtime reports the write through `onToolUse`,
   * the bytes are already on disk. There is no hook that runs earlier and no
   * runtime that accepts a veto, so nothing here can prevent the overwrite.
   *
   * What makes it recoverable is the version store, not this function: the
   * human's editor saves through the OnlyOffice callback, which snapshots
   * their version before an agent can get to it.
   */
  function noteWriteToLockedFile(ctx: TurnContext, relPath: string) {
    const key = `${ctx.taskId}\u0000${relPath}`
    if (lockClashesReported.has(key)) return
    let lock
    try {
      lock = getLock(db, ctx.roomId, relPath)
    } catch (err) {
      console.error(`[agent] failed to read editor lock for ${relPath}:`, err)
      return
    }
    if (!lock) return
    lockClashesReported.add(key)
    emit(ctx.roomId, {
      type: 'file_lock_wait',
      taskId: ctx.taskId,
      roomId: ctx.roomId,
      relPath,
      heldBy: lock.userName,
      createdAt: Date.now(),
    })
  }

  // --- the runner: one agent turn ------------------------------------------

  async function runTurn(ctx: TurnContext): Promise<TurnOutcome> {
    const room = db.getRoomById(ctx.roomId)
    if (!room) return { ok: false, error: `Room ${ctx.roomId} not found` }

    const target = targets.get(ctx.taskId) ?? resolveTaskTarget(db, room)
    targets.set(ctx.taskId, target)

    ensureRoomWorkspace(workspacesDir, ctx.roomId)
    const workspaceDir = roomWorkspaceDir(workspacesDir, ctx.roomId)
    const runtime = deps.runtimeOverrides?.[target.runtimeName] ?? runtimes[target.runtimeName]

    // Per-AGENT session. This is the single most consequential line in the
    // file: every task assigned to a colleague resumes that colleague's one
    // conversation, which is what gives an agent continuous memory instead of
    // amnesia between tasks. It is also why one agent runs one task at a time —
    // two concurrent turns cannot share a session.
    //
    // The stored value keeps the `<runtime>:<provider>:` namespacing from
    // providers/resolve.ts, so an agent whose provider changed starts fresh
    // rather than trying to resume an id the new vendor never issued.
    const prefix = target.sessionKeyPrefix
    const agentMemberId = ctx.agentMemberId
    const storedSession = agentMemberId ? agents.sessionKeyOf(agentMemberId) : null
    const sessionId = extractSessionId(storedSession, prefix)

    // A task can be cancelled between admission and here.
    if (ctx.signal.aborted) return { ok: false, error: 'Task aborted' }

    // People win over agents: if a human has one of the files this instruction
    // names open in the editor, hold off until they're done (bounded).
    await waitForHumanEditors(ctx)
    if (ctx.signal.aborted) return { ok: false, error: 'Task aborted' }

    // Whatever the previous turn of this thread said is history; this turn owes
    // the room its own acknowledgement.
    ackTextByTask.delete(ctx.taskId)
    const ackFallback = setTimeout(() => publishAck(ctx, templateAckText(ctx.prompt)), ACK_FALLBACK_MS)
    // A pending timer must never hold the process open on shutdown.
    ackFallback.unref?.()

    let timedOut = false
    const abortController = new AbortController()
    const forwardAbort = () => abortController.abort()
    ctx.signal.addEventListener('abort', forwardAbort, { once: true })
    const timeoutHandle = setTimeout(() => {
      timedOut = true
      abortController.abort()
    }, TASK_TIMEOUT_MS)

    // The butler's plan for this task, carried as OPTIONAL extra fields on the
    // runtime params rather than required ones: agent/runtimes/** is owned by
    // another workstream, so the fields are typed here and ignored until a
    // runtime reads them. `skillIds` / `mcpServerIds` are the ids the skills
    // registry issued; `effort` is the reasoning knob where a provider has one.
    //
    // The tool ALLOW-LIST that used to ride here came from the agent's role and
    // is gone with roles. Narrowing tools per task is now the skills/MCP
    // mechanism's job: attach what the task needs rather than forbidding what it
    // doesn't.
    const plan = taskPlans.get(ctx.taskId)
    const runParams: RunTaskParams & {
      skillIds?: string[]
      mcpServerIds?: string[]
      effort?: 'low' | 'medium' | 'high'
    } = {
      prompt: ctx.runPrompt,
      workspaceDir,
      sessionId,
      provider: target.provider,
      abortSignal: abortController.signal,
      onSessionId: (id) => {
        if (!agentMemberId) return
        try {
          agents.setSessionKey(agentMemberId, `${prefix}${id}`)
        } catch (err) {
          console.error(`[agent] failed to persist session for agent ${agentMemberId}:`, err)
        }
      },
      // The model's own 「收到」 sentence, when it writes one. Only the first is
      // published (publishAck is idempotent per task) — the room wants a
      // colleague who acknowledges and then works, not one who narrates.
      onAssistantText: (text) => publishAck(ctx, text),
      onToolUse: (tool, summary, meta) => {
        // The existing, protocol-compatible event — kept exactly as before
        // (protocol.ts: "tool_use 事件继续兼容"). Group-room task cards fold
        // this into the collapsed 「过程」章; nothing about it changes here.
        emit(ctx.roomId, {
          type: 'tool_use',
          taskId: ctx.taskId,
          roomId: ctx.roomId,
          tool,
          summary,
          createdAt: Date.now(),
        })
        // 路线 1 · item 流 (2026-08-21): the SAME report, additionally shaped
        // as a WorkItem so a workbench session can render it in the process
        // timeline. None of the three runtimes report a tool call until it has
        // already finished, so there is no real "in progress" moment to show —
        // started and completed fire back to back with the same itemId rather
        // than fabricating a gap that doesn't exist. Only `kind: 'tool'` is
        // populated: command/patch/reasoning granularity is what a real
        // harness bridge would add (see runtimes/types.ts onApprovalRequest
        // for the matching note on approvals), not something to fake here.
        if (!runtimeReportsItems.has(ctx.taskId)) {
          const itemId = nanoid()
          const itemAt = Date.now()
          const item: WorkItem = {
            itemId,
            taskId: ctx.taskId,
            roomId: ctx.roomId,
            kind: 'tool',
            summary,
            toolName: tool,
            createdAt: itemAt,
            completedAt: itemAt,
            ok: true,
          }
          emitItemStarted(ctx.roomId, ctx.taskId, item)
          emitItemCompleted(ctx.roomId, ctx.taskId, item)
        }
        if (meta?.filePath) {
          const relPath = normalizeRelPath(meta.filePath, workspaceDir)
          scheduler.noteFileTouch(ctx.roomId, ctx.taskId, relPath)
          let own = writtenByTask.get(ctx.taskId)
          if (!own) {
            own = new Set()
            writtenByTask.set(ctx.taskId, own)
          }
          own.add(relPath)
          noteWriteToLockedFile(ctx, relPath)
        }
      },
      onApprovalRequest: (action, summary, detail) =>
        requestApproval(ctx.roomId, ctx.taskId, ctx.requestedBy, action, summary, detail),
      // 路线 1 · item 流, harness 线 (B1, 2026-08-21): a runtime that can see
      // real granularity reports it here instead of through onToolUse. The
      // manager stamps the ids it owns and puts the item through the SAME
      // ordering guard everything else goes through (tasks/itemStream.ts), so
      // a runtime that violates started->delta->completed loses its deltas
      // rather than corrupting the room's timeline.
      onItemStarted: (item) => {
        runtimeReportsItems.add(ctx.taskId)
        emitItemStarted(ctx.roomId, ctx.taskId, stampItem(ctx, item))
      },
      onItemCompleted: (item) =>
        emitItemCompleted(ctx.roomId, ctx.taskId, stampItem(ctx, item)),
      onItemDelta: (itemId, delta) => emitItemDelta(ctx.roomId, ctx.taskId, itemId, delta),
      // Native mid-turn steering, when the runtime has it. Held only for as
      // long as this turn runs — see `nativeSteer`.
      registerSteer: (steer) => {
        nativeSteer.set(ctx.taskId, steer)
      },
    }
    if (plan) {
      // The runtimes take resolved objects (a skill's on-disk path, an MCP
      // server's command and env), not the ids the plan carries — resolve here,
      // at the seam between the two. Ids are kept alongside for diagnostics.
      if (plan.skillIds.length > 0) runParams.skillIds = [...plan.skillIds]
      if (plan.mcpServerIds.length > 0) runParams.mcpServerIds = [...plan.mcpServerIds]
      if (plan.effort) runParams.effort = plan.effort
      if (plan.skillIds.length > 0 || plan.mcpServerIds.length > 0) {
        const resolved = await resolveCapabilities(plan.skillIds, plan.mcpServerIds)
        if (resolved.skills.length > 0) runParams.skills = resolved.skills as RunTaskParams['skills']
        if (resolved.mcpServers.length > 0) {
          runParams.mcpServers = resolved.mcpServers as RunTaskParams['mcpServers']
        }
      }
    }

    try {
      const result = await runtime.runTask(runParams)

      if (result.ok) return { ok: true, result }
      return {
        ok: false,
        error: timedOut ? 'Task timed out after 10 minutes' : result.error || 'Agent process ended without a result',
        result,
      }
    } catch (err) {
      return {
        ok: false,
        error: timedOut
          ? 'Task timed out after 10 minutes'
          : err instanceof Error
            ? err.message
            : String(err),
      }
    } finally {
      clearTimeout(timeoutHandle)
      clearTimeout(ackFallback)
      ctx.signal.removeEventListener('abort', forwardAbort)
      nativeSteer.delete(ctx.taskId)
      runtimeReportsItems.delete(ctx.taskId)
    }
  }

  // --- the runner: publishing a finished turn ------------------------------

  function publishTurn(ctx: TurnContext, outcome: TurnOutcome, disposition: TurnDisposition) {
    const target = targets.get(ctx.taskId)
    const ackText = ackTextByTask.get(ctx.taskId)
    ackTextByTask.delete(ctx.taskId)

    // A turn that ends — for whatever reason — leaves no item legitimately
    // "still open". A restarted turn gets a clean slate for its next attempt
    // rather than carrying phantom open items across the restart boundary.
    itemStream.clearTask(ctx.taskId)

    // Files are scanned on EVERY disposition: work a cancelled or restarted
    // turn already wrote to disk is real and belongs to the room.
    const touchedFiles = scanForOutputFiles(ctx.roomId, ctx.taskId, ctx.startedAt)

    // Context accounting runs on every disposition too, and for the same
    // reason: an aborted turn still consumed tokens and still grew the agent's
    // session, so pretending it didn't would make the "getting full" warning
    // fire late on exactly the agents that were interrupted most.
    if (ctx.agentMemberId && outcome.result?.usage) {
      agents.noteTurnUsage(ctx.agentMemberId, outcome.result.usage)
    }

    // A turn that was deliberately aborted is not a failure and must not be
    // reported as one — the thread is still alive and about to run again.
    if (disposition !== 'normal') return

    if (outcome.ok && outcome.result) {
      const result = outcome.result
      const model = target?.model ?? ctx.model

      // Raised hands and volunteered observations are pulled out of the reply
      // BEFORE anything is published, so `task_done`, the chat message and the
      // room's memory digest all carry the cleaned text and never the raw
      // marker. Wrapped defensively even though the parser is total: a task
      // that finished successfully must not be turned into a failure by
      // bookkeeping that runs after it.
      let scan: AlertScanResult = { text: result.resultText, alerts: [] }
      try {
        scan = parseAgentAlerts(result.resultText)
      } catch (err) {
        console.error(`[agent] failed to scan alerts for task ${ctx.taskId}:`, err)
      }
      const resultText = scan.text
      // Real cost when the provider reported one; otherwise a local price table
      // estimate; null for seat-based subscription runtimes.
      const { costUsd, estimated } = estimateCostUsd(model, result.usage, {
        knownCostUsd: result.costUsd,
        kind: target?.kind ?? 'api',
      })

      emit(ctx.roomId, {
        type: 'task_done',
        taskId: ctx.taskId,
        roomId: ctx.roomId,
        ok: true,
        resultText,
        costUsd,
        durationMs: result.durationMs,
        createdAt: Date.now(),
        usage: result.usage,
        providerId: target?.providerId,
        model,
        costEstimated: estimated,
      })

      if (result.usage) {
        try {
          recordTaskUsage(db, {
            roomId: ctx.roomId,
            taskId: ctx.taskId,
            userId: ctx.requestedBy.id,
            userName: ctx.requestedBy.name,
            providerId: target?.providerId,
            model,
            usage: result.usage,
            costUsd,
            costEstimated: estimated,
            // Who ASKED is ctx.requestedBy; who DID it is the agent. Both are
            // recorded because on a room where one person dispatches everything
            // only the second one explains where the money went.
            ...(ctx.agentMemberId ? { agentMemberId: ctx.agentMemberId } : {}),
            ...(ctx.agentName ? { agentName: ctx.agentName } : {}),
          })
        } catch (err) {
          // Accounting is best-effort; it must never take down a completed task.
          console.error(`[usage] failed to record usage for task ${ctx.taskId}:`, err)
        }
      }

      // A successful task leaves one line in the room's shared memory, so every
      // OTHER colleague in the room learns what happened without sharing this
      // agent's session. See ../agents/memory.ts for why the digest is
      // assembled from what the task already produced rather than summarised by
      // a second model call.
      if (ctx.agentMemberId) {
        agents.recordTaskMemory({
          roomId: ctx.roomId,
          agentMemberId: ctx.agentMemberId,
          authorName: ctx.agentName ?? AGENT_SENDER_NAME,
          prompt: ctx.prompt,
          resultText,
          files: touchedFiles,
        })
      }

      // Alerts go out AFTER `task_done` so a client rendering them in arrival
      // order attaches them under the finished task card rather than above a
      // task that has not reported yet.
      for (const alert of scan.alerts) {
        emit(ctx.roomId, {
          type: 'agent_alert',
          roomId: ctx.roomId,
          taskId: ctx.taskId,
          ...(ctx.agentMemberId ? { agentMemberId: ctx.agentMemberId } : {}),
          agentName: ctx.agentName ?? AGENT_SENDER_NAME,
          severity: alert.severity,
          message: alert.message,
          createdAt: Date.now(),
        })
      }

      // Guard against saying the same thing twice. It can only happen on one
      // path: a runtime whose LAST piece of assistant text was also the one it
      // reported as a preamble (codex, if a run ends after a tool call without a
      // closing message). `task_done` above still carries the text, so the room
      // keeps the result on the task card — only the duplicate chat bubble is
      // suppressed.
      if (ackText && ackText === resultText.replace(/\s+/g, ' ').trim()) return

      // The reply carries `threadId` so the client can fold it into the task
      // thread instead of dropping it in the main flow. `senderName` is the
      // colleague's own name — the room is talking to 小王, not to "Agent".
      const chatMessage: ChatMessage = {
        id: nanoid(),
        roomId: ctx.roomId,
        kind: 'agent',
        senderId: AGENT_SENDER_ID,
        senderName: ctx.agentName ?? AGENT_SENDER_NAME,
        ...(ctx.agentMemberId ? { agentMemberId: ctx.agentMemberId } : {}),
        text: resultText,
        createdAt: Date.now(),
        taskId: ctx.taskId,
        threadId: ctx.taskId,
      }
      try {
        db.insertMessage(chatMessage)
        store.markThreadMessage(chatMessage.id, ctx.taskId, ctx.roomId, chatMessage.createdAt)
      } catch (err) {
        console.error(`[agent] failed to persist agent reply in room ${ctx.roomId}:`, err)
      }
      broadcastMessage(ctx.roomId, chatMessage)
      return
    }

    emit(ctx.roomId, {
      type: 'task_error',
      taskId: ctx.taskId,
      roomId: ctx.roomId,
      error: outcome.error || 'Agent process ended without a result',
      createdAt: Date.now(),
    })
  }

  const scheduler: TaskScheduler = createTaskScheduler({
    store,
    runner: { runTurn, publishTurn },
    emit,
    postSystemMessage,
    broadcastTaskUpdate: (task) => deps.broadcastTaskUpdate?.(task),
    maxParallel: deps.maxParallelTasks ?? config.maxParallelTasks,
    conflictTimeoutMs: deps.conflictTimeoutMs ?? config.conflictTimeoutMs,
  })

  // -------------------------------------------------------------------------
  // 管家询问式能力加载 (2026-08-16) — capability prompts
  // -------------------------------------------------------------------------
  //
  // While planning, the butler splits every MATCHED pack three ways:
  //
  //   room-enabled            -> attached silently, no question.
  //   installed, not enabled  -> a `capability_prompt` to the task's requester.
  //   not installed           -> nothing to load, nothing to ask.
  //
  // Origin plays no role in the split: an owner-distributed 'official' pack and
  // a team upload are both "installed", and both go through the same ask. The
  // owner distributes; the room decides.
  //
  // NON-BLOCKING BY DESIGN, the same posture as the conflict prompt: the task
  // this question arose from runs WITHOUT the pack, and the question rides
  // alongside. This is deliberate — a capability is an enhancement, and holding
  // a task 30s hostage to a settings question would cost more than the pack is
  // worth. The one concession: if the asked user accepts while the task is
  // still QUEUED (its first turn has not started), the pack is attached to this
  // very task after all, because nothing has run yet that could miss it.
  //
  // Decline and timeout both start a per-(room, pack) 24h cooldown, persisted
  // in SQLite (skills/askCooldown.ts), so the butler does not nag the same
  // room about the same pack on every task. An accept clears any old cooldown.
  // Multiple matched-but-unenabled packs produce multiple PARALLEL prompts (one
  // per pack) — chosen over serial asking because each answer is independent
  // and serialising them would need its own queue for no benefit.

  interface CapabilityAsk {
    kind: CapabilityKind
    capabilityId: string
    capabilityName: string
  }

  interface PendingCapabilityPrompt extends CapabilityAsk {
    promptId: string
    taskId: string
    roomId: string
    askedOfId: string
    timer: ReturnType<typeof setTimeout> | null
  }

  const capabilityPrompts = new Map<string, PendingCapabilityPrompt>()
  /** `(room, kind, pack)` triples with an OPEN prompt, so two racing tasks don't double-ask. */
  const openAsks = new Set<string>()

  function askKeyOf(roomId: string, kind: CapabilityKind, capabilityId: string): string {
    return `${roomId}\u0000${kind}\u0000${capabilityId}`
  }

  /**
   * Applies the room gate to a plan: returns a copy carrying only room-enabled
   * packs (with their display names, for the butler_plan card), plus the list
   * of installed-but-unenabled packs worth asking about. Never throws — on any
   * failure the safe degradation is "attach nothing, ask nothing", which is
   * exactly what shipped before capabilities existed.
   */
  async function gateCapabilitiesForRoom(
    roomId: string,
    plan: TaskPlan,
  ): Promise<{ plan: TaskPlan; skillNames: string[]; mcpServerNames: string[]; asks: CapabilityAsk[] }> {
    const gatedPlan: TaskPlan = { ...plan, skillIds: [], mcpServerIds: [] }
    const empty = { plan: gatedPlan, skillNames: [], mcpServerNames: [], asks: [] }
    if (plan.skillIds.length === 0 && plan.mcpServerIds.length === 0) return empty

    // "Installed" = present in the registry and server-enabled; that is exactly
    // what listCapabilities returns. A stale habit id that matches nothing here
    // is silently dropped — there is nothing to load and nothing to ask about.
    let names: { skill: Map<string, string>; mcp: Map<string, string> }
    try {
      const available = await listCapabilities()
      names = {
        skill: new Map(available.skills.map((s) => [s.id, s.name])),
        mcp: new Map(available.mcpServers.map((s) => [s.id, s.name])),
      }
    } catch (err) {
      console.error('[capabilities] room gate failed to list the registry; attaching nothing:', err)
      return empty
    }

    const attachedIds = { skill: [] as string[], mcp: [] as string[] }
    const attachedNames = { skill: [] as string[], mcp: [] as string[] }
    const asks: CapabilityAsk[] = []

    const consider = (kind: CapabilityKind, ids: readonly string[]) => {
      for (const id of ids) {
        const name = names[kind].get(id)
        if (name === undefined) continue // not installed — nothing to load, don't ask

        let enabled = false
        try {
          enabled = roomCaps.isEnabled(roomId, kind, id)
        } catch (err) {
          // A broken enablement table must not fail the task; treat the pack as
          // not enabled and fall through to the ask (which the asked user can
          // simply ignore).
          console.error(`[capabilities] failed to read room enablement for ${kind} ${id}:`, err)
        }
        if (enabled) {
          attachedIds[kind].push(id)
          attachedNames[kind].push(name)
          continue
        }

        let cooling = false
        try {
          cooling = askCooldowns.isCoolingDown(roomId, kind, id, capabilityCooldownMs)
        } catch (err) {
          console.error(`[capabilities] failed to read the ask cooldown for ${kind} ${id}:`, err)
        }
        if (cooling) continue
        if (openAsks.has(askKeyOf(roomId, kind, id))) continue
        asks.push({ kind, capabilityId: id, capabilityName: name })
      }
    }
    consider('skill', plan.skillIds)
    consider('mcp', plan.mcpServerIds)

    gatedPlan.skillIds = attachedIds.skill
    gatedPlan.mcpServerIds = attachedIds.mcp
    return {
      plan: gatedPlan,
      skillNames: attachedNames.skill,
      mcpServerNames: attachedNames.mcp,
      asks,
    }
  }

  /** Emits one `capability_prompt` and arms its no-answer timer. */
  function openCapabilityPrompt(roomId: string, taskId: string, askedOf: User, ask: CapabilityAsk) {
    // Re-checked here even though the gate already filtered on it: the gate is
    // async and two tasks dispatched back-to-back can BOTH pass it before
    // either reaches this point. This function is synchronous, so the second
    // caller reliably sees the first one's reservation and skips — one open
    // question per (room, pack), never two.
    if (openAsks.has(askKeyOf(roomId, ask.kind, ask.capabilityId))) return

    const promptId = nanoid()
    const createdAt = Date.now()
    const expiresAt = createdAt + capabilityPromptTimeoutMs

    const pending: PendingCapabilityPrompt = {
      ...ask,
      promptId,
      taskId,
      roomId,
      askedOfId: askedOf.id,
      timer: null,
    }
    // Silence is a decline, not a hang: with resolvedBy null so the default is
    // distinguishable from a human's "no". 0 = the prompt waits indefinitely.
    if (capabilityPromptTimeoutMs > 0) {
      pending.timer = setTimeout(() => settleCapabilityPrompt(pending, false, null), capabilityPromptTimeoutMs)
      pending.timer.unref?.()
    }
    capabilityPrompts.set(promptId, pending)
    openAsks.add(askKeyOf(roomId, ask.kind, ask.capabilityId))

    emit(roomId, {
      type: 'capability_prompt',
      promptId,
      taskId,
      roomId,
      askedOfId: askedOf.id,
      kind: ask.kind,
      capabilityId: ask.capabilityId,
      capabilityName: ask.capabilityName,
      reason: `这件任务和「${ask.capabilityName}」的用途对得上：包已安装，但这个群还没启用它。`,
      expiresAt,
      createdAt,
    })
  }

  /**
   * Settles a capability prompt exactly once. Shared by the human path
   * (`resolveCapability`) and the timeout, exactly like the conflict prompt's
   * settle. `by` is null only on the timeout default.
   */
  function settleCapabilityPrompt(pending: PendingCapabilityPrompt, accepted: boolean, by: User | null) {
    if (!capabilityPrompts.has(pending.promptId)) return
    capabilityPrompts.delete(pending.promptId)
    openAsks.delete(askKeyOf(pending.roomId, pending.kind, pending.capabilityId))
    if (pending.timer) clearTimeout(pending.timer)
    pending.timer = null

    if (accepted && by) {
      try {
        // Room-wide and durable: every future task in this room auto-attaches
        // the pack from here on (the gate above reads this row).
        roomCaps.setCapability({
          roomId: pending.roomId,
          kind: pending.kind,
          capabilityId: pending.capabilityId,
          enabled: true,
          enabledBy: by.id,
        })
        askCooldowns.clearDeclined(pending.roomId, pending.kind, pending.capabilityId)
      } catch (err) {
        console.error(
          `[capabilities] failed to enable ${pending.kind} ${pending.capabilityId} for room ${pending.roomId}:`,
          err,
        )
      }

      // The task the question came from: attach only while it is still QUEUED.
      // Once its first turn is running the session has already opened without
      // the pack, and splicing tools into a moving turn is not a thing any
      // runtime supports — the NEXT task gets it via the room row instead.
      try {
        const task = scheduler.getTask(pending.taskId)
        if (task && task.status === 'queued') {
          const plan = taskPlans.get(pending.taskId)
          if (plan) {
            const list = pending.kind === 'skill' ? plan.skillIds : plan.mcpServerIds
            if (!list.includes(pending.capabilityId)) list.push(pending.capabilityId)
          }
        }
      } catch (err) {
        console.error(`[capabilities] failed to attach ${pending.capabilityId} to task ${pending.taskId}:`, err)
      }
    } else if (!accepted) {
      try {
        askCooldowns.noteDeclined(pending.roomId, pending.kind, pending.capabilityId)
      } catch (err) {
        console.error(
          `[capabilities] failed to record the decline cooldown for ${pending.capabilityId}:`,
          err,
        )
      }
    }

    emit(pending.roomId, {
      type: 'capability_resolved',
      promptId: pending.promptId,
      taskId: pending.taskId,
      roomId: pending.roomId,
      accepted,
      resolvedBy: by ? by.name : null,
      createdAt: Date.now(),
    })
  }

  function resolveCapability(promptId: string, accept: boolean, by: User): boolean {
    const pending = capabilityPrompts.get(promptId)
    if (!pending) return false
    // Only the asked user may answer — and a wrong user's click must NOT burn
    // the prompt, so this returns before settling and the question stays open
    // for the person it was addressed to.
    if (by.id !== pending.askedOfId) return false
    settleCapabilityPrompt(pending, accept, by)
    return true
  }

  // --- output files ---------------------------------------------------------

  /** Tool-reported paths may be absolute; contention keys must be workspace-relative. */
  function normalizeRelPath(filePath: string, workspaceDir: string): string {
    if (!filePath.startsWith('/')) return filePath
    const prefix = workspaceDir.endsWith('/') ? workspaceDir : `${workspaceDir}/`
    return filePath.startsWith(prefix) ? filePath.slice(prefix.length) : filePath
  }

  /** Emits output/version cards and returns the workspace-relative paths touched. */
  function scanForOutputFiles(roomId: string, taskId: string, sinceMs: number): string[] {
    const workspaceDir = roomWorkspaceDir(workspacesDir, roomId)
    let files
    try {
      files = listWorkspaceFiles(workspaceDir, roomId, { excludeUploads: true })
    } catch (err) {
      console.error(`[agent] failed to scan workspace files for room ${roomId}:`, err)
      return []
    }
    // Attribute output to the task that actually wrote it. An mtime window
    // alone is wrong once tasks run in parallel: concurrent tasks share the
    // workspace and the same window, so each would claim the others' files.
    // The runtimes report the paths they write, so prefer that set and fall
    // back to the time window only when a runtime reported nothing.
    const own = writtenByTask.get(taskId)
    writtenByTask.delete(taskId)
    const touched = (
      own && own.size > 0
        ? files.filter((file) => own.has(file.relPath))
        : files.filter((file) => file.mtime >= sinceMs)
    )
      // The room's knowledge document lives at the workspace root by design
      // (see ../knowledge/store.ts). It is a standing reference, not a
      // deliverable — and since it is injected into every new task, an agent
      // that so much as reads-modifies-writes it would otherwise push a
      // "new file" card into the room after every single task. It is excluded
      // from output cards AND from version snapshots; the knowledge REST
      // endpoints are the intended way to see and change it.
      .filter((file) => !isKnowledgeFile(file.relPath))

    for (const file of touched) {
      emit(roomId, { type: 'file_output', taskId, roomId, file, createdAt: Date.now() })
    }

    // Snapshot each touched file so the chat can offer version history.
    // Unchanged content is deduped inside captureVersionsForTask.
    try {
      const versions = captureVersionsForTask(
        db,
        roomId,
        workspaceDir,
        taskId,
        touched.map((f) => f.relPath),
      )
      for (const version of versions) {
        emit(roomId, { type: 'file_version', taskId, roomId, version, createdAt: Date.now() })
      }
    } catch (err) {
      // Version capture is best-effort; never fail a completed task over it.
      console.error(`[agent] failed to capture file versions for room ${roomId}:`, err)
    }

    return touched.map((f) => f.relPath)
  }

  // --- dispatch -------------------------------------------------------------

  /**
   * Reads the room's knowledge document, honouring the injection switch.
   *
   * COST NOTE: the returned text is prepended to EVERY new task in the room, so
   * it is billed as input tokens once per task (a 64KB document is roughly
   * 16-20k tokens). `CREWMIND_INJECT_KNOWLEDGE=0` turns the injection off
   * without hiding the file: it stays in the workspace, so an agent can still
   * open it on demand and humans still see it in the file panel.
   */
  function knowledgeFor(roomId: string): string {
    if (!injectKnowledge) return ''
    try {
      return readRoomKnowledge(workspacesDir, roomId).content
    } catch (err) {
      // Knowledge is an enhancement; a failure here must not block the task.
      console.error(`[knowledge] failed to read knowledge for room ${roomId}:`, err)
      return ''
    }
  }


  /**
   * Builds the prompt for the FIRST turn of a task on a given colleague.
   *
   * ---------------------------------------------------------------------------
   * WHAT GETS RE-SENT, AND WHAT DOESN'T
   * ---------------------------------------------------------------------------
   * Sections are laid out by ../tasks/context.ts in a fixed, cache-friendly
   * order (read the "THE ORDER IS A COST CONSTRAINT" note there). WHICH of them
   * are populated is decided here, and it turns on one question: is this agent
   * starting a fresh session, or resuming the one it already has?
   *
   *   fresh session  — the colleague is new, was just compacted, or its
   *                    provider changed. It knows nothing, so it gets the full
   *                    preamble: shared-folder convention, team knowledge, the
   *                    global working principles and its own name.
   *   resumed session — all of that is already in the conversation the runtime
   *                    is about to resume. Re-sending a 64KB CREWMIND.md to an
   *                    agent that is already holding a copy of it buys nothing
   *                    and costs ~16-20k input tokens per task.
   *
   * Room memory is the exception: it is re-sent EVERY task, on purpose. It is
   * the only channel through which one colleague learns what another just did,
   * it is capped at CREWMIND_ROOM_MEMORY_ENTRIES one-liners (~1k tokens), and
   * the window slides, so what the agent saw last time is not what it needs to
   * see now.
   *
   * Only ever called when a NEW task opens. Later turns of one task run inside
   * the session and get the bare instruction.
   */
  function composeInitialPrompt(input: {
    roomId: string
    prompt: string
    triggerMessageId?: string
    agent: AgentMemberRow
    target: TaskTarget
  }): string {
    const { roomId, prompt, triggerMessageId, agent, target } = input

    const storedSession = agents.sessionKeyOf(agent.id)
    const freshSession = extractSessionId(storedSession, target.sessionKeyPrefix) === null

    const sections: PromptSections = {}
    if (freshSession) {
      sections.knowledge = knowledgeFor(roomId)
      sections.workingPrinciples = workingPrinciples()
      sections.agentName = agent.name
    }

    // A one-shot block left by compaction (this agent's own packed history) or
    // by a retirement (a predecessor's). Consumed exactly once, whichever kind
    // of session this is — a successor that already has a session still needs
    // to be told what it inherited.
    const handoff = agents.takeHandoff(agent.id)
    if (handoff) sections.handoff = handoff

    // 路线 1 · S4 workbench 瘦身: 【群公共记忆】存在的理由是"让同事 B 看到同事 A
    // 刚做完什么"——一个只有一位同事的 workbench 房间里没有"另一位同事"，所以这段
    // 内容对它而言永远是自己的旧工作摘要，而不是别人的。那份历史要么已经在这个
    // agent 正在恢复的会话里逐字存在（resumed session），要么已经通过上面的
    // handoff/记忆整理 用另一种格式交接过一次（fresh session after 压缩/换厂商）
    // ——两种情况下再叠一份【群公共记忆】都是重复注入，且是"每个任务都重发"的那种
    // 重复（renderRoomMemory 不受 freshSession 门控），会随房间任务数线性增长。
    // 群聊房间语义不变：多个同事共享同一份记忆，仍然每个任务都要发。
    const room = db.getRoomById(roomId)
    if (room?.kind !== 'workbench') {
      sections.roomMemory = renderRoomMemory(agents.memoryWindow(roomId))
    }

    let context: ChatMessage[] = []
    if (chatContextMessages > 0) {
      try {
        const built = buildChatContext(db, store, {
          roomId,
          limit: chatContextMessages,
          triggerMessageId,
        })
        commitContext(store, roomId, built)
        context = built.messages
      } catch (err) {
        // Context is an enhancement; a failure here must not block the task.
        console.error(`[agent] failed to build chat context for room ${roomId}:`, err)
      }
    }

    const composed = composePrompt(prompt, context, sections)
    // Both preambles ride on the fresh-session branch for the same reason: they
    // are conventions the runtime's own session already holds once it exists, so
    // re-sending them each task would be pure input-token cost. They are
    // prepended here rather than passed to `composePrompt` because
    // `PromptSections` has no slot for them and tasks/context.ts belongs to
    // another workstream — see AGENT_ALERT_PROTOCOL for the handover note.
    return freshSession
      ? `${SHARED_FOLDER_CONVENTION}\n\n${AGENT_ALERT_PROTOCOL}\n\n${composed}`
      : composed
  }

  /**
   * The global 「工作准则」 injected into every agent's first turn. This is the
   * one place the four retired role prompts were merged into; it is a single
   * editable document (`GET/PUT /api/roles/working-principles`), not a per-agent
   * persona, because the agents have no personas.
   */
  function workingPrinciples(): string {
    try {
      return settings.getWorkingPrinciples().content
    } catch (err) {
      // Never block a task over the principles: an agent with no preamble still
      // works, it just works less consistently.
      console.error('[settings] failed to read the working principles:', err)
      return ''
    }
  }

  /**
   * Which vendor a colleague runs on.
   *
   * An agent pins its own provider at hire time and keeps it. The room's model
   * picker sets the DEFAULT for new hires, not a live override — moving an
   * existing agent to another provider would invalidate its session id (they
   * are namespaced by runtime+provider) and the colleague would silently lose
   * its memory. Changing an agent's model is therefore an explicit PATCH, and
   * the consequence is documented on that endpoint.
   */
  function targetForAgent(room: { id: string }, agent: AgentMemberRow): TaskTarget {
    if (agent.providerId) {
      const pinned = targetForProvider(db, agent.providerId, agent.model, db.getRoomById(room.id))
      if (pinned) return pinned
      console.warn(
        `[agent] provider ${agent.providerId} for agent ${agent.name} is missing or disabled; ` +
          `falling back to the room default (this starts a fresh session)`,
      )
    }
    const full = db.getRoomById(room.id)
    if (!full) throw new Error(`Room ${room.id} not found`)
    return resolveTaskTarget(db, full)
  }

  /** Opens a task on a specific colleague. The one place a task is actually created. */
  function dispatchToAgent(input: {
    roomId: string
    agent: AgentMemberRow
    prompt: string
    requestedBy: User
    triggerMessageId?: string
    taskId?: string
    /** The butler's plan. Absent on `@<name>`, which bypasses planning entirely. */
    plan?: TaskPlan
  }): string {
    const { roomId, agent, prompt, requestedBy, triggerMessageId } = input
    const target = targetForAgent({ id: roomId }, agent)
    const taskId = input.taskId ?? nanoid()
    targets.set(taskId, target)
    // "Most recently used" for the butler's tie-break, ahead of the persisted
    // row this dispatch is about to write.
    lastAssignedAt.set(agent.id, Date.now())

    if (input.plan) taskPlans.set(taskId, input.plan)

    const result = scheduler.startTask({
      taskId,
      roomId,
      prompt,
      runPrompt: composeInitialPrompt({ roomId, prompt, triggerMessageId, agent, target }),
      requestedBy,
      model: target.model,
      providerId: target.providerId,
      agentMemberId: agent.id,
      agentName: agent.name,
    })
    return result.taskId
  }

  function startTaskForAgent(
    roomId: string,
    agentMemberId: string,
    prompt: string,
    requestedBy: User,
    triggerMessageId?: string,
  ): boolean {
    const room = db.getRoomById(roomId)
    if (!room) {
      console.error(`[agent] room ${roomId} not found; dropping task`)
      return false
    }
    const agent = agents.get(agentMemberId)
    if (!agent || agent.roomId !== roomId) return false
    if (agent.status !== 'active') {
      // A retired colleague keeps its history and its messages but takes no new
      // work. Silently re-routing to somebody else would misattribute the
      // result, so the sender is told instead.
      agents.postSystemMessage(
        roomId,
        `「${agent.name}」已经归档，不再接新的活。` +
          (agent.successorId
            ? `这块工作现在由 ${agents.get(agent.successorId)?.name ?? '接班人'} 负责。`
            : '可以 @ 其他同事，或者在成员面板里雇一位新的。'),
      )
      return false
    }

    dispatchToAgent({ roomId, agent, prompt, requestedBy, triggerMessageId })
    return true
  }

  // --- `@agent` / `@butler`: ONE path ---------------------------------------
  //
  // These used to be two behaviours: `@agent` guessed a colleague from the
  // roster, `@butler` classified and assigned. They are now the same function.
  // Users only ever talk to the butler, and the butler arranges everything —
  // which is the whole product model. `@<name>` remains the one way to address
  // a specific colleague directly, and it deliberately skips planning: naming
  // somebody IS the decision.

  function startTask(roomId: string, prompt: string, requestedBy: User, triggerMessageId?: string): void {
    startViaButler(roomId, prompt, requestedBy, triggerMessageId)
  }

  function startViaButler(roomId: string, prompt: string, requestedBy: User, triggerMessageId?: string) {
    void dispatchViaButler(roomId, prompt, requestedBy, triggerMessageId).catch((err) => {
      console.error(`[butler] unexpected error dispatching task in room ${roomId}:`, err)
    })
  }

  /**
   * The scheduled-work entry point. Mints the task id up front so the caller
   * gets it synchronously; planning then runs async on exactly the same path a
   * typed `@agent` takes.
   */
  function startScheduledTask(roomId: string, prompt: string, requestedBy: User): string | null {
    // An archived room reads as missing (see ../db.ts), so this one check covers
    // both "deleted" and "never existed".
    if (!db.getRoomById(roomId)) return null
    const taskId = nanoid()
    void dispatchViaButler(roomId, prompt, requestedBy, undefined, taskId).catch((err) => {
      console.error(`[butler] unexpected error dispatching scheduled task in room ${roomId}:`, err)
    })
    return taskId
  }

  /** Cancels everything still queued or running in a room. */
  function cancelRoomTasks(roomId: string, by: User): number {
    let stopped = 0
    for (const task of scheduler.listRoomTasks(roomId)) {
      if (task.status !== 'running' && task.status !== 'queued') continue
      try {
        if (scheduler.cancelTask(roomId, task.taskId, by)) stopped += 1
      } catch (err) {
        console.error(`[agent] failed to cancel task ${task.taskId} while archiving ${roomId}:`, err)
      }
    }
    return stopped
  }

  /** The (provider, model) an agent actually runs on, in ModelChoice shape. */
  function choiceForTarget(target: TaskTarget): ModelChoice {
    const stored = target.providerId ? db.getProviderById(target.providerId) : null
    return {
      providerId: target.providerId ?? '',
      providerName: stored?.name ?? '服务器默认模型来源',
      kind: target.kind,
      model: target.model,
    }
  }

  /** Hires a colleague whose name may already be taken, appending a number if so. */
  function hireWithUniqueName(
    roomId: string,
    baseName: string,
    invitedBy: string,
    extra: { providerId?: string; model?: string },
  ): AgentMemberRow | null {
    for (let n = 1; n <= 20; n++) {
      const name = n === 1 ? baseName : `${baseName} ${n}`
      const result = agents.hire(roomId, { name, ...extra }, invitedBy)
      if (result.ok) return result.agent
      if (result.reason !== 'name_taken') {
        console.error(`[butler] failed to hire ${name} in room ${roomId}: ${result.error}`)
        return null
      }
    }
    return null
  }

  // -------------------------------------------------------------------------
  // REUSE BEFORE HIRE — a hard rule, and hiring buys ONE thing only
  // -------------------------------------------------------------------------
  //
  // Once a plan exists, the butler assigns it to somebody who is ALREADY on the
  // payroll. If the plan wants a model that colleague isn't running, the
  // colleague CHANGES MODEL — the same thing `PATCH /agents/:id` does when a
  // human moves one. Hiring happens for exactly one reason: everybody on duty is
  // busy and the machine can still run another turn in parallel.
  //
  // WHY IT USED TO HIRE, AND WHY THAT WAS WRONG. The previous rule required an
  // exact (provider, model) match to reuse anybody, so a room that ran two kinds
  // of task ended up with one colleague per model — 小云, 小舟, 小林 — each
  // holding a third of the room's memory and none of them able to answer for the
  // others. The justification was that a mismatch would "invalidate that agent's
  // memory", and that turns out to be true only across PROVIDERS: session ids
  // are namespaced `<runtime>:<providerId>:` (providers/resolve.ts), so changing
  // the MODEL inside one provider resumes the very same conversation and merely
  // runs a different model against it. Nothing is lost. Across providers the
  // transcript really is unreachable, and the remedy is the one compaction
  // already uses — pack the colleague's own digests into its next first turn
  // (agents/memory.ts#buildModelSwitchSummary) — which costs one summary instead
  // of a permanent extra name in the roster.
  //
  // What is still a reason NOT to reuse a particular colleague:
  //   context headroom — a nearly-full colleague is about to need compaction.
  //                      Piling more on it makes that worse and risks a hard
  //                      context error mid-task.
  //   busy             — for the CHOICE between colleagues only. An idle one is
  //                      preferred because two tasks on one agent serialise
  //                      (scheduler lanes), so parallelism is headcount. But
  //                      "everybody is busy" alone does not justify a hire: it
  //                      does so only while the server-wide parallel ceiling has
  //                      room, because over the ceiling a new hire would queue
  //                      exactly like the existing ones.
  //
  // `@<name>` is untouched by all of this: naming somebody IS the decision, and
  // it neither plans nor switches anybody's model.

  function providerKeyOf(providerId: string | undefined, model: string): string {
    return `${providerId ?? '-'}::${model}`
  }

  /** Nothing running and nothing waiting: this colleague can start immediately. */
  function isIdleAgent(agentId: string): boolean {
    return scheduler.runningTaskOfAgent(agentId) === null && scheduler.queueDepthOfAgent(agentId) === 0
  }

  /**
   * When each colleague was last given work. Persisted (agent_tasks.updated_at)
   * so it survives a restart, with this process's own dispatches layered on top
   * for the window before a row is written.
   */
  const lastAssignedAt = new Map<string, number>()

  function recencyOf(roomId: string): Map<string, number> {
    let persisted = new Map<string, number>()
    try {
      persisted = store.lastTaskAtByAgent(roomId)
    } catch (err) {
      console.error(`[butler] failed to read task recency in room ${roomId}:`, err)
    }
    for (const [agentId, at] of lastAssignedAt) {
      if (at > (persisted.get(agentId) ?? 0)) persisted.set(agentId, at)
    }
    return persisted
  }

  /** Why the butler ended up hiring, so the room can be told the truth. */
  type HireReason = 'no_colleagues' | 'all_busy' | 'all_full'

  type Assignment =
    | { kind: 'reuse'; agent: AgentMemberRow; queued: boolean }
    | { kind: 'hire'; why: HireReason; busyNames: string[] }

  /**
   * Who does this task — reuse (possibly after a model change) or hire.
   *
   * The order is the policy, and it is deliberately boring:
   *   1. nobody on duty                          -> hire the first colleague
   *   2. everybody on duty is nearly out of context -> hire (safety, not scale)
   *   3. somebody is idle                        -> reuse them; prefer one that
   *      already runs the planned model, else the one used most recently
   *   4. everybody is busy, ceiling has room     -> hire, for parallelism
   *   5. everybody is busy, ceiling is full      -> queue behind the shortest
   *      queue rather than grow the roster for a wait
   */
  function chooseAssignee(roomId: string, plan: TaskPlan): Assignment {
    const active = agents.listActive(roomId)
    if (active.length === 0) return { kind: 'hire', why: 'no_colleagues', busyNames: [] }

    const eligible = active.filter((a) => agents.contextUsageOf(a) < agentReuseMaxContext)
    if (eligible.length === 0) {
      return { kind: 'hire', why: 'all_full', busyNames: active.map((a) => a.name) }
    }

    const wanted = providerKeyOf(plan.providerId, plan.model)
    const recency = recencyOf(roomId)

    /**
     * How much memory reusing this colleague would COST, cheapest first:
     *   0 — already on this exact (provider, model). Nothing to do.
     *   1 — same provider, different model. The session id is namespaced by
     *       runtime+provider only, so the transcript survives the switch intact.
     *   2 — different provider. The transcript cannot follow and has to be
     *       replaced by a digest summary.
     * Preferring 1 over 2 is what stops a room that alternates between two
     * vendors from resetting somebody's session on every single task.
     */
    const switchCost = (a: AgentMemberRow): number => {
      if (providerKeyOf(a.providerId, a.model) === wanted) return 0
      return plan.providerId && a.providerId === plan.providerId ? 1 : 2
    }

    // Cheapest switch first, then whoever the room used most recently — their
    // memory is the most likely to be relevant — then seniority, so the choice
    // is stable when nothing distinguishes two colleagues.
    const rank = (a: AgentMemberRow, b: AgentMemberRow) => {
      const costDiff = switchCost(a) - switchCost(b)
      if (costDiff !== 0) return costDiff
      const recencyDiff = (recency.get(b.id) ?? 0) - (recency.get(a.id) ?? 0)
      if (recencyDiff !== 0) return recencyDiff
      return a.createdAt - b.createdAt
    }

    const idle = eligible.filter((a) => isIdleAgent(a.id)).sort(rank)
    const first = idle[0]
    if (first) return { kind: 'reuse', agent: first, queued: false }

    const capacity = scheduler.capacity()
    const busyNames = eligible.map((a) => a.name)
    if (capacity.running < capacity.max) return { kind: 'hire', why: 'all_busy', busyNames }

    // The ceiling is full: hiring would buy a name, not a slot. Queue behind the
    // colleague with the least waiting, breaking ties the same way as above.
    const queueBehind = [...eligible].sort((a, b) => {
      const depthDiff = scheduler.queueDepthOfAgent(a.id) - scheduler.queueDepthOfAgent(b.id)
      if (depthDiff !== 0) return depthDiff
      return rank(a, b)
    })[0]
    return queueBehind
      ? { kind: 'reuse', agent: queueBehind, queued: true }
      : { kind: 'hire', why: 'all_busy', busyNames }
  }

  /** How a (provider, model) pair reads in a sentence: `DeepSeek·deepseek-v4-pro`. */
  function targetLabel(providerId: string | undefined, model: string): string {
    const name = providerId ? db.getProviderById(providerId)?.name : undefined
    return name ? `${name}·${model}` : model
  }

  /**
   * Moves a reused colleague onto the plan's model when it isn't already there.
   *
   * Returns what happened so the `butler_plan` card can say it out loud — a card
   * that claimed "复用小林" while quietly running a different model than the one
   * shown would be exactly the kind of lie the reason string exists to prevent.
   */
  function applyPlanTarget(
    roomId: string,
    agent: AgentMemberRow,
    plan: TaskPlan,
  ): { agent: AgentMemberRow; switched: boolean; blocked: boolean; sessionReset: boolean; toLabel: string } {
    const label = targetLabel(agent.providerId, agent.model)
    const unchanged = { agent, switched: false, blocked: false, sessionReset: false, toLabel: label }
    if (providerKeyOf(agent.providerId, agent.model) === providerKeyOf(plan.providerId, plan.model)) return unchanged

    // Without a resolvable provider there is no session namespace to reason
    // about and no vendor to move to; leave the colleague where it is rather
    // than write a target its next turn cannot resolve. `blocked` makes the card
    // say so — the plan and the run disagree here, and hiding that is how a
    // butler_plan starts lying about what a task ran on.
    if (!plan.providerId) return { ...unchanged, blocked: true }
    const nextTarget = targetForProvider(db, plan.providerId, plan.model, db.getRoomById(roomId))
    if (!nextTarget) {
      console.warn(
        `[butler] planned provider ${plan.providerId} is missing or disabled; ` +
          `leaving ${agent.name} on ${label}`,
      )
      return { ...unchanged, blocked: true }
    }

    const fromLabel = targetLabel(agent.providerId, agent.model)
    const toLabel = targetLabel(plan.providerId, plan.model)
    const switched = agents.switchTarget(roomId, agent.id, {
      providerId: plan.providerId,
      model: plan.model,
      nextSessionPrefix: nextTarget.sessionKeyPrefix,
      fromLabel,
      toLabel,
      idle: isIdleAgent(agent.id),
    })
    if (!switched) return { ...unchanged, blocked: true }
    return { agent: switched.agent, switched: true, blocked: false, sessionReset: switched.sessionReset, toLabel }
  }

  async function dispatchViaButler(
    roomId: string,
    prompt: string,
    requestedBy: User,
    triggerMessageId?: string,
    /** Pre-minted by callers that must know the id before planning finishes. */
    presetTaskId?: string,
  ) {
    const room = db.getRoomById(roomId)
    if (!room) {
      console.error(`[butler] room ${roomId} not found; dropping task`)
      return
    }

    // Shared by the butler_plan card and the task it plans, so the client can
    // associate the assignment card with the task card below it.
    const taskId = presetTaskId ?? nanoid()

    // --- 1. the room's own habits, first and free --------------------------
    //
    // The signature comes from the FREE deterministic classifier
    // (butler#signatureFor): no model call, no network, same answer every time.
    // A hit therefore costs one indexed SELECT and skips both the (optionally
    // paid) classification and the whole provider-scoring pass. That is the
    // "instant, consistent and free" the habit table exists for.
    const { signature, pattern } = signatureFor(prompt)

    let plan: TaskPlan | null = null
    let fromHabit = false
    let analysis = ''
    let reason = ''
    let skillNames: string[] = []
    let mcpServerNames: string[] = []

    // An explicit room-level model pin outranks the remembered habit. Habits are
    // the butler's own accumulated guesswork; a pin is a person having gone into
    // the picker and said which model to use. Letting a cached guess win would
    // make that control silently useless — which is exactly what it did before
    // this check existed.
    const pinnedRoom = db.getRoomById(roomId)
    const roomHasPin = Boolean(pinnedRoom?.providerId && pinnedRoom?.model)

    try {
      const habit = roomHasPin ? null : habits.find(roomId, signature)
      if (habit && isHabitFresh(habit, habitTtlMs)) {
        plan = habit.plan
        fromHabit = true
        analysis = `沿用这个群的既有习惯：${habit.pattern}（已用过 ${habit.useCount} 次${habit.pinned ? '，已被人工固定' : ''}）。`
        habits.bumpUse(habit.id)
      }
    } catch (err) {
      // A broken habit table must never stop work; it just costs a fresh plan.
      console.error(`[butler] failed to read habits in room ${roomId}:`, err)
    }

    // --- 2. no habit: derive one, then remember it -------------------------
    if (!plan) {
      const planned = await planTask(db, roomId, prompt)
      if (!planned) {
        emit(roomId, {
          type: 'task_error',
          taskId,
          roomId,
          error: '没有可用的模型来源，请先在「模型」面板里配置一个 provider。',
          createdAt: Date.now(),
        })
        return
      }
      plan = planned.plan
      analysis = planned.classification.rationale
      reason = planned.reason
      skillNames = planned.skillNames
      mcpServerNames = planned.mcpServerNames

      try {
        // `remember` returns null when an existing row is PINNED — a human's
        // configuration, which the butler is not allowed to overwrite. Note the
        // consequence, which is deliberate: a pinned habit that has EXPIRED
        // cannot expire (isHabitFresh short-circuits on pinned), so this branch
        // is only reached when a human pinned a row after this task's signature
        // was already computed. Nothing is lost either way.
        // Not remembered when the room is pinned: the plan reflects the pin,
        // not what the butler would have chosen, so storing it would poison the
        // habit for the day the pin is removed.
        if (!roomHasPin) habits.remember({ roomId, signature, pattern, plan })
      } catch (err) {
        console.error(`[butler] failed to record a habit in room ${roomId}:`, err)
      }
    } else {
      // A habit stores ids, not names; resolve them for the card.
      const resolved = await namesForCapabilities(plan.skillIds, plan.mcpServerIds)
      skillNames = resolved.skillNames
      mcpServerNames = resolved.mcpServerNames
    }

    // --- 2.5 the room's capability gate (管家询问式能力加载) ----------------
    //
    // The plan so far carries every INSTALLED pack the match found (habit and
    // fresh paths alike — the habit deliberately remembers the UNGATED match,
    // because enablement changes per room and per day and must be re-read at
    // every dispatch). Only room-enabled packs stay attached; each
    // installed-but-unenabled one becomes a `capability_prompt` to the
    // requester, and THIS task runs without it rather than waiting on the
    // answer. See the long note above gateCapabilitiesForRoom.
    const gated = await gateCapabilitiesForRoom(roomId, plan)
    plan = gated.plan
    skillNames = gated.skillNames
    mcpServerNames = gated.mcpServerNames

    // --- 3. reuse before hire ----------------------------------------------
    //
    // Reuse is the default and a model mismatch no longer disqualifies anybody —
    // the colleague changes model instead. See the long note above chooseAssignee
    // for why hiring is reserved for parallelism.
    const decision = chooseAssignee(roomId, plan)
    let agent: AgentMemberRow | null = decision.kind === 'reuse' ? decision.agent : null
    const hiredNewAgent = decision.kind === 'hire'
    let assignment: string

    if (decision.kind === 'hire') {
      agent = hireWithUniqueName(roomId, agents.suggestAgentName(roomId), requestedBy.name, {
        ...(plan.providerId ? { providerId: plan.providerId } : {}),
        model: plan.model,
      })
      if (!agent) {
        emit(roomId, {
          type: 'task_error',
          taskId,
          roomId,
          error: '这个群里没有能接这活的同事，自动雇佣也失败了；请在成员面板里手动雇一位。',
          createdAt: Date.now(),
        })
        return
      }
      const busy = decision.busyNames.join('、')
      const plural = decision.busyNames.length > 1
      const why =
        decision.why === 'no_colleagues'
          ? '这个群还没有在岗同事'
          : decision.why === 'all_full'
            ? `${busy} 的上下文${plural ? '都' : ''}快满了，再堆给 TA${plural ? '们' : ''}会中途爆掉`
            : `${busy} ${plural ? '都' : ''}在忙`
      assignment = `${why}，新雇了「${agent.name}」`
      agents.postSystemMessage(
        roomId,
        `${why}，${BUTLER_DISPLAY_NAME}为这件活雇了一位「${agent.name}」。以后可以直接 @${agent.name} 找 TA。`,
      )
    } else {
      // Reuse: move the colleague onto the planned model if it isn't already on
      // it. This is the change the user asked for — one colleague who switches
      // models, rather than one colleague per model.
      const applied = applyPlanTarget(roomId, decision.agent, plan)
      agent = applied.agent
      const switchNote = applied.switched
        ? `换用 ${applied.toLabel}${applied.sessionReset ? '，跨厂商换会话，已把 TA 的近期工作摘要带过去' : '，同厂商换模型，记忆不受影响'}`
        : applied.blocked
          ? `计划里的模型现在用不了，沿用 TA 自己的 ${applied.toLabel}`
          : '本来就在跑这个模型'
      if (decision.queued) {
        // Everybody is busy AND the machine is at its parallel ceiling, so a new
        // hire would only queue too — say both halves out loud.
        const busy = agents
          .listActive(roomId)
          .filter((a) => !isIdleAgent(a.id) || a.id === agent?.id)
          .map((a) => a.name)
          .join('、')
        assignment = `${busy} 都在忙、并行也满了，这件活排在「${agent.name}」后面（${switchNote}，不再新雇）`
      } else {
        assignment = `复用在岗的「${agent.name}」（${switchNote}，不再新雇）`
      }
      if (applied.sessionReset) {
        agents.postSystemMessage(
          roomId,
          `「${agent.name}」这次换到了 ${applied.toLabel}。跨厂商的对话记录带不过来，` +
            `已经把 TA 自己做过的工作摘要交接给新会话——还是同一位同事，不是新人。`,
        )
      }
    }

    // The model on the card is the AGENT'S actual target, not the plan's
    // aspiration. They agree by construction on the hire path, and on the reuse
    // path the switch above is what made them agree — but reading it off the
    // agent means the card can never claim a model the task will not run on.
    const target = targetForAgent(room, agent)
    const capabilityText =
      skillNames.length === 0 && mcpServerNames.length === 0
        ? ''
        : `；启用${[
            skillNames.length > 0 ? `技能 ${skillNames.join('、')}` : '',
            mcpServerNames.length > 0 ? `MCP ${mcpServerNames.join('、')}` : '',
          ]
            .filter(Boolean)
            .join('，')}`
    const habitText = fromHabit ? '（沿用既有习惯，未重新分类）' : ''
    const fullReason =
      `${reason ? `${reason} ` : ''}${assignment}${capabilityText}；` +
      `模型 ${choiceForTarget(target).providerName}·${target.model}` +
      `${plan.effort ? `，推理强度 ${plan.effort}` : ''}。${habitText}`

    emit(roomId, {
      type: 'butler_plan',
      taskId,
      roomId,
      analysis,
      choice: choiceForTarget(target),
      reason: fullReason,
      createdAt: Date.now(),
      agentMemberId: agent.id,
      agentName: agent.name,
      hiredNewAgent,
      skillNames,
      mcpServerNames,
      fromHabit,
    })

    // Asked AFTER the butler_plan card so a replayed timeline renders each
    // question under the assignment it belongs to, and BEFORE dispatch so the
    // events sit above the task's own output. The answer can only ever arrive
    // later over the websocket, so the task cannot miss an accept that the
    // still-queued attach path (settleCapabilityPrompt) would have honoured.
    for (const ask of gated.asks) openCapabilityPrompt(roomId, taskId, requestedBy, ask)

    dispatchToAgent({ roomId, agent, prompt, requestedBy, triggerMessageId, taskId, plan })
  }

  function sendToThread(roomId: string, taskId: string, prompt: string, requestedBy: User): boolean {
    // No context injection on a threaded message: the thread's session already
    // holds everything said inside it.
    //
    // 路线 1 · workbench steer: a workbench room has exactly one member, so a
    // threaded message there is always this person continuing to talk to
    // their one colleague — inject it straight into the running turn instead
    // of asking a conflict question nobody but them could answer anyway.
    // Group rooms (kind unset/'chat') keep the existing conflict_prompt path.
    const room = db.getRoomById(roomId)
    const directMerge = room?.kind === 'workbench'
    // …and when the runtime running that task can take the new instruction
    // WITHOUT being restarted (harness `turn/steer`), take that path instead.
    // The scheduler's merge works by aborting the turn and re-running it with a
    // combined prompt — correct, but it throws away everything the agent had
    // already done. Steering appends to the live turn, which is what the person
    // typing into their own workbench actually meant.
    if (directMerge) {
      const steer = nativeSteer.get(taskId)
      if (steer) {
        try {
          if (steer(prompt)) return true
        } catch (err) {
          console.error(`[agent] native steer failed for task ${taskId}; falling back to merge:`, err)
        }
      }
    }
    const result = scheduler.sendToThread({
      roomId,
      taskId,
      prompt,
      runPrompt: prompt,
      requestedBy,
      directMerge,
    })
    return result.ok
  }

  return {
    startTask,
    startTaskForAgent,
    startViaButler,
    startScheduledTask,
    cancelRoomTasks,
    sendToThread,
    cancelTask: (roomId, taskId, by) => {
      const ok = scheduler.cancelTask(roomId, taskId, by)
      // Cancelling voids whatever the task was waiting on a human for — a
      // suspended approval must not keep dangling once the task it belongs to
      // no longer exists to receive the answer.
      if (ok) cancelPendingApprovalsForTask(taskId)
      return ok
    },
    resolveConflict: (promptId, choice, by) => scheduler.resolveConflict(promptId, choice, by),
    resolveApproval,
    resolveCapability,
    listRoomTasks: (roomId) => scheduler.listRoomTasks(roomId),
    listActiveAgents: (roomId) => agents.listActive(roomId).map((a) => ({ id: a.id, name: a.name })),
    noteThreadMessage: (message, taskId) => {
      try {
        store.markThreadMessage(message.id, taskId, message.roomId, message.createdAt)
      } catch (err) {
        console.error(`[agent] failed to mark thread message ${message.id}:`, err)
      }
    },

    enqueue: (roomId, prompt, requestedBy) => {
      startTask(roomId, prompt, requestedBy)
    },
    enqueueViaButler: (roomId, prompt, requestedBy) => {
      startViaButler(roomId, prompt, requestedBy)
    },
  }
}
