import React, { useEffect, useMemo, useState } from 'react'
import type { Announcement } from '@shared/protocol'
import * as api from '../api'
import { useApp } from '../store/AppContext'
import { IconChevronDown, IconClose } from './Icons'
import '../styles/announcement.css'

/*
 * 站点公告横幅（protocol.ts「Announcements & client version policy」）。
 *
 * 数据两路合流：
 *   · 存量：登录后 GET /api/announcements 拉一次（服务端并行施工中，
 *     404 = 端点未上线 = 静默没有公告；其他错误同样静默 —— 公告是
 *     尽力而为的广播，不值得一条错误横幅）。
 *   · 增量：ws `announcement` 帧进 store（AppContext 只加 case），
 *     这里读 state.announcements。
 *
 * 展示规则（协议注释定的）：只渲染**最新一条**活跃公告；关闭按公告 id
 * 记 localStorage（每浏览器各自关各自的，不是服务端状态）；过期的
 * （expiresAt 已过）不显示。info = 中性面，warning = 橙 tint —— 全部走
 * 语义令牌，见 styles/announcement.css。
 *
 * 默认单行裁切 + title 兜底（长文本在窄屏根本摸不到 title 悬浮，2026-08-21
 * 手机端报障）；正文本身可点，展开/收起复用 TaskCard.tsx「思考痕迹」那套
 * 记号（caret 旋转 + aria-expanded），不是新样式体系。换一条公告
 * （current.id 变化）自动收回展开态，不带着上一条的展开状态穿帮。
 */

const DISMISSED_KEY = 'crewmind:announcements:dismissed'
/** 防止 localStorage 无限膨胀：只记最近这么多条已关闭的 id。 */
const DISMISSED_CAP = 100

function loadDismissed(): string[] {
  try {
    const raw = localStorage.getItem(DISMISSED_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

function persistDismissed(ids: string[]): void {
  try {
    localStorage.setItem(DISMISSED_KEY, JSON.stringify(ids.slice(-DISMISSED_CAP)))
  } catch {
    // 存储被禁用：这一条只在本次会话里保持关闭。
  }
}

function isActive(a: Announcement, now: number): boolean {
  return a.expiresAt === undefined || a.expiresAt === null || a.expiresAt > now
}

export default function AnnouncementBanner(): React.ReactElement | null {
  const { state } = useApp()
  const [fetched, setFetched] = useState<Announcement[]>([])
  const [dismissed, setDismissed] = useState<string[]>(loadDismissed)
  const [expanded, setExpanded] = useState(false)

  const token = state.token
  const authed = state.authStatus === 'authenticated'

  useEffect(() => {
    if (!authed || !token) return
    let cancelled = false
    api
      .listAnnouncements(token)
      .then(({ announcements }) => {
        if (!cancelled && Array.isArray(announcements)) setFetched(announcements)
      })
      .catch(() => {
        // 404（端点未上线）与一切失败都静默 —— 面向协议编程，服务端到位后自然亮。
      })
    return () => {
      cancelled = true
    }
  }, [authed, token])

  // 两路合并去重（ws 帧覆盖同 id 的存量），取活跃且未被关闭的最新一条。
  const current = useMemo(() => {
    const byId = new Map<string, Announcement>()
    for (const a of fetched) byId.set(a.id, a)
    for (const a of state.announcements) byId.set(a.id, a)
    const now = Date.now()
    let newest: Announcement | null = null
    for (const a of byId.values()) {
      if (!isActive(a, now) || dismissed.includes(a.id)) continue
      if (!newest || a.createdAt > newest.createdAt) newest = a
    }
    return newest
  }, [fetched, state.announcements, dismissed])

  // 换了一条公告（或公告消失）就收回展开态——不带着上一条的「已展开」穿帮到下一条。
  useEffect(() => {
    setExpanded(false)
  }, [current?.id])

  if (!current) return null

  function dismiss(id: string): void {
    setDismissed((prev) => {
      const next = prev.includes(id) ? prev : [...prev, id]
      persistDismissed(next)
      return next
    })
  }

  return (
    <div
      className={`announcement-banner announcement-banner-${current.level === 'warning' ? 'warning' : 'info'}${
        expanded ? ' announcement-banner-expanded' : ''
      }`}
      role="status"
    >
      <button
        type="button"
        className="announcement-banner-main"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
      >
        <span className="announcement-banner-dot" aria-hidden="true" />
        <span
          className={`announcement-banner-text${expanded ? ' announcement-banner-text-expanded' : ''}`}
          title={expanded ? undefined : current.text}
        >
          {current.text}
        </span>
        <span className={`announcement-banner-caret${expanded ? ' announcement-banner-caret-open' : ''}`} aria-hidden="true">
          <IconChevronDown size={14} />
        </span>
      </button>
      <button
        className="announcement-banner-close"
        onClick={() => dismiss(current.id)}
        aria-label="关闭公告"
        title="关闭公告"
      >
        <IconClose size={14} />
      </button>
    </div>
  )
}
