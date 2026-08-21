// Item-lifecycle ordering guard for the "Work items & approvals" pipeline
// (see protocol.ts, 路线 1 · 工作台, 2026-08-21).
//
// The contract: an `item_delta` may only appear between that item's
// `item_started` and its `item_completed`. This is not a style preference —
// it mirrors a HARD constraint the real codex harness enforces server-side:
// experiments/codex-bridge/FINDINGS.md §4.1 documents a delta arriving with no
// active item panicking the harness into a silent deadlock (a debug build
// hangs the turn forever with no error frame at all; a release build just
// drops the delta and logs one line). Our own item stream never originates
// from anything that can panic, but the SAME shape of bug — a delta racing
// ahead of or behind its item's start/completion — is just as possible here
// once a real streaming runtime is wired in. This tracker is what turns that
// bug into "one dropped typing-effect frame + a log line" instead of anything
// worse: item_delta is WS-only and never persisted, so dropping one loses
// nothing but the streaming animation — history replay rebuilds the item from
// item_started/item_completed regardless (protocol.ts, same section).
//
// Deliberately pure and DB/websocket-free so it can be unit-tested (and
// reasoned about) without any of the rest of the server.

export interface ItemStreamTracker {
  /** Marks `itemId` as open for `taskId` — call this when item_started is emitted. */
  open(taskId: string, itemId: string): void
  /** True while `itemId` is open (started, not yet completed) for `taskId`. */
  isOpen(taskId: string, itemId: string): boolean
  /** Closes `itemId` — call this when item_completed is emitted (or discarded as stray). */
  close(taskId: string, itemId: string): void
  /** Drops every open item for a task at once — call when the task itself ends. */
  clearTask(taskId: string): void
}

export function createItemStreamTracker(): ItemStreamTracker {
  const openByTask = new Map<string, Set<string>>()

  return {
    open(taskId, itemId) {
      let set = openByTask.get(taskId)
      if (!set) {
        set = new Set()
        openByTask.set(taskId, set)
      }
      set.add(itemId)
    },
    isOpen(taskId, itemId) {
      return openByTask.get(taskId)?.has(itemId) ?? false
    },
    close(taskId, itemId) {
      const set = openByTask.get(taskId)
      if (!set) return
      set.delete(itemId)
      if (set.size === 0) openByTask.delete(taskId)
    },
    clearTask(taskId) {
      openByTask.delete(taskId)
    },
  }
}
