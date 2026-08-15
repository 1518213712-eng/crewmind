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
 */

import React from 'react'
import { useApp } from '../store/AppContext'
import { useAuthImage } from '../authImage'
import { humanInitial, isUploadedAvatar, presetAvatarUrl } from '../avatars'

export interface UserAvatarProps {
  name: string
  /** `User.avatar`。省略 = 首字牌。 */
  avatar?: string | null
  /** 形态类（尺寸、圆角）。两个分支都会带上。 */
  className?: string
  /** 只加在首字牌分支上的类（现有的 `*-avatar-initial` 这类）。 */
  initialClassName?: string
  title?: string
}

export default function UserAvatar({
  name,
  avatar,
  className,
  initialClassName,
  title,
}: UserAvatarProps): React.ReactElement {
  const { state } = useApp()
  const presetUrl = presetAvatarUrl(avatar)
  // 只有"上传的头像"才需要走鉴权取字节；preset 是本地静态资源。
  const remoteUrl = !presetUrl && isUploadedAvatar(avatar) ? avatar : null
  const remote = useAuthImage(remoteUrl, state.token)

  const src = presetUrl ?? remote.src
  if (src) {
    return <img className={className} src={src} alt="" title={title} draggable={false} />
  }

  return (
    <span className={[className, initialClassName].filter(Boolean).join(' ')} title={title} aria-hidden>
      {humanInitial(name)}
    </span>
  )
}
