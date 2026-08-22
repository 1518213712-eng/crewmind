/*
 * 账号设置 —— the personal half of account management.
 *
 * Deliberately still a small overlay on the chat side rather than a page in the
 * admin console: changing your own password is something every member does and
 * no member needs a whole screen for. The ADMIN half — resetting somebody
 * else's password, minting invite codes — moved into the console's 成员与邀请
 * page, so the two never get confused for each other again.
 *
 * There is no "forgot password" flow to link to: a self-hosted server sends no
 * mail. Anyone locked out has to ask an admin, and that is what the footnote
 * says instead of a dead link.
 */

import React, { useEffect, useRef, useState } from 'react'
import * as api from '../api'
import { ApiError } from '../api'
import { useApp } from '../store/AppContext'
import { IconAdmin } from './admin/icons'
import { IconClose, IconGauge, IconLogout, IconMoon, IconSun, IconThemeAuto } from './Icons'
import { PRESET_AVATARS, presetAssetUrl, type PresetAvatarId } from '../avatars'
import UserAvatar from './UserAvatar'
import { compareVersions, refreshToUpdate } from './UpdatePrompt'
import { setThemePref, THEME_OPTIONS, useThemePref, type ThemePref } from '../theme'
import { setMentionSoundEnabled, useMentionSoundPref } from '../utils/mentionSound'
import { useIsMobile } from '../utils/useIsMobile'
import { MobileGroupedRow, MobileGroupedSection } from './mobile/MobileKit'
import '../styles/accountPanel.css'
import '../styles/mobileShell.css'

const THEME_ICON: Record<ThemePref, (props: { size?: number }) => React.ReactElement> = {
  light: IconSun,
  dark: IconMoon,
  system: IconThemeAuto,
}

/**
 * 外观 —— 三档主题（浅色 / 深色 / 跟随系统）。
 *
 * 放在账号设置里而不是单独开一页：换主题和改密码是同一类事情 ——
 * 关于**你自己**的设置，一眼看完就关掉。侧栏深色带上另有一枚快捷钮，
 * 那是给"现在就想换一下"的场景，两个入口改的是同一个偏好。
 *
 * 偏好只存 localStorage，不进 store、不进协议：它是纯 UI 偏好，
 * 换台设备重新选一次比同步过去更符合直觉（办公室的灯光本来就不一样）。
 */
function ThemeSetting(): React.ReactElement {
  const pref = useThemePref()

  return (
    <section className="ap-section">
      <span className="ap-label">外观</span>
      <div className="ap-theme-segment" role="radiogroup" aria-label="外观主题">
        {THEME_OPTIONS.map((opt) => {
          const Icon = THEME_ICON[opt.value]
          const on = pref === opt.value
          return (
            <button
              key={opt.value}
              type="button"
              role="radio"
              aria-checked={on}
              className={`ap-theme-option${on ? ' ap-theme-option-on' : ''}`}
              onClick={() => setThemePref(opt.value)}
            >
              <Icon size={15} />
              {opt.label}
            </button>
          )
        })}
      </div>
      <p className="ap-theme-hint">
        「跟随系统」会跟着你电脑的深色模式实时切换，不用回来改第二次。
      </p>
    </section>
  )
}

/**
 * @我提示音 —— 默认关。
 *
 * 沿用外观那套分段控件语言（两档：关闭 / 开启）。偏好只存 localStorage
 * （utils/mentionSound.ts），和主题一样是纯本机 UI 偏好，不进协议。
 * 用户点「开启」这下本身就是浏览器要的那次交互 —— 顺手把音频上下文解锁。
 */
function MentionSoundSetting(): React.ReactElement {
  const on = useMentionSoundPref()

  return (
    <section className="ap-section">
      <span className="ap-label">@我提示音</span>
      <div className="ap-theme-segment ap-segment-2" role="radiogroup" aria-label="@我提示音">
        <button
          type="button"
          role="radio"
          aria-checked={!on}
          className={`ap-theme-option${!on ? ' ap-theme-option-on' : ''}`}
          onClick={() => setMentionSoundEnabled(false)}
        >
          关闭
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={on}
          className={`ap-theme-option${on ? ' ap-theme-option-on' : ''}`}
          onClick={() => setMentionSoundEnabled(true)}
        >
          开启
        </button>
      </div>
      <p className="ap-theme-hint">
        开启后，任何群里有人 @ 你时会极轻地响一声，页面在后台也响。只在这台设备生效。
      </p>
    </section>
  )
}

/**
 * 关于与更新 —— 当前版本 + 手动「检查更新」。
 *
 * UpdatePrompt 是被动的（登录后自动拉一次版本门禁，静默）；这里是主动的
 * 那一半：用户怀疑自己落后时，点一下拿到确定的答案。比较逻辑与更新机制
 * （SW skipWaiting → reload）都从 UpdatePrompt 里抽出来复用 —— web 端
 * 的「更新」只有一份实现。GET /api/version-policy 404（服务端还没上）
 * 就说服务端没配版本信息，不装作已是最新。
 */
function AboutSection(): React.ReactElement {
  const { state } = useApp()
  const token = state.token

  type CheckState =
    | { phase: 'idle' }
    | { phase: 'checking' }
    | { phase: 'latest' }
    | { phase: 'update'; latest: string; notes?: string }
    | { phase: 'unavailable' }
    | { phase: 'error'; message: string }

  const [check, setCheck] = useState<CheckState>({ phase: 'idle' })
  const [updating, setUpdating] = useState(false)

  async function handleCheck(): Promise<void> {
    if (!token) return
    setCheck({ phase: 'checking' })
    try {
      // 先让 SW 去字节比对一下 sw.js 本身有没有新版本（触发它去下载、进
      // waiting）——不这么做的话，「检查更新」只比较的是这次页面加载时
      // 缓存住的版本号，SW 层面即使已经有新 shell 也不会被发现。失败
      // （没有 SW / 离线）不影响下面按版本号比较，两件事互相独立。
      try {
        const reg = await navigator.serviceWorker?.getRegistration()
        await reg?.update()
      } catch {
        // ignore
      }
      const { policy } = await api.getVersionPolicy(token)
      const latest = policy?.latestVersions?.web
      if (!latest) {
        setCheck({ phase: 'unavailable' })
        return
      }
      if (compareVersions(__APP_VERSION__, latest) < 0) {
        setCheck({ phase: 'update', latest, notes: policy.notes })
      } else {
        setCheck({ phase: 'latest' })
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        // 服务端还没上版本门禁端点 —— 没法比较，不冒充「已是最新」。
        setCheck({ phase: 'unavailable' })
      } else {
        setCheck({ phase: 'error', message: err instanceof Error ? err.message : '检查失败，请重试' })
      }
    }
  }

  function handleUpdate(): void {
    setUpdating(true)
    void refreshToUpdate()
  }

  return (
    <section className="ap-section">
      <span className="ap-label">关于与更新</span>
      <div className="ap-about-row">
        <span className="ap-about-version">
          当前版本 <code className="ap-about-version-code">{__APP_VERSION__}</code>
        </span>
        {check.phase !== 'update' && (
          <button
            type="button"
            className="ap-mini-btn"
            onClick={() => void handleCheck()}
            disabled={check.phase === 'checking'}
          >
            {check.phase === 'checking' ? '检查中…' : '检查更新'}
          </button>
        )}
        {check.phase === 'update' && (
          <button type="button" className="ap-mini-btn ap-mini-btn-solid" onClick={handleUpdate} disabled={updating}>
            {updating ? '更新中…' : `立即更新到 ${check.latest}`}
          </button>
        )}
      </div>
      {check.phase === 'latest' && <p className="ap-hint-ok">已是最新版本。</p>}
      {check.phase === 'update' && (
        <p className="ap-theme-hint">
          新版本 {check.latest} 已发布{check.notes ? `：${check.notes}` : ''}。更新就是刷新一次页面，聊天记录都在服务器上，什么都不会丢。
        </p>
      )}
      {check.phase === 'unavailable' && <p className="ap-theme-hint">服务端还没有配置版本信息，暂时没法比较 —— 需要的话直接刷新页面即可拿到最新构建。</p>}
      {check.phase === 'error' && <p className="ap-hint-error">{check.message}</p>}
    </section>
  )
}

/**
 * 手机端专属的补充入口——这个面板在 ≤640px 下就是「设置」整页
 * （accountPanel.css 已经把它全屏化），桌面侧栏那条深色带上的「用量」
 * 「管理后台」两枚快捷钮，以及原本挂在侧栏顶部的「退出」按钮，在手机端
 * 页面栈里都没有位置——列表页只剩大标题/搜索/chips，不再有那条工具带
 * （MainLayout.tsx）。三者移进这里，跟「进设置看什么」这件事本身是一体的。
 *
 * `useIsMobile()` 而不是纯 CSS 断点：这几行要接真实的回调（打开用量
 * 面板、走一遍 sudo 门再跳管理后台、退出登录），JS 判断比"渲染出来但
 * CSS 隐藏"更干净——不会有隐藏状态下仍然可以被键盘 Tab 到的问题。
 */
function MobileAccountExtras({
  onOpenUsage,
  onOpenAdmin,
}: {
  onOpenUsage?: () => void
  onOpenAdmin?: () => void
}): React.ReactElement | null {
  const isMobile = useIsMobile()
  const { state, actions } = useApp()

  if (!isMobile) return null

  return (
    <MobileGroupedSection>
      {onOpenUsage && <MobileGroupedRow icon={<IconGauge size={17} />} label="用量" onClick={onOpenUsage} />}
      {state.isAdmin && onOpenAdmin && (
        <MobileGroupedRow icon={<IconAdmin size={17} />} label="管理后台" onClick={onOpenAdmin} />
      )}
      <MobileGroupedRow icon={<IconLogout size={17} />} label="退出登录" danger chevron={false} onClick={() => actions.logout()} />
    </MobileGroupedSection>
  )
}

/** 前端先挡一道 2MB —— 传完 2 秒再被服务端拒绝是最差的那种反馈。 */
const MAX_AVATAR_BYTES = 2 * 1024 * 1024
/** 裁出来的方图边长。头像最大的用处是 36px，512 已经是三倍富余。 */
const AVATAR_EDGE = 512

/**
 * 居中裁成正方形再缩到 512。
 *
 * 为什么在前端裁：服务端存的是原图，而界面上每一处都把它塞进一个圆里 ——
 * 一张 3:4 的照片直接圆掉两边，人脸就歪了。裁一次，全站一致，顺带把
 * 4MB 的手机照片压到几百 KB，2MB 的上限也就很少会撞上。
 */
async function cropToSquare(file: File): Promise<{ blob: Blob; filename: string }> {
  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error('这张图片读不出来，换一张试试'))
      el.src = url
    })
    const side = Math.min(img.naturalWidth, img.naturalHeight)
    const edge = Math.min(side, AVATAR_EDGE)
    const canvas = document.createElement('canvas')
    canvas.width = edge
    canvas.height = edge
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('浏览器不支持图片处理')
    ctx.drawImage(
      img,
      (img.naturalWidth - side) / 2,
      (img.naturalHeight - side) / 2,
      side,
      side,
      0,
      0,
      edge,
      edge,
    )
    // PNG 保住透明与图形的锐利边缘；照片走 JPEG，体积小一个量级。
    const png = file.type === 'image/png'
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), png ? 'image/png' : 'image/jpeg', png ? undefined : 0.9),
    )
    if (!blob) throw new Error('图片处理失败')
    return { blob, filename: png ? 'avatar.png' : 'avatar.jpg' }
  } finally {
    URL.revokeObjectURL(url)
  }
}

/**
 * 个人资料 —— 名字与头像。
 *
 * 改名是**真的改账号**（登录名 = 显示名），所以它值得一个明确的保存按钮和
 * 一句说明，而不是失焦即存。重名由服务端以 409 拒绝，那句中文是服务端写的，
 * 这里原样透出去 —— 前端另编一句只会和服务端的说法对不上。
 */
/** 裁完等着确认的那一张——`previewUrl` 是给 `<img>` 看的 object URL，卸载/取消/换下一张时必须 revoke。 */
interface PendingAvatar {
  blob: Blob
  previewUrl: string
}

function ProfileSection(): React.ReactElement {
  const { state, actions } = useApp()
  const me = state.user
  const fileRef = useRef<HTMLInputElement>(null)

  const [name, setName] = useState(me?.name ?? '')
  const [nameBusy, setNameBusy] = useState(false)
  const [nameError, setNameError] = useState<string | null>(null)
  const [nameSaved, setNameSaved] = useState(false)

  const [avatarBusy, setAvatarBusy] = useState(false)
  const [avatarError, setAvatarError] = useState<string | null>(null)
  const [presetsOpen, setPresetsOpen] = useState(false)
  // 选完文件、裁完方图之后先停在这一步——用户看着圆形取景确认了再真的传，
  // 不是选完就直接上传。取消不留痕迹，保存才调 uploadAvatar。
  const [pendingAvatar, setPendingAvatar] = useState<PendingAvatar | null>(null)

  // 卸载时兜底 revoke，避免预览没保存也没取消就关掉设置面板导致的 URL 泄漏。
  useEffect(() => {
    return () => {
      if (pendingAvatar) URL.revokeObjectURL(pendingAvatar.previewUrl)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function discardPendingAvatar(): void {
    if (pendingAvatar) URL.revokeObjectURL(pendingAvatar.previewUrl)
    setPendingAvatar(null)
  }

  useEffect(() => {
    setName(me?.name ?? '')
  }, [me?.name])

  const dirty = name.trim().length > 0 && name.trim() !== (me?.name ?? '')

  async function handleRename(): Promise<void> {
    if (!dirty || nameBusy) return
    setNameBusy(true)
    setNameError(null)
    setNameSaved(false)
    try {
      await actions.updateProfile({ name: name.trim() })
      setNameSaved(true)
    } catch (err) {
      // 409 = 重名。服务端已经写了一句给人看的中文，照抄比自己编准确。
      if (err instanceof ApiError && err.status === 409) {
        setNameError(err.message || '该昵称已被占用，请换一个')
      } else {
        setNameError(err instanceof Error ? err.message : '改名失败，请重试')
      }
    } finally {
      setNameBusy(false)
    }
  }

  async function handlePickPreset(id: PresetAvatarId): Promise<void> {
    if (avatarBusy) return
    setAvatarBusy(true)
    setAvatarError(null)
    try {
      await actions.updateProfile({ avatar: `preset:${id}` })
      setPresetsOpen(false)
    } catch (err) {
      setAvatarError(err instanceof Error ? err.message : '换头像失败，请重试')
    } finally {
      setAvatarBusy(false)
    }
  }

  async function handleUpload(e: React.ChangeEvent<HTMLInputElement>): Promise<void> {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setAvatarError(null)
    discardPendingAvatar()
    setPresetsOpen(false)
    if (!file.type.startsWith('image/')) {
      setAvatarError('请选择一张图片（PNG / JPEG / WebP）')
      return
    }
    // 原图大小先只挡一道离谱的量级（手机原图很少破这个数），真正的 2MB
    // 上限留到裁完压缩之后再判——手机拍的 4~8MB 照片压完往往只有几百 KB，
    // 传前就按原图大小拒绝是最挫败的那种反馈（见 cropToSquare 的说明）。
    if (file.size > 30 * 1024 * 1024) {
      setAvatarError('这张图片太大了，换一张试试')
      return
    }
    setAvatarBusy(true)
    try {
      const { blob } = await cropToSquare(file)
      if (blob.size > MAX_AVATAR_BYTES) {
        setAvatarError('压缩后图片仍然超过 2MB，换一张再试试')
        return
      }
      setPendingAvatar({ blob, previewUrl: URL.createObjectURL(blob) })
    } catch (err) {
      setAvatarError(err instanceof Error ? err.message : '这张图片处理失败，换一张试试')
    } finally {
      setAvatarBusy(false)
    }
  }

  async function handleConfirmAvatar(): Promise<void> {
    if (!pendingAvatar || avatarBusy) return
    setAvatarBusy(true)
    setAvatarError(null)
    try {
      await actions.uploadAvatar(pendingAvatar.blob)
      discardPendingAvatar()
      setPresetsOpen(false)
    } catch (err) {
      setAvatarError(err instanceof Error ? err.message : '上传失败，请重试')
    } finally {
      setAvatarBusy(false)
    }
  }

  async function handleClearAvatar(): Promise<void> {
    if (avatarBusy) return
    setAvatarBusy(true)
    setAvatarError(null)
    try {
      await actions.updateProfile({ avatar: null })
    } catch (err) {
      setAvatarError(err instanceof Error ? err.message : '清除失败，请重试')
    } finally {
      setAvatarBusy(false)
    }
  }

  return (
    <section className="ap-section">
      <span className="ap-label">个人资料</span>

      <div className="ap-profile-row">
        <UserAvatar
          name={me?.name ?? '?'}
          avatar={me?.avatar}
          className="ap-profile-avatar"
          initialClassName="ap-profile-avatar-initial"
        />
        {!pendingAvatar && (
          <div className="ap-profile-avatar-actions">
            {/* 主操作——手机端加大到 ≥44px 触摸目标、实心底色，「想自己传头像」
                的用户第一眼就该看到这一个，不是三颗等重的小 chip 挤在一起。 */}
            <button
              type="button"
              className="ap-mini-btn ap-mini-btn-solid ap-avatar-upload-btn"
              onClick={() => fileRef.current?.click()}
              disabled={avatarBusy}
            >
              上传头像
            </button>
            <button
              type="button"
              className="ap-mini-btn"
              onClick={() => setPresetsOpen((v) => !v)}
              disabled={avatarBusy}
              aria-expanded={presetsOpen}
            >
              {presetsOpen ? '收起预置' : '选预置头像'}
            </button>
            {me?.avatar && (
              <button type="button" className="ap-mini-btn" onClick={() => void handleClearAvatar()} disabled={avatarBusy}>
                用首字牌
              </button>
            )}
          </div>
        )}
        <input ref={fileRef} type="file" accept="image/*" className="ap-file-input" onChange={handleUpload} />
      </div>

      {/* 选完图、裁完方图之后的确认步骤——圆形取景纯 CSS 遮罩（居中缩放的
          方图 + border-radius:50%），不需要交互式裁切库：cropToSquare 已经
          做完居中裁切+压缩，这里只是让用户在真的传上去之前看一眼、点一下。 */}
      {pendingAvatar && (
        <div className="ap-avatar-confirm">
          <div className="ap-avatar-confirm-circle">
            <img src={pendingAvatar.previewUrl} alt="新头像预览" />
          </div>
          <div className="ap-avatar-confirm-actions">
            <button
              type="button"
              className="ap-mini-btn ap-mini-btn-solid"
              onClick={() => void handleConfirmAvatar()}
              disabled={avatarBusy}
            >
              {avatarBusy ? '保存中…' : '保存头像'}
            </button>
            <button type="button" className="ap-mini-btn" onClick={discardPendingAvatar} disabled={avatarBusy}>
              取消
            </button>
          </div>
        </div>
      )}

      {avatarError && <p className="ap-hint-error">{avatarError}</p>}

      {presetsOpen && !pendingAvatar && (
        <div className="ap-preset-grid" role="radiogroup" aria-label="预置头像">
          {PRESET_AVATARS.map((id) => {
            const on = me?.avatar === `preset:${id}`
            return (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={on}
                className={`ap-preset${on ? ' ap-preset-on' : ''}`}
                onClick={() => void handlePickPreset(id)}
                disabled={avatarBusy}
                title={`预置头像 ${id}`}
              >
                <img src={presetAssetUrl(id)} alt="" draggable={false} />
              </button>
            )
          })}
        </div>
      )}

      <label className="ap-field">
        <span className="ap-label">昵称</span>
        <div className="ap-name-row">
          <input
            className="ap-input"
            value={name}
            onChange={(e) => {
              setName(e.target.value)
              setNameError(null)
              setNameSaved(false)
            }}
            maxLength={40}
            placeholder="你的昵称"
          />
          <button
            type="button"
            className="ap-mini-btn ap-mini-btn-solid"
            onClick={() => void handleRename()}
            disabled={!dirty || nameBusy}
          >
            {nameBusy ? '保存中…' : '保存'}
          </button>
        </div>
      </label>
      {nameError && <p className="ap-hint-error">{nameError}</p>}
      {nameSaved && <p className="ap-hint-ok">已改名。已经发出去的消息保留当时的署名。</p>}
      <p className="ap-theme-hint">昵称同时是登录名。改完之后，各处的登录都还有效，不用重新登录。</p>
    </section>
  )
}

export default function AccountPanel({
  onClose,
  onOpenUsage,
  onOpenAdmin,
}: {
  onClose: () => void
  /** 手机端「设置」页里的「用量」行——桌面不传，桌面用量入口还在侧栏工具带。 */
  onOpenUsage?: () => void
  /** 手机端「设置」页里的「管理后台」行（管理员可见）——复用 MainLayout 已有的 sudo 门流程。 */
  onOpenAdmin?: () => void
}): React.ReactElement {
  const { state } = useApp()
  const token = state.token

  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState(false)

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent): void {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  const mismatch = newPassword.length > 0 && confirmPassword.length > 0 && newPassword !== confirmPassword
  const canSubmit =
    !!token && currentPassword.length > 0 && newPassword.length >= 8 && newPassword === confirmPassword && !busy

  async function handleSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault()
    if (!token || !canSubmit) return
    setBusy(true)
    setError(null)
    try {
      await api.changePassword(token, currentPassword, newPassword)
      setSuccess(true)
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
    } catch (err) {
      setError(err instanceof Error ? err.message : '修改密码失败，请重试')
    } finally {
      setBusy(false)
    }
  }

  function handleOverlayClick(e: React.MouseEvent<HTMLDivElement>): void {
    if (e.target === e.currentTarget) onClose()
  }

  return (
    <div className="ap-overlay" onClick={handleOverlayClick}>
      <div className="ap-panel" role="dialog" aria-modal="true" aria-label="账号设置">
        <header className="ap-header">
          <UserAvatar
            name={state.user?.name ?? ''}
            avatar={state.user?.avatar}
            className="ap-avatar"
            initialClassName="ap-avatar-initial"
          />
          <div className="ap-identity">
            <h2 className="ap-title">{state.user?.name ?? '账号设置'}</h2>
            <p className="ap-subtitle">{state.isAdmin ? '管理员' : '成员'}</p>
          </div>
          <button type="button" className="ap-close" onClick={onClose} aria-label="关闭">
            <IconClose size={16} />
          </button>
        </header>

        {success ? (
          <div className="ap-body">
            <p className="ap-success">已修改密码。你在其他设备上的登录已经失效，需要重新登录。</p>
            <ProfileSection />
            <ThemeSetting />
            <MentionSoundSetting />
            <AboutSection />
            <MobileAccountExtras onOpenUsage={onOpenUsage} onOpenAdmin={onOpenAdmin} />
            <div className="ap-actions">
              <button type="button" className="ap-submit" onClick={onClose}>
                完成
              </button>
            </div>
          </div>
        ) : (
          <form className="ap-body" onSubmit={handleSubmit}>
            <ProfileSection />
            <ThemeSetting />
            <MentionSoundSetting />
            <AboutSection />
            <MobileAccountExtras onOpenUsage={onOpenUsage} onOpenAdmin={onOpenAdmin} />

            <p className="ap-lede">
              改完之后，除了当前这台设备，其他地方的登录都会被踢掉。
            </p>

            <label className="ap-field">
              <span className="ap-label">当前密码</span>
              <input
                className="ap-input"
                type="password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                autoComplete="current-password"
                maxLength={200}
              />
            </label>

            <label className="ap-field">
              <span className="ap-label">新密码</span>
              <input
                className="ap-input"
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                autoComplete="new-password"
                placeholder="至少 8 位"
                maxLength={200}
              />
            </label>

            <label className="ap-field">
              <span className="ap-label">确认新密码</span>
              <input
                className="ap-input"
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                autoComplete="new-password"
                maxLength={200}
              />
            </label>

            {mismatch && <p className="ap-hint-error">两次输入的新密码不一致</p>}
            {error && <p className="ap-error">{error}</p>}

            <div className="ap-actions">
              <button className="ap-submit" type="submit" disabled={!canSubmit}>
                {busy ? '提交中…' : '确认修改'}
              </button>
            </div>

            <p className="ap-footnote">
              忘了当前密码就没法在这里改 —— 自建部署不会发找回邮件，找一位管理员在管理后台里给你重置。
            </p>
          </form>
        )}
      </div>
    </div>
  )
}
