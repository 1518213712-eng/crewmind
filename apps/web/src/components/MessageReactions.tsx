import React, { useCallback, useEffect, useRef, useState } from 'react'
import type { MessageReactionGroup } from '@shared/protocol'
import { useApp } from '../store/AppContext'

export interface MessageReactionsProps {
  roomId: string
  messageId: string
  reactions: MessageReactionGroup[]
}

/** 长按（触屏）读秒——跟 Timeline.tsx SelectableRow 的长按判定同一个手感（500ms / 10px 位移取消）。 */
const LONG_PRESS_MS = 500
const LONG_PRESS_MOVE_TOLERANCE = 10

/**
 * 气泡下方的聚合胶囊（Wave A2）——「😀3」样式：
 *   · 点胶囊 = 切换自己在这个 emoji 上的回应（服务端权威判定同 emoji 再点=
 *     取消，协议 react_message 注释）；
 *   · 自己点过的那个描边高亮；
 *   · 长按（触屏）/ hover（桌面）看 userNames 名单。
 *
 * 长按只用来"看名单"，不触发切换——切换永远走点击（tap 本身也会触发一次
 * click，但长按判定命中时用 suppressNextClickRef 吞掉紧随其后的那次
 * click，避免"看名单"顺带切换了一次回应，这是触屏上最容易踩的假阳性）。
 */
export default function MessageReactions({ roomId, messageId, reactions }: MessageReactionsProps): React.ReactElement | null {
  const { state, actions } = useApp()
  const [openEmoji, setOpenEmoji] = useState<string | null>(null)
  const longPressTimer = useRef<number | null>(null)
  const longPressStart = useRef<{ x: number; y: number } | null>(null)
  const suppressNextClickRef = useRef(false)

  const clearLongPress = useCallback(() => {
    if (longPressTimer.current !== null) {
      window.clearTimeout(longPressTimer.current)
      longPressTimer.current = null
    }
  }, [])

  useEffect(() => clearLongPress, [clearLongPress])

  if (reactions.length === 0) return null

  const myId = state.user?.id ?? null

  return (
    <div className="msg-reactions">
      {reactions.map((g) => {
        const mine = !!myId && g.userIds.includes(myId)
        const namesLabel = g.userNames.join('、')
        return (
          <button
            key={g.emoji}
            type="button"
            className={`msg-reaction-pill${mine ? ' msg-reaction-pill-mine' : ''}`}
            aria-pressed={mine}
            aria-label={`${g.emoji} ${g.userIds.length} 人${mine ? '（含你）' : ''}：${namesLabel}`}
            onClick={(e) => {
              e.stopPropagation()
              if (suppressNextClickRef.current) {
                suppressNextClickRef.current = false
                return
              }
              actions.reactMessage(roomId, messageId, g.emoji)
            }}
            onContextMenu={(e) => e.stopPropagation()}
            onMouseEnter={() => setOpenEmoji(g.emoji)}
            onMouseLeave={() => setOpenEmoji((cur) => (cur === g.emoji ? null : cur))}
            onPointerDown={(e) => {
              e.stopPropagation()
              if (e.pointerType !== 'touch') return
              longPressStart.current = { x: e.clientX, y: e.clientY }
              clearLongPress()
              longPressTimer.current = window.setTimeout(() => {
                setOpenEmoji(g.emoji)
                suppressNextClickRef.current = true
              }, LONG_PRESS_MS)
            }}
            onPointerMove={(e) => {
              e.stopPropagation()
              const start = longPressStart.current
              if (!start) return
              if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > LONG_PRESS_MOVE_TOLERANCE) clearLongPress()
            }}
            onPointerUp={(e) => {
              e.stopPropagation()
              clearLongPress()
              // 长按弹出的名单不常驻——松手后过一拍自己收起，跟系统 tooltip 手感一致。
              if (openEmoji === g.emoji) window.setTimeout(() => setOpenEmoji((cur) => (cur === g.emoji ? null : cur)), 1400)
            }}
            onPointerCancel={(e) => {
              e.stopPropagation()
              clearLongPress()
            }}
          >
            <span className="msg-reaction-emoji" aria-hidden>
              {g.emoji}
            </span>
            <span className="msg-reaction-count">{g.userIds.length}</span>
            {openEmoji === g.emoji && (
              <span className="msg-reaction-names-pop" role="tooltip">
                {namesLabel}
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}
