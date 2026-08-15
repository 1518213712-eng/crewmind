import React, { useEffect, useMemo, useRef, useState } from 'react'
import type { AgentEvent, AgentMember, ChatMessage, FileVersion, TaskStatus, User, WorkspaceFile } from '@shared/protocol'
import type { TaskGroup } from '../utils/timeline'
import { buildTaskView } from '../utils/timeline'
import { useApp, useRoomData, useRoomTasks } from '../store/AppContext'
import { downloadFile } from '../api'
import * as agentApi from '../agentApi'
import { formatBytes, formatCost, formatDuration, truncate } from '../utils/format'
import ThreadComposer from './ThreadComposer'
import { ART, avatarUrlForId, BUTLER_AVATAR_URL } from '../avatars'
import {
  IconAlert,
  IconChevronRight,
  IconDocument,
  IconDownload,
  IconHandoff,
  WorkingDots,
} from './Icons'
import '../styles/taskCard.css'

type AgentAlertEvent = Extract<AgentEvent, { type: 'agent_alert' }>

/** TaskStatus plus a client-only "planning" phase before the first task_started/queued event arrives. */
type DisplayStatus = TaskStatus | 'planning'

const STATUS_LABEL: Record<DisplayStatus, string> = {
  planning: '派单中',
  queued: '排队中',
  running: '运行中',
  done: '已完成',
  error: '失败',
  cancelled: '已终止',
}

/**
 * 工具调用的人话摘要。
 *
 * 服务端把 shell 命令 / 文件路径原样塞在 `summary` 里（见 runtimes 的
 * summarizeCall），直接平铺出来就是一屏读不懂的命令行。这里把它拆成
 * 「动作 + 对象」两段人话，原始内容留给展开后看。
 */
const TOOL_VERB: Record<string, string> = {
  Bash: '运行命令',
  Read: '读取',
  Write: '写入',
  Edit: '修改',
  MultiEdit: '批量修改',
  NotebookEdit: '修改 notebook',
  Glob: '查找文件',
  Grep: '搜索内容',
  WebFetch: '抓取网页',
  WebSearch: '联网搜索',
  TodoWrite: '整理待办',
  Task: '分派子任务',
}

/** 路径类的对象只留文件名 —— 完整路径在展开后的原始内容里。 */
const PATH_TOOLS = new Set(['Read', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit'])

/**
 * 剥掉 shell 包装层。运行时把命令交给登录 shell 执行，摘要里于是常常是
 * `/bin/zsh -lc "wc -l outputs/x.md"` 这种样子 —— 人要看的是引号里那句，
 * 外面那层是机器的事，留给展开后的原始内容。
 */
function unwrapShell(command: string): string {
  const match = command.match(/^(?:\S*\/)?(?:ba|z|fi|k)?sh\s+-[a-z]*c\s+(['"])([\s\S]*)\1\s*$/)
  return match?.[2]?.trim() || command
}

function describeTool(tool: string, summary: string): { verb: string; object: string } {
  const verb = TOOL_VERB[tool] ?? tool
  const raw = (summary ?? '').trim()
  if (!raw) return { verb, object: '' }

  if (PATH_TOOLS.has(tool)) {
    const name = raw.split(/[\\/]/).pop() ?? raw
    return { verb, object: truncate(name, 48) }
  }
  if (tool === 'Bash') {
    // 只留第一条命令的头一截：`npm run build && npx tsc` → `npm run build`
    const firstCommand = unwrapShell(raw).split(/&&|\|\||;|\n/)[0] ?? raw
    return { verb, object: truncate(firstCommand, 44) }
  }
  return { verb, object: truncate(raw, 48) }
}

/** Best-effort name lookup for a user id: prefer live presence, fall back to any message they've sent. */
function resolveUserName(presence: User[], messages: ChatMessage[], userId: string): string {
  return presence.find((u) => u.id === userId)?.name ?? messages.find((m) => m.senderId === userId)?.senderName ?? userId
}

export default function TaskCard({ task }: { task: TaskGroup }): React.ReactElement {
  const { state, actions } = useApp()
  /**
   * null = 跟随状态自动决定（进行中展开、结束后安静收起为一行摘要）；
   * 一旦用户手动点过头部，就以他的选择为准。
   */
  const [expandOverride, setExpandOverride] = useState<boolean | null>(null)
  /** 展开了原始命令的那几个步骤 —— 默认只给人话摘要。 */
  const [rawOpenKeys, setRawOpenKeys] = useState<Set<string>>(() => new Set())
  const [cancelRequested, setCancelRequested] = useState(false)
  const [retrying, setRetrying] = useState(false)
  const retryFallbackTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // "交给…继续": which file row's handoff menu is open, and the room's active
  // agents fetched lazily the first time a menu is opened.
  const [handoffFileKey, setHandoffFileKey] = useState<string | null>(null)
  const [handoffAgents, setHandoffAgents] = useState<AgentMember[]>([])
  const [handoffLoading, setHandoffLoading] = useState(false)
  const [handoffError, setHandoffError] = useState<string | null>(null)
  const handoffMenuRef = useRef<HTMLDivElement | null>(null)

  const roomData = useRoomData(task.roomId)
  const roomTasks = useRoomTasks(task.roomId)
  const summary = useMemo(() => roomTasks.find((t) => t.taskId === task.taskId), [roomTasks, task.taskId])

  const view = useMemo(() => buildTaskView(task), [task])
  const { butlerPlan, started, queued, cancelled, done, error: taskError, steps, conflicts, contentions } = view

  // agent_alert events carry a taskId (see isTaskEvent in the protocol) but
  // buildTaskView doesn't surface them yet — timeline.ts isn't a file this
  // work owns, so they're pulled straight from the task's raw, already
  // chronologically-sorted event list instead.
  const alerts = useMemo(
    () => task.events.filter((e): e is AgentAlertEvent => e.type === 'agent_alert'),
    [task.events],
  )

  useEffect(() => {
    if (!handoffFileKey) return
    function handleClick(e: MouseEvent): void {
      if (handoffMenuRef.current && !handoffMenuRef.current.contains(e.target as Node)) setHandoffFileKey(null)
    }
    function handleKeyDown(e: KeyboardEvent): void {
      if (e.key === 'Escape') setHandoffFileKey(null)
    }
    document.addEventListener('mousedown', handleClick)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handleClick)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [handoffFileKey])

  async function toggleHandoff(fileKey: string): Promise<void> {
    if (handoffFileKey === fileKey) {
      setHandoffFileKey(null)
      return
    }
    setHandoffFileKey(fileKey)
    if (!state.token) return
    setHandoffLoading(true)
    setHandoffError(null)
    try {
      const { agents } = await agentApi.listRoomAgents(state.token, task.roomId, 'active')
      setHandoffAgents(agents)
    } catch (err) {
      setHandoffError(agentApi.isNotImplemented(err) ? '该功能暂未上线' : err instanceof Error ? err.message : String(err))
    } finally {
      setHandoffLoading(false)
    }
  }

  // Composer owns the main input box and this file isn't allowed to touch
  // it, so the prefill text is broadcast as a DOM CustomEvent instead of
  // reaching into Composer's state directly (which a React controlled
  // component would just overwrite anyway). Composer needs a matching
  // `window.addEventListener('crewmind:prefill', ...)` — see this file's
  // header comment / the implementation report for the exact snippet.
  function handleHandoffPick(agentName: string, relPath: string): void {
    const text = `@${agentName} 基于 ${relPath} 继续：`
    window.dispatchEvent(new CustomEvent('crewmind:prefill', { detail: { text } }))
    setHandoffFileKey(null)
  }

  // TaskSummary (from room_tasks/task_update) is the live source of truth for
  // status once the server has told us about it; event-derived fields remain
  // the fallback for tasks that have aged out of the server's remembered list.
  const status: DisplayStatus = summary
    ? summary.status
    : taskError
      ? 'error'
      : done
        ? done.ok
          ? 'done'
          : 'error'
        : cancelled
          ? 'cancelled'
          : queued
            ? 'queued'
            : started
              ? 'running'
              : 'planning'

  useEffect(() => {
    if (status !== 'queued' && status !== 'running') setCancelRequested(false)
  }, [status])

  // A retry succeeded the moment the task leaves error/cancelled (it becomes
  // queued/running again on the same thread — see AppContext.retryTask).
  useEffect(() => {
    if (status !== 'error' && status !== 'cancelled') {
      setRetrying(false)
      if (retryFallbackTimeoutRef.current) {
        clearTimeout(retryFallbackTimeoutRef.current)
        retryFallbackTimeoutRef.current = null
      }
    }
  }, [status])

  useEffect(
    () => () => {
      if (retryFallbackTimeoutRef.current) clearTimeout(retryFallbackTimeoutRef.current)
    },
    [],
  )

  const requestedBy = summary?.requestedBy ?? started?.requestedBy ?? queued?.requestedBy ?? ''
  const model = summary?.model
  const queuePosition = summary?.queuePosition ?? queued?.queuePosition

  const headerText = summary?.prompt
    ? summary.prompt
    : started
      ? started.prompt || '（无提示词）'
      : queued
        ? queued.prompt || '（无提示词）'
        : butlerPlan
          ? `管家派单 → ${butlerPlan.agentName ?? `${butlerPlan.choice.providerName} / ${butlerPlan.choice.model}`}`
          : '（无提示词）'

  const badgeText = status === 'queued' && queuePosition ? `排队中 · 第 ${queuePosition} 位` : STATUS_LABEL[status]
  const canCancel = status === 'queued' || status === 'running'
  const canRetry = status === 'error' || status === 'cancelled'

  // 完成 / 终止的任务安静收起；失败的留着展开，因为人多半要看为什么。
  const settled = status === 'done' || status === 'cancelled'
  const expanded = expandOverride ?? !settled
  const agentName = summary?.agentName ?? butlerPlan?.agentName
  const agentAvatar = summary?.agentMemberId ? avatarUrlForId(summary.agentMemberId) : BUTLER_AVATAR_URL

  function toggleRaw(key: string): void {
    setRawOpenKeys((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  function handleCancel(e: React.MouseEvent): void {
    e.stopPropagation()
    if (cancelRequested) return
    setCancelRequested(true)
    actions.cancelTask(task.taskId)
  }

  function handleRetry(e: React.MouseEvent): void {
    e.stopPropagation()
    if (retrying) return
    setRetrying(true)
    actions.retryTask(task.taskId)
    // Safety net: if no task_update ever arrives (e.g. dropped connection),
    // don't leave the button stuck in a loading state forever.
    retryFallbackTimeoutRef.current = setTimeout(() => setRetrying(false), 8000)
  }

  function handleHeaderKeyDown(e: React.KeyboardEvent<HTMLDivElement>): void {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      setExpandOverride(!expanded)
    }
  }

  async function handleDownload(file: { downloadUrl: string; name: string }): Promise<void> {
    if (!state.token) return
    try {
      await downloadFile(state.token, file.downloadUrl, file.name)
    } catch {
      // swallow — a failed download simply does nothing visible here
    }
  }

  async function handleDownloadVersion(version: FileVersion): Promise<void> {
    if (!state.token) return
    const base = version.relPath.split('/').pop() ?? version.relPath
    try {
      await downloadFile(state.token, version.downloadUrl, `v${version.version}-${base}`)
    } catch {
      // swallow — a failed download simply does nothing visible here
    }
  }

  return (
    <div className="task-row cm-enter">
      <div className={`task-card task-card-${status}${expanded ? ' task-card-expanded' : ''}`}>
        {/* 运行中：左侧一条细竖条呼吸，是整张卡唯一的动效 */}
        {(status === 'running' || status === 'planning') && <span className="task-card-pulse" aria-hidden />}
        <div
          className="task-card-header"
          role="button"
          tabIndex={0}
          aria-expanded={expanded}
          onClick={() => setExpandOverride(!expanded)}
          onKeyDown={handleHeaderKeyDown}
        >
          <img className="task-card-avatar" src={agentAvatar} alt="" draggable={false} />
          <div className="task-card-header-main">
            <div className="task-card-line">
              <span className="task-card-agent">{agentName ?? '管家'}</span>
              <span className={`task-status-badge task-status-badge-${status}`}>
                {(status === 'running' || status === 'planning') && <WorkingDots />}
                {badgeText}
              </span>
            </div>
            <span className="task-card-prompt" title={headerText}>
              {truncate(headerText, 110)}
            </span>
          </div>
          <div className="task-card-header-meta">
            {requestedBy && <span className="task-card-requester">{requestedBy} 发起</span>}
            {model && <span className="task-card-model">{model}</span>}
            {/* 收起时把结果压缩成一行摘要的尾巴 */}
            {!expanded && done && <span className="task-card-model">{formatDuration(done.durationMs)}</span>}
            {canCancel && (
              <button
                type="button"
                className="task-card-cancel-btn"
                onClick={handleCancel}
                disabled={cancelRequested}
                title="终止这个任务"
              >
                {cancelRequested ? '终止中…' : '终止'}
              </button>
            )}
            {canRetry && (
              <button
                type="button"
                className="task-card-retry-btn"
                onClick={handleRetry}
                disabled={retrying}
                title="重试这个任务"
              >
                {retrying ? '重试中…' : '重试'}
              </button>
            )}
            <span className={`task-card-chevron${expanded ? ' task-card-chevron-open' : ''}`}>
              <IconChevronRight size={16} />
            </span>
          </div>
        </div>

        {expanded && (
          <div className="task-card-body">
            {butlerPlan && (
              <div className="task-butler-panel">
                <div className="task-butler-title">
                  <span className="task-butler-title-label">管家派单 →</span>
                  <span className="task-butler-title-choice">
                    {butlerPlan.agentName ?? `${butlerPlan.choice.providerName} / ${butlerPlan.choice.model}`}
                  </span>
                  {butlerPlan.hiredNewAgent && <span className="task-butler-badge task-butler-badge-new">新同事</span>}
                  {butlerPlan.fromHabit && (
                    <span className="task-butler-badge task-butler-badge-habit" title="管家在这个群的既有做法里找到了同类任务，直接沿用，没有重新判断">
                      沿用本群既有做法
                    </span>
                  )}
                </div>
                <div className="task-butler-tags">
                  <span className="task-butler-tag task-butler-tag-model">
                    {butlerPlan.choice.providerName} / {butlerPlan.choice.model}
                  </span>
                  {butlerPlan.choice.kind === 'subscription' && <span className="task-butler-badge">订阅</span>}
                  {butlerPlan.skillNames?.map((s) => (
                    <span className="task-butler-tag task-butler-tag-skill" key={`skill-${s}`}>
                      {s}
                    </span>
                  ))}
                  {butlerPlan.mcpServerNames?.map((m) => (
                    <span className="task-butler-tag task-butler-tag-mcp" key={`mcp-${m}`}>
                      {m}
                    </span>
                  ))}
                </div>
                {butlerPlan.reason && <div className="task-butler-reason">{butlerPlan.reason}</div>}
                {butlerPlan.analysis && (
                  <details className="task-butler-analysis">
                    <summary>分析依据</summary>
                    <p>{butlerPlan.analysis}</p>
                  </details>
                )}
              </div>
            )}

            {contentions.map((c, i) => (
              <div className="task-warning-banner" key={`contention-${c.createdAt}-${i}`}>
                <IconAlert size={15} className="task-warning-icon" />
                <span>
                  另一个任务也在改 <strong>{c.relPath.split('/').pop() ?? c.relPath}</strong>
                </span>
              </div>
            ))}

            {conflicts
              .filter((c) => !c.resolved && state.user && c.prompt.askedOfId !== state.user.id)
              .map((c) => {
                const askedName = state.user ? resolveUserName(roomData.presence, roomData.messages, c.prompt.askedOfId) : c.prompt.askedOfId
                return (
                  <div className="task-conflict-hint" key={`conflict-${c.prompt.promptId}`}>
                    {askedName} 的新指令与运行中的任务冲突，等待 {askedName} 选择
                  </div>
                )
              })}

            {alerts.map((a, i) => (
              <div className={`task-alert-banner task-alert-banner-${a.severity}`} key={`alert-${a.createdAt}-${i}`}>
                <IconAlert size={15} className="task-alert-icon" />
                <div className="task-alert-body">
                  <span className="task-alert-agent">{a.agentName}</span>
                  <span className="task-alert-message">{a.message}</span>
                </div>
              </div>
            ))}

            {status === 'queued' && steps.length === 0 && (
              <div className="task-card-waiting">
                <img className="task-card-waiting-plate" src={ART.loadingHourglass} alt="" />
                <span>{queuePosition ? `排队中 · 第 ${queuePosition} 位，等待有空闲的 agent` : '任务排队中，等待开始…'}</span>
              </div>
            )}
            {status === 'planning' && steps.length === 0 && (
              <div className="task-card-waiting">
                <img className="task-card-waiting-plate" src={ART.loadingOrrery} alt="" />
                <span>管家正在决定交给谁做…</span>
              </div>
            )}
            {/* 已经开跑但还没有第一条工具调用：骨架屏比"等待 agent 响应…"更安静 */}
            {status === 'running' && steps.length === 0 && (
              <div className="task-card-skeletons" aria-label="等待 agent 响应">
                <span className="cm-skeleton task-card-skeleton-line" />
                <span className="cm-skeleton task-card-skeleton-line task-card-skeleton-line-short" />
              </div>
            )}

            {steps.map((step) => {
              if (step.kind === 'tool') {
                // 默认一行人话（动作 + 对象），点开才见原始命令 / 完整路径
                const { verb, object } = describeTool(step.event.tool, step.event.summary)
                const rawOpen = rawOpenKeys.has(step.key)
                const hasRaw = !!step.event.summary?.trim()
                return (
                  <div className="task-step task-step-tool" key={step.key}>
                    <button
                      type="button"
                      className="task-step-tool-line"
                      onClick={() => hasRaw && toggleRaw(step.key)}
                      aria-expanded={rawOpen}
                      disabled={!hasRaw}
                    >
                      <span className={`task-step-caret${rawOpen ? ' task-step-caret-open' : ''}`}>
                        {hasRaw && <IconChevronRight size={13} />}
                      </span>
                      <span className="task-step-verb">{verb}</span>
                      {object && <span className="task-step-object">{object}</span>}
                    </button>
                    {rawOpen && <pre className="task-step-raw">{step.event.summary}</pre>}
                  </div>
                )
              }
              // file row: merges file_output (current content) with file_version (immutable snapshots) by relPath
              const { row } = step
              const latest = row.versions[row.versions.length - 1]
              const file: WorkspaceFile | null = row.file
              const displayName = file?.name ?? row.relPath.split('/').pop() ?? row.relPath
              const displaySize = file?.size ?? latest?.size

              return (
                <div className="task-step task-step-file" key={step.key}>
                  <IconDocument size={15} className="task-step-file-icon" />
                  <span className="task-step-file-name">{displayName}</span>
                  {displaySize !== undefined && <span className="task-step-file-size">{formatBytes(displaySize)}</span>}
                  {latest && (
                    <button
                      className="task-step-file-version-badge"
                      title={`下载 v${latest.version}`}
                      onClick={() => handleDownloadVersion(latest)}
                    >
                      v{latest.version}
                    </button>
                  )}
                  {file && (
                    <button className="task-step-file-download" onClick={() => handleDownload(file)} title="下载">
                      <IconDownload size={14} />
                      下载
                    </button>
                  )}
                  <div className="task-step-file-handoff-wrap" ref={handoffFileKey === step.key ? handoffMenuRef : undefined}>
                    <button className="task-step-file-handoff-btn" onClick={() => toggleHandoff(step.key)}>
                      <IconHandoff size={14} />
                      交给…继续
                    </button>
                    {handoffFileKey === step.key && (
                      <div className="task-step-handoff-menu" role="menu">
                        {handoffLoading && <div className="task-step-handoff-hint">加载中…</div>}
                        {handoffError && <div className="task-step-handoff-hint task-step-handoff-error">{handoffError}</div>}
                        {!handoffLoading && !handoffError && handoffAgents.length === 0 && (
                          <div className="task-step-handoff-hint">该群暂无在岗 agent</div>
                        )}
                        {!handoffLoading &&
                          !handoffError &&
                          handoffAgents.map((a) => (
                            <button
                              key={a.id}
                              className="task-step-handoff-item"
                              role="menuitem"
                              onClick={() => handleHandoffPick(a.name, row.relPath)}
                            >
                              <img className="task-step-handoff-avatar" src={avatarUrlForId(a.id)} alt="" />
                              {a.name}
                            </button>
                          ))}
                      </div>
                    )}
                  </div>
                </div>
              )
            })}

            {taskError && <div className="task-step task-step-error">{taskError.error}</div>}

            {status === 'cancelled' && (
              <div className="task-cancelled-banner">已被 {cancelled?.cancelledBy ?? '未知'} 终止</div>
            )}

            {done && (
              <div className="task-card-footer">
                <span>耗时 {formatDuration(done.durationMs)}</span>
                {formatCost(done.costUsd) && <span>费用 {formatCost(done.costUsd)}</span>}
              </div>
            )}

            <ThreadComposer taskId={task.taskId} messages={task.messages} />
          </div>
        )}
      </div>
    </div>
  )
}
