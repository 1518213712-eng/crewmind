import React, { useMemo, useState } from 'react'
import type { AgentEvent } from '@shared/protocol'
import type { TaskGroup } from '../utils/timeline'
import { useApp } from '../store/AppContext'
import { downloadFile } from '../api'
import { formatBytes, formatCost, formatDuration, truncate } from '../utils/format'
import '../styles/taskCard.css'

type Status = 'running' | 'done' | 'error'
type StepEvent = Extract<AgentEvent, { type: 'tool_use' } | { type: 'file_output' }>

function isStepEvent(e: AgentEvent): e is StepEvent {
  return e.type === 'tool_use' || e.type === 'file_output'
}

export default function TaskCard({ task }: { task: TaskGroup }): React.ReactElement {
  const { state } = useApp()
  const [expanded, setExpanded] = useState(true)

  const started = task.events.find((e) => e.type === 'task_started')
  const done = task.events.find((e) => e.type === 'task_done')
  const taskError = task.events.find((e) => e.type === 'task_error')
  const steps = useMemo(() => task.events.filter(isStepEvent), [task.events])

  const status: Status = taskError ? 'error' : done ? (done.type === 'task_done' && done.ok ? 'done' : 'error') : 'running'

  const statusLabel: Record<Status, string> = { running: '运行中', done: '已完成', error: '失败' }
  const prompt = started && started.type === 'task_started' ? started.prompt : ''
  const requestedBy = started && started.type === 'task_started' ? started.requestedBy : ''

  async function handleDownload(file: { downloadUrl: string; name: string }): Promise<void> {
    if (!state.token) return
    try {
      await downloadFile(state.token, file.downloadUrl, file.name)
    } catch {
      // swallow — a failed download simply does nothing visible here
    }
  }

  return (
    <div className="msg-row">
      <div className={`task-card task-card-${status}`}>
        <button className="task-card-header" onClick={() => setExpanded((v) => !v)}>
          <div className="task-card-header-main">
            <span className={`task-status-badge task-status-badge-${status}`}>
              {status === 'running' && <span className="task-status-spinner" />}
              {statusLabel[status]}
            </span>
            <span className="task-card-prompt" title={prompt}>
              {truncate(prompt || '（无提示词）', 96)}
            </span>
          </div>
          <div className="task-card-header-meta">
            {requestedBy && <span className="task-card-requester">by {requestedBy}</span>}
            <span className={`task-card-chevron${expanded ? ' task-card-chevron-open' : ''}`}>›</span>
          </div>
        </button>

        {expanded && (
          <div className="task-card-body">
            {steps.length === 0 && status === 'running' && <div className="task-card-empty">等待 agent 响应…</div>}
            {steps.map((event, idx) => {
              if (event.type === 'tool_use') {
                return (
                  <div className="task-step task-step-tool" key={`${event.type}-${idx}-${event.createdAt}`}>
                    <span className="task-step-tool-name">{event.tool}</span>
                    <span className="task-step-tool-summary">{event.summary}</span>
                  </div>
                )
              }
              // file_output
              const file = event.file
              return (
                <div className="task-step task-step-file" key={`${event.type}-${idx}-${event.createdAt}`}>
                  <span className="task-step-file-icon">📄</span>
                  <span className="task-step-file-name">{file.name}</span>
                  <span className="task-step-file-size">{formatBytes(file.size)}</span>
                  <button className="task-step-file-download" onClick={() => handleDownload(file)}>
                    下载
                  </button>
                </div>
              )
            })}

            {taskError && taskError.type === 'task_error' && <div className="task-step task-step-error">{taskError.error}</div>}

            {done && done.type === 'task_done' && (
              <div className="task-card-footer">
                <span>耗时 {formatDuration(done.durationMs)}</span>
                {formatCost(done.costUsd) && <span>费用 {formatCost(done.costUsd)}</span>}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
