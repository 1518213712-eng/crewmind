/*
 * 合并转发的收缩卡 + 查看器（微信式）。
 *
 * ---------------------------------------------------------------------------
 * 为什么是"一张卡"而不是"把 N 条记录摊进群里"
 * ---------------------------------------------------------------------------
 * 转发 20 条聊天记录如果直接摊开，接收方的群会被别人的对话淹掉，而且分不清
 * 哪些是这个群说的话、哪些是搬进来的。收缩卡把整包记录压成**一条消息**：
 * 群的节奏不变，想看的人点开看。这就是微信的做法，理由也一样。
 *
 * ---------------------------------------------------------------------------
 * 文件在哪
 * ---------------------------------------------------------------------------
 * `ForwardedRecordItem.file.relPath` 指向的是 **当前房间**（目标房）工作区里的
 * 副本 —— 服务端在转发时把文件复制过来了（见 protocol.ts 转发那一节：
 * "the target room must never need read access to the source room's history"）。
 * 所以查看器里的下载用的是**这条转发消息所在房间**的 id，绝不是源房。
 *
 * ---------------------------------------------------------------------------
 * 降级
 * ---------------------------------------------------------------------------
 * 服务端给这条消息写了 `text = "[聊天记录] 「X」的聊天记录"` 作为老客户端的
 * 兜底。**有卡就不显示 text** —— 两个一起显示等于把同一件事说两遍。
 * 判断在 ChatMessageBubble 里（`message.forward ? 卡 : 正文`）。
 */

import React, { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import type { ForwardBundle, ForwardedRecordItem } from '@shared/protocol'
import { useApp } from '../store/AppContext'
import { downloadFile, roomFileDownloadUrl } from '../api'
import { formatBytes, formatClock } from '../utils/format'
import { IconClose, IconDownload, IconForward } from './Icons'
import FileBadge from './FileBadge'
import ImageBubble, { isImageFile } from './ImageBubble'
import '../styles/forward.css'

/** 收缩卡上预览几行。三行是"够判断这是哪段对话"与"不喧宾夺主"的平衡点。 */
const PREVIEW_LINES = 3

function previewTextOf(record: ForwardedRecordItem): string {
  if (record.file) return record.text === record.file.name ? `[文件] ${record.file.name}` : record.text
  return record.text
}

export default function ForwardCard({
  bundle,
  roomId,
}: {
  bundle: ForwardBundle
  /** 这条转发消息所在的房间 —— 随行文件的副本就在它的工作区里。 */
  roomId: string
}): React.ReactElement {
  const [open, setOpen] = useState(false)
  const preview = bundle.records.slice(0, PREVIEW_LINES)

  return (
    <>
      <button type="button" className="fwd-card cm-sheen" onClick={() => setOpen(true)} title="查看聊天记录">
        <span className="fwd-card-head">
          <IconForward size={13} />
          <span className="fwd-card-title" title={bundle.title}>
            {bundle.title}
          </span>
        </span>
        <span className="fwd-card-lines">
          {preview.map((record, i) => (
            <span className="fwd-card-line" key={i}>
              <span className="fwd-card-line-who">{record.senderName}：</span>
              <span className="fwd-card-line-text">{previewTextOf(record)}</span>
            </span>
          ))}
        </span>
        <span className="fwd-card-foot">共 {bundle.records.length} 条</span>
      </button>

      {open && <ForwardViewer bundle={bundle} roomId={roomId} onClose={() => setOpen(false)} />}
    </>
  )
}

/** 只读的记录查看器。形态照抄主流的消息行，但没有任何交互（不能回、不能选）。 */
function ForwardViewer({
  bundle,
  roomId,
  onClose,
}: {
  bundle: ForwardBundle
  roomId: string
  onClose: () => void
}): React.ReactElement {
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent): void {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  return createPortal(
    <div
      className="fwd-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="fwd-panel" role="dialog" aria-modal="true" aria-label={bundle.title}>
        <header className="fwd-panel-head">
          <div className="fwd-panel-title-wrap">
            <h2 className="fwd-panel-title" title={bundle.title}>
              {bundle.title}
            </h2>
            <p className="fwd-panel-sub">
              来自「{bundle.sourceRoomName}」 · 共 {bundle.records.length} 条
            </p>
          </div>
          <button type="button" className="fwd-panel-close" onClick={onClose} aria-label="关闭">
            <IconClose size={16} />
          </button>
        </header>

        <div className="fwd-panel-body">
          {bundle.records.map((record, i) => (
            <ForwardRecordRow key={i} record={record} roomId={roomId} />
          ))}
        </div>
      </div>
    </div>,
    document.body,
  )
}

function ForwardRecordRow({
  record,
  roomId,
}: {
  record: ForwardedRecordItem
  roomId: string
}): React.ReactElement {
  const { state } = useApp()
  const token = state.token
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const file = record.file
  const downloadUrl = file ? roomFileDownloadUrl(roomId, file.relPath) : null
  // 文件消息的 text 就是文件名（见上传路由），再显示一行等于重复。
  const showText = record.text.trim().length > 0 && !(file && record.text === file.name)

  async function handleDownload(): Promise<void> {
    if (!token || !file || !downloadUrl || busy) return
    setBusy(true)
    setError(null)
    try {
      await downloadFile(token, downloadUrl, file.name)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  if (record.kind === 'system') {
    return <div className="fwd-record-system">{record.text}</div>
  }

  return (
    <div className="fwd-record">
      <div className="fwd-record-head">
        <span className="fwd-record-who">{record.senderName}</span>
        {record.kind === 'agent' && <span className="fwd-record-tag">同事</span>}
        <span className="fwd-record-time">{formatClock(record.sentAt)}</span>
      </div>
      {showText && <div className="fwd-record-text msg-prose">{record.text}</div>}
      {file && downloadUrl && (
        isImageFile(file.name) ? (
          <ImageBubble name={file.name} downloadUrl={downloadUrl} />
        ) : (
          <div className="fwd-record-file">
            <FileBadge name={file.name} className="fwd-record-badge" />
            <div className="fwd-record-file-info">
              <div className="fwd-record-file-name" title={file.relPath}>
                {file.name}
              </div>
              <div className="fwd-record-file-meta">
                <span>{formatBytes(file.size)}</span>
                {error && <span className="fwd-record-file-error">下载失败：{error}</span>}
              </div>
            </div>
            <button
              type="button"
              className="fwd-record-download"
              onClick={() => void handleDownload()}
              disabled={!token || busy}
            >
              <IconDownload size={13} />
              {busy ? '下载中…' : '下载'}
            </button>
          </div>
        )
      )}
    </div>
  )
}
