import { spawn } from 'node:child_process'
import path from 'node:path'
import { config } from '../../config'
import type { AgentRuntime, RunTaskParams, RunTaskResult } from './types'

const MAX_STDERR_LEN = 4000
const MAX_COMMAND_SUMMARY_LEN = 120

interface ThreadStartedEvent {
  type: 'thread.started'
  thread_id: string
}

interface CommandExecutionItem {
  type: 'command_execution'
  command: string
  aggregated_output?: string
  exit_code: number | null
  status: string
}

interface FileChangeItem {
  type: 'file_change'
  changes: Array<{ path: string; kind: string }>
  status: string
}

interface AgentMessageItem {
  type: 'agent_message'
  text: string
}

interface ErrorItem {
  type: 'error'
  message: string
}

type Item = CommandExecutionItem | FileChangeItem | AgentMessageItem | ErrorItem | { type: string; [k: string]: unknown }

interface ItemEvent {
  type: 'item.started' | 'item.completed'
  item: Item
}

interface TurnCompletedEvent {
  type: 'turn.completed'
  usage?: {
    input_tokens?: number
    cached_input_tokens?: number
    output_tokens?: number
    reasoning_output_tokens?: number
  }
}

type CodexEvent = ThreadStartedEvent | ItemEvent | TurnCompletedEvent | { type: string; [k: string]: unknown }

function truncate(text: string, max: number): string {
  return text.length > max ? text.slice(0, max) : text
}

// Substrings seen in Codex's error output when a `resume <threadId>` fails
// because the underlying rollout file is missing/expired/foreign (e.g. the
// stored id belongs to a different runtime, or its rollout was cleaned up).
// Matching on these (rather than treating every failure as a resume failure)
// keeps a genuine task failure in a resumed session from being silently
// retried as a "new session" — only failures that are actually about the
// resume mechanics itself trigger the fallback.
const RESUME_FAILURE_MARKERS = ['no rollout found', 'thread/resume']

function looksLikeResumeFailure(errorText: string): boolean {
  const lower = errorText.toLowerCase()
  return RESUME_FAILURE_MARKERS.some((marker) => lower.includes(marker))
}

/**
 * Runs a task via the local Codex CLI, authenticated with the machine's
 * ChatGPT subscription login (no API key needed). Spawns the CLI directly
 * (no shell) and parses its `--json` JSONL event stream.
 */
export function createCodexRuntime(): AgentRuntime {
  function spawnOnce(
    params: RunTaskParams,
    useSessionId: string | null,
  ): Promise<RunTaskResult> {
    const { prompt, workspaceDir, abortSignal, onSessionId, onToolUse } = params
    const bin = config.codexBin

    const args: string[] = ['exec']
    if (useSessionId) {
      // Resume a previous thread. `exec resume` has no -C flag; the working
      // directory comes from the spawned process's cwd instead.
      args.push('resume', useSessionId)
    }
    args.push('--json', '--skip-git-repo-check')
    if (config.codexModel) {
      args.push('-m', config.codexModel)
    }
    if (!useSessionId) {
      args.push('-C', workspaceDir)
    }
    args.push(prompt)

    const startedAt = Date.now()

    return new Promise<RunTaskResult>((resolve) => {
      const child = spawn(bin, args, {
        cwd: workspaceDir,
        env: process.env,
        stdio: ['ignore', 'pipe', 'pipe'],
      })

      let stdoutBuf = ''
      let stderrTail = ''
      let resultText = ''
      const warnings: string[] = []
      let settled = false
      // item.started for command_execution/file_change fires before completed;
      // only emit tool_use on completed to avoid double-reporting.

      function onAbort() {
        child.kill('SIGTERM')
      }
      abortSignal.addEventListener('abort', onAbort, { once: true })

      function handleEvent(evt: CodexEvent) {
        if (evt.type === 'thread.started' && 'thread_id' in evt && typeof evt.thread_id === 'string') {
          onSessionId(evt.thread_id)
          return
        }

        if (evt.type === 'item.completed' && 'item' in evt) {
          const item = (evt as ItemEvent).item

          if (item.type === 'command_execution') {
            const c = item as CommandExecutionItem
            onToolUse('Bash', truncate(c.command, MAX_COMMAND_SUMMARY_LEN))
            return
          }

          if (item.type === 'file_change') {
            const f = item as FileChangeItem
            for (const change of f.changes) {
              const relPath = path.isAbsolute(change.path) ? path.relative(workspaceDir, change.path) : change.path
              onToolUse(change.kind === 'add' ? 'Write' : 'Edit', truncate(relPath, MAX_COMMAND_SUMMARY_LEN))
            }
            return
          }

          if (item.type === 'agent_message') {
            const m = item as AgentMessageItem
            resultText = m.text
            return
          }

          if (item.type === 'error') {
            const e = item as ErrorItem
            // Codex emits non-fatal advisory "error" items (e.g. skill
            // description truncation notices); don't treat these as fatal.
            warnings.push(e.message)
            return
          }
        }
        // Unknown / uninteresting event types (turn.started, turn.completed, item.started, …) are ignored.
      }

      function tryParseLine(line: string) {
        const trimmed = line.trim()
        if (!trimmed) return
        try {
          const evt = JSON.parse(trimmed) as CodexEvent
          handleEvent(evt)
        } catch {
          // Non-JSON line on stdout; ignore.
        }
      }

      child.stdout.on('data', (chunk: Buffer) => {
        stdoutBuf += chunk.toString('utf8')
        let idx: number
        while ((idx = stdoutBuf.indexOf('\n')) !== -1) {
          const line = stdoutBuf.slice(0, idx)
          stdoutBuf = stdoutBuf.slice(idx + 1)
          tryParseLine(line)
        }
      })

      child.stderr.on('data', (chunk: Buffer) => {
        // Keep the tail, not the head: the end of stderr is where the failure is.
        const combined = stderrTail + chunk.toString('utf8')
        stderrTail = combined.length > MAX_STDERR_LEN ? combined.slice(-MAX_STDERR_LEN) : combined
      })

      child.on('error', (err) => {
        if (settled) return
        settled = true
        abortSignal.removeEventListener('abort', onAbort)
        resolve({
          ok: false,
          resultText: '',
          costUsd: null,
          durationMs: Date.now() - startedAt,
          error: `Failed to start Codex CLI: ${err.message}`,
        })
      })

      child.on('close', (code) => {
        if (settled) return
        settled = true
        abortSignal.removeEventListener('abort', onAbort)
        // Flush any trailing partial line without a final newline.
        if (stdoutBuf.trim()) tryParseLine(stdoutBuf)

        const durationMs = Date.now() - startedAt

        if (resultText) {
          resolve({ ok: true, resultText, costUsd: null, durationMs })
          return
        }

        const error =
          stderrTail.trim() ||
          (warnings.length > 0 ? warnings.join('; ') : null) ||
          `Codex exited with code ${code ?? 'null'}`
        resolve({ ok: false, resultText: '', costUsd: null, durationMs, error })
      })
    })
  }

  async function runTask(params: RunTaskParams): Promise<RunTaskResult> {
    const first = await spawnOnce(params, params.sessionId)

    // A resumed thread's rollout file can be missing or foreign (e.g. wiped
    // by cleanup, or — before the runtime-namespacing fix — an id that
    // belonged to a different runtime entirely). Only fall back to a fresh
    // session when the failure is actually about the resume mechanics
    // (matched via looksLikeResumeFailure), and only when we were in fact
    // resuming (params.sessionId is set) — an ordinary task failure in a
    // brand-new session must not trigger a retry loop.
    if (!first.ok && params.sessionId && looksLikeResumeFailure(first.error ?? '')) {
      console.warn(
        `[codex] resume failed for session "${params.sessionId}" (${first.error}); retrying with a new session`,
      )
      return await spawnOnce(params, null)
    }

    return first
  }

  return { name: 'codex', runTask }
}
