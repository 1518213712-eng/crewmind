// Internal provider shape (server-side only) and the sanitizer that turns it
// into the client-facing `Provider` from the shared protocol.
//
// SECURITY: `StoredProvider.apiKey` is the raw secret, in plaintext — this
// shape is the DECRYPTED, in-memory view. At rest the `providers.api_key`
// column holds `enc:v1:…` AES-256-GCM ciphertext (crypto/secrets.ts); db.ts
// encrypts on the way in and decrypts on the way out, so nothing else in the
// server has to think about it.
//
// The plaintext must NEVER leave the process. Every response that carries a
// provider goes through `toPublicProvider()`, which drops the key and exposes
// only `hasApiKey`. Never log it, never put it in an AgentEvent, and never
// interpolate it into an error string (use crypto/redact.ts).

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
  /**
   * 团队作用域 (2026-08-22, see protocol.ts Provider.teamId). Unset = global,
   * every room may select it — the pre-existing behaviour, preserved for
   * backward compatibility. providers/resolve.ts's `providerVisibleToRoom`
   * is the single place that reads this to decide reachability.
   */
  teamId?: string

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
  /**
   * True when a key IS stored but could not be decrypted — the master key was
   * rotated or lost. `apiKey` is left undefined in that case, deliberately:
   * handing the raw ciphertext to a vendor as if it were a key would be worse
   * than having no key at all. Callers should surface
   * PROVIDER_KEY_UNREADABLE rather than a generic "no key configured", so the
   * operator knows to re-enter it instead of hunting for a bug.
   */
  apiKeyUnreadable?: boolean

  // --- kind: 'subscription' ---
  runtime?: SubscriptionRuntime
}

/**
 * Machine-readable marker for "there is a key on this provider, but this server
 * can no longer read it". Prefixed onto the human sentence so a client (or a
 * log grep) can key off it without parsing Chinese prose.
 */
export const PROVIDER_KEY_UNREADABLE = 'provider_key_unreadable'

/** The one sentence a human should see when a stored key cannot be decrypted. */
export const PROVIDER_KEY_UNREADABLE_MESSAGE =
  `${PROVIDER_KEY_UNREADABLE}: 这个供应商的密钥无法解密（服务器的主密钥 ` +
  `CREWMIND_SECRET_KEY 变了或丢了），请在「模型供给」里重新填写一次密钥。`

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
  if (p.teamId) out.teamId = p.teamId
  if (p.kind === 'api') {
    out.wire = p.wire
    out.baseUrl = p.baseUrl
    // An UNREADABLE key reports hasApiKey: false on purpose. The only thing
    // the operator can do about it is type a new key in, and that is exactly
    // what the "no key saved" UI state prompts them to do. Claiming a key is
    // saved while every request using it fails would be the worse lie.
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
