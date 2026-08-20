import type { McpServerConfig } from '@anthropic-ai/claude-agent-sdk'
import { query } from '@anthropic-ai/claude-agent-sdk'
import type { TokenUsage } from '../../../../../packages/shared/src/protocol'
import { config } from '../../config'
import { redact } from '../../crypto/redact'
import { PROVIDER_KEY_UNREADABLE_MESSAGE } from '../../providers/types'
import { budgetExceededMessage, taskBudgetUsd } from '../../runtimeBudget'
import { buildSkillPlugin } from '../../skills/claudePlugin'
import type { ResolvedMcpServer } from '../../skills/types'
import { summarizeToolUse, writtenFilePath } from '../summarize'
import type { AgentRuntime, ResolvedProvider, RunTaskParams, RunTaskResult } from './types'

/**
 * Maps our registry rows onto the SDK's `mcpServers` option.
 *
 * Shapes confirmed against sdk.d.ts (v0.3.232):
 *   McpStdioServerConfig = { type?: 'stdio'; command: string; args?: string[]; env?: Record<string,string> }
 *   McpHttpServerConfig  = { type: 'http'; url: string; headers?: Record<string,string> }
 *   Options.mcpServers?: Record<string, McpServerConfig>   // keys are server names
 *
 * Rows missing the field their transport requires are dropped with a warning
 * rather than passed through as a malformed config the SDK would reject at
 * startup.
 */
export function buildMcpServerConfigs(servers: ResolvedMcpServer[] | undefined): Record<string, McpServerConfig> {
  const out: Record<string, McpServerConfig> = {}
  for (const server of servers ?? []) {
    // Keys are display names; a collision would silently drop one server.
    let key = server.name.trim() || server.id
    if (out[key]) key = `${key}-${server.id}`

    if (server.transport === 'stdio') {
      if (!server.command) {
        console.warn(`[mcp] stdio server "${server.name}" has no command; skipping`)
        continue
      }
      out[key] = {
        type: 'stdio',
        command: server.command,
        ...(server.args && server.args.length > 0 ? { args: server.args } : {}),
        ...(server.env ? { env: server.env } : {}),
      }
    } else {
      if (!server.url) {
        console.warn(`[mcp] http server "${server.name}" has no url; skipping`)
        continue
      }
      out[key] = { type: 'http', url: server.url }
    }
  }
  return out
}

/** Anthropic-auth vars we take full control of when a provider is injected. */
const ANTHROPIC_AUTH_VARS = [
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'ANTHROPIC_BASE_URL',
  'ANTHROPIC_MODEL',
  'ANTHROPIC_DEFAULT_SONNET_MODEL',
  'ANTHROPIC_DEFAULT_OPUS_MODEL',
  'ANTHROPIC_DEFAULT_HAIKU_MODEL',
]

/**
 * Builds the env handed to the agent CLI.
 *
 * Starts from process.env with empty-string vars stripped (a blank
 * `ANTHROPIC_BASE_URL=` line in .env must read as unset, not as ""), then —
 * when an API provider is injected — DELETES every Anthropic auth var before
 * setting the provider's own. The delete-then-set order is the point: without
 * it the server's global ANTHROPIC_API_KEY would leak into a task that is
 * supposed to be billed to a different vendor's endpoint, and a stale global
 * ANTHROPIC_BASE_URL would silently redirect the request.
 */
export function buildClaudeEnv(
  provider: ResolvedProvider | undefined,
  baseEnv: NodeJS.ProcessEnv = process.env,
): Record<string, string> {
  const env = Object.fromEntries(
    Object.entries(baseEnv).filter(([, v]) => v !== undefined && v !== ''),
  ) as Record<string, string>

  // Subscription runtimes deliberately keep the ambient environment: their
  // credentials live in the local CLI's own credential store.
  if (!provider || provider.kind !== 'api') return env

  for (const key of ANTHROPIC_AUTH_VARS) delete env[key]

  if (provider.baseUrl) {
    env.ANTHROPIC_BASE_URL = provider.baseUrl
    // Third-party Anthropic-compatible endpoints (DeepSeek /anthropic, Z.ai
    // GLM, MiniMax, most relays) document bearer auth via ANTHROPIC_AUTH_TOKEN.
    if (provider.apiKey) env.ANTHROPIC_AUTH_TOKEN = provider.apiKey
  } else if (provider.apiKey) {
    // Official api.anthropic.com wants the x-api-key header.
    env.ANTHROPIC_API_KEY = provider.apiKey
  }

  return env
}

function toTokenUsage(usage: {
  input_tokens?: number
  output_tokens?: number
  cache_read_input_tokens?: number
  cache_creation_input_tokens?: number
}): TokenUsage {
  const cached = usage.cache_read_input_tokens ?? 0
  return {
    // Anthropic already reports input_tokens exclusive of cache reads, but
    // cache *writes* are billed as input, so they belong in inputTokens.
    inputTokens: (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0),
    outputTokens: usage.output_tokens ?? 0,
    cachedInputTokens: cached,
  }
}

/**
 * Runs a task via the Claude Agent SDK harness.
 *
 * With `params.provider` set to an API provider whose wire is 'anthropic',
 * the same harness drives ANY Anthropic-compatible endpoint — the provider's
 * base URL, token and model are injected through `options.env` / `options.model`
 * instead of being read from the server's global environment.
 */
export function createClaudeRuntime(): AgentRuntime {
  async function runTask(params: RunTaskParams): Promise<RunTaskResult> {
    const { prompt, workspaceDir, sessionId, abortSignal, onSessionId, onToolUse, onAssistantText, provider, allowedTools } =
      params

    // A key IS stored for this provider but this server can no longer decrypt
    // it (master key rotated or lost). Refuse HERE, before spending anything:
    // buildClaudeEnv strips every ambient ANTHROPIC_* var for an API provider,
    // so continuing would call the vendor with no credential and report an
    // opaque 401 that sends the operator looking for the wrong bug.
    if (provider?.kind === 'api' && provider.apiKeyUnreadable) {
      return {
        ok: false,
        resultText: '',
        costUsd: null,
        durationMs: 0,
        error: PROVIDER_KEY_UNREADABLE_MESSAGE,
      }
    }

    // Skills are loaded natively, through a throwaway local plugin — the only
    // route the SDK offers for a skill directory outside its settings sources.
    // See skills/claudePlugin.ts for the sdk.d.ts evidence behind that.
    const skillPlugin = buildSkillPlugin(params.skills ?? [])
    const mcpServers = buildMcpServerConfigs(params.mcpServers)
    const hasMcp = Object.keys(mcpServers).length > 0

    // The SDK wants an AbortController (not just a signal), so mirror the
    // caller's signal onto a local controller.
    const abortController = new AbortController()
    if (abortSignal.aborted) {
      abortController.abort()
    } else {
      abortSignal.addEventListener('abort', () => abortController.abort(), { once: true })
    }

    // --- the 「收到」 preamble ---------------------------------------------
    //
    // MEASURED, NOT ASSUMED (SDK 0.3.232, probed against an Anthropic-compatible
    // endpoint): this SDK yields ONE assistant message PER CONTENT BLOCK, so a
    // turn that says something and then calls a tool arrives as three separate
    // messages — `thinking`, then `text`, then `tool_use`. Text and tool_use are
    // therefore never in the same message, and a rule of the form "publish text
    // that came alongside a tool call" would never fire at all.
    //
    // So text is HELD instead, and released only when a tool_use turns up after
    // it — which is what proves it was a preamble rather than the final answer.
    // Text never followed by a tool call is the model finishing; it comes back
    // as `resultText` and must NOT also be reported here (see the contract on
    // RunTaskParams.onAssistantText), which is exactly why the buffer is
    // deliberately not flushed at the end of the stream.
    let pendingText: string[] = []
    function flushPendingText() {
      const text = pendingText.join('\n').trim()
      pendingText = []
      if (text && onAssistantText) onAssistantText(text)
    }

    let sawResult = false
    let result: RunTaskResult = {
      ok: false,
      resultText: '',
      costUsd: null,
      durationMs: 0,
      error: 'Agent process ended without a result',
    }

    // 'default' is the preset sentinel for "let the harness decide".
    const providerModel = provider?.model && provider.model !== 'default' ? provider.model : undefined

    // undefined -> fall back to the runtime default; an explicit null opts
    // this task out of the guardrail even when a default is configured.
    const effectiveBudgetUsd = params.budgetUsd !== undefined ? params.budgetUsd : taskBudgetUsd

    const stream = query({
      prompt,
      options: {
        cwd: workspaceDir,
        model: providerModel || config.model,
        permissionMode: 'bypassPermissions',
        settingSources: [],
        resume: sessionId ?? undefined,
        env: buildClaudeEnv(provider),
        maxTurns: 60,
        abortController,
        // The SDK enforces this natively: it stops the query and returns an
        // `error_max_budget_usd` result subtype once total_cost_usd crosses
        // the ceiling (see the 'result' handling below).
        ...(typeof effectiveBudgetUsd === 'number' ? { maxBudgetUsd: effectiveBudgetUsd } : {}),
        // The role's tool allow-list, when it declared one. Omitted entirely
        // otherwise so the SDK keeps its full default toolset.
        ...(allowedTools && allowedTools.length > 0 ? { allowedTools } : {}),

        // --- Capabilities the butler attached to this task ------------------
        // Skills: the synthesized plugin makes them DISCOVERABLE; `skills`
        // then filters the session down to exactly those. Both are required —
        // the plugin alone would leave discovery-default behaviour in charge,
        // and the filter alone has nothing to match against given
        // `settingSources: []` above.
        ...(skillPlugin
          ? {
              plugins: [{ type: 'local' as const, path: skillPlugin.pluginPath, skipMcpDiscovery: true }],
              skills: skillPlugin.skillNames,
            }
          : {}),
        // MCP: passed directly. `strictMcpConfig` confines the session to
        // exactly these servers, which matters because `cwd` is the room
        // workspace and an agent can WRITE a `.mcp.json` into it — without
        // this, one task could plant a server that a later task would load.
        ...(hasMcp ? { mcpServers, strictMcpConfig: true } : {}),
      },
    })

    try {
      for await (const msg of stream) {
        if (msg.type === 'system' && msg.subtype === 'init') {
          onSessionId(msg.session_id)
        } else if (msg.type === 'assistant') {
          for (const block of msg.message.content) {
            if (block.type === 'text') {
              if (block.text.trim()) pendingText.push(block.text)
            } else if (block.type === 'tool_use') {
              // A tool call proves the text before it was a preamble and not the
              // answer, so it is released HERE — before the tool_use event, so
              // the room reads the sentence above the tool card, and before the
              // tool has actually run.
              flushPendingText()
              const filePath = writtenFilePath(block.name, block.input)
              onToolUse(block.name, summarizeToolUse(block.name, block.input), filePath ? { filePath } : undefined)
            }
          }
        } else if (msg.type === 'result') {
          sawResult = true
          const usage = msg.usage ? toTokenUsage(msg.usage) : undefined
          // The SDK prices its own total_cost_usd with Anthropic's list prices.
          // That is meaningless against a third-party endpoint (GLM, DeepSeek,
          // a relay), so drop it there and let the local price table estimate.
          const trustCost = !provider?.baseUrl
          if (msg.subtype === 'success') {
            result = {
              ok: true,
              resultText: msg.result,
              costUsd: trustCost && typeof msg.total_cost_usd === 'number' ? msg.total_cost_usd : null,
              durationMs: msg.duration_ms,
              usage,
            }
          } else if (msg.subtype === 'error_max_budget_usd') {
            // The SDK already stopped the run; whatever tool calls it made
            // along the way already happened (files written, commands run) and
            // are not rolled back here — only the friendly error text changes.
            result = {
              ok: false,
              resultText: '',
              costUsd: trustCost && typeof msg.total_cost_usd === 'number' ? msg.total_cost_usd : null,
              durationMs: msg.duration_ms,
              error: budgetExceededMessage(msg.total_cost_usd ?? effectiveBudgetUsd ?? 0, effectiveBudgetUsd ?? 0),
              usage,
            }
          } else {
            // SDK error strings can quote the upstream response body, and a
            // rejecting vendor echoes the key it rejected. This text is
            // persisted as an AgentEvent and shown in the room, so redact it.
            const errorText = redact(
              msg.errors && msg.errors.length > 0 ? msg.errors.join('; ') : `Task ended with subtype "${msg.subtype}"`,
              provider?.apiKey,
            )
            result = {
              ok: false,
              resultText: '',
              costUsd: null,
              durationMs: msg.duration_ms,
              error: errorText,
              usage,
            }
          }
        }
      }
    } finally {
      // The staged plugin is per-run scratch under the OS temp dir. Cleaning up
      // in `finally` covers cancellation and thrown SDK errors too, so a room
      // that cancels a lot of tasks doesn't accumulate stale directories.
      skillPlugin?.cleanup()
    }

    if (!sawResult) {
      result = {
        ok: false,
        resultText: '',
        costUsd: null,
        durationMs: 0,
        error: 'Agent process ended without a result',
      }
    }

    return result
  }

  return { name: 'claude', runTask }
}
