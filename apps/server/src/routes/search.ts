// Unified search REST surface.
//
// GET /api/search?q=&kind=&roomId=&limit=  -> { results: SearchHit[] }
//
// See search/index.ts for the indexing strategy (startup rebuild + lazy
// per-room refresh) and the FTS5-trigram-with-LIKE-fallback query design.

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { userFromAuthHeader } from '../auth'
import type { Db } from '../db'
import { SEARCH_KINDS, reindexAll, search, type SearchKind } from '../search'

export interface SearchRoutesDeps {
  db: Db
  workspacesDir: string
}

function parseKind(raw: unknown): SearchKind | undefined {
  return typeof raw === 'string' && (SEARCH_KINDS as string[]).includes(raw) ? (raw as SearchKind) : undefined
}

export function registerSearchRoutes(app: FastifyInstance, deps: SearchRoutesDeps): void {
  const { db, workspacesDir } = deps

  // One full rebuild at boot. Self-hosted data volumes are small enough that a
  // synchronous scan here is simple and reliable — see search/index.ts for why
  // this isn't a debounced/background job. After boot, rooms refresh lazily,
  // on demand, inside search() itself.
  try {
    const count = reindexAll(db, workspacesDir)
    app.log.info(`[search] indexed ${count} item(s) at startup`)
  } catch (err) {
    app.log.error({ err }, '[search] startup index build failed')
  }

  app.get('/api/search', async (request: FastifyRequest, reply: FastifyReply) => {
    const user = userFromAuthHeader(db, request.headers.authorization)
    if (!user) {
      reply.code(401)
      return { error: 'Unauthorized' }
    }

    const query = request.query as { q?: string; kind?: string; roomId?: string; limit?: string }
    const rawQuery = query.q ?? ''
    // An empty query is a normal state (panel just opened), not an error.
    if (!rawQuery.trim()) return { results: [] }

    const limit = query.limit !== undefined ? Number(query.limit) : undefined
    const results = search(db, workspacesDir, user.id, rawQuery, {
      kind: parseKind(query.kind),
      roomId: query.roomId || undefined,
      limit: Number.isFinite(limit) && (limit as number) > 0 ? limit : undefined,
    })
    return { results }
  })
}
