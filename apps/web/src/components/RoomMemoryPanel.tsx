import React, { useEffect, useState } from 'react'
import type { RoomMemoryEntry } from '@shared/protocol'
import { useApp } from '../store/AppContext'
import * as agentApi from '../agentApi'
import { formatClock } from '../utils/format'
import '../styles/roomMemory.css'

interface RoomMemoryPanelProps {
  roomId: string
}

/**
 * Renders the room's shared memory (see RoomMemoryEntry in the protocol) as a
 * reverse-chronological timeline. This is the one place that makes good on
 * "group memory is visible to everyone" — until now the data existed
 * (GET /api/rooms/:id/memory) but nothing in the UI showed it.
 */
export default function RoomMemoryPanel({ roomId }: RoomMemoryPanelProps): React.ReactElement {
  const { state } = useApp()
  const token = state.token

  const [entries, setEntries] = useState<RoomMemoryEntry[]>([])
  const [loaded, setLoaded] = useState(false)
  const [unavailable, setUnavailable] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!token) return
    let cancelled = false
    setLoaded(false)
    setUnavailable(false)
    setError(null)
    agentApi
      .listRoomMemory(token, roomId, 200)
      .then(({ entries: list }) => {
        if (cancelled) return
        // Newest first — that's what "what does the room currently know" means.
        setEntries([...list].sort((a, b) => b.createdAt - a.createdAt))
      })
      .catch((err: unknown) => {
        if (cancelled) return
        if (agentApi.isNotImplemented(err)) setUnavailable(true)
        else setError(err instanceof Error ? err.message : String(err))
      })
      .finally(() => {
        if (!cancelled) setLoaded(true)
      })
    return () => {
      cancelled = true
    }
  }, [token, roomId])

  return (
    <div className="rm-root">
      <div className="rm-section-title cm-label">群记忆</div>
      <div className="rm-intro">这是群里所有 agent 共享的记忆。新来的同事会读到这些，所以它决定了他们知道什么。</div>

      {unavailable && <div className="rm-hint">群记忆功能暂未上线，敬请期待</div>}
      {error && <div className="rm-error">加载群记忆失败：{error}</div>}

      {!loaded && !unavailable && !error && (
        <div className="rm-skeletons">
          {[0, 1, 2].map((i) => (
            <div className="rm-skeleton-entry" key={i}>
              <span className="cm-skeleton" style={{ height: 10, width: '30%' }} />
              <span className="cm-skeleton" style={{ height: 13, width: '92%' }} />
              <span className="cm-skeleton" style={{ height: 13, width: '68%' }} />
            </div>
          ))}
        </div>
      )}

      {loaded && !unavailable && !error && entries.length === 0 && (
        <div className="rm-empty">还没有任何记忆条目——agent 完成任务后，摘要会陆续出现在这里。</div>
      )}

      {entries.length > 0 && (
        <div className="rm-timeline">
          {entries.map((entry) => (
            <div className="rm-entry" key={entry.id}>
              <div className="rm-entry-head">
                <span className="rm-entry-author">{entry.authorName}</span>
                <span className="rm-entry-time">{formatClock(entry.createdAt)}</span>
              </div>
              <div className="rm-entry-summary">{entry.summary}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
