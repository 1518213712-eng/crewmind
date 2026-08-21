// The task scheduler: work is assigned TO an agent, and an agent does one
// thing at a time.
//
// ---------------------------------------------------------------------------
// Model
// ---------------------------------------------------------------------------
// A *task* is one instruction given to one hired agent, and it runs a sequence
// of *turns*. `@小王 …` opens a task on 小王. If 小王 is already working, the
// new task queues behind the current one — the same way a second request to a
// colleague waits for the first. Two DIFFERENT agents never wait for each
// other: room parallelism is headcount, not a configured number.
//
// This inverts the previous design, where every `@agent` mention spawned a
// throwaway agent instance and a per-room cap decided how many could exist. The
// difference that matters is memory: an agent's session now hangs off the AGENT
// (agents/store.ts), so its second task continues the conversation its first
// task had. Serial execution per agent is not a constraint we work around — it
// is what makes a single continuous session coherent. You cannot have two turns
// open on one conversation.
//
// ---------------------------------------------------------------------------
// Concurrency control: two independent gates
// ---------------------------------------------------------------------------
// A queued task is admitted only when BOTH gates open:
//
//   1. Its agent's lane is idle.        (per-agent serialisation)
//   2. The server is below `maxParallel`. (machine protection, ACROSS all rooms)
//
// Gate 2 used to be per room and is now global: ten hired agents across three
// rooms must not be able to fork ten model processes at once. The two gates are
// deliberately not merged into one number — they answer different questions
// ("is this colleague free?" vs "can this machine take more work?") and mixing
// them produced the old behaviour where unrelated rooms throttled each other.
//
// `waiting` holds every queued task id in ARRIVAL order and the drain walks it
// front to back, SKIPPING tasks whose agent is busy rather than stopping at
// them. That skip is what prevents head-of-line blocking: a free slot must
// never sit idle because the oldest queued task happens to belong to a busy
// agent while a younger task's agent is free. Within one agent, strict FIFO is
// still enforced (`lane.queue[0] !== taskId` -> skip), so an agent's own work
// never overtakes itself.
//
// This module is deliberately free of runtime, DB and websocket imports: it
// takes a `SchedulerRunner` and an emit callback. That is what makes the whole
// state machine testable without spending a cent on a real model.

import { nanoid } from 'nanoid'
import type {
  AgentEvent,
  ConflictChoice,
  TaskStatus,
  TaskSummary,
  User,
} from '../../../../packages/shared/src/protocol'
import type { RunTaskResult } from '../agent/runtimes/types'
import { createContentionTracker, type ContentionTracker } from './contention'
import type { TaskStore } from './store'

/** One turn handed to the runner. */
export interface TurnContext {
  taskId: string
  roomId: string
  /** Human-readable instruction, as shown on cards. */
  prompt: string
  /** What is actually sent to the model (may carry injected chat context). */
  runPrompt: string
  requestedBy: User
  model: string
  providerId?: string
  /** The hired agent doing this work. Absent only on the legacy unassigned path. */
  agentMemberId?: string
  agentName?: string
  /** 1-based; > 1 means a follow-up / merge / replace turn in the same thread. */
  turn: number
  /** When this turn began — the cutoff for "files this turn touched". */
  startedAt: number
  signal: AbortSignal
}

export interface TurnOutcome {
  ok: boolean
  error?: string
  /**
   * The runtime's full result, when there was one. The scheduler only ever
   * reads `ok`; this rides along so `publishTurn` can emit cost/usage/reply
   * without the scheduler having to model any of it.
   */
  result?: RunTaskResult
}

/**
 * How a turn ended, from the scheduler's point of view:
 *   normal    — ran to completion; publish task_done / task_error.
 *   restarted — aborted on purpose by merge/replace; the thread continues, so
 *               the aborted attempt must NOT be reported as a failure.
 *   cancelled — aborted by a human; `task_cancelled` was already emitted.
 */
export type TurnDisposition = 'normal' | 'restarted' | 'cancelled'

export interface SchedulerRunner {
  /** Runs one turn to completion. Must resolve, never reject. */
  runTurn(ctx: TurnContext): Promise<TurnOutcome>
  /** Publishes the turn's result (events, chat reply, file scan) per disposition. */
  publishTurn(ctx: TurnContext, outcome: TurnOutcome, disposition: TurnDisposition): void
}

export interface SchedulerDeps {
  store: TaskStore
  runner: SchedulerRunner
  emit(roomId: string, event: AgentEvent): void
  /** Posts a `kind: 'system'` ChatMessage into the room. Used for audit trails. */
  postSystemMessage(roomId: string, text: string, threadId?: string): void
  broadcastTaskUpdate(task: TaskSummary): void
  /** SERVER-WIDE ceiling on concurrent turns. See the header note. */
  maxParallel: number
  conflictTimeoutMs: number
  now?: () => number
}

export interface StartTaskInput {
  taskId?: string
  roomId: string
  prompt: string
  runPrompt: string
  requestedBy: User
  model: string
  providerId?: string
  /**
   * The hired agent this work is assigned to. Tasks sharing an agent run one at
   * a time; tasks on different agents run in parallel. Omitted only by the
   * legacy path with no agent at all, which then gets a private lane keyed by
   * its own task id (i.e. it serialises with nothing).
   */
  agentMemberId?: string
  agentName?: string
}

export interface ThreadMessageInput {
  roomId: string
  taskId: string
  prompt: string
  runPrompt: string
  requestedBy: User
  /**
   * 路线 1 · workbench steer (2026-08-21, protocol.ts "Work items &
   * approvals" section header): in a workbench room, a message carrying the
   * running task's threadId is injected directly — the merge implementation
   * (mergeTurn below), skipping conflict arbitration entirely. There is only
   * ever one person in a workbench room, so "who gets asked" never arises.
   * Group rooms leave this unset/false and keep the existing conflict_prompt
   * behavior. The caller (manager.ts) decides this from `Room.kind`.
   */
  directMerge?: boolean
}

export type ThreadMessageResult =
  | { ok: true; outcome: 'conflict'; promptId: string }
  | { ok: true; outcome: 'queued-behind-start' | 'resumed' | 'merged' }
  | { ok: false; reason: 'not_found' }

/** What `startTask` did, so the caller can explain it in the room. */
export interface StartTaskResult {
  taskId: string
  /** 'running' | 'queued'. A queued task means its agent was busy or the server was full. */
  status: 'running' | 'queued'
  /** Set when the agent was already working: the id of the task it is working ON. */
  busyWithTaskId?: string
  /** Set when a `conflict_prompt` was opened because the agent was busy. */
  conflictPromptId?: string
}

interface Turn {
  prompt: string
  runPrompt: string
  requestedBy: User
}

interface PendingConflict {
  promptId: string
  /** The RUNNING task the question is about. */
  taskId: string
  roomId: string
  next: Turn
  /**
   * Set when the conflict came from a NEW task opened on a busy agent (rather
   * than a second message inside one thread). The new task already exists and
   * is already queued, so 'queue' is a no-op and merge/replace have to reach
   * over and cancel it.
   */
  newTaskId?: string
  timer: ReturnType<typeof setTimeout> | null
}

interface TaskEntry {
  taskId: string
  roomId: string
  status: TaskStatus
  prompt: string
  runPrompt: string
  requestedBy: User
  model: string
  providerId?: string
  agentMemberId?: string
  agentName?: string
  createdAt: number
  queuePosition?: number
  turn: number
  abort: AbortController | null
  /** Instructions to run after the current turn, in order. */
  followUps: Turn[]
  /** Set by merge/replace: abort the current turn and continue with this one. */
  restart: Turn | null
  /** Name of whoever cancelled; non-null means the thread is finished. */
  cancelledBy: string | null
  conflict: PendingConflict | null
}

/** One agent's serial execution lane. Also used, privately, by unassigned tasks. */
interface Lane {
  key: string
  /** The task currently occupying this agent, if any. */
  running: string | null
  /** Task ids waiting for this agent, in arrival order. */
  queue: string[]
}

interface RoomState {
  tasks: Map<string, TaskEntry>
}

/** Terminal tasks kept in memory per room, so a busy room's map can't grow forever. */
const MAX_REMEMBERED_TASKS_PER_ROOM = 200

export interface TaskScheduler {
  /**
   * Opens a NEW task on an agent. Runs immediately when that agent is idle and
   * the server has a slot; otherwise queues. When the agent is mid-task this
   * also opens a `conflict_prompt` asking whether to queue, merge or replace.
   */
  startTask(input: StartTaskInput): StartTaskResult
  /** Routes an instruction into an EXISTING task thread. */
  sendToThread(input: ThreadMessageInput): ThreadMessageResult
  /** Stops a running or queued task. Anyone may cancel; it is always attributed. */
  cancelTask(roomId: string, taskId: string, by: User): boolean
  /** Answers a `conflict_prompt`. Returns false if it already expired or was answered. */
  resolveConflict(promptId: string, choice: ConflictChoice, by: User): boolean
  /** Records a file write and emits `file_contention` against other live tasks. */
  noteFileTouch(roomId: string, taskId: string, relPath: string): void
  listRoomTasks(roomId: string): TaskSummary[]
  getTask(taskId: string): TaskSummary | null
  /** The task an agent is running right now, if any. */
  runningTaskOfAgent(agentMemberId: string): TaskSummary | null
  /** How many tasks are queued for an agent. */
  queueDepthOfAgent(agentMemberId: string): number
  /**
   * Turns running RIGHT NOW, across every room, and the ceiling they run under.
   *
   * Read by the butler's hire rule: headcount is the only thing that buys
   * parallelism, so hiring is justified exactly when every colleague is busy AND
   * the machine could actually run one more turn. When `running >= max` a new
   * hire would sit in the queue like everybody else — a permanent extra name in
   * the roster bought for nothing — so the butler queues instead.
   */
  capacity(): { running: number; max: number }
  /** Clears pending conflict timers. For tests and graceful shutdown. */
  dispose(): void
}

export function createTaskScheduler(deps: SchedulerDeps): TaskScheduler {
  const { store, runner, emit, postSystemMessage, broadcastTaskUpdate } = deps
  const now = deps.now ?? (() => Date.now())
  const maxParallel = Math.max(1, deps.maxParallel)

  const rooms = new Map<string, RoomState>()
  const tasksById = new Map<string, TaskEntry>()
  const conflicts = new Map<string, PendingConflict>()
  const contention: ContentionTracker = createContentionTracker()

  /** agentMemberId (or `task:<id>` for unassigned work) -> lane. */
  const lanes = new Map<string, Lane>()
  /** Every queued task id, in global arrival order. Drives cross-agent fairness. */
  const waiting: string[] = []
  let runningCount = 0

  function roomState(roomId: string): RoomState {
    let state = rooms.get(roomId)
    if (!state) {
      state = { tasks: new Map() }
      rooms.set(roomId, state)
    }
    return state
  }

  /**
   * A task with no agent gets a lane of its own so it serialises with nothing.
   * That is the honest translation of "this work was never assigned to anybody"
   * — it must not silently share a queue with unrelated unassigned work.
   */
  function laneKeyOf(entry: TaskEntry): string {
    return entry.agentMemberId ?? `task:${entry.taskId}`
  }

  function laneFor(entry: TaskEntry): Lane {
    const key = laneKeyOf(entry)
    let lane = lanes.get(key)
    if (!lane) {
      lane = { key, running: null, queue: [] }
      lanes.set(key, lane)
    }
    return lane
  }

  function dropLaneIfIdle(lane: Lane) {
    if (lane.running === null && lane.queue.length === 0) lanes.delete(lane.key)
  }

  function summaryOf(entry: TaskEntry): TaskSummary {
    const summary: TaskSummary = {
      taskId: entry.taskId,
      roomId: entry.roomId,
      status: entry.status,
      prompt: entry.prompt,
      requestedBy: entry.requestedBy.name,
      requestedById: entry.requestedBy.id,
      model: entry.model,
      createdAt: entry.createdAt,
    }
    if (entry.providerId) summary.providerId = entry.providerId
    if (entry.agentMemberId) summary.agentMemberId = entry.agentMemberId
    if (entry.agentName) summary.agentName = entry.agentName
    if (entry.status === 'queued' && entry.queuePosition !== undefined) {
      summary.queuePosition = entry.queuePosition
    }
    return summary
  }

  /** Persists the row and pushes a `task_update` to the room. */
  function publishTask(entry: TaskEntry) {
    try {
      store.upsertTask({
        taskId: entry.taskId,
        roomId: entry.roomId,
        status: entry.status,
        prompt: entry.prompt,
        requestedBy: entry.requestedBy.name,
        requestedById: entry.requestedBy.id,
        model: entry.model,
        providerId: entry.providerId,
        agentMemberId: entry.agentMemberId,
        agentName: entry.agentName,
        createdAt: entry.createdAt,
      })
    } catch (err) {
      // Persistence is for reload/history only; never let it stop a live task.
      console.error(`[tasks] failed to persist task ${entry.taskId}:`, err)
    }
    broadcastTaskUpdate(summaryOf(entry))
  }

  function pruneRoom(state: RoomState) {
    if (state.tasks.size <= MAX_REMEMBERED_TASKS_PER_ROOM) return
    const terminal = [...state.tasks.values()]
      .filter((e) => e.status === 'done' || e.status === 'error' || e.status === 'cancelled')
      .sort((a, b) => a.createdAt - b.createdAt)
    let excess = state.tasks.size - MAX_REMEMBERED_TASKS_PER_ROOM
    for (const entry of terminal) {
      if (excess <= 0) break
      state.tasks.delete(entry.taskId)
      tasksById.delete(entry.taskId)
      excess--
    }
  }

  // --- queue admission -----------------------------------------------------

  /**
   * Re-numbers queued tasks and broadcasts only the ones whose position moved.
   *
   * The position is 1-based WITHIN THE AGENT'S OWN QUEUE, because that is the
   * number a human can act on: "你在小王那儿排第 2" tells you to wait or to ask
   * somebody else, whereas a global position across unrelated rooms would be
   * noise. A task held up purely by the server-wide ceiling therefore shows
   * position 1 — its agent is free and it is next in line — which is accurate.
   */
  function syncQueuePositions() {
    for (const lane of lanes.values()) {
      lane.queue.forEach((taskId, index) => {
        const entry = tasksById.get(taskId)
        if (!entry) return
        const position = index + 1
        if (entry.queuePosition === position) return
        entry.queuePosition = position
        broadcastTaskUpdate(summaryOf(entry))
      })
    }
  }

  function startRunning(entry: TaskEntry, lane: Lane) {
    lane.running = entry.taskId
    runningCount += 1
    entry.status = 'running'
    entry.queuePosition = undefined
    publishTask(entry)
    void drive(entry)
  }

  function enqueue(entry: TaskEntry, lane: Lane) {
    lane.queue.push(entry.taskId)
    waiting.push(entry.taskId)
    entry.status = 'queued'
    entry.queuePosition = lane.queue.length
    emit(entry.roomId, {
      type: 'task_queued',
      taskId: entry.taskId,
      roomId: entry.roomId,
      prompt: entry.prompt,
      requestedBy: entry.requestedBy.name,
      queuePosition: entry.queuePosition,
      createdAt: now(),
    })
    publishTask(entry)
  }

  /**
   * Puts a task into the world: straight to running when its agent is idle AND
   * the server has a slot, otherwise onto the tail of its agent's queue.
   */
  function admit(entry: TaskEntry): 'running' | 'queued' {
    const lane = laneFor(entry)
    if (lane.running === null && lane.queue.length === 0 && runningCount < maxParallel) {
      startRunning(entry, lane)
      return 'running'
    }
    enqueue(entry, lane)
    return 'queued'
  }

  function removeFromWaiting(taskId: string) {
    const index = waiting.indexOf(taskId)
    if (index !== -1) waiting.splice(index, 1)
  }

  /**
   * Admits whatever is now eligible. Walks the global arrival order and skips —
   * rather than stops at — anything still blocked, so one busy agent's backlog
   * cannot strand a free slot that another agent could use.
   */
  function drain() {
    let i = 0
    while (i < waiting.length && runningCount < maxParallel) {
      const taskId = waiting[i]
      if (taskId === undefined) break
      const entry = tasksById.get(taskId)
      // Cancelled/pruned while queued: forget it and re-check this index.
      if (!entry || entry.status !== 'queued') {
        waiting.splice(i, 1)
        continue
      }
      const lane = laneFor(entry)
      // Gate 1: this agent is mid-task, or an older task of its own is ahead.
      if (lane.running !== null || lane.queue[0] !== taskId) {
        i++
        continue
      }
      waiting.splice(i, 1)
      lane.queue.shift()
      startRunning(entry, lane)
    }
    syncQueuePositions()
  }

  function releaseSlot(entry: TaskEntry) {
    const lane = lanes.get(laneKeyOf(entry))
    if (lane && lane.running === entry.taskId) {
      lane.running = null
      runningCount = Math.max(0, runningCount - 1)
      dropLaneIfIdle(lane)
    }
    drain()
  }

  // --- the per-task drive loop ---------------------------------------------

  async function drive(entry: TaskEntry) {
    const state = roomState(entry.roomId)
    try {
      // Loops once per turn. A task keeps its agent across turns: follow-ups and
      // restarts belong to the same thread and must not re-queue behind others.
      for (;;) {
        entry.turn += 1
        const abort = new AbortController()
        entry.abort = abort
        const startedAt = now()

        const ctx: TurnContext = {
          taskId: entry.taskId,
          roomId: entry.roomId,
          prompt: entry.prompt,
          runPrompt: entry.runPrompt,
          requestedBy: entry.requestedBy,
          model: entry.model,
          providerId: entry.providerId,
          agentMemberId: entry.agentMemberId,
          agentName: entry.agentName,
          turn: entry.turn,
          startedAt,
          signal: abort.signal,
        }

        emit(entry.roomId, {
          type: 'task_started',
          taskId: entry.taskId,
          roomId: entry.roomId,
          prompt: entry.prompt,
          requestedBy: entry.requestedBy.name,
          model: entry.model,
          createdAt: startedAt,
          ...(entry.providerId ? { providerId: entry.providerId } : {}),
        })

        let outcome: TurnOutcome
        try {
          outcome = await runner.runTurn(ctx)
        } catch (err) {
          // The runner contract says "never reject", but a thrown error must
          // still end the turn cleanly rather than strand the agent's lane.
          outcome = { ok: false, error: err instanceof Error ? err.message : String(err) }
        }
        entry.abort = null

        // An unanswered conflict has outlived the instruction it was about, so
        // there is nothing left to conflict with: settle it as the documented
        // default and let the new instruction run as the next turn.
        if (entry.conflict) settleConflict(entry.conflict, 'queue', null)

        // Cancellation outranks a restart: someone stopped the thread.
        if (entry.cancelledBy !== null) {
          runner.publishTurn(ctx, outcome, 'cancelled')
          entry.status = 'cancelled'
          break
        }

        if (entry.restart) {
          const next = entry.restart
          entry.restart = null
          runner.publishTurn(ctx, outcome, 'restarted')
          applyTurn(entry, next)
          continue
        }

        runner.publishTurn(ctx, outcome, 'normal')

        const next = entry.followUps.shift()
        if (next) {
          applyTurn(entry, next)
          continue
        }

        entry.status = outcome.ok ? 'done' : 'error'
        break
      }
    } catch (err) {
      console.error(`[tasks] unexpected scheduler error on task ${entry.taskId}:`, err)
      entry.status = 'error'
    } finally {
      entry.abort = null
      contention.release(entry.roomId, entry.taskId)
      publishTask(entry)
      pruneRoom(state)
      releaseSlot(entry)
    }
  }

  function applyTurn(entry: TaskEntry, turn: Turn) {
    entry.prompt = turn.prompt
    entry.runPrompt = turn.runPrompt
    entry.requestedBy = turn.requestedBy
  }

  // --- conflicts -----------------------------------------------------------

  /**
   * Discards a task that is still QUEUED, without pretending a turn ran. Used
   * when a conflict resolution folds a queued task into the running one.
   */
  function discardQueued(entry: TaskEntry, by: User | null) {
    const lane = lanes.get(laneKeyOf(entry))
    if (lane) {
      const index = lane.queue.indexOf(entry.taskId)
      if (index !== -1) lane.queue.splice(index, 1)
      dropLaneIfIdle(lane)
    }
    removeFromWaiting(entry.taskId)
    entry.cancelledBy = by?.name ?? '系统'
    entry.followUps.length = 0
    entry.restart = null
    entry.status = 'cancelled'
    entry.queuePosition = undefined
    emit(entry.roomId, {
      type: 'task_cancelled',
      taskId: entry.taskId,
      roomId: entry.roomId,
      cancelledBy: entry.cancelledBy,
      createdAt: now(),
    })
    publishTask(entry)
  }

  /**
   * Emits `conflict_resolved` and applies the choice. Shared by the human path
   * (`resolveConflict`) and both default paths (timeout, turn outlived it).
   */
  function settleConflict(pending: PendingConflict, choice: ConflictChoice, by: User | null) {
    if (!conflicts.has(pending.promptId)) return
    conflicts.delete(pending.promptId)
    if (pending.timer) clearTimeout(pending.timer)
    pending.timer = null

    const entry = tasksById.get(pending.taskId)
    if (entry?.conflict?.promptId === pending.promptId) entry.conflict = null

    emit(pending.roomId, {
      type: 'conflict_resolved',
      promptId: pending.promptId,
      taskId: pending.taskId,
      roomId: pending.roomId,
      choice,
      resolvedBy: by ? by.name : null,
      createdAt: now(),
    })

    if (!entry || entry.cancelledBy !== null) return

    // --- the "agent is busy" flavour: the new instruction is already a real,
    // already-queued task, so the choices act on TWO tasks rather than one.
    if (pending.newTaskId) {
      const incoming = tasksById.get(pending.newTaskId)
      // 'queue' is what already happened when the task was admitted.
      if (choice === 'queue') return
      if (!incoming || incoming.status !== 'queued') {
        // The running task finished while the question was open and the new one
        // already started (or was cancelled). Merging or replacing now would
        // abort work the asker never intended to touch.
        postSystemMessage(
          pending.roomId,
          '你选择的处理方式已经来不及执行了：上一条指令在你回答之前就已结束，新指令按原计划单独执行。',
          pending.newTaskId,
        )
        return
      }

      if (choice === 'replace') {
        // Stop what the agent is doing; the queued task drains in on its own.
        cancelTask(entry.roomId, entry.taskId, by ?? incoming.requestedBy)
        return
      }

      // merge: fold the queued instruction into the running task and drop the
      // duplicate task, so the room is left with one thread rather than two.
      const merged = mergeTurn(entry, {
        prompt: incoming.prompt,
        runPrompt: incoming.runPrompt,
        requestedBy: incoming.requestedBy,
      })
      discardQueued(incoming, by)
      entry.restart = merged
      postSystemMessage(
        pending.roomId,
        `已按「合并」处理：${entry.agentName ?? 'agent'} 正在执行的指令被中止，` +
          '并以「原指令 + 追加要求」在同一任务线程中重新执行；新开的那条任务已合并进来。',
        entry.taskId,
      )
      entry.abort?.abort()
      return
    }

    // --- the in-thread flavour: a second message inside one task ------------
    if (choice === 'queue') {
      entry.followUps.push(pending.next)
      return
    }

    if (choice === 'replace') {
      entry.restart = pending.next
      entry.abort?.abort()
      return
    }

    // merge — see the note on MERGE SEMANTICS below.
    const merged = mergeTurn(entry, pending.next)
    entry.restart = merged
    postSystemMessage(
      pending.roomId,
      `已按「合并」处理：终止 ${entry.requestedBy.name} 正在执行的指令，并以「原指令 + 追加要求」在同一任务线程中重新执行。`,
      pending.taskId,
    )
    entry.abort?.abort()
  }

  /**
   * MERGE SEMANTICS.
   *
   * "Feed it to the running agent as an additional requirement" is not
   * something any of the three runtimes can literally do — none of them accept
   * an injected message mid-run (the Claude SDK stream and the Codex CLI are
   * both fire-and-forget for the duration of a turn). So merge is implemented
   * as: abort the current turn, then re-run ORIGINAL + ADDITION as one combined
   * instruction on the SAME session.
   *
   * The session is what makes this acceptable rather than merely a restart: the
   * agent still has everything it did in the aborted attempt in its history, so
   * the re-run continues from what it learned instead of starting cold. What is
   * genuinely lost is partial work that lived only in the aborted process, and
   * the tokens already spent on it — which is exactly why `conflict_resolved`
   * is followed by an explicit system message in the room.
   */
  function mergeTurn(entry: TaskEntry, next: Turn): Turn {
    return {
      prompt: `${entry.prompt}\n【追加】${next.prompt}`,
      runPrompt: [
        '【合并指令】你上一条指令在执行中途被追加了新的要求，已中止并重新下发。',
        '请结合你在同一会话中已经做过的工作，按下面合并后的完整要求继续完成，不要从零重来。',
        '',
        '【原指令】',
        entry.prompt,
        '',
        '【追加要求】',
        next.prompt,
      ].join('\n'),
      requestedBy: next.requestedBy,
    }
  }

  function openConflict(entry: TaskEntry, next: Turn, askedOf: User, newTaskId?: string): string {
    // A second conflict while one is still open would leave two questions about
    // the same running instruction. Settle the older one as the default first,
    // so its instruction is safely queued and only the newest one is asked.
    if (entry.conflict) settleConflict(entry.conflict, 'queue', null)

    const promptId = nanoid()
    const createdAt = now()
    const expiresAt = createdAt + deps.conflictTimeoutMs

    const pending: PendingConflict = {
      promptId,
      taskId: entry.taskId,
      roomId: entry.roomId,
      next,
      ...(newTaskId ? { newTaskId } : {}),
      timer: null,
    }

    // Nobody answering must never stall the thread — the documented fallback is
    // 'queue', with resolvedBy null to mark it as a default rather than a choice.
    if (deps.conflictTimeoutMs > 0) {
      pending.timer = setTimeout(() => settleConflict(pending, 'queue', null), deps.conflictTimeoutMs)
      pending.timer.unref?.()
    }

    entry.conflict = pending
    conflicts.set(promptId, pending)

    emit(entry.roomId, {
      type: 'conflict_prompt',
      promptId,
      taskId: entry.taskId,
      roomId: entry.roomId,
      askedOfId: askedOf.id,
      runningPrompt: entry.prompt,
      newPrompt: next.prompt,
      expiresAt,
      createdAt,
    })

    return promptId
  }

  // --- public API ----------------------------------------------------------

  function startTask(input: StartTaskInput): StartTaskResult {
    const taskId = input.taskId ?? nanoid()
    const entry: TaskEntry = {
      taskId,
      roomId: input.roomId,
      status: 'queued',
      prompt: input.prompt,
      runPrompt: input.runPrompt,
      requestedBy: input.requestedBy,
      model: input.model,
      providerId: input.providerId,
      agentMemberId: input.agentMemberId,
      agentName: input.agentName,
      createdAt: now(),
      turn: 0,
      abort: null,
      followUps: [],
      restart: null,
      cancelledBy: null,
      conflict: null,
    }
    const state = roomState(input.roomId)
    state.tasks.set(taskId, entry)
    tasksById.set(taskId, entry)

    // Captured BEFORE admission: whether this agent was already mid-task is the
    // trigger for arbitration, and admitting the task changes the lane.
    const busyWith = input.agentMemberId ? lanes.get(input.agentMemberId)?.running ?? null : null
    const status = admit(entry)

    const result: StartTaskResult = { taskId, status }
    if (!busyWith) return result

    const running = tasksById.get(busyWith)
    if (!running || running.status !== 'running') return result
    result.busyWithTaskId = busyWith

    // Conflict arbitration moved with the concurrency model. It used to fire
    // when a second instruction landed inside one task thread; it now also
    // fires when an agent that is ALREADY WORKING is handed something else,
    // because that is the same human situation — you interrupted a colleague —
    // and the same three answers apply. The new task is admitted first, so
    // 'queue' (and the 15s no-answer default) is already in effect and nothing
    // stalls waiting for a reply that may never come.
    if (status === 'queued') {
      result.conflictPromptId = openConflict(
        running,
        { prompt: entry.prompt, runPrompt: entry.runPrompt, requestedBy: entry.requestedBy },
        entry.requestedBy,
        taskId,
      )
    }
    return result
  }

  function sendToThread(input: ThreadMessageInput): ThreadMessageResult {
    const entry = tasksById.get(input.taskId)
    if (!entry || entry.roomId !== input.roomId) return { ok: false, reason: 'not_found' }

    const next: Turn = {
      prompt: input.prompt,
      runPrompt: input.runPrompt,
      requestedBy: input.requestedBy,
    }

    // Only a RUNNING task has an instruction in flight to conflict with.
    if (entry.status === 'running') {
      // workbench steer: inject directly via the merge implementation, no
      // conflict_prompt. See the note on ThreadMessageInput.directMerge.
      if (input.directMerge) {
        const merged = mergeTurn(entry, next)
        entry.restart = merged
        postSystemMessage(
          entry.roomId,
          `已将新指令追加进当前任务：${entry.agentName ?? 'agent'} 正在执行的指令被中止，` +
            '并以「原指令 + 追加要求」在同一任务线程中重新执行。',
          entry.taskId,
        )
        entry.abort?.abort()
        return { ok: true, outcome: 'merged' }
      }
      const promptId = openConflict(entry, next, input.requestedBy)
      return { ok: true, outcome: 'conflict', promptId }
    }

    // Still waiting for a slot: the extra instruction simply becomes the second
    // turn of a thread that hasn't spoken yet. No arbitration needed.
    if (entry.status === 'queued') {
      entry.followUps.push(next)
      return { ok: true, outcome: 'queued-behind-start' }
    }

    // done / error / cancelled — reopen the thread on the same session. This is
    // what makes a task a durable place to keep talking rather than a one-shot.
    entry.cancelledBy = null
    applyTurn(entry, next)
    admit(entry)
    return { ok: true, outcome: 'resumed' }
  }

  function cancelTask(roomId: string, taskId: string, by: User): boolean {
    const entry = tasksById.get(taskId)
    if (!entry || entry.roomId !== roomId) return false
    if (entry.status !== 'running' && entry.status !== 'queued') return false

    if (entry.conflict) settleConflict(entry.conflict, 'queue', null)

    entry.cancelledBy = by.name
    entry.followUps.length = 0
    entry.restart = null

    emit(roomId, {
      type: 'task_cancelled',
      taskId,
      roomId,
      cancelledBy: by.name,
      createdAt: now(),
    })

    // Cancelling is a social act, not just a technical one: everybody may do it,
    // so everybody gets to see who did it to whom. The event drives the card;
    // this message puts it in the transcript where it can't be missed.
    const owner = entry.requestedBy
    postSystemMessage(
      roomId,
      by.id === owner.id ? `${by.name} 终止了自己的任务` : `${by.name} 终止了 ${owner.name} 的任务`,
      taskId,
    )

    if (entry.status === 'queued') {
      const lane = lanes.get(laneKeyOf(entry))
      if (lane) {
        const index = lane.queue.indexOf(taskId)
        if (index !== -1) lane.queue.splice(index, 1)
        dropLaneIfIdle(lane)
      }
      removeFromWaiting(taskId)
      entry.status = 'cancelled'
      entry.queuePosition = undefined
      publishTask(entry)
      // A freed queue slot may let the next task in — and if the cancelled task
      // was the only thing keeping this agent's lane occupied, its successor
      // starts immediately.
      drain()
      return true
    }

    // Running: abort the in-flight turn. The drive loop sees `cancelledBy`,
    // suppresses the failure that the abort produces, marks the task cancelled
    // and releases both gates.
    entry.abort?.abort()
    return true
  }

  function resolveConflict(promptId: string, choice: ConflictChoice, by: User): boolean {
    const pending = conflicts.get(promptId)
    if (!pending) return false
    settleConflict(pending, choice, by)
    return true
  }

  function noteFileTouch(roomId: string, taskId: string, relPath: string) {
    const entry = tasksById.get(taskId)
    if (!entry || entry.status !== 'running') return
    for (const clash of contention.note(roomId, taskId, relPath)) {
      emit(roomId, {
        type: 'file_contention',
        taskId,
        roomId,
        relPath: clash.relPath,
        otherTaskId: clash.otherTaskId,
        createdAt: now(),
      })
    }
  }

  function listRoomTasks(roomId: string): TaskSummary[] {
    // Live entries win over persisted rows: the DB copy of a running task is a
    // snapshot from its last state change and has no queue position.
    const merged = new Map<string, TaskSummary>()
    let persisted: TaskSummary[] = []
    try {
      persisted = store.listRoomTasks(roomId)
    } catch (err) {
      console.error(`[tasks] failed to list persisted tasks for room ${roomId}:`, err)
    }
    for (const task of persisted) merged.set(task.taskId, task)
    for (const entry of roomState(roomId).tasks.values()) merged.set(entry.taskId, summaryOf(entry))
    return [...merged.values()].sort((a, b) => a.createdAt - b.createdAt)
  }

  function getTask(taskId: string): TaskSummary | null {
    const entry = tasksById.get(taskId)
    return entry ? summaryOf(entry) : null
  }

  function dispose() {
    for (const pending of conflicts.values()) {
      if (pending.timer) clearTimeout(pending.timer)
    }
    conflicts.clear()
  }

  return {
    startTask,
    sendToThread,
    cancelTask,
    resolveConflict,
    noteFileTouch,
    listRoomTasks,
    getTask,
    runningTaskOfAgent(agentMemberId) {
      const taskId = lanes.get(agentMemberId)?.running
      if (!taskId) return null
      const entry = tasksById.get(taskId)
      return entry ? summaryOf(entry) : null
    },
    queueDepthOfAgent: (agentMemberId) => lanes.get(agentMemberId)?.queue.length ?? 0,
    capacity: () => ({ running: runningCount, max: maxParallel }),
    dispose,
  }
}
