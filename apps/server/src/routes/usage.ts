import type { FastifyInstance } from 'fastify'
import type { Db } from '../db'

export interface UsageRoutesDeps {
  db: Db
}

/**
 * Usage-accounting & budget endpoints (see protocol.ts for the contract).
 * Owned by the quota-dashboard work; the stub keeps the build green until then.
 */
export function registerUsageRoutes(_app: FastifyInstance, _deps: UsageRoutesDeps): void {
  // Implemented by the quota dashboard.
}
