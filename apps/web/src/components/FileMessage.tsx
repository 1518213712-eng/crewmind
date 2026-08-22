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
 * v4.1 补了两件事，都没有新增形态：
 *   · **数据源多了一路**：上传现在产生带 `file` 载荷的**真消息**（协议里的
 *     `ChatMessage.file`），不再只有 `file_uploaded` 事件。两路都渲染成这里
 *     的同一种行 —— 历史回放里两种都在，用户不该看出区别。
 *   · **图片内联显示**：扩展名是图片时，"那件东西"是图本身而不是文件卡
 *     （见 ImageBubble）。仍然是文件消息，只是长得像张图。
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
import ImageBubble, { isImageFile } from './ImageBubble'
import UserAvatar from './UserAvatar'
import { openColleagueProfile } from './ColleagueRail'
import '../styles/fileMessage.css'

/**
 * P2 修复：文件卡主体点了没反应——之前只有下载按钮可点。卡片主体点击
 * 现在广播这个事件，请求打开"这个房间里这个文件"的预览。落点在
 * RoomView.tsx（消息区打开预览的接线代码）：它已经持有 roomId 与
 * FilesPanel/FilePreviewPane 的挂载点，监听后把 filesOpen 打开、把这个
 * relPath 转交给 FilesPanel 的 focusRelPath，走文件面板同一条预览通道
 * ——不在这里另起一个预览浮层。事件名跟 REPLY_TARGET_EVENT /
 * EDIT_TARGET_EVENT（Timeline.tsx）同一个套路：定义在发起方，监听在
 * 落点。
 */
export const FILE_PREVIEW_EVENT = 'crewmind:open-file-preview'

export interface FilePreviewRequest {
  roomId: string
  relPath: string
}

/** 请求打开这个文件的预览抽屉（走文件面板同一条通道）。 */
export function openFilePreview(roomId: string, relPath: string): void {
  window.dispatchEvent(new CustomEvent<FilePreviewRequest>(FILE_PREVIEW_EVENT, { detail: { roomId, relPath } }))
}

export interface FileMessageSender {
  /** 决定头像形态：agent 是几何动物标记，人是自己的头像 / 姓名首字牌。 */
  kind: 'agent' | 'user'
  name: string
  /** agent 才有；人类的头像按 userId 从 store 里查当前值。 */
  avatarUrl?: string
  /**
   * 人类发送者的 id。有它才能画出这个人**当前**的头像 —— 消息里只快照了
   * 发送时的名字，没有头像（见 store 的 `users` 注释）。老的 `file_uploaded`
   * 事件只记了名字没记 id，所以这里是可选的。
   */
  userId?: string
  /**
   * agent 发送者的花名册 id——点头像开 ColleagueProfile 要用。管家发的文件
   * （kind === 'agent' 但其实是小柯）没有档案可看，这里就是 undefined，
   * 头像退回不可点（见 Timeline.tsx 两处构造 sender 的地方）。
   */
  agentMemberId?: string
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
  /**
   * 人类发送者当下在不在线——点头像弹出的轻量资料卡要用，由 Timeline.tsx
   * 从它已订阅的 roomData.presence 算好传下来（理由同 ChatMessageBubble
   * 的同名 prop：一条时间线可能有几百行文件消息，不值得每行各订阅一次
   * store）。agent 发送者不用这个字段。
   */
  online?: boolean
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
  online,
}: FileMessageProps): React.ReactElement {
  const { state } = useApp()
  const token = state.token
  const roomId = state.currentRoomId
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

  /** 卡片主体点击：打开预览（见上面 FILE_PREVIEW_EVENT 的注释）。没有当前
   * 房间 id 就没法定位到哪个群的哪份文件，静默不做——理论上不会发生
   * （文件消息本来就渲染在某个房间的时间线里）。 */
  function handleCardClick(): void {
    if (!roomId) return
    openFilePreview(roomId, relPath)
  }

  const asImage = isImageFile(name)
  // 名字是快照，头像是活的：按 id 取当前档案，取不到才退回消息里的名字。
  const senderUser = sender.userId ? state.users[sender.userId] : undefined

  return (
    <div className={`fm-row cm-enter${startsGroup ? '' : ' fm-row-cont'}`}>
      <div className="fm-avatar-slot">
        {startsGroup &&
          (sender.kind === 'agent' && sender.avatarUrl ? (
            sender.agentMemberId ? (
              <button
                type="button"
                className="fm-avatar-btn"
                onClick={() => openColleagueProfile(sender.agentMemberId!)}
                title={`查看 ${sender.name} 的档案`}
                aria-label={`查看 ${sender.name} 的档案`}
              >
                <img className="fm-avatar" src={sender.avatarUrl} alt="" draggable={false} />
              </button>
            ) : (
              <img className="fm-avatar" src={sender.avatarUrl} alt="" draggable={false} />
            )
          ) : (
            <UserAvatar
              name={sender.name}
              avatar={senderUser?.avatar}
              className="fm-avatar"
              initialClassName="fm-avatar-human"
              clickable={sender.kind === 'user' && !!sender.userId}
              online={online}
              userId={sender.userId}
            />
          ))}
      </div>

      <div className="fm-main">
        {startsGroup && (
          <div className="fm-head">
            <span className="fm-sender">{sender.name}</span>
            <span className="fm-time">{formatTime(createdAt)}</span>
          </div>
        )}

        {asImage ? (
          <ImageBubble name={name} downloadUrl={downloadUrl} />
        ) : (
          /*
            文件卡本体：类型徽章 + 文件名 + 机器信息 + 下载。
            cm-sheen（v5 起纯结构类）：v4 是 hover 时一道暖白斜光扫过卡面，
            v5 里 --sheen-line 已退役置零，扫光本身不再出现，这个类现在
            只剩 position:relative + overflow:hidden 的裁切作用，用来兜住
            圆角内容——组件不用为此改代码（global.css 里 .cm-sheen 的注释
            原话），继续留着就好，不是没清理干净的残留。
          */
          <div
            className="fm-card cm-sheen fm-card-clickable"
            // 跟 FilesPanel.tsx 的 .files-panel-item 同一个套路：纯 div
            // onClick，不是语义按钮——这是文件面板列表行本来就用的手法，
            // 卡片本体这里照抄，不另起一套无障碍处理。
            onClick={handleCardClick}
            title={`预览 ${name}`}
          >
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
              // 下载按钮保持独立：不能让点它也顺带触发卡片主体的预览打开。
              onClick={(e) => {
                e.stopPropagation()
                void handleDownload()
              }}
              disabled={!token || busy}
              title={`下载 ${name}`}
            >
              <IconDownload size={14} />
              {busy ? '下载中…' : '下载'}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
