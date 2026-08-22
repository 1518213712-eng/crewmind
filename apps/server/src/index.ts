import cors from '@fastify/cors'
import multipart from '@fastify/multipart'
import fastify from 'fastify'
import type { TaskSummary } from '../../../packages/shared/src/protocol'
import { createAgentManager, type AgentManager } from './agent/manager'
import { config } from './config'
import { openDb } from './db'
import { createAgentMemberService, type AgentMemberService } from './agents'
import { createScheduleRunner, createScheduleStore } from './schedules'
import { registerRoutes } from './routes'
import { registerAccountRoutes } from './routes/account'
import { registerAgentRoutes } from './routes/agents'
import { registerBackupRoutes } from './routes/backup'
import { registerDownloadRoutes } from './routes/download'
import { registerFileRoutes } from './routes/files'
import { registerFolderRoutes } from './routes/folders'
import { registerHabitRoutes } from './routes/habits'
import { registerKnowledgeRoutes } from './routes/knowledge'
import { registerOwnerRoutes } from './routes/owner'
import { registerPreviewRoutes } from './routes/preview'
import { registerPurgeRoutes } from './routes/purge'
import { registerRoleRoutes } from './routes/roles'
import { registerRoomCapabilityRoutes } from './routes/roomCapabilities'
import { registerRoomPrefRoutes } from './routes/roomPrefs'
import { registerScheduleRoutes } from './routes/schedules'
import { registerSearchRoutes } from './routes/search'
import { registerSkillRoutes } from './routes/skills'
import { registerProviderRoutes } from './routes/providers'
import { registerTeamRoutes } from './routes/teams'
import { registerUsageRoutes } from './routes/usage'
import { createWsHub, type WsHub } from './wsHub'

async function main() {
  const db = openDb(config.dbPath)

  const app = fastify({ logger: true })

  // CORS: allow-list rather than wide open. With the app reachable through a
  // tunnel, `origin: true` would let any website on the internet drive this
  // server using a logged-in member's browser. Local dev origins are always
  // allowed; add tunnel hostnames via CREWMIND_ALLOWED_ORIGINS (comma-separated).
  const extraOrigins = (process.env.CREWMIND_ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean)
  const localOrigin = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/
  // 快速隧道域名后缀放行，与 vite.config.ts 的 '.trycloudflare.com' 对应：
  // 隧道每次重启换子域，逐个列在 .env 里意味着每次都要重启服务端。
  // 安全面评估：*.trycloudflare.com 只能由 cloudflared 持有者临时申领，
  // 放行该后缀 ≠ 放行任意网站；正式域名仍需显式进 CREWMIND_ALLOWED_ORIGINS。
  const quickTunnelOrigin = /^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/
  await app.register(cors, {
    credentials: true,
    origin(origin, cb) {
      // Same-origin and non-browser callers (curl, the document server) send no
      // Origin header at all; those are not CORS requests.
      if (!origin) return cb(null, true)
      if (localOrigin.test(origin) || quickTunnelOrigin.test(origin) || extraOrigins.includes(origin)) {
        return cb(null, true)
      }
      cb(new Error('Origin not allowed'), false)
    },
  })
  await app.register(multipart, {
    limits: { fileSize: 200 * 1024 * 1024 },
  })

  // The task list is served from the agent manager's live state, so the route
  // is registered after it exists (below), via this late-bound accessor.
  let listRoomTasksRef: ((roomId: string) => TaskSummary[]) | null = null
  // Declared here because both the agent-member service (below) and the agent
  // manager (further down) close over it; neither callback runs until a client
  // sends a frame, which is always after this synchronous setup.
  let hub: WsHub
  // ONE instance shared by the REST routes and the manager, so hiring over HTTP
  // and hiring via an `@agent` mention share the same in-memory bookkeeping.
  // Must exist before app.ready(): routes cannot be registered after it.
  const agents: AgentMemberService = createAgentMemberService({
    db,
    broadcastEvent: (roomId, event) => hub.broadcastEvent(roomId, event),
    broadcastMessage: (roomId, message) => hub.broadcastMessage(roomId, message),
  })
  // Schedules deliver a standing instruction to the butler on a timer; the
  // runner needs the manager, which does not exist until after app.ready().
  let agentManagerRef: AgentManager | null = null
  const scheduleRunner = createScheduleRunner({
    db,
    store: createScheduleStore(db.sqlite),
    dispatch: ({ roomId, prompt, requestedBy }) =>
      agentManagerRef?.startScheduledTask(roomId, prompt, requestedBy) ?? null,
    intervalMs: config.scheduleTickMs,
  })
  registerRoutes(app, {
    db,
    workspacesDir: config.workspacesDir,
    listRoomTasks: (roomId) => listRoomTasksRef?.(roomId) ?? [],
    cancelRoomTasks: (roomId, by) => agentManagerRef?.cancelRoomTasks(roomId, by) ?? 0,
    stopRoomSchedules: (roomId) => scheduleRunner.stopRoom(roomId),
    // `hub` doesn't exist yet at this point (built after app.ready(), below) —
    // same late-bound closure the agent-member service uses a few lines up.
    broadcastEvent: (roomId, event) => hub.broadcastEvent(roomId, event),
    broadcastMessage: (roomId, message) => hub.broadcastMessage(roomId, message),
    refreshUserPresence: (userId) => hub.refreshUserPresence(userId),
    sendRoomUpsert: (userId, roomId) => hub.sendRoomUpsert(userId, roomId),
    // 路线 1 · 工作台 room creation (POST /api/rooms { kind: 'workbench' }):
    // reuses the SAME agent-member service instance hiring-over-REST and
    // `@agent` mentions already share, so a workbench's bound colleague is a
    // real hired member with the usual bookkeeping, not a special case.
    hireDefaultAgent: (roomId, invitedBy) => agents.hireDefaultAgent(roomId, invitedBy),
    getAgentMember: (agentMemberId) => agents.get(agentMemberId),
  })
  registerScheduleRoutes(app, { db, runner: scheduleRunner })
  // Each feature area owns its own route module so they can be built in parallel.
  registerProviderRoutes(app, { db })
  registerPreviewRoutes(app, { db, workspacesDir: config.workspacesDir })
  registerUsageRoutes(app, { db })
  registerKnowledgeRoutes(app, { db, workspacesDir: config.workspacesDir })
  registerRoleRoutes(app, { db })
  registerAgentRoutes(app, { db, agents })
  registerTeamRoutes(app, { db, agents })
  // `hub` doesn't exist yet here — same late-bound closure pattern as the
  // registerRoutes() call above; by the time this route actually runs, `hub`
  // is assigned (it's built after app.ready(), further down).
  registerAccountRoutes(app, { db, closeUserSockets: (userId) => hub.closeUserSockets(userId) })
  registerHabitRoutes(app, { db })
  registerFolderRoutes(app, { db })
  registerRoomPrefRoutes(app, { db })
  registerPurgeRoutes(app, { db, workspacesDir: config.workspacesDir })
  registerSkillRoutes(app, { db, workspacesDir: config.workspacesDir })
  registerRoomCapabilityRoutes(app, { db })
  registerDownloadRoutes(app) // 落地页的客户端下载（公开，无依赖）
  // Also runs the idempotent workspace partition upgrade on boot.
  registerFileRoutes(app, {
    db,
    workspacesDir: config.workspacesDir,
    broadcastEvent: (roomId, event) => hub.broadcastEvent(roomId, event),
  })
  // Builds the full-text index once at startup, then lazily per room.
  registerSearchRoutes(app, { db, workspacesDir: config.workspacesDir })
  registerBackupRoutes(app, { db, dbPath: config.dbPath, workspacesDir: config.workspacesDir })
  // `hub` doesn't exist yet here — same late-bound closure pattern as every
  // other hub-dependent registration above.
  registerOwnerRoutes(app, {
    db,
    dbPath: config.dbPath,
    workspacesDir: config.workspacesDir,
    broadcastAnnouncement: (announcement) => hub.broadcastAnnouncement(announcement),
  })

  await app.ready()

  const agentManager: AgentManager = createAgentManager({
    db,
    workspacesDir: config.workspacesDir,
    agents,
    broadcastEvent: (roomId, event) => hub.broadcastEvent(roomId, event),
    broadcastMessage: (roomId, message) => hub.broadcastMessage(roomId, message),
    broadcastTaskUpdate: (task) => hub.broadcastTaskUpdate(task),
    broadcastItemDelta: (roomId, taskId, itemId, delta) => hub.broadcastItemDelta(roomId, taskId, itemId, delta),
  })
  hub = createWsHub(app.server, {
    db,
    onAgentMention: (roomId, prompt, requestedBy, triggerMessageId) =>
      agentManager.startTask(roomId, prompt, requestedBy, triggerMessageId),
    onAgentMessage: (roomId, agentMemberId, prompt, requestedBy, triggerMessageId) =>
      agentManager.startTaskForAgent(roomId, agentMemberId, prompt, requestedBy, triggerMessageId),
    listActiveAgents: (roomId) => agentManager.listActiveAgents(roomId),
    onButlerMention: (roomId, prompt, requestedBy, triggerMessageId) =>
      agentManager.startViaButler(roomId, prompt, requestedBy, triggerMessageId),
    onThreadMessage: (roomId, taskId, prompt, requestedBy) =>
      agentManager.sendToThread(roomId, taskId, prompt, requestedBy),
    onCancelTask: (roomId, taskId, by) => agentManager.cancelTask(roomId, taskId, by),
    onResolveConflict: (promptId, choice, by) => agentManager.resolveConflict(promptId, choice, by),
    onResolveCapability: (promptId, accept, by) => agentManager.resolveCapability(promptId, accept, by),
    onResolveApproval: (approvalId, decision, by) => agentManager.resolveApproval(approvalId, decision, by),
    listRoomTasks: (roomId) => agentManager.listRoomTasks(roomId),
  })
  listRoomTasksRef = (roomId) => agentManager.listRoomTasks(roomId)
  agentManagerRef = agentManager
  scheduleRunner.start()

  await app.listen({ port: config.port, host: '0.0.0.0' })
  app.log.info(`Crewmind server listening on :${config.port} (WebSocket path /ws)`)
}

main().catch((err) => {
  console.error('[server] fatal startup error:', err)
  process.exit(1)
})
