/*
 * 工作台会话视图——一个人 × 一位同事的深度工作区（Room.kind==='workbench'）。
 * 消息流与 item 流合排：工具 chip / 终端块 / diff 卡 / 审批卡直接摊在主流
 * 里（ProcessTimeline，components/workitems/），不折叠进任务卡——这正是
 * 路线 1 的主张（design/layout-route1-modes.html 顶注第 4 条）。
 *
 * 顶栏中断走 cancel_task；composer 发送时如果有正在跑的任务，带上它的
 * taskId 当 threadId，服务端 manager.ts 会直接 steer（不弹冲突框，见
 * protocol.ts "turn/steer" 一节）。
 */

import React, { useEffect, useMemo, useRef, useState } from 'react'
import type { AgentMember } from '@shared/protocol'
import { useApp, useRoomData, useRoomTasks } from '../../store/AppContext'
import * as agentApi from '../../agentApi'
import { avatarUrlForId, humanInitial } from '../../avatars'
import { useResolvedTheme } from '../../theme'
import { formatClock, formatDuration } from '../../utils/format'
import { buildDurationMap } from '../taskPresentation'
import { buildWorkbenchStream, type WorkbenchStreamEntry } from '../../utils/workbenchStream'
import ProcessTimeline, { type ProcessAtom } from '../workitems/ProcessTimeline'
import { IconGauge, IconPaperclip, IconArrowUp, IconRect, IconSliders, IconClose } from '../Icons'
import { MobileBackIcon } from '../mobile/MobileKit'
import '../../styles/workbench.css'

/** 把扁平流按"消息 / 连续的过程原子"分段，方便渲染成一段段视觉块。 */
function groupForRender(
  stream: WorkbenchStreamEntry[],
): Array<{ kind: 'message'; entry: Extract<WorkbenchStreamEntry, { kind: 'message' }> } | { kind: 'process'; atoms: ProcessAtom[] }> {
  const out: Array<{ kind: 'message'; entry: Extract<WorkbenchStreamEntry, { kind: 'message' }> } | { kind: 'process'; atoms: ProcessAtom[] }> = []
  let buf: ProcessAtom[] = []
  function flush(): void {
    if (buf.length > 0) {
      out.push({ kind: 'process', atoms: buf })
      buf = []
    }
  }
  for (const entry of stream) {
    if (entry.kind === 'message') {
      flush()
      out.push({ kind: 'message', entry })
    } else if (entry.kind === 'items') {
      buf.push({ kind: 'items', key: entry.key, items: entry.items })
    } else {
      buf.push({ kind: 'approval', key: entry.key, entry: entry.entry })
    }
  }
  flush()
  return out
}

export default function WorkbenchView({ roomId, onBack }: { roomId: string; onBack?: () => void }): React.ReactElement {
  const { state, actions } = useApp()
  const theme = useResolvedTheme()
  const roomData = useRoomData(roomId)
  const roomTasks = useRoomTasks(roomId)
  const room = state.rooms.find((r) => r.id === roomId)

  const [agent, setAgent] = useState<AgentMember | null>(null)
  useEffect(() => {
    const token = state.token
    if (!token || !room?.boundAgentMemberId) return
    let cancelled = false
    agentApi
      .listRoomAgents(token, roomId)
      .then(({ agents }) => {
        if (cancelled) return
        setAgent(agents.find((a) => a.id === room.boundAgentMemberId) ?? agents[0] ?? null)
      })
      .catch(() => {
        // 拿不到就用占位——名字栏退化成"同事"，不阻塞其余渲染
      })
    return () => {
      cancelled = true
    }
  }, [state.token, roomId, room?.boundAgentMemberId])

  const [infoOpen, setInfoOpen] = useState(false)
  const [text, setText] = useState('')
  const streamEndRef = useRef<HTMLDivElement>(null)

  const runningTask = roomTasks.find((t) => t.status === 'running')
  const queuedTask = roomTasks.find((t) => t.status === 'queued')
  const activeTask = runningTask ?? queuedTask
  const latestTask = [...roomTasks].sort((a, b) => b.createdAt - a.createdAt)[0]

  const stream = useMemo(() => buildWorkbenchStream(roomData.messages, roomData.events), [roomData.messages, roomData.events])
  const blocks = useMemo(() => groupForRender(stream), [stream])
  const durationByTask = useMemo(() => buildDurationMap(roomData.events), [roomData.events])

  useEffect(() => {
    streamEndRef.current?.scrollIntoView({ block: 'end' })
  }, [stream.length])

  const name = agent?.name ?? '同事'

  function handleSend(): void {
    const trimmed = text.trim()
    if (!trimmed) return
    actions.sendMessage(trimmed, activeTask?.taskId)
    setText('')
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>): void {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleSend()
    }
  }

  const fileInputRef = useRef<HTMLInputElement>(null)

  const statusPill = runningTask
    ? { cls: 'running', label: '运行中' }
    : queuedTask
      ? { cls: 'wait', label: '排队中' }
      : { cls: 'idle', label: '空闲' }

  const elapsed = runningTask
    ? formatDuration(Date.now() - runningTask.createdAt)
    : latestTask
      ? (durationByTask.get(latestTask.taskId) !== undefined ? formatDuration(durationByTask.get(latestTask.taskId)!) : '—')
      : '—'

  const patchCount = stream.filter((e) => e.kind === 'items' && e.items.some((i) => i.item.kind === 'patch')).length
  const itemCount = stream.filter((e) => e.kind === 'items').reduce((n, e) => n + (e.kind === 'items' ? e.items.length : 0), 0)

  return (
    <div className="wb-view">
      <div className="wb-header">
        {onBack && (
          <button type="button" className="wb-back" onClick={onBack} aria-label="返回">
            <MobileBackIcon size={18} />
          </button>
        )}
        {agent ? (
          <img className="wb-header-avatar" src={avatarUrlForId(agent.id, theme)} alt="" draggable={false} />
        ) : (
          <span className="wb-header-avatar wb-avatar-fallback">{humanInitial(name)}</span>
        )}
        <div className="wb-header-titles">
          <div className="wb-header-top">
            <span className="wb-header-name">{name}</span>
            <span className={`wb-status-pill wb-status-pill-${statusPill.cls}`}>
              <span className={`wb-status-dot wb-status-dot-${statusPill.cls}`} />
              {statusPill.label}
            </span>
          </div>
          <div className="wb-header-task" title={activeTask?.prompt ?? latestTask?.prompt ?? ''}>
            {activeTask?.prompt ?? latestTask?.prompt ?? '还没有派过活——在下面直接说'}
          </div>
        </div>
        <div className="wb-header-right">
          {agent && (
            <span className="wb-ctx-meter" title="上下文用量">
              <IconGauge size={13} />
              <span className="wb-ctx-meter-track">
                <span className="wb-ctx-meter-fill" style={{ width: `${Math.round(agent.contextUsage * 100)}%` }} />
              </span>
              <span className="wb-ctx-meter-text">{Math.round(agent.contextUsage * 100)}%</span>
            </span>
          )}
          {agent && <span className="wb-model-chip">{agent.model}</span>}
          <button
            type="button"
            className="wb-btn-outline"
            disabled={!runningTask}
            onClick={() => runningTask && actions.cancelTask(runningTask.taskId)}
          >
            <IconRect size={13} />
            中断
          </button>
          <button
            type="button"
            className={`wb-btn-icon${infoOpen ? ' active' : ''}`}
            onClick={() => setInfoOpen((v) => !v)}
            title="本次会话信息"
          >
            <IconSliders size={16} />
          </button>
        </div>
      </div>

      <div className="wb-stream">
        <div className="wb-stream-col">
          {blocks.length === 0 && (
            <div className="wb-stream-empty">还没有消息——在下面告诉 {name} 你想让 TA 做什么。</div>
          )}
          {blocks.map((block, i) => {
            if (block.kind === 'message') {
              const m = block.entry.message
              if (m.kind === 'system') {
                return (
                  <div key={block.entry.key} className="wb-sys-line">
                    {m.text}
                  </div>
                )
              }
              const isUser = m.kind === 'user'
              return (
                <div key={block.entry.key} className={`wb-turn${isUser ? ' wb-turn-user' : ''}`}>
                  {!isUser &&
                    (agent ? (
                      <img className="wb-turn-avatar" src={avatarUrlForId(agent.id, theme)} alt="" draggable={false} />
                    ) : (
                      <span className="wb-turn-avatar wb-avatar-fallback">{humanInitial(name)}</span>
                    ))}
                  <div className="wb-turn-body">
                    <div className="wb-turn-meta">
                      <b>{isUser ? m.senderName : name}</b>
                      <span>{formatClock(m.createdAt)}</span>
                    </div>
                    {isUser ? (
                      <div className="wb-turn-bubble">{m.text}</div>
                    ) : (
                      <div className="wb-turn-text">{m.text}</div>
                    )}
                  </div>
                </div>
              )
            }
            return (
              <ProcessTimeline
                key={`process-${i}`}
                atoms={block.atoms}
                itemDeltas={state.itemDeltas}
                currentUserId={state.user?.id ?? null}
                resolveAskedOfName={(userId) => state.users[userId]?.name}
                onResolveApproval={actions.resolveApproval}
              />
            )
          })}
          <div ref={streamEndRef} />
        </div>
      </div>

      <div className="wb-composer">
        <div className="wb-composer-col">
          <div className="wb-composer-box">
            <button type="button" className="wb-composer-icon-btn" onClick={() => fileInputRef.current?.click()}>
              <IconPaperclip size={16} />
            </button>
            <input
              ref={fileInputRef}
              type="file"
              style={{ display: 'none' }}
              onChange={(e) => {
                const file = e.target.files?.[0]
                if (file) void actions.uploadFile(file)
                e.target.value = ''
              }}
            />
            <textarea
              className="wb-composer-input"
              rows={1}
              placeholder={`给${name}发消息、或者插一句纠偏…`}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={handleKeyDown}
            />
            <button type="button" className="wb-composer-send" onClick={handleSend} disabled={!text.trim()}>
              <IconArrowUp size={15} />
            </button>
          </div>
          <div className="wb-composer-hint">
            {activeTask
              ? `Enter 发送，Shift+Enter 换行——发送时会追加进${name}正在跑的这一轮，不会打断当前步骤`
              : 'Enter 发送，Shift+Enter 换行'}
          </div>
        </div>
      </div>

      <div className={`wb-info-drawer${infoOpen ? ' open' : ''}`}>
        <div className="wb-info-drawer-head">
          <h4>本次会话</h4>
          <button type="button" className="wb-btn-icon" onClick={() => setInfoOpen(false)}>
            <IconClose size={15} />
          </button>
        </div>
        <div className="wb-info-drawer-body">
          <div className="wb-info-stat">
            <span className="wb-info-stat-label">已用工具</span>
            <span className="wb-info-stat-value">{itemCount} 次</span>
          </div>
          <div className="wb-info-stat">
            <span className="wb-info-stat-label">改动文件</span>
            <span className="wb-info-stat-value">{patchCount} 个</span>
          </div>
          <div className="wb-info-stat">
            <span className="wb-info-stat-label">耗时</span>
            <span className="wb-info-stat-value">{elapsed}</span>
          </div>
          <div className="wb-info-stat">
            <span className="wb-info-stat-label">模型</span>
            <span className="wb-info-stat-value">{agent?.model ?? '—'}</span>
          </div>
          <div className="wb-info-stat">
            <span className="wb-info-stat-label">上下文</span>
            <span className="wb-info-stat-value">{agent ? `${Math.round(agent.contextUsage * 100)}%` : '—'}</span>
          </div>
        </div>
      </div>
    </div>
  )
}
