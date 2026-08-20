import React, { useEffect, useMemo, useState } from 'react'
import type { FilePreview, FileVersion, WorkspaceFile } from '@shared/protocol'
import { useApp } from '../store/AppContext'
import * as api from '../api'
import { ApiError, downloadFile } from '../api'
import { formatBytes, formatClock } from '../utils/format'
import { IconAlert, IconClose, IconDownload } from './Icons'
import '../styles/filePreview.css'

/** Shared copy for "the doc-conversion infrastructure is down" — mirrors the
 * same string in OfficeEditor.tsx, one sentence the user can act on (总控台)
 * instead of the raw `Preview conversion failed: fetch failed` this used to
 * surface (see apps/server/src/preview/index.ts's `isDocServiceUnavailableError`). */
const DOC_SERVICE_DOWN_MESSAGE = '文档服务未启动 —— 请在总控台启动文档服务后重试'

/**
 * 全屏切换的一对小图标 —— 展开角标 / 收拢角标。
 *
 * 没有放进 `components/Icons.tsx`：这次改动的边界不含那个文件，
 * 两个组件（这里与 OfficeEditor）各自内联一份。
 *
 * 2026-08-16 从手画描边角标换成 Phosphor「corners-out」（未全屏，点了展开）／
 * 「corners-in」（已全屏，点了收拢），path 数据取自 @phosphor-icons/core@2.1.1
 * （MIT）。四个纯直角记号，没有物件结构可言，跟 Icons.tsx 里 plus/x 一类判定一致
 * ——单层 currentColor，不套 duotone 底形层。
 */
function FullscreenGlyph({ active, size = 14 }: { active: boolean; size?: number }): React.ReactElement {
  const svgProps = {
    width: size,
    height: size,
    viewBox: '0 0 256 256',
    'aria-hidden': true,
    focusable: false,
  }
  return active ? (
    <svg {...svgProps}>
      <path
        fill="currentColor"
        d="M152,96V48a8,8,0,0,1,16,0V88h40a8,8,0,0,1,0,16H160A8,8,0,0,1,152,96ZM96,152H48a8,8,0,0,0,0,16H88v40a8,8,0,0,0,16,0V160A8,8,0,0,0,96,152Zm112,0H160a8,8,0,0,0-8,8v48a8,8,0,0,0,16,0V168h40a8,8,0,0,0,0-16ZM96,40a8,8,0,0,0-8,8V88H48a8,8,0,0,0,0,16H96a8,8,0,0,0,8-8V48A8,8,0,0,0,96,40Z"
      />
    </svg>
  ) : (
    <svg {...svgProps}>
      <path
        fill="currentColor"
        d="M216,48V88a8,8,0,0,1-16,0V56H168a8,8,0,0,1,0-16h40A8,8,0,0,1,216,48ZM88,200H56V168a8,8,0,0,0-16,0v40a8,8,0,0,0,8,8H88a8,8,0,0,0,0-16Zm120-40a8,8,0,0,0-8,8v32H168a8,8,0,0,0,0,16h40a8,8,0,0,0,8-8V168A8,8,0,0,0,208,160ZM88,40H48a8,8,0,0,0-8,8V88a8,8,0,0,0,16,0V56H88a8,8,0,0,0,0-16Z"
      />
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
  const [errorCode, setErrorCode] = useState<string | null>(null)
  const [assetUrl, setAssetUrl] = useState<string | null>(null)
  // Bumped by the "重试" button on a load failure — re-runs the fetch effect
  // below without needing to close and reopen the preview pane.
  const [retryTick, setRetryTick] = useState(0)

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
    setErrorCode(null)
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
        if (cancelled) return
        // `doc_service_down` (see preview/index.ts + routes/preview.ts) means
        // the room's Gotenberg/soffice conversion pipeline is unreachable —
        // usually docker/colima never started — not that this file is broken.
        if (err instanceof ApiError && err.code === 'doc_service_down') {
          setError(DOC_SERVICE_DOWN_MESSAGE)
          setErrorCode('doc_service_down')
        } else {
          setError(err instanceof Error ? err.message : String(err))
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [token, roomId, file.relPath, retryTick])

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
        {!loading && error && (
          <div className="file-preview-none">
            {errorCode === 'doc_service_down' && <IconAlert size={20} className="file-preview-error" />}
            <div className="file-preview-hint file-preview-error">{error}</div>
            <button className="file-preview-download-btn" onClick={() => setRetryTick((n) => n + 1)}>
              重试
            </button>
          </div>
        )}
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
