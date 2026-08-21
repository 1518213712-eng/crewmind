/*
 * 一枚 WorkItem chip —— reasoning / command / tool 三种 kind 共用（patch 走
 * DiffCard，见同目录）。点一下展开原始内容，跟群聊 TaskCard 的 tool chip
 * 是同一套"动作+对象"人话翻译（describeTool，从 TaskCard.tsx 导出，避免
 * 抄一份两处走形）。
 *
 * density：'full'（工作台，默认）| 'compact'（未来群聊「过程」章复用时的
 * 预留档位，本轮没有调用方传 compact，只保证 prop 存在且不是工作台专属）。
 */

import React, { useState } from 'react'
import type { WorkItemKind } from '@shared/protocol'
import { describeTool } from '../TaskCard'
import { IconChevronRight } from '../Icons'
import { formatDuration, truncate } from '../../utils/format'
import type { WorkItemEntry } from '../../utils/workbenchStream'

export type ItemDensity = 'full' | 'compact'

const KIND_LABEL: Record<Exclude<WorkItemKind, 'patch' | 'message'>, string> = {
  reasoning: '思考',
  command: '运行',
  tool: '调用',
}

function chipText(entry: WorkItemEntry): { verb: string; object: string; raw: string } {
  const { item } = entry
  if (item.kind === 'tool') {
    const { verb, object } = describeTool(item.toolName ?? '工具', item.summary)
    return { verb, object, raw: item.summary }
  }
  if (item.kind === 'command') {
    const command = item.command ?? item.summary
    return { verb: KIND_LABEL.command, object: truncate(command, 30), raw: command }
  }
  // reasoning
  return { verb: KIND_LABEL.reasoning, object: truncate(item.summary, 36), raw: item.summary }
}

export default function ToolChip({
  entry,
  liveText,
  density = 'full',
}: {
  entry: WorkItemEntry
  /** 累积中的 item_delta 文本（running 时），completed 之后不再需要。 */
  liveText?: string
  density?: ItemDensity
}): React.ReactElement {
  const [expanded, setExpanded] = useState(false)
  const { verb, object, raw } = chipText(entry)
  const { item, running } = entry

  let stateText: string
  let stateClass = ''
  if (running) {
    stateText = '进行中…'
    stateClass = 'running'
  } else if (item.ok === false) {
    stateText = item.kind === 'command' && item.exitCode !== undefined ? `退出码 ${item.exitCode}` : '失败'
    stateClass = 'error'
  } else {
    stateText = item.completedAt !== undefined ? formatDuration(item.completedAt - item.createdAt) : '完成'
    stateClass = 'done'
  }

  const rawText = running && liveText ? `${raw}\n${liveText}` : raw

  return (
    <div className={`wi-chip-wrap${expanded ? ' wi-chip-wrap-expanded' : ''} wi-density-${density}`}>
      <button type="button" className="wi-chip" onClick={() => setExpanded((v) => !v)} title={object}>
        <span className="wi-chip-verb">{verb}</span>
        <span className="wi-chip-obj">{object}</span>
        <span className={`wi-chip-state wi-chip-state-${stateClass}`}>{stateText}</span>
        <IconChevronRight size={12} className="wi-chip-caret" />
      </button>
      {expanded && (
        <div className="wi-chip-raw">
          <pre>{rawText || '（没有更多内容）'}</pre>
        </div>
      )}
    </div>
  )
}
