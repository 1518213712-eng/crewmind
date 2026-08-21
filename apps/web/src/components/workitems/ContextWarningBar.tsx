/*
 * 上下文告警条——agent_context_warning 的渲染。房间级事件，没有 taskId
 * （workbenchStream.ts 单独从原始事件里捞出来，不属于任何任务原子），所以
 * 这张不是 ProcessTimeline 的 atom，由 WorkbenchView 直接摆进主流。
 *
 * 群聊侧目前只拿这个事件去实时刷新同事栏的容量条（ColleagueRail.tsx），
 * 流里从没出现过一句人话——工作台这里补上，且顺手让头部的上下文仪表跟着
 * 这条事件一起更新（WorkbenchView 的 useEffect），两处不再各说各话。
 */

import React from 'react'
import type { ContextWarningStreamEntry } from '../../utils/workbenchStream'
import { IconGauge } from '../Icons'

export default function ContextWarningBar({ entry }: { entry: ContextWarningStreamEntry }): React.ReactElement {
  const { warning } = entry
  const pct = Math.round(warning.contextUsage * 100)
  return (
    <div className="wi-ctxwarn">
      <IconGauge size={14} className="wi-ctxwarn-icon" />
      <span>
        {warning.agentName} 的上下文已用到 <b>{pct}%</b>，建议整理任务或考虑重开会话
      </span>
    </div>
  )
}
