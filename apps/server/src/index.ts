import cors from '@fastify/cors'
import multipart from '@fastify/multipart'
import fastify from 'fastify'
import type { User } from '../../../packages/shared/src/protocol'
import { createAgentManager, type AgentManager } from './agent/manager'
import { config } from './config'
import { openDb } from './db'
import { registerRoutes } from './routes'
import { registerPreviewRoutes } from './routes/preview'
import { registerProviderRoutes } from './routes/providers'
import { registerUsageRoutes } from './routes/usage'
import { createWsHub, type WsHub } from './wsHub'

async function main() {
  const db = openDb(config.dbPath)

  const app = fastify({ logger: true })

  await app.register(cors, { origin: true })
  await app.register(multipart, {
    limits: { fileSize: 200 * 1024 * 1024 },
  })

  registerRoutes(app, { db, workspacesDir: config.workspacesDir })
  // Each feature area owns its own route module so they can be built in parallel.
  registerProviderRoutes(app, { db })
  registerPreviewRoutes(app, { db, workspacesDir: config.workspacesDir })
  registerUsageRoutes(app, { db })

  await app.ready()

  // `hub` and `agentManager` reference each other; both callbacks below only
  // run once a client sends a WS frame or the queue runs a task, which is
  // always after this synchronous setup finishes.
  let hub: WsHub
  const agentManager: AgentManager = createAgentManager({
    db,
    workspacesDir: config.workspacesDir,
    broadcastEvent: (roomId, event) => hub.broadcastEvent(roomId, event),
    broadcastMessage: (roomId, message) => hub.broadcastMessage(roomId, message),
  })
  hub = createWsHub(app.server, {
    db,
    onAgentMention: (roomId: string, prompt: string, requestedBy: User) =>
      agentManager.enqueue(roomId, prompt, requestedBy),
  })

  await app.listen({ port: config.port, host: '0.0.0.0' })
  app.log.info(`Crewmind server listening on :${config.port} (WebSocket path /ws)`)
}

main().catch((err) => {
  console.error('[server] fatal startup error:', err)
  process.exit(1)
})
