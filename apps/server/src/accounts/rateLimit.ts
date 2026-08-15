// A deliberately tiny in-memory rate limiter for the auth endpoints.
//
// Self-hosted Crewmind runs as a single process, so a Map is the whole story —
// no Redis, no third-party middleware. It exists to make online password
// guessing impractical, not to be a general-purpose traffic shaper. Counters
// live in memory and reset on restart, which is an acceptable trade for a
// single-tenant server.

export interface RateLimitResult {
  allowed: boolean
  /** Seconds until the caller may retry. Only meaningful when `allowed` is false. */
  retryAfterSec: number
}

export interface RateLimiter {
  check(key: string): RateLimitResult
  /** Drops a key's history — used after a successful login so a legitimate
   * user who fat-fingered their password a few times isn't left throttled. */
  reset(key: string): void
}

export interface RateLimiterOptions {
  /** Maximum number of attempts allowed inside the window. */
  limit: number
  /** Sliding window length in milliseconds. */
  windowMs: number
  /** Injectable clock, for tests. */
  now?: () => number
}

/**
 * Sliding-window counter keyed by caller (in practice: `ip:endpoint`).
 *
 * Created per server instance rather than as module state so that each
 * `registerRoutes` call — including one per test — gets a clean limiter
 * instead of inheriting counts from an unrelated fastify instance.
 */
export function createRateLimiter(options: RateLimiterOptions): RateLimiter {
  const { limit, windowMs } = options
  const now = options.now ?? (() => Date.now())
  const hits = new Map<string, number[]>()
  // Bounds memory on a server being sprayed from many source addresses: once
  // the map gets large, drop every key whose window has fully expired.
  const SWEEP_THRESHOLD = 5000

  function sweep(cutoff: number): void {
    for (const [key, timestamps] of hits) {
      const live = timestamps.filter((t) => t > cutoff)
      if (live.length === 0) hits.delete(key)
      else hits.set(key, live)
    }
  }

  return {
    check(key: string): RateLimitResult {
      const at = now()
      const cutoff = at - windowMs
      if (hits.size > SWEEP_THRESHOLD) sweep(cutoff)

      const recent = (hits.get(key) ?? []).filter((t) => t > cutoff)
      if (recent.length >= limit) {
        const oldest = recent[0] ?? at
        // Do NOT record this attempt: otherwise a client that keeps hammering
        // pushes its own window forward and can never get back in.
        hits.set(key, recent)
        return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((oldest + windowMs - at) / 1000)) }
      }
      recent.push(at)
      hits.set(key, recent)
      return { allowed: true, retryAfterSec: 0 }
    },

    reset(key: string): void {
      hits.delete(key)
    },
  }
}
