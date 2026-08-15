/*
 * 主流里的文件事件卡 —— `file_uploaded` 与 `file_edited`。
 *
 * 这两个是**房间级**事件，不属于任何任务，所以它们平铺在时间线主流里，
 * 而不是钻进任务卡（协议里 file_output / file_version 才是任务内的）。
 * 形态沿用任务卡里文件行的语汇：细笔画文件图标 + 文件名 + 等宽的机器信息 +
 * 一个下载动作，只是外面套了一层可以独立站在流里的暖面卡。
 *
 * 下载走 api.downloadFile：downloadUrl 也要 Bearer 鉴权，一个裸 <a href> 带不上
 * 凭证（见 api.ts 里那段注释），所以这里取字节再交给浏览器保存。
 */

import React, { useState } from 'react'
import type { AgentEvent } from '@shared/protocol'
import { useApp } from '../store/AppContext'
import { downloadFile } from '../api'
import { formatBytes, formatTime } from '../utils/format'
import { IconDownload } from './Icons'
import { IconPencil, IconUpload } from './CollabIcons'
import '../styles/timelineEvents.css'

export type FileUploadedEvent = Extract<AgentEvent, { type: 'file_uploaded' }>
export type FileEditedEvent = Extract<AgentEvent, { type: 'file_edited' }>
export type RoomFileEvent = FileUploadedEvent | FileEditedEvent

/** 从 relPath 里取文件名。file_edited 只给路径，没有 WorkspaceFile。 */
function baseName(relPath: string): string {
  return relPath.split('/').pop() || relPath
}

export default function FileEventCard({ event }: { event: RoomFileEvent }): React.ReactElement {
  const { state } = useApp()
  const token = state.token
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const uploaded = event.type === 'file_uploaded' ? event : null
  const edited = event.type === 'file_edited' ? event : null

  const name = uploaded ? uploaded.file.name : baseName(edited!.relPath)
  const actor = uploaded ? uploaded.uploadedBy : edited!.editedBy
  const verb = uploaded ? '上传了' : '编辑了'
  const size = uploaded ? uploaded.file.size : edited!.version.size
  const downloadUrl = uploaded ? uploaded.file.downloadUrl : edited!.version.downloadUrl
  const suggestedName = uploaded ? uploaded.file.name : `v${edited!.version.version}-${name}`

  async function handleDownload(): Promise<void> {
    if (!token || busy) return
    setBusy(true)
    setError(null)
    try {
      await downloadFile(token, downloadUrl, suggestedName)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={`fe-card cm-enter fe-card-${event.type}`}>
      <span className="fe-icon" aria-hidden>
        {uploaded ? <IconUpload size={15} /> : <IconPencil size={15} />}
      </span>
      <div className="fe-main">
        <div className="fe-line">
          <span className="fe-actor">{actor}</span>
          <span className="fe-verb">{verb}</span>
          <span className="fe-name" title={uploaded ? uploaded.file.relPath : edited!.relPath}>
            {name}
          </span>
          {edited && <span className="fe-version">版本 v{edited.version.version}</span>}
        </div>
        <div className="fe-meta">
          <span className="fe-size">{formatBytes(size)}</span>
          <span className="fe-time">{formatTime(event.createdAt)}</span>
          {error && <span className="fe-error">下载失败：{error}</span>}
        </div>
      </div>
      <button className="fe-download" onClick={handleDownload} disabled={!token || busy} title={`下载 ${name}`}>
        <IconDownload size={14} />
        {busy ? '下载中…' : '下载'}
      </button>
    </div>
  )
}
