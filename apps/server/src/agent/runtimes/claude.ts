import { query } from '@anthropic-ai/claude-agent-sdk'
import { config } from '../../config'
import { summarizeToolUse } from '../summarize'
import type { AgentRuntime, RunTaskParams, RunTaskResult } from './types'

/**
 * Runs a task via the local Claude Agent SDK (API key / gateway auth).
 * This is a straight extraction of the message loop that used to live in
 * manager.ts — behavior is unchanged.
 */
export function createClaudeRuntime(): AgentRuntime {
  async function runTask(params: RunTaskParams): Promise<RunTaskResult> {
    const { prompt, workspaceDir, sessionId, abortSignal, onSessionId, onToolUse } = params

    // The SDK wants an AbortController (not just a signal), so mirror the
    // caller's signal onto a local controller.
    const abortController = new AbortController()
    if (abortSignal.aborted) {
      abortController.abort()
    } else {
      abortSignal.addEventListener('abort', () => abortController.abort(), { once: true })
    }

    let sawResult = false
    let result: RunTaskResult = {
      ok: false,
      resultText: '',
      costUsd: null,
      durationMs: 0,
      error: 'Agent process ended without a result',
    }

    const stream = query({
      prompt,
      options: {
        cwd: workspaceDir,
        model: config.model,
        permissionMode: 'bypassPermissions',
        settingSources: [],
        resume: sessionId ?? undefined,
        // Strip empty-string vars (e.g. a blank ANTHROPIC_BASE_URL= line in .env)
        // so the agent CLI treats them as unset rather than as "".
        env: Object.fromEntries(
          Object.entries(process.env).filter(([, v]) => v !== undefined && v !== ''),
        ) as Record<string, string>,
        maxTurns: 60,
        abortController,
      },
    })

    for await (const msg of stream) {
      if (msg.type === 'system' && msg.subtype === 'init') {
        onSessionId(msg.session_id)
      } else if (msg.type === 'assistant') {
        for (const block of msg.message.content) {
          if (block.type === 'tool_use') {
            onToolUse(block.name, summarizeToolUse(block.name, block.input))
          }
        }
      } else if (msg.type === 'result') {
        sawResult = true
        if (msg.subtype === 'success') {
          result = {
            ok: true,
            resultText: msg.result,
            costUsd: typeof msg.total_cost_usd === 'number' ? msg.total_cost_usd : null,
            durationMs: msg.duration_ms,
          }
        } else {
          const errorText =
            msg.errors && msg.errors.length > 0 ? msg.errors.join('; ') : `Task ended with subtype "${msg.subtype}"`
          result = {
            ok: false,
            resultText: '',
            costUsd: null,
            durationMs: msg.duration_ms,
            error: errorText,
          }
        }
      }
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
