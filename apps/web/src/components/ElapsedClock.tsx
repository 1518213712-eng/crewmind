/*
 * mm:ss 计时器 —— 长任务的时间感（打字指示旁、同事栏状态行）。
 *
 * 每秒的 tick 被关在这个小组件自己身上：setInterval 只触发它自己的
 * setState，外层的 Timeline / ColleagueRail 不会因此每秒重渲染一遍。
 * 字体纪律：耗时是机器读数，走 --font-mono + tabular（由调用方的
 * className 给，样式在各自的组件 CSS 里）。
 */

import React, { useEffect, useState } from 'react'

function label(since: number): string {
  const secs = Math.max(0, Math.floor((Date.now() - since) / 1000))
  const mm = Math.floor(secs / 60)
  const ss = secs % 60
  return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`
}

export default function ElapsedClock({
  since,
  className,
}: {
  /** 起点（epoch ms）—— 任务的 createdAt。 */
  since: number
  className?: string
}): React.ReactElement {
  const [text, setText] = useState(() => label(since))

  useEffect(() => {
    setText(label(since))
    const timer = window.setInterval(() => setText(label(since)), 1000)
    return () => window.clearInterval(timer)
  }, [since])

  return <span className={className}>{text}</span>
}
