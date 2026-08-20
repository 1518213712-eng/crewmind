// Resolves "which runtime, which provider, which model" for a single task.
//
// This replaces the old boot-time `config.runtime` choice: the decision is now
// made per task, from the room's provider selection, so different rooms in the
// same server can run on different vendors simultaneously.

import type { ProviderKind, Room } from '../../../../packages/shared/src/protocol'
import type { ResolvedProvider } from '../agent/runtimes/types'
import { config } from '../config'
import type { Db } from '../db'
import type { StoredProvider } from './types'

/** Runtime keys, matching each AgentRuntime's `name`. */
export type RuntimeName = 'claude' | 'codex' | 'openai'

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

function runtimeForProvider(p: StoredProvider): RuntimeName {
  if (p.kind === 'subscription') return p.runtime === 'codex' ? 'codex' : 'claude'
  return p.wire === 'openai' ? 'openai' : 'claude'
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
    if (found && found.enabled) {
      stored = found
      break
    }
    if (found && !found.enabled) {
      console.warn(`[providers] provider ${id} is disabled; falling back for room ${room.id}`)
    } else if (!found) {
      console.warn(`[providers] provider ${id} not found; falling back for room ${room.id}`)
    }
  }

  if (!stored) return legacyTarget()

  const runtimeName = runtimeForProvider(stored)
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
