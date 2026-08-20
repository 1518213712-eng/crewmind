import { spawn } from 'node:child_process'
import path from 'node:path'
import type { TokenUsage } from '../../../../../packages/shared/src/protocol'
import { config } from '../../config'
import { redact } from '../../crypto/redact'
import { buildSkillPromptSection } from '../../skills/prompt'
import type { ResolvedMcpServer } from '../../skills/types'
import type { AgentRuntime, RunTaskParams, RunTaskResult } from './types'

const MAX_STDERR_LEN = 4000
const MAX_COMMAND_SUMMARY_LEN = 120
/** Grace period between SIGTERM and SIGKILL when a task is cancelled. */
const KILL_GRACE_MS = 5_000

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

/** Pulls `message` (or `error.message`) off a loosely-typed event object. */
function extractMessage(evt: unknown): string {
  if (typeof evt !== 'object' || evt === null) return ''
  const o = evt as Record<string, unknown>
  if (typeof o.message === 'string') return o.message
  const err = o.error
  if (typeof err === 'object' && err !== null) {
    const m = (err as Record<string, unknown>).message
    if (typeof m === 'string') return m
  }
  return ''
}

/**
 * Codex wraps upstream API failures as a JSON string inside `message`, e.g.
 * `{"type":"error","status":400,"error":{"message":"..."}}`. Peel that off so
 * the chat card shows the sentence rather than an escaped blob.
 */
function unwrapErrorMessage(raw: string): string {
  const text = raw.trim()
  if (!text.startsWith('{')) return text
  try {
    const parsed = JSON.parse(text) as { error?: { message?: unknown }; message?: unknown }
    const inner = parsed.error?.message ?? parsed.message
    return typeof inner === 'string' && inner.trim() ? inner.trim() : text
  } catch {
    return text
  }
}

function looksLikeResumeFailure(errorText: string): boolean {
  const lower = errorText.toLowerCase()
  return RESUME_FAILURE_MARKERS.some((marker) => lower.includes(marker))
}

// ===========================================================================
// MCP servers — REAL support, via `-c` config overrides
// ===========================================================================
//
// `codex exec -c <key>=<value>` overrides any config.toml value by dotted path,
// and "the `value` portion is parsed as TOML" (codex exec --help, CLI
// 0.144.0-alpha.4). The MCP table shape was confirmed by round-tripping
// `codex mcp add` against a throwaway CODEX_HOME:
//
//   [mcp_servers.probe]
//   command = "/bin/echo"
//   args = ["hello", "world"]
//   [mcp_servers.probe.env]
//   FOO = "bar"
//
//   [mcp_servers.probehttp]
//   url = "https://example.com/mcp"
//
// and the override form was then verified end-to-end with `codex mcp list`/
// `codex mcp get`, which read the same resolved config the agent runs on:
//
//   -c 'mcp_servers.crewmind_probe.command="/bin/echo"'
//   -c 'mcp_servers.crewmind_probe.args=["a b","c\"d"]'
//   -c 'mcp_servers.crewmind_probe.env={"MY-KEY"="v1","OTHER"="v2"}'
//
// -> listed as an enabled stdio server with the expected command/args/env.
//
// TWO HONEST CAVEATS:
//
// 1. ENV VALUES ARE VISIBLE IN THE PROCESS ARGUMENT LIST. `-c` puts them in
//    argv, so any local user who can run `ps` on this machine can read an MCP
//    server's secrets while a task is running. This is weaker than the
//    Claude runtime, which passes them over a pipe. There is no verified
//    alternative on this CLI: `codex exec -p <name>` layers
//    $CODEX_HOME/<name>.config.toml (a file, which would keep secrets out of
//    argv) but could not be exercised here without spending a real model call,
//    so it is NOT used rather than guessed at. Revisit if that changes.
//
// 2. THE USER'S OWN GLOBAL MCP SERVERS STILL LOAD. These overrides ADD to
//    ~/.codex/config.toml rather than replacing it, so whatever the machine
//    has configured globally is also available to the task. Suppressing that
//    would need `--ignore-user-config`, which would also discard the model and
//    auth configuration the runtime depends on. Unlike the Claude runtime
//    (which sets `strictMcpConfig`), this runtime therefore does NOT confine a
//    task to exactly the butler's selection.

/** TOML bare-key safe, so the dotted `-c` path never needs quoting. */
function tomlKey(name: string, fallback: string): string {
  const cleaned = name.trim().replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '')
  return cleaned || `s_${fallback}`.replace(/[^A-Za-z0-9_-]+/g, '_')
}

/**
 * TOML basic strings and arrays-of-strings are byte-for-byte JSON here (same
 * escapes, same quoting), and inline tables accept quoted keys — verified
 * above with a key containing a dash and a value containing a quote.
 */
function tomlString(value: string): string {
  return JSON.stringify(value)
}

/** Builds the `-c mcp_servers.…` argument list for the attached servers. */
export function buildCodexMcpArgs(servers: ResolvedMcpServer[] | undefined): string[] {
  const args: string[] = []
  const used = new Set<string>()

  for (const server of servers ?? []) {
    let key = tomlKey(server.name, server.id)
    if (used.has(key)) key = `${key}_${tomlKey(server.id, server.id)}`
    used.add(key)

    if (server.transport === 'stdio') {
      if (!server.command) {
        console.warn(`[codex] stdio MCP server "${server.name}" has no command; skipping`)
        continue
      }
      args.push('-c', `mcp_servers.${key}.command=${tomlString(server.command)}`)
      if (server.args && server.args.length > 0) {
        args.push('-c', `mcp_servers.${key}.args=[${server.args.map(tomlString).join(',')}]`)
      }
      if (server.env && Object.keys(server.env).length > 0) {
        const inline = Object.entries(server.env)
          .map(([k, v]) => `${tomlString(k)}=${tomlString(v)}`)
          .join(',')
        args.push('-c', `mcp_servers.${key}.env={${inline}}`)
      }
    } else {
      if (!server.url) {
        console.warn(`[codex] http MCP server "${server.name}" has no url; skipping`)
        continue
      }
      args.push('-c', `mcp_servers.${key}.url=${tomlString(server.url)}`)
    }
  }

  return args
}

/**
 * Every Codex process group this server currently owns.
 *
 * `detached: true` is what makes cancellation able to reach grandchildren, but
 * it also takes the child OUT of the server's own process group — so a Ctrl-C
 * on the dev server no longer reaches it, and the CLI would keep running
 * against the workspace with nothing left to collect it. This registry plus the
 * signal handlers below put that back: whichever way the server goes down,
 * every live group is signalled first.
 */
const liveGroups = new Set<number>()
let signalHandlersInstalled = false

function installSignalHandlers(): void {
  if (signalHandlersInstalled) return
  signalHandlersInstalled = true

  const sweep = () => {
    for (const pid of liveGroups) killProcessTree(pid, 'SIGTERM')
    liveGroups.clear()
  }

  process.on('exit', sweep)
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    process.on(signal, () => {
      sweep()
      // Restore default behaviour rather than swallowing the signal: re-raising
      // lets the process die with the right exit status.
      process.removeAllListeners(signal)
      process.kill(process.pid, signal)
    })
  }
}

/**
 * Terminates the Codex CLI and everything it spawned.
 *
 * Cancelling a task is now a first-class, everyday action (any room member can
 * stop any task, and merge/replace abort a run on purpose), so this has to be
 * airtight: the CLI shells out to build tools and test runners, and signalling
 * only the direct child would leave those grandchildren running against the
 * workspace of a task the room believes is dead.
 *
 * The child is spawned `detached`, which makes it a process-group leader, so a
 * negative pid signals the whole group. SIGTERM first for a clean shutdown,
 * then SIGKILL after a grace period for anything that ignored it. ESRCH simply
 * means the group is already gone.
 */
function killProcessTree(pid: number | undefined, signal: NodeJS.Signals): void {
  if (pid === undefined) return
  try {
    process.kill(-pid, signal)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ESRCH') return
    // Fall back to the direct child if the group kill was refused.
    try {
      process.kill(pid, signal)
    } catch {
      // Already gone.
    }
  }
}

/**
 * Runs a task via the local Codex CLI, authenticated with the machine's
 * ChatGPT subscription login (no API key needed). Spawns the CLI directly
 * (no shell) and parses its `--json` JSONL event stream.
 *
 * NO COST GUARDRAIL HERE, deliberately (see runtimeBudget.ts for the
 * guardrail the other two runtimes implement):
 *   - This runtime bills against a flat-rate ChatGPT subscription seat, not
 *     per-token/per-call — `costUsd` is always null below, and there is no
 *     dollar figure to accumulate against a budget in the first place.
 *   - The Codex CLI itself exposes no budget/spend-cap flag to hook into
 *     even if there were a number to enforce (unlike the Claude Agent SDK's
 *     `maxBudgetUsd`).
 * A runaway task here is still bounded by the 10-minute task timeout
 * (enforced upstream in manager.ts) and by however Codex's own backend caps
 * usage per subscription tier — neither of which this file controls.
 */
export function createCodexRuntime(): AgentRuntime {
  function spawnOnce(
    params: RunTaskParams,
    useSessionId: string | null,
  ): Promise<RunTaskResult> {
    const { prompt, workspaceDir, abortSignal, onSessionId, onToolUse, onAssistantText, provider } = params
    const bin = config.codexBin

    // A room-selected model on the provider wins over the global default.
    // 'default' is the sentinel the preset uses for "let the CLI decide".
    const providerModel = provider?.model && provider.model !== 'default' ? provider.model : undefined
    const model = providerModel || config.codexModel

    const args: string[] = ['exec']
    if (useSessionId) {
      // Resume a previous thread. `exec resume` has no -C flag; the working
      // directory comes from the spawned process's cwd instead.
      args.push('resume', useSessionId)
    }
    args.push('--json', '--skip-git-repo-check')
    if (model) {
      args.push('-m', model)
    }
    if (!useSessionId) {
      args.push('-C', workspaceDir)
    }

    // MCP servers: really loaded (see buildCodexMcpArgs above for the verified
    // flag shape and its two caveats).
    args.push(...buildCodexMcpArgs(params.mcpServers))

    // ---------------------------------------------------------------------
    // Skills: DEGRADED, and deliberately not silent about it.
    //
    // Codex has skills, but only as part of an INSTALLED PLUGIN: `codex plugin
    // add` installs "from a configured marketplace snapshot" and takes no local
    // path, and `codex exec --help` (0.144.0-alpha.4) exposes no per-invocation
    // skill flag. A scan of the binary's config keys turned up no
    // `skills_dir`-style setting to point at an arbitrary directory either. So
    // there is no supported way to hand Codex one of our registry's skill
    // directories for a single run.
    //
    // Rather than accept the attachment and quietly do nothing with it, the
    // SKILL.md text is spliced into the prompt — the same degradation the
    // openai runtime uses, with the same limits (eager, truncated at 8KB, no
    // `Skill` tool). It is a genuinely weaker mechanism than native loading,
    // NOT an equivalent one.
    //
    // Only on a NEW session: `exec resume` replays the stored thread, so
    // re-sending the same skill text every turn would pay for it repeatedly.
    let effectivePrompt = prompt
    if (!useSessionId) {
      const skillSection = buildSkillPromptSection(params.skills ?? [])
      if (skillSection) effectivePrompt = `${skillSection}\n\n---\n\n${prompt}`
    }
    args.push(effectivePrompt)

    const startedAt = Date.now()

    installSignalHandlers()

    return new Promise<RunTaskResult>((resolve) => {
      // detached: the child leads its own process group so cancellation can
      // signal every grandchild it spawned, not just the CLI itself.
      const child = spawn(bin, args, {
        cwd: workspaceDir,
        env: process.env,
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: true,
      })
      if (child.pid !== undefined) liveGroups.add(child.pid)

      let stdoutBuf = ''
      let stderrTail = ''
      let resultText = ''
      const warnings: string[] = []
      let settled = false
      // Accumulated across every turn.completed in this run. Codex reports
      // cached input separately from input_tokens, matching our convention;
      // reasoning tokens are billed as output, so they fold into outputTokens.
      let usage: TokenUsage | undefined
      // Set by top-level `error` / `turn.failed` events, which carry the real
      // cause (bad model, auth, upstream 4xx). These outrank stderr, which
      // often holds only incidental notices like "Reading additional input…".
      let fatalError = ''
      // item.started for command_execution/file_change fires before completed;
      // only emit tool_use on completed to avoid double-reporting.

      // --- the 「收到」 preamble -----------------------------------------
      //
      // Codex reports assistant prose as `agent_message` items, and the LAST one
      // is the final reply — which is exactly why an agent_message cannot be
      // published the moment it arrives: at that point we cannot yet tell a
      // preamble from the answer. So it is held, and released only once
      // something proves more work followed it: the `item.started` of a
      // tool item (which fires when the command STARTS, not when it finishes,
      // so the room still hears back immediately), or another agent_message.
      //
      // A run whose only agent_message is its answer therefore never flushes,
      // and the room reads that sentence exactly once, as the final reply.
      let pendingMessage: string | null = null
      function flushPendingMessage() {
        const text = pendingMessage
        pendingMessage = null
        if (text && text.trim() && onAssistantText) onAssistantText(text)
      }

      let killTimer: ReturnType<typeof setTimeout> | null = null
      function onAbort() {
        killProcessTree(child.pid, 'SIGTERM')
        killTimer = setTimeout(() => killProcessTree(child.pid, 'SIGKILL'), KILL_GRACE_MS)
        killTimer.unref?.()
      }
      abortSignal.addEventListener('abort', onAbort, { once: true })

      /** Runs on every settle path so an aborted task never leaves a pending
       *  SIGKILL or a stale entry in the shutdown registry. */
      function cleanup() {
        abortSignal.removeEventListener('abort', onAbort)
        if (killTimer) {
          clearTimeout(killTimer)
          killTimer = null
        }
        if (child.pid !== undefined) liveGroups.delete(child.pid)
      }

      function handleEvent(evt: CodexEvent) {
        if (evt.type === 'thread.started' && 'thread_id' in evt && typeof evt.thread_id === 'string') {
          onSessionId(evt.thread_id)
          return
        }

        // Top-level failures. Their `message` is often a JSON envelope from the
        // upstream API, so unwrap it down to the human-readable sentence.
        if (evt.type === 'error' || evt.type === 'turn.failed') {
          fatalError = unwrapErrorMessage(extractMessage(evt)) || fatalError
          return
        }

        if (evt.type === 'turn.completed') {
          const u = (evt as TurnCompletedEvent).usage
          if (u) {
            const acc = usage ?? { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 }
            acc.inputTokens += u.input_tokens ?? 0
            acc.cachedInputTokens += u.cached_input_tokens ?? 0
            acc.outputTokens += (u.output_tokens ?? 0) + (u.reasoning_output_tokens ?? 0)
            usage = acc
          }
          return
        }

        if (evt.type === 'item.started' && 'item' in evt) {
          // The earliest signal that the model moved past talking and started
          // doing — this is what releases the held preamble.
          const started = (evt as ItemEvent).item
          if (started.type === 'command_execution' || started.type === 'file_change') flushPendingMessage()
          return
        }

        if (evt.type === 'item.completed' && 'item' in evt) {
          const item = (evt as ItemEvent).item

          if (item.type === 'command_execution') {
            // Belt and braces: a CLI version that skips item.started for this
            // item type would otherwise sit on the preamble forever.
            flushPendingMessage()
            const c = item as CommandExecutionItem
            onToolUse('Bash', truncate(c.command, MAX_COMMAND_SUMMARY_LEN))
            return
          }

          if (item.type === 'file_change') {
            flushPendingMessage()
            const f = item as FileChangeItem
            for (const change of f.changes) {
              const relPath = path.isAbsolute(change.path) ? path.relative(workspaceDir, change.path) : change.path
              onToolUse(change.kind === 'add' ? 'Write' : 'Edit', truncate(relPath, MAX_COMMAND_SUMMARY_LEN), {
                filePath: relPath,
              })
            }
            return
          }

          if (item.type === 'agent_message') {
            const m = item as AgentMessageItem
            // A second message proves the previous one was not the answer.
            flushPendingMessage()
            pendingMessage = m.text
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
        cleanup()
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
        cleanup()
        // Flush any trailing partial line without a final newline.
        if (stdoutBuf.trim()) tryParseLine(stdoutBuf)

        const durationMs = Date.now() - startedAt

        if (resultText) {
          // costUsd stays null: this runtime bills against a ChatGPT
          // subscription seat, not per-token.
          resolve({ ok: true, resultText, costUsd: null, durationMs, usage })
          return
        }

        // REDACTED: this runtime passes MCP env values on the command line
        // (see the "-c" caveat above), so a config-parse failure prints them
        // straight back on stderr — and `error` is persisted as an AgentEvent
        // and rendered in the room. Feed the values we know about to the
        // redactor so they are blanked by exact match, not just by pattern.
        const knownSecrets = (params.mcpServers ?? []).flatMap((s) => Object.values(s.env ?? {}))
        const error = redact(
          fatalError ||
            stderrTail.trim() ||
            (warnings.length > 0 ? warnings.join('; ') : null) ||
            `Codex exited with code ${code ?? 'null'}`,
          ...knownSecrets,
        )
        resolve({ ok: false, resultText: '', costUsd: null, durationMs, error, usage })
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
      // first.error is already redacted by spawnOnce, but pass it through
      // again: this line goes to the process log, which is the one place a
      // stray credential would sit unnoticed the longest.
      console.warn(
        `[codex] resume failed for session "${params.sessionId}" (${redact(first.error ?? '')}); retrying with a new session`,
      )
      return await spawnOnce(params, null)
    }

    return first
  }

  return { name: 'codex', runTask }
}
