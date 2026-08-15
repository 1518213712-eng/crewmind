import React, { useEffect, useState } from 'react'
import type { WorkspaceFile } from '@shared/protocol'
import { useApp } from '../store/AppContext'
import * as api from '../api'
import { downloadFile } from '../api'
import { formatBytes, formatClock } from '../utils/format'
import '../styles/filesPanel.css'

export default function FilesPanel({ roomId, onClose }: { roomId: string; onClose: () => void }): React.ReactElement {
  const { state } = useApp()
  const [files, setFiles] = useState<WorkspaceFile[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!state.token) return
    let cancelled = false
    setLoading(true)
    api
      .listFiles(state.token, roomId)
      .then(({ files }) => {
        if (!cancelled) setFiles(files)
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [state.token, roomId])

  async function handleDownload(file: WorkspaceFile): Promise<void> {
    if (!state.token) return
    try {
      await downloadFile(state.token, file.downloadUrl, file.name)
    } catch {
      // ignore — the button simply does nothing on failure
    }
  }

  return (
    <aside className="files-panel">
      <div className="files-panel-header">
        <span>文件</span>
        <button className="files-panel-close" onClick={onClose} aria-label="收起">
          ×
        </button>
      </div>
      <div className="files-panel-list">
        {loading && <div className="files-panel-hint">加载中…</div>}
        {!loading && error && <div className="files-panel-hint files-panel-error">{error}</div>}
        {!loading && !error && files.length === 0 && <div className="files-panel-hint">暂无文件</div>}
        {files.map((file) => (
          <div className="files-panel-item" key={file.relPath}>
            <div className="files-panel-item-main">
              <div className="files-panel-item-name" title={file.relPath}>
                {file.name}
              </div>
              <div className="files-panel-item-meta">
                {formatBytes(file.size)} · {formatClock(file.mtime)}
              </div>
            </div>
            <button className="files-panel-item-download" onClick={() => handleDownload(file)}>
              下载
            </button>
          </div>
        ))}
      </div>
    </aside>
  )
}
