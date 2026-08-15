import type { FastifyInstance } from 'fastify'
import type { Db } from '../db'

export interface ProviderRoutesDeps {
  db: Db
}

/**
 * Provider & model management endpoints (see protocol.ts for the contract).
 * Owned by the provider-layer work; the stub keeps the build green until then.
 */
export function registerProviderRoutes(_app: FastifyInstance, _deps: ProviderRoutesDeps): void {
  // Implemented by the provider layer.
}
