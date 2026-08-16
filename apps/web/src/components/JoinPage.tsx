import React, { useEffect, useState } from 'react'
import * as api from '../api'
import { useApp } from '../store/AppContext'
import AmbientVideo from './AmbientMedia'
import { artUrl, motionPosterKey, motionUrl } from '../avatars'
import { useResolvedTheme } from '../theme'
import '../styles/join.css'

type Tab = 'login' | 'register'

/* --------------------------------------------------------------------------
 * 登录过场（v5：简化）—— 一层纯色淡出，160ms（样式与 keyframe 在 global.css
 * 的 `.cm-login-pass` / `cm-login-fade-out`）。
 *
 * v4 是「光从四沿收拢」的一整套 500ms 光环 + 220ms 淡出；v5「干净的 AI
 * 工作台」不再有这种发光的签名时刻，改成最朴素的一层画布色淡出，
 * 挡一下工作台的首帧装载，仅此而已。
 *
 * 只在**登录 / 注册成功的那一刻**播：autologin（已有 token 刷新页面）
 * 根本不会挂载 JoinPage，天然不播——过场属于"登录动作"，不属于"回到页面"。
 * 层直接挂在 document.body 上而不是 React 树里：登录成功的下一帧 JoinPage
 * 就被卸载了，React 里的任何节点都活不过这次切换。
 *
 * prefers-reduced-motion 下**直接跳过整个过场**（一个节点都不生成），
 * 不是加速——CSS 里另有一道 display:none 兜底。
 * -------------------------------------------------------------------------- */

/** 160ms 淡出，留一点余量回收 DOM。 */
const LOGIN_PASS_TOTAL_MS = 220

function playLoginTransition(): void {
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const layer = document.createElement('div')
  layer.className = 'cm-login-pass'
  layer.setAttribute('aria-hidden', 'true')
  document.body.appendChild(layer)
  window.setTimeout(() => layer.remove(), LOGIN_PASS_TOTAL_MS)
}

export default function JoinPage(): React.ReactElement {
  const { actions } = useApp()
  const theme = useResolvedTheme()
  const [tab, setTab] = useState<Tab>('login')
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [inviteCode, setInviteCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /**
   * null while unknown. Drives two things: whether the invite-code field is
   * shown, and which tab opens first — a server with no accounts has nothing
   * to log into, so it should land on "register".
   */
  const [bootstrap, setBootstrap] = useState<api.BootstrapStatus | null>(null)

  useEffect(() => {
    let cancelled = false
    api
      .getBootstrapStatus()
      .then((status) => {
        if (cancelled) return
        setBootstrap(status)
        if (status.needsBootstrap) setTab('register')
      })
      .catch(() => {
        // An unreachable server shouldn't blank the form: fall back to the
        // ordinary flow (invite code shown, login first) and let the actual
        // submit report the real problem.
        if (!cancelled) setBootstrap({ needsBootstrap: false, claimableAccounts: 0 })
      })
    return () => {
      cancelled = true
    }
  }, [])

  const isFirstUser = bootstrap?.needsBootstrap === true
  const canSubmit = name.trim().length > 0 && password.length > 0 && !busy

  function switchTab(next: Tab): void {
    setTab(next)
    setError(null)
  }

  async function handleSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault()
    if (!canSubmit) return
    setBusy(true)
    setError(null)
    try {
      if (tab === 'login') {
        await actions.login(name, password)
      } else {
        await actions.register(name, password, isFirstUser ? undefined : inviteCode)
      }
      // 成功才播；失败走 catch，界面上什么也不该闪。挂层与 React 切换视图
      // 在同一轮微任务里完成，浏览器要到下一次 paint 才呈现 —— 不会先闪
      // 一帧工作台再被盖住。
      playLoginTransition()
    } catch (err) {
      setError(err instanceof Error ? err.message : tab === 'login' ? '登录失败，请重试' : '注册失败，请重试')
    } finally {
      setBusy(false)
    }
  }

  /*
   * v5.1：单栏居中卡片，但**保留一枚 AmbientVideo 插槽**——用户点名黑+紫
   * 定版之后，登录页允许铺一层极低调的全屏氛围视频（`motion/login-ambient-
   * {light,dark}.mp4`），当**背景**而不是 v4 那种占半屏的主视觉。
   *
   * 素材由另一个 agent 制作，这里先接好线：<AmbientVideo> 自带四条老规矩
   * （muted/autoplay/loop/playsInline、必须带 poster、reduced-motion 下
   * 只渲染 poster、同屏最多一段）。视频文件在服务器上不存在也不会报错——
   * `<video src>` 404 时浏览器就是请求失败 + 继续显示 `poster`，不抛
   * JS 异常；`motionUrl()` 对 'login' 两个主题都标了 true，所以这里
   * 始终会尝试挂视频，文件到位前用户看到的就是 poster 静态图。
   *
   * 视觉上极克制：铺满整个视口、低透明度、叠一层画布色 scrim，
   * 卡片本身完全不透明——这不是 v4 的"半屏英雄图"，只是纯色背景上
   * 一点点若有若无的氛围，卡片的可读性不依赖它是否加载成功。
   */
  const loginMotion = motionUrl('login', theme)
  const loginPoster = artUrl(motionPosterKey('login'), theme)

  return (
    <div className="join-page">
      <div className="join-backdrop" aria-hidden>
        {loginMotion ? (
          <AmbientVideo className="join-backdrop-media" src={loginMotion} poster={loginPoster} />
        ) : (
          <img className="join-backdrop-media" src={loginPoster} alt="" draggable={false} />
        )}
      </div>
      <form className="join-card" onSubmit={handleSubmit}>
        <div className="join-mark">Crewmind</div>

        <div className="join-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'login'}
            className={`join-tab${tab === 'login' ? ' join-tab-active' : ''}`}
            onClick={() => switchTab('login')}
          >
            登录
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'register'}
            className={`join-tab${tab === 'register' ? ' join-tab-active' : ''}`}
            onClick={() => switchTab('register')}
          >
            注册
          </button>
        </div>

        <h1 className="join-title">{tab === 'login' ? '登录团队工作台' : '创建你的账号'}</h1>
        <p className="join-subtitle">
          {tab === 'login'
            ? '用同一个账号登录，电脑和手机看到的就是同一份工作台'
            : isFirstUser
              ? '这台服务器还没有任何账号'
              : '注册需要管理员发放的邀请码'}
        </p>

        {tab === 'register' && isFirstUser && (
          <div className="join-notice">你将成为该服务器的管理员，可以邀请其他成员加入。</div>
        )}

        <input
          className="join-input"
          type="text"
          placeholder="你的昵称"
          value={name}
          onChange={(e) => setName(e.target.value)}
          autoComplete="username"
          autoFocus
          maxLength={40}
        />

        <input
          className="join-input"
          type="password"
          placeholder={tab === 'register' ? '设置密码（至少 8 位）' : '密码'}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete={tab === 'register' ? 'new-password' : 'current-password'}
          maxLength={200}
        />

        {tab === 'register' && !isFirstUser && (
          <input
            className="join-input"
            type="text"
            placeholder="邀请码"
            value={inviteCode}
            onChange={(e) => setInviteCode(e.target.value)}
            autoComplete="off"
            spellCheck={false}
          />
        )}

        {error && <div className="join-error">{error}</div>}

        <button className="join-submit" type="submit" disabled={!canSubmit}>
          {busy ? (tab === 'login' ? '登录中…' : '注册中…') : tab === 'login' ? '登录' : '注册'}
        </button>

        {/* Self-hosted, no outbound mail: there is no automated "forgot password"
            flow to build, so this just points at the one recovery path that
            actually exists — an admin resetting it by hand. */}
        {tab === 'login' && <p className="join-forgot">忘记密码？请联系管理员重置</p>}

        <p className="join-hint">
          {tab === 'login' ? (
            <>
              还没有账号？
              <button type="button" className="join-link" onClick={() => switchTab('register')}>
                去注册
              </button>
            </>
          ) : (
            <>
              已经有账号了？
              <button type="button" className="join-link" onClick={() => switchTab('login')}>
                去登录
              </button>
            </>
          )}
        </p>
      </form>
    </div>
  )
}
