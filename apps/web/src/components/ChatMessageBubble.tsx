import React from 'react'
import type { ChatMessage } from '@shared/protocol'
import { AGENT_SENDER_ID, AGENT_SENDER_NAME } from '@shared/protocol'
import { useApp } from '../store/AppContext'
import { formatTime } from '../utils/format'
import { avatarUrlForId, butlerAvatarUrl } from '../avatars'
import { useResolvedTheme } from '../theme'
import { openTaskProcess } from './TaskProcessPanel'
import { openColleagueProfile } from './ColleagueRail'
import { IconLightCheck, IconTask } from './Icons'
import ForwardCard from './ForwardCard'
import UserAvatar from './UserAvatar'
import QuoteChip from './QuoteChip'
import MessageReactions from './MessageReactions'

interface ChatMessageBubbleProps {
  message: ChatMessage
  /**
   * 这条是一组连续同发送者消息里的第一条吗？false 时只渲染正文，
   * 头像与名字由该组的首条承担（Timeline 负责判断）。
   */
  startsGroup?: boolean
  /**
   * 乐观发送的状态标记（只出现在自己的 pending 气泡上）：
   * sending = 气泡淡态 + 极小的脉动点；failed = 红色感叹标记，点它重试。
   * 是气泡的附属小记号，不是第五种主流形态。
   */
  pending?: { status: 'sending' | 'failed'; onRetry: () => void }
  /**
   * @我 的消息高亮标记 —— 在气泡上显示淡色背景（只在气泡，不在整行）。
   */
  isMentioned?: boolean
  /**
   * 发送者当下在不在线——只对「别人的人类消息」有意义，点头像弹出的轻量
   * 资料卡要用。由 Timeline.tsx 从它已经订阅的 roomData.presence 算好传
   * 下来，这里不再自己订阅一次 store（一条时间线可能有几百行，每行各订
   * 阅一次 context 是不必要的重渲染源）。
   */
  online?: boolean
  /**
   * agent 消息头像点开档案的真正落点——不能信 message.senderId（服务端
   * 主流消息恒用通用占位 AGENT_SENDER_ID，不管具体是哪位同事说的话，
   * 见下面 isButler 判定旁的长注释）。Timeline.tsx 从这条消息所属任务
   * 的 butler_plan 事件里查到真实 agentMemberId，从这里递下来；查不到
   * （没有 taskId、或这条压根不是任务汇报）时是 undefined，退回不可点。
   */
  resolvedAgentMemberId?: string
}

/*
 * ★ 签名时刻其二 —— 任务完成 = 一道光轨划过 + 一支光笔划出的对勾（v4）。
 *
 * 触发点是**汇报到达群里的那一刻**：带 taskId 的 agent 消息第一次出现在
 * 主流里，就是"这件事干完了"在界面上唯一的样子（任务卡早在 v3 就退出主流了）。
 *
 * 判定必须是**幂等**的，否则会翻车两次：
 *   · React StrictMode 在开发下会把渲染跑两遍；
 *   · 消息流里任何一条消息变化都会让整列重渲染。
 * 只要判定不幂等，老消息会在你每次说话时集体闪一遍光。
 * 所以这里缓存的是**判定结果**而不是"见过没有"，而且只缓存 true ——
 * false 的结论不随时间改变（createdAt 固定，时间只会更晚），不用占内存。
 * 缓存本身按 30 秒懒清理，条目数天然被"最近到达的汇报"这个量级限住。
 */
const FRESH_WINDOW_MS = 8000
const FRESH_KEEP_MS = 30_000
const freshReports = new Map<string, number>()

function isFreshReport(id: string, taskId: string | undefined, createdAt: number): boolean {
  if (!taskId) return false
  const cached = freshReports.get(id)
  if (cached !== undefined) return true
  const now = Date.now()
  if (now - createdAt >= FRESH_WINDOW_MS) return false
  // 顺手清掉过期条目：没有定时器，也不会无限增长
  for (const [key, at] of freshReports) {
    if (now - at > FRESH_KEEP_MS) freshReports.delete(key)
  }
  freshReports.set(id, now)
  return true
}

/**
 * 「过程」章 —— agent 的汇报旁边那枚极小的链接印（v3「IM 拟真」）。
 *
 * v3 把任务卡整张请出了主流：群里只剩同事说的话和发的文件。
 * 但过程不能就此失联 —— 这枚章就是主流与审计之间**唯一**的那根线：
 * 点它 → 就地弹出一个独立浮层（TaskProcessPanel），展开这条任务的完整
 * 过程（派单、工具轨迹、耗时）。
 *
 * v2 时它叫「任务」且是就地滚到卡上；现在卡已不在流里，
 * 所以改名「过程」并改为开浮层 —— 名字要对得上它真正会做的事。
 */
function TaskStamp({ taskId }: { taskId: string }): React.ReactElement {
  return (
    <button
      type="button"
      className="msg-task-stamp"
      onClick={() => openTaskProcess(taskId)}
      title="查看这项任务的过程"
    >
      <IconTask size={11} />
      过程
    </button>
  )
}

/**
 * 消息形态（v5：beautifui ChatComposer/StreamingText 取样，适配群聊）：
 *
 *   自己的消息 —— 灰底胶囊卡（--surface-field，圆角 14），靠右。
 *   别人的消息 / agent —— 平铺在画布上，无气泡框，左侧圆形头像 + 名字 +
 *                        小字元信息 + 正文。群聊要分得清是谁在说话，
 *                        这一点由头像+名字承担，不再需要卡片区分"是不是人"。
 *   系统        —— 居中、小号、无衬线的灰字，不占视觉重量。
 */
export default function ChatMessageBubble({
  message,
  startsGroup = true,
  pending,
  isMentioned,
  online,
  resolvedAgentMemberId,
}: ChatMessageBubbleProps): React.ReactElement {
  const { state } = useApp()
  const theme = useResolvedTheme()

  if (message.kind === 'system') {
    return (
      <div className="msg-system-row cm-enter">
        <div className="msg-system">{message.text}</div>
      </div>
    )
  }

  const isAgent = message.kind === 'agent'
  const isOwn = message.kind === 'user' && message.senderId === state.user?.id

  // agent 消息：平铺，像 Claude 的回答
  if (isAgent) {
    /*
     * 只认 senderId === AGENT_SENDER_ID 不够——实锤过一个脏数据场景：
     * 某条本该是具体同事（如"小云"）自己汇报的消息，senderId 被服务端
     * 写成了通用占位 'agent'，但 senderName 老老实实记着"小云"。这时
     * 光看 senderId 会把一个普通同事的发言错标成"管家"徽章 + 挂管家
     * 头像（IM 语义：senderName 是发消息那一刻的身份快照，是这里更可信
     * 的一半，见下面 msg-meta-name 同一条纪律）。真正的管家消息
     * senderId/senderName 两个占位值应该同时成立，只信 senderId 单独
     * 一个字段配不上"这条是不是管家说的"这个判断的重量。
     * （根因在服务端往消息表写 senderId 的那一步，超出 apps/web 范围，
     * 这里只做展示层的自愈，不掩盖——原始数据没有被这一处判断改写。）
     */
    const isButler = message.senderId === AGENT_SENDER_ID && message.senderName === AGENT_SENDER_NAME
    /*
     * 头像图 + 点开档案都优先用 resolvedAgentMemberId（Timeline.tsx 从
     * 这条消息所属任务的 butler_plan 事件查到的真实同事 id）——message.
     * senderId 在恒为占位符的现状下配不上这两件事。查不到时（没
     * taskId、老消息没对上任务）退回 message.senderId，跟以前一样，
     * 大概率还是点了没反应，但至少不撞见一个不存在的 id 报错。
     */
    const profileAgentId = resolvedAgentMemberId ?? message.senderId
    const avatarSrc = isButler ? butlerAvatarUrl(theme) : avatarUrlForId(profileAgentId, theme)
    // ★ 刚到达的任务汇报：名字那行划出一枚对勾
    const justDone = isFreshReport(message.id, message.taskId, message.createdAt)
    return (
      <div className={`msg-agent cm-enter${startsGroup ? '' : ' msg-agent-cont'}`}>
        <div className="msg-agent-gutter">
          {startsGroup &&
            (isButler ? (
              // 管家不是可雇的同事，没有档案可看（见 ColleagueRail.tsx 顶部
              // 注释：「管家不在这里——它不是 agent 成员，是派单入口本身」），
              // 头像不做成按钮，省得点了没反应还要用户自己猜为什么。
              <img className="msg-avatar" src={avatarSrc} alt="" draggable={false} />
            ) : (
              <button
                type="button"
                className="msg-avatar-btn"
                onClick={() => openColleagueProfile(profileAgentId)}
                title={`查看 ${message.senderName} 的档案`}
                aria-label={`查看 ${message.senderName} 的档案`}
              >
                <img className="msg-avatar" src={avatarSrc} alt="" draggable={false} />
              </button>
            ))}
        </div>
        <div className={`msg-agent-main${isMentioned ? ' msg-mention' : ''}`}>
          {startsGroup && (
            <div className="msg-meta">
              <span className="msg-meta-name">{message.senderName}</span>
              <span className="msg-meta-role">{isButler ? '管家' : 'AGENT'}</span>
              <span className="msg-meta-time">{formatTime(message.createdAt)}</span>
              {message.editedAt && (
                <span className="msg-edited-tag" title={`编辑于 ${formatTime(message.editedAt)}`}>
                  已编辑
                </span>
              )}
              {/*
                这条发言是某个任务的产物 —— 盖一枚小小的「任务」章，点开对应的
                任务卡看过程。章是元信息（无衬线小字），不是按钮，所以放在
                名字/时间那一行，而不是正文下面另起一块。
              */}
              {message.taskId && <TaskStamp taskId={message.taskId} />}
              {justDone && (
                <span className="msg-done-check" aria-label="任务完成" title="任务完成">
                  <IconLightCheck size={12} />
                </span>
              )}
            </div>
          )}
          {message.replyTo && <QuoteChip roomId={message.roomId} replyTo={message.replyTo} />}
          <div className="msg-prose">{message.text}</div>
          {message.reactions && message.reactions.length > 0 && (
            <MessageReactions roomId={message.roomId} messageId={message.id} reactions={message.reactions} />
          )}
        </div>
      </div>
    )
  }

  // 别人的人类消息：和 agent 同一种平铺形态（v5：只有自己的消息才是卡片）
  if (!isOwn) {
    const senderUser = state.users[message.senderId]
    return (
      <div className={`msg-agent cm-enter${startsGroup ? '' : ' msg-agent-cont'}`}>
        <div className="msg-agent-gutter">
          {startsGroup && (
            /*
              名字用消息里的快照（IM 语义：老消息保留当时的署名），
              头像用这个人**现在**的头像 —— 头像不是一句话的一部分，
              是"这是谁"的标识，改了就该全站跟着变。
            */
            <UserAvatar
              name={message.senderName}
              avatar={senderUser?.avatar}
              className="msg-avatar"
              initialClassName="msg-avatar-initial"
              clickable
              online={online}
              userId={message.senderId}
            />
          )}
        </div>
        <div className={`msg-agent-main${isMentioned ? ' msg-mention' : ''}`}>
          {startsGroup && (
            <div className="msg-meta">
              <span className="msg-meta-name">{message.senderName}</span>
              <span className="msg-meta-time">{formatTime(message.createdAt)}</span>
              {message.editedAt && (
                <span className="msg-edited-tag" title={`编辑于 ${formatTime(message.editedAt)}`}>
                  已编辑
                </span>
              )}
            </div>
          )}
          {message.replyTo && <QuoteChip roomId={message.roomId} replyTo={message.replyTo} />}
          {message.forward ? (
            <ForwardCard bundle={message.forward} roomId={message.roomId} />
          ) : (
            <div className="msg-prose">{message.text}</div>
          )}
          {message.reactions && message.reactions.length > 0 && (
            <MessageReactions roomId={message.roomId} messageId={message.id} reactions={message.reactions} />
          )}
        </div>
      </div>
    )
  }

  // 自己的消息：灰底胶囊卡，靠右
  return (
    <div className={`msg-human msg-human-own cm-enter${startsGroup ? '' : ' msg-human-cont'}`}>
      <div className="msg-human-main">
        {startsGroup && (
          <div className="msg-meta">
            <span className="msg-meta-time">{formatTime(message.createdAt)}</span>
            {message.editedAt && (
              <span className="msg-edited-tag" title={`编辑于 ${formatTime(message.editedAt)}`}>
                已编辑
              </span>
            )}
          </div>
        )}
        {/*
          合并转发：有 `forward` 就**只**画收缩卡。服务端同时写了
          `text = "[聊天记录] …"` 作为老客户端的兜底，两个一起显示等于
          把同一件事说两遍 —— 所以这里是 if/else，不是并列。
        */}
        {(() => {
          const card = message.forward ? (
            <ForwardCard bundle={message.forward} roomId={message.roomId} />
          ) : (
            <div className={`msg-card${pending?.status === 'sending' ? ' msg-card-pending' : ''}${isMentioned ? ' msg-mention' : ''}`}>
              {message.replyTo && <QuoteChip roomId={message.roomId} replyTo={message.replyTo} />}
              <div className="msg-prose">{message.text}</div>
            </div>
          )
          if (!pending) return card
          // 状态标记贴在气泡左侧（自己的消息靠右）：发送中 = 脉动小点；
          // 失败 = 红色感叹，点击用同一 clientMsgId 重试。
          return (
            <div className="msg-card-line">
              {pending.status === 'sending' ? (
                <span className="msg-send-pending" role="status" aria-label="发送中" title="发送中" />
              ) : (
                <button
                  type="button"
                  className="msg-send-failed"
                  onClick={pending.onRetry}
                  title="发送失败，点击重试"
                  aria-label="发送失败，点击重试"
                >
                  !
                </button>
              )}
              {card}
            </div>
          )
        })()}
        {message.reactions && message.reactions.length > 0 && (
          <MessageReactions roomId={message.roomId} messageId={message.id} reactions={message.reactions} />
        )}
      </div>
    </div>
  )
}
