// Resolves "which runtime, which provider, which model" for a single task.
//
// This replaces the old boot-time `config.runtime` choice: the decision is now
// made per task, from the room's provider selection, so different rooms in the
// same server can run on different vendors simultaneously.

import type { ProviderKind, Room } from '../../../../packages/shared/src/protocol'
import type { ResolvedProvider } from '../agent/runtimes/types'
import { config } from '../config'
import type { Db } from '../db'
import { harnessDialect, harnessRoutingEnabled } from '../harness/config'
import type { StoredProvider } from './types'

/** Runtime keys, matching each AgentRuntime's `name`. */
export type RuntimeName = 'claude' | 'codex' | 'openai' | 'harness'

export interface TaskTarget {
  runtimeName: RuntimeName
  /** Absent only on the legacy path where no provider row is configured. */
  provider?: ResolvedProvider
  /** For accounting: which provider id to stamp on events (undefined = legacy). */
  providerId?: string
  /** Display/pricing model name. Never empty. */
  model: string
  /** Drives whether a per-task USD cost is meaningful. */
  kind: ProviderKind
  /**
   * Prefix that namespaces stored session ids. A stored id only resumes when
   * it starts with this exact prefix.
   */
  sessionKeyPrefix: string
}

/**
 * Session ids are private to the (runtime, provider) pair that produced them:
 * a Claude Agent SDK session id is meaningless as a Codex thread id, and an
 * in-memory OpenAI session belongs to the endpoint it was built against.
 * Namespacing the stored id means a room that switches provider or model
 * simply starts a fresh session instead of failing to resume.
 */
export function sessionKeyPrefix(runtimeName: string, providerId: string | undefined): string {
  return `${runtimeName}:${providerId ?? '-'}:`
}

/** Extracts the raw session id when the stored value belongs to this target. */
export function extractSessionId(stored: string | null, prefix: string): string | null {
  if (!stored) return null
  return stored.startsWith(prefix) ? stored.slice(prefix.length) : null
}

/**
 * The single scoping rule for "can this room use this provider" (see
 * protocol.ts's "作用域解析规则" under the Teams section). A provider with no
 * `teamId` is global/shared — every room may use it, which is also the
 * behaviour every provider had before teams existed. A team-scoped provider
 * is reachable ONLY from a room in that exact team; a room with no team
 * cannot see it either (there is nothing to match).
 *
 * The single choke point every provider-candidate path in this file (and
 * agent/butler.ts's `targetForProvider`/`selectTarget`) filters through, so
 * "team-private key never leaks to another team's room" only has to be
 * proven once.
 */
export function providerVisibleToRoom(
  provider: { teamId?: string },
  room: { teamId?: string } | null | undefined,
): boolean {
  if (!provider.teamId) return true
  return provider.teamId === room?.teamId
}

function runtimeForProvider(p: StoredProvider): RuntimeName {
  if (p.kind === 'subscription') return p.runtime === 'codex' ? 'codex' : 'claude'
  return p.wire === 'openai' ? 'openai' : 'claude'
}

/**
 * Whether THIS task should run on the Codex harness bridge instead of the
 * runtime its provider would normally get.
 *
 * Three conditions, ALL required, and the default answer is no:
 *
 *   1. `CREWMIND_HARNESS` is switched on. Unset — which is every deployment
 *      that has not opted in — means this function always returns false and the
 *      whole server behaves exactly as it did before harness existed.
 *   2. The room is a WORKBENCH. Group rooms keep the existing runtimes: the
 *      harness's value (live item stream, approval cards, sandbox) is what the
 *      workbench was designed around, and a group room's folded task card would
 *      show none of it while paying the new code's risk.
 *   3. The bridge has an adapter for the provider's dialect — today DeepSeek
 *      (`wire: 'openai'` on api.deepseek.com) or Anthropic (`wire: 'anthropic'`
 *      on api.anthropic.com, which an empty base URL also means). Everything
 *      else keeps its current path. Moonshot / GLM / OpenRouter are recognised
 *      by `chatVendorOf` but deliberately not routed: they are chat/completions
 *      dialects the adapter has never been run against
 *      (experiments/codex-bridge/FINDINGS.md §5 budgets 0.5–1 day each).
 *
 * Deliberately NOT a fallback: when the harness is switched on but unusable
 * (binary missing), the runtime reports that as a task error. Silently routing
 * back to the old runtime would hide a broken deployment.
 */
export function shouldUseHarness(room: Room | null | undefined, stored: StoredProvider): boolean {
  if (!room) return false
  if (!harnessRoutingEnabled()) return false
  if (room.kind !== 'workbench') return false
  if (stored.kind !== 'api') return false
  return harnessDialect(stored.wire, stored.baseUrl) !== undefined
}

/** The pre-provider behavior, kept so an untouched .env still runs. */
function legacyTarget(): TaskTarget {
  const isCodex = config.runtime === 'codex'
  const runtimeName: RuntimeName = isCodex ? 'codex' : 'claude'
  return {
    runtimeName,
    // Each runtime has its own model namespace, so never fall back to the other's.
    model: isCodex ? config.codexModel || 'codex' : config.model || 'default',
    // Codex authenticates with a personal ChatGPT login (seat-based); the
    // legacy claude path is an API key, which is billed per token.
    kind: isCodex ? 'subscription' : 'api',
    sessionKeyPrefix: sessionKeyPrefix(runtimeName, undefined),
  }
}

/**
 * Picks the provider for a room:
 *   room.providerId -> config.defaultProviderId -> legacy CREWMIND_RUNTIME.
 * A referenced provider that is missing or disabled degrades to the next step
 * rather than failing the task outright.
 */
export function resolveTaskTarget(db: Db, room: Room): TaskTarget {
  const candidates = [room.providerId, config.defaultProviderId].filter(
    (id): id is string => typeof id === 'string' && id.length > 0,
  )

  let stored: StoredProvider | null = null
  for (const id of candidates) {
    const found = db.getProviderById(id)
    if (found && found.enabled && providerVisibleToRoom(found, room)) {
      stored = found
      break
    }
    if (found && !found.enabled) {
      console.warn(`[providers] provider ${id} is disabled; falling back for room ${room.id}`)
    } else if (found && !providerVisibleToRoom(found, room)) {
      console.warn(
        `[providers] provider ${id} is scoped to another team; not visible to room ${room.id}, falling back`,
      )
    } else if (!found) {
      console.warn(`[providers] provider ${id} not found; falling back for room ${room.id}`)
    }
  }

  if (!stored) return legacyTarget()

  const runtimeName = shouldUseHarness(room, stored) ? 'harness' : runtimeForProvider(stored)
  // A room-pinned model must still belong to this provider; otherwise it is a
  // leftover from a previous provider selection and the default is used.
  const pinned = room.model && stored.models.includes(room.model) ? room.model : undefined
  const model = pinned || stored.models[0] || (stored.kind === 'subscription' ? 'default' : '')

  const provider: ResolvedProvider = {
    id: stored.id,
    name: stored.name,
    kind: stored.kind,
    model,
  }
  if (stored.kind === 'api') {
    provider.wire = stored.wire
    provider.baseUrl = stored.baseUrl
    provider.apiKey = stored.apiKey
    // Carried through so the runtime can fail with "re-enter this key" rather
    // than calling the vendor with no credential at all. See StoredProvider.
    if (stored.apiKeyUnreadable) provider.apiKeyUnreadable = true
  } else {
    provider.runtime = stored.runtime
  }

  return {
    runtimeName,
    provider,
    providerId: stored.id,
    model: model || 'default',
    kind: stored.kind,
    sessionKeyPrefix: sessionKeyPrefix(runtimeName, stored.id),
  }
}
