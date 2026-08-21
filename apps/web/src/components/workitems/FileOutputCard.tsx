/*
 * 产出文件卡——file_output / file_version 的渲染（此前被 buildWorkbenchStream
 * 静默丢弃，见 workbenchStream.ts 顶注）。不重画一套文件卡皮肤，直接复用
 * 群聊「文件是被发出来的」那份组件（components/FileMessage.tsx）——同一个
 * relPath 在群聊主流和工作台过程流里长得一样，不是视觉相近的两份实现。
 *
 * `row` 是 timeline.ts 的 FileRow（file_output 给"当前内容"，file_version
 * 给"不可变快照列表"，按 relPath 合并成一行）——工作台这里只有一个人可能
 * 下载，不需要 TaskCard 那套"交给…继续"菜单，保持这张卡更轻。
 */

import React from 'react'
import FileMessage from '../FileMessage'
import type { FileRow } from '../../utils/timeline'
import type { ItemDensity } from './ToolChip'

export default function FileOutputCard({
  row,
  agentName,
  agentAvatarUrl,
  agentMemberId,
  density = 'full',
}: {
  row: FileRow
  agentName: string
  agentAvatarUrl?: string
  agentMemberId?: string
  density?: ItemDensity
}): React.ReactElement | null {
  const { file } = row
  const latest = row.versions[row.versions.length - 1]
  const downloadUrl = file?.downloadUrl ?? latest?.downloadUrl
  if (!downloadUrl) return null // 理论上不该发生：file_output/file_version 至少给了一个

  const name = file?.name ?? row.relPath.split('/').pop() ?? row.relPath
  const size = file?.size ?? latest?.size ?? 0
  const createdAt = file?.mtime ?? latest?.createdAt ?? Date.now()
  // 有 file_output（当前内容）就不额外标版本号——那是"最新"，标了反而像是
  // 落后一版；只有单纯靠 file_version 撑起这一行时才需要 vN 提示是第几版。
  const version = file ? undefined : latest?.version

  return (
    <div className={`wi-file wi-density-${density}`}>
      <FileMessage
        sender={{ kind: 'agent', name: agentName, avatarUrl: agentAvatarUrl, agentMemberId }}
        name={name}
        relPath={row.relPath}
        size={size}
        downloadUrl={downloadUrl}
        createdAt={createdAt}
        version={version}
        startsGroup
      />
    </div>
  )
}
