/*
 * <Dropdown> —— 全站唯一的选择器（v4「原生控件清剿」）。
 *
 * 为什么不能留 <select>：它的**弹层是操作系统画的**，CSS 一个字节都改不了。
 * 一个把指针、光标、滚动条、复选框全都自绘过的界面，点开一个下拉却弹出
 * macOS 的原生列表 —— 那一下就把"这是台仪器"的错觉全打碎了。
 * 收起态可以用 appearance:none 救回来，弹层救不回来，所以只能换掉。
 *
 * 形态提炼自 composer 里那个内嵌 ModelPicker（已经是这套语言了）：
 * 一个 chip 式触发器 + 一层 3 档浮起玻璃的弹层 + 选中项打勾。
 * ModelPicker 自己不动 —— 它有搜索、分组徽章、供应商状态这些额外形态，
 * 硬塞进通用组件只会两头都不好用。
 *
 * 可访问性照抄原生 <select> 的行为，一条不少：
 *   · 触发器是 role="combobox"，弹层是 role="listbox"，项是 role="option"
 *   · ↑/↓ 移动高亮、Enter/Space 选中、Esc 关闭并把焦点还回触发器
 *   · Home/End 跳首尾，直接输字符跳到首字母匹配项
 *   · 点击外部关闭；关闭后焦点回到触发器
 *
 * 弹层默认向下开，空间不够时自动翻上去 —— 表单在抽屉底部时很常见。
 */

import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { IconChevronDown } from './Icons'
import '../styles/dropdown.css'

export interface DropdownOption {
  value: string
  label: string
  disabled?: boolean
}

export interface DropdownGroup {
  label: string
  options: DropdownOption[]
}

interface DropdownProps {
  value: string
  onChange: (value: string) => void
  /** 不分组的选项。和 `groups` 可以同时给 —— 这些排在最前面（"跟随管家决定"这类）。 */
  options?: DropdownOption[]
  groups?: DropdownGroup[]
  /** 没选中任何值时触发器上显示什么。 */
  placeholder?: string
  disabled?: boolean
  id?: string
  className?: string
  'aria-label'?: string
}

/** 把 options + groups 摊平成一维，方便做键盘导航与查找。 */
function flatten(options: DropdownOption[], groups: DropdownGroup[]): DropdownOption[] {
  return [...options, ...groups.flatMap((g) => g.options)]
}

export default function Dropdown({
  value,
  onChange,
  options = [],
  groups = [],
  placeholder = '请选择',
  disabled = false,
  id,
  className,
  'aria-label': ariaLabel,
}: DropdownProps): React.ReactElement {
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const [flip, setFlip] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const typeahead = useRef({ buffer: '', at: 0 })
  const listId = useId()

  const flat = flatten(options, groups)
  const selected = flat.find((o) => o.value === value)

  const close = useCallback((refocus = true) => {
    setOpen(false)
    if (refocus) triggerRef.current?.focus()
  }, [])

  // 打开时把高亮落在当前选中项上，而不是永远从第一项开始
  useEffect(() => {
    if (!open) return
    const i = flat.findIndex((o) => o.value === value)
    setActive(i >= 0 ? i : 0)
    // flat 每次渲染都是新数组，放进依赖只会让这个 effect 每帧都跑一遍
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, value])

  /*
   * 向下开还是向上开。用 useLayoutEffect 在浏览器画之前量完并定下方向，
   * 否则弹层会先在下面闪一帧再跳上去。
   */
  useLayoutEffect(() => {
    if (!open) return
    const rect = triggerRef.current?.getBoundingClientRect()
    if (!rect) return
    const below = window.innerHeight - rect.bottom
    setFlip(below < 240 && rect.top > below)
  }, [open])

  // 高亮项滚进可视范围（键盘导航到列表外的项时）
  useEffect(() => {
    if (!open) return
    listRef.current?.querySelector<HTMLElement>('[data-active="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [open, active])

  useEffect(() => {
    if (!open) return
    function onPointerDown(e: PointerEvent): void {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [open])

  function pick(option: DropdownOption): void {
    if (option.disabled) return
    onChange(option.value)
    close()
  }

  /** 移到下一个**可选**的项。跳过 disabled，和原生 <select> 一致。 */
  function step(from: number, dir: 1 | -1): number {
    for (let i = 1; i <= flat.length; i += 1) {
      const next = (from + dir * i + flat.length * i) % flat.length
      if (!flat[next]?.disabled) return next
    }
    return from
  }

  function onKeyDown(e: React.KeyboardEvent): void {
    if (disabled) return
    if (!open) {
      if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        setOpen(true)
      }
      return
    }
    switch (e.key) {
      case 'Escape':
        e.preventDefault()
        close()
        break
      case 'ArrowDown':
        e.preventDefault()
        setActive((i) => step(i, 1))
        break
      case 'ArrowUp':
        e.preventDefault()
        setActive((i) => step(i, -1))
        break
      case 'Home':
        e.preventDefault()
        setActive(step(flat.length - 1, 1))
        break
      case 'End':
        e.preventDefault()
        setActive(step(0, -1))
        break
      case 'Enter':
      case ' ': {
        e.preventDefault()
        const option = flat[active]
        if (option) pick(option)
        break
      }
      default: {
        // 首字母跳转：1 秒内连续输入算同一个词
        if (e.key.length !== 1 || e.metaKey || e.ctrlKey || e.altKey) return
        const now = Date.now()
        const t = typeahead.current
        t.buffer = now - t.at > 1000 ? e.key : t.buffer + e.key
        t.at = now
        const q = t.buffer.toLowerCase()
        const hit = flat.findIndex((o) => !o.disabled && o.label.toLowerCase().startsWith(q))
        if (hit >= 0) setActive(hit)
      }
    }
  }

  let index = -1
  function renderOption(option: DropdownOption): React.ReactElement {
    index += 1
    const i = index
    const on = option.value === value
    return (
      <div
        key={option.value || `__empty-${i}`}
        role="option"
        aria-selected={on}
        aria-disabled={option.disabled || undefined}
        data-active={i === active}
        className={`cm-dd-option${on ? ' cm-dd-option-on' : ''}${option.disabled ? ' cm-dd-option-disabled' : ''}`}
        onPointerEnter={() => setActive(i)}
        onClick={() => pick(option)}
      >
        <span className="cm-dd-check" aria-hidden>
          {on ? '✓' : ''}
        </span>
        <span className="cm-dd-option-label">{option.label}</span>
      </div>
    )
  }

  return (
    <div className={`cm-dd${className ? ` ${className}` : ''}`} ref={rootRef}>
      <button
        type="button"
        id={id}
        ref={triggerRef}
        className={`cm-dd-trigger${open ? ' cm-dd-trigger-open' : ''}`}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-haspopup="listbox"
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={onKeyDown}
      >
        <span className={`cm-dd-value${selected ? '' : ' cm-dd-value-placeholder'}`}>
          {selected ? selected.label : placeholder}
        </span>
        <IconChevronDown size={13} className="cm-dd-caret" />
      </button>

      {open && (
        <div
          id={listId}
          ref={listRef}
          role="listbox"
          aria-label={ariaLabel}
          className={`cm-dd-menu${flip ? ' cm-dd-menu-up' : ''}`}
        >
          {options.map(renderOption)}
          {groups.map((group) => (
            <div className="cm-dd-group" key={group.label}>
              <div className="cm-dd-group-label">{group.label}</div>
              {group.options.map(renderOption)}
            </div>
          ))}
          {flat.length === 0 && <div className="cm-dd-empty">没有可选项</div>}
        </div>
      )}
    </div>
  )
}
