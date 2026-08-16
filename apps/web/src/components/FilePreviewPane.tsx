import React, { useEffect, useMemo, useState } from 'react'
import type { FilePreview, FileVersion, WorkspaceFile } from '@shared/protocol'
import { useApp } from '../store/AppContext'
import * as api from '../api'
import { downloadFile } from '../api'
import { formatBytes, formatClock } from '../utils/format'
import { IconClose, IconDownload } from './Icons'
import '../styles/filePreview.css'

/**
 * 全屏切换的一对小图标 —— 展开角标 / 收拢角标。
 *
 * 没有放进 `components/Icons.tsx`：这次改动的边界不含那个文件，
 * 两个组件（这里与 OfficeEditor）各自内联一份，画法照抄 Icons.tsx 的
 * 惯例（24 视窗、1.8 描边——v5 起图标描边定版 1.8，见 DESIGN.md §11，
 * 下面 svgProps.strokeWidth 已经是 1.8——圆头圆角、currentColor）。
 */
function FullscreenGlyph({ active, size = 14 }: { active: boolean; size?: number }): React.ReactElement {
  const svgProps = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.8,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
    focusable: false,
  }
  return active ? (
    <svg {...svgProps}>
      <path d="M9 4v5H4" />
      <path d="M15 4v5h5" />
      <path d="M9 20v-5H4" />
      <path d="M15 20v-5h5" />
    </svg>
  ) : (
    <svg {...svgProps}>
      <path d="M4 9V4h5" />
      <path d="M20 9V4h-5" />
      <path d="M4 15v5h5" />
      <path d="M20 15v5h-5" />
    </svg>
  )
}

export default function FilePreviewPane({
  roomId,
  file,
  onClose,
  onEdit,
}: {
  roomId: string
  file: WorkspaceFile
  onClose: () => void
  /** Present only when the file is editable — switches to the embedded OfficeEditor. */
  onEdit?: () => void
}): React.ReactElement {
  const { state } = useApp()
  const token = state.token

  const [preview, setPreview] = useState<FilePreview | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [assetUrl, setAssetUrl] = useState<string | null>(null)

  const [versions, setVersions] = useState<FileVersion[]>([])
  const [selectedVersionId, setSelectedVersionId] = useState<string>('')
  const [historyOpen, setHistoryOpen] = useState(false)

  const [fullscreen, setFullscreen] = useState(false)

  // Esc backs out of fullscreen (not out of the whole preview — closing the
  // pane itself has its own explicit close button, no surprise dismissal).
  useEffect(() => {
    if (!fullscreen) return
    function onKeyDown(e: KeyboardEvent): void {
      if (e.key === 'Escape') setFullscreen(false)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [fullscreen])

  // Load the preview payload (and, for pdf/image kinds, the actual bytes as an object URL).
  useEffect(() => {
    if (!token) return
    let cancelled = false
    let objectUrl: string | null = null

    setLoading(true)
    setError(null)
    setPreview(null)
    setAssetUrl(null)

    api
      .getFilePreview(token, roomId, file.relPath)
      .then(async ({ preview: p }) => {
        if (cancelled) return
        setPreview(p)
        if ((p.kind === 'pdf' || p.kind === 'image') && p.url) {
          const url = await api.fetchPreviewAssetUrl(token, roomId, file.relPath)
          if (cancelled) {
            URL.revokeObjectURL(url)
            return
          }
          objectUrl = url
          setAssetUrl(url)
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [token, roomId, file.relPath])

  // Load version history independently — it shouldn't block the main preview.
  useEffect(() => {
    if (!token) return
    let cancelled = false
    setHistoryOpen(false)
    api
      .listFileVersions(token, roomId, file.relPath)
      .then(({ versions: v }) => {
        if (cancelled) return
        // Newest first — "history" reads top-down.
        const sorted = [...v].sort((a, b) => b.version - a.version)
        setVersions(sorted)
        setSelectedVersionId(sorted[0]?.id ?? '')
      })
      .catch(() => {
        if (!cancelled) setVersions([])
      })
    return () => {
      cancelled = true
    }
  }, [token, roomId, file.relPath])

  const selectedVersion = useMemo(
    () => versions.find((v) => v.id === selectedVersionId) ?? null,
    [versions, selectedVersionId],
  )

  async function handleDownloadCurrent(): Promise<void> {
    if (!token) return
    try {
      await downloadFile(token, file.downloadUrl, file.name)
    } catch {
      // ignore — button simply does nothing on failure
    }
  }

  async function handleDownloadVersion(version: FileVersion): Promise<void> {
    if (!token) return
    try {
      await downloadFile(token, version.downloadUrl, file.name)
    } catch {
      // ignore
    }
  }

  return (
    <aside className={`file-preview-pane${fullscreen ? ' file-preview-pane-fullscreen' : ''}`}>
      <div className="file-preview-header">
        <div className="file-preview-header-info">
          <div className="file-preview-name" title={file.relPath}>
            {file.name}
          </div>
          <div className="file-preview-meta">{formatBytes(file.size)}</div>
        </div>

        {onEdit && (
          <button className="file-preview-edit" onClick={onEdit}>
            编辑
          </button>
        )}

        <button
          className="file-preview-fullscreen"
          onClick={() => setFullscreen((v) => !v)}
          aria-label={fullscreen ? '还原' : '全屏预览'}
          title={fullscreen ? '还原' : '全屏预览'}
        >
          <FullscreenGlyph active={fullscreen} />
        </button>

        <button className="file-preview-close" onClick={onClose} aria-label="关闭预览">
          <IconClose size={16} />
        </button>
      </div>

      <div className="file-preview-body">
        {loading && <PreviewSkeleton />}
        {!loading && error && <div className="file-preview-hint file-preview-error">{error}</div>}
        {!loading && !error && preview && (
          <PreviewContent preview={preview} assetUrl={assetUrl} onDownload={handleDownloadCurrent} />
        )}
      </div>

      {versions.length > 0 && (
        <div className="file-preview-history">
          <button
            className="file-preview-history-toggle"
            onClick={() => setHistoryOpen((v) => !v)}
            aria-expanded={historyOpen}
          >
            版本历史
            <span className="file-preview-history-count">{versions.length}</span>
          </button>
          {historyOpen && (
            <div className="file-preview-history-list">
              {versions.map((v) => (
                <div
                  className={`file-preview-history-row${v.id === selectedVersionId ? ' file-preview-history-row-active' : ''}`}
                  key={v.id}
                  onClick={() => setSelectedVersionId(v.id)}
                >
                  <span className="file-preview-history-version">v{v.version}</span>
                  <span className="file-preview-history-time">{formatClock(v.createdAt)}</span>
                  <span className="file-preview-history-size">{formatBytes(v.size)}</span>
                  <button
                    className="file-preview-history-download"
                    onClick={(e) => {
                      e.stopPropagation()
                      void handleDownloadVersion(v)
                    }}
                    aria-label={`下载 v${v.version}`}
                  >
                    <IconDownload size={13} />
                  </button>
                </div>
              ))}
              {selectedVersion && (
                <div className="file-preview-history-hint">
                  当前选中 v{selectedVersion.version} · {formatClock(selectedVersion.createdAt)}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </aside>
  )
}

function PreviewSkeleton(): React.ReactElement {
  return (
    <div className="file-preview-skeleton">
      <span className="cm-skeleton" style={{ height: 12, width: '55%' }} />
      <span className="cm-skeleton" style={{ height: 12, width: '85%' }} />
      <span className="cm-skeleton" style={{ height: 12, width: '70%' }} />
      <span className="cm-skeleton" style={{ height: 12, width: '90%' }} />
      <span className="cm-skeleton" style={{ height: 12, width: '40%' }} />
    </div>
  )
}

function PreviewContent({
  preview,
  assetUrl,
  onDownload,
}: {
  preview: FilePreview
  assetUrl: string | null
  onDownload: () => void
}): React.ReactElement {
  if (preview.kind === 'pdf') {
    if (!assetUrl) return <PreviewSkeleton />
    return <iframe className="file-preview-pdf" src={assetUrl} title={preview.relPath} />
  }

  if (preview.kind === 'image') {
    if (!assetUrl) return <PreviewSkeleton />
    return (
      <div className="file-preview-image-wrap">
        <img className="file-preview-image" src={assetUrl} alt={preview.relPath} />
      </div>
    )
  }

  if (preview.kind === 'text') {
    return <pre className="file-preview-text">{preview.text}</pre>
  }

  return (
    <div className="file-preview-none">
      <div className="file-preview-hint">{preview.error ? preview.error : '此文件类型暂不支持预览'}</div>
      <button className="file-preview-download-btn" onClick={onDownload}>
        <IconDownload size={14} />
        下载文件
      </button>
    </div>
  )
}
