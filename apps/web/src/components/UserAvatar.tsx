/*
 * 人类成员的头像 —— 全站唯一一处「User.avatar → 一个可见的头像」的翻译。
 *
 * 协议里 `User.avatar` 有三种形态（见 protocol.ts）：
 *
 *   `preset:<id>`  → 本地预置素材，一次字符串拼接，零请求
 *   服务端 URL      → 上传的头像，**要 Bearer 头**，走 authImage 的 blob 缓存
 *   缺省           → 现有的姓名首字牌（v3 起就是人 / 非人的一眼区分）
 *
 * 三种形态都吐**同一套 class**，所以调用点原来写 `<span className="mp-avatar">`
 * 的地方换成 `<UserAvatar className="mp-avatar">` 就行，CSS 一行不用改。
 * 首字牌分支会额外带上 `initialClassName`（消息行那种"字母牌要有底色"的样式）。
 *
 * 加载中 / 加载失败一律**退回首字牌**，不放骨架屏：头像是 36px 的东西，
 * 一个闪一下的灰块比一个稳定的字母牌更吵。
 *
 * `clickable`（新增）：点头像弹出一张轻量资料卡——名字 + 在线状态，仅此
 * 而已（人类成员没有 agent 那样的档案可看，硬造更多字段不如不加）。
 * 卡片 portal 到 body，不受调用处任何祖先的 overflow/display 影响，跟
 * ColleagueRail.tsx 的 openColleagueProfile 是同一条纪律。
 */

import React, { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { useApp } from '../store/AppContext'
import { useAuthImage } from '../authImage'
import { humanInitial, isUploadedAvatar, presetAvatarUrl } from '../avatars'
import { IconClose } from './Icons'
import '../styles/userCard.css'

export interface UserAvatarProps {
  name: string
  /** `User.avatar`。省略 = 首字牌。 */
  avatar?: string | null
  /** 形态类（尺寸、圆角）。两个分支都会带上。 */
  className?: string
  /** 只加在首字牌分支上的类（现有的 `*-avatar-initial` 这类）。 */
  initialClassName?: string
  title?: string
  /** 点击打开轻量资料卡（名字 + 在线状态）。省略 = 保持原样，纯展示。 */
  clickable?: boolean
  /** 仅 `clickable` 时使用：这个人当下在不在线，由调用方算好传入。 */
  online?: boolean
}

function AvatarBody({
  src,
  name,
  className,
  initialClassName,
  title,
}: {
  src: string | null
  name: string
  className?: string
  initialClassName?: string
  title?: string
}): React.ReactElement {
  if (src) {
    return <img className={className} src={src} alt="" title={title} draggable={false} />
  }
  return (
    <span className={[className, initialClassName].filter(Boolean).join(' ')} title={title} aria-hidden>
      {humanInitial(name)}
    </span>
  )
}

/** 轻量资料卡——名字 + 在线状态，居中小卡片，两端断点通用（不必像 ColleagueProfile 那样全屏，信息量本来就只有一行）。 */
function UserCardPopover({
  name,
  src,
  online,
  onClose,
}: {
  name: string
  src: string | null
  online?: boolean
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
      className="ucard-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="ucard-card" role="dialog" aria-modal="true" aria-label={`${name} 的资料`}>
        <button type="button" className="ucard-close" onClick={onClose} aria-label="关闭">
          <IconClose size={16} />
        </button>
        <AvatarBody src={src} name={name} className="ucard-avatar" initialClassName="ucard-avatar-initial" />
        <div className="ucard-name">{name}</div>
        {online !== undefined && (
          <div className={`ucard-status${online ? ' ucard-status-online' : ''}`}>
            <span className="ucard-status-dot" aria-hidden />
            {online ? '在线' : '离线'}
          </div>
        )}
      </div>
    </div>,
    document.body,
  )
}

export default function UserAvatar({
  name,
  avatar,
  className,
  initialClassName,
  title,
  clickable,
  online,
}: UserAvatarProps): React.ReactElement {
  const { state } = useApp()
  const presetUrl = presetAvatarUrl(avatar)
  // 只有"上传的头像"才需要走鉴权取字节；preset 是本地静态资源。
  const remoteUrl = !presetUrl && isUploadedAvatar(avatar) ? avatar : null
  const remote = useAuthImage(remoteUrl, state.token)
  const src = presetUrl ?? remote.src

  const [cardOpen, setCardOpen] = useState(false)

  if (!clickable) {
    return <AvatarBody src={src} name={name} className={className} initialClassName={initialClassName} title={title} />
  }

  return (
    <>
      <button
        type="button"
        className="ucard-avatar-btn"
        onClick={() => setCardOpen(true)}
        title={title ?? `查看 ${name} 的资料`}
        aria-label={`查看 ${name} 的资料`}
      >
        <AvatarBody src={src} name={name} className={className} initialClassName={initialClassName} />
      </button>
      {cardOpen && <UserCardPopover name={name} src={src} online={online} onClose={() => setCardOpen(false)} />}
    </>
  )
}
