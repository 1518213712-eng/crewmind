/*
 * 「转发到哪个群」—— 多选之后的第二步。
 *
 * 只列**我的群**（store 里的 rooms 就是"调用者是成员的房间"，服务端保证），
 * 因为转发接口要求调用者同时是源房与目标房的成员。带搜索过滤：群一多，
 * 一屏列表就不够用了，而这时候人心里已经有明确的目标。
 *
 * 个人工作台也在列表里 —— 「转给我自己存一下」是这类功能最常见的用法之一。
 */

import React, { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Room, User } from '@shared/protocol'
import { IconClose, IconForward } from './Icons'
import { dmDisplay } from '../utils/dm'
import '../styles/forward.css'

export default function ForwardPicker({
  rooms,
  count,
  busy,
  error,
  currentUserId,
  usersById,
  onPick,
  onClose,
}: {
  /** 可选目标（调用点已经把源房排掉了）。 */
  rooms: Room[]
  /** 要转发多少条 —— 标题里说清楚，别让人转完才发现选错了。 */
  count: number
  busy: boolean
  error: string | null
  /**
   * dm 房这里也要显示"对方"名字（跟侧栏/页眉同一条规则，见 utils/dm.ts）
   * 而不是 room.name 那份两人拼接的兜底名——两者缺一都退回 room.name。
   */
  currentUserId?: string | null
  usersById?: Record<string, User>
  onPick: (roomId: string) => void
  onClose: () => void
}): React.ReactElement {
  const [query, setQuery] = useState('')

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent): void {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  function displayNameOf(room: Room): string {
    if (room.kind !== 'dm' || !usersById) return room.name
    return dmDisplay(room, currentUserId, usersById).name
  }

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return rooms
    return rooms.filter((r) => displayNameOf(r).toLowerCase().includes(q))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rooms, query, currentUserId, usersById])

  return createPortal(
    <div
      className="fwd-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="fwd-picker" role="dialog" aria-modal="true" aria-label="转发到">
        <header className="fwd-panel-head">
          <div className="fwd-panel-title-wrap">
            <h2 className="fwd-panel-title">
              <IconForward size={15} />
              转发到
            </h2>
            <p className="fwd-panel-sub">已选 {count} 条记录，合并成一条发过去</p>
          </div>
          <button type="button" className="fwd-panel-close" onClick={onClose} aria-label="关闭">
            <IconClose size={16} />
          </button>
        </header>

        <div className="fwd-picker-search">
          <input
            className="fwd-picker-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索群聊…"
            autoFocus
            disabled={busy}
          />
        </div>

        {error && <div className="fwd-picker-error">{error}</div>}

        <div className="fwd-picker-list">
          {filtered.length === 0 && <div className="fwd-picker-empty">没有匹配的群聊</div>}
          {filtered.map((room) => {
            const name = displayNameOf(room)
            return (
              <button
                type="button"
                className="fwd-picker-row"
                key={room.id}
                onClick={() => onPick(room.id)}
                disabled={busy}
              >
                <span className="fwd-picker-mark" aria-hidden>
                  {name.trim().slice(0, 1)}
                </span>
                <span className="fwd-picker-name" title={name}>
                  {name}
                </span>
                {room.isPersonal && <span className="fwd-picker-tag">个人工作台</span>}
              </button>
            )
          })}
        </div>

        {busy && <div className="fwd-picker-busy">转发中…</div>}
      </div>
    </div>,
    document.body,
  )
}
