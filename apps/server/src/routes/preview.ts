import type { FastifyInstance } from 'fastify'
import type { Db } from '../db'

export interface PreviewRoutesDeps {
  db: Db
  workspacesDir: string
}

/**
 * File preview & version-history endpoints (see protocol.ts for the contract).
 * Owned by the document-pipeline work; the stub keeps the build green until then.
 */
export function registerPreviewRoutes(_app: FastifyInstance, _deps: PreviewRoutesDeps): void {
  // Implemented by the document pipeline.
}
