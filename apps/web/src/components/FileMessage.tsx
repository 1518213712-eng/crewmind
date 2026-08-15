/*
 * 文件消息（v3「IM 拟真」）—— 主流四形态之一。
 *
 * 一句话：**文件是被"发"出来的，不是任务的副产品。**
 *
 * v2 里，agent 产出的文件藏在任务卡的步骤列表中间，人上传的文件则是另一种
 * 独立的事件卡（FileEventCard）。同一件事——"群里多了个文件"——有两种长相，
 * 而且其中一种还得先展开一张卡才看得见。
 *
 * v3 统一成飞书那种文件消息：**头像 + 名字 + 一张文件卡**。
 * agent 发的和人发的用的是同一个组件、同一套样式，唯一的区别是发送者是谁 ——
 * 这正是"agent 就像一个个真实的人"这句话在界面上的样子。
 *
 * 下载走 api.downloadFile：downloadUrl 也要 Bearer 鉴权，一个裸 <a href> 带不上
 * 凭证（见 api.ts 的注释），所以这里取字节再交给浏览器保存。
 */

import React, { useState } from 'react'
import { useApp } from '../store/AppContext'
import { downloadFile } from '../api'
import { formatBytes, formatTime } from '../utils/format'
import { IconDownload } from './Icons'
import FileBadge from './FileBadge'
import '../styles/fileMessage.css'

export interface FileMessageSender {
  /** 决定头像形态：agent 是圆形标记，人是姓名首字字母牌。 */
  kind: 'agent' | 'user'
  name: string
  /** agent 才有；人类用 name 的首字。 */
  avatarUrl?: string
}

export interface FileMessageProps {
  sender: FileMessageSender
  name: string
  relPath: string
  size: number
  downloadUrl: string
  createdAt: number
  /** 有版本号时显示 vN（编辑产生的新版本）。 */
  version?: number
  /** 同一个人连着发的第二个文件不再重复头像与名字。 */
  startsGroup: boolean
}

export default function FileMessage({
  sender,
  name,
  relPath,
  size,
  downloadUrl,
  createdAt,
  version,
  startsGroup,
}: FileMessageProps): React.ReactElement {
  const { state } = useApp()
  const token = state.token
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleDownload(): Promise<void> {
    if (!token || busy) return
    setBusy(true)
    setError(null)
    try {
      await downloadFile(token, downloadUrl, version ? `v${version}-${name}` : name)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={`fm-row cm-enter${startsGroup ? '' : ' fm-row-cont'}`}>
      <div className="fm-avatar-slot">
        {startsGroup &&
          (sender.kind === 'agent' && sender.avatarUrl ? (
            <img className="fm-avatar" src={sender.avatarUrl} alt="" draggable={false} />
          ) : (
            <span className="fm-avatar fm-avatar-human">{sender.name.trim().slice(0, 1).toUpperCase()}</span>
          ))}
      </div>

      <div className="fm-main">
        {startsGroup && (
          <div className="fm-head">
            <span className="fm-sender">{sender.name}</span>
            <span className="fm-time">{formatTime(createdAt)}</span>
          </div>
        )}

        {/* 文件卡本体：类型徽章 + 文件名 + 机器信息 + 下载 */}
        {/*
          cm-sheen：hover 时一道暖白斜光扫过卡面，**只播一次**。
          文件卡是主流里唯一"物件感"最强的东西，值得这一下；
          消息气泡不给（几十上百条同时扫光会乱）。
        */}
        <div className="fm-card cm-sheen">
          <FileBadge name={name} className="fm-badge" />
          <div className="fm-info">
            <div className="fm-name" title={relPath}>
              {name}
            </div>
            <div className="fm-meta">
              <span className="fm-size">{formatBytes(size)}</span>
              {version !== undefined && <span className="fm-version">v{version}</span>}
              {error && <span className="fm-error">下载失败：{error}</span>}
            </div>
          </div>
          <button
            className="fm-download"
            onClick={handleDownload}
            disabled={!token || busy}
            title={`下载 ${name}`}
          >
            <IconDownload size={14} />
            {busy ? '下载中…' : '下载'}
          </button>
        </div>
      </div>
    </div>
  )
}
