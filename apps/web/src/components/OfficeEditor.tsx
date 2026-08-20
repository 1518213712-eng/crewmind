import React, { useEffect, useId, useRef, useState } from 'react'
import type { WorkspaceFile } from '@shared/protocol'
import { useApp } from '../store/AppContext'
import * as sharedFolderApi from '../sharedFolderApi'
import { SharedFolderApiError } from '../sharedFolderApi'
import { IconAlert, IconClose } from './Icons'
import { getResolvedTheme } from '../theme'
import '../styles/officeEditor.css'

/**
 * 全屏切换的一对小图标 —— 展开角标 / 收拢角标。与 FilePreviewPane.tsx
 * 里那份定义完全一致，本次改动边界不含 Icons.tsx，两处各内联一份。
 *
 * 2026-08-16 从手画描边角标换成 Phosphor「corners-out」（未全屏，点了展开）／
 * 「corners-in」（已全屏，点了收拢），path 数据取自 @phosphor-icons/core@2.1.1
 * （MIT）。四个纯直角记号，没有物件结构可言，跟 Icons.tsx 里 plus/x 一类判定一致
 * ——单层 currentColor，不套 duotone 底形层。
 */
function FullscreenGlyph({ active, size = 14 }: { active: boolean; size?: number }): React.ReactElement {
  const svgProps = {
    width: size,
    height: size,
    viewBox: '0 0 256 256',
    'aria-hidden': true,
    focusable: false,
  }
  return active ? (
    <svg {...svgProps}>
      <path
        fill="currentColor"
        d="M152,96V48a8,8,0,0,1,16,0V88h40a8,8,0,0,1,0,16H160A8,8,0,0,1,152,96ZM96,152H48a8,8,0,0,0,0,16H88v40a8,8,0,0,0,16,0V160A8,8,0,0,0,96,152Zm112,0H160a8,8,0,0,0-8,8v48a8,8,0,0,0,16,0V168h40a8,8,0,0,0,0-16ZM96,40a8,8,0,0,0-8,8V88H48a8,8,0,0,0,0,16H96a8,8,0,0,0,8-8V48A8,8,0,0,0,96,40Z"
      />
    </svg>
  ) : (
    <svg {...svgProps}>
      <path
        fill="currentColor"
        d="M216,48V88a8,8,0,0,1-16,0V56H168a8,8,0,0,1,0-16h40A8,8,0,0,1,216,48ZM88,200H56V168a8,8,0,0,0-16,0v40a8,8,0,0,0,8,8H88a8,8,0,0,0,0-16Zm120-40a8,8,0,0,0-8,8v32H168a8,8,0,0,0,0,16h40a8,8,0,0,0,8-8V168A8,8,0,0,0,208,160ZM88,40H48a8,8,0,0,0-8,8V88a8,8,0,0,0,16,0V56H88a8,8,0,0,0,0-16Z"
      />
    </svg>
  )
}

const HEARTBEAT_INTERVAL_MS = 30_000
const SCRIPT_LOAD_TIMEOUT_MS = 15_000

/** Shared copy for every "the doc-conversion/document-server infrastructure is
 * down" state below, regardless of which step caught it — one sentence the
 * user can act on (总控台) rather than a stack of English fetch errors. */
const DOC_SERVICE_DOWN_MESSAGE = '文档服务未启动 —— 请在总控台启动文档服务后重试'

// --- Minimal typing for the OnlyOffice/ONLYOFFICE-style DocsAPI global the
// document server's script installs on `window`. We only need the two
// members we actually call — no reason to let `any` leak past this file. ---

interface DocEditorInstance {
  destroyEditor?: () => void
}

interface DocsApiGlobal {
  DocEditor: new (elementId: string, config: Record<string, unknown>) => DocEditorInstance
}

declare global {
  interface Window {
    DocsAPI?: DocsApiGlobal
  }
}

/**
 * Thrown by `loadDocsApiScript` when the `<script src>` never loaded because
 * the document server itself wasn't reachable (connection refused / DNS
 * failure show up here as a plain script `error` event with no detail, and a
 * server that never answers shows up as our own timeout) — as opposed to the
 * script loading fine but `window.DocsAPI` not being what's expected
 * afterwards, which is a different, rarer failure kind. The server-side
 * session endpoint already probes reachability up front (see
 * sharedfolder/onlyoffice.ts) and answers 503 with `code: 'doc_service_down'`
 * for the same condition — this is the backstop for the doc server going
 * down in the gap between minting the session and the browser loading its
 * script, or for document-server builds without a working `/healthcheck`.
 */
class DocServiceUnreachableError extends Error {}

// Dedup script loads by URL: several editor opens (or a fast remount) should
// never inject the same <script src> twice. Failed loads are evicted from the
// cache so a later retry (e.g. the document server comes up) can succeed.
const scriptLoadPromises = new Map<string, Promise<void>>()

function loadDocsApiScript(url: string, timeoutMs: number): Promise<void> {
  const cached = scriptLoadPromises.get(url)
  if (cached) return cached

  const promise = new Promise<void>((resolve, reject) => {
    if (window.DocsAPI) {
      resolve()
      return
    }

    const existing = Array.from(document.getElementsByTagName('script')).find(
      (s) => s.dataset.crewmindDocsApi === url,
    )
    const script = existing ?? document.createElement('script')
    if (!existing) {
      script.src = url
      script.async = true
      script.dataset.crewmindDocsApi = url
      document.head.appendChild(script)
    }

    let settled = false
    const timer = window.setTimeout(() => {
      if (settled) return
      settled = true
      reject(new DocServiceUnreachableError('加载文档编辑器脚本超时，请确认文档服务器已启动'))
    }, timeoutMs)

    script.addEventListener('load', () => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      if (window.DocsAPI) resolve()
      else reject(new Error('文档编辑器脚本未正确初始化'))
    })
    script.addEventListener('error', () => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      reject(new DocServiceUnreachableError('加载文档编辑器脚本失败'))
    })
  })

  scriptLoadPromises.set(url, promise)
  promise.catch(() => scriptLoadPromises.delete(url))
  return promise
}

type Phase =
  | 'locking'
  | 'locked-by-other'
  | 'opening-session'
  | 'unavailable'
  | 'session-error'
  | 'loading-script'
  | 'script-error'
  | 'ready'

function describeLockError(err: unknown, file: WorkspaceFile): string {
  if (file.lock) return `${file.lock.userName} 正在编辑，请稍后再试`
  if (err instanceof Error && err.message) return err.message
  return '该文件正被他人编辑，请稍后再试'
}

export default function OfficeEditor({
  roomId,
  file,
  onClose,
}: {
  roomId: string
  file: WorkspaceFile
  onClose: () => void
}): React.ReactElement {
  const { state } = useApp()
  const token = state.token
  const rawId = useId()
  const containerId = `office-editor-${rawId.replace(/[^a-zA-Z0-9]/g, '')}`

  const [phase, setPhase] = useState<Phase>('locking')
  const [message, setMessage] = useState<string | null>(null)
  const [heartbeatWarning, setHeartbeatWarning] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)
  // Bumped by the "重试" button to re-run the whole lock -> session -> script
  // effect below from scratch — the common recovery path is "I just started
  // the doc service from 总控台, let me try again" rather than closing and
  // reopening the file.
  const [retryTick, setRetryTick] = useState(0)
  function retry(): void {
    setRetryTick((n) => n + 1)
  }

  const editorInstanceRef = useRef<DocEditorInstance | null>(null)
  // Mirrors "do we currently hold the lock" so both the unmount cleanup and
  // the beforeunload handler know whether there's anything to release.
  const lockHeldRef = useRef(false)

  // --- Lock -> editor-session -> script -> mount lifecycle. Every early
  // return releases the lock it acquired, so nothing is left dangling
  // regardless of which step fails or when the component unmounts. ---
  useEffect(() => {
    if (!token) return
    let cancelled = false
    // Typed as `number` (not `ReturnType<typeof window.setInterval>`): with
    // @types/node in the program, that generic picks Node's overload of the
    // global `setInterval`, while `window.setInterval` itself resolves to
    // the DOM overload — the two disagree on the return type.
    let heartbeatTimer: number | undefined

    async function releaseLockBestEffort(): Promise<void> {
      if (!lockHeldRef.current) return
      lockHeldRef.current = false
      try {
        await sharedFolderApi.releaseLock(token!, roomId, file.relPath)
      } catch {
        // Best effort — the server expires stale locks on its own.
      }
    }

    async function run(): Promise<void> {
      setPhase('locking')
      setMessage(null)

      try {
        await sharedFolderApi.acquireLock(token!, roomId, file.relPath)
        lockHeldRef.current = true
      } catch (err) {
        if (!cancelled) {
          setPhase('locked-by-other')
          setMessage(describeLockError(err, file))
        }
        return
      }
      if (cancelled) {
        void releaseLockBestEffort()
        return
      }

      setPhase('opening-session')
      let apiUrl: string
      let config: Record<string, unknown>
      try {
        // 主题在"打开编辑器"这一刻定格（读 store，不订阅）：服务端把它映射成
        // OnlyOffice 的 uiTheme。不用 useResolvedTheme() 进 effect 依赖 ——
        // 编辑中途换肤不该把整个编辑会话（锁 + iframe）拆掉重建。
        const { session } = await sharedFolderApi.getEditorSession(token!, roomId, file.relPath, getResolvedTheme())
        apiUrl = session.apiUrl
        config = session.config
      } catch (err) {
        if (!cancelled) {
          if (err instanceof SharedFolderApiError && err.status === 503) {
            setPhase('unavailable')
            setMessage(err.code === 'doc_service_down' ? DOC_SERVICE_DOWN_MESSAGE : err.message)
          } else {
            setPhase('session-error')
            setMessage(err instanceof Error ? err.message : String(err))
          }
        }
        void releaseLockBestEffort()
        return
      }
      if (cancelled) {
        void releaseLockBestEffort()
        return
      }

      setPhase('loading-script')
      try {
        await loadDocsApiScript(apiUrl, SCRIPT_LOAD_TIMEOUT_MS)
      } catch (err) {
        if (!cancelled) {
          setPhase('script-error')
          setMessage(err instanceof DocServiceUnreachableError ? DOC_SERVICE_DOWN_MESSAGE : err instanceof Error ? err.message : String(err))
        }
        void releaseLockBestEffort()
        return
      }
      if (cancelled || !window.DocsAPI) {
        if (!cancelled) {
          setPhase('script-error')
          setMessage('文档编辑器脚本未正确初始化')
        }
        void releaseLockBestEffort()
        return
      }

      // Reveal the mount node before handing it to DocsAPI — some document
      // editors size themselves off the container's rendered dimensions and
      // misbehave if it's still display:none.
      setPhase('ready')
      try {
        editorInstanceRef.current = new window.DocsAPI.DocEditor(containerId, config)
      } catch (err) {
        if (!cancelled) {
          setPhase('script-error')
          setMessage(err instanceof Error ? err.message : String(err))
        }
        void releaseLockBestEffort()
        return
      }

      if (cancelled) {
        try {
          editorInstanceRef.current?.destroyEditor?.()
        } catch {
          // ignore — tearing down regardless
        }
        editorInstanceRef.current = null
        void releaseLockBestEffort()
        return
      }

      heartbeatTimer = window.setInterval(() => {
        sharedFolderApi
          .acquireLock(token!, roomId, file.relPath)
          .then(() => setHeartbeatWarning(false))
          .catch(() => setHeartbeatWarning(true))
      }, HEARTBEAT_INTERVAL_MS)
    }

    void run()

    return () => {
      cancelled = true
      if (heartbeatTimer !== undefined) window.clearInterval(heartbeatTimer)
      try {
        editorInstanceRef.current?.destroyEditor?.()
      } catch {
        // ignore — tearing down regardless
      }
      editorInstanceRef.current = null
      void releaseLockBestEffort()
    }
    // file.lock is intentionally excluded — it's only read once, to word the
    // initial "locked by other" message; re-running this effect on every
    // lock-field change would tear down and re-acquire for no reason.
    // `retryTick` IS meant to re-run this from scratch — that's the whole
    // point of the "重试" button below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, roomId, file.relPath, containerId, retryTick])

  // Best-effort release if the whole tab closes while we hold the lock.
  // `keepalive` lets the DELETE survive the page teardown; we don't (can't)
  // await it here — unload handlers run synchronously.
  useEffect(() => {
    if (!token) return
    function handleBeforeUnload(): void {
      if (!lockHeldRef.current) return
      lockHeldRef.current = false
      void sharedFolderApi.releaseLock(token!, roomId, file.relPath, { keepalive: true })
    }
    window.addEventListener('beforeunload', handleBeforeUnload)
    return () => window.removeEventListener('beforeunload', handleBeforeUnload)
  }, [token, roomId, file.relPath])

  // Esc backs out of fullscreen only — it doesn't touch the editing session
  // (no lock release, no unmount), same reasoning as FilePreviewPane.
  useEffect(() => {
    if (!fullscreen) return
    function onKeyDown(e: KeyboardEvent): void {
      if (e.key === 'Escape') setFullscreen(false)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [fullscreen])

  const connecting = phase === 'locking' || phase === 'opening-session' || phase === 'loading-script'

  const connectingLabel =
    phase === 'locking' ? '正在获取编辑锁…' : phase === 'opening-session' ? '正在打开编辑会话…' : '正在加载在线编辑器…'

  return (
    <aside className={`office-editor-pane${fullscreen ? ' office-editor-pane-fullscreen' : ''}`}>
      <div className="office-editor-header">
        <div className="office-editor-header-info">
          <div className="office-editor-name" title={file.relPath}>
            {file.name}
          </div>
          <div className="office-editor-status">
            {connecting && (
              <>
                <span className="office-editor-spinner" aria-hidden="true" />
                {connectingLabel}
              </>
            )}
            {phase === 'ready' && !heartbeatWarning && '已连接 · 自动保存'}
            {phase === 'ready' && heartbeatWarning && <span className="office-editor-status-warning">锁续期失败</span>}
          </div>
        </div>
        {/*
          全屏只切 CSS 定位（见 officeEditor.css），不改这棵树的结构——
          OnlyOffice 的 iframe 挂在下面 #containerId 那个 mount 节点上，
          DOM 稍微一挪它就会重新连一次。这枚按钮只翻一个 className。
        */}
        <button
          className="office-editor-fullscreen"
          onClick={() => setFullscreen((v) => !v)}
          aria-label={fullscreen ? '还原' : '全屏'}
          title={fullscreen ? '还原' : '全屏编辑'}
        >
          <FullscreenGlyph active={fullscreen} />
        </button>
        <button className="office-editor-close" onClick={onClose} aria-label="关闭编辑器">
          <IconClose size={14} />
          关闭编辑器
        </button>
      </div>

      {phase === 'ready' && heartbeatWarning && (
        <div className="office-editor-lock-bar">
          <IconAlert size={15} />
          锁续期失败，可能有人正在同时编辑此文件——保存前请确认内容没有冲突。
        </div>
      )}

      <div className="office-editor-body">
        {connecting && (
          <div className="office-editor-message">
            <span className="office-editor-spinner office-editor-spinner-lg" aria-hidden="true" />
            <div className="office-editor-message-text">{connectingLabel}</div>
          </div>
        )}

        {phase === 'locked-by-other' && (
          <div className="office-editor-message office-editor-message-info">
            <IconAlert size={20} />
            <div className="office-editor-message-text">{message ?? '该文件正被他人编辑，请稍后再试'}</div>
            <button type="button" className="office-editor-retry" onClick={retry}>
              重试
            </button>
          </div>
        )}
        {phase === 'unavailable' && (
          <div className="office-editor-message office-editor-message-error">
            <IconAlert size={20} />
            <div className="office-editor-message-text">{message ?? '服务器未配置在线编辑器'}</div>
            <button type="button" className="office-editor-retry" onClick={retry}>
              重试
            </button>
          </div>
        )}
        {(phase === 'session-error' || phase === 'script-error') && (
          <div className="office-editor-message office-editor-message-error">
            <IconAlert size={20} />
            <div className="office-editor-message-text">{message ?? '打开在线编辑器失败'}</div>
            <button type="button" className="office-editor-retry" onClick={retry}>
              重试
            </button>
          </div>
        )}

        {/* Always mounted (just hidden) so DocsAPI has a live DOM node to
            attach to the instant the script resolves. */}
        <div id={containerId} className="office-editor-mount" hidden={phase !== 'ready'} />
      </div>
    </aside>
  )
}
