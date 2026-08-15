// Internal provider shape (server-side only) and the sanitizer that turns it
// into the client-facing `Provider` from the shared protocol.
//
// SECURITY: `StoredProvider.apiKey` is the raw secret. It is stored in plain
// text in SQLite (acceptable for a self-hosted, single-tenant deployment where
// the DB file already lives next to the workspaces it can read), but it must
// NEVER leave the process. Every response that carries a provider goes through
// `toPublicProvider()`, which drops the key and exposes only `hasApiKey`.

import type {
  Provider,
  ProviderKind,
  SubscriptionRuntime,
  WireProtocol,
} from '../../../../packages/shared/src/protocol'

export interface StoredProvider {
  id: string
  name: string
  kind: ProviderKind
  enabled: boolean
  /** Models this provider offers, in display order. */
  models: string[]
  createdAt: number

  // --- kind: 'api' ---
  wire?: WireProtocol
  /**
   * Custom endpoint root. Empty/undefined = the vendor's official base URL.
   *
   * Note the two wires use different conventions, matching what each vendor
   * documents:
   *   - wire 'openai'    -> base already ends in the version segment
   *                         (".../v1"); the runtime appends "/chat/completions".
   *   - wire 'anthropic' -> base is the API root WITHOUT "/v1"
   *                         (e.g. "https://api.z.ai/api/anthropic"); the
   *                         Claude harness appends "/v1/messages" itself.
   */
  baseUrl?: string
  /** Raw secret — never serialize this to a client. */
  apiKey?: string

  // --- kind: 'subscription' ---
  runtime?: SubscriptionRuntime
}

/** Result of a read-only probe for a locally-installed subscription runtime. */
export interface RuntimeAvailability {
  available: boolean
  /** Human-readable reason, present when `available` is false. */
  reason?: string
}

/**
 * The ONLY sanctioned way to hand a provider to a client. Strips `apiKey` and
 * replaces it with a boolean. Availability comes from a separate read-only
 * probe (see providers/detect.ts) and is only meaningful for subscriptions.
 */
export function toPublicProvider(p: StoredProvider, availability?: RuntimeAvailability): Provider {
  const out: Provider = {
    id: p.id,
    name: p.name,
    kind: p.kind,
    enabled: p.enabled,
    models: p.models,
    createdAt: p.createdAt,
  }
  if (p.kind === 'api') {
    out.wire = p.wire
    out.baseUrl = p.baseUrl
    out.hasApiKey = Boolean(p.apiKey)
  } else {
    out.runtime = p.runtime
    if (availability) {
      out.available = availability.available
      if (!availability.available && availability.reason) {
        out.unavailableReason = availability.reason
      }
    }
  }
  return out
}
