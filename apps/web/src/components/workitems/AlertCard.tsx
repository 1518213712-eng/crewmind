/*
 * 同事主动提醒卡——agent_alert 的渲染。同事干活时自己判断值得提醒一句
 * （矛盾、规则冲突、过时数据……），跟普通回复分开呈现，不然会被淹没在
 * 文字里。视觉语言抄群聊 TaskCard 的 task-alert-banner（同一份"warning
 * 用 error 令牌、info 用中性令牌"的判断），只是这里独立成一张卡而不是
 * 折叠卡里的一行。
 */

import React from 'react'
import type { AlertStreamEntry } from '../../utils/workbenchStream'
import type { ItemDensity } from './ToolChip'
import { IconAlert } from '../Icons'

export default function AlertCard({
  entry,
  density = 'full',
}: {
  entry: AlertStreamEntry
  density?: ItemDensity
}): React.ReactElement {
  const { alert } = entry
  return (
    <div className={`wi-alert wi-alert-${alert.severity} wi-density-${density}`}>
      <IconAlert size={15} className="wi-alert-icon" />
      <div className="wi-alert-body">
        <span className="wi-alert-agent">{alert.agentName}</span>
        <span className="wi-alert-message">{alert.message}</span>
      </div>
    </div>
  )
}
