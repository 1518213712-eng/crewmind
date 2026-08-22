/*
 * 招募同事。
 *
 * agent 没有专长可挑了（见 packages/shared/src/protocol.ts 里"管家能挂到任务上的
 * 能力"那一节）—— 模型、技能、MCP 服务器都是管家**按任务**决定的，不是按人。
 * 所以手动招募只剩一件还需要人拍板的事：给它起个名字，顺便钉死一个模型。
 *
 * 头像也不用挑：同事的脸是按 agent id 确定性哈希出来的博物版画（src/avatars.ts），
 * 全站一致、跨设备一致，协议里那个 emoji 字段界面上已经不再露面
 * ——「不要在界面里用 emoji 当图标」是设计铁律（DESIGN.md §11）。
 */

import React, { useEffect, useMemo, useState } from 'react'
import type { AgentMember } from '@shared/protocol'
import { AGENT_SENDER_NAME } from '@shared/protocol'
import { useApp } from '../store/AppContext'
import Dropdown from './Dropdown'
import * as agentApi from '../agentApi'
import { groupModelChoices } from '../agentApi'
import { IconClose } from './Icons'
import '../styles/colleagueProfile.css'

interface HireAgentDialogProps {
  roomId: string
  onClose: () => void
  onHired: (agent: AgentMember) => void
}

export default function HireAgentDialog({ roomId, onClose, onHired }: HireAgentDialogProps): React.ReactElement {
  const { state, actions } = useApp()
  const token = state.token

  const [name, setName] = useState('')
  const [modelChoice, setModelChoice] = useState<string>('') // '' = 跟随管家决定
  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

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

  useEffect(() => {
    // 按这个房间的团队作用域过滤——见 protocol.ts「Teams — 团队空间」；
    // 已加载但作用域对不上（上一次是给别的房间/管理台拉的）时要重拉一次。
    if (!state.modelsLoaded || state.modelsRoomId !== roomId) {
      actions.loadModels(roomId).catch(() => {
        // 「跟随管家决定」在没有模型列表时照样能用
      })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId])

  const modelGroups = useMemo(() => groupModelChoices(state.models), [state.models])

  function handleOverlayClick(e: React.MouseEvent<HTMLDivElement>): void {
    if (e.target === e.currentTarget && !submitting) onClose()
  }

  async function handleSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault()
    if (!token) return
    const trimmedName = name.trim()
    if (!trimmedName) {
      setFormError('请给同事起个名字')
      return
    }
    setSubmitting(true)
    setFormError(null)
    try {
      const input: agentApi.HireAgentInput = { name: trimmedName }
      if (modelChoice) {
        const [providerId, model] = modelChoice.split('::')
        input.providerId = providerId
        input.model = model
      }
      const { agent } = await agentApi.hireAgent(token, roomId, input)
      onHired(agent)
      onClose()
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err))
      setSubmitting(false)
    }
  }

  return (
    <div className="cp-modal-overlay" onClick={handleOverlayClick}>
      <div className="cp-modal" role="dialog" aria-modal="true" aria-label="招募同事">
        <div className="cp-modal-header">
          <h3 className="cp-modal-title">招募一位同事</h3>
          <button className="cp-close" onClick={onClose} aria-label="关闭">
            <IconClose size={16} />
          </button>
        </div>

        <form className="cp-modal-body" onSubmit={handleSubmit}>
          <p className="cp-modal-intro">
            一般不用手动招 —— 直接找{AGENT_SENDER_NAME}（<code>@{AGENT_SENDER_NAME}</code>）派活，它会自己安排合适的同事。
            这里适合你想钉死某个模型的时候用。
          </p>

          <label className="cp-field">
            <span className="cp-field-label">名字</span>
            <input
              className="cp-input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="起个好记的名字，例如「小云」"
              maxLength={40}
              autoFocus
            />
          </label>

          <label className="cp-field">
            <span className="cp-field-label">模型</span>
            <Dropdown
              value={modelChoice}
              onChange={setModelChoice}
              placeholder="跟随管家决定"
              options={[{ value: '', label: '跟随管家决定' }]}
              groups={modelGroups.map((group) => ({
                label: `${group.providerName}${group.kind === 'subscription' ? '（订阅）' : ''}`,
                options: group.items.map((m) => ({
                  value: `${m.providerId}::${m.model}`,
                  label: m.model,
                })),
              }))}
            />
          </label>

          {formError && <div className="cp-error">{formError}</div>}

          <div className="cp-modal-actions">
            <button type="button" className="cp-btn cp-btn-outline" onClick={onClose} disabled={submitting}>
              取消
            </button>
            <button type="submit" className="cp-btn cp-btn-solid" disabled={submitting}>
              {submitting ? '招募中…' : '确认招募'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
