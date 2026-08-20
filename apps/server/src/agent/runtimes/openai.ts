// OpenAI-wire agent runtime: a minimal but real tool-use loop driven with
// nothing but `fetch` against `<baseUrl>/chat/completions`.
//
// Scope, deliberately: NON-STREAMING. Each turn is one request/response; the
// loop re-posts the growing message array until the model stops asking for
// tools or MAX_TURNS is hit. That keeps the multi-turn assembly (the part
// that actually has to be correct) simple enough to verify, at the cost of
// token-by-token UI updates. tool_use events still stream out through
// onToolUse as each call executes.

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { nanoid } from 'nanoid'
import type { TokenUsage } from '../../../../../packages/shared/src/protocol'
import { resolveSafeWorkspacePath } from '../../files'
import { redact } from '../../crypto/redact'
import { estimateCostUsd } from '../../providers/pricing'
import { PROVIDER_KEY_UNREADABLE_MESSAGE } from '../../providers/types'
import { budgetExceededMessage, taskBudgetUsd } from '../../runtimeBudget'
import { buildSkillPromptSection } from '../../skills/prompt'
import type { AgentRuntime, ResolvedProvider, RunTaskParams, RunTaskResult } from './types'

const MAX_TURNS = 20
const BASH_TIMEOUT_MS = 120_000
const MAX_TOOL_OUTPUT_CHARS = 30_000
const MAX_READ_BYTES = 512 * 1024
const SUMMARY_LEN = 120
/** Cap on retained history so a long-lived room can't grow unbounded. */
const MAX_HISTORY_MESSAGES = 200

// --- OpenAI chat-completions wire types (only what we use) ----------------

interface ToolCall {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}

type ChatMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: ToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string }

interface ChatCompletionResponse {
  choices?: Array<{
    message?: { role?: string; content?: string | null; tool_calls?: ToolCall[] }
    finish_reason?: string
  }>
  usage?: {
    prompt_tokens?: number
    completion_tokens?: number
    total_tokens?: number
    prompt_tokens_details?: { cached_tokens?: number }
    /** OpenRouter (and some gateways) report a real dollar cost here. */
    cost?: number
  }
  error?: { message?: string; type?: string }
}

// --- Session store --------------------------------------------------------

/**
 * In-memory conversation history, keyed by a session id we mint ourselves.
 *
 * NOT PERSISTED: a server restart drops every history and the next task in a
 * room simply starts a fresh session (the stored session id no longer resolves
 * and is treated as a new conversation). That is an accepted trade-off — the
 * alternative is writing full transcripts, including tool output, into SQLite.
 * The Claude and Codex runtimes don't have this limitation because their CLIs
 * persist sessions on disk themselves.
 */
const sessions = new Map<string, ChatMessage[]>()

function systemPrompt(workspaceDir: string): string {
  return [
    'You are a helpful agent working inside a team chat room.',
    `Your working directory is: ${workspaceDir}`,
    'You have tools to read files, write files, and run shell commands.',
    'All paths you pass to tools must be relative to the working directory; paths that escape it are rejected.',
    'Use the tools to actually inspect and change files rather than guessing at their contents.',
    // The `content` of a turn that also carries tool_calls is surfaced to the
    // room as an immediate acknowledgement (see onAssistantText below), which is
    // why the model is asked for one sentence there and for silence afterwards.
    'Before your first tool call, write one short sentence saying what you understood and what you are about to do. Then work quietly — do not narrate progress between tool calls.',
    'When you are done, reply with a concise summary of what you did or found. Do not include tool syntax in your final reply.',
  ].join('\n')
}

// ---------------------------------------------------------------------------
// MCP: NOT SUPPORTED by this runtime, and it fails loudly rather than silently
// ---------------------------------------------------------------------------
//
// The other two runtimes get MCP from the harness they wrap (the Claude Agent
// SDK's `mcpServers` option; the Codex CLI's `mcp_servers` config). This
// runtime has no harness — the tool loop below is ours, built on bare `fetch`
// against /chat/completions — so supporting MCP here means WRITING AN MCP
// CLIENT: JSON-RPC over stdio and streamable HTTP, initialize/capability
// negotiation, tools/list -> OpenAI function-schema translation, tools/call
// dispatch, subprocess lifecycle and cancellation, plus per-server timeouts.
// That is its own project and is deliberately out of scope here.
//
// The important part is what happens when the butler attaches one anyway:
// the task FAILS with the explanation below. It does not run to completion
// pretending the server was there, which would produce a confidently wrong
// answer built without the data the server was supposed to supply — the worst
// of the available outcomes, and exactly the "declared but silently ignored"
// failure this codebase already got bitten by once with `allowedTools`.
function mcpUnsupportedMessage(names: string[]): string {
  return (
    `当前 provider 使用 openai 运行时，它还不支持 MCP 服务（本次任务需要：${names.join('、')}）。` +
    '请把这个房间切换到 Claude 或 Codex 运行时的 provider，或在管家计划中去掉这些 MCP 服务后重试。'
  )
}

const TOOLS = [
  {
    type: 'function' as const,
    function: {
      name: 'read_file',
      description: 'Read a UTF-8 text file from the workspace.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Path relative to the workspace root.' },
        },
        required: ['path'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'write_file',
      description: 'Create or overwrite a UTF-8 text file in the workspace. Parent directories are created.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Path relative to the workspace root.' },
          content: { type: 'string', description: 'Full file content to write.' },
        },
        required: ['path', 'content'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'run_bash',
      description:
        'Run a shell command with the workspace as the working directory. Returns combined stdout and stderr.',
      parameters: {
        type: 'object',
        properties: {
          command: { type: 'string', description: 'Shell command to execute.' },
        },
        required: ['command'],
      },
    },
  },
]

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}\n… [truncated, ${text.length - max} more characters]` : text
}

/** `<baseUrl>/chat/completions`, tolerating a trailing slash on the base. */
export function chatCompletionsUrl(baseUrl: string | undefined): string {
  const base = (baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '')
  return `${base}/chat/completions`
}

// --- Tool implementations -------------------------------------------------

function runBash(command: string, cwd: string, abortSignal: AbortSignal): Promise<string> {
  return new Promise((resolve) => {
    let settled = false
    const finish = (text: string) => {
      if (settled) return
      settled = true
      abortSignal.removeEventListener('abort', onAbort)
      clearTimeout(timer)
      resolve(text)
    }

    // No shell:true — the command string is passed as sh's -c argument, so it
    // is never re-interpreted by an intermediate shell.
    const child = spawn('/bin/sh', ['-c', command], {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
    })

    let out = ''
    const append = (chunk: Buffer) => {
      if (out.length < MAX_TOOL_OUTPUT_CHARS * 2) out += chunk.toString('utf8')
    }
    child.stdout.on('data', append)
    child.stderr.on('data', append)

    function onAbort() {
      child.kill('SIGTERM')
    }
    abortSignal.addEventListener('abort', onAbort, { once: true })

    const timer = setTimeout(() => {
      child.kill('SIGTERM')
      finish(`${truncate(out, MAX_TOOL_OUTPUT_CHARS)}\n[command timed out after ${BASH_TIMEOUT_MS / 1000}s]`)
    }, BASH_TIMEOUT_MS)

    child.on('error', (err) => finish(`Failed to run command: ${err.message}`))
    child.on('close', (code) => {
      const body = truncate(out, MAX_TOOL_OUTPUT_CHARS)
      finish(code === 0 ? body || '(no output)' : `${body}\n[exit code ${code ?? 'null'}]`)
    })
  })
}

async function executeTool(
  name: string,
  args: Record<string, unknown>,
  workspaceDir: string,
  abortSignal: AbortSignal,
): Promise<string> {
  if (name === 'read_file' || name === 'write_file') {
    const relPath = typeof args.path === 'string' ? args.path : ''
    if (!relPath) return 'Error: "path" is required.'
    // Path-traversal guard: anything resolving outside the room workspace is
    // refused before any fs call touches it.
    const target = resolveSafeWorkspacePath(workspaceDir, relPath)
    if (!target) return `Error: path "${relPath}" escapes the workspace and was rejected.`

    if (name === 'read_file') {
      try {
        const stat = fs.statSync(target)
        if (stat.isDirectory()) return `Error: "${relPath}" is a directory.`
        if (stat.size > MAX_READ_BYTES) {
          return `Error: "${relPath}" is ${stat.size} bytes, larger than the ${MAX_READ_BYTES}-byte read limit.`
        }
        return truncate(fs.readFileSync(target, 'utf8'), MAX_TOOL_OUTPUT_CHARS)
      } catch (err) {
        return `Error reading "${relPath}": ${err instanceof Error ? err.message : String(err)}`
      }
    }

    const content = typeof args.content === 'string' ? args.content : ''
    try {
      fs.mkdirSync(path.dirname(target), { recursive: true })
      fs.writeFileSync(target, content, 'utf8')
      return `Wrote ${Buffer.byteLength(content, 'utf8')} bytes to ${relPath}.`
    } catch (err) {
      return `Error writing "${relPath}": ${err instanceof Error ? err.message : String(err)}`
    }
  }

  if (name === 'run_bash') {
    const command = typeof args.command === 'string' ? args.command : ''
    if (!command) return 'Error: "command" is required.'
    return await runBash(command, workspaceDir, abortSignal)
  }

  return `Error: unknown tool "${name}".`
}

/** Maps a tool call onto the tool label / summary shown on an event card. */
function summarizeCall(name: string, args: Record<string, unknown>, raw: string): { tool: string; summary: string } {
  if (name === 'run_bash') {
    return { tool: 'Bash', summary: truncate(String(args.command ?? raw), SUMMARY_LEN) }
  }
  if (name === 'read_file') return { tool: 'Read', summary: truncate(String(args.path ?? raw), SUMMARY_LEN) }
  if (name === 'write_file') return { tool: 'Write', summary: truncate(String(args.path ?? raw), SUMMARY_LEN) }
  return { tool: name, summary: truncate(raw, SUMMARY_LEN) }
}

// --- Runtime --------------------------------------------------------------

function accumulateUsage(total: TokenUsage, usage: ChatCompletionResponse['usage']): void {
  if (!usage) return
  const cached = usage.prompt_tokens_details?.cached_tokens ?? 0
  const prompt = usage.prompt_tokens ?? 0
  // The OpenAI wire reports prompt_tokens INCLUSIVE of cached tokens; our
  // TokenUsage convention keeps the two disjoint, so subtract here.
  total.inputTokens += Math.max(0, prompt - cached)
  total.cachedInputTokens += cached
  total.outputTokens += usage.completion_tokens ?? 0
}

export function createOpenAiRuntime(): AgentRuntime {
  async function runTask(params: RunTaskParams): Promise<RunTaskResult> {
    const { prompt, workspaceDir, sessionId, abortSignal, onSessionId, onToolUse, onAssistantText, provider } = params
    const startedAt = Date.now()

    const usage: TokenUsage = { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 }
    let reportedCostUsd: number | null = null

    // undefined -> fall back to the runtime default; an explicit null opts
    // this task out of the guardrail even when a default is configured.
    const effectiveBudgetUsd = params.budgetUsd !== undefined ? params.budgetUsd : taskBudgetUsd

    // EVERY failure message this runtime produces goes through here, and every
    // one of them is persisted as an AgentEvent and shown in the room. Several
    // quote a vendor's raw response body verbatim, and vendors echo the key
    // they rejected ("Incorrect API key provided: sk-…"), so redaction belongs
    // at this single choke point rather than at each call site.
    const fail = (error: string): RunTaskResult => ({
      ok: false,
      resultText: '',
      costUsd: reportedCostUsd,
      durationMs: Date.now() - startedAt,
      error: redact(error, provider?.apiKey),
      usage,
    })

    const model = provider?.model
    if (!model) return fail('No model configured for this OpenAI-compatible provider.')
    // A stored-but-undecryptable key is a distinct failure from an unset one:
    // the operator has to retype it, and only this message says so.
    if (provider?.apiKeyUnreadable) return fail(PROVIDER_KEY_UNREADABLE_MESSAGE)
    if (!provider?.apiKey) return fail(`Provider "${provider?.name ?? 'unknown'}" has no API key configured.`)

    // Refuse before spending anything, rather than answering without the tools
    // the task was planned around. See mcpUnsupportedMessage above.
    if (params.mcpServers && params.mcpServers.length > 0) {
      return fail(mcpUnsupportedMessage(params.mcpServers.map((s) => s.name)))
    }

    const url = chatCompletionsUrl(provider.baseUrl)

    // Resume the room's conversation when we still hold it in memory;
    // otherwise mint a new session and start from the system prompt.
    //
    // Skills are DEGRADED here, exactly as in codex.ts: this runtime has no
    // `Skill` tool and no lazy loading, so the selected SKILL.md bodies are
    // spliced into the system prompt eagerly (truncated at 8KB each — see
    // skills/prompt.ts). Doing it as part of the system message means it is
    // written ONCE per session rather than re-sent per turn, and it lands
    // before the first user turn where instructions carry the most weight.
    let activeSessionId = sessionId && sessions.has(sessionId) ? sessionId : null
    let messages: ChatMessage[]
    if (activeSessionId) {
      messages = sessions.get(activeSessionId) as ChatMessage[]
    } else {
      activeSessionId = nanoid()
      const skillSection = buildSkillPromptSection(params.skills ?? [])
      const base = systemPrompt(workspaceDir)
      messages = [{ role: 'system', content: skillSection ? `${base}\n\n${skillSection}` : base }]
      sessions.set(activeSessionId, messages)
    }
    onSessionId(activeSessionId)

    messages.push({ role: 'user', content: prompt })

    let resultText = ''

    for (let turn = 0; turn < MAX_TURNS; turn++) {
      if (abortSignal.aborted) return fail('Task aborted')

      let response: Response
      try {
        response = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${provider.apiKey}`,
          },
          body: JSON.stringify({ model, messages, tools: TOOLS, tool_choice: 'auto' }),
          signal: abortSignal,
        })
      } catch (err) {
        if (abortSignal.aborted) return fail('Task aborted')
        return fail(`Request to ${url} failed: ${err instanceof Error ? err.message : String(err)}`)
      }

      const rawBody = await response.text()
      if (!response.ok) {
        return fail(`Provider returned HTTP ${response.status}: ${truncate(rawBody, 500)}`)
      }

      let data: ChatCompletionResponse
      try {
        data = JSON.parse(rawBody) as ChatCompletionResponse
      } catch {
        return fail(`Provider returned non-JSON response: ${truncate(rawBody, 500)}`)
      }
      // Some gateways answer 200 with an error envelope instead of a 4xx.
      if (data.error?.message) return fail(`Provider error: ${data.error.message}`)

      accumulateUsage(usage, data.usage)
      if (typeof data.usage?.cost === 'number' && Number.isFinite(data.usage.cost)) {
        reportedCostUsd = (reportedCostUsd ?? 0) + data.usage.cost
      }

      // Self-tracked budget guardrail: this runtime writes its own tool loop
      // (unlike Claude's SDK-native maxBudgetUsd), so it has to estimate
      // spend itself after every turn. `estimateCostUsd` prefers a real
      // provider-reported cost (reportedCostUsd, e.g. OpenRouter's
      // usage.cost) over the local price table when both are available.
      //
      // When the model isn't in providers/pricing.ts's table, costUsd comes
      // back null and there is NOTHING to accumulate — we do NOT pretend the
      // guardrail is active in that case. An unpriced model falls back to
      // being protected only by MAX_TURNS, same as before this feature
      // existed.
      if (effectiveBudgetUsd !== null) {
        const estimate = estimateCostUsd(model, usage, { knownCostUsd: reportedCostUsd, kind: provider?.kind })
        if (typeof estimate.costUsd === 'number' && estimate.costUsd > effectiveBudgetUsd) {
          return {
            ok: false,
            resultText: '(因达到本次任务的成本上限，执行已提前结束；此前已完成的文件修改予以保留。)',
            costUsd: estimate.costUsd,
            durationMs: Date.now() - startedAt,
            error: budgetExceededMessage(estimate.costUsd, effectiveBudgetUsd),
            usage,
          }
        }
      }

      const choice = data.choices?.[0]
      const message = choice?.message
      if (!message) return fail('Provider response contained no choices.')

      const toolCalls = message.tool_calls ?? []

      // The assistant turn must go into the history EXACTLY as returned —
      // tool_calls included — or the follow-up `tool` messages have no call to
      // attach to and the provider rejects the next request.
      messages.push({
        role: 'assistant',
        content: message.content ?? null,
        ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
      })

      if (toolCalls.length === 0) {
        resultText = message.content ?? ''
        break
      }

      // Content alongside tool_calls is the model talking before it acts —
      // 「收到，我先看一下这份文件」. The response has already come back but the
      // tools below have NOT run yet, so publishing it here still reaches the
      // room before any of the work happens. The `toolCalls.length === 0` branch
      // above is the answer and is deliberately NOT reported through this hook
      // (see the contract on RunTaskParams.onAssistantText).
      if (onAssistantText && message.content && message.content.trim()) {
        onAssistantText(message.content)
      }

      // Every tool_call must be answered, in order, with a matching
      // tool_call_id — including the ones that fail. A missing answer makes
      // the whole next request invalid.
      for (const call of toolCalls) {
        const rawArgs = call.function?.arguments ?? ''
        let args: Record<string, unknown> = {}
        let parseError: string | null = null
        try {
          // Models occasionally emit "" or whitespace for a no-arg call.
          const parsed: unknown = rawArgs.trim() ? JSON.parse(rawArgs) : {}
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            args = parsed as Record<string, unknown>
          } else {
            parseError = 'arguments must be a JSON object'
          }
        } catch (err) {
          parseError = err instanceof Error ? err.message : String(err)
        }

        const name = call.function?.name ?? ''
        const { tool, summary } = summarizeCall(name, args, rawArgs)
        const writtenPath = name === 'write_file' && typeof args.path === 'string' ? args.path : undefined
        onToolUse(tool, summary, writtenPath ? { filePath: writtenPath } : undefined)

        let content: string
        if (parseError) {
          // Hand the failure back to the model instead of aborting the task:
          // it can usually re-emit the call correctly on the next turn.
          content = `Error: could not parse tool arguments as JSON (${parseError}). Received: ${truncate(rawArgs, 500)}`
        } else {
          content = await executeTool(name, args, workspaceDir, abortSignal)
        }

        messages.push({ role: 'tool', tool_call_id: call.id, content })
      }

      if (turn === MAX_TURNS - 1) {
        return fail(`Reached the ${MAX_TURNS}-turn tool-call limit without a final answer.`)
      }
    }

    // Trim history from the front, always keeping the system prompt. Cutting
    // mid-exchange would orphan a `tool` message, so drop from the oldest
    // non-system message and let the next request carry a valid prefix.
    if (messages.length > MAX_HISTORY_MESSAGES) {
      const system = messages[0]
      const kept = messages.slice(messages.length - (MAX_HISTORY_MESSAGES - 1))
      const firstValid = kept.findIndex((m) => m.role === 'user' || m.role === 'assistant')
      const tail = firstValid === -1 ? [] : kept.slice(firstValid)
      const rebuilt: ChatMessage[] = system ? [system, ...tail] : tail
      messages.length = 0
      messages.push(...rebuilt)
    }

    if (!resultText.trim()) {
      return fail('Model finished without producing any final text.')
    }

    return {
      ok: true,
      resultText,
      costUsd: reportedCostUsd,
      durationMs: Date.now() - startedAt,
      usage,
    }
  }

  return { name: 'openai', runTask }
}

/** Test hook: wipes in-memory conversation state. */
export function clearOpenAiSessions(): void {
  sessions.clear()
}
