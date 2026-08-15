// The scheduling loop: one `setInterval` that fires due schedules.
//
// ---------------------------------------------------------------------------
// WHAT FIRING MEANS
// ---------------------------------------------------------------------------
// It posts the schedule's prompt to the BUTLER, exactly as if a member had
// typed it in the room. Nothing downstream knows a timer was involved: the
// butler classifies it, picks a model, attaches skills, and reuses or hires a
// colleague. That is the entire product decision behind this feature — a
// schedule is a standing instruction, not a special kind of agent.
//
// ---------------------------------------------------------------------------
// MISSED RUNS ARE NOT REPLAYED. THIS IS DELIBERATE.
// ---------------------------------------------------------------------------
// A server that was down for a weekend holds a `next_run_at` from Friday. The
// catch-up pass on boot rolls that forward to the next FUTURE occurrence and
// logs how many firings were skipped. It never replays them.
//
// Replaying is the obviously wrong behaviour here: each firing spends real money
// on a model and posts a task into a room full of people. Coming back from a
// two-day outage to 48 hourly research tasks — all of them stale, all of them
// billed — is a worse failure than having missed them. The log line is what
// makes the gap visible to whoever cares.

import type { Schedule, User } from '../../../../packages/shared/src/protocol'
import type { Db } from '../db'
import { countMissedRuns, nextRunAt } from './cron'
import type { ScheduleStore } from './store'

/** Result of one firing, for the REST `/run` endpoint and for logs. */
export type FireResult =
  | { ok: true; taskId: string }
  | { ok: false; reason: 'not_found' | 'room_gone' | 'dispatch_failed'; error: string }

export interface ScheduleRunnerDeps {
  db: Db
  store: ScheduleStore
  /**
   * Hands the prompt to the butler and returns the task id it will run under.
   * Wired to `AgentManager.startScheduledTask` in index.ts. Returning null means
   * the room could not take the work at all (missing room, no provider).
   */
  dispatch: (input: { roomId: string; prompt: string; requestedBy: User }) => string | null
  /** How often to scan for due rows. Defaults to `config.scheduleTickMs`. */
  intervalMs?: number
  /** Injectable for tests. */
  now?: () => number
  /** Injectable for tests; defaults to console. */
  log?: (message: string) => void
}

export interface ScheduleRunner {
  /** Rolls missed runs forward, then starts the interval. Safe to call twice. */
  start(): void
  stop(): void
  /** One scan. Exposed so tests drive time explicitly instead of sleeping. */
  tick(): void
  /** Fires a schedule right now without touching its cron cadence. */
  runNow(scheduleId: string, by?: User | null): FireResult
  /** Recomputes `nextRunAt` for every enabled row, skipping (not replaying) misses. */
  catchUp(): void
  /** Stops every schedule in a room. Called when a room is archived. */
  stopRoom(roomId: string): number
}

export function createScheduleRunner(deps: ScheduleRunnerDeps): ScheduleRunner {
  const { db, store, dispatch } = deps
  const now = deps.now ?? (() => Date.now())
  const log = deps.log ?? ((message: string) => console.log(message))
  const intervalMs = Math.max(1_000, deps.intervalMs ?? 30_000)

  let timer: ReturnType<typeof setInterval> | null = null

  /** The person a scheduled task is attributed to: whoever created the schedule. */
  function requesterFor(schedule: Schedule): User {
    // The stored name is a snapshot; the live row wins so a rename shows up.
    const user = db.getUserById(schedule.createdBy)
    return user ?? { id: schedule.createdBy, name: schedule.createdByName || '定时任务' }
  }

  /**
   * Whether this schedule's room can still take work. An archived room's
   * `getRoomById` returns null (see ../db.ts), so this covers both deletion and
   * archiving without a second query.
   */
  function roomIsLive(roomId: string): boolean {
    try {
      return db.getRoomById(roomId) !== null
    } catch (err) {
      console.error(`[schedules] failed to look up room ${roomId}:`, err)
      return false
    }
  }

  /** Next occurrence strictly after `after`, or null when the expression is dead. */
  function computeNext(schedule: Schedule, after: number): number | null {
    try {
      return nextRunAt(schedule.cron, schedule.timezone, after)
    } catch (err) {
      console.error(
        `[schedules] schedule ${schedule.id} has an unusable cron/timezone ` +
          `("${schedule.cron}" / "${schedule.timezone}"); disabling it:`,
        err,
      )
      return null
    }
  }

  /**
   * Advances a row past `at`. A null result disables the row rather than leaving
   * it permanently due — a schedule that can never fire again is finished, and
   * keeping it enabled would make it a hot row in every single tick.
   */
  function scheduleNext(schedule: Schedule, at: number): void {
    const next = computeNext(schedule, at)
    if (next === null) {
      store.patch(schedule.id, { enabled: false, nextRunAt: null })
      log(`[schedules] ${schedule.id}（${schedule.label}）没有下一次触发时间，已停用`)
      return
    }
    store.patch(schedule.id, { nextRunAt: next })
  }

  function fire(schedule: Schedule, by?: User | null): FireResult {
    if (!roomIsLive(schedule.roomId)) {
      return { ok: false, reason: 'room_gone', error: '这个群已经不存在或已归档' }
    }
    const requestedBy = by ?? requesterFor(schedule)
    let taskId: string | null = null
    try {
      taskId = dispatch({ roomId: schedule.roomId, prompt: schedule.prompt, requestedBy })
    } catch (err) {
      console.error(`[schedules] dispatch failed for schedule ${schedule.id}:`, err)
      return {
        ok: false,
        reason: 'dispatch_failed',
        error: err instanceof Error ? err.message : String(err),
      }
    }
    if (!taskId) {
      return { ok: false, reason: 'dispatch_failed', error: '任务派发失败，请检查这个群的模型来源配置' }
    }
    store.patch(schedule.id, { lastRunAt: now(), lastTaskId: taskId })
    return { ok: true, taskId }
  }

  function tick(): void {
    const at = now()
    let due: Schedule[]
    try {
      due = store.listDue(at)
    } catch (err) {
      // A broken read must not kill the interval — the next tick retries.
      console.error('[schedules] failed to read due schedules:', err)
      return
    }

    for (const schedule of due) {
      try {
        if (!roomIsLive(schedule.roomId)) {
          // The room went away between the archive hook and this tick (or the
          // hook was never wired). Stop the schedule rather than firing into a
          // room nobody can see.
          store.patch(schedule.id, { enabled: false, nextRunAt: null })
          log(`[schedules] 群 ${schedule.roomId} 已不可用，停用定时任务 ${schedule.id}（${schedule.label}）`)
          continue
        }
        const result = fire(schedule)
        if (!result.ok) {
          log(`[schedules] ${schedule.id}（${schedule.label}）本次触发失败：${result.error}`)
        }
        // The cadence advances either way. A failed firing that kept its due
        // timestamp would retry every 30 seconds for as long as the failure
        // lasts, which is how a misconfigured room turns into a spend incident.
        scheduleNext(schedule, at)
      } catch (err) {
        console.error(`[schedules] unexpected error firing schedule ${schedule.id}:`, err)
        try {
          scheduleNext(schedule, at)
        } catch {
          /* already logged */
        }
      }
    }
  }

  function catchUp(): void {
    const at = now()
    let enabled: Schedule[]
    try {
      enabled = store.listEnabled()
    } catch (err) {
      console.error('[schedules] failed to read schedules on boot:', err)
      return
    }

    for (const schedule of enabled) {
      try {
        if (!roomIsLive(schedule.roomId)) {
          store.patch(schedule.id, { enabled: false, nextRunAt: null })
          log(`[schedules] 群 ${schedule.roomId} 已不可用，停用定时任务 ${schedule.id}（${schedule.label}）`)
          continue
        }

        const due = schedule.nextRunAt
        if (due !== undefined && due <= at) {
          // Count from the last known due time so the operator sees exactly how
          // much the downtime cost them in skipped runs.
          const missed = countMissedRuns(schedule.cron, schedule.timezone, due - 1, at)
          if (missed > 0) {
            log(
              `[schedules] ${schedule.id}（${schedule.label}）在服务停机期间错过了 ${missed} 次触发，` +
                `已全部跳过，只安排下一次。`,
            )
          }
        }
        scheduleNext(schedule, at)
      } catch (err) {
        console.error(`[schedules] failed to reschedule ${schedule.id} on boot:`, err)
      }
    }
  }

  return {
    start() {
      if (timer) return
      catchUp()
      timer = setInterval(() => {
        try {
          tick()
        } catch (err) {
          console.error('[schedules] tick failed:', err)
        }
      }, intervalMs)
      // Never hold the process open just for the scheduler.
      timer.unref?.()
    },

    stop() {
      if (!timer) return
      clearInterval(timer)
      timer = null
    },

    tick,
    catchUp,

    runNow(scheduleId, by) {
      const schedule = store.get(scheduleId)
      if (!schedule) return { ok: false, reason: 'not_found', error: '定时任务不存在' }
      // A manual run does NOT touch `nextRunAt`: "跑一次看看" must not shift the
      // cadence the room agreed on.
      return fire(schedule, by ?? null)
    },

    stopRoom(roomId) {
      try {
        return store.disableForRoom(roomId)
      } catch (err) {
        console.error(`[schedules] failed to stop schedules for room ${roomId}:`, err)
        return 0
      }
    },
  }
}
