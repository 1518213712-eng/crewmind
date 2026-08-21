/*
 * 同事栏 —— 群聊右侧常驻的窄栏。
 *
 * 这个产品的主张是「agent 是群里的常驻同事」。在同事栏出现之前，agent 的存在感
 * 只有消息里的一个名字：花名册埋在「群成员」弹窗的第三屏。这一栏把它拉到台面上，
 * 常驻、可见、带当下状态 —— 你随时能看见谁在岗、谁在忙、忙什么。
 *
 * 状态不额外维护：直接从 room_tasks 帧（useRoomTasks）按 agentMemberId 实时推导，
 * 所以它和任务卡、房间页眉说的永远是同一件事。
 *
 * 管家（butler）不在这里 —— 它不是 agent 成员，是派单入口本身。
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import type { AgentMember, TaskSummary } from '@shared/protocol'
import { AGENT_SENDER_NAME } from '@shared/protocol'
import { useApp, useRoomData, useRoomTasks } from '../store/AppContext'
import * as agentApi from '../agentApi'
import { artProps, avatarUrlForId } from '../avatars'
import { useResolvedTheme } from '../theme'
import { truncate } from '../utils/format'
import { IconPanelRight } from './CollabIcons'
import ColleagueProfile from './ColleagueProfile'
import ElapsedClock from './ElapsedClock'
import AddMembersPanel from './AddMembersPanel'
import '../styles/colleagueRail.css'

/**
 * 「请打开这位同事的档案」的广播事件 —— 跟 TaskProcessPanel.tsx 的
 * `openTaskProcess` 同一个手法：点头像的地方（聊天气泡、文件消息）离这个
 * 组件很远，不值得为一次跳转把 agents 名单整个提到 RoomView 里维护第二份。
 *
 * 关键的一点是**必须 portal**（见下面 ColleagueProfile 的渲染处）：手机断点
 * 收起态的 `.cr-rail` 是 `display: none`（colleagueRail.css ≤640px 块），
 * 如果档案抽屉是它的 DOM 子节点，收起时点头像会把 profileId 设进状态但
 * 抽屉跟着祖先一起被 display:none 吞掉、界面上什么都不会发生——这正是
 * 「点了 agent 没反应」在手机上最容易踩中的那种坑，头像可点起来之后必须
 * 避开它。
 */
export const OPEN_COLLEAGUE_PROFILE_EVENT = 'crewmind:open-colleague-profile'

/** 打开某位同事的档案——供聊天气泡 / 文件消息的头像点击调用。 */
export function openColleagueProfile(agentId: string): void {
  window.dispatchEvent(new CustomEvent(OPEN_COLLEAGUE_PROFILE_EVENT, { detail: { agentId } }))
}

/**
 * 「请展开这个群的同事列表」广播事件——同一个手法，另一个落点。
 *
 * 手机端成员管理面板（MemberPanel.tsx）「成员」页签底部原来写着"群里的
 * agent 同事在右侧同事栏"，但手机上根本没有侧栏，是条死路（实锤 bug）。
 * MemberPanel 挂在 MainLayout 里，跟 RoomView（同事栏的真正宿主）不是
 * 同一棵子树，够不着 RoomView 内部的 openColleagues()——用广播事件带
 * roomId，RoomView 只在事件的 roomId 跟自己一致时才响应，避免切房后
 * 残留的监听器误触发别的群。
 */
export const OPEN_ROOM_COLLEAGUES_EVENT = 'crewmind:open-room-colleagues'

/** 展开某个群的同事列表——供手机端成员管理面板「成员」页签的引导链接调用。 */
export function openRoomColleagues(roomId: string): void {
  window.dispatchEvent(new CustomEvent(OPEN_ROOM_COLLEAGUES_EVENT, { detail: { roomId } }))
}

/** 一位同事此刻在做什么 —— 全部由 room_tasks 推导，不引入第二份状态。 */
export type ColleagueActivity =
  | { kind: 'idle' }
  | { kind: 'running'; task: TaskSummary }
  | { kind: 'queued'; task: TaskSummary; position: number }

export function activityFor(agentId: string, tasks: TaskSummary[]): ColleagueActivity {
  const mine = tasks.filter((t) => t.agentMemberId === agentId)
  const running = mine.find((t) => t.status === 'running')
  if (running) return { kind: 'running', task: running }
  // 排在最前面的那条才是它"下一件事"，所以取 queuePosition 最小的一条。
  const queued = mine
    .filter((t) => t.status === 'queued')
    .sort((a, b) => (a.queuePosition ?? Number.MAX_SAFE_INTEGER) - (b.queuePosition ?? Number.MAX_SAFE_INTEGER))[0]
  if (queued) return { kind: 'queued', task: queued, position: queued.queuePosition ?? 1 }
  return { kind: 'idle' }
}

export function activityLabel(activity: ColleagueActivity): string {
  if (activity.kind === 'running') return `正在做「${truncate(activity.task.prompt, 16)}」`
  if (activity.kind === 'queued') return `排队第 ${activity.position}`
  return '空闲'
}

interface ColleagueRailProps {
  roomId: string
  collapsed: boolean
  onToggleCollapsed: () => void
}

/*
 * 停止图标 —— 方块，内联画在这里（Icons.tsx 归另一条施工线，本轮不碰，
 * Timeline.tsx 的 IconStopInline 同一份理由；两处各画一份，图小，
 * 不值得为它专门开一条跨文件的图标依赖）。
 */
function IconStopInline({ size = 12 }: { size?: number }): React.ReactElement {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden focusable={false}>
      <rect x="5" y="5" width="14" height="14" rx="2.5" fill="currentColor" />
    </svg>
  )
}

export default function ColleagueRail({ roomId, collapsed, onToggleCollapsed }: ColleagueRailProps): React.ReactElement {
  const { state, actions } = useApp()
  const theme = useResolvedTheme()
  const token = state.token
  const tasks = useRoomTasks(roomId)
  const roomData = useRoomData(roomId)

  const [agents, setAgents] = useState<AgentMember[]>([])
  const [loaded, setLoaded] = useState(false)
  const [unavailable, setUnavailable] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [addMembersOpen, setAddMembersOpen] = useState(false)
  const [profileId, setProfileId] = useState<string | null>(null)
  /*
   * 停止钮原来要进档案才够得着（太深）——现在状态行上直接放一枚。本地
   * "已点过"标记同 ColleagueProfile 的 cancelingIds：任务真状态来自
   * room_tasks 帧，不再 running 时按钮自己消失，标记留着也无害。
   */
  const [cancelingTaskIds, setCancelingTaskIds] = useState<Set<string>>(() => new Set())

  function handleCancelTask(taskId: string): void {
    actions.cancelTask(taskId)
    setCancelingTaskIds((prev) => new Set(prev).add(taskId))
  }

  /*
   * 招聘 / 退休都是房间级事件，会经 WebSocket 落进 roomData.events。用它们的
   * 条数当"名单变了"的信号重新拉一次名单，比在这里再维护一份增量合并要老实：
   * 服务端返回的 AgentMember 才是权威（contextUsage、successorId 都在上面）。
   */
  const rosterSignal = useMemo(
    () => roomData.events.filter((e) => e.type === 'agent_joined' || e.type === 'agent_archived').length,
    [roomData.events],
  )

  const loadAgents = useCallback(async (): Promise<void> => {
    if (!token) return
    try {
      const { agents: list } = await agentApi.listRoomAgents(token, roomId, 'active')
      setAgents(list)
      setUnavailable(false)
      setError(null)
    } catch (err) {
      if (agentApi.isNotImplemented(err)) setUnavailable(true)
      else setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoaded(true)
    }
  }, [token, roomId])

  useEffect(() => {
    void loadAgents()
  }, [loadAgents, rosterSignal])

  /*
   * 头像点击的落点：聊天气泡 / 文件消息广播 openColleagueProfile(agentId)，
   * 这里接住并打开档案。找不到（还没加载完、或这条消息来自已退休的同事）
   * 就静默不开——档案本来就没有东西可看，硬弹一个空壳不比什么都不做更好。
   */
  useEffect(() => {
    function onOpenProfile(e: Event): void {
      const detail = (e as CustomEvent<{ agentId: string }>).detail
      if (detail?.agentId) setProfileId(detail.agentId)
    }
    window.addEventListener(OPEN_COLLEAGUE_PROFILE_EVENT, onOpenProfile)
    return () => window.removeEventListener(OPEN_COLLEAGUE_PROFILE_EVENT, onOpenProfile)
  }, [])

  /*
   * agent_context_warning 带着新的 contextUsage 广播过来，但名单是快照 ——
   * 把它就地贴回去，容量条才不会一直停在拉取那一刻的读数。
   */
  useEffect(() => {
    const warnings = roomData.events.filter((e) => e.type === 'agent_context_warning')
    if (warnings.length === 0) return
    setAgents((prev) => {
      let changed = false
      const next = prev.map((a) => {
        const latest = warnings.filter((w) => w.type === 'agent_context_warning' && w.agentMemberId === a.id).pop()
        if (!latest || latest.type !== 'agent_context_warning') return a
        if (latest.contextUsage === a.contextUsage) return a
        changed = true
        return { ...a, contextUsage: latest.contextUsage }
      })
      return changed ? next : prev
    })
  }, [roomData.events])

  const sorted = useMemo(() => {
    // 在忙的排在前面 —— 同事栏最该先回答的问题是"现在谁在动"。
    const weight = (a: AgentMember): number => {
      const act = activityFor(a.id, tasks)
      return act.kind === 'running' ? 0 : act.kind === 'queued' ? 1 : 2
    }
    return [...agents].sort((a, b) => weight(a) - weight(b) || a.createdAt - b.createdAt)
  }, [agents, tasks])

  const profileAgent = profileId ? agents.find((a) => a.id === profileId) ?? null : null

  function handleUpdated(updated: AgentMember): void {
    setAgents((prev) => prev.map((a) => (a.id === updated.id ? updated : a)))
  }

  function handleArchived(result: { agent: AgentMember; successor?: AgentMember }): void {
    setAgents((prev) => {
      const next = prev.filter((a) => a.id !== result.agent.id)
      if (result.successor && !next.some((a) => a.id === result.successor!.id)) next.push(result.successor)
      return next
    })
    setProfileId(null)
  }

  return (
    <aside className={`cr-rail${collapsed ? ' cr-rail-collapsed' : ''}`} aria-label="同事栏">
      <div className="cr-head">
        <span className="cm-label cr-head-label">同事</span>
        {loaded && !unavailable && <span className="cr-head-count">{sorted.length}</span>}
        <button
          type="button"
          className="cr-toggle"
          onClick={onToggleCollapsed}
          title={collapsed ? '展开同事栏' : '收起同事栏'}
          aria-label={collapsed ? '展开同事栏' : '收起同事栏'}
          aria-expanded={!collapsed}
        >
          <IconPanelRight size={15} />
        </button>
      </div>

      <div className="cr-list">
        {!loaded && (
          <div className="cr-skeletons" aria-label="加载同事名单">
            {[0, 1].map((i) => (
              <div className="cr-skeleton-row" key={i}>
                <span className="cm-skeleton cr-skeleton-avatar" />
                <span className="cr-skeleton-lines">
                  <span className="cm-skeleton cr-skeleton-line" />
                  <span className="cm-skeleton cr-skeleton-line cr-skeleton-line-short" />
                </span>
              </div>
            ))}
          </div>
        )}

        {loaded && unavailable && <div className="cr-note">服务端未提供花名册接口</div>}
        {error && <div className="cr-note cr-note-error">{error}</div>}

        {loaded && !unavailable && !error && sorted.length === 0 && (
          <div className="cr-empty">
            <img {...artProps('emptyColleagues', theme, 'cr-empty-plate')} alt="" />
            <div className="cr-empty-title">这个群还没有 AI 同事</div>
            <div className="cr-empty-body">
              在群里 <code>@{AGENT_SENDER_NAME}</code> 派活，它会按任务招一位；也可以手动指定。
            </div>
          </div>
        )}

        {sorted.map((agent) => {
          const activity = activityFor(agent.id, tasks)
          const label = activityLabel(activity)
          const runningTaskId = activity.kind === 'running' ? activity.task.taskId : null
          return (
            <div className="cr-item-row" key={agent.id}>
              <button
                type="button"
                className={`cr-item${profileId === agent.id ? ' cr-item-open' : ''}`}
                onClick={() => setProfileId(agent.id)}
                title={collapsed ? `${agent.name} · ${label}` : undefined}
              >
                <span className="cr-avatar-wrap">
                  <img className="cr-avatar" src={avatarUrlForId(agent.id, theme)} alt="" draggable={false} />
                  {activity.kind === 'running' && <span className="cr-avatar-busy" aria-hidden />}
                </span>
                <span className="cr-item-main">
                  <span className="cr-item-name">{agent.name}</span>
                  <span className="cr-item-status-row">
                    <span className={`cr-item-status cr-item-status-${activity.kind}`}>{label}</span>
                    {/* 长任务的时间感：具体状态旁再报个时长（mm:ss，机器读数走 mono） */}
                    {activity.kind === 'running' && (
                      <ElapsedClock since={activity.task.createdAt} className="cr-item-clock" />
                    )}
                  </span>
                </span>
              </button>
              {/* 运行中同事的一键停止——不必再点进档案。跟主流打字指示旁那枚同款。 */}
              {runningTaskId && (
                <button
                  type="button"
                  className="cr-item-stop"
                  onClick={() => handleCancelTask(runningTaskId)}
                  disabled={cancelingTaskIds.has(runningTaskId)}
                  title="终止任务"
                  aria-label={`终止 ${agent.name} 的任务`}
                >
                  <IconStopInline />
                </button>
              )}
            </div>
          )
        })}
      </div>

      <button
        type="button"
        className="cr-hire"
        onClick={() => setAddMembersOpen(true)}
        disabled={!token}
        title="添加成员"
      >
        <span className="cr-hire-plus" aria-hidden>
          +
        </span>
        <span className="cr-hire-text">添加成员</span>
      </button>

      {/*
        两块浮层都 portal 到 body：这一栏在手机断点收起态是 display:none
        （colleagueRail.css ≤640px），嵌在它 DOM 里的抽屉会被祖先一起吞掉。
        portal 之后渲染位置跟 DOM 归属脱钩，档案能在任何时候（包括头像点击
        触发、这一栏当下正收着）弹出来——见上面 openColleagueProfile 的注释。
      */}
      {profileAgent &&
        createPortal(
          <ColleagueProfile
            roomId={roomId}
            agent={profileAgent}
            activity={activityFor(profileAgent.id, tasks)}
            otherActiveAgents={agents.filter((a) => a.id !== profileAgent.id)}
            onClose={() => setProfileId(null)}
            onUpdated={handleUpdated}
            onArchived={handleArchived}
          />,
          document.body,
        )}

      {addMembersOpen &&
        createPortal(
          <AddMembersPanel
            roomId={roomId}
            onClose={() => setAddMembersOpen(false)}
            onHired={(agent) => setAgents((prev) => [...prev, agent])}
          />,
          document.body,
        )}
    </aside>
  )
}
