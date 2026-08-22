import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { Budget } from '../../../../packages/shared/src/protocol'
import { authUserFromAuthHeader, userFromAuthHeader } from '../auth'
import type { Db } from '../db'
import { getProviderQuotas } from '../providers/quota'
import { dailyUsage, getBudgets, listRecords, putBudget, summarize } from '../usage/store'

export interface UsageRoutesDeps {
  db: Db
}

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000

function requireAuth(db: Db, request: FastifyRequest, reply: FastifyReply) {
  const user = userFromAuthHeader(db, request.headers.authorization)
  if (!user) {
    reply.code(401)
    reply.send({ error: 'Unauthorized' })
    return null
  }
  return user
}

function parseTimeRange(query: unknown): { since: number; until: number } {
  const q = (query ?? {}) as { since?: string; until?: string }
  const untilParsed = q.until ? Number(q.until) : NaN
  const until = Number.isFinite(untilParsed) ? untilParsed : Date.now()
  const sinceParsed = q.since ? Number(q.since) : NaN
  const since = Number.isFinite(sinceParsed) ? sinceParsed : until - THIRTY_DAYS_MS
  return { since, until }
}

/**
 * Usage-accounting & budget endpoints (see protocol.ts for the contract).
 */
export function registerUsageRoutes(app: FastifyInstance, deps: UsageRoutesDeps): void {
  const { db } = deps

  app.get('/api/usage', async (request, reply) => {
    const user = requireAuth(db, request, reply)
    if (!user) return
    const { since, until } = parseTimeRange(request.query)
    const summary = summarize(db, since, until)
    return { summary }
  })

  // "用了多少，还剩多少", per provider.
  //
  // Deliberately NOT admin-only: knowing the team is about to run out of
  // subscription window or account balance is what stops a member from
  // dispatching work that will fail, so it sits at the same plain-auth level as
  // GET /api/usage above. It still leaks nothing secret — no API key, no token,
  // only percentages, balances and a reason string.
  //
  // It DOES leak scope, though, if left unfiltered: a provider row's mere
  // presence (name/kind/balance/usage%) tells a member another team even has a
  // private key, which providers/resolve.ts's providerVisibleToRoom exists
  // specifically to prevent everywhere else. isAdmin keeps the full,
  // unfiltered list (the owner-level operator view); every other caller only
  // gets global (teamId-less) rows plus rows scoped to a team they actually
  // belong to — foreign-team rows are omitted outright, not redacted.
  app.get('/api/usage/quota', async (request, reply) => {
    const user = authUserFromAuthHeader(db, request.headers.authorization)
    if (!user) {
      reply.code(401)
      return { error: 'Unauthorized' }
    }
    const { since, until } = parseTimeRange(request.query)
    const opts = user.isAdmin ? undefined : { visibleTeamIds: new Set(db.listTeamsForUser(user.id).map((t) => t.id)) }
    const quotas = await getProviderQuotas(db, since, until, opts)
    return { quotas }
  })

  // Grouped server-side so the heatmap can cover arbitrary history in one
  // request — /api/usage/records caps at 1000 rows and cannot.
  app.get('/api/usage/daily', async (request, reply) => {
    const user = requireAuth(db, request, reply)
    if (!user) return
    const { since, until } = parseTimeRange(request.query)
    const rows = dailyUsage(db, since, until)
    return { rows }
  })

  app.get('/api/usage/records', async (request, reply) => {
    const user = requireAuth(db, request, reply)
    if (!user) return
    const { limit } = request.query as { limit?: string }
    const parsed = limit ? parseInt(limit, 10) : 100
    const safeLimit = Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, 1000) : 100
    const records = listRecords(db, safeLimit)
    return { records }
  })

  app.get('/api/budgets', async (request, reply) => {
    const user = requireAuth(db, request, reply)
    if (!user) return
    return { budgets: getBudgets(db) }
  })

  app.put('/api/budgets', async (request, reply) => {
    // Spend ceilings govern everyone, so only an administrator sets them —
    // the UI already hides the editor from members; this makes it real.
    const user = authUserFromAuthHeader(db, request.headers.authorization)
    if (!user) {
      reply.code(401)
      return { error: 'Unauthorized' }
    }
    if (!user.isAdmin) {
      reply.code(403)
      return { error: '仅管理员可以设置预算' }
    }

    const body = request.body as Partial<Budget> | undefined
    const scope = body?.scope
    if (scope !== 'global' && scope !== 'user' && scope !== 'room') {
      reply.code(400)
      return { error: "scope must be 'global' | 'user' | 'room'" }
    }

    const scopeId = scope === 'global' ? null : typeof body?.scopeId === 'string' ? body.scopeId.trim() : ''
    if (scope !== 'global' && !scopeId) {
      reply.code(400)
      return { error: 'scopeId is required for scope user/room' }
    }

    const periodDays =
      typeof body?.periodDays === 'number' && Number.isFinite(body.periodDays) && body.periodDays > 0
        ? Math.floor(body.periodDays)
        : 30

    let limitUsd: number | null = null
    if (body?.limitUsd !== null && body?.limitUsd !== undefined) {
      const parsed = Number(body.limitUsd)
      if (!Number.isFinite(parsed) || parsed < 0) {
        reply.code(400)
        return { error: 'limitUsd must be a non-negative number or null' }
      }
      limitUsd = parsed
    }

    const label = typeof body?.label === 'string' && body.label.trim() ? body.label.trim() : defaultLabel(db, scope, scopeId)

    const budget = putBudget(db, { scope, scopeId, label, limitUsd, periodDays })
    return { budget }
  })
}

function defaultLabel(db: Db, scope: Budget['scope'], scopeId: string | null): string {
  if (scope === 'global') return '全局预算'
  if (scope === 'user') return scopeId ?? '成员预算'
  if (scope === 'room') return db.getRoomById(scopeId ?? '')?.name ?? scopeId ?? '群聊预算'
  return '预算'
}
