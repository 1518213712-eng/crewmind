/*
 * Secret redaction for anything that can end up in a log line, an error
 * message, an AgentEvent or a chat bubble.
 *
 * WHY THIS EXISTS: encrypting the database closes the "someone got the backup"
 * hole, but a key is still plaintext the moment the server uses it — and the
 * most common way one escapes is not a stolen file, it is an error string.
 * Vendors happily echo the credential they rejected:
 *
 *   {"error":{"message":"Incorrect API key provided: sk-abc...xyz","code":...}}
 *
 * and Crewmind funnels vendor error bodies straight into the provider-test
 * result and into task failure messages, which are persisted and shown in the
 * room. Every one of those paths goes through redact() first.
 *
 * Two layers, both cheap:
 *   redact(text, ...known)  — blanks the exact secrets we are holding (the
 *                             strongest guarantee: no pattern to outsmart),
 *                             then
 *   pattern sweep           — blanks anything that merely LOOKS like a key, so
 *                             a credential we never held (a proxy's own token,
 *                             a key echoed from a different account) is caught
 *                             too.
 */

/** What a redacted secret is replaced with. Keeps the vendor prefix as a hint. */
function maskOf(secret: string): string {
  const prefixMatch = secret.match(/^(sk-ant-|sk-proj-|sk-or-|sk-|gsk_|ghp_|xoxb-|Bearer )/)
  const prefix = prefixMatch ? prefixMatch[1] : ''
  return `${prefix}***`
}

/**
 * Token shapes worth blanking even when we don't know the value. Deliberately
 * conservative — long, high-entropy, vendor-prefixed strings only, so ordinary
 * error prose and model output survive intact.
 */
const PATTERNS: RegExp[] = [
  // OpenAI / DeepSeek / Moonshot / OpenRouter / Groq family, incl. sk-ant-, sk-proj-, sk-or-v1-.
  /\bsk-(?:[A-Za-z0-9-]+-)?[A-Za-z0-9_-]{16,}/g,
  // Anthropic admin keys, Google, GitHub, Slack, HuggingFace.
  /\b(?:AIza[0-9A-Za-z_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|hf_[A-Za-z0-9]{20,}|gsk_[A-Za-z0-9]{20,})/g,
  // `Authorization: Bearer <token>` in a serialized header dump.
  /\b(Bearer|bearer)\s+[A-Za-z0-9._~+/=-]{20,}/g,
  // x-api-key / api_key / apiKey / authorization spelled as a JSON or query field.
  /("?(?:x-)?api[_-]?key"?\s*[:=]\s*"?)[A-Za-z0-9._~+/=-]{12,}/gi,
]

/**
 * Returns `text` with every secret blanked.
 *
 * Pass any credentials you are actually holding as `known` — an exact-match
 * replacement is not fooled by an unfamiliar key format, whereas the pattern
 * sweep alone is only as good as its regexes.
 *
 * Safe on undefined/empty input (returns '' / the input unchanged), so callers
 * never need a guard.
 */
export function redact(text: string, ...known: Array<string | null | undefined>): string {
  if (!text) return text
  let out = text

  for (const secret of known) {
    if (!secret || secret.length < 8) continue
    // split/join rather than a RegExp: the secret is arbitrary text and must
    // never be interpreted as a pattern.
    out = out.split(secret).join(maskOf(secret))
    // Vendors often echo only the head and tail ("sk-abc…wxyz"); catching the
    // full value above covers the common case, and this catches a bare tail.
    if (secret.length >= 16) {
      const tail = secret.slice(-10)
      out = out.split(tail).join('***')
    }
  }

  for (const pattern of PATTERNS) {
    out = out.replace(pattern, (match, ...rest) => {
      // The api-key-field pattern keeps its captured label ("api_key": ).
      const first = rest[0]
      if (typeof first === 'string' && first && match.startsWith(first)) return `${first}***`
      if (/^(Bearer|bearer)\s/.test(match)) return `${match.split(/\s+/)[0]} ***`
      return maskOf(match)
    })
  }

  return out
}

/**
 * Turns any thrown value into a redacted, single-line string. Use instead of
 * `err.message` wherever a provider credential could be in scope: a fetch
 * failure can carry the request URL, and some SDKs put headers in the message.
 */
export function redactError(err: unknown, ...known: Array<string | null | undefined>): string {
  const raw = err instanceof Error ? err.message : String(err)
  return redact(raw, ...known)
}

/** A key rendered for human eyes — `sk-f0d7…` — never the whole thing. */
export function keyFingerprint(secret: string | null | undefined): string {
  if (!secret) return '(none)'
  if (secret.length <= 8) return '***'
  return `${secret.slice(0, 7)}…`
}
