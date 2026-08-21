/*
 * 一枚 patch WorkItem 的 diff 卡——头部文件名 + 統计（+N/-N），
 * 逐行按 unified diff 的加减号上色。`diff` 超过服务端上限会被省略
 * （协议注释："超过服务端上限则省略，只留 diffStat"），此时退化成只显示
 * 统计数字，不装作有内容。
 */

import React from 'react'
import { IconDocument } from '../Icons'
import type { ItemDensity } from './ToolChip'
import type { WorkItemEntry } from '../../utils/workbenchStream'

type DiffLine = { key: number; kind: 'add' | 'del' | 'ctx'; text: string }

function parseDiffLines(diff: string): DiffLine[] {
  return diff
    .split('\n')
    .filter((line) => !line.startsWith('---') && !line.startsWith('+++'))
    .map((line, i) => {
      let kind: DiffLine['kind'] = 'ctx'
      if (line.startsWith('+')) kind = 'add'
      else if (line.startsWith('-')) kind = 'del'
      return { key: i, kind, text: line }
    })
}

export default function DiffCard({
  entry,
  liveText,
  density = 'full',
}: {
  entry: WorkItemEntry
  liveText?: string
  density?: ItemDensity
}): React.ReactElement {
  const { item, running } = entry
  const stat = item.diffStat
  const lines = item.diff ? parseDiffLines(item.diff) : liveText ? parseDiffLines(liveText) : null

  return (
    <div className={`wi-diff wi-density-${density}`}>
      <div className="wi-diff-head">
        <IconDocument size={14} />
        <span className="wi-diff-path">{item.relPath ?? '（未知文件）'}</span>
        {stat && (
          <span className="wi-diff-stat">
            <span className="wi-diff-stat-add">+{stat.added}</span>
            <span className="wi-diff-stat-del">−{stat.removed}</span>
          </span>
        )}
        {running && <span className="wi-diff-running">写入中…</span>}
      </div>
      {lines ? (
        <div className="wi-diff-body">
          {lines.map((line) => (
            <div key={line.key} className={`wi-diff-line wi-diff-line-${line.kind}`}>
              <span className="wi-diff-sign">{line.kind === 'add' ? '+' : line.kind === 'del' ? '−' : ' '}</span>
              {line.text.replace(/^[+-]/, '')}
            </div>
          ))}
        </div>
      ) : (
        <div className="wi-diff-empty">{stat ? '内容太大，服务端只保留了统计数字。' : '没有可展示的改动内容。'}</div>
      )}
    </div>
  )
}
