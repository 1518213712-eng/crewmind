// Pluggable agent runtime interface. manager.ts owns the task queue, event
// emission, workspace file scanning, and timeout logic; a runtime only knows
// how to actually run one prompt to completion.

export interface RunTaskParams {
  prompt: string
  workspaceDir: string
  sessionId: string | null // this room's previous session id, used to resume
  abortSignal: AbortSignal
  onSessionId: (id: string) => void // fired when a session id becomes known (manager persists it on rooms)
  onToolUse: (tool: string, summary: string) => void
}

export interface RunTaskResult {
  ok: boolean
  resultText: string // final reply text on success
  costUsd: number | null
  durationMs: number
  error?: string // error description when ok=false
}

export interface AgentRuntime {
  readonly name: string
  runTask(params: RunTaskParams): Promise<RunTaskResult>
}
