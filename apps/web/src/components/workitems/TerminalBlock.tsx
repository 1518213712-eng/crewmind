/*
 * 命令的终端输出块——只用于 kind:'command' 的 WorkItem，展示 outputTail
 * （服务端截断的尾部）或运行中的累积 item_delta。跟 ToolChip 分开渲染，
 * 因为它要有独立的滚动区（长输出）而不是塞进 chip 的展开抽屉。
 */

import React, { useEffect, useRef } from 'react'
import type { ItemDensity } from './ToolChip'

export default function TerminalBlock({
  text,
  running,
  density = 'full',
}: {
  text: string
  running?: boolean
  density?: ItemDensity
}): React.ReactElement | null {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (running && ref.current) ref.current.scrollTop = ref.current.scrollHeight
  }, [text, running])

  if (!text.trim()) return null

  return (
    <div className={`wi-term wi-density-${density}`} ref={ref}>
      <pre>{text}</pre>
    </div>
  )
}
