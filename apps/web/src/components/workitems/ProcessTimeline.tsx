/*
 * 过程时间线——把一串 item/approval 原子（utils/workbenchStream.ts 产出）
 * 渲染成 chip 流 + 终端块 + diff 卡 + 审批卡。这是 chip/终端/diff/审批
 * 四件渲染件的唯一组合入口：工作台这一轮直接全量喂给它；群聊任务卡的
 * 「过程」章将来复用同一个组件（传 density="compact"），不是另起一份。
 *
 * 不在这里做"是否折叠"的产品判断——那是调用方的事（工作台永远展开，
 * 群聊未来会用 compact 档位自己决定折叠策略），这个组件只负责给定一组
 * 原子时该长什么样。
 */

import React from 'react'
import type { ApprovalDecision } from '@shared/protocol'
import ToolChip, { type ItemDensity } from './ToolChip'
import TerminalBlock from './TerminalBlock'
import DiffCard from './DiffCard'
import ApprovalCard from './ApprovalCard'
import type { ApprovalEntry, WorkItemEntry } from '../../utils/workbenchStream'
import '../../styles/workitems.css'

export type ProcessAtom =
  | { kind: 'items'; key: string; items: WorkItemEntry[] }
  | { kind: 'approval'; key: string; entry: ApprovalEntry }

export default function ProcessTimeline({
  atoms,
  itemDeltas,
  currentUserId,
  resolveAskedOfName,
  onResolveApproval,
  density = 'full',
}: {
  atoms: ProcessAtom[]
  /** itemId -> 累积中的 item_delta 文本。 */
  itemDeltas: Record<string, string>
  currentUserId: string | null
  /** approvalId 的 askedOfId -> 显示名，给"等谁批准"用；不传就退化成"对方"。 */
  resolveAskedOfName?: (userId: string) => string | undefined
  onResolveApproval: (approvalId: string, decision: ApprovalDecision) => void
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
