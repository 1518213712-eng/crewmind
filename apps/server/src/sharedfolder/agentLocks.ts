// Making an agent yield to a human who is editing a file.
//
// ===========================================================================
// READ THIS BEFORE TRUSTING IT: this is best effort, not mutual exclusion.
// ===========================================================================
//
// The product rule is "人优先" — while a person has a file open in the editor,
// the agent waits. Implementing that as a real lock is not possible with the
// runtimes we have, for a structural reason:
//
//   A runtime reports a file write through `onToolUse` AFTER the write has
//   already happened. There is no hook before the bytes hit the disk, and no
//   runtime accepts a veto. By the time we learn a task touched a locked file,
//   the file is touched.
//
// So what actually exists is two weaker things, and it is worth being precise
// about which is which:
//
//   1. A PRE-FLIGHT WAIT (`pendingLockWaits` + `waitForLocksToClear`). Before a
//      turn starts, we look for locked files whose names appear in the
//      instruction and wait for those locks to clear. This catches the common,
//      real case — "@agent 把 方案.docx 的第二节改一下" while someone has 方案.docx
//      open — and nothing else. It is a TEXT MATCH against the instruction: an
//      instruction that says "update the spec" without naming a file, or that
//      makes the agent discover the path itself, sails straight through.
//
//   2. A POST-HOC WARNING. When a write to a locked file is reported, the room
//      gets a `file_lock_wait` event after the fact. It informs; it prevents
//      nothing.
//
// What keeps this honest overall is NOT the lock — it is the version store.
// The human's editor saves through the OnlyOffice callback, which captures an
// immutable snapshot of their version (see ./onlyoffice.ts). An agent that
// overwrites them destroys nothing permanently; the human's bytes are already
// in the version history and restorable.
//
// The wait is also bounded (`CREWMIND_FILE_LOCK_WAIT_MS`, default 5 minutes)
// and then proceeds anyway. An unbounded wait would let one forgotten browser
// tab stall a room's agents indefinitely, which is a worse failure than the
// one it prevents.

import type { FileLock } from '../../../../packages/shared/src/protocol'
import type { Db } from '../db'
import { getLock, listRoomLocks } from './locks'

export interface PendingLockWait {
  relPath: string
  lock: FileLock
}

/**
 * Locked files that `prompt` appears to talk about.
 *
 * Direction of the match matters: we iterate the (small, known) set of locked
 * paths and look for each in the prompt, rather than trying to parse filenames
 * out of free-form Chinese/English text. That keeps false positives to
 * near-zero — the cost is false negatives, which this module openly accepts.
 */
export function pendingLockWaits(db: Db, roomId: string, prompt: string): PendingLockWait[] {
  const locks = listRoomLocks(db, roomId)
  if (locks.size === 0) return []

  const haystack = prompt.toLowerCase()
  const out: PendingLockWait[] = []
  for (const [relPath, lock] of locks) {
    const lower = relPath.toLowerCase()
    const basename = lower.slice(lower.lastIndexOf('/') + 1)
    // The basename alone is enough to match: people say "方案.docx", not
    // "outputs/方案.docx". Very short basenames are skipped — a file called
    // "a.md" would match almost any sentence containing "a.md" as a substring
    // of a longer word.
    if (haystack.includes(lower) || (basename.length >= 4 && haystack.includes(basename))) {
      out.push({ relPath, lock })
    }
  }
  return out
}

export interface WaitOptions {
  db: Db
  roomId: string
  relPaths: string[]
  /** Total budget across all paths. The wait ends when it elapses, whatever is still locked. */
  timeoutMs: number
  pollMs?: number
  /** Task cancellation. An aborted wait returns immediately. */
  signal?: AbortSignal
  now?: () => number
}

export interface WaitOutcome {
  relPath: string
  /** true when the lock actually cleared; false when we gave up and ran anyway. */
  proceeded: boolean
}

const DEFAULT_POLL_MS = 3_000

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve()
      return
    }
    // Deliberately NOT unref'd. The caller is holding a scheduler slot and is
    // going to run as soon as this resolves, so the wait has to actually keep
    // the loop alive — an unref'd poll silently never resumes if it is the only
    // thing pending. It stays bounded by the caller's timeout and by `signal`.
    const timer = setTimeout(finish, ms)
    function finish() {
      clearTimeout(timer)
      signal?.removeEventListener('abort', finish)
      resolve()
    }
    signal?.addEventListener('abort', finish, { once: true })
  })
}

/**
 * Polls until every path in `relPaths` is unlocked, the budget runs out, or the
 * task is cancelled. Returns one outcome per path so the caller can emit an
 * accurate `file_lock_resolved` for each.
 *
 * Polling rather than waiting on a signal is deliberate: locks expire by
 * timestamp and can also be released by the OnlyOffice callback in a different
 * request, so there is no single place that could reliably notify us.
 */
export async function waitForLocksToClear(opts: WaitOptions): Promise<WaitOutcome[]> {
  const now = opts.now ?? (() => Date.now())
  const pollMs = opts.pollMs ?? DEFAULT_POLL_MS
  const deadline = now() + opts.timeoutMs
  const remaining = new Set(opts.relPaths)
  const outcomes: WaitOutcome[] = []

  while (remaining.size > 0) {
    for (const relPath of [...remaining]) {
      if (!getLock(opts.db, opts.roomId, relPath, now())) {
        remaining.delete(relPath)
        outcomes.push({ relPath, proceeded: true })
      }
    }
    if (remaining.size === 0) break
    if (opts.signal?.aborted || now() >= deadline) break
    await sleep(Math.min(pollMs, Math.max(0, deadline - now())), opts.signal)
  }

  // Anything still held when the budget ran out: the task proceeds regardless.
  for (const relPath of remaining) outcomes.push({ relPath, proceeded: false })
  return outcomes
}
