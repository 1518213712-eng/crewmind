/*
 * 审批卡——approval_prompt / approval_resolved 配对渲染。橙色带 = 待批，
 * 只有 askedOfId 本人看得到「批准/拒绝」按钮（协议注释：resolve_approval
 * 只认 askedOfId，其余人只能整体取消任务）；别人看到的是"等谁批准"的
 * 只读提示。无超时无自动通过——卡片会一直待批，直到人批 / 拒，或任务被
 * 取消（此时 resolvedBy 为 null，渲染成"任务已取消，自动作废"）。
 */

import React, { useState } from 'react'
import type { ApprovalDecision } from '@shared/protocol'
import { IconAlert, IconCheckSquare, IconClose } from '../Icons'
import type { ItemDensity } from './ToolChip'
import type { ApprovalEntry } from '../../utils/workbenchStream'

const ACTION_LABEL: Record<'command' | 'patch' | 'network', string> = {
  command: '请求运行命令',
  patch: '请求写入文件',
  network: '请求访问网络',
}

export default function ApprovalCard({
  entry,
  currentUserId,
  askedOfName,
  onResolve,
  density = 'full',
}: {
  entry: ApprovalEntry
  currentUserId: string | null
  /** 待批时给"等谁批准"这句用；本人待批时不需要。 */
  askedOfName?: string
  onResolve: (approvalId: string, decision: ApprovalDecision) => void
  density?: ItemDensity
}): React.ReactElement {
  const [busy, setBusy] = useState<ApprovalDecision | null>(null)
  const { prompt, resolved } = entry
  const isAskedOfMe = currentUserId !== null && currentUserId === prompt.askedOfId

  function resolve(decision: ApprovalDecision): void {
    if (busy) return
    setBusy(decision)
    onResolve(prompt.approvalId, decision)
  }

  let resolvedClass = ''
  let resolvedNote: string | null = null
  if (resolved) {
    if (resolved.decision === 'accept') {
      resolvedClass = 'wi-approval-accepted'
      resolvedNote = `已由 ${resolved.resolvedBy ?? '未知'} 批准`
    } else if (resolved.resolvedBy === null) {
      resolvedClass = 'wi-approval-voided'
      resolvedNote = '任务已取消，这条请求自动作废'
    } else {
      resolvedClass = 'wi-approval-voided'
      resolvedNote = `已由 ${resolved.resolvedBy} 拒绝`
    }
  }

  return (
    <div className={`wi-approval ${resolvedClass} wi-density-${density}`}>
      <div className="wi-approval-head">
        <IconAlert size={15} />
        {ACTION_LABEL[prompt.action]}
      </div>
      <div className="wi-approval-desc">{prompt.summary}</div>
      {prompt.detail && (
        <pre className="wi-approval-detail">{prompt.detail}</pre>
      )}
      {resolved ? (
        <div className="wi-approval-note">{resolvedNote}</div>
      ) : isAskedOfMe ? (
        <div className="wi-approval-actions">
          <button type="button" className="wi-approval-approve" disabled={!!busy} onClick={() => resolve('accept')}>
            <IconCheckSquare size={13} />
            {busy === 'accept' ? '正在批准…' : '批准'}
          </button>
          <button type="button" className="wi-approval-reject" disabled={!!busy} onClick={() => resolve('reject')}>
            <IconClose size={13} />
            {busy === 'reject' ? '正在拒绝…' : '拒绝'}
          </button>
        </div>
      ) : (
        <div className="wi-approval-note">等 {askedOfName ?? '对方'} 批准</div>
      )}
    </div>
  )
}
