import React, { useEffect, useMemo, useRef, useState } from 'react'
import type { ModelChoice, ProviderKind } from '@shared/protocol'
import { useApp } from '../store/AppContext'
import '../styles/modelPicker.css'

interface ModelGroup {
  providerId: string
  providerName: string
  kind: ProviderKind
  items: ModelChoice[]
}

interface ModelPickerProps {
  roomId: string
  /**
   * 'inline' 是嵌在 composer 控件排里的形态：无边框、小号、只显示模型名。
   * 'header' 是原来的独立按钮形态，留给还没重做的界面用。
   */
  variant?: 'header' | 'inline'
}

export default function ModelPicker({ roomId, variant = 'header' }: ModelPickerProps): React.ReactElement {
  const { state, actions } = useApp()
  const room = state.rooms.find((r) => r.id === roomId)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!state.modelsLoaded) {
      actions.loadModels().catch(() => {
        // surfaced inline on next open attempt; the trigger stays usable either way
      })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (!open) return
    function handleClick(e: MouseEvent): void {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) setOpen(false)
    }
    function handleKeyDown(e: KeyboardEvent): void {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', handleClick)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handleClick)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [open])

  const groups = useMemo<ModelGroup[]>(() => {
    const map = new Map<string, ModelGroup>()
    for (const m of state.models) {
      const g = map.get(m.providerId) ?? { providerId: m.providerId, providerName: m.providerName, kind: m.kind, items: [] }
      g.items.push(m)
      map.set(m.providerId, g)
    }
    return Array.from(map.values())
  }, [state.models])

  const currentLabel = useMemo(() => {
    if (!room?.providerId || !room.model) return '默认模型'
    const match = state.models.find((m) => m.providerId === room.providerId && m.model === room.model)
    if (!match) return room.model
    // 内嵌形态空间紧张，只留模型名；独立形态才带上供应商
    return variant === 'inline' ? match.model : `${match.providerName} · ${match.model}`
  }, [room, state.models, variant])

  async function handleSelect(providerId: string | null, model: string | null): Promise<void> {
    if (!room) return
    setOpen(false)
    setBusy(true)
    setError(null)
    try {
      await actions.updateRoomModel(room.id, providerId, model)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={`model-picker${variant === 'inline' ? ' model-picker-inline' : ''}`} ref={containerRef}>
      <button
        type="button"
        className={`model-picker-trigger${open ? ' model-picker-trigger-active' : ''}`}
        onClick={() => setOpen((v) => !v)}
        disabled={!room || busy}
        title="选择该群使用的模型"
      >
        <span className="model-picker-label">{busy ? '切换中…' : currentLabel}</span>
        <span className="model-picker-caret">▾</span>
      </button>
      {open && (
        <div className="model-picker-menu">
          <button
            type="button"
            className={`model-picker-option${!room?.providerId ? ' model-picker-option-active' : ''}`}
            onClick={() => handleSelect(null, null)}
          >
            使用服务器默认
          </button>
          {groups.length === 0 && <div className="model-picker-empty">暂无可用模型，请先在模型设置中添加供应商</div>}
          {groups.map((group) => (
            <div className="model-picker-group" key={group.providerId}>
              <div className="model-picker-group-label">
                <span className="model-picker-group-label-text" title={group.providerName}>
                  {group.providerName}
                </span>
                {group.kind === 'subscription' && <span className="model-picker-badge">订阅</span>}
              </div>
              {group.items.map((m) => (
                <button
                  type="button"
                  key={m.model}
                  className={`model-picker-option${
                    room?.providerId === m.providerId && room?.model === m.model ? ' model-picker-option-active' : ''
                  }`}
                  onClick={() => handleSelect(m.providerId, m.model)}
                >
                  {m.model}
                </button>
              ))}
            </div>
          ))}
          {error && <div className="model-picker-error">{error}</div>}
        </div>
      )}
    </div>
  )
}
