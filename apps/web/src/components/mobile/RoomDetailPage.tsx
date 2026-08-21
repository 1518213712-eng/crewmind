/*
 * 群详情页（手机端专属）—— 聚合桌面那几块侧挂面板（同事栏 / 文件面板 /
 * 群设置弹窗的四个页签）成一份 iOS 设置风格的分组列表。每一行 push 进的
 * 都是已经存在、已经在别的入口验证过的全屏面板（同事栏 / 文件面板在
 * ≤640px 本来就是全屏浮层，见 colleagueRail.css / filesPanel.css；
 * 群设置弹窗在 ≤640px 本来就是全屏，见 memberPanel.css），这一页自己
 * 不重新画任何一块面板的内部，只负责"点哪一行开哪一块"。
 *
 * 唯一真正新增的内容是危险区（删除群聊）—— 桌面那份删除确认框在
 * RoomList.tsx 里，跟它的归档列表 / 本地隐藏状态强耦合，不方便从这里
 * 直接复用；这里另起一份等价的确认框（同样调 agentApi.deleteRoom，
 * 同样的文案），删除成功后交给 MainLayout 把这个群从列表隐藏并把
 * 页面栈退回列表页（见 MainLayout.tsx 的 handleRoomDeletedOnMobile）。
 */

import React, { useState } from 'react'
import type { Room } from '@shared/protocol'
import * as agentApi from '../../agentApi'
import { useApp } from '../../store/AppContext'
import type { TabKey } from '../MemberPanel'
import { IconBook, IconFolder, IconSliders, IconTask, IconTrash, IconUsers } from '../Icons'
import { IconPencil } from '../CollabIcons'
import { MobileGroupedRow, MobileGroupedSection, MobilePage } from './MobileKit'
import UserAvatar from '../UserAvatar'
import { dmCounterpartId } from '../../utils/dm'
import '../../styles/dmDetail.css'

/**
 * 「能力」行的图标 —— Phosphor Duotone puzzle-piece，路径取自
 * @phosphor-icons/core@2.1.1 assets/duotone/puzzle-piece-duotone.svg（MIT）。
 * 内联在本文件而不是加进 Icons.tsx：图标文件归另一条施工线所有（2026-08-16
 * 图标修复施工中），画法与 Icons.tsx 的 duoSvgProps 约定一致（256 视窗、
 * 底形层 var(--icon-duo-tint, currentColor) 20% + 主形层 currentColor）。
 */
function IconPuzzle({ size = 16 }: { size?: number }): React.ReactElement {
  return (
    <svg width={size} height={size} viewBox="0 0 256 256" aria-hidden focusable={false}>
      <path
        fill="var(--icon-duo-tint, currentColor)"
        opacity=".2"
        d="M204,168a28,28,0,0,0,12-2.69V208a8,8,0,0,1-8,8H64a8,8,0,0,1-8-8V165.31a28,28,0,1,1,0-50.62V72a8,8,0,0,1,8-8h46.69a28,28,0,1,1,50.61,0H208a8,8,0,0,1,8,8v42.69A28,28,0,1,0,204,168Z"
      />
      <path
        fill="currentColor"
        d="M220.27,158.54a8,8,0,0,0-7.7-.46,20,20,0,1,1,0-36.16A8,8,0,0,0,224,114.69V72a16,16,0,0,0-16-16H171.78a35.36,35.36,0,0,0,.22-4,36.15,36.15,0,0,0-11.36-26.25,36,36,0,0,0-60.55,23.63,36.56,36.56,0,0,0,.14,6.62H64A16,16,0,0,0,48,72v32.22a35.36,35.36,0,0,0-4-.22,36.12,36.12,0,0,0-26.24,11.36,35.7,35.7,0,0,0-9.69,27,36.08,36.08,0,0,0,33.31,33.6,36.56,36.56,0,0,0,6.62-.14V208a16,16,0,0,0,16,16H208a16,16,0,0,0,16-16V165.31A8,8,0,0,0,220.27,158.54ZM208,208H64V165.31a8,8,0,0,0-11.43-7.23,20,20,0,1,1,0-36.16A8,8,0,0,0,64,114.69V72h46.69a8,8,0,0,0,7.23-11.43,20,20,0,1,1,36.16,0A8,8,0,0,0,161.31,72H208v32.23a35.68,35.68,0,0,0-6.62-.14A36,36,0,0,0,204,176a35.36,35.36,0,0,0,4-.22Z"
      />
    </svg>
  )
}

interface RoomDetailPageProps {
  room: Room | undefined
  roomId: string
  presenceCount: number
  onBack: () => void
  onOpenColleagues: () => void
  onOpenFiles: () => void
  onOpenMemberTab: (tab: TabKey) => void
  onDeleted: (roomId: string) => void
}

export default function RoomDetailPage({
  room,
  roomId,
  presenceCount,
  onBack,
  onOpenColleagues,
  onOpenFiles,
  onOpenMemberTab,
  onDeleted,
}: RoomDetailPageProps): React.ReactElement {
  const { state, actions } = useApp()
  const isPersonal = !!room?.isPersonal
  const isDm = room?.kind === 'dm'
  const dmCounterpartUserId = room ? dmCounterpartId(room, state.user?.id ?? null) : null
  const dmCounterpart = dmCounterpartUserId ? state.users[dmCounterpartUserId] : undefined
  const dmDisplayName = dmCounterpart?.name ?? room?.name ?? '私聊'

  const [confirmOpen, setConfirmOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // 改群名（体验补全 F1，PATCH /api/rooms/:id）—— dm 房没有这行（协议
  // 400，isDm 分支根本不渲染这一段）。跟「删除群聊」同一套 mk-confirm-*
  // 卡片壳子，只是换成一个输入框而不是纯确认文案。
  const [renameOpen, setRenameOpen] = useState(false)
  const [renameValue, setRenameValue] = useState('')
  const [renameBusy, setRenameBusy] = useState(false)
  const [renameError, setRenameError] = useState<string | null>(null)

  async function handleConfirmRename(): Promise<void> {
    if (!room || renameBusy) return
    const name = renameValue.trim()
    if (!name) {
      setRenameError('群名不能为空')
      return
    }
    if (name === room.name) {
      setRenameOpen(false)
      return
    }
    setRenameBusy(true)
    setRenameError(null)
    try {
      await actions.renameRoom(room.id, name)
      setRenameOpen(false)
    } catch (err) {
      setRenameError(err instanceof Error ? err.message : String(err))
    } finally {
      setRenameBusy(false)
    }
  }

  async function handleConfirmDelete(): Promise<void> {
    if (!state.token || busy) return
    setBusy(true)
    setError(null)
    try {
      await agentApi.deleteRoom(state.token, roomId)
      setConfirmOpen(false)
      onDeleted(roomId)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  /*
   * 私聊详情（W2）—— dm 房没有"同事"/"群设置"这些群概念（见
   * protocol.ts Room.kind 'dm'），换成三块：对方资料 / 共享文件 / 退出
   * （危险区）。退出复用跟群一样的既有归档机制（DELETE /api/rooms/:id）——
   * DELETE .../members/:userId 对 dm 房固定 400（服务端矩阵已验），群那套
   * "移除自己=退群"在这里走不通，所以退出走的是"删除群聊"同一条路，
   * 下面的确认框沿用同一个 handleConfirmDelete，只换了文案。
   */
  if (isDm) {
    return (
      <MobilePage title="私聊详情" onBack={onBack}>
        <MobileGroupedSection label="对方">
          <div className="dmd-profile">
            <UserAvatar
              name={dmDisplayName}
              avatar={dmCounterpart?.avatar}
              className="dmd-avatar"
              initialClassName="dmd-avatar-initial"
            />
            <div className="dmd-name">{dmDisplayName}</div>
          </div>
        </MobileGroupedSection>

        <MobileGroupedSection label="这段私聊">
          <MobileGroupedRow icon={<IconFolder size={17} />} label="共享文件" onClick={onOpenFiles} />
        </MobileGroupedSection>

        <MobileGroupedSection label="危险区" footer="退出只是归档：聊天记录、文件都还在服务器上，可以从电脑端的「已归档」里恢复。">
          <MobileGroupedRow
            icon={<IconTrash size={17} />}
            label="退出私聊"
            danger
            chevron={false}
            onClick={() => {
              setError(null)
              setConfirmOpen(true)
            }}
          />
        </MobileGroupedSection>

        {confirmOpen && (
          <div
            className="mk-confirm-overlay"
            onClick={(e) => {
              if (e.target === e.currentTarget && !busy) setConfirmOpen(false)
            }}
          >
            <div className="mk-confirm-card" role="dialog" aria-modal="true" aria-label="退出私聊确认">
              <h3 className="mk-confirm-title">退出与「{dmDisplayName}」的私聊？</h3>
              <p className="mk-confirm-body">
                这段私聊会从列表里消失。但什么都不会丢：聊天记录和文件都留在服务器上，
                之后可以在电脑端从「已归档」里一键恢复。
              </p>
              {error && <p className="mk-confirm-error">{error}</p>}
              <div className="mk-confirm-actions">
                <button
                  type="button"
                  className="mk-confirm-btn mk-confirm-btn-outline"
                  onClick={() => setConfirmOpen(false)}
                  disabled={busy}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="mk-confirm-btn mk-confirm-btn-solid"
                  onClick={() => void handleConfirmDelete()}
                  disabled={busy}
                >
                  {busy ? '退出中…' : '退出并归档'}
                </button>
              </div>
            </div>
          </div>
        )}
      </MobilePage>
    )
  }

  return (
    <MobilePage title="群详情" onBack={onBack}>
      <MobileGroupedSection label="这个群里">
        <MobileGroupedRow
          icon={<IconPencil size={17} />}
          label="群名"
          value={room?.name}
          onClick={() => {
            if (!room) return
            setRenameValue(room.name)
            setRenameError(null)
            setRenameOpen(true)
          }}
        />
        <MobileGroupedRow
          icon={<IconUsers size={17} />}
          label="同事"
          value={`${presenceCount} 人在线`}
          onClick={onOpenColleagues}
        />
        <MobileGroupedRow icon={<IconFolder size={17} />} label="共享文件" onClick={onOpenFiles} />
      </MobileGroupedSection>

      {!isPersonal && (
        <MobileGroupedSection label="群设置">
          <MobileGroupedRow
            icon={<IconSliders size={17} />}
            label="默认模型"
            value={room?.model ?? '服务器默认'}
            onClick={() => onOpenMemberTab('model')}
          />
          <MobileGroupedRow icon={<IconPuzzle size={17} />} label="能力" onClick={() => onOpenMemberTab('capabilities')} />
          <MobileGroupedRow icon={<IconBook size={17} />} label="群知识" onClick={() => onOpenMemberTab('memory')}
          />
          <MobileGroupedRow icon={<IconTask size={17} />} label="定时任务" onClick={() => onOpenMemberTab('schedules')} />
          <MobileGroupedRow
            icon={<IconUsers size={17} />}
            label="成员管理"
            value={room ? `${room.memberIds.length} 人` : undefined}
            onClick={() => onOpenMemberTab('members')}
          />
        </MobileGroupedSection>
      )}

      {!isPersonal && (
        <MobileGroupedSection label="危险区" footer="删除只是归档：聊天记录、工作区文件都还在服务器上，可以从电脑端的「已归档」里恢复。">
          <MobileGroupedRow
            icon={<IconTrash size={17} />}
            label="删除群聊"
            danger
            chevron={false}
            onClick={() => {
              setError(null)
              setConfirmOpen(true)
            }}
          />
        </MobileGroupedSection>
      )}

      {renameOpen && (
        <div
          className="mk-confirm-overlay"
          onClick={(e) => {
            if (e.target === e.currentTarget && !renameBusy) setRenameOpen(false)
          }}
        >
          <div className="mk-confirm-card" role="dialog" aria-modal="true" aria-label="改群名">
            <h3 className="mk-confirm-title">改群名</h3>
            <input
              className="mk-confirm-input"
              value={renameValue}
              maxLength={60}
              autoFocus
              disabled={renameBusy}
              onChange={(e) => setRenameValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  void handleConfirmRename()
                }
              }}
            />
            {renameError && <p className="mk-confirm-error">{renameError}</p>}
            <div className="mk-confirm-actions">
              <button
                type="button"
                className="mk-confirm-btn mk-confirm-btn-outline"
                onClick={() => setRenameOpen(false)}
                disabled={renameBusy}
              >
                取消
              </button>
              <button
                type="button"
                className="mk-confirm-btn mk-confirm-btn-solid-neutral"
                onClick={() => void handleConfirmRename()}
                disabled={renameBusy}
              >
                {renameBusy ? '保存中…' : '保存'}
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmOpen && (
        <div
          className="mk-confirm-overlay"
          onClick={(e) => {
            if (e.target === e.currentTarget && !busy) setConfirmOpen(false)
          }}
        >
          <div className="mk-confirm-card" role="dialog" aria-modal="true" aria-label="删除群聊确认">
            <h3 className="mk-confirm-title">删除「{room?.name ?? '这个群'}」？</h3>
            <p className="mk-confirm-body">
              这个群会从列表里消失，正在跑的任务会被终止、定时任务会停掉。但什么都不会丢：
              聊天记录、工作区文件和版本历史都留在服务器上，之后可以在电脑端从「已归档」里一键恢复。
            </p>
            {error && <p className="mk-confirm-error">{error}</p>}
            <div className="mk-confirm-actions">
              <button
                type="button"
                className="mk-confirm-btn mk-confirm-btn-outline"
                onClick={() => setConfirmOpen(false)}
                disabled={busy}
              >
                取消
              </button>
              <button
                type="button"
                className="mk-confirm-btn mk-confirm-btn-solid"
                onClick={() => void handleConfirmDelete()}
                disabled={busy}
              >
                {busy ? '删除中…' : '删除并归档'}
              </button>
            </div>
          </div>
        </div>
      )}
    </MobilePage>
  )
}
