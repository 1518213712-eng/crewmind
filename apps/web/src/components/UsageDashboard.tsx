/*
 * 用量看板（成员视角）—— the read-only half of the usage surface.
 *
 * Every member gets this, not just admins. Consumption is a shared resource:
 * someone who cannot see that the weekly window is at 92% will happily kick off
 * a large job on Friday afternoon, and that is a coordination failure, not a
 * permissions one. What stays behind the admin gate is the WRITE side — moving
 * a budget ceiling — which is what `editable` controls in UsageView.
 *
 * Presented as an overlay panel rather than a route: from the member's point of
 * view this is a thing you glance at and dismiss, not a place you go. The admin
 * console renders the identical view as a full page instead.
 */

import React, { useEffect, useState } from 'react'
import { useApp } from '../store/AppContext'
import UsageView, { type RangeKey } from './usage/UsageView'
import { IconClose } from './Icons'
import '../styles/panelKit.css'
import '../styles/usage.css'

export default function UsageDashboard({ onClose }: { onClose: () => void }): React.ReactElement {
  const { state } = useApp()
  const [rangeKey, setRangeKey] = useState<RangeKey>('30d')

  // Lock body scroll while the overlay is open.
  useEffect(() => {
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prev
    }
  }, [])

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent): void {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  function handleOverlayClick(e: React.MouseEvent<HTMLDivElement>): void {
    if (e.target === e.currentTarget) onClose()
  }

  return (
    <div className="ud-overlay" onClick={handleOverlayClick}>
      <div className="ud-panel" role="dialog" aria-modal="true" aria-label="用量看板">
        <header className="ud-header">
          <div className="ud-heading">
            <h2 className="ud-title">用量</h2>
            <p className="ud-lede">
              这台服务器烧掉了多少算力、各家供应商还剩多少额度。
              {state.isAdmin ? '预算上限在管理后台里改。' : '预算上限由管理员设置。'}
            </p>
          </div>
          <button type="button" className="ud-close" onClick={onClose} aria-label="关闭">
            <IconClose size={16} />
          </button>
        </header>

        <div className="ud-body">
          <UsageView rangeKey={rangeKey} onRangeChange={setRangeKey} />
        </div>
      </div>
    </div>
  )
}
