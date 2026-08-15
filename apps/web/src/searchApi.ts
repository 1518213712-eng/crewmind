// REST client for the unified search feature (apps/server/src/routes/search.ts).
// Kept separate from ../api.ts (owned by another module) so this feature never
// has to touch a file outside its own ownership.
//
// Mirrors the request() helper in api.ts: same fetch-with-bearer-token shape,
// same error handling, just scoped to this one endpoint.

/** Mirrors apps/server/src/search/index.ts SearchKind — not part of the shared protocol package. */
export type SearchKind = 'message' | 'task' | 'file' | 'knowledge' | 'room' | 'member'

/** kind 'member' only — a human account or a hired agent colleague. */
export type SearchMemberType = 'user' | 'agent'

/**
 * Mirrors apps/server/src/search/index.ts SearchHit.
 *
 * `snippet` has its matched span wrapped between the sentinel characters
 * HL_START (U+0001) and HL_END (U+0002) — split on those to render a
 * highlight; never treat the string as HTML.
 */
export interface SearchHit {
  kind: SearchKind
  /**
   * The room to navigate to. For kind 'room' this is the matched room itself
   * (`refId === roomId`); for kind 'member' it is a room the requester and the
   * matched member are BOTH in — a member in several shared rooms therefore
   * produces one hit per room, which is exactly the "where do I find them"
   * answer this kind exists to give.
   */
  roomId: string
  roomName: string
  /** Message id / task id / file relPath / 'CREWMIND.md' / room id / user or agent-member id. */
  refId: string
  title: string
  snippet: string
  createdAt: number
  /** Present on kind 'member' only. */
  memberType?: SearchMemberType
}

export const SEARCH_HL_START = ''
export const SEARCH_HL_END = ''

export interface SearchOptions {
  kind?: SearchKind
  roomId?: string
  limit?: number
}

class SearchApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

async function request<T>(path: string, token: string | null | undefined): Promise<T> {
  const headers = new Headers()
  if (token) headers.set('Authorization', `Bearer ${token}`)
  const res = await fetch(path, { headers })
  if (!res.ok) {
    let message = res.statusText
    try {
      const data = (await res.json()) as { error?: string }
      if (data?.error) message = data.error
    } catch {
      // ignore body parse errors, fall back to statusText
    }
    throw new SearchApiError(res.status, message)
  }
  return (await res.json()) as T
}

/** GET /api/search?q=&kind=&roomId=&limit= -> { results }. An empty/whitespace-only query resolves to []. */
export function search(token: string | null | undefined, query: string, opts: SearchOptions = {}): Promise<{ results: SearchHit[] }> {
  const trimmed = query.trim()
  if (!trimmed) return Promise.resolve({ results: [] })

  const params = new URLSearchParams({ q: trimmed })
  if (opts.kind) params.set('kind', opts.kind)
  if (opts.roomId) params.set('roomId', opts.roomId)
  if (opts.limit) params.set('limit', String(opts.limit))

  return request(`/api/search?${params.toString()}`, token)
}
