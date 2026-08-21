// The fourth runtime: Crewmind tasks running on the real Codex harness.
//
// The other three runtimes drive a model directly and infer what happened from
// whatever the wire tells them. This one drives `codex-app-server`, which owns
// the sandbox, the approval gate, the item lifecycle and the token accounting,
// and which speaks the Responses API to a loopback bridge that translates to
// the room's actual vendor (see ../../harness/).
//
//   Crewmind task            harness thread   (one task = one thread)
//   Crewmind turn            harness turn
//   cancel_task              turn/interrupt
//   workbench 追加消息        turn/steer        (via RunTaskParams.registerSteer)
//   item_started/completed   item/started, item/completed
//   item_delta               item/agentMessage/delta, item/reasoning/textDelta,
//                            item/commandExecution/outputDelta
//   approval_prompt          item/commandExecution|fileChange/requestApproval
//
// ROUTING: nothing reaches this file unless CREWMIND_HARNESS is on AND the room
// is a workbench AND the bridge has an adapter for its provider — DeepSeek
// (chat/completions) or Anthropic (Messages API), see providers/resolve.ts.
// Default off — an untouched deployment behaves exactly as it did before.

import { estimateCostUsd } from '../../providers/pricing'
import { BRIDGE_PROVIDER_ID, getAppServer, type AppServerClient } from '../../harness/appServer'
import { harnessAvailability, harnessDialect } from '../../harness/config'
import { buildBaseInstructions } from '../../harness/instructions'
import { mapThreadItem } from '../../harness/items'
import type { ApprovalDecision, TokenUsage } from '../../../../../packages/shared/src/protocol'
import type { AgentRuntime, RunTaskParams, RunTaskResult } from './types'

type Json = Record<string, unknown>

/** Test seam: lets the e2e/unit suites drive a fake app-server. */
export interface HarnessRuntimeDeps {
  getClient?: () => Promise<AppServerClient>
  /** Name shown to the model. Only used when the manager doesn't supply one. */
  now?: () => number
}

const APPROVAL_METHODS: Record<string, 'command' | 'patch'> = {
  'item/commandExecution/requestApproval': 'command',
  'item/fileChange/requestApproval': 'patch',
}

export function createHarnessRuntime(deps: HarnessRuntimeDeps = {}): AgentRuntime {
  const now = deps.now ?? (() => Date.now())
  const getClient = deps.getClient ?? (() => getAppServer())

  async function runTask(params: RunTaskParams): Promise<RunTaskResult> {
    const startedAt = now()
    const fail = (error: string): RunTaskResult => ({
      ok: false,
      resultText: '',
      costUsd: null,
      durationMs: now() - startedAt,
      error,
    })

    const availability = harnessAvailability()
    if (!availability.available) return fail(availability.reason as string)

    const provider = params.provider
    if (!provider || provider.kind !== 'api') {
      return fail('harness 运行时需要一个 API 类型的模型来源（当前房间没有配置）。')
    }
    if (provider.apiKeyUnreadable) {
      return fail(`模型来源「${provider.name}」的密钥无法解密，请在管理模式里重新填写一次。`)
    }
    if (!provider.apiKey) {
      return fail(`模型来源「${provider.name}」还没有填 API Key。`)
    }
    // Which adapter this provider maps onto. Undefined means routing sent us a
    // provider the bridge has no translation for — a bug in resolve.ts, not a
    // user error, so it says so rather than blaming the room's configuration.
    const dialect = harnessDialect(provider.wire, provider.baseUrl)
    if (!dialect) {
      return fail(
        `模型来源「${provider.name}」的接口类型 harness 桥接还不支持（目前只支持 DeepSeek 与 Anthropic）。`,
      )
    }
    // An Anthropic provider legitimately has an EMPTY base URL — that is the
    // documented way to say "the vendor's own endpoint" (providers/presets.ts),
    // and the bridge fills in api.anthropic.com. Only the chat dialect needs
    // one, because there is no default to fall back to.
    if (dialect === 'chat' && !provider.baseUrl) {
      return fail(`模型来源「${provider.name}」没有 base URL，harness 桥接无法确定上游地址。`)
    }

    let client: AppServerClient
    try {
      client = await getClient()
    } catch (err) {
      return fail(err instanceof Error ? err.message : String(err))
    }

    // --- thread ------------------------------------------------------------
    const baseInstructions = buildBaseInstructions({ workspaceDir: params.workspaceDir })
    let threadId: string
    try {
      threadId = await openThread(client, params, baseInstructions)
    } catch (err) {
      return fail(`无法在 harness 里开启会话：${err instanceof Error ? err.message : String(err)}`)
    }

    // Credentials go in HERE and nowhere else — in memory, keyed by thread.
    client.bridge.register(threadId, {
      baseUrl: provider.baseUrl ?? '',
      apiKey: provider.apiKey,
      model: provider.model || '',
      dialect,
    })
    params.onSessionId(threadId)

    // --- per-turn state ----------------------------------------------------
    const agentMessages: string[] = []
    const usage: TokenUsage = { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 }
    /** app-server item id -> the Crewmind itemIds we opened for it. */
    const openItems = new Map<string, string[]>()
    let turnId: string | null = null
    let settled = false
    let outcome: { ok: boolean; error?: string } | null = null
    let resolveTurn: () => void = () => {}
    const turnFinished = new Promise<void>((resolve) => {
      resolveTurn = resolve
    })
    const finish = (result: { ok: boolean; error?: string }) => {
      if (settled) return
      settled = true
      outcome = result
      resolveTurn()
    }

    // --- notifications -----------------------------------------------------
    const offNotification = client.onNotification((method, notifParams) => {
      if (notifParams.threadId !== threadId) return
      switch (method) {
        case 'turn/started': {
          const turn = notifParams.turn as Json | undefined
          if (turn?.id) turnId = String(turn.id)
          break
        }
        case 'item/started': {
          const item = notifParams.item as Json
          const mapped = mapThreadItem({
            item,
            workspaceDir: params.workspaceDir,
            phase: 'started',
            at: Number(notifParams.startedAtMs ?? now()),
          })
          if (mapped.length > 0) openItems.set(String(item.id), mapped.map((m) => m.itemId))
          for (const workItem of mapped) params.onItemStarted?.(workItem)
          break
        }
        case 'item/completed': {
          const item = notifParams.item as Json
          const mapped = mapThreadItem({
            item,
            workspaceDir: params.workspaceDir,
            phase: 'completed',
            at: Number(notifParams.completedAtMs ?? now()),
          })
          // An item the harness never announced (or one we mapped to a
          // different number of rows on completion, e.g. a patch that touched
          // more files than it started with) must still be opened before it is
          // closed — the manager drops an unmatched completion's deltas and
          // logs a runtime bug otherwise.
          const known = new Set(openItems.get(String(item.id)) ?? [])
          for (const workItem of mapped) {
            if (!known.has(workItem.itemId)) params.onItemStarted?.({ ...workItem, ok: undefined, completedAt: undefined })
            params.onItemCompleted?.(workItem)
          }
          openItems.delete(String(item.id))

          if (item.type === 'agentMessage') {
            const text = String(item.text ?? '').trim()
            if (text) {
              agentMessages.push(text)
              // Everything except the last message is a preamble. The manager
              // publishes only the FIRST onAssistantText, and the final answer
              // rides RunTaskResult.resultText — so calling this for every
              // message except while it is still the newest would double-post.
              if (agentMessages.length > 1) params.onAssistantText?.(agentMessages[agentMessages.length - 2]!)
            }
          }
          if (item.type === 'commandExecution' || item.type === 'mcpToolCall' || item.type === 'dynamicToolCall') {
            // Keep the legacy, protocol-compatible report alive so group-room
            // task cards and file-contention detection keep working unchanged.
            const label = mapped[0]?.summary ?? ''
            params.onToolUse(toolNameOf(item), label)
          }
          if (item.type === 'fileChange') {
            for (const workItem of mapped) {
              params.onToolUse('apply_patch', workItem.summary, { filePath: workItem.relPath })
            }
          }
          break
        }
        case 'item/agentMessage/delta':
        case 'item/reasoning/textDelta':
        case 'item/reasoning/summaryTextDelta':
        case 'item/commandExecution/outputDelta': {
          const ids = openItems.get(String(notifParams.itemId))
          const delta = String(notifParams.delta ?? '')
          if (!ids || ids.length === 0 || !delta) break
          // Only ever the FIRST row: a multi-file patch has no single stream.
          params.onItemDelta?.(ids[0]!, delta)
          break
        }
        case 'thread/tokenUsage/updated': {
          // `last` is one model call; `total` is the whole thread (which may
          // already carry earlier turns). Summing `last` gives THIS turn.
          const last = (notifParams.tokenUsage as Json | undefined)?.last as Json | undefined
          if (!last) break
          const input = Number(last.inputTokens ?? 0)
          const cached = Number(last.cachedInputTokens ?? 0)
          // Convention (runtimes/types.ts): inputTokens EXCLUDES cached.
          usage.inputTokens += Math.max(0, input - cached)
          usage.cachedInputTokens += cached
          usage.outputTokens += Number(last.outputTokens ?? 0)
          break
        }
        case 'turn/completed': {
          const turn = notifParams.turn as Json | undefined
          const status = String(turn?.status ?? '')
          if (status === 'completed') finish({ ok: true })
          else finish({ ok: false, error: describeTurnError(turn) })
          break
        }
        case 'error': {
          // `willRetry` means the app-server is handling it itself and the turn
          // is still alive — ending the task here would abandon a turn that is
          // about to succeed.
          if (notifParams.willRetry === true) {
            console.warn('[harness] 可重试错误:', describeTurnError({ error: notifParams.error }))
            break
          }
          finish({ ok: false, error: describeTurnError({ error: notifParams.error }) })
          break
        }
        default:
          break
      }
    })

    // --- approvals ---------------------------------------------------------
    const offServerRequest = client.onServerRequest((method, id, requestParams) => {
      if (requestParams.threadId !== threadId) return false
      const action = APPROVAL_METHODS[method]
      if (action) {
        void handleApproval(client, params, method, id, requestParams, action)
        return true
      }
      if (method === 'item/tool/requestUserInput') {
        // The model asked the human a question mid-turn. Crewmind has no UI for
        // that yet, so it is answered honestly rather than left to hang the
        // turn forever (which is what silence would do).
        client.respond(id, { response: '（本次运行无法中途向人提问，请基于已有信息继续，或在结果里说明你需要什么。）' })
        return true
      }
      return false
    })

    // --- cancellation ------------------------------------------------------
    const onAbort = () => {
      if (turnId) {
        client.request('turn/interrupt', { threadId, turnId }).catch(() => {
          /* the turn may already be over; the abort still stands */
        })
      }
      finish({ ok: false, error: 'Task aborted' })
    }
    if (params.abortSignal.aborted) onAbort()
    else params.abortSignal.addEventListener('abort', onAbort, { once: true })

    // --- steering ----------------------------------------------------------
    params.registerSteer?.((text: string) => {
      if (settled || !turnId) return false
      client
        .request('turn/steer', {
          threadId,
          expectedTurnId: turnId,
          input: [{ type: 'text', text }],
        })
        .catch((err) => console.warn('[harness] turn/steer 失败:', err))
      return true
    })

    // --- the process dying mid-turn ----------------------------------------
    const offDown = client.onDown((reason) =>
      finish({ ok: false, error: `harness 进程中断（${reason}），任务未能完成。` }),
    )

    try {
      const started = await client.request('turn/start', {
        threadId,
        input: [{ type: 'text', text: params.prompt }],
      })
      const turn = started.turn as Json | undefined
      if (turn?.id) turnId = String(turn.id)
      await turnFinished
    } catch (err) {
      finish({ ok: false, error: err instanceof Error ? err.message : String(err) })
    } finally {
      offNotification()
      offServerRequest()
      offDown()
      params.abortSignal.removeEventListener('abort', onAbort)
      // The thread stays alive inside the harness (that is what resuming a
      // colleague's session means), but its credentials do not stay registered.
      client.bridge.unregister(threadId)
    }

    const durationMs = now() - startedAt
    const resultText = agentMessages[agentMessages.length - 1] ?? ''
    const cost = estimateCostUsd(provider.model, usage, { kind: provider.kind })
    const settledOutcome: { ok: boolean; error?: string } = outcome ?? {
      ok: false,
      error: 'harness 没有报告任何结果',
    }
    if (!settledOutcome.ok) {
      return {
        ok: false,
        resultText,
        costUsd: cost.costUsd,
        durationMs,
        usage,
        error: settledOutcome.error ?? 'harness 任务失败',
      }
    }
    return { ok: true, resultText, costUsd: cost.costUsd, durationMs, usage }
  }

  return { name: 'harness', runTask }
}

// ---------------------------------------------------------------------------

async function openThread(
  client: AppServerClient,
  params: RunTaskParams,
  baseInstructions: string,
): Promise<string> {
  const common = {
    cwd: params.workspaceDir,
    // The agent asks before it runs a command or writes outside the workspace.
    // This is the entire reason the harness is worth having: the approval
    // reaches a human in the room instead of being auto-answered.
    approvalPolicy: 'on-request',
    // Writing inside the room's shared folder is the JOB; everything else is
    // gated by the sandbox and then by an approval.
    sandbox: 'workspace-write',
    model: params.provider?.model || undefined,
    modelProvider: BRIDGE_PROVIDER_ID,
    // Replaces Codex's own ~20.7 KB coding-agent prompt. See harness/instructions.ts.
    baseInstructions,
  }
  if (params.sessionId) {
    try {
      const resumed = await client.request('thread/resume', { threadId: params.sessionId, ...common })
      const thread = resumed.thread as Json | undefined
      if (thread?.id) return String(thread.id)
    } catch (err) {
      // A session id from a previous process/CODEX_HOME is simply gone. Starting
      // fresh is the right degradation — the alternative is failing a task
      // because of bookkeeping.
      console.warn(`[harness] 无法恢复会话 ${params.sessionId}，改为新建：`, err)
    }
  }
  const started = await client.request('thread/start', common)
  const thread = started.thread as Json | undefined
  if (!thread?.id) throw new Error('thread/start 没有返回 thread id')
  return String(thread.id)
}

async function handleApproval(
  client: AppServerClient,
  params: RunTaskParams,
  method: string,
  id: number | string,
  requestParams: Json,
  action: 'command' | 'patch',
): Promise<void> {
  const ask = params.onApprovalRequest
  const { summary, detail } = describeApproval(action, requestParams)
  let decision: ApprovalDecision = 'reject'
  try {
    // No hook wired (a runtime override in a test, say) means nothing can
    // approve — refusing is the safe answer, never auto-accepting.
    decision = ask ? await ask(action, summary, detail) : 'reject'
  } catch (err) {
    console.error('[harness] 审批请求失败，按拒绝处理:', err)
  }
  try {
    // `decline` lets the turn continue with the refusal fed back to the model;
    // `cancel` would kill the turn outright. A human saying "no, not that
    // command" usually means "do it another way", not "stop working".
    client.respond(id, { decision: decision === 'accept' ? 'accept' : 'decline' })
  } catch (err) {
    console.error(`[harness] 无法回应审批请求 ${method}:`, err)
  }
}

function describeApproval(action: 'command' | 'patch', p: Json): { summary: string; detail?: string } {
  if (action === 'command') {
    const command = String(p.command ?? '')
    const reason = p.reason ? String(p.reason) : ''
    return {
      summary: reason || `要执行命令：${command.slice(0, 120)}`,
      detail: [command ? `命令：${command}` : '', p.cwd ? `目录：${String(p.cwd)}` : '']
        .filter(Boolean)
        .join('\n') || undefined,
    }
  }
  const reason = p.reason ? String(p.reason) : ''
  const root = p.grantRoot ? String(p.grantRoot) : ''
  return {
    summary: reason || '要修改工作区外的文件',
    detail: root ? `请求写入范围：${root}` : undefined,
  }
}

function toolNameOf(item: Json): string {
  if (item.type === 'commandExecution') return 'shell'
  if (item.type === 'mcpToolCall') return `${String(item.server ?? '')}.${String(item.tool ?? '')}`
  if (item.type === 'dynamicToolCall') return String(item.tool ?? 'tool')
  return String(item.type ?? 'tool')
}

function describeTurnError(turn: Json | undefined): string {
  const error = turn?.error as Json | undefined
  if (error?.message) {
    const details = error.additionalDetails ? `（${String(error.additionalDetails)}）` : ''
    return `${String(error.message)}${details}`
  }
  const status = String(turn?.status ?? 'failed')
  if (status === 'cancelled') return 'Task aborted'
  return `harness turn ${status}`
}
