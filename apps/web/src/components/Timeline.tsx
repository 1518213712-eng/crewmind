import React, { useEffect, useRef } from 'react'
import type { TimelineItem } from '../utils/timeline'
import ChatMessageBubble from './ChatMessageBubble'
import TaskCard from './TaskCard'
import '../styles/message.css'

export default function Timeline({ items }: { items: TimelineItem[] }): React.ReactElement {
  const scrollRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    el.scrollTop = el.scrollHeight
  }, [items.length])

  return (
    <div className="timeline" ref={scrollRef}>
      {items.length === 0 && <div className="timeline-empty">还没有消息，发送第一条消息开始吧</div>}
      {items.map((item) =>
        item.kind === 'message' ? (
          <ChatMessageBubble key={item.key} message={item.message} />
        ) : (
          <TaskCard key={item.key} task={item.task} />
        ),
      )}
    </div>
  )
}
