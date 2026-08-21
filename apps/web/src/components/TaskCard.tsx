import React, { useEffect, useMemo, useRef, useState } from 'react'
import type { AgentEvent, AgentMember, ChatMessage, FileVersion, TaskStatus, User, WorkspaceFile } from '@shared/protocol'
import { AGENT_SENDER_NAME, BUTLER_DISPLAY_NAME } from '@shared/protocol'
import type { TaskGroup, TaskStep } from '../utils/timeline'
import { buildTaskView } from '../utils/timeline'
import { useApp, useRoomData, useRoomTasks } from '../store/AppContext'
import { downloadFile } from '../api'
import * as agentApi from '../agentApi'
import { formatBytes, formatCost, formatDuration, truncate } from '../utils/format'
import ThreadComposer from './ThreadComposer'
import { artProps, avatarUrlForId, butlerAvatarUrl } from '../avatars'
import { useResolvedTheme } from '../theme'
import FileBadge from './FileBadge'
import {
  IconAlert,
  IconChevronRight,
  IconDownload,
  IconHandoff,
  IconLightCheck,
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

/**
 * 路线 1 · 工作台的 ToolChip（components/workitems/）复用这份翻译——同一枚
 * 工具调用在群聊「过程」章和工作台 chip 流里必须读成同一句人话，导出而不是
 * 抄一份，见 DESIGN.md 里对这三件小工具的引用。
 */
export function describeTool(tool: string, summary: string): { verb: string; object: string } {
  const verb = TOOL_VERB[tool] ?? tool
  const raw = (summary ?? '').trim()
  if (!raw) return { verb, object: '' }

  /*
   * 截断长度是给 **chip 流** 调的：一枚 chip 该短到能和邻居并排站，
   * 长到还认得出是哪件事。太长就每枚 chip 独占一行，chip 流也就白做了。
   * 完整内容在 title 与展开后的原始命令里，一个字都没少。
   */
  if (PATH_TOOLS.has(tool)) {
    const name = raw.split(/[\\/]/).pop() ?? raw
    return { verb, object: truncate(name, 28) }
  }
  if (tool === 'Bash') {
    // 只留第一条命令的头一截：`npm run build && npx tsc` → `npm run build`
    const firstCommand = unwrapShell(raw).split(/&&|\|\||;|\n/)[0] ?? raw
    return { verb, object: truncate(firstCommand, 24) }
  }
  return { verb, object: truncate(raw, 28) }
}

/**
 * 每秒一跳的"从 since 到现在过了几秒"。`active` 为 false 时不起定时器 ——
 * 一个房间里可能有十几张卡，只有真正在等的那张才需要走秒。
 */
function useLiveSeconds(since: number | undefined, active: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active || since === undefined) return
    setNow(Date.now())
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [active, since])
  if (since === undefined) return 0
  return Math.max(0, Math.floor((now - since) / 1000))
}

/**
 * 等待期的阶段指示行。
 *
 * 两个阶段，两种动画语汇：
 *   thinking —— 墨点晕开（一滴墨落在纸上化开又收拢，2.6s 一轮）。
 *               安静、无方向，不像 spinner 那样催人。
 *   working  —— 一道暖光沿细线缓慢扫过。有方向 = 已经在动手了。
 *
 * 思考阶段旁边挂一枚**实时计秒** chip：等待最难受的是不知道等了多久，
 * 一个走动的秒数比任何 spinner 都让人踏实。数据源就是 task_started 的
 * 时间戳，纯前端算，不新增任何协议字段。
 *
 * 两者都是**缓慢循环**，且都吃 global.css 的 prefers-reduced-motion 兜底
 * （压到 0.001ms 后停在静止帧，文案与秒数仍然把话说清楚）。
 */
function TaskPhase({
  phase,
  who,
  since,
}: {
  phase: 'thinking' | 'working'
  who?: string
  since?: number
}): React.ReactElement {
  const name = who ?? 'agent'
  const seconds = useLiveSeconds(since, phase === 'thinking')
  return (
    <div className={`task-phase task-phase-${phase}`} role="status">
      {phase === 'thinking' ? (
        <span className="cm-ink task-phase-ink" aria-hidden>
          <i />
          <i />
          <b />
        </span>
      ) : (
        <span className="task-phase-sweep" aria-hidden>
          <i />
        </span>
      )}
      <span className="task-phase-label">
        {name}正在{phase === 'thinking' ? '思考' : '处理'}…
      </span>
      {phase === 'thinking' && since !== undefined && (
        <span className="cm-chip cm-chip-sm cm-chip-mono task-phase-timer">{seconds} 秒</span>
      )}
    </div>
  )
}

/**
 * 思考结束后留下的那一行：「思考了 N 秒」，点开看管家的分析依据。
 *
 * 等待期那枚走动的秒数不该白走 —— 它收拢成一条可展开的痕迹，
 * 于是"这次为什么慢"在事后仍然查得到，而默认状态只占一行。
 */
function ThinkingTrace({ seconds, analysis }: { seconds: number; analysis?: string }): React.ReactElement {
  const [open, setOpen] = useState(false)
  const canOpen = !!analysis?.trim()
  return (
    <div className="task-thinking-trace">
      <button
        type="button"
        className="cm-chip task-thinking-chip"
        onClick={() => canOpen && setOpen((v) => !v)}
        aria-expanded={open}
        disabled={!canOpen}
        title={canOpen ? '看管家派单时的分析依据' : undefined}
      >
        <span className={`task-step-caret${open ? ' task-step-caret-open' : ''}`}>
          {canOpen && <IconChevronRight size={12} />}
        </span>
        思考了 {seconds} 秒
      </button>
      {open && analysis && <p className="task-thinking-body">{analysis}</p>}
    </div>
  )
}

type ToolStep = Extract<TaskStep, { kind: 'tool' }>
type FileStep = Extract<TaskStep, { kind: 'file' }>

/** 一段渲染块：要么是一串连续的工具调用（并成 chip 流），要么是一个文件产出行。 */
type StepBlock = { kind: 'tools'; key: string; tools: ToolStep[] } | { kind: 'file'; key: string; step: FileStep }

/** 把时间顺序的步骤按"连续的工具调用"归并成块，文件行原样断开。 */
function groupSteps(steps: TaskStep[]): StepBlock[] {
  const blocks: StepBlock[] = []
  for (const step of steps) {
    if (step.kind === 'tool') {
      const last = blocks[blocks.length - 1]
      if (last && last.kind === 'tools') last.tools.push(step)
      else blocks.push({ kind: 'tools', key: `tools-${step.key}`, tools: [step] })
    } else {
      blocks.push({ kind: 'file', key: step.key, step })
    }
  }
  return blocks
}

/** Best-effort name lookup for a user id: prefer live presence, fall back to any message they've sent. */
function resolveUserName(presence: User[], messages: ChatMessage[], userId: string): string {
  return presence.find((u) => u.id === userId)?.name ?? messages.find((m) => m.senderId === userId)?.senderName ?? userId
}

export default function TaskCard({ task }: { task: TaskGroup }): React.ReactElement {
  const { state, actions } = useApp()
  const theme = useResolvedTheme()
  /**
   * null = 跟随状态自动决定（进行中展开、结束后安静收起为一行摘要）；
   * 一旦用户手动点过头部，就以他的选择为准。
   */
  const [expandOverride, setExpandOverride] = useState<boolean | null>(null)
  /** 展开了原始命令的那几个步骤 —— 默认只给人话摘要。 */
  const [rawOpenKeys, setRawOpenKeys] = useState<Set<string>>(() => new Set())
  /** 刚下载完的那几个文件行 —— 用来播一次到手的微反馈，1.2 秒后自动清掉。 */
  const [downloadedKeys, setDownloadedKeys] = useState<Set<string>>(() => new Set())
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
  const { butlerPlan, started, queued, cancelled, done, error: taskError, steps, conflicts, capabilities, contentions } = view

  // agent_alert events carry a taskId (see isTaskEvent in the protocol) but
  // buildTaskView doesn't surface them yet — timeline.ts isn't a file this
  // work owns, so they're pulled straight from the task's raw, already
  // chronologically-sorted event list instead.
  const alerts = useMemo(
    () => task.events.filter((e): e is AgentAlertEvent => e.type === 'agent_alert'),
    [task.events],
  )

  /*
   * 思考阶段的起止：从"这件事开始了"到"第一次动手"。
   * 两端都是现有事件流里已有的时间戳，纯前端相减，不新增协议字段。
   * 起点优先用 task_started（真的开跑了），退到 butler_plan / task_queued。
   */
  const thinkingStartedAt = started?.createdAt ?? butlerPlan?.createdAt ?? queued?.createdAt
  const firstToolAt = useMemo(() => task.events.find((e) => e.type === 'tool_use')?.createdAt, [task.events])
  /*
   * 终点通常是第一次 tool_use。一次工具都没调就结束的任务（纯回答型）没有那个
   * 时间点，用任务的收尾时间兜底 —— 否则那类任务会一辈子拿不到这行痕迹，
   * 连带管家的分析依据也没地方看。
   */
  const thinkingEndedAt =
    firstToolAt ?? done?.createdAt ?? taskError?.createdAt ?? cancelled?.createdAt
  const thoughtSeconds =
    thinkingStartedAt !== undefined && thinkingEndedAt !== undefined
      ? Math.max(0, Math.floor((thinkingEndedAt - thinkingStartedAt) / 1000))
      : null

  /*
   * 步骤分块：连续的工具调用并成**一条 chip 流**（密度高、扫一眼就懂），
   * 文件产出仍然自成一行 —— 它带下载与「交给…继续」两个真实动作，
   * 挤进 chip 里会点不着。
   */
  const stepBlocks = useMemo(() => groupSteps(steps), [steps])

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
  const agentAvatar = summary?.agentMemberId ? avatarUrlForId(summary.agentMemberId, theme) : butlerAvatarUrl(theme)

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

  /**
   * 下载完成的微反馈：给按钮打一个短暂的标记，CSS 用一圈暖色涟漪确认"到手了"。
   * 失败不打标记 —— 没反馈就是没成功，比弹一个错误框安静，也不会说谎。
   */
  function markDownloaded(key: string): void {
    setDownloadedKeys((prev) => new Set(prev).add(key))
    window.setTimeout(() => {
      setDownloadedKeys((prev) => {
        const next = new Set(prev)
        next.delete(key)
        return next
      })
    }, 1200)
  }

  async function handleDownload(file: { downloadUrl: string; name: string }, key: string): Promise<void> {
    if (!state.token) return
    try {
      await downloadFile(state.token, file.downloadUrl, file.name)
      markDownloaded(key)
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
              <span className="task-card-agent">{agentName ?? AGENT_SENDER_NAME}</span>
              <span className={`task-status-badge task-status-badge-${status}`}>
                {(status === 'running' || status === 'planning') && <WorkingDots />}
                {/* 干完了 —— 一道光划出的对勾（DESIGN.md v3「签名时刻」） */}
                {status === 'done' && <IconLightCheck size={13} />}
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
                {/*
                  分析依据不在这里出现了 —— 它挪进了下面那行「思考了 N 秒」的
                  展开态（见 ThinkingTrace）。派单结论归派单区块，"为什么想了这么久"
                  归思考痕迹，一件事只说一遍。
                */}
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

            {/*
              管家询问式能力加载在其他人视角只留一行系统字（被点名的人看的是
              CapabilityDialog）：resolved 之前提示在等谁，resolved 之后说结果。
              渲染完全跟随事件 —— 服务端没把它落成事件就什么都不画。
            */}
            {capabilities.map((c) => {
              const name = c.prompt.capabilityName
              if (!c.resolved) {
                // 被点名的人自己正对着弹窗，不用再在卡里重复一行
                if (state.user && c.prompt.askedOfId === state.user.id) return null
                const askedName = resolveUserName(roomData.presence, roomData.messages, c.prompt.askedOfId)
                return (
                  <div className="task-conflict-hint" key={`capability-${c.prompt.promptId}`}>
                    {BUTLER_DISPLAY_NAME}建议为本群启用「{name}」，等待 {askedName} 决定
                  </div>
                )
              }
              return (
                <div className="task-conflict-hint" key={`capability-${c.prompt.promptId}`}>
                  {c.resolved.accepted
                    ? `已为本群启用「${name}」${c.resolved.resolvedBy ? `（${c.resolved.resolvedBy} 同意）` : ''}`
                    : `「${name}」暂未启用${c.resolved.resolvedBy ? `（${c.resolved.resolvedBy} 选择暂不）` : '（超时未回应）'}`}
                </div>
              )
            })}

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
                <img {...artProps('emptyTasks', theme, 'task-card-waiting-plate')} alt="" />
                <span>{queuePosition ? `排队中 · 第 ${queuePosition} 位，等待有空闲的 agent` : '任务排队中，等待开始…'}</span>
              </div>
            )}
            {status === 'planning' && steps.length === 0 && (
              <div className="task-card-waiting">
                <img {...artProps('emptyTasks', theme, 'task-card-waiting-plate')} alt="" />
                <span>管家正在决定交给谁做…</span>
              </div>
            )}
            {/*
              等待期的阶段式反馈（见 DESIGN.md §7「等待的两个阶段」）：
                开跑了、还没有第一条 tool_use  → 「正在思考…」墨点晕开
                已经有 tool_use               → 「正在处理…」暖光扫过
              信号完全来自现有事件流，没有新增任何状态。

              与服务端「接活即回」的那条真实群消息（「收到，我打算…」）分工明确：
              消息是消息（说的是"打算做什么"），这里是任务卡的状态行（说的是
              "现在到哪一步"），两者不重复表达。
            */}
            {status === 'running' && steps.length === 0 && (
              <TaskPhase phase="thinking" who={agentName} since={thinkingStartedAt} />
            )}

            {/* 思考结束后留下的痕迹：一行「思考了 N 秒」，点开是管家的分析依据 */}
            {thoughtSeconds !== null && <ThinkingTrace seconds={thoughtSeconds} analysis={butlerPlan?.analysis} />}

            {stepBlocks.map((block) => {
              if (block.kind === 'tools') {
                /*
                 * 一串连续的工具调用 = 一条 chip 流。
                 * 每枚 chip 是「动词 + 对象」的人话摘要（动词无衬线、对象等宽，
                 * §3 的判据没变），点一下就地展开原始命令。
                 * 从"每次调用一整行"改成 chip 流之后，跑了二十步的任务也只占
                 * 三四行，人一眼能看见形状而不是一屏命令行。
                 */
                return (
                  <div className="task-step-chips" key={block.key}>
                    {block.tools.map((step) => {
                      const { verb, object } = describeTool(step.event.tool, step.event.summary)
                      const rawOpen = rawOpenKeys.has(step.key)
                      const hasRaw = !!step.event.summary?.trim()
                      return (
                        <React.Fragment key={step.key}>
                          <button
                            type="button"
                            className={`cm-chip task-tool-chip${rawOpen ? ' cm-chip-on' : ''}`}
                            onClick={() => hasRaw && toggleRaw(step.key)}
                            aria-expanded={rawOpen}
                            disabled={!hasRaw}
                            title={hasRaw ? step.event.summary : undefined}
                          >
                            <span className="task-tool-chip-verb">{verb}</span>
                            {object && <span className="task-tool-chip-object">{object}</span>}
                          </button>
                          {rawOpen && <pre className="task-step-raw task-tool-chip-raw">{step.event.summary}</pre>}
                        </React.Fragment>
                      )
                    })}
                  </div>
                )
              }

              const step = block.step
              // file row: merges file_output (current content) with file_version (immutable snapshots) by relPath
              const { row } = step
              const latest = row.versions[row.versions.length - 1]
              const file: WorkspaceFile | null = row.file
              const displayName = file?.name ?? row.relPath.split('/').pop() ?? row.relPath
              const displaySize = file?.size ?? latest?.size

              return (
                <div className="task-step task-step-file" key={step.key}>
                  {/* 按扩展名配一张方形小版画：产出物在这里第一次有了"长相" */}
                  <FileBadge name={displayName} className="task-step-file-badge" />
                  <span className="task-step-file-name">{displayName}</span>
                  {displaySize !== undefined && (
                    <span className="cm-chip cm-chip-sm cm-chip-mono task-step-file-size">{formatBytes(displaySize)}</span>
                  )}
                  {latest && (
                    <button
                      className="cm-chip cm-chip-sm cm-chip-mono task-step-file-version-badge"
                      title={`下载 v${latest.version}`}
                      onClick={() => handleDownloadVersion(latest)}
                    >
                      v{latest.version}
                    </button>
                  )}
                  {file && (
                    <button
                      className={`task-step-file-download${downloadedKeys.has(step.key) ? ' task-download-done' : ''}`}
                      onClick={() => handleDownload(file, step.key)}
                      title="下载"
                    >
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
                              <img className="task-step-handoff-avatar" src={avatarUrlForId(a.id, theme)} alt="" />
                              {a.name}
                            </button>
                          ))}
                      </div>
                    )}
                  </div>
                </div>
              )
            })}

            {/* 已经动过手了：指示行跟在最后一步后面，像"下一步正在进行" */}
            {status === 'running' && steps.length > 0 && <TaskPhase phase="working" who={agentName} />}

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
