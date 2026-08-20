import React from 'react'
import { useApp } from '../store/AppContext'
import '../styles/serverDown.css'

/*
 * 断服提示页（2026-08-20）——App 启动阶段（AppContext 恢复会话 / 首个 API
 * 调用）探到网络层失败（fetch 网络错误 / 超时，非 401）时的全屏替代页，
 * 见 store/AppContext.tsx 的 `serverDown` 与两条 boot effect。
 *
 * 只覆盖「一打开就连不上」——AppContext 只在 authStatus 还是 'restoring'
 * 或 'unauthenticated' 时才会把 serverDown 置真，一旦真正登录成功
 * （authStatus === 'authenticated'）这条状态就再也不会被这段逻辑触碰，
 * 登录后中途断线是 ws 重连提示（RoomList.tsx）的地盘，这里不接管。
 *
 * 自动恢复：AppContext 内部的 5s 轮询会在这个组件挂载期间持续重试
 * bootstrap-status / getMe；一旦成功，serverDown 翻回 false，App.tsx
 * 自然切回 JoinPage / MainLayout，用户不需要点任何东西。这里的「重试」
 * 按钮只是让等不及的人手动催一次同一个轮询。
 */

/** 紫舵轮——纯线稿，跟随 currentColor，色值由外层 .server-down-icon 设成 --action-primary。 */
function HelmWheelIcon(): React.ReactElement {
  return (
    <svg viewBox="0 0 64 64" width="40" height="40" fill="none" aria-hidden="true">
      <circle cx="32" cy="32" r="22" stroke="currentColor" strokeWidth="3" />
      <circle cx="32" cy="32" r="6" stroke="currentColor" strokeWidth="3" />
      {/* 八根辐条：外圈到轮毂，四条主轴 + 四条对角 */}
      <path
        d="M32 10v16M32 38v16M10 32h16M38 32h16M16.7 16.7l11.3 11.3M35.9 35.9l11.3 11.3M47.3 16.7 36 28M28 36 16.7 47.3"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
      />
    </svg>
  )
}

export default function ServerDownScreen(): React.ReactElement {
  const { actions } = useApp()

  return (
    <div className="server-down-page" role="alert">
      <div className="server-down-card">
        <div className="server-down-icon">
          <HelmWheelIcon />
        </div>
        <h1 className="server-down-title">服务器未在运行</h1>
        <p className="server-down-text">连不上 Crewmind 服务器，请联系管理员启动服务器，或稍后再试。</p>
        <button className="server-down-retry" type="button" onClick={() => actions.retryConnection()}>
          重试
        </button>
        <p className="server-down-hint">服务器恢复后会自动进入，不用一直点这个按钮</p>
      </div>
    </div>
  )
}
