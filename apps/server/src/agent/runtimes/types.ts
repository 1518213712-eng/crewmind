// Pluggable agent runtime interface. manager.ts owns the task queue, event
// emission, workspace file scanning, and timeout logic; a runtime only knows
// how to actually run one prompt to completion.

import type {
  ApprovalDecision,
  ProviderKind,
  SubscriptionRuntime,
  TokenUsage,
  WireProtocol,
  WorkItem,
} from '../../../../../packages/shared/src/protocol'
import type { AttachedSkill, ResolvedMcpServer } from '../../skills/types'

export type { AttachedSkill, ResolvedMcpServer }

/**
 * A `WorkItem` minus the two ids a runtime has no business knowing. The manager
 * owns the task/room identity and stamps them on the way out — a runtime only
 * describes WHAT happened.
 */
export type RuntimeWorkItem = Omit<WorkItem, 'taskId' | 'roomId'>

/**
 * A provider row resolved down to exactly what a runtime needs to make calls.
 * Internal to the server — it carries the raw API key and must never be
 * serialized into a response or an event.
 *
 * Built by providers/resolve.ts from the room's provider selection; absent
 * only in the legacy path where no provider row exists at all and the runtime
 * falls back to ambient .env configuration.
 */
export interface ResolvedProvider {
  id: string
  name: string
  kind: ProviderKind
  /** kind 'api' */
  wire?: WireProtocol
  /** kind 'api'. Empty/undefined = the vendor's official endpoint. */
  baseUrl?: string
  /** kind 'api'. Raw secret (decrypted by db.ts on the way out of SQLite). */
  apiKey?: string
  /**
   * kind 'api'. A key IS stored but could not be decrypted (the master key
   * changed or was lost), so `apiKey` is deliberately undefined. Runtimes must
   * refuse the task with a message that says so, rather than calling the vendor
   * unauthenticated and reporting a confusing 401.
   */
  apiKeyUnreadable?: boolean
  /** kind 'subscription' */
  runtime?: SubscriptionRuntime
  /** Model to run this task with. Undefined = let the runtime decide. */
  model?: string
}

/**
 * Structured extras a runtime can attach to a tool_use report. Only what the
 * manager can act on lives here — currently the workspace-relative path of a
 * file the tool WROTE, which is what file-contention detection between parallel
 * tasks keys off. Read-only tools must leave `filePath` unset: two tasks
 * reading the same file is not contention.
 */
export interface ToolUseMeta {
  filePath?: string
}

export interface RunTaskParams {
  prompt: string
  workspaceDir: string
  sessionId: string | null // this task thread's previous session id, used to resume
  abortSignal: AbortSignal
  onSessionId: (id: string) => void // fired when a session id becomes known (manager persists it per task)
  onToolUse: (tool: string, summary: string, meta?: ToolUseMeta) => void
  /**
   * Assistant text produced BEFORE the run is finished — the 「收到，我看一下…」
   * sentence a colleague says on picking up a job, written just before its first
   * tool call. The manager publishes the FIRST one of these as an immediate chat
   * message so the room isn't left staring at a silent task card; everything
   * after it is dropped (a running agent must not narrate its progress).
   *
   * THE CONTRACT EVERY RUNTIME MUST HONOUR: only call this for text that is
   * NOT the final reply. `RunTaskResult.resultText` is published separately, so
   * a runtime that also passes the last message through here would make the room
   * read the same sentence twice. The workable test in every wire we have is
   * "was this text emitted together with, or before, a tool call?" — see each
   * runtime for how it applies it.
   *
   * Optional: a runtime that cannot tell a preamble from a final answer simply
   * leaves it unset, and the manager falls back to a templated acknowledgement.
   */
  onAssistantText?: (text: string) => void
  /**
   * Ask a human before doing something gated by policy (run a command, write a
   * patch, touch the network) — see `approval_prompt` in the protocol. The
   * manager resolves the promise when a human calls `resolve_approval`, or
   * force-resolves it to 'reject' (resolvedBy null) if the task is cancelled
   * while it is pending. NO TIMEOUT and NO AUTO-ACCEPT: a runtime that calls
   * this and never gets a reply hangs the turn exactly as long as it takes for
   * someone to answer or cancel — that is deliberate (protocol.ts says so).
   *
   * NOT CALLED BY ANY RUNTIME TODAY (2026-08-21). None of claude/codex/openai
   * currently gate anything behind approval — this is the seam a future
   * harness bridge (see experiments/codex-bridge/FINDINGS.md) hangs off of.
   * The manager wires it regardless so the plumbing (approvals table,
   * approval_prompt/approval_resolved events, resolve_approval over the
   * websocket) is real and testable via a fake runtime override today.
   */
  onApprovalRequest?: (
    action: 'command' | 'patch' | 'network',
    summary: string,
    detail?: string,
  ) => Promise<ApprovalDecision>
  // -------------------------------------------------------------------------
  // The item stream (protocol.ts, "Work items & approvals").
  //
  // `onToolUse` above is the LOWEST common denominator — "a tool ran", reported
  // after the fact, which is all claude/codex/openai can see. A runtime that
  // sits on a real harness knows more: that a command is running RIGHT NOW,
  // what its exit code was, which file a patch touched. These three callbacks
  // are how it says so.
  //
  // ORDERING CONTRACT (enforced by the manager, see tasks/itemStream.ts): for
  // one itemId, `onItemStarted` -> zero or more `onItemDelta` -> exactly one
  // `onItemCompleted`. A delta for an item that is not open is DROPPED by the
  // manager with a warning; it is never forwarded and never persisted. A
  // runtime that cannot honour the ordering must not call these at all and
  // should fall back to `onToolUse`.
  //
  // Only the harness runtime implements these today. They are optional so that
  // manager.ts can wire them unconditionally.
  // -------------------------------------------------------------------------
  /** An item began. Fires before any delta for the same itemId. */
  onItemStarted?: (item: RuntimeWorkItem) => void
  /** Streaming text appended to an OPEN item. WS-only; never persisted. */
  onItemDelta?: (itemId: string, delta: string) => void
  /** The item finished; carries its final state (same itemId). */
  onItemCompleted?: (item: RuntimeWorkItem) => void
  /**
   * Offers the manager a way to inject text into the turn that is ALREADY
   * running (harness `turn/steer`), instead of the default merge behaviour of
   * aborting and restarting the thread with a combined prompt.
   *
   * A runtime that supports it calls this once, early, with a function that
   * returns true when the text was accepted. The manager holds the function for
   * as long as the turn runs and drops it when `runTask` settles. Runtimes that
   * cannot steer simply never call this, and the scheduler's abort-and-restart
   * merge stays in effect — which is what claude/codex/openai do today.
   */
  registerSteer?: (steer: (text: string) => boolean) => void
  /**
   * The provider this task runs against. When set, the runtime uses its
   * endpoint/credentials/model INSTEAD OF the ambient environment. When
   * absent, the runtime falls back to process-level .env configuration
   * (the pre-provider behavior).
   */
  provider?: ResolvedProvider
  /**
   * Tool allow-list from the task's agent role. Only the Claude runtime can
   * enforce this today; codex and openai ignore it, so treat it as intent
   * rather than a security boundary until those runtimes support it.
   */
  allowedTools?: string[]
  /**
   * Per-task USD cost ceiling. `undefined` (the common case today — nothing
   * calls this yet) means "use the runtime's own default from
   * `runtimeBudget.ts`"; an explicit `null` means "no limit, even if the
   * default would apply one"; a number overrides the default outright.
   * Support varies by runtime — see runtimeBudget.ts and each runtime file
   * for what's actually enforced (Claude: SDK-native; openai: self-tracked
   * via the local price table, best-effort; codex: not enforceable at all,
   * subscription-billed).
   */
  budgetUsd?: number | null

  // -------------------------------------------------------------------------
  // Capabilities the butler attached to this task (see skills/match.ts).
  //
  // SUPPORT MATRIX — read this before assuming something takes effect. The
  // point of writing it down is that `allowedTools` above shipped as a
  // declared-but-ignored option in two of three runtimes, and that must not
  // happen again.
  //
  //              | skills                          | mcpServers
  //   -----------+---------------------------------+--------------------------
  //   claude     | REAL. Loaded natively via a     | REAL. Passed as the SDK's
  //              | synthesized local plugin dir +  | `mcpServers` option, with
  //              | the SDK `skills` filter. Lazy,  | `strictMcpConfig` on.
  //              | as designed.                    |
  //   -----------+---------------------------------+--------------------------
  //   codex      | DEGRADED. The Codex CLI has no  | REAL. Injected as
  //              | per-invocation flag for an      | `-c mcp_servers.<name>.*`
  //              | arbitrary skill dir, so the     | TOML overrides.
  //              | SKILL.md text is spliced into   |
  //              | the prompt instead (eager, and  |
  //              | only on a NEW session).         |
  //   -----------+---------------------------------+--------------------------
  //   openai     | DEGRADED. Same prompt-splicing  | NOT SUPPORTED, and NOT
  //              | as codex, into the system       | silently: the task fails
  //              | prompt, once per session.       | fast with an explanation.
  // -------------------------------------------------------------------------

  /** Agent Skills to switch on for this task. `path` holds the SKILL.md. */
  skills?: AttachedSkill[]
  /**
   * MCP servers to switch on for this task.
   *
   * SECURITY: these carry RAW env secrets and exist only in-process. Never put
   * a value from here into an AgentEvent, a log line, or an error message.
   */
  mcpServers?: ResolvedMcpServer[]
}

export interface RunTaskResult {
  ok: boolean
  resultText: string // final reply text on success
  /** A real cost reported by the provider, when it reports one. */
  costUsd: number | null
  durationMs: number
  error?: string // error description when ok=false
  /**
   * Token counts for this task, best-effort per runtime.
   * Convention: `inputTokens` EXCLUDES `cachedInputTokens` (wires that report
   * a combined prompt total subtract the cached portion before filling this).
   */
  usage?: TokenUsage
}

export interface AgentRuntime {
  readonly name: string
  runTask(params: RunTaskParams): Promise<RunTaskResult>
}
