import { nanoid } from 'nanoid'
import { AGENT_SENDER_ID, AGENT_SENDER_NAME } from '../../../../packages/shared/src/protocol'
import type { AgentEvent, ChatMessage, User } from '../../../../packages/shared/src/protocol'
import { config } from '../config'
import type { Db } from '../db'
import { ensureRoomWorkspace, listWorkspaceFiles, roomWorkspaceDir } from '../files'
import { createClaudeRuntime } from './runtimes/claude'
import { createCodexRuntime } from './runtimes/codex'
import type { AgentRuntime } from './runtimes/types'

const TASK_TIMEOUT_MS = 10 * 60 * 1000

const runtime: AgentRuntime = config.runtime === 'codex' ? createCodexRuntime() : createClaudeRuntime()

export interface AgentManagerDeps {
  db: Db
  workspacesDir: string
  broadcastEvent: (roomId: string, event: AgentEvent) => void
  broadcastMessage: (roomId: string, message: ChatMessage) => void
}

export interface AgentManager {
  /** Queue a prompt for the room's serial agent task queue. */
  enqueue(roomId: string, prompt: string, requestedBy: User): void
}

/**
 * One serial task queue per room: tasks in the same room run one at a time
 * (later ones wait), while different rooms run fully in parallel.
 */
export function createAgentManager(deps: AgentManagerDeps): AgentManager {
  const { db, workspacesDir, broadcastEvent, broadcastMessage } = deps
  const queues = new Map<string, Promise<void>>()

  function emit(roomId: string, event: AgentEvent) {
    db.insertAgentEvent(event)
    broadcastEvent(roomId, event)
  }

  function enqueue(roomId: string, prompt: string, requestedBy: User) {
    const previous = queues.get(roomId) ?? Promise.resolve()
    const next = previous
      .catch(() => {
        // A prior task's failure must not block later tasks in the queue.
      })
      .then(() => runTask(roomId, prompt, requestedBy))
      .catch((err) => {
        console.error(`[agent] unexpected error running task in room ${roomId}:`, err)
      })
    queues.set(roomId, next)
  }

  async function runTask(roomId: string, prompt: string, requestedBy: User) {
    const room = db.getRoomById(roomId)
    if (!room) {
      console.error(`[agent] room ${roomId} not found; dropping task`)
      return
    }

    ensureRoomWorkspace(workspacesDir, roomId)
    const workspaceDir = roomWorkspaceDir(workspacesDir, roomId)

    const taskId = nanoid()
    // Each runtime has its own model namespace, so never fall back to the other's.
    const model = config.runtime === 'codex' ? config.codexModel || 'codex' : config.model || 'default'
    const startedAt = Date.now()

    emit(roomId, {
      type: 'task_started',
      taskId,
      roomId,
      prompt,
      requestedBy: requestedBy.name,
      model,
      createdAt: startedAt,
    })

    const abortController = new AbortController()
    let timedOut = false
    const timeoutHandle = setTimeout(() => {
      timedOut = true
      abortController.abort()
    }, TASK_TIMEOUT_MS)

    // Session ids are namespaced by runtime name (`<runtime>:<id>`) because
    // they are private to whichever runtime produced them — e.g. a Claude
    // Agent SDK session id is meaningless (and unresumable) as a Codex thread
    // id. Only a stored id whose namespace matches the active runtime is
    // reused; anything else (a different runtime's id, or a legacy
    // unprefixed id from before this change) starts a fresh session.
    const storedSessionId = room.sessionId
    const sessionId =
      storedSessionId && storedSessionId.startsWith(`${runtime.name}:`)
        ? storedSessionId.slice(runtime.name.length + 1)
        : null

    try {
      const result = await runtime.runTask({
        prompt,
        workspaceDir,
        sessionId,
        abortSignal: abortController.signal,
        onSessionId: (id) => db.updateRoomSessionId(roomId, `${runtime.name}:${id}`),
        onToolUse: (tool, summary) => {
          emit(roomId, {
            type: 'tool_use',
            taskId,
            roomId,
            tool,
            summary,
            createdAt: Date.now(),
          })
        },
      })

      if (result.ok) {
        emit(roomId, {
          type: 'task_done',
          taskId,
          roomId,
          ok: true,
          resultText: result.resultText,
          costUsd: result.costUsd,
          durationMs: result.durationMs,
          createdAt: Date.now(),
        })

        const chatMessage: ChatMessage = {
          id: nanoid(),
          roomId,
          kind: 'agent',
          senderId: AGENT_SENDER_ID,
          senderName: AGENT_SENDER_NAME,
          text: result.resultText,
          createdAt: Date.now(),
          taskId,
        }
        db.insertMessage(chatMessage)
        broadcastMessage(roomId, chatMessage)
      } else {
        emit(roomId, {
          type: 'task_error',
          taskId,
          roomId,
          error: timedOut ? 'Task timed out after 10 minutes' : result.error || 'Agent process ended without a result',
          createdAt: Date.now(),
        })
      }
    } catch (err) {
      emit(roomId, {
        type: 'task_error',
        taskId,
        roomId,
        error: timedOut
          ? 'Task timed out after 10 minutes'
          : err instanceof Error
            ? err.message
            : String(err),
        createdAt: Date.now(),
      })
    } finally {
      clearTimeout(timeoutHandle)
      scanForOutputFiles(roomId, workspaceDir, taskId, startedAt)
    }
  }

  function scanForOutputFiles(roomId: string, workspaceDir: string, taskId: string, sinceMs: number) {
    let files
    try {
      files = listWorkspaceFiles(workspaceDir, roomId, { excludeUploads: true })
    } catch (err) {
      console.error(`[agent] failed to scan workspace files for room ${roomId}:`, err)
      return
    }
    for (const file of files) {
      if (file.mtime >= sinceMs) {
        emit(roomId, {
          type: 'file_output',
          taskId,
          roomId,
          file,
          createdAt: Date.now(),
        })
      }
    }
  }

  return { enqueue }
}
