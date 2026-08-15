/*
 * 工作准则 —— the one document every agent in every room starts from.
 *
 * Roles are a retired concept: there is no per-role system prompt any more, so
 * this text IS the team's shared working style. It is injected into every new
 * task, which makes it the single highest-leverage — and highest-cost — thing
 * on the server: every extra paragraph is paid for on every task, forever.
 * Hence the byte counter sitting next to the save button rather than hidden in
 * a tooltip.
 */

import React, { useEffect, useState } from 'react'
import { useApp } from '../../store/AppContext'
import * as adminApi from '../../adminApi'
import { AdminCard, AdminPageHeader, Badge, Note, SkeletonRows, formatDateTime } from '../panelKit'
import { ART } from '../../avatars'

function byteLength(text: string): number {
  return new TextEncoder().encode(text).length
}

export default function AdminPrinciplesPage(): React.ReactElement {
  const { state } = useApp()
  const token = state.token

  const [content, setContent] = useState('')
  const [savedContent, setSavedContent] = useState('')
  const [defaultText, setDefaultText] = useState('')
  const [maxBytes, setMaxBytes] = useState<number | null>(null)
  const [updatedAt, setUpdatedAt] = useState(0)
  const [isDefault, setIsDefault] = useState(false)

  const [loading, setLoading] = useState(true)
  const [unavailable, setUnavailable] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    if (!token) return
    let cancelled = false
    setLoading(true)
    setUnavailable(false)
    setError(null)
    adminApi
      .getWorkingPrinciples(token)
      .then((doc) => {
        if (cancelled) return
        setContent(doc.content)
        setSavedContent(doc.content)
        setDefaultText(doc.default)
        setMaxBytes(doc.maxBytes)
        setUpdatedAt(doc.updatedAt)
        setIsDefault(doc.isDefault)
      })
      .catch((err: unknown) => {
        if (cancelled) return
        if (adminApi.isNotImplemented(err)) setUnavailable(true)
        else setError(adminApi.errorText(err))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [token])

  async function handleSave(): Promise<void> {
    if (!token) return
    setSaving(true)
    setError(null)
    setSaved(false)
    try {
      const doc = await adminApi.updateWorkingPrinciples(token, content)
      setContent(doc.content)
      setSavedContent(doc.content)
      setUpdatedAt(doc.updatedAt)
      setIsDefault(doc.isDefault)
      setSaved(true)
      window.setTimeout(() => setSaved(false), 3000)
    } catch (err) {
      setError(adminApi.errorText(err))
    } finally {
      setSaving(false)
    }
  }

  const bytes = byteLength(content)
  const overLimit = maxBytes !== null && bytes > maxBytes
  const dirty = content !== savedContent

  return (
    <>
      <AdminPageHeader
        art={ART.adminGuidelines}
        title="工作准则"
        lede="这份文档会随每一次新任务发给每一个 agent，是全团队共同的工作方式。它也因此是服务器上最贵的一段文字 —— 写得越长，每个任务都要多付一次钱。"
      />

      <AdminCard
        title="全局准则"
        hint={
          updatedAt ? (
            <>
              上次更新 {formatDateTime(updatedAt)}
              {isDefault && ' · 当前是出厂默认内容'}
            </>
          ) : undefined
        }
        actions={isDefault ? <Badge tone="feature">默认</Badge> : undefined}
      >
        {loading && <SkeletonRows rows={4} />}
        {!loading && unavailable && (
          <Note>
            服务端未提供该接口（<span className="ac-mono">GET /api/roles/working-principles</span> 尚未实现）。
          </Note>
        )}
        {!loading && !unavailable && (
          <>
            <textarea
              className="ac-principles-textarea"
              value={content}
              onChange={(e) => setContent(e.target.value)}
              spellCheck={false}
              aria-label="全局工作准则"
            />
            <div className="ac-principles-foot">
              <span className={`ac-principles-count${overLimit ? ' ac-principles-count-over' : ''}`}>
                {bytes.toLocaleString()}
                {maxBytes ? ` / ${maxBytes.toLocaleString()}` : ''} 字节
              </span>
              <span className="ac-principles-foot-spacer" />
              {saved && <span className="ac-principles-saved">已保存</span>}
              {defaultText && content !== defaultText && (
                <button type="button" className="ac-btn ac-btn-outline" onClick={() => setContent(defaultText)}>
                  恢复默认
                </button>
              )}
              {dirty && (
                <button type="button" className="ac-btn ac-btn-outline" onClick={() => setContent(savedContent)}>
                  撤销改动
                </button>
              )}
              <button
                type="button"
                className="ac-btn ac-btn-primary"
                onClick={handleSave}
                disabled={saving || overLimit || !dirty}
              >
                {saving ? '保存中…' : '保存'}
              </button>
            </div>
            {overLimit && <Note tone="error">超出服务端上限，先删掉一些内容再保存。</Note>}
            {error && <Note tone="error">{error}</Note>}
          </>
        )}
      </AdminCard>
    </>
  )
}
