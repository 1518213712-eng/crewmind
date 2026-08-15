import React from 'react'
import type { ChatMessage } from '@shared/protocol'
import { AGENT_SENDER_ID } from '@shared/protocol'
import { useApp } from '../store/AppContext'
import { formatTime } from '../utils/format'
import { avatarUrlForId, BUTLER_AVATAR_URL, humanInitial } from '../avatars'
import { openTaskProcess } from './TaskProcessPanel'
import { IconTask } from './Icons'

interface ChatMessageBubbleProps {
  message: ChatMessage
  /**
   * 这条是一组连续同发送者消息里的第一条吗？false 时只渲染正文，
   * 头像与名字由该组的首条承担（Timeline 负责判断）。
   */
  startsGroup?: boolean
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
 * 消息形态（复刻 claude.ai，适配群聊）：
 *
 *   agent / 管家 —— 平铺在画布上，无气泡框，左侧圆形博物版画头像 + 名字 +
 *                   衬线正文。这就是 Claude 回答的样子。
 *   人类        —— 浅象牙圆角卡片。自己的靠右，别人的靠左并带头像和名字
 *                   （群聊要分得清是谁在说话，这点比"人类一律靠右"更重要）。
 *   系统        —— 居中、小号、无衬线的灰字，不占视觉重量。
 */
export default function ChatMessageBubble({ message, startsGroup = true }: ChatMessageBubbleProps): React.ReactElement {
  const { state } = useApp()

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
    const isButler = message.senderId === AGENT_SENDER_ID
    const avatarSrc = isButler ? BUTLER_AVATAR_URL : avatarUrlForId(message.senderId)
    return (
      <div className={`msg-agent cm-enter${startsGroup ? '' : ' msg-agent-cont'}`}>
        <div className="msg-agent-gutter">
          {startsGroup && <img className="msg-avatar" src={avatarSrc} alt="" draggable={false} />}
        </div>
        <div className="msg-agent-main">
          {startsGroup && (
            <div className="msg-meta">
              <span className="msg-meta-name">{message.senderName}</span>
              <span className="msg-meta-role">{isButler ? '管家' : 'AGENT'}</span>
              <span className="msg-meta-time">{formatTime(message.createdAt)}</span>
              {/*
                这条发言是某个任务的产物 —— 盖一枚小小的「任务」章，点开对应的
                任务卡看过程。章是元信息（无衬线小字），不是按钮，所以放在
                名字/时间那一行，而不是正文下面另起一块。
              */}
              {message.taskId && <TaskStamp taskId={message.taskId} />}
            </div>
          )}
          <div className="msg-prose">{message.text}</div>
        </div>
      </div>
    )
  }

  // 人类消息：象牙卡片
  return (
    <div className={`msg-human${isOwn ? ' msg-human-own' : ''} cm-enter${startsGroup ? '' : ' msg-human-cont'}`}>
      {!isOwn && (
        <div className="msg-agent-gutter">
          {startsGroup && <span className="msg-avatar msg-avatar-initial">{humanInitial(message.senderName)}</span>}
        </div>
      )}
      <div className="msg-human-main">
        {startsGroup && (
          <div className="msg-meta">
            {!isOwn && <span className="msg-meta-name">{message.senderName}</span>}
            <span className="msg-meta-time">{formatTime(message.createdAt)}</span>
          </div>
        )}
        <div className="msg-card">
          <div className="msg-prose">{message.text}</div>
        </div>
      </div>
    </div>
  )
}
