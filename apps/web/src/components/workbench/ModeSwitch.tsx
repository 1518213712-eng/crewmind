/*
 * 路线 1 · 模式切换器——侧栏顶部（桌面）/ 顶部常驻条（手机）的「工作台 / 群聊」
 * 分段控件。样板页 design/layout-route1-modes.html 顶注第 3 条：不用强调色
 * 当激活态，沿用站内既有分段控件语言（墨色反白）；未读 @ 徽章是 DESIGN.md
 * §1 批准的强调色用途之一，这里是唯一用紫的地方。
 */

import React from 'react'
import { IconMessage, IconTerminal } from '../Icons'
import type { WorkspaceMode } from '../../workspaceMode'

export default function ModeSwitch({
  mode,
  onChange,
  unreadGroupCount = 0,
  variant = 'desktop',
}: {
  mode: WorkspaceMode
  onChange: (mode: WorkspaceMode) => void
  /** 群聊侧未读 @ 数——只有这一处允许强调色徽章。 */
  unreadGroupCount?: number
  variant?: 'desktop' | 'mobile'
}): React.ReactElement {
  const iconSize = variant === 'desktop' ? 18 : 14

  return (
    <div className={`wb-mode-switch wb-mode-switch-${variant}`} role="tablist" aria-label="切换工作台 / 群聊">
      <button
        type="button"
        role="tab"
        aria-selected={mode === 'workbench'}
        className={`wb-mode-switch-btn${mode === 'workbench' ? ' active' : ''}`}
        onClick={() => onChange('workbench')}
      >
        <IconTerminal size={iconSize} />
        <span className="wb-mode-switch-btn-label">工作台</span>
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={mode === 'groupchat'}
        className={`wb-mode-switch-btn${mode === 'groupchat' ? ' active' : ''}`}
        onClick={() => onChange('groupchat')}
      >
        <IconMessage size={iconSize} />
        <span className="wb-mode-switch-btn-label">群聊</span>
        {unreadGroupCount > 0 && (
          <span className="wb-mode-switch-badge">{unreadGroupCount > 99 ? '99+' : unreadGroupCount}</span>
        )}
      </button>
    </div>
  )
}
