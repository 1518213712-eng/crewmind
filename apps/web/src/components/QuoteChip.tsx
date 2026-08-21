import React from 'react'
import type { ChatMessage } from '@shared/protocol'
import { locateMessage } from './Timeline'

export interface QuoteChipProps {
  roomId: string
  replyTo: NonNullable<ChatMessage['replyTo']>
}

/**
 * 气泡顶部的引用条（Wave A1）——点击 = 定位到原消息。
 *
 * 定位走 Timeline.tsx 已导出的 locateMessage(roomId, messageId)（WA1 留的
 * 扩展点）：它自己判断目标是否在当前已加载的时间线窗口内，够不到就弹一条
 * 「更早的消息暂不支持定位」的提示，这里不用重复处理找不到的情况。
 *
 * 快照语义（协议 ChatMessage.replyTo 注释）：senderName/digest 是发送那一刻
 * 服务端存下的样子，原消息之后被撤回也不回溯——所以这里只管展示，不去查
 * 原消息现在的状态。
 */
export default function QuoteChip({ roomId, replyTo }: QuoteChipProps): React.ReactElement {
  return (
    <button
      type="button"
      className="msg-quote-chip"
      onClick={(e) => {
        // 引用条挂在气泡内部——气泡本身可能是别的可点元素（头像、任务章）
        // 的兄弟节点，这里不需要阻止冒泡到行容器（SelectableRow 的右键/
        // 长按只挂在 pointerdown/contextmenu，跟这个 click 不冲突）。
        e.stopPropagation()
        locateMessage(roomId, replyTo.messageId)
      }}
      title={`跳转到 ${replyTo.senderName} 的原消息`}
    >
      <span className="msg-quote-chip-name">{replyTo.senderName}</span>
      <span className="msg-quote-chip-digest">{replyTo.digest}</span>
    </button>
  )
}
