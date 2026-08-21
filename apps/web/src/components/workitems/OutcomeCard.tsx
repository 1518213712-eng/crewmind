/*
 * 失败 / 终止块——task_error / task_cancelled 的渲染（GAP-WORKBENCH.md §1.1(b)
 * 「任务失败在工作台完全无声」，本次调研发现的最严重单点缺陷）。语义色走
 * error 变体的 state-error 令牌，cancelled 变体维持中性（终止是人主动叫停，
 * 不是失败），跟群聊 TaskCard 的 task-alert-banner-warning / task-cancelled-banner
 * 同一套判断，只是这里要单独成卡而不是折叠卡里的一行。
 *
 * `entry.active`（workbenchStream.ts 算好的：这条 outcome 是不是这个任务
 * 目前为止的最后一件事）决定要不要给「重试」按钮——已经重试过、后面跟上了
 * 新事件的历史记录只留痕，不重复给按钮。
 */

import React, { useEffect, useRef, useState } from 'react'
import { formatClock } from '../../utils/format'
import type { OutcomeStreamEntry } from '../../utils/workbenchStream'
import type { ItemDensity } from './ToolChip'
import { IconAlert } from '../Icons'

export default function OutcomeCard({
  entry,
  onRetry,
  density = 'full',
}: {
  entry: OutcomeStreamEntry
  onRetry: (taskId: string) => void
  density?: ItemDensity
}): React.ReactElement {
  const [retrying, setRetrying] = useState(false)
  const fallbackRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // 一旦这条不再是"最新事件"（重试触发了新的 item_started，或者任务又出了
  // 新一轮 outcome），说明重试已经生效，把按钮状态收回去——同 TaskCard
  // 的 handleRetry 安全网逻辑。
  useEffect(() => {
    if (!entry.active) {
      setRetrying(false)
      if (fallbackRef.current) {
        clearTimeout(fallbackRef.current)
        fallbackRef.current = null
      }
    }
  }, [entry.active])

  useEffect(
    () => () => {
      if (fallbackRef.current) clearTimeout(fallbackRef.current)
    },
    [],
  )

  function handleRetry(): void {
    if (retrying) return
    setRetrying(true)
    onRetry(entry.taskId)
    // 安全网：万一 task_update 一直没回来（比如连接掉了），按钮别永远卡在加载态。
    fallbackRef.current = setTimeout(() => setRetrying(false), 8000)
  }

  const isError = entry.variant === 'error'
  const time = (isError ? entry.error?.createdAt : entry.cancelled?.createdAt) ?? 0

  return (
    <div className={`wi-outcome wi-outcome-${entry.variant} wi-density-${density}`}>
      <div className="wi-outcome-head">
        <IconAlert size={15} className="wi-outcome-icon" />
        <span className="wi-outcome-title">{isError ? '任务失败' : '任务已终止'}</span>
        <span className="wi-outcome-time">{formatClock(time)}</span>
      </div>
      <div className="wi-outcome-detail">
        {isError ? entry.error?.error || '（没有更多错误信息）' : `已被 ${entry.cancelled?.cancelledBy ?? '未知'} 终止`}
      </div>
      {entry.active && (
        <button type="button" className="wi-outcome-retry" disabled={retrying} onClick={handleRetry}>
          {retrying ? '重试中…' : '重试'}
        </button>
      )}
    </div>
  )
}
