/*
 * 过程时间线——把一串 item/approval/outcome/file/alert/capability/lock 原子
 * （utils/workbenchStream.ts 产出）渲染成 chip 流 + 终端块 + diff 卡 + 审批
 * 卡 + 失败/终止块 + 文件卡 + 提醒卡 + 能力卡 + 文件锁行内提示。这是这一整
 * 套渲染件的唯一组合入口：工作台这一轮直接全量喂给它；群聊任务卡的
 * 「过程」章将来复用同一个组件（传 density="compact"），不是另起一份。
 *
 * 不在这里做"是否折叠"的产品判断——那是调用方的事（工作台永远展开，
 * 群聊未来会用 compact 档位自己决定折叠策略），这个组件只负责给定一组
 * 原子时该长什么样。
 *
 * ProcessAtom 直接复用 workbenchStream.ts 的 ProcessStreamEntry（不再自己
 * 挑两种 kind 出来重新声明一遍）——2026-08-21 补齐被丢弃事件那轮把 kind
 * 从 2 种扩到 7 种，两处分叉维护迟早对不齐。
 */

import React from 'react'
import type { ApprovalDecision } from '@shared/protocol'
import ToolChip, { type ItemDensity } from './ToolChip'
import TerminalBlock from './TerminalBlock'
import DiffCard from './DiffCard'
import ApprovalCard from './ApprovalCard'
import OutcomeCard from './OutcomeCard'
import FileOutputCard from './FileOutputCard'
import AlertCard from './AlertCard'
import CapabilityCard from './CapabilityCard'
import type { ProcessStreamEntry } from '../../utils/workbenchStream'
import '../../styles/workitems.css'

export type ProcessAtom = ProcessStreamEntry

/** file_lock_wait / file_lock_resolved——低频，一行带过，不值得单独起卡片文件。 */
function LockHint({ atom }: { atom: Extract<ProcessAtom, { kind: 'lock' }> }): React.ReactElement {
  const { event } = atom
  const fileName = event.relPath.split('/').pop() ?? event.relPath
  const text =
    event.type === 'file_lock_wait'
      ? `等待 ${event.heldBy} 关闭 ${fileName} 后再继续`
      : event.proceeded
        ? `已继续处理 ${fileName}`
        : `放弃等待，跳过了 ${fileName}`
  return <div className="wi-lock-hint">{text}</div>
}

export default function ProcessTimeline({
  atoms,
  itemDeltas,
  currentUserId,
  resolveAskedOfName,
  onResolveApproval,
  onRetryTask,
  agentName,
  agentAvatarUrl,
  agentMemberId,
  density = 'full',
}: {
  atoms: ProcessAtom[]
  /** itemId -> 累积中的 item_delta 文本。 */
  itemDeltas: Record<string, string>
  currentUserId: string | null
  /** approvalId 的 askedOfId -> 显示名，给"等谁批准"用；不传就退化成"对方"。 */
  resolveAskedOfName?: (userId: string) => string | undefined
  onResolveApproval: (approvalId: string, decision: ApprovalDecision) => void
  /** 失败/终止块的「重试」按钮——接的是 AppContext 既有的 actions.retryTask。 */
  onRetryTask: (taskId: string) => void
  /** 产出文件卡（FileOutputCard → FileMessage）要署名成"是谁发的" —— 复用
   * WorkbenchView 已经查过的那位绑定同事，不在这里重新拉一次花名册。 */
  agentName: string
  agentAvatarUrl?: string
  agentMemberId?: string
  density?: ItemDensity
}): React.ReactElement | null {
  if (atoms.length === 0) return null

  return (
    <div className={`wi-timeline wi-density-${density}`}>
      {atoms.map((atom) => {
        if (atom.kind === 'approval') {
          return (
            <ApprovalCard
              key={atom.key}
              entry={atom.entry}
              currentUserId={currentUserId}
              askedOfName={resolveAskedOfName?.(atom.entry.prompt.askedOfId)}
              onResolve={onResolveApproval}
              density={density}
            />
          )
        }

        if (atom.kind === 'outcome') {
          return <OutcomeCard key={atom.key} entry={atom} onRetry={onRetryTask} density={density} />
        }

        if (atom.kind === 'file') {
          return (
            <FileOutputCard
              key={atom.key}
              row={atom.row}
              agentName={agentName}
              agentAvatarUrl={agentAvatarUrl}
              agentMemberId={agentMemberId}
              density={density}
            />
          )
        }

        if (atom.kind === 'alert') {
          return <AlertCard key={atom.key} entry={atom} density={density} />
        }

        if (atom.kind === 'capability') {
          return <CapabilityCard key={atom.key} entry={atom} density={density} />
        }

        if (atom.kind === 'lock') {
          return <LockHint key={atom.key} atom={atom} />
        }

        // kind: 'items' — a single patch item renders as a DiffCard; a run of
        // reasoning/command/tool items renders as one chip-stream block, with
        // a terminal block trailing it when the last item is a running/completed command.
        if (atom.items.length === 1 && atom.items[0]!.item.kind === 'patch') {
          const entry = atom.items[0]!
          return <DiffCard key={atom.key} entry={entry} liveText={itemDeltas[entry.itemId]} density={density} />
        }

        const last = atom.items[atom.items.length - 1]!
        const showTerminal = last.item.kind === 'command' && (last.running || !!last.item.outputTail)
        const terminalText = showTerminal ? (last.item.outputTail ?? itemDeltas[last.itemId] ?? '') : ''

        return (
          <div key={atom.key} className="wi-chip-stream">
            {atom.items.map((entry) => (
              <ToolChip key={entry.itemId} entry={entry} liveText={itemDeltas[entry.itemId]} density={density} />
            ))}
            {showTerminal && <TerminalBlock text={terminalText} running={last.running} density={density} />}
          </div>
        )
      })}
    </div>
  )
}
