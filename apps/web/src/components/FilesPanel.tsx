import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FilePartition, WorkspaceFile } from '@shared/protocol'
import { useApp } from '../store/AppContext'
import { downloadFile } from '../api'
import * as sharedFolderApi from '../sharedFolderApi'
import { formatBytes, formatClock } from '../utils/format'
import { artProps } from '../avatars'
import { useResolvedTheme } from '../theme'
import FileBadge from './FileBadge'
import { IconClose, IconDownload, IconMore, IconPaperclip, IconTrash } from './Icons'
import FilePreviewPane from './FilePreviewPane'
import OfficeEditor from './OfficeEditor'
import '../styles/filesPanel.css'

// The list is refetched periodically while the panel is open so lock badges
// (held by other people, in another browser tab) don't go stale.
const REFRESH_INTERVAL_MS = 20_000

const PARTITIONS: { key: FilePartition; label: string; emptyTitle: string; emptyBody: string }[] = [
  { key: 'uploads', label: '上传', emptyTitle: '还没有人上传文件', emptyBody: '成员上传的素材会出现在这里，也可以直接拖进来。' },
  { key: 'outputs', label: '产出', emptyTitle: '还没有产出', emptyBody: 'agent 生成的文件会自动放在这里。' },
  { key: 'archive', label: '归档', emptyTitle: '还没有归档', emptyBody: '人工确认定稿的文件，从「移到」菜单里放进来保存。' },
]

function fileExt(name: string): string {
  const idx = name.lastIndexOf('.')
  if (idx < 0 || idx === name.length - 1) return ''
  return name.slice(idx + 1).toUpperCase()
}

function isLocked(file: WorkspaceFile): boolean {
  return !!file.lock && file.lock.expiresAt > Date.now()
}

export default function FilesPanel({ roomId, onClose }: { roomId: string; onClose: () => void }): React.ReactElement {
  const { state, actions } = useApp()
  const theme = useResolvedTheme()
  const token = state.token

  const [files, setFiles] = useState<WorkspaceFile[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  const [activePartition, setActivePartition] = useState<FilePartition>('uploads')
  const [previewFile, setPreviewFile] = useState<WorkspaceFile | null>(null)
  const [editingFile, setEditingFile] = useState<WorkspaceFile | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<WorkspaceFile | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [busyPath, setBusyPath] = useState<string | null>(null)
  /** 刚下载完的那一行 —— 播一次到手的微反馈，1.2 秒后自动清掉。 */
  const [downloadedPath, setDownloadedPath] = useState<string | null>(null)

  const [menuPath, setMenuPath] = useState<string | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)

  const [dragActive, setDragActive] = useState(false)
  const [uploading, setUploading] = useState(false)
  const dragCounter = useRef(0)

  const refresh = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (!token) return
      if (!opts?.silent) setLoading(true)
      try {
        const { files: next } = await sharedFolderApi.listFiles(token, roomId)
        setFiles(next)
        setError(null)
      } catch (err) {
        if (!opts?.silent) setError(err instanceof Error ? err.message : String(err))
      } finally {
        if (!opts?.silent) setLoading(false)
      }
    },
    [token, roomId],
  )

  useEffect(() => {
    void refresh()
  }, [refresh])

  useEffect(() => {
    if (!token) return
    const timer = window.setInterval(() => void refresh({ silent: true }), REFRESH_INTERVAL_MS)
    return () => window.clearInterval(timer)
  }, [token, refresh])

  // Switching rooms invalidates whatever file was open.
  useEffect(() => {
    setPreviewFile(null)
    setEditingFile(null)
    setActivePartition('uploads')
    setDeleteTarget(null)
    setMenuPath(null)
  }, [roomId])

  // ⋯ menu: close on outside click or Escape, mirrors the pattern RoomList
  // uses for its own per-row menu.
  useEffect(() => {
    if (!menuPath) return
    function handleClick(e: MouseEvent): void {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuPath(null)
    }
    function handleKeyDown(e: KeyboardEvent): void {
      if (e.key === 'Escape') setMenuPath(null)
    }
    document.addEventListener('mousedown', handleClick)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handleClick)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [menuPath])

  const grouped = useMemo(() => {
    const map: Record<FilePartition, WorkspaceFile[]> = { uploads: [], outputs: [], archive: [] }
    for (const f of files) {
      if (map[f.partition]) map[f.partition].push(f)
    }
    return map
  }, [files])

  const activeFiles = grouped[activePartition]
  const activeMeta = PARTITIONS.find((p) => p.key === activePartition)!

  function openPreview(file: WorkspaceFile): void {
    setEditingFile(null)
    setPreviewFile(file)
  }

  function openEditor(file: WorkspaceFile): void {
    setPreviewFile(null)
    setEditingFile(file)
  }

  function closeEditor(): void {
    setEditingFile(null)
    void refresh({ silent: true })
  }

  async function handleDownload(file: WorkspaceFile, e: React.SyntheticEvent): Promise<void> {
    e.stopPropagation()
    if (!token) return
    try {
      await downloadFile(token, file.downloadUrl, file.name)
      // 到手了：给这一行打个短暂的标记，CSS 播一次暖色涟漪就收。
      // 失败不打标记 —— 没反馈就是没成功，界面不说谎。
      setDownloadedPath(file.relPath)
      window.setTimeout(() => setDownloadedPath((p) => (p === file.relPath ? null : p)), 1200)
    } catch {
      // ignore — the button simply does nothing on failure
    }
  }

  async function handleMove(file: WorkspaceFile, partition: FilePartition): Promise<void> {
    if (!token || partition === file.partition) return
    setMenuPath(null)
    setBusyPath(file.relPath)
    setActionError(null)
    try {
      const { file: moved } = await sharedFolderApi.moveFile(token, roomId, file.relPath, partition)
      setFiles((prev) => prev.map((f) => (f.relPath === moved.relPath ? moved : f)))
      if (previewFile?.relPath === moved.relPath) setPreviewFile(moved)
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusyPath(null)
    }
  }

  async function handleConfirmDelete(): Promise<void> {
    if (!token || !deleteTarget) return
    setDeleteBusy(true)
    setActionError(null)
    try {
      await sharedFolderApi.deleteFile(token, roomId, deleteTarget.relPath)
      setFiles((prev) => prev.filter((f) => f.relPath !== deleteTarget.relPath))
      if (previewFile?.relPath === deleteTarget.relPath) setPreviewFile(null)
      if (editingFile?.relPath === deleteTarget.relPath) setEditingFile(null)
      setDeleteTarget(null)
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err))
    } finally {
      setDeleteBusy(false)
    }
  }

  async function handleUpload(fileList: FileList | File[]): Promise<void> {
    const list = Array.from(fileList)
    if (list.length === 0) return
    setUploading(true)
    setActionError(null)
    try {
      for (const file of list) {
        // Sequential on purpose: several concurrent multipart POSTs against the
        // same room racing each other buys nothing and makes partial-failure
        // reporting murkier.
        await actions.uploadFile(file)
      }
      await refresh({ silent: true })
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err))
    } finally {
      setUploading(false)
    }
  }

  function handleDragOver(e: React.DragEvent): void {
    e.preventDefault()
  }

  function handleDragEnter(e: React.DragEvent): void {
    e.preventDefault()
    dragCounter.current += 1
    if (e.dataTransfer.types.includes('Files')) setDragActive(true)
  }

  function handleDragLeave(e: React.DragEvent): void {
    e.preventDefault()
    dragCounter.current = Math.max(0, dragCounter.current - 1)
    if (dragCounter.current === 0) setDragActive(false)
  }

  function handleDrop(e: React.DragEvent): void {
    e.preventDefault()
    dragCounter.current = 0
    setDragActive(false)
    if (e.dataTransfer.files.length > 0) void handleUpload(e.dataTransfer.files)
  }

  function handleFileInputChange(e: React.ChangeEvent<HTMLInputElement>): void {
    const list = e.target.files
    e.target.value = ''
    if (list && list.length > 0) void handleUpload(list)
  }

  return (
    <>
      {previewFile && (
        <FilePreviewPane
          roomId={roomId}
          file={previewFile}
          onClose={() => setPreviewFile(null)}
          onEdit={previewFile.editable ? () => openEditor(previewFile) : undefined}
        />
      )}
      {editingFile && <OfficeEditor key={editingFile.relPath} roomId={roomId} file={editingFile} onClose={closeEditor} />}

      {/* Preview/editor already stack a wide pane next to the chat column and
          the roster rail; keeping the file list open at the same time has
          pushed the page into horizontal overflow on ordinary desktop widths.
          One focused pane at a time — closing the preview/editor brings the
          list back. */}
      {!previewFile && !editingFile && (
      <aside className="files-panel">
        <div className="files-panel-header">
          <span className="files-panel-title">文件</span>
          <button className="files-panel-close" onClick={onClose} aria-label="收起">
            <IconClose size={16} />
          </button>
        </div>

        <div className="files-panel-tabs">
          {PARTITIONS.map((p) => (
            <button
              key={p.key}
              className={`files-panel-tab${activePartition === p.key ? ' files-panel-tab-active' : ''}`}
              onClick={() => setActivePartition(p.key)}
            >
              {p.label}
              <span className="files-panel-tab-count">{grouped[p.key].length}</span>
            </button>
          ))}
        </div>

        <label
          className={`files-panel-dropzone${dragActive ? ' files-panel-dropzone-active' : ''}${uploading ? ' files-panel-dropzone-busy' : ''}`}
          onDragOver={handleDragOver}
          onDragEnter={handleDragEnter}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
        >
          <IconPaperclip size={16} className="files-panel-dropzone-icon" />
          <span className="files-panel-dropzone-text">
            {uploading ? '正在上传…' : '拖拽文件到这里，或点击上传'}
          </span>
          <input
            type="file"
            multiple
            className="files-panel-dropzone-input"
            onChange={handleFileInputChange}
            disabled={uploading}
          />
        </label>

        {actionError && (
          <div className="files-panel-action-error">
            {actionError}
            <button className="files-panel-action-error-dismiss" onClick={() => setActionError(null)} aria-label="关闭">
              <IconClose size={13} />
            </button>
          </div>
        )}

        <div className="files-panel-list">
          {loading && (
            <div className="files-panel-skeletons">
              {[0, 1, 2].map((i) => (
                <div className="files-panel-skeleton-row" key={i}>
                  <span className="cm-skeleton" style={{ width: 28, height: 28, borderRadius: 'var(--radius-sm)' }} />
                  <span className="files-panel-skeleton-lines">
                    <span className="cm-skeleton" style={{ height: 10, width: '70%' }} />
                    <span className="cm-skeleton" style={{ height: 9, width: '40%' }} />
                  </span>
                </div>
              ))}
            </div>
          )}
          {!loading && error && <div className="files-panel-hint files-panel-error">{error}</div>}
          {!loading && !error && activeFiles.length === 0 && (
            <div className="files-panel-empty">
              <img {...artProps('emptyFolder', theme, 'files-panel-empty-plate')} alt="" />
              <div className="files-panel-empty-title">{activeMeta.emptyTitle}</div>
              <div className="files-panel-empty-body">{activeMeta.emptyBody}</div>
            </div>
          )}
          {!loading &&
            !error &&
            activeFiles.map((file) => {
              const locked = isLocked(file)
              const busy = busyPath === file.relPath
              const ext = fileExt(file.name)
              const menuOpen = menuPath === file.relPath
              const otherPartitions = PARTITIONS.filter((p) => p.key !== file.partition)
              return (
                // The list only renders while neither preview nor editor is
                // open (see the wrapping condition above — one focused pane
                // at a time keeps the app shell from overflowing), so there
                // is never an "active" row to highlight here.
                <div
                  className={`files-panel-item${downloadedPath === file.relPath ? ' files-panel-item-downloaded' : ''}`}
                  key={file.relPath}
                  onClick={() => openPreview(file)}
                >
                  {/*
                    文件终于有了长相：按扩展名映射到一张方形小版画（卷轴 / 账册 /
                    画架 / 火漆印 / 卷角白纸），认不出的扩展名落到通用那张，
                    永远有图、不会开天窗。见 avatars.ts 的 fileBadgeUrl。
                  */}
                  <FileBadge name={file.name} className="files-panel-item-badge" />
                  <div className="files-panel-item-main">
                    <div className="files-panel-item-name" title={file.relPath}>
                      {file.name}
                    </div>
                    <div className="files-panel-item-meta">
                      {ext && <span className="cm-chip cm-chip-sm cm-chip-mono files-panel-item-ext">{ext}</span>}
                      <span>{formatBytes(file.size)}</span>
                      <span>{formatClock(file.mtime)}</span>
                      {locked && <span className="files-panel-lock-badge">{file.lock!.userName} 正在编辑</span>}
                    </div>
                  </div>

                  <div className="files-panel-item-actions" onClick={(e) => e.stopPropagation()}>
                    <button
                      className="files-panel-item-primary"
                      disabled={busy}
                      onClick={(e) => {
                        if (file.editable) {
                          e.stopPropagation()
                          openEditor(file)
                        } else {
                          void handleDownload(file, e)
                        }
                      }}
                    >
                      {file.editable ? '编辑' : '下载'}
                    </button>

                    <div className="files-panel-item-menu-wrap" ref={menuOpen ? menuRef : undefined}>
                      <button
                        className="files-panel-item-more"
                        disabled={busy}
                        onClick={() => setMenuPath(menuOpen ? null : file.relPath)}
                        aria-label="更多操作"
                        aria-expanded={menuOpen}
                      >
                        <IconMore size={15} />
                      </button>
                      {menuOpen && (
                        <div className="files-panel-item-menu" role="menu">
                          {file.editable && (
                            <button
                              className="files-panel-item-menu-item"
                              role="menuitem"
                              onClick={(e) => {
                                setMenuPath(null)
                                void handleDownload(file, e)
                              }}
                            >
                              <IconDownload size={14} />
                              下载
                            </button>
                          )}
                          {otherPartitions.map((p) => (
                            <button
                              key={p.key}
                              className="files-panel-item-menu-item"
                              role="menuitem"
                              onClick={() => void handleMove(file, p.key)}
                            >
                              移到「{p.label}」
                            </button>
                          ))}
                          <button
                            className="files-panel-item-menu-item files-panel-item-menu-item-danger"
                            role="menuitem"
                            onClick={() => {
                              setMenuPath(null)
                              setDeleteTarget(file)
                            }}
                          >
                            <IconTrash size={14} />
                            删除
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )
            })}
        </div>
      </aside>
      )}

      {deleteTarget && (
        <div
          className="files-panel-delete-overlay"
          onClick={(e) => {
            if (e.target === e.currentTarget && !deleteBusy) setDeleteTarget(null)
          }}
        >
          <div className="files-panel-delete-panel" role="dialog" aria-modal="true" aria-label="删除文件确认">
            <div className="files-panel-delete-title">删除「{deleteTarget.name}」？</div>
            <div className="files-panel-delete-body">删除后可以从版本历史里恢复，但不会再出现在文件列表中。</div>
            <div className="files-panel-delete-actions">
              <button className="files-panel-delete-cancel" onClick={() => setDeleteTarget(null)} disabled={deleteBusy}>
                取消
              </button>
              <button className="files-panel-delete-confirm" onClick={handleConfirmDelete} disabled={deleteBusy}>
                {deleteBusy ? '删除中…' : '确认删除'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
