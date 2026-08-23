import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useApp } from '../store/AppContext'
import * as searchApi from '../searchApi'
import type { SearchHit, SearchKind } from '../searchApi'
import { SEARCH_HL_END, SEARCH_HL_START } from '../searchApi'
import { formatClock } from '../utils/format'
import { IconBook, IconClose, IconDocument, IconMessage, IconSearch, IconTask, IconUsers } from './Icons'
import { IconRooms } from './CollabIcons'
import { artProps, avatarUrlForId } from '../avatars'
import UserAvatar from './UserAvatar'
import { useResolvedTheme } from '../theme'
import { locateMessage } from './Timeline'
import { openFilePreview } from './FileMessage'
import { openTaskProcess } from './TaskProcessPanel'
import { openRoomMemory } from './MemberPanel'
import '../styles/searchPanel.css'

interface SearchPanelProps {
  onClose: () => void
  /**
   * A7 群内搜索：群头部放大镜传进来，把结果域缩小到这一个房间
   * （服务端 `/api/search?roomId=` 本来就支持，这轮之前界面一直没接）。
   * 省略 = 老的全局 ⌘K 搜索，跨全部所在房间。
   */
  roomId?: string
}

const DEBOUNCE_MS = 250

type FilterKey = 'all' | SearchKind

const FILTERS: { key: FilterKey; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'room', label: '群聊' },
  { key: 'member', label: '成员' },
  { key: 'message', label: '消息' },
  { key: 'task', label: '任务' },
  { key: 'file', label: '文件' },
  { key: 'knowledge', label: '知识' },
]

/** 每类结果一个细笔画图标 —— 界面里不用 emoji 当图标（见 styles/DESIGN.md §11）。 */
const KIND_ICON: Record<SearchKind, React.ComponentType<{ size?: number }>> = {
  message: IconMessage,
  task: IconTask,
  file: IconDocument,
  knowledge: IconBook,
  room: IconRooms,
  member: IconUsers,
}

const KIND_LABEL: Record<SearchKind, string> = {
  message: '消息',
  task: '任务',
  file: '文件',
  knowledge: '群知识',
  room: '群聊',
  member: '成员',
}

/**
 * 分区顺序 = 从"去哪儿"到"找什么"：先是能直接跳过去的地方（群、人），
 * 再是内容本身。搜一个名字时，最想要的几乎总是那个群或那个人。
 */
const KIND_ORDER: SearchKind[] = ['room', 'member', 'message', 'task', 'file', 'knowledge']

/** Renders a snippet string, wrapping the sentinel-delimited match as <mark>. Never uses dangerouslySetInnerHTML — the text is user/agent authored. */
function HighlightedSnippet({ text }: { text: string }): React.ReactElement {
  const startIdx = text.indexOf(SEARCH_HL_START)
  const endIdx = text.indexOf(SEARCH_HL_END)
  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) {
    return <>{text}</>
  }
  const before = text.slice(0, startIdx)
  const match = text.slice(startIdx + 1, endIdx)
  const after = text.slice(endIdx + 1)
  return (
    <>
      {before}
      <mark className="sp-mark">{match}</mark>
      {after}
    </>
  )
}

export default function SearchPanel({ onClose, roomId }: SearchPanelProps): React.ReactElement {
  const { state, actions } = useApp()
  const theme = useResolvedTheme()
  const token = state.token

  const [query, setQuery] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [filter, setFilter] = useState<FilterKey>('all')
  const [results, setResults] = useState<SearchHit[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [selectedIndex, setSelectedIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const requestSeqRef = useRef(0)

  // Debounce the query so every keystroke doesn't fire a request.
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query), DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [query])

  // Run the search whenever the debounced query or the type filter changes.
  useEffect(() => {
    const trimmed = debouncedQuery.trim()
    if (!trimmed) {
      setResults([])
      setLoading(false)
      setError(null)
      return
    }
    const seq = ++requestSeqRef.current
    setLoading(true)
    setError(null)
    searchApi
      .search(token, trimmed, { kind: filter === 'all' ? undefined : filter, roomId, limit: 30 })
      .then(({ results: hits }) => {
        if (requestSeqRef.current !== seq) return // a newer request already landed
        setResults(hits)
        setSelectedIndex(0)
      })
      .catch((err: unknown) => {
        if (requestSeqRef.current !== seq) return
        setError(err instanceof Error ? err.message : String(err))
        setResults([])
      })
      .finally(() => {
        if (requestSeqRef.current === seq) setLoading(false)
      })
  }, [debouncedQuery, filter, token, roomId])

  // Autofocus the input and lock body scroll while the palette is open.
  useEffect(() => {
    inputRef.current?.focus()
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prevOverflow
    }
  }, [])

  /*
   * 结果按 kind 切分区渲染，但键盘上下键走的还是一条**扁平**的顺序 ——
   * 分区只是视觉上的分栏，不该把 ↑↓ 变成一个二维迷宫。这里同时算出分区结构
   * 和每条命中在扁平序列里的下标。
   */
  const sections = useMemo(() => {
    const byKind = new Map<SearchKind, SearchHit[]>()
    for (const hit of results) {
      const list = byKind.get(hit.kind)
      if (list) list.push(hit)
      else byKind.set(hit.kind, [hit])
    }
    let flatIndex = 0
    return KIND_ORDER.filter((kind) => byKind.has(kind)).map((kind) => ({
      kind,
      hits: byKind.get(kind)!.map((hit) => ({ hit, index: flatIndex++ })),
    }))
  }, [results])

  /** 扁平顺序 = 分区顺序展开后的顺序，键盘选中与之对齐。 */
  const flatHits = useMemo(() => sections.flatMap((s) => s.hits.map((h) => h.hit)), [sections])

  const handleSelect = useCallback(
    (hit: SearchHit) => {
      /*
       * A6/A7：消息命中且就是当前正开着的那个房间——直接定位，不用先
       * selectRoom 再什么都不做（本来就在这个房间里）。只有 `message`
       * 命中的 refId 是真正的消息 id（task/file/knowledge 的 refId 另有
       * 所指，见 searchApi.SearchHit 顶注），别的 kind 不走这条路。
       *
       * 跨房的消息命中走原来的跳房逻辑：目标房间的时间线窗口还没加载，
       * 这一步定位不了，只能先把人带过去——等 B1 历史分页做完，跳房后
       * 自动定位才有地基可接。
       */
      if (hit.kind === 'message') {
        if (hit.roomId === state.currentRoomId) {
          locateMessage(hit.roomId, hit.refId)
          onClose()
          return
        }
        actions.selectRoom(hit.roomId)
        onClose()
        return
      }

      /*
       * 桌面体检实锤 #2：file/task/knowledge 命中原来落进下面这条
       * "只切房"的兜底，点了跟没点一样。三者各自都有现成的跨组件事件
       * 通道（同 A6 的 locateMessage 一个模子——发起方广播，落点自己
       * 监听），这里补上"切房后再把事件带过去"这一步：
       *   · file      → openFilePreview（FileMessage.tsx，RoomView 接住，
       *                 转给 FilesPanel.focusRelPath）
       *   · task      → openTaskProcess（TaskProcessPanel.tsx，RoomView
       *                 接住，弹出这条任务的过程浮层——原任务中心拆掉后
       *                 的替身，没有独立的"任务中心"可跳了）
       *   · knowledge → openRoomMemory（MemberPanel.tsx 新增，MainLayout
       *                 接住，落到「群记忆」页签）
       * 同房时不必等 selectRoom（本来就在这个房间，RoomView/MainLayout
       * 的监听器已经挂着）；跨房时先 await selectRoom 把新房间的组件树
       * 换上去再发事件——目标组件按 roomId 挂载/过滤，发太早会被换场
       * 前的旧监听器接住，或者根本还没人在听。
       */
      const sameRoom = hit.roomId === state.currentRoomId
      if (hit.kind === 'file') {
        if (sameRoom) openFilePreview(hit.roomId, hit.refId)
        else void actions.selectRoom(hit.roomId).then(() => openFilePreview(hit.roomId, hit.refId))
        onClose()
        return
      }
      if (hit.kind === 'task') {
        if (sameRoom) openTaskProcess(hit.refId)
        else void actions.selectRoom(hit.roomId).then(() => openTaskProcess(hit.refId))
        onClose()
        return
      }
      if (hit.kind === 'knowledge') {
        if (sameRoom) openRoomMemory(hit.roomId)
        else void actions.selectRoom(hit.roomId).then(() => openRoomMemory(hit.roomId))
        onClose()
        return
      }

      // 群命中直接切到那个群；成员命中切到"你们共同所在的那个群"，
      // 服务端已经把这件事编码在 roomId 上（见 searchApi.SearchHit）。
      actions.selectRoom(hit.roomId)
      onClose()
    },
    [actions, onClose, state.currentRoomId],
  )

  function handleKeyDown(e: React.KeyboardEvent<HTMLDivElement>): void {
    if (e.key === 'Escape') {
      e.preventDefault()
      onClose()
      return
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setSelectedIndex((i) => (flatHits.length === 0 ? 0 : (i + 1) % flatHits.length))
      return
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      setSelectedIndex((i) => (flatHits.length === 0 ? 0 : (i - 1 + flatHits.length) % flatHits.length))
      return
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      const hit = flatHits[selectedIndex]
      if (hit) handleSelect(hit)
    }
  }

  function handleOverlayClick(e: React.MouseEvent<HTMLDivElement>): void {
    if (e.target === e.currentTarget) onClose()
  }

  const roomLookup = useMemo(() => {
    const m = new Map<string, string>()
    for (const r of state.rooms) m.set(r.id, r.name)
    return m
  }, [state.rooms])

  // A7：群内搜索没有独立的标题栏，靠输入框占位符 + 空态文案说清楚
  // "这次搜的范围是这一个群"，跟全局 ⌘K 搜索（roomId 省略）区分开。
  const scopedRoomName = roomId ? (roomLookup.get(roomId) ?? '这个群') : null

  const showEmpty = !loading && !error && debouncedQuery.trim() !== '' && results.length === 0
  const showIdle = debouncedQuery.trim() === '' && query.trim() === ''

  return (
    <div className="sp-overlay" onClick={handleOverlayClick}>
      <div
        className="sp-panel"
        role="dialog"
        aria-modal="true"
        aria-label={scopedRoomName ? `在「${scopedRoomName}」内搜索` : '搜索'}
        onKeyDown={handleKeyDown}
      >
        <div className="sp-search-row">
          <span className="sp-search-icon">
            <IconSearch size={18} />
          </span>
          <input
            ref={inputRef}
            className="sp-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={scopedRoomName ? `在「${scopedRoomName}」内搜索…` : '搜索群聊、成员、消息、任务、文件、群知识…'}
          />
          <button className="sp-close" onClick={onClose} aria-label="关闭">
            <IconClose size={16} />
          </button>
        </div>

        <div className="sp-filters">
          {FILTERS.map((f) => (
            <button
              key={f.key}
              className={`sp-filter-btn${filter === f.key ? ' sp-filter-btn-active' : ''}`}
              onClick={() => setFilter(f.key)}
            >
              {f.label}
            </button>
          ))}
        </div>

        <div className="sp-results">
          {showIdle && (
            <div className="sp-hint">
              {scopedRoomName ? `输入关键词，只搜「${scopedRoomName}」这一个群` : '输入关键词，搜索这个团队里的一切'}
            </div>
          )}
          {loading && (
            <div className="sp-skeletons" aria-label="搜索中">
              {[0, 1, 2, 3].map((i) => (
                <div className="sp-skeleton-row" key={i}>
                  <span className="cm-skeleton sp-skeleton-line sp-skeleton-line-title" />
                  <span className="cm-skeleton sp-skeleton-line" />
                </div>
              ))}
            </div>
          )}
          {error && <div className="sp-error">搜索失败：{error}</div>}
          {showEmpty && (
            <div className="sp-empty">
              <img {...artProps('emptySearch', theme, 'sp-empty-plate')} alt="" />
              <div className="sp-empty-title">没有找到匹配的内容</div>
              <div className="sp-empty-body">换个说法，或用上面的分类缩小范围。</div>
            </div>
          )}

          {!loading &&
            !error &&
            sections.map((section) => (
              <section className="sp-section" key={section.kind}>
                <div className="sp-section-head">
                  <span className="cm-label sp-section-label">{KIND_LABEL[section.kind]}</span>
                  <span className="sp-section-count">{section.hits.length}</span>
                </div>
                {section.hits.map(({ hit, index }) => {
                  const roomName = roomLookup.get(hit.roomId) ?? hit.roomName
                  const isMember = hit.kind === 'member'
                  const isAgent = isMember && hit.memberType === 'agent'
                  return (
                    <button
                      key={`${hit.kind}-${hit.roomId}-${hit.refId}`}
                      className={`sp-result${index === selectedIndex ? ' sp-result-active' : ''}`}
                      onClick={() => handleSelect(hit)}
                      onMouseEnter={() => setSelectedIndex(index)}
                    >
                      <span className="sp-result-icon" title={KIND_LABEL[hit.kind]}>
                        {isAgent ? (
                          // agent 同事用它自己的博物版画头像 —— 和聊天里、同事栏里是同一张脸
                          <img className="sp-result-avatar" src={avatarUrlForId(hit.refId, theme)} alt="" />
                        ) : isMember ? (
                          // 人类成员：refId 就是 user id，头像从 store 的 users 目录里取当前值
                          <UserAvatar
                            name={hit.title}
                            avatar={state.users[hit.refId]?.avatar}
                            className="sp-result-avatar"
                            initialClassName="sp-result-initial"
                          />
                        ) : (
                          React.createElement(KIND_ICON[hit.kind], { size: 16 })
                        )}
                      </span>
                      <span className="sp-result-body">
                        <span className="sp-result-title">
                          {hit.title || '(无标题)'}
                          {isMember && (
                            <span className="sp-result-tag">{isAgent ? 'agent 同事' : '成员'}</span>
                          )}
                        </span>
                        {/* 群命中的 snippet 就是群名本身，再重复一遍是废话 */}
                        {hit.kind !== 'room' && !isMember && (
                          <span className="sp-result-snippet">
                            <HighlightedSnippet text={hit.snippet} />
                          </span>
                        )}
                        <span className="sp-result-meta">
                          {hit.kind === 'room' ? (
                            <>切到这个群 · 创建于 {formatClock(hit.createdAt)}</>
                          ) : isMember ? (
                            <>在 {roomName}</>
                          ) : (
                            <>
                              {roomName} · {formatClock(hit.createdAt)}
                            </>
                          )}
                        </span>
                      </span>
                    </button>
                  )
                })}
              </section>
            ))}
        </div>
      </div>
    </div>
  )
}
