import React, { useEffect, useState } from 'react'
import * as api from '../api'
import { useApp } from '../store/AppContext'
import AmbientVideo from './AmbientMedia'
import { artUrl, motionPosterKey, motionUrl } from '../avatars'
import { useResolvedTheme } from '../theme'
import '../styles/join.css'

type Tab = 'login' | 'register'

/* --------------------------------------------------------------------------
 * 登录过场 —— 「光收拢」进入工作台（样式与 keyframes 在 global.css）。
 *
 * 只在**登录 / 注册成功的那一刻**播：autologin（已有 token 刷新页面）
 * 根本不会挂载 JoinPage，天然不播 —— 过场属于"登录动作"，不属于"回到页面"。
 *
 * 层直接挂在 document.body 上而不是 React 树里：登录成功的下一帧 JoinPage
 * 就被卸载了，React 里的任何节点都活不过这次切换；body 上的这一层则稳稳
 * 盖在正在挂载的工作台之上，动画走完整层移除（与 sendBurst.ts 同一套
 * "只有生和死"的纪律）。
 *
 * prefers-reduced-motion 下**直接跳过整个过场**（一个节点都不生成），
 * 不是加速 —— CSS 里另有一道 display:none 兜底。
 * -------------------------------------------------------------------------- */

/** 收拢 500ms + 淡出 220ms，再留一点余量回收 DOM。 */
const LOGIN_PASS_TOTAL_MS = 800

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

  const loginMotion = motionUrl('login', theme)
  const loginPoster = artUrl(motionPosterKey('login'), theme)

  return (
    <div className="join-page">
      {/*
        左半幅是第一印象，v4 起是**双主题的主视觉**：

          浅色「精密仪器」 hero-login-light：精密辐射线阵 + 同心弧，
            右侧一枚陶土光核，左侧大留白。配 login-ambient-light 的缓慢漂移。
          深色「暗夜引擎」 hero-login-dark：深底斜向透光带交叠 + 星云质感。
            配 login-ambient-dark —— 缓慢流动的螺旋星云，本轮视觉冲击最强的一段，
            所以给它整幅半屏，不压成小块（压小了动态感就埋没了）。

        视频四条规矩由 <AmbientVideo> 保证：muted/autoplay/loop/playsInline、
        必带 poster（就是同主题那张静态图）、reduced-motion 下根本不渲染
        <video>、同屏最多一段。某个主题没有视频时 motionUrl 返回 null，
        这里就只铺静态图 —— 绝不拿另一个主题的视频顶上。

        v3 那三层纯 CSS 的光（网格 + 两团呼吸光晕 + 产品名）全部保留，
        叠在主视觉之上：素材负责"第一眼"，光负责"活着"。
      */}
      <figure className="join-plate" aria-hidden>
        {loginMotion ? (
          <AmbientVideo className="join-plate-media" src={loginMotion} poster={loginPoster} />
        ) : (
          <img className="join-plate-media" src={loginPoster} alt="" draggable={false} />
        )}
        <div className="join-plate-field">
          <span className="join-plate-halo" />
          <span className="join-plate-halo join-plate-halo-b" />
        </div>
        <div className="join-plate-mark">Crewmind</div>
        <figcaption className="join-plate-caption">自托管团队 agent 工作台</figcaption>
      </figure>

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
