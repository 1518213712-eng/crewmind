/*
 * 模型选择器 —— 两种形态共用一份搜索/分组逻辑。
 *
 * v5「composer 去模型化」之后，这个组件不再挂在 composer 里（那一路的
 * chip 触发器形态 `.model-picker-inline` 已经从 composer.css 删除）。
 * 现在有两处用它：
 *   'header'   —— chip 触发器 + 浮层菜单，独立按钮形态。
 *   'embedded' —— 面板内嵌形态：不做触发器，直接把搜索框 + 分组列表铺开，
 *                  群设置「默认模型」节、同事档案「模型」节都用这个。
 *
 * 组件本身不知道自己在管房间默认模型还是某个同事的模型——`value` /
 * `onChange` 由调用方给，房间那份走 `actions.updateRoomModel`，
 * 同事那份走 `agentApi.updateAgent`，语义（`providerId: null` = 重置回
 * 默认）由各自的调用方负责，这里只管"选哪一个"。
 */

import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useApp } from '../store/AppContext'
import { groupModelChoices } from '../agentApi'
import { providerIconFor } from './ProviderIcons'
import '../styles/modelPicker.css'

export interface ModelPickerValue {
  providerId: string | null
  model: string | null
}

interface ModelPickerProps {
  value: ModelPickerValue
  onChange: (next: ModelPickerValue) => void | Promise<void>
  /**
   * 房间 id——选出来的模型最终要在哪个房间生效，就带哪个房间的 id。
   * 团队空间 (2026-08-22) 上线后 GET /api/models 按房间的团队作用域过滤
   * （见 protocol.ts「Teams — 团队空间」），带 roomId 才能拿到这个房间真正
   * 能选的那份列表；不带 = 管理台无作用域全量视图，只有 isAdmin 能调（这个
   * 组件目前所有调用方都挂在某个房间下，理论上不会出现不带的用法，留空只是
   * 兜底不强制）。
   */
  roomId?: string
  /** 'header'（默认）= 独立触发器 + 浮层；'embedded' = 面板内嵌，常驻展开。 */
  variant?: 'header' | 'embedded'
  /** "使用默认" 那一档的文案，房间/同事两种场景说法不同。 */
  defaultOptionLabel?: string
  disabled?: boolean
  /** 外部受控的保存中状态——按钮/列表禁用，但组件自己不显示 loading 文案。 */
  busy?: boolean
  /** 外部受控的错误文案，保存失败时调用方传进来。 */
  error?: string | null
}

export default function ModelPicker({
  value,
  onChange,
  roomId,
  variant = 'header',
  defaultOptionLabel = '使用服务器默认',
  disabled = false,
  busy = false,
  error = null,
}: ModelPickerProps): React.ReactElement {
  const { state, actions } = useApp()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    // 已加载过的那份如果不是这个房间的作用域，得重新拉——不同房间可能属于
    // 不同团队，缓存的列表对另一个房间未必有效（见 modelsRoomId 的注释）。
    if (!state.modelsLoaded || state.modelsRoomId !== (roomId ?? null)) {
      actions.loadModels(roomId).catch(() => {
        // 拿不到列表时触发器/面板照常可交互，选项就是空的
      })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId])

  useEffect(() => {
    if (variant !== 'header' || !open) return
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
  }, [open, variant])

  const groups = useMemo(() => groupModelChoices(state.models), [state.models])

  // 分组保留、组内按关键词过滤——供应商名或模型名命中一个就够；embedded
  // 形态列表可能横跨好几个供应商、几十个模型，搜索是"别删的能力"里那一半。
  const filteredGroups = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return groups
    return groups
      .map((g) => {
        const providerHit = g.providerName.toLowerCase().includes(q)
        return { ...g, items: providerHit ? g.items : g.items.filter((m) => m.model.toLowerCase().includes(q)) }
      })
      .filter((g) => g.items.length > 0)
  }, [groups, query])

  const currentLabel = useMemo(() => {
    if (!value.providerId || !value.model) return defaultOptionLabel
    const match = state.models.find((m) => m.providerId === value.providerId && m.model === value.model)
    if (!match) return value.model
    return variant === 'embedded' ? match.model : `${match.providerName} · ${match.model}`
  }, [value, state.models, defaultOptionLabel, variant])

  const currentIcon = useMemo(() => {
    if (!value.providerId) return null
    const match = state.models.find((m) => m.providerId === value.providerId)
    if (!match) return null
    return providerIconFor({ id: match.providerId, name: match.providerName }, { size: 14 })
  }, [value.providerId, state.models])

  function handlePick(providerId: string | null, model: string | null): void {
    if (variant === 'header') setOpen(false)
    void onChange({ providerId, model })
  }

  const list = (
    <>
      {variant === 'embedded' && groups.length > 4 && (
        <input
          className="model-picker-search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="搜索供应商或模型…"
          aria-label="搜索模型"
        />
      )}
      <button
        type="button"
        className={`model-picker-option${!value.providerId ? ' model-picker-option-active' : ''}`}
        onClick={() => handlePick(null, null)}
        disabled={busy}
      >
        {defaultOptionLabel}
      </button>
      {filteredGroups.length === 0 && groups.length === 0 && (
        <div className="model-picker-empty">暂无可用模型，请先在模型设置中添加供应商</div>
      )}
      {filteredGroups.length === 0 && groups.length > 0 && <div className="model-picker-empty">没有匹配的模型</div>}
      {filteredGroups.map((group) => (
        <div className="model-picker-group" key={group.providerId}>
          <div className="model-picker-group-label">
            <span className="model-picker-group-icon" aria-hidden>
              {providerIconFor({ id: group.providerId, name: group.providerName }, { size: 13 })}
            </span>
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
                value.providerId === m.providerId && value.model === m.model ? ' model-picker-option-active' : ''
              }`}
              onClick={() => handlePick(m.providerId, m.model)}
              disabled={busy}
            >
              {m.model}
            </button>
          ))}
        </div>
      ))}
      {error && <div className="model-picker-error">{error}</div>}
    </>
  )

  if (variant === 'embedded') {
    return (
      <div className="model-picker model-picker-embedded">
        {list}
      </div>
    )
  }

  return (
    <div className="model-picker" ref={containerRef}>
      <button
        type="button"
        className={`model-picker-trigger${open ? ' model-picker-trigger-active' : ''}`}
        onClick={() => setOpen((v) => !v)}
        disabled={disabled || busy}
        title="选择使用的模型"
      >
        {currentIcon && <span className="model-picker-trigger-icon">{currentIcon}</span>}
        <span className="model-picker-label">{busy ? '切换中…' : currentLabel}</span>
        <span className="model-picker-caret">▾</span>
      </button>
      {open && <div className="model-picker-menu">{list}</div>}
    </div>
  )
}
