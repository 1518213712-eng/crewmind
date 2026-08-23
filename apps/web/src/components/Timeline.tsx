import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { AgentEvent, ChatMessage, MessageReactionGroup, ReactionEmoji } from '@shared/protocol'
import { AGENT_SENDER_ID, AGENT_SENDER_NAME, RECALL_WINDOW_MS, EDIT_WINDOW_MS, REACTION_EMOJIS } from '@shared/protocol'
import type { TimelineItem } from '../utils/timeline'
import { useApp, useRoomData, useRoomTasks } from '../store/AppContext'
import ChatMessageBubble from './ChatMessageBubble'
import ElapsedClock from './ElapsedClock'
import FileMessage, { type FileMessageSender } from './FileMessage'
import { type RoomFileEvent } from './FileEventCard'
import { openTaskProcess } from './TaskProcessPanel'
import { IconCheckSquare, IconCopy, IconDownload, IconForward, IconTask } from './Icons'
import { PortalMenu, PortalToast, type MenuAnchor, type MenuItem } from './PortalMenu'
import { artProps, butlerAvatarUrl } from '../avatars'
import { useResolvedTheme } from '../theme'
import { roomFileDownloadUrl } from '../api'
import { recallSysLine, messageDigestText } from '../utils/preview'
import { messageMentionsUser } from '../notifications'
import '../styles/message.css'
import '../styles/timelineEvents.css'
import '../styles/messageSelect.css'

/**
 * 撤回图标 —— 内联画（Icons.tsx 归另一条施工线，本轮不碰）。
 * 24 视窗、1.8 描边（v5 起图标描边定版 1.8，见 DESIGN.md §11，v4 的 1.5
 * 已上调）、圆头圆角、currentColor，与全站图标线宽一致。
 */
function IconRecallInline({ size = 14 }: { size?: number }): React.ReactElement {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M9 14 4 9l5-5" />
      <path d="M4 9h10a6 6 0 0 1 0 12h-3" />
    </svg>
  )
}

/**
 * 回复图标（A1）—— 同 IconRecallInline 的理由内联画：Icons.tsx 归另一条
 * 施工线，本轮不碰。一枚指向左上的回箭头，是「回复」的通行读法，跟撤回
 * 那枚「回到左边再往上绕」的箭头刻意区分方向，不会被看串。
 */
function IconReplyInline({ size = 14 }: { size?: number }): React.ReactElement {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M10 8 4 14l6 6" />
      <path d="M4 14h11a5 5 0 0 0 0-10h-1" />
    </svg>
  )
}

/**
 * 编辑图标（Wave B）—— 同 IconRecallInline 的理由内联画。一支笔的通行读法
 * （笔身 + 笔尖），跟撤回/回复两枚箭头形族刻意区分形状语言，一眼认得出
 * 这一项不是"往回走"而是"改一下"。
 */
function IconEditInline({ size = 14 }: { size?: number }): React.ReactElement {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M14.5 5.5 18.5 9.5" />
      <path d="M4 20l1.1-4.4 9.9-9.9a2 2 0 0 1 2.83 0l1.47 1.47a2 2 0 0 1 0 2.83l-9.9 9.9L4 20Z" />
    </svg>
  )
}

/**
 * 停止图标 —— 方块，同样内联画（Icons.tsx 归另一条施工线，本轮不碰，
 * 同 IconRecallInline 的理由）。填色方块是 stop 的通行读法，跟其余细线
 * 图标（描边、无填充）不是同一族没关系——它是唯一的状态类图形，
 * 就像 IconLightCheck 的对勾一样允许偏离描边惯例。
 */
function IconStopInline({ size = 12 }: { size?: number }): React.ReactElement {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden focusable={false}>
      <rect x="5" y="5" width="14" height="14" rx="2.5" fill="currentColor" />
    </svg>
  )
}

/**
 * 回到底部图标（A8）——同样是 Icons.tsx 归另一条施工线的理由内联画，
 * 跟 IconRecallInline 同一支细线笔画家族（24 视窗、1.8 描边、圆头圆角）。
 */
function IconArrowDownInline({ size = 16 }: { size?: number }): React.ReactElement {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M12 4v16" />
      <path d="M5 13l7 7 7-7" />
    </svg>
  )
}

/**
 * 打字指示的像素网格 loader（design/beautifului-ref/LoadingState.tsx 的
 * "Drive" 变体取样，本地重实现，不引第三方）——3x3 格子从中列向两侧推开
 * 的雁形波前，取代原来的三点脉动。复用 global.css 已有的 cm-pulse-dot
 * 关键帧（不新造 keyframes，DESIGN.md §7.0.1），只在每格上分别错开延时、
 * 缩短周期，做出"格子依次点亮"的观感。颜色吃 currentColor，跟随
 * .timeline-typing-bubble 的 --action-primary，深浅主题自动成立。
 * Icons.tsx 归另一条施工线，本轮不碰，所以内联画在这里（同 IconRecallInline）。
 */
const TYPING_PIXEL_DELAYS_MS = [90, 180, 270, 0, 90, 180, 90, 180, 270]

function TypingPixelGrid(): React.ReactElement {
  return (
    <span className="timeline-typing-pixels" aria-hidden>
      {TYPING_PIXEL_DELAYS_MS.map((delay, i) => (
        <i key={i} style={{ animationDelay: `${delay}ms` }} />
      ))}
    </span>
  )
}

/** 中文日期分隔线的文案：今天 / 昨天 / 8月15日 / 2025年8月15日 */
function formatDayLabel(ts: number): string {
  const d = new Date(ts)
  const now = new Date()
  const startOf = (x: Date): number => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const dayDiff = Math.round((startOf(now) - startOf(d)) / 86_400_000)
  if (dayDiff === 0) return '今天'
  if (dayDiff === 1) return '昨天'
  const md = `${d.getMonth() + 1}月${d.getDate()}日`
  return d.getFullYear() === now.getFullYear() ? md : `${d.getFullYear()}年${md}`
}

function dayKey(ts: number): string {
  const d = new Date(ts)
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
}

/**
 * 「回复」菜单项点下去那一刻，客户端本地拼一份摘要给 Composer 的引用条先看
 * 着（协议注释：服务端收到 replyToMessageId 后会自己重新查一份权威快照，
 * 这里的本地版本只是"发送前"的展示，不是最终真相）。截断长度跟服务端
 * 约定的 80 字对齐，避免两处观感差太远。
 */
function replyDigest(m: ChatMessage): string {
  const d = messageDigestText(m)
  return d.length > 80 ? `${d.slice(0, 80)}…` : d
}

/**
 * 连续同发送者的消息合并显示：首条带头像与名字，后续只有正文。
 * 中间夹了任务卡、系统消息，或与上一条相隔超过 5 分钟，都重新起一组
 * —— 时间跨度太大时再合并会让人误以为是连着说的。
 */
const GROUP_GAP_MS = 5 * 60 * 1000

/**
 * `file_uploaded` / `file_edited` 是**房间级**事件（协议里它们没有 taskId），
 * buildTimeline 只把带 taskId 的事件收进任务卡，所以这两个必须在这里单独并进主流。
 * 刻意不去改 utils/timeline.ts 的 TimelineItem 联合类型：那个模块同时喂着任务卡，
 * 而这里只是"主流多了两种行"这一件事。
 */
function isRoomFileEvent(event: AgentEvent): event is RoomFileEvent {
  return event.type === 'file_uploaded' || event.type === 'file_edited'
}

/**
 * 上传成功后 AppContext 会先塞一条本地系统消息「已上传文件「X」」做乐观反馈；
 * 服务端随后广播 file_uploaded，于是同一件事会出现两遍。真相以服务端事件为准，
 * 所以这里把被顶替掉的那条本地占位消息滤掉（只认 `local-` 前缀的本地条目，
 * 服务端真正落库的系统消息不受影响）。
 */
const LOCAL_UPLOAD_TEXT = /^已上传文件「(.+)」$/
const LOCAL_UPLOAD_WINDOW_MS = 5 * 60 * 1000

function supersededByUploadEvent(item: TimelineItem, uploads: FileUploadRef[]): boolean {
  if (item.kind !== 'message') return false
  const m = item.message
  if (m.kind !== 'system' || !m.id.startsWith('local-')) return false
  const match = LOCAL_UPLOAD_TEXT.exec(m.text)
  if (!match) return false
  const name = match[1]
  return uploads.some((u) => u.name === name && Math.abs(u.createdAt - m.createdAt) < LOCAL_UPLOAD_WINDOW_MS)
}

interface FileUploadRef {
  name: string
  createdAt: number
}

/*
 * ============================================================================
 * 主流四形态白名单（v3「IM 拟真」）
 * ============================================================================
 *
 * 群聊就是群聊。主流里**只允许**这四种行存在：
 *
 *   1. 人的消息        <ChatMessageBubble kind="user">
 *   2. agent 的消息    <ChatMessageBubble kind="agent">
 *   3. 文件消息        <FileMessage>  —— agent 产出与人上传共用同一形态
 *   4. 系统小字        居中一行灰字（谁加入了、谁终止了谁的任务）
 *
 * 全部退出主流的（去处是任务中心，审计一条不丢）：
 *   · 任务卡整张 —— 派单卡、工具 chip 轨迹、思考了 N 秒、耗时 / 模型元信息
 *   · 文件事件大卡（FileEventCard）—— 降级成文件消息或系统小字
 *   · 思考计秒指示 —— 换成 IM 的「正在输入…」
 *
 * 关键在于：**这一整层重组只发生在表现层。**
 * buildTimeline 仍然照旧产出任务分组，store、协议、事件流一个字节都没动 ——
 * 这里只是决定"一个任务在群里该长什么样"，答案是：
 * 它只该露出同事说的话和发的文件，过程收进抽屉。
 */

/** 主流里真正会被渲染成一条消息的那种 TimelineItem。任务不在其列——它在 buildRows 里已经被拆成文件消息与系统行。 */
type MessageItem = Extract<TimelineItem, { kind: 'message' }>

type Row =
  | { kind: 'day'; key: string; label: string }
  | { kind: 'item'; key: string; item: MessageItem; startsGroup: boolean; resolvedAgentMemberId?: string }
  | { kind: 'fileMsg'; key: string; msg: FileMsgEntry; startsGroup: boolean }
  | { kind: 'sysLine'; key: string; text: string }
  /** 「以下是新消息」分隔线 —— 进群那一刻定格，不随 mark_read 移动。 */
  | { kind: 'unread'; key: string }

/**
 * 一条文件消息的全部渲染材料。来源有三路，长相完全一样：
 *   · 任务产出（`file_output` 事件）
 *   · 人上传的**真消息**（`ChatMessage.file`，v4.1 起的新契约）
 *   · 人上传的旧事件（`file_uploaded`，只存在于历史回放里）
 * 只有中间那一路带 `messageId` —— 也只有它能被多选转发，因为另外两路
 * 在协议里根本没有消息 id 可选。
 */
interface FileMsgEntry {
  sortKey: number
  senderKey: string
  sender: FileMessageSender
  name: string
  relPath: string
  size: number
  downloadUrl: string
  version?: number
  /** 可选中 / 可转发的前提。 */
  messageId?: string
}

type Entry = { sortKey: number; msgId?: string } & (
  | { type: 'item'; item: MessageItem }
  | { type: 'fileMsg'; msg: FileMsgEntry }
  | { type: 'sysLine'; text: string }
)

/** 任务里"谁在干活"的身份，用来给它产出的文件署名。 */
export interface TaskIdentity {
  name: string
  avatarUrl: string
}

function baseNameOf(relPath: string): string {
  return relPath.split('/').pop() || relPath
}

/**
 * 把一个任务分组拆成它该在主流里留下的**唯一**痕迹：它产出的文件。
 *
 * 其余所有事件（butler_plan / tool_use / task_done / 耗时 / 模型…）在这里
 * 被**有意丢弃** —— 它们仍然完整地存在于 store 与任务中心里，只是不再进群。
 * 同事在群里发文件，不会顺带把自己的工时表也贴出来。
 */
function fileMessagesFromTask(
  task: Extract<TimelineItem, { kind: 'task' }>['task'],
  identity: TaskIdentity,
): FileMsgEntry[] {
  const out: FileMsgEntry[] = []
  const seen = new Set<string>()
  // TaskGroup（utils/timeline.ts，不归这次施工所有）没有直接暴露
  // agentMemberId，但派单卡事件（butler_plan）本来就带着「这单派给谁」，
  // 从这条任务自己的事件流里取，不用改 identityFor 这条 prop 链的形状。
  const plan = task.events.find((e) => e.type === 'butler_plan')
  const agentMemberId = plan?.type === 'butler_plan' ? plan.agentMemberId : undefined
  for (const event of task.events) {
    if (event.type === 'file_output') {
      if (seen.has(event.file.relPath)) continue
      seen.add(event.file.relPath)
      out.push({
        sortKey: event.createdAt,
        senderKey: `agent:${task.taskId}`,
        sender: { kind: 'agent', name: identity.name, avatarUrl: identity.avatarUrl, agentMemberId },
        name: event.file.name,
        relPath: event.file.relPath,
        size: event.file.size,
        downloadUrl: event.file.downloadUrl,
      })
    }
  }
  return out
}

function buildRows(
  items: TimelineItem[],
  events: AgentEvent[],
  identityFor: (taskId: string) => TaskIdentity,
  roomId: string | null,
  ownUserId: string | null,
  /** 「以下是新消息」插在这条消息前面。null = 本次进群没有未读。 */
  unreadAnchorId: string | null,
): Row[] {
  const fileEvents = events.filter(isRoomFileEvent)
  const uploads: FileUploadRef[] = fileEvents
    .filter((e): e is Extract<RoomFileEvent, { type: 'file_uploaded' }> => e.type === 'file_uploaded')
    .map((e) => ({ name: e.file.name, createdAt: e.createdAt }))

  const entries: Entry[] = []

  /*
   * taskId → 真正干活的那位同事的 agentMemberId。
   *
   * 实锤过的坑：agent 主流消息的 senderId **恒为**服务端的通用占位
   * AGENT_SENDER_ID（'agent'），不管说话的是哪位具体同事——senderName
   * 才是"这句话是谁说的"的可信字段（IM 语义快照，ChatMessageBubble.tsx
   * 顶注同一条纪律）。这意味着光凭消息本身，点头像永远打不开真正的
   * 档案（openColleagueProfile 传的是那个占位串，查无此 agent）。
   *
   * 但派单卡事件（butler_plan）早就记着「这个 taskId 派给了哪个
   * agentMemberId」——fileMessagesFromTask 一直在用它给任务产出的文件
   * 署名（见上面）。这里照抄同一份数据源，给主流里的 agent 消息也接上
   * 真实 id，取代不可用的 message.senderId，头像才能点开真正的档案。
   */
  const taskAgentMap = new Map<string, string | undefined>()
  for (const item of items) {
    if (item.kind !== 'task') continue
    const plan = item.task.events.find((e) => e.type === 'butler_plan')
    taskAgentMap.set(item.task.taskId, plan?.type === 'butler_plan' ? plan.agentMemberId : undefined)
  }

  for (const item of items) {
    if (supersededByUploadEvent(item, uploads)) continue
    if (item.kind === 'task') {
      // 任务本身不进群 —— 只有它发出来的文件进群。
      for (const msg of fileMessagesFromTask(item.task, identityFor(item.task.taskId))) {
        entries.push({ sortKey: msg.sortKey, type: 'fileMsg', msg })
      }
      // 被人终止的任务在群里留一行系统小字，因为那是**人做的动作**，
      // 群里其他人有权知道。失败与完成不留 —— 完成会有汇报消息，
      // 失败该找发起人，不该在群里刷屏。
      const cancelled = item.task.events.find((e) => e.type === 'task_cancelled')
      if (cancelled && cancelled.type === 'task_cancelled') {
        const who = identityFor(item.task.taskId).name
        entries.push({
          sortKey: cancelled.createdAt,
          type: 'sysLine',
          text: `${cancelled.cancelledBy ?? '有人'} 终止了 ${who} 的任务`,
        })
      }
      continue
    }

    /*
     * 撤回的消息留在原位，但换成一行居中的系统字（协议：recalledAt 置位、
     * 内容已被服务端清空）。历史回放与实时 message_recalled 走的是同一条路。
     */
    const m0 = item.message
    if (m0.kind !== 'system' && m0.recalledAt) {
      entries.push({
        sortKey: item.sortKey,
        msgId: m0.id,
        type: 'sysLine',
        text: recallSysLine(m0.senderId, m0.senderName, ownUserId),
      })
      continue
    }

    /*
     * 新契约：上传产生的是一条**带 file 载荷的真消息**（协议
     * `ChatMessage.file`），不再是一个旁路事件。它在群里就是一条文件消息，
     * 和 agent 产出的、和老的 file_uploaded 事件长得一模一样 ——
     * 用户不该看出这三路数据源的区别。
     *
     * `text` 被服务端设成了文件名（为了全文检索能白捡到文件消息），所以
     * 这里**不再另外渲染正文**：一条消息不该把文件名说两遍。
     */
    const fileOnMessage = item.message.file
    if (fileOnMessage && roomId) {
      entries.push({
        sortKey: item.sortKey,
        msgId: item.message.id,
        type: 'fileMsg',
        msg: {
          sortKey: item.sortKey,
          senderKey: `${item.message.kind}:${item.message.senderId}`,
          sender:
            item.message.kind === 'agent'
              ? {
                  kind: 'agent',
                  name: item.message.senderName,
                  // 管家发的文件没有档案可看（同上，管家不是可雇的同事），
                  // 这里保持 undefined 让头像退回不可点。
                  agentMemberId: item.message.senderId === AGENT_SENDER_ID ? undefined : item.message.senderId,
                }
              : { kind: 'user', name: item.message.senderName, userId: item.message.senderId },
          name: fileOnMessage.name,
          relPath: fileOnMessage.relPath,
          size: fileOnMessage.size,
          downloadUrl: roomFileDownloadUrl(roomId, fileOnMessage.relPath),
          messageId: item.message.id,
        },
      })
      continue
    }

    entries.push({ sortKey: item.sortKey, msgId: item.message.id, type: 'item', item })
  }

  for (const event of fileEvents) {
    if (event.type === 'file_uploaded') {
      // 人上传的文件 = 人发的文件消息，和 agent 发的长得一模一样。
      entries.push({
        sortKey: event.createdAt,
        type: 'fileMsg',
        msg: {
          sortKey: event.createdAt,
          senderKey: `user:${event.uploadedBy}`,
          sender: { kind: 'user', name: event.uploadedBy },
          name: event.file.name,
          relPath: event.file.relPath,
          size: event.file.size,
          downloadUrl: event.file.downloadUrl,
        },
      })
    } else {
      // 编辑不是"发了个新文件"，是对已有文件动了一下 —— 一行系统小字就够。
      entries.push({
        sortKey: event.createdAt,
        type: 'sysLine',
        text: `${event.editedBy} 编辑了 ${baseNameOf(event.relPath)}（v${event.version.version}）`,
      })
    }
  }

  entries.sort((a, b) => a.sortKey - b.sortKey)

  const rows: Row[] = []
  let lastDay: string | null = null
  let lastSenderKey: string | null = null
  let lastTs = 0
  let seq = 0
  let unreadDividerDone = false

  for (const entry of entries) {
    seq += 1
    const day = dayKey(entry.sortKey)
    if (day !== lastDay) {
      rows.push({ kind: 'day', key: `day-${day}`, label: formatDayLabel(entry.sortKey) })
      lastDay = day
      lastSenderKey = null
    }

    // 「以下是新消息」插在第一条未读的前面（日期分隔之后），且打断合并分组
    if (!unreadDividerDone && unreadAnchorId !== null && entry.msgId === unreadAnchorId) {
      rows.push({ kind: 'unread', key: 'unread-divider' })
      unreadDividerDone = true
      lastSenderKey = null
    }

    if (entry.type === 'sysLine') {
      rows.push({ kind: 'sysLine', key: `sys-${entry.sortKey}-${seq}`, text: entry.text })
      lastSenderKey = null
      lastTs = entry.sortKey
      continue
    }

    if (entry.type === 'fileMsg') {
      const startsGroup =
        entry.msg.senderKey !== lastSenderKey || entry.sortKey - lastTs > GROUP_GAP_MS
      rows.push({
        kind: 'fileMsg',
        key: `fm-${entry.msg.relPath}-${entry.sortKey}-${seq}`,
        msg: entry.msg,
        startsGroup,
      })
      lastSenderKey = entry.msg.senderKey
      lastTs = entry.sortKey
      continue
    }

    const m = entry.item.message
    // 系统消息自成一行，且会打断前后的合并分组
    const senderKey = m.kind === 'system' ? null : `${m.kind}:${m.senderId}`
    const startsGroup =
      senderKey === null || senderKey !== lastSenderKey || entry.sortKey - lastTs > GROUP_GAP_MS
    const resolvedAgentMemberId = m.kind === 'agent' && m.taskId ? taskAgentMap.get(m.taskId) : undefined
    rows.push({ kind: 'item', key: entry.item.key, item: entry.item, startsGroup, resolvedAgentMemberId })
    lastSenderKey = senderKey
    lastTs = entry.sortKey
  }

  return rows
}

interface TimelineProps {
  items: TimelineItem[]
  /**
   * 该房间的完整事件流。用来渲染没有 taskId 的房间级文件事件；
   * 带 taskId 的事件已经被 buildTimeline 收进任务分组里了。
   */
  events?: AgentEvent[]
  /**
   * 尾部的打字指示（v3「IM 拟真」）。
   *
   * v2 这里是"正在思考 / 正在处理"两档带计秒的状态指示 —— 那是**工作台**的说法。
   * v3 换成 IM 的经典形态「小林正在输入…」：同事在干活的时候，
   * 群里看到的就该和真人打字时一模一样。思考 / 处理的细分不再在主流区分
   * （同事栏里仍然看得到具体在做什么），因为在真的群聊里，
   * 你也不知道对面是在想还是在敲，你只知道**他在回你**。
   */
  typing?: { names: string[] } | null
  /** 用来给任务产出的文件署名：taskId → 这个任务是谁在干。 */
  identityFor?: (taskId: string) => TaskIdentity
  /** 当前房间 id —— 文件消息的下载地址要拼它。 */
  roomId?: string | null
  /** 多选转发（微信式）。不传 = 这条时间线不参与选择。 */
  selection?: TimelineSelection
  /**
   * v5.1 Liquid Glass 滚动边缘效果（DESIGN.md §15.2/§15.7）：滚动容器
   * scrollTop 越过一点点阈值就报一次，RoomView.tsx 拿它切
   * `.room-header-glass`。桌面玻璃化（变体 A）后两端页眉共用这条上报，
   * RoomView 现在无条件传它。
   */
  onScrollEdgeChange?: (scrolled: boolean) => void
  /**
   * W2：dm 房（Room.kind 'dm'）没有小柯、没有 agent——空态提示里那句
   * "需要派活时 @小柯" 对着一间私聊说不通，换一句纯 IM 的开场白。
   */
  isDm?: boolean
}

/**
 * 多选态的全部接口。状态住在 RoomView（操作条、目标群选择器都在那儿），
 * 这里只负责"画出复选框"和"把点击报回去"。
 */
export interface TimelineSelection {
  active: boolean
  selected: ReadonlySet<string>
  onToggle: (messageId: string) => void
  /** 右键菜单里的「多选」：进入多选态，并把这一条先勾上。 */
  onEnter: (messageId: string) => void
  /** 右键菜单里的「转发」：只转这一条，直接跳到选目标群那一步。 */
  onForwardOne: (messageId: string) => void
}

const NO_EVENTS: AgentEvent[] = []

/** 「小林正在输入…」/「小林、小云正在输入…」/「3 位同事正在输入…」 */
function typingLabel(names: string[]): string {
  if (names.length === 1) return `${names[0]}正在输入…`
  if (names.length === 2) return `${names[0]}、${names[1]}正在输入…`
  return `${names.length} 位同事正在输入…`
}

/*
 * ============================================================================
 * A6 · 定位跳转（可复用扩展点）
 * ============================================================================
 *
 * `locateMessage(roomId, messageId)` 是给**其他任何组件**调用的公共入口——
 * 引用条（A1 QuoteChip）、@提醒、这一轮的 SearchPanel 命中跳转，都应该只
 * 调这一个函数，不要各自去 querySelector 时间线 DOM 或者重新发明"滚过去
 * 高亮一下"这件事。
 *
 * 实现走全局事件（跟 TaskProcessPanel.tsx 的 openTaskProcess 同一个口味），
 * 不是 ref 转发：发起方（引用条挂在 ChatMessageBubble 里、搜索面板是
 * 兄弟组件）拿不到 Timeline 的组件树引用，事件总线让它们不需要关心
 * Timeline 挂在哪一层、甚至当前是不是就是这个房间。
 *
 * 目标不在**当前已加载的时间线窗口**内时（`room_history` 只给最近一页），
 * 不再直接认输——Wave B1 落地后这里会顺着 `actions.loadOlderMessages`
 * 逐页自动回溯（见下面 `locateWithBacktrack`，上限 `LOCATE_AUTOPAGE_LIMIT`
 * 页），每翻一页就重新找一次目标行；翻到上限还没找到，或服务端已经确认
 * 没有更早的了（`hasMoreHistory === false`），才退化成提示
 * 「更早的消息暂不支持定位」——不静默无视一次定位请求。
 */
export const LOCATE_MESSAGE_EVENT = 'crewmind:locate-message'

export function locateMessage(roomId: string, messageId: string): void {
  window.dispatchEvent(new CustomEvent(LOCATE_MESSAGE_EVENT, { detail: { roomId, messageId } }))
}

/*
 * ============================================================================
 * A1 · 引用回复的发起端（可复用扩展点，与 LOCATE_MESSAGE_EVENT 同一个口味）
 * ============================================================================
 *
 * 「回复」菜单项点下去之后，要把「引用哪一条」这件事告诉 Composer——两者
 * 隔着好几层组件（消息行在 Timeline 里，输入框在 RoomView 的兄弟节点），
 * 拿不到彼此的引用，所以跟 locateMessage 一样走全局事件，不是 prop 传递。
 * Composer 只在事件的 roomId 与自己当前房间一致时才响应。
 */
export const REPLY_TARGET_EVENT = 'crewmind:reply-target'

export interface ReplyTarget {
  messageId: string
  senderName: string
  digest: string
}

export function setReplyTarget(roomId: string, target: ReplyTarget): void {
  window.dispatchEvent(new CustomEvent(REPLY_TARGET_EVENT, { detail: { roomId, target } }))
}

/*
 * ============================================================================
 * Wave B · 编辑消息的发起端（跟上面 REPLY_TARGET_EVENT 一个模子）
 * ============================================================================
 * 「编辑」菜单项点下去之后，把「编辑哪一条、原文是什么」告诉 Composer——
 * 同样隔着组件树，同样走全局事件。Composer 收到后回填原文并进入编辑态，
 * 与引用态互斥（Composer 那边收到这个事件时会先清掉 replyTo，反之亦然）。
 */
export const EDIT_TARGET_EVENT = 'crewmind:edit-target'

export interface EditTarget {
  messageId: string
  text: string
}

export function setEditTarget(roomId: string, target: EditTarget): void {
  window.dispatchEvent(new CustomEvent(EDIT_TARGET_EVENT, { detail: { roomId, target } }))
}

/*
 * ============================================================================
 * 消息的右键菜单
 * ============================================================================
 *
 * 用户点名要的形态：**在消息上右键，且只有右键**。
 *
 * 中间试过 hover 出一枚浮动按钮，被否掉了 —— 浮动按钮无论放哪一个角，都会
 * 和该条消息的某个元信息（时间戳、任务章、气泡圆角）抢位置；而消息行 hover
 * 时多出一个控件，本身就是把界面搅浑的一种。右键菜单在指针那儿开，
 * 不占任何版面，也永远不跟版式打架。
 *
 * 可访问性照抄原生上下文菜单：打开即聚焦首项，↑↓ 移动（循环），
 * Enter/Space 执行，Esc 关闭并把焦点还回触发处，点外部关闭。
 */

/**
 * 一行的选择外壳：右键开菜单，多选态下行首出现复选框。
 *
 * 为什么把它做成外壳而不是塞进 ChatMessageBubble / FileMessage：那两个组件
 * 各自有自己的版式（自己的消息靠右、文件消息带头像列），而"能不能被选中"
 * 是**主流这一层**的事，不是某一种形态的事。外壳一套，三种行共用。
 */
function SelectableRow({
  messageId,
  copyText,
  taskId,
  recall,
  reply,
  edit,
  reactions,
  onReact,
  myUserId,
  selection,
  highlighted,
  children,
}: {
  /** 没有 id 的行（系统小字、老的文件事件）不可选，也不出菜单。 */
  messageId?: string
  /** 「复制」复制什么：文本消息是正文，文件 / 图片消息是文件名。 */
  copyText?: string
  /** agent 的任务汇报才有 —— 菜单里多一项「查看过程」。 */
  taskId?: string
  /**
   * 自己的消息才有 —— 菜单里多一项「撤回」，且只在 `until`（发出后
   * RECALL_WINDOW_MS）之前出现；菜单开着跨过期限时那一项就地消失。
   */
  recall?: { until: number; onRecall: () => void }
  /** A1：菜单里的「回复」——点了把这条设成 Composer 的引用目标（跨组件事件，见 setReplyTarget）。 */
  reply?: { onReply: () => void }
  /**
   * Wave B：自己的纯文本消息才有 —— 菜单里多一项「编辑」，且只在 `until`
   * （发出后 EDIT_WINDOW_MS）之前出现，窗口过期即从打开着的菜单里消失
   * （跟 recall 同一套 tick 机制）。点了把这条设成 Composer 的编辑目标
   * （跨组件事件，见 setEditTarget）。
   */
  edit?: { until: number; onEdit: () => void }
  /** A2：这条消息当下的表情回应聚合，喂给菜单顶部的快捷反应行判断"我点过没"。 */
  reactions?: MessageReactionGroup[]
  /** A2：菜单顶部快捷反应行点一下 = 发一次 react_message（服务端负责再点=取消/换一个=替换）。 */
  onReact?: (emoji: ReactionEmoji) => void
  /**
   * 「我点过没」的判定要知道自己是谁——不在这里另订阅一次 store
   * （一条时间线可能几百行，每行各订阅一次 context 是不必要的重渲染源，
   * 同 ChatMessageBubble.tsx `online` prop 旁的那条理由），由 Timeline 主
   * 组件算好了一份传下来。
   */
  myUserId?: string | null
  selection?: TimelineSelection
  /** A6：这一条刚被 locateMessage() 定位到——1.2s 的到达反馈，见 message.css `.tl-row-locate-hl`。 */
  highlighted?: boolean
  children: React.ReactNode
}): React.ReactElement {
  const [anchor, setAnchor] = useState<MenuAnchor | null>(null)
  const [copied, setCopied] = useState<string | null>(null)
  // 让「撤回」在窗口过期的那一秒从打开着的菜单里消失
  const [, setRecallTick] = useState(0)
  // 同上，给「编辑」的 EDIT_WINDOW_MS 窗口用（Wave B）
  const [, setEditTick] = useState(0)

  /*
   * 长按唤出（触屏）—— DESIGN.md 移动适配纪律：hover-only 的右键菜单在
   * 触屏上没有对应手势，得用长按补一份。500ms 是模仿系统菜单/iOS 的
   * 手感；移动超过 10px 就取消，防止"手指在滑时间线，恰好停留半秒"
   * 误触发菜单——那才是触屏上最常见的假阳性场景，不是真的长按。
   * 只认 pointerType === 'touch'：鼠标/触控板已经有原生右键，不需要
   * 再叠一层计时器逻辑。
   */
  const longPressTimer = useRef<number | null>(null)
  const longPressStart = useRef<{ x: number; y: number } | null>(null)
  const longPressMoved = useRef(false)

  const clearLongPress = useCallback(() => {
    if (longPressTimer.current !== null) {
      window.clearTimeout(longPressTimer.current)
      longPressTimer.current = null
    }
  }, [])

  useEffect(() => clearLongPress, [clearLongPress])

  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(null), 1600)
    return () => window.clearTimeout(timer)
  }, [copied])

  useEffect(() => {
    if (!anchor || !recall) return
    const remain = recall.until - Date.now()
    if (remain <= 0) return
    const timer = window.setTimeout(() => setRecallTick((n) => n + 1), remain + 50)
    return () => window.clearTimeout(timer)
  }, [anchor, recall])

  useEffect(() => {
    if (!anchor || !edit) return
    const remain = edit.until - Date.now()
    if (remain <= 0) return
    const timer = window.setTimeout(() => setEditTick((n) => n + 1), remain + 50)
    return () => window.clearTimeout(timer)
  }, [anchor, edit])

  if (!selection || !messageId) {
    return (
      <div className={`tl-row${highlighted ? ' tl-row-locate-hl' : ''}`} data-msg-id={messageId}>
        {children}
      </div>
    )
  }

  const checked = selection.selected.has(messageId)

  async function handleCopy(): Promise<void> {
    const value = copyText ?? ''
    if (!value) return
    try {
      await navigator.clipboard.writeText(value)
      setCopied('已复制')
    } catch {
      // 没有剪贴板权限（非安全上下文 / 用户拒绝）时说实话，不要假装成功
      setCopied('复制失败，请手动选中')
    }
  }

  const items: MenuItem[] = []
  // 转发卡没有可复制的正文（它的 text 是给老客户端的兜底串），
  // 那就干脆不出这一项 —— 一个点了没反应的菜单项比没有这一项更糟。
  if (copyText) {
    items.push({ key: 'copy', label: '复制', icon: <IconCopy size={14} />, onSelect: () => void handleCopy() })
  }
  // 「回复」紧跟在复制后面——引用回复是 IM 第一刚需，排在多选/转发之前。
  if (reply) {
    items.push({ key: 'reply', label: '回复', icon: <IconReplyInline size={14} />, onSelect: reply.onReply })
  }
  // 「编辑」跟在回复后面——同属"针对这条消息本身"的操作；只在 EDIT_WINDOW_MS 内出现，过期即消失。
  if (edit && Date.now() < edit.until) {
    items.push({ key: 'edit', label: '编辑', icon: <IconEditInline size={14} />, onSelect: edit.onEdit })
  }
  items.push(
    { key: 'select', label: '多选', icon: <IconCheckSquare size={14} />, onSelect: () => selection!.onEnter(messageId!) },
    { key: 'forward', label: '转发', icon: <IconForward size={14} />, onSelect: () => selection!.onForwardOne(messageId!) },
  )
  // 「撤回」只给自己的消息，且只在 RECALL_WINDOW_MS 内出现（过期即消失）
  if (recall && Date.now() < recall.until) {
    items.push({ key: 'recall', label: '撤回', icon: <IconRecallInline size={14} />, onSelect: recall.onRecall })
  }
  if (taskId) {
    items.push({
      key: 'process',
      label: '查看过程',
      icon: <IconTask size={14} />,
      onSelect: () => openTaskProcess(taskId),
    })
  }

  function closeMenu(): void {
    setAnchor(null)
  }

  /*
   * A2 快捷反应行——菜单顶部一排 REACTION_EMOJIS，点一下就发 react_message
   * 并顺手关掉菜单（跟标准菜单项手感一致：选中即关闭）。「我点过的」用
   * 描边高亮（--ring-ink），跟 MessageReactions.tsx 气泡下方的聚合胶囊
   * 用同一套视觉语言，两处一起看得出是同一件事。
   */
  const menuHeader = onReact ? (
    <div className="msg-reaction-picker" role="group" aria-label="表情回应">
      {REACTION_EMOJIS.map((emoji) => {
        const mine = !!myUserId && (reactions?.some((g) => g.emoji === emoji && g.userIds.includes(myUserId)) ?? false)
        return (
          <button
            key={emoji}
            type="button"
            className={`msg-reaction-picker-btn${mine ? ' msg-reaction-picker-btn-mine' : ''}`}
            aria-pressed={mine}
            title={emoji}
            onClick={() => {
              onReact(emoji)
              closeMenu()
            }}
          >
            {emoji}
          </button>
        )
      })}
    </div>
  ) : undefined

  return (
    <div
      className={`tl-row${selection.active ? ' tl-row-selectable' : ''}${checked ? ' tl-row-checked' : ''}${highlighted ? ' tl-row-locate-hl' : ''}`}
      data-msg-id={messageId}
      onContextMenu={(e) => {
        // 多选态下右键没有意义（该做的事都在底部操作条上），让系统菜单照常出来。
        if (selection.active) return
        e.preventDefault()
        setAnchor({ x: e.clientX, y: e.clientY })
      }}
      onPointerDown={(e) => {
        if (e.pointerType !== 'touch' || selection.active) return
        longPressStart.current = { x: e.clientX, y: e.clientY }
        longPressMoved.current = false
        clearLongPress()
        longPressTimer.current = window.setTimeout(() => {
          if (!longPressMoved.current && longPressStart.current) {
            setAnchor({ x: longPressStart.current.x, y: longPressStart.current.y })
          }
        }, 500)
      }}
      onPointerMove={(e) => {
        if (!longPressStart.current) return
        const dx = e.clientX - longPressStart.current.x
        const dy = e.clientY - longPressStart.current.y
        // 移动阈值跟 touchAction 的滚动手势区分开——手指在划时间线的过程中
        // 途经某一行不该被当成长按，10px 是常见触屏点击抖动的量级。
        if (Math.hypot(dx, dy) > 10) {
          longPressMoved.current = true
          clearLongPress()
        }
      }}
      onPointerUp={clearLongPress}
      onPointerCancel={clearLongPress}
    >
      {selection.active && (
        <button
          type="button"
          role="checkbox"
          aria-checked={checked}
          className={`tl-check${checked ? ' tl-check-on' : ''}`}
          onClick={() => selection.onToggle(messageId)}
          aria-label={checked ? '取消选择这条消息' : '选择这条消息'}
        />
      )}
      <div className="tl-row-body">{children}</div>
      {anchor && (
        <PortalMenu anchor={anchor} items={items} onClose={closeMenu} ariaLabel="消息操作" header={menuHeader} />
      )}
      {copied && <PortalToast text={copied} />}
    </div>
  )
}

/**
 * 「以下是新消息」的锚点：lastRead 之后第一条会出现在主流里的消息。
 * lastRead 为 null（从没读过）= 从第一条起全是新的（协议语义）。
 */
function computeUnreadAnchor(messages: ChatMessage[], lastRead: string | null): string | null {
  if (messages.length === 0) return null
  let start = 0
  if (lastRead !== null) {
    const idx = messages.findIndex((m) => m.id === lastRead)
    // 找不到 = 标记比本地历史窗口更老，全部当未读
    start = idx === -1 ? 0 : idx + 1
  }
  for (let i = start; i < messages.length; i++) {
    const m = messages[i]!
    if (m.id.startsWith('local-')) continue
    // 线程内的人类追加指令渲染在任务卡里，不在主流 —— 锚不上
    if (m.threadId && m.kind !== 'agent') continue
    return m.id
  }
  return null
}

/** mark_read 的节流间隔。 */
const MARK_READ_THROTTLE_MS = 1000

/** A8：滚动容器离底部多近还算"贴底"——贴底才随新内容自动吸底。 */
const STICK_BOTTOM_PX = 80

/** A6 定位超窗自动回溯的页数上限——翻这么多页还没找到就认输，不无限翻下去。 */
const LOCATE_AUTOPAGE_LIMIT = 5

export default function Timeline({
  items,
  events = NO_EVENTS,
  typing,
  identityFor,
  roomId = null,
  selection,
  onScrollEdgeChange,
  isDm = false,
}: TimelineProps): React.ReactElement {
  const scrollRef = useRef<HTMLDivElement>(null)
  const bottomSentinelRef = useRef<HTMLDivElement>(null)
  /** Wave B1 上翻加载：顶部哨兵，进视口即触发 actions.loadOlderMessages。 */
  const topSentinelRef = useRef<HTMLDivElement>(null)
  const theme = useResolvedTheme()
  const { state, actions } = useApp()
  const roomData = useRoomData(roomId)
  const tasks = useRoomTasks(roomId)
  const me = state.user

  /* ------------------------------------------------------------------
   * A9：拖文件到聊天区上传 —— 落区高亮，走既有的 actions.uploadFile 管道
   * （跟 FilesPanel.tsx 的拖拽实现同款：dragCounter 计数应对子元素
   * dragenter/dragleave 交替触发导致过早关闭高亮的经典坑；drop 后清空计数
   * 与高亮态；FileList 顺序上传，不并发——多个文件同时对同一个房间发送
   * multipart POST 互相抢跑没有意义，还会让局部失败的报告更难看懂）。
   * ------------------------------------------------------------------ */
  const [dragActive, setDragActive] = useState(false)
  const dragCounterRef = useRef(0)

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault()
  }, [])

  const handleDragEnter = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault()
      if (!roomId) return
      dragCounterRef.current += 1
      if (e.dataTransfer.types.includes('Files')) setDragActive(true)
    },
    [roomId],
  )

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1)
    if (dragCounterRef.current === 0) setDragActive(false)
  }, [])

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault()
      dragCounterRef.current = 0
      setDragActive(false)
      const files = e.dataTransfer.files
      if (!roomId || files.length === 0) return
      void (async () => {
        for (const file of Array.from(files)) {
          try {
            await actions.uploadFile(file)
          } catch {
            // 单个文件失败不阻断其余文件——上传失败走全局错误横幅那条路
            // （Composer.tsx 的文件选择上传是同一个吞法，见那边的注释）。
          }
        }
      })()
    },
    [roomId, actions],
  )

  /* ------------------------------------------------------------------
   * Wave B1 · 上翻加载历史：前插的滚动位置补偿
   * ------------------------------------------------------------------
   * 顶部哨兵 + IntersectionObserver 触发 loadOlderMessages 的那部分代码在
   * 本文件更靠下（挨着 A8 的 stickToBottomRef/evaluateBottomState——它们
   * 之间有联动，见那边注释），这里先把"前插不许跳视觉位置"这件事独立
   * 解决——两条 effect 都不关心是谁触发的前插（顶部哨兵还是 A6 定位回溯，
   * 两者都走同一个 actions.loadOlderMessages），只认 roomData 本身的信号。
   *
   * 方案（实测踩过坑，记录下来）：
   *   · 不是 CSS `overflow-anchor`——Chrome 默认打开，但跨浏览器不一致
   *     （Safari 对这条时间线的深层动态内容——日期分隔线/合并分组/图片
   *     高度变化——锚定常失效），实测在这个真实房间里会跳。
   *   · 最初的写法是"每次 roomData.messages 变化都记一份滚动快照，前插
   *     真正发生那一刻用**上一次**快照补偿"——这个"上一次"哪来的是坑：
   *     快照只在 messages **引用变化**时才更新，而用户在等结果的这段
   *     时间里只是纯滚动（scrollTop 变了，messages 没变），快照根本不会
   *     跟着刷新。等前插真的落地时，"上一次"快照其实是老早以前（比如
   *     房间刚进来、还在贴底）的陈旧位置，补偿量算出来的 scrollTop 直接
   *     甩到几屏之外——实测复现：一路滚到顶再触发翻页，结果补偿把视图
   *     怼回了底部附近。
   *   · 现在的写法：不再"被动等下一次 messages 变化时顺手刷新"，改成
   *     "请求真正发出的那一刻主动记一份快照"——`roomData.loadingOlder`
   *     从 false 变 true 正是这个时机（LOAD_OLDER_START 落地的瞬间，
   *     发请求前的最后一次同步机会，DOM 还没有任何未决变化，量出来的
   *     一定是当下真实位置），下面这条 effect 专门盯这个跳变。前插真正
   *     落地（最老消息 id 变了）时消费这份快照、用完即清，不会被后续
   *     无关的 messages 变化污染。
   * ------------------------------------------------------------------ */
  const pendingLoadAnchorRef = useRef<{ scrollHeight: number; scrollTop: number } | null>(null)
  const prevLoadingOlderRef = useRef(false)

  useLayoutEffect(() => {
    const el = scrollRef.current
    const loadingOlder = roomData.loadingOlder
    if (el && loadingOlder && !prevLoadingOlderRef.current) {
      pendingLoadAnchorRef.current = { scrollHeight: el.scrollHeight, scrollTop: el.scrollTop }
    }
    prevLoadingOlderRef.current = loadingOlder
  }, [roomData.loadingOlder])

  const lastOldestRef = useRef<{ roomId: string | null; oldestId: string | null }>({ roomId: null, oldestId: null })

  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const oldestId = roomId ? (roomData.messages.find((m) => !m.id.startsWith('local-'))?.id ?? null) : null
    const prev = lastOldestRef.current
    const anchor = pendingLoadAnchorRef.current
    // 换房间/切到还没有过历史的房间时 prev.oldestId 是 null 或 prev.roomId
    // 对不上——那不是"前插"，是"从头填充"，不该补偿（此刻内容本来就该
    // 从顶部起，补偿反而会把它顶飞）。没有 pending 快照说明这次
    // messages 变化不是上翻加载引起的（比如新消息到达底部），同样不补偿。
    if (anchor && prev.roomId === roomId && prev.oldestId !== null && oldestId !== null && oldestId !== prev.oldestId) {
      const heightDelta = el.scrollHeight - anchor.scrollHeight
      if (heightDelta > 0) el.scrollTop = anchor.scrollTop + heightDelta
      pendingLoadAnchorRef.current = null
    }
    lastOldestRef.current = { roomId, oldestId }
  }, [roomId, roomData.messages])

  /* ------------------------------------------------------------------
   * 进群定位未读：分隔线锚点在「进群 + 历史到达」那一刻定格（微信语义），
   * 之后的 mark_read 不移动它；切走再进才重算。
   * ------------------------------------------------------------------ */
  const lastRead = roomId ? state.lastReadAtJoin[roomId] : undefined
  const historyStamp = roomId ? (state.historyStamp[roomId] ?? 0) : 0
  const historyStampRef = useRef(historyStamp)
  historyStampRef.current = historyStamp
  const [unreadAnchorId, setUnreadAnchorId] = useState<string | null>(null)
  const anchorRef = useRef<{ roomId: string | null; decided: boolean; scrolled: boolean; entryStamp: number }>({
    roomId: null,
    decided: false,
    scrolled: false,
    entryStamp: 0,
  })

  useEffect(() => {
    if (anchorRef.current.roomId === roomId) return
    // entryStamp 记下进房那一刻已有的 room_history 次数：重进已缓存的房间时
    // historyLoaded/lastReadAtJoin 都还是上次的旧值，必须等到本次 join 换回
    // 的新帧（stamp 增长）才能定格锚点，否则分隔线会画在过期的读态上。
    anchorRef.current = { roomId, decided: false, scrolled: false, entryStamp: historyStampRef.current }
    setUnreadAnchorId(null)
  }, [roomId])

  useEffect(() => {
    const a = anchorRef.current
    if (a.roomId !== roomId || a.decided) return
    // 等本次 join 的 room_history：它同时带来完整消息与 lastReadMessageId。
    // 服务端没实现该字段时 lastRead 永远是 undefined —— 不出分隔线，照旧滚底。
    if (!roomId || lastRead === undefined || !roomData.historyLoaded) return
    if (historyStamp <= a.entryStamp) return
    a.decided = true
    setUnreadAnchorId(computeUnreadAnchor(roomData.messages, lastRead))
  }, [roomId, lastRead, roomData.historyLoaded, roomData.messages, historyStamp])

  const fallbackIdentity = useMemo<TaskIdentity>(
    () => ({ name: AGENT_SENDER_NAME, avatarUrl: butlerAvatarUrl(theme) }),
    [theme],
  )
  const resolveIdentity = identityFor ?? (() => fallbackIdentity)
  const rows = useMemo(
    () => buildRows(items, events, resolveIdentity, roomId, me?.id ?? null, unreadAnchorId),
    [items, events, resolveIdentity, roomId, me?.id, unreadAnchorId],
  )

  /* ------------------------------------------------------------------
   * A6：定位跳转的接收端。发起方调用 locateMessage()（本文件顶部导出），
   * 这里只在**当前房间**响应，滚到目标行 + 1.2s 高亮。目标不在当前已加载
   * 窗口内时（DOM 里还没有这一行）不直接认输——Wave B1：逐页调
   * `actions.loadOlderMessages` 向上回溯，每页到位后重新找一次，最多试
   * `LOCATE_AUTOPAGE_LIMIT` 页；服务端已确认没有更早的了
   * （hasMoreHistory === false）或试满上限还没找到，才退化成提示
   * 「更早的消息暂不支持定位」。
   * ------------------------------------------------------------------ */
  const [locateHighlightId, setLocateHighlightId] = useState<string | null>(null)
  const [locateToast, setLocateToast] = useState<string | null>(null)
  const locateHighlightTimerRef = useRef<number | null>(null)
  // 定位回溯要读"这一刻"的 hasMoreHistory 判断还要不要再翻——不能用组件
  // 渲染时闭包住的 state（那是发起定位那一刻的旧值），跟 AppContext 里
  // stateRef 同一个理由。
  const stateRef = useRef(state)
  stateRef.current = state

  const findRowEl = useCallback(
    (messageId: string): HTMLElement | null =>
      scrollRef.current?.querySelector<HTMLElement>(`[data-msg-id="${CSS.escape(messageId)}"]`) ?? null,
    [],
  )

  const highlightRow = useCallback((el: HTMLElement, messageId: string) => {
    el.scrollIntoView({ behavior: 'smooth', block: 'center' })
    if (locateHighlightTimerRef.current !== null) window.clearTimeout(locateHighlightTimerRef.current)
    setLocateHighlightId(messageId)
    locateHighlightTimerRef.current = window.setTimeout(() => {
      setLocateHighlightId(null)
      locateHighlightTimerRef.current = null
    }, 1200)
  }, [])

  /**
   * 前插到位后，目标行的 DOM 节点要等这次 state 更新走完渲染才会出现——
   * 不是 loadOlderMessages 的 promise 一 resolve 就立刻能查到。轮询而不是
   * 单次 rAF：React 什么时候把这次 commit 刷到 DOM 不是这里能精确掌握的
   * 时机，30ms 一次、最多试 10 次（300ms）足够覆盖正常的渲染延迟，又不会
   * 在真的没翻到目标时空等太久。
   */
  const waitForRowEl = useCallback(
    (messageId: string): Promise<HTMLElement | null> =>
      new Promise((resolve) => {
        let tries = 0
        const tick = (): void => {
          const el = findRowEl(messageId)
          if (el || tries >= 10) {
            resolve(el)
            return
          }
          tries += 1
          window.setTimeout(tick, 30)
        }
        tick()
      }),
    [findRowEl],
  )

  const locateWithBacktrack = useCallback(
    async (targetRoomId: string, messageId: string) => {
      const immediate = findRowEl(messageId)
      if (immediate) {
        highlightRow(immediate, messageId)
        return
      }
      for (let page = 0; page < LOCATE_AUTOPAGE_LIMIT; page++) {
        const room = stateRef.current.roomData[targetRoomId]
        if (!room || room.hasMoreHistory === false) break
        await actions.loadOlderMessages(targetRoomId)
        const el = await waitForRowEl(messageId)
        if (el) {
          highlightRow(el, messageId)
          return
        }
      }
      setLocateToast('更早的消息暂不支持定位')
    },
    [actions, findRowEl, highlightRow, waitForRowEl],
  )

  useEffect(() => {
    function onLocate(e: Event): void {
      const detail = (e as CustomEvent<{ roomId: string; messageId: string }>).detail
      if (!detail || detail.roomId !== roomId) return
      void locateWithBacktrack(detail.roomId, detail.messageId)
    }
    window.addEventListener(LOCATE_MESSAGE_EVENT, onLocate)
    return () => window.removeEventListener(LOCATE_MESSAGE_EVENT, onLocate)
  }, [roomId, locateWithBacktrack])

  useEffect(() => {
    if (!locateToast) return
    const timer = window.setTimeout(() => setLocateToast(null), 2400)
    return () => window.clearTimeout(timer)
  }, [locateToast])

  useEffect(() => {
    return () => {
      if (locateHighlightTimerRef.current !== null) window.clearTimeout(locateHighlightTimerRef.current)
    }
  }, [])

  /* 乐观发送队列：pending 气泡渲染在最尾（它们就是刚发的最新消息）。 */
  const pendings = useMemo(
    () => (roomId ? (state.pendingMessages[roomId] ?? []).filter((p) => !p.threadId) : []),
    [roomId, state.pendingMessages],
  )

  /*
   * 打字指示旁的一键终止：来源就是 useRoomTasks 本身在跑的任务，零新增状态。
   * 单任务直接给一枚停止钮；多任务并行时先给一枚展开钮，点开逐条停 ——
   * 「这条指示对应的」任务不该被一次点击笼统地全部终止掉。
   */
  const runningTasks = useMemo(() => tasks.filter((t) => t.status === 'running'), [tasks])

  /* 长任务时间感：打字指示旁的 mm:ss（起点 = 跑得最久的运行中任务）。 */
  const runningSince = useMemo(() => {
    let min: number | null = null
    for (const t of runningTasks) {
      if (min === null || t.createdAt < min) min = t.createdAt
    }
    return min
  }, [runningTasks])

  const [typingListOpen, setTypingListOpen] = useState(false)
  useEffect(() => {
    if (runningTasks.length <= 1) setTypingListOpen(false)
  }, [runningTasks.length])

  /* 只是本地"已点过"标记，同款用法见 ColleagueProfile：任务真状态来自
   * room_tasks 帧，一旦不再 running，按钮自己就从这里消失。 */
  const [cancelingTaskIds, setCancelingTaskIds] = useState<Set<string>>(() => new Set())
  const handleCancelRunning = useCallback(
    (taskId: string) => {
      actions.cancelTask(taskId)
      setCancelingTaskIds((prev) => new Set(prev).add(taskId))
    },
    [actions],
  )

  /* ------------------------------------------------------------------
   * v5.1 移动 Liquid Glass 滚动边缘效果（DESIGN.md §15.2）：顶栏未滚动时
   * 透明，滚动一点点就现玻璃——跟 RoomList.tsx 收缩大标题用的是同一种
   * 简单 scrollTop 阈值写法（不是 IntersectionObserver），全站两处滚动
   * 边缘效果保持同一个实现口味。阈值给 4px 而不是 0，躲开触控惯性回弹
   * 在 scrollTop=0 附近的抖动。
   * ------------------------------------------------------------------ */
  const edgeScrolledRef = useRef(false)
  const reportScrollEdge = useCallback(() => {
    const el = scrollRef.current
    if (!el || !onScrollEdgeChange) return
    const scrolled = el.scrollTop > 4
    if (scrolled !== edgeScrolledRef.current) {
      edgeScrolledRef.current = scrolled
      onScrollEdgeChange(scrolled)
    }
  }, [onScrollEdgeChange])

  /* ------------------------------------------------------------------
   * A8：回到底部悬浮按钮 —— 「贴底才吸底，滚开就只计数」。
   *
   * 这条效果链在这轮之前是缺失的：旧逻辑不管用户滚到哪儿，每来一条新行
   * 就把 scrollTop 怼到底（见下面那条效果原来的样子）——这对"正在往上翻
   * 旧消息"的人是灾难体验，也让"新消息计数"这件事从设计上不可能成立
   * （你压根不会停在离底部远处）。现在改成：贴底（STICK_BOTTOM_PX 内）
   * 时新内容来了照样吸底，这是聊天区默认体感；一旦手动滚开，新内容不再
   * 拽你回去，改成在 FAB 上计数，滚开一整屏（clientHeight）才现出按钮。
   * ------------------------------------------------------------------ */
  const stickToBottomRef = useRef(true)
  const [awayFromBottom, setAwayFromBottom] = useState(false)
  const [newMessageCount, setNewMessageCount] = useState(0)
  const lastSeenNewestIdRef = useRef<string | null>(null)
  const prevPendingsLenRef = useRef(0)

  const evaluateBottomState = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight
    const stuck = distance < STICK_BOTTOM_PX
    stickToBottomRef.current = stuck
    // FAB 出现的阈值比"贴底"宽松得多——滚离一整屏才出现，躲开消息稍微
    // 长一点、容器还没铺满一屏时的误触发（对齐 A8 规格「滚离底部一屏」）。
    const away = distance > el.clientHeight
    setAwayFromBottom(away)
    if (stuck) setNewMessageCount(0)
  }, [])

  const scrollToBottom = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    el.scrollTop = el.scrollHeight
    stickToBottomRef.current = true
    setAwayFromBottom(false)
    setNewMessageCount(0)
    // mark_read 不在这里另起一路：滚到底后底部哨兵重新进入视口，
    // 下面已有的 IntersectionObserver 会按原来的节流规则自然报出去。
  }, [])

  /** 每次真实滚动（用户拖动 / 触屏惯性）都要同时喂玻璃边缘效果和贴底判定。 */
  const handleScroll = useCallback(() => {
    reportScrollEdge()
    evaluateBottomState()
  }, [reportScrollEdge, evaluateBottomState])

  /*
   * Wave B1 上翻加载的触发器：顶部哨兵进视口就喊一声
   * actions.loadOlderMessages（防抖/终止条件的权威判定在 AppContext 那侧
   * 用它自己的 stateRef，见那边实现旁的注释；这里的 hasMoreHistory /
   * loadingOlder 只是"值不值得喊一声"的本地判断，读的是本组件已经订阅着
   * 的 roomData，不是另一套判定）。
   *
   * 触发这一刻先同步校正一次 stickToBottomRef（联调实测踩过的坑，记录
   * 下来别再犯）：最初的写法是在这里直接把 stickToBottomRef 摁成
   * false，再等 loadOlderMessages 的 promise 收尾后调一次
   * evaluateBottomState() "兜底校正"——结果那次收尾读到的是**前插提交
   * 前**的 scrollTop/scrollHeight（React 把 dispatch 之后的重渲染/
   * useLayoutEffect 补偿排到了这个 promise 继续执行之后才跑，一个真实的
   * 提交时序坑，不是巧合），量出来的"离底距离"是提交前的旧值，一旦误判
   * 成"贴底"就把 stickToBottomRef 错误地翻回 true——下面 A8 那条"贴底
   * 才吸底"的效果在紧跟着的那次提交里读到这个错误的 true，把刚补偿好的
   * scrollTop 直接怼回底部，前插等于白做。
   *
   * 现在的写法：不摁死、不等收尾校正，只在触发这一刻（发请求之前，DOM
   * 还没有任何未决变化，量出来的一定是真实位置）同步调一次
   * evaluateBottomState()。这一刻的距离就是"用户为了翻到这一页往上滚了
   * 多远"——已经在顶附近才会触发，量出来天然是"离底很远"，不需要额外
   * 摁死；短对话「一进房顶哨兵就已经在视口里、其实还贴着底」这种边界
   * 情况也量得准（distance 本来就小，不会被误伤）。
   */
  const triggerLoadOlder = useCallback(() => {
    // historyLoaded 这道门槛的权威判定在 AppContext 的 loadOlderMessages
    // 里（同一份 stateRef，见那边注释——顶部哨兵在首屏历史还没落地时就
    // 可能已经"在视口里"，真去翻页会撞上随后 WS room_history 帧整体替换
    // messages 那一下，行数跳变会被 A8"贴底就跟随"误判成真的到底了）。
    // 这里重复判一次纯粹是为了不做多余功：门槛不过就不用往下调
    // evaluateBottomState()、不用发这次调用。
    if (!roomId || !roomData.historyLoaded || !roomData.hasMoreHistory || roomData.loadingOlder) return
    evaluateBottomState()
    void actions.loadOlderMessages(roomId)
  }, [roomId, roomData.historyLoaded, roomData.hasMoreHistory, roomData.loadingOlder, actions, evaluateBottomState])

  useEffect(() => {
    if (!roomId) return
    const el = scrollRef.current
    const sentinel = topSentinelRef.current
    if (!el || !sentinel || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) triggerLoadOlder()
      },
      // 提前一点点触发（哨兵进视口前 160px），不用非等用户已经看见顶再补，
      // 减少"翻到顶还得再等一次网络"的空窗。
      { root: el, rootMargin: '160px 0px 0px 0px' },
    )
    io.observe(sentinel)
    return () => io.disconnect()
  }, [roomId, triggerLoadOlder])

  useEffect(() => {
    // 换房间时旧房间的滚动态 / 计数都不该带过来——新房间先当"贴底"，
    // 下面滚到底的效果紧接着会用真实 scrollTop 校正一次。
    edgeScrolledRef.current = false
    onScrollEdgeChange?.(false)
    stickToBottomRef.current = true
    setAwayFromBottom(false)
    setNewMessageCount(0)
    lastSeenNewestIdRef.current = null
    prevPendingsLenRef.current = 0
  }, [roomId, onScrollEdgeChange])

  /* ------------------------------------------------------------------
   * 滚动：进群且有未读 → 定位到「以下是新消息」；自己刚发的消息 → 强制
   * 吸底（发了消息还得自己动手滚下去看，说不过去）；其余只在贴底时跟随。
   * ------------------------------------------------------------------ */
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const a = anchorRef.current
    if (a.roomId === roomId && a.decided && unreadAnchorId !== null && !a.scrolled) {
      const divider = el.querySelector<HTMLElement>('[data-unread-divider]')
      if (divider) {
        a.scrolled = true
        const elRect = el.getBoundingClientRect()
        const dRect = divider.getBoundingClientRect()
        el.scrollTop += dRect.top - elRect.top - 72
        return
      }
    }
    const sentOwnMessage = pendings.length > prevPendingsLenRef.current
    prevPendingsLenRef.current = pendings.length
    if (stickToBottomRef.current || sentOwnMessage) {
      el.scrollTop = el.scrollHeight
      stickToBottomRef.current = true
    }
    evaluateBottomState()
    reportScrollEdge()
  }, [rows.length, typing?.names.length, pendings.length, unreadAnchorId, roomId, reportScrollEdge, evaluateBottomState])

  /* ------------------------------------------------------------------
   * 已读上报：active 房间 + 页面可见 + 最新消息进入视口 → 节流 mark_read。
   * 视口判定用滚动容器底部的哨兵元素（最新消息可见 ⇔ 已滚到底）。
   * 切房（组件对该房间的最后一刻）与失焦恢复时补发。
   * ------------------------------------------------------------------ */
  const newestId = useMemo(() => {
    for (let i = roomData.messages.length - 1; i >= 0; i--) {
      const m = roomData.messages[i]!
      if (!m.id.startsWith('local-')) return m.id
    }
    return null
  }, [roomData.messages])

  // A8：新消息到达时——贴底则忽略（上面的滚动效果会自己吸底），滚开了才
  // 计数。lastSeenNewestIdRef 为 null（刚进这个房间）时的第一条不算"新
  // 到达"——那是历史里本来就有的最后一条，不是进房之后才来的。
  useEffect(() => {
    if (!newestId) return
    if (lastSeenNewestIdRef.current === null) {
      lastSeenNewestIdRef.current = newestId
      return
    }
    if (lastSeenNewestIdRef.current === newestId) return
    lastSeenNewestIdRef.current = newestId
    if (!stickToBottomRef.current) setNewMessageCount((n) => n + 1)
  }, [newestId])

  const readReportRef = useRef({
    bottomVisible: false,
    lastSentId: null as string | null,
    lastSentAt: 0,
    timer: null as number | null,
    /**
     * 最近一次满足"可上报"条件的 (roomId, id)。切房补发只认这一对 ——
     * 换房时渲染先于 cleanup，裸的 newest ref 那一刻已经指向新房间的
     * 消息了，直接用会把旧房间和新房间的 id 配错对。
     */
    candidate: null as { roomId: string; id: string } | null,
  })
  const newestRef = useRef<{ roomId: string | null; id: string | null }>({ roomId: null, id: null })
  newestRef.current = { roomId, id: newestId }

  const maybeReportRead = useCallback(() => {
    if (!roomId) return
    const r = readReportRef.current
    // 只认当前房间的 newest（渲染与回调之间可能已经换房）
    const id = newestRef.current.roomId === roomId ? newestRef.current.id : null
    if (!id || !r.bottomVisible || document.hidden) return
    if (r.lastSentId === id) return
    r.candidate = { roomId, id }
    const now = Date.now()
    const fire = (): void => {
      const cur = readReportRef.current
      const c = cur.candidate
      if (!c || c.roomId !== roomId || cur.lastSentId === c.id) return
      cur.lastSentId = c.id
      cur.lastSentAt = Date.now()
      actions.markRead(c.roomId, c.id)
    }
    if (now - r.lastSentAt >= MARK_READ_THROTTLE_MS) {
      fire()
    } else if (r.timer === null) {
      r.timer = window.setTimeout(() => {
        readReportRef.current.timer = null
        // 定时器醒来时重查条件（可能已切房 / 失焦）
        if (readReportRef.current.bottomVisible && !document.hidden) fire()
      }, MARK_READ_THROTTLE_MS - (now - r.lastSentAt))
    }
  }, [roomId, actions])

  useEffect(() => {
    // 换房间：上报状态清零（上一个房间的收尾在下面 cleanup 里做）
    readReportRef.current.bottomVisible = false
    readReportRef.current.lastSentId = null
    readReportRef.current.candidate = null
    const el = scrollRef.current
    const sentinel = bottomSentinelRef.current
    if (!el || !sentinel || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver(
      (entries) => {
        readReportRef.current.bottomVisible = entries[0]?.isIntersecting ?? false
        maybeReportRead()
      },
      // 哨兵只有 1px 高、贴在滚动内容的最末端 —— 分数像素下"刚好滚到底"
      // 可能被判成差半像素不相交，给底沿留 24px 余量兜住这个边界。
      { root: el, rootMargin: '0px 0px 24px 0px' },
    )
    io.observe(sentinel)
    const onVisibility = (): void => {
      if (!document.hidden) maybeReportRead()
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      io.disconnect()
      document.removeEventListener('visibilitychange', onVisibility)
      const r = readReportRef.current
      if (r.timer !== null) {
        window.clearTimeout(r.timer)
        r.timer = null
      }
      // 切房补发：离开前把这个房间里已经看到的最新一条报出去（绕过节流）。
      // candidate 是 (roomId, id) 成对记录的，换房后的渲染不会污染它。
      const c = r.candidate
      if (c && c.roomId === roomId && r.lastSentId !== c.id) {
        actions.markRead(c.roomId, c.id)
      }
      r.candidate = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId, maybeReportRead])

  // 新消息到达且正停在底部 → 随看随报
  useEffect(() => {
    maybeReportRead()
  }, [newestId, maybeReportRead])

  return (
    /*
     * `.timeline-shell` 是 A9 这一轮加的外层非滚动壳（不带 overflow）——
     * 修一个连带发现的既存 bug：`.timeline` 自己既是滚动容器又是
     * position:relative 的定位祖先，CSS 规范里"可滚动溢出区域"会把它内部
     * 定位后代的盒子也算进去（哪怕是 position:absolute），结果 A8 的回到
     * 底部 FAB、A6 的定位提示、这一轮新加的拖拽落区高亮，全都会在滚动到
     * 半路时被拖着一起飘走（实测：scrollTop 一旦大于 0，FAB 的
     * getBoundingClientRect().top 直接飞到视口外）。`.tl-scroll-bottom-fab`
     * 头顶那句"贴着滚动容器本身，不随内容滚走"是原作者的**意图**，不是
     * 实际发生的事。修法是把这几个悬浮层挪到滚动容器外面一层——外层壳
     * 不滚动，它的子孙定位元素就不再被计入内层的可滚动溢出区域。
     */
    <div className="timeline-shell">
      <div
        className="timeline"
        ref={scrollRef}
        onScroll={handleScroll}
        onDragOver={handleDragOver}
        onDragEnter={handleDragEnter}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        <div className="timeline-column">
          {/*
            Wave B1 上翻加载：顶部哨兵（不可见，进视口即触发翻页）+ 提示行。
            两条提示互斥：翻页请求进行中显示「正在加载」；服务端已经确认
            没有更早的了（hasMoreHistory === false）且这个房间确实有过
            消息（rows.length > 0——刚进一个空群没必要说"到最早了"）时显示
            「已经到最早的消息了」且此后不再触发新请求（哨兵还在但
            actions.loadOlderMessages 内部的 hasMoreHistory 检查会挡住）。
          */}
          {roomId && (
            <>
              <div ref={topSentinelRef} className="timeline-top-sentinel" aria-hidden />
              {roomData.loadingOlder && (
                <div className="timeline-history-hint" role="status" aria-live="polite">
                  正在加载更早的消息…
                </div>
              )}
              {!roomData.loadingOlder && roomData.hasMoreHistory === false && rows.length > 0 && (
                <div className="timeline-history-hint timeline-history-hint-end">已经到最早的消息了</div>
              )}
            </>
          )}

          {rows.length === 0 && (
            <div className="timeline-empty">
              <img {...artProps('emptyNewRoom', theme, 'timeline-empty-plate')} alt="" />
              <h2 className="timeline-empty-title">{isDm ? '还没有聊天记录' : '这个群还没有消息'}</h2>
              <p className="timeline-empty-body">
                {isDm ? (
                  '发一条消息开始吧。'
                ) : (
                  <>
                    发一条消息开始。需要派活时 <code>@{AGENT_SENDER_NAME}</code>，由它选人选模型。
                  </>
                )}
              </p>
            </div>
          )}
  
          {rows.map((row) => {
            if (row.kind === 'day') {
              return (
                <div className="timeline-day" key={row.key}>
                  <span className="timeline-day-label">{row.label}</span>
                </div>
              )
            }
            if (row.kind === 'sysLine') {
              // 形态之四：居中一行灰字。不占视觉重量，但事情说清楚了。
              return (
                <div className="timeline-sysline" key={row.key}>
                  {row.text}
                </div>
              )
            }
            if (row.kind === 'unread') {
              // 「以下是新消息」—— 与日期分隔线区分：不用胶囊，用两侧实线 + 墨色小字
              return (
                <div className="timeline-unread" data-unread-divider key={row.key}>
                  <span className="timeline-unread-label">以下是新消息</span>
                </div>
              )
            }
            if (row.kind === 'fileMsg') {
              const fmSender = row.msg.sender
              const fmOwn = !!me && fmSender.kind === 'user' && fmSender.userId === me.id
              return (
                <SelectableRow
                  key={row.key}
                  messageId={row.msg.messageId}
                  copyText={row.msg.name}
                  recall={
                    fmOwn && row.msg.messageId && roomId
                      ? {
                          until: row.msg.sortKey + RECALL_WINDOW_MS,
                          onRecall: () => actions.recallMessage(roomId, row.msg.messageId!),
                        }
                      : undefined
                  }
                  reply={
                    row.msg.messageId && roomId
                      ? {
                          onReply: () =>
                            setReplyTarget(roomId, {
                              messageId: row.msg.messageId!,
                              senderName: fmSender.name,
                              digest: `[文件] ${row.msg.name}`,
                            }),
                        }
                      : undefined
                  }
                  selection={selection}
                  highlighted={!!row.msg.messageId && row.msg.messageId === locateHighlightId}
                >
                  <FileMessage
                    sender={row.msg.sender}
                    name={row.msg.name}
                    relPath={row.msg.relPath}
                    size={row.msg.size}
                    downloadUrl={row.msg.downloadUrl}
                    createdAt={row.msg.sortKey}
                    version={row.msg.version}
                    startsGroup={row.startsGroup}
                    // 头像轻量资料卡要的在线状态——算好传下去，不让 FileMessage
                    // 自己再订阅一次 store（跟下面 ChatMessageBubble 的 online
                    // 同一条理由）。
                    online={
                      fmSender.kind === 'user' && fmSender.userId
                        ? roomData.presence.some((u) => u.id === fmSender.userId)
                        : undefined
                    }
                  />
                </SelectableRow>
              )
            }
            // 系统消息不可选（转发别人的"某某加入了群聊"没有意义），
            // 本地占位消息也不可选（它没有服务端 id，转发接口会 400）。
            const m = row.item.message
            const selectableId = m.kind === 'system' || m.id.startsWith('local-') ? undefined : m.id
            // @我 的消息给一个淡淡的高亮底 —— 提示，不是警报（Wave B 双轨判定，
            // 见 notifications.ts messageMentionsUser：新消息信 message.mentions，
            // 老消息退回子串匹配）
            const mentionsMe =
              !!me && m.kind !== 'system' && m.senderId !== me.id && !m.forward && messageMentionsUser(m, me.id, me.name)
            const ownRecallable = !!me && m.kind === 'user' && m.senderId === me.id && !!selectableId
            // Wave B：编辑只给自己的纯文本消息（非转发；文件消息在 fileMsg
            // 分支已经分流出去，走不到这里），且要在 EDIT_WINDOW_MS 内。
            const ownEditable = !!me && m.kind === 'user' && m.senderId === me.id && !m.forward && !!selectableId
            return (
              <SelectableRow
                key={row.key}
                messageId={selectableId}
                // 转发卡没有可复制的"正文"（text 是给老客户端的兜底串），复制它没意义
                copyText={m.forward ? undefined : m.text}
                taskId={m.kind === 'agent' ? m.taskId : undefined}
                recall={
                  ownRecallable && roomId
                    ? { until: m.createdAt + RECALL_WINDOW_MS, onRecall: () => actions.recallMessage(roomId, m.id) }
                    : undefined
                }
                reply={
                  selectableId && roomId
                    ? { onReply: () => setReplyTarget(roomId, { messageId: selectableId, senderName: m.senderName, digest: replyDigest(m) }) }
                    : undefined
                }
                edit={
                  ownEditable && roomId
                    ? { until: m.createdAt + EDIT_WINDOW_MS, onEdit: () => setEditTarget(roomId, { messageId: m.id, text: m.text }) }
                    : undefined
                }
                reactions={m.kind === 'system' ? undefined : m.reactions}
                onReact={selectableId && roomId ? (emoji) => actions.reactMessage(roomId, selectableId, emoji) : undefined}
                myUserId={me?.id ?? null}
                selection={selection}
                highlighted={!!selectableId && selectableId === locateHighlightId}
              >
                <ChatMessageBubble
                  message={m}
                  startsGroup={row.startsGroup}
                  isMentioned={mentionsMe}
                  online={m.kind === 'user' ? roomData.presence.some((u) => u.id === m.senderId) : undefined}
                  resolvedAgentMemberId={row.resolvedAgentMemberId}
                />
              </SelectableRow>
            )
          })}
  
          {/*
            乐观发送的 pending 气泡：刚发出去、还没等到回执的消息。
            收到带同一 clientMsgId 的 message 帧后从这里出列，绝不显示两条。
          */}
          {me &&
            pendings.map((p) => (
              <div className="tl-row" key={`pending-${p.clientMsgId}`}>
                <ChatMessageBubble
                  message={{
                    id: `pending-${p.clientMsgId}`,
                    roomId: p.roomId,
                    kind: 'user',
                    senderId: me.id,
                    senderName: me.name,
                    text: p.text,
                    createdAt: p.createdAt,
                    // A1：pending 气泡也带一份本地引用条，不等回执才出现——
                    // 发出去那一刻用户就该看到自己在回什么（PendingMessage.replyTo
                    // 旁的注释：这是展示用的本地版本，权威快照仍由服务端回执带来）。
                    replyTo: p.replyTo,
                  }}
                  startsGroup
                  pending={{ status: p.status, onRetry: () => actions.retryPending(p.clientMsgId) }}
                />
              </div>
            ))}
  
          {/*
            打字指示 —— 活人感的关键一招。
            头像位留空 + 一个气泡里三点脉动，和真人打字时一模一样。
          */}
          {typing && typing.names.length > 0 && (
            <div className="timeline-typing-wrap">
              <div className="timeline-typing" role="status">
                <span className="timeline-typing-bubble" aria-hidden>
                  <TypingPixelGrid />
                </span>
                <span className="timeline-typing-label">{typingLabel(typing.names)}</span>
                {/* 长任务的时间感：mm:ss 每秒只更新这一个小组件，不牵动整条时间线 */}
                {runningSince !== null && <ElapsedClock since={runningSince} className="timeline-typing-clock" />}
                {/* 单任务：直接停；多任务并行：先展开，逐条停——不许一键连坐 */}
                {runningTasks.length === 1 && (
                  <button
                    type="button"
                    className="timeline-typing-stop"
                    onClick={() => handleCancelRunning(runningTasks[0]!.taskId)}
                    disabled={cancelingTaskIds.has(runningTasks[0]!.taskId)}
                    title="终止任务"
                    aria-label="终止任务"
                  >
                    <IconStopInline />
                  </button>
                )}
                {runningTasks.length > 1 && (
                  <button
                    type="button"
                    className={`timeline-typing-stop${typingListOpen ? ' timeline-typing-stop-active' : ''}`}
                    onClick={() => setTypingListOpen((v) => !v)}
                    title="查看正在运行的任务并终止"
                    aria-label="查看正在运行的任务并终止"
                    aria-expanded={typingListOpen}
                  >
                    <IconStopInline />
                  </button>
                )}
              </div>
              {runningTasks.length > 1 && typingListOpen && (
                <ul className="timeline-typing-list" aria-label="正在运行的任务">
                  {runningTasks.map((t) => (
                    <li className="timeline-typing-list-row" key={t.taskId}>
                      <span className="timeline-typing-list-name" title={t.agentName ?? undefined}>
                        {t.agentName ?? AGENT_SENDER_NAME}
                      </span>
                      <span className="timeline-typing-list-prompt" title={t.prompt}>
                        {t.prompt}
                      </span>
                      <button
                        type="button"
                        className="timeline-typing-stop"
                        onClick={() => handleCancelRunning(t.taskId)}
                        disabled={cancelingTaskIds.has(t.taskId)}
                        title="终止任务"
                        aria-label={`终止 ${t.agentName ?? AGENT_SENDER_NAME} 的任务`}
                      >
                        <IconStopInline />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
  
          {/* 底部哨兵：它可见 ⇔ 最新消息在视口里 —— 已读上报的判据 */}
          <div ref={bottomSentinelRef} className="timeline-bottom-sentinel" aria-hidden />
        </div>
      </div>

      {/*
        A8：回到底部 FAB —— 滚离底部一屏才出现（evaluateBottomState），
        贴着 `.timeline-shell` 这层不滚动的外壳定位（原来贴 `.timeline`
        本身，会被"可滚动溢出区域"规则拖着一起滚走，见本文件 return 顶部
        那条长注释）——按钮才真的"浮在"内容之上，不跟着滚走。
      */}
      {awayFromBottom && (
        <button
          type="button"
          className="tl-scroll-bottom-fab"
          onClick={scrollToBottom}
          aria-label={newMessageCount > 0 ? `回到底部，${newMessageCount} 条新消息` : '回到底部'}
        >
          <IconArrowDownInline size={16} />
          {newMessageCount > 0 && (
            <span className="tl-scroll-bottom-badge" aria-hidden>
              {newMessageCount > 99 ? '99+' : newMessageCount}
            </span>
          )}
        </button>
      )}

      {/* A6：目标消息不在已加载窗口内时的提示——不静默无视一次定位请求。 */}
      {locateToast && <PortalToast text={locateToast} />}

      {/*
        A9 拖拽上传落区：拖着文件进入这整片时间线区域时高亮，松手即走
        actions.uploadFile 管道（跟 FilesPanel.tsx 同款实现，见上面
        handleDrop 的注释）。挂在 `.timeline-shell` 这层不滚动的外壳里，
        铺满整个滚动容器而不随内容滚走（同上 FAB 那条注释的理由）。
      */}
      {dragActive && (
        <div className="tl-dropzone-overlay" aria-hidden>
          <div className="tl-dropzone-badge">
            <IconDownload size={22} />
            <span>松开发送到这个{isDm ? '聊天' : '群'}</span>
          </div>
        </div>
      )}
    </div>
  )
}
