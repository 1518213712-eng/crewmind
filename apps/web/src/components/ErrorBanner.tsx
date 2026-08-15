import React from 'react'
import { useApp } from '../store/AppContext'
import { IconClose } from './Icons'

export default function ErrorBanner(): React.ReactElement | null {
  const { state, actions } = useApp()
  if (!state.lastError) return null

  return (
    <div className="error-banner" role="alert">
      <span>{state.lastError}</span>
      <button className="error-banner-close" onClick={actions.dismissError} aria-label="关闭">
        <IconClose size={16} />
      </button>
    </div>
  )
}
