/*
 * 备份与恢复.
 *
 * A backup here is the whole server, not one room: database, every workspace,
 * and the immutable version history. Restoring therefore overwrites everyone's
 * data at once, which is why it costs an explicit checkbox and why the server
 * silently snapshots the current state first.
 *
 * All `/api/backups/*` endpoints are admin-only (403 otherwise). Inside the
 * console that is already guaranteed by the route gate, but the 403 wording is
 * handled anyway: a demoted account with a live session would otherwise see a
 * bare "Forbidden" and file a bug.
 */

import React, { useCallback, useEffect, useState } from 'react'
import { useApp } from '../../store/AppContext'
import * as backupApi from '../../backupApi'
import { BackupApiError } from '../../backupApi'
import type { BackupEntry, RestoreResult } from '../../backupApi'
import { AdminCard, AdminPageHeader, EmptyState, Note, SkeletonRows, formatBytes, formatDateTime } from '../panelKit'
import { ART } from '../../avatars'

const FORBIDDEN_HINT = '备份接口只对管理员开放，当前账号没有权限。'

function describe(err: unknown): string {
  if (err instanceof BackupApiError && err.status === 403) return FORBIDDEN_HINT
  return err instanceof Error ? err.message : String(err)
}

export default function AdminBackupPage(): React.ReactElement {
  const { state } = useApp()
  const token = state.token

  const [backups, setBackups] = useState<BackupEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [listError, setListError] = useState<string | null>(null)

  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)

  const [pendingDelete, setPendingDelete] = useState<string | null>(null)

  const [restoreTarget, setRestoreTarget] = useState<string | null>(null)
  const [restoreAck, setRestoreAck] = useState(false)
  const [restoring, setRestoring] = useState(false)
  const [restoreError, setRestoreError] = useState<string | null>(null)
  const [restoreDone, setRestoreDone] = useState<RestoreResult | null>(null)

  const load = useCallback(() => {
    if (!token) return
    setLoading(true)
    setListError(null)
    backupApi
      .listBackups(token)
      .then(({ backups: list }) => setBackups(list))
      .catch((err: unknown) => setListError(describe(err)))
      .finally(() => setLoading(false))
  }, [token])

  useEffect(load, [load])

  async function handleCreate(): Promise<void> {
    if (!token || creating) return
    setCreating(true)
    setCreateError(null)
    try {
      await backupApi.createBackupNow(token)
      load()
    } catch (err) {
      setCreateError(describe(err))
    } finally {
      setCreating(false)
    }
  }

  async function handleDownload(name: string): Promise<void> {
    if (!token) return
    try {
      await backupApi.downloadBackup(token, name)
    } catch (err) {
      setListError(describe(err))
    }
  }

  async function handleDeleteConfirmed(name: string): Promise<void> {
    if (!token) return
    try {
      await backupApi.deleteBackup(token, name)
      setPendingDelete(null)
      load()
    } catch (err) {
      setListError(describe(err))
    }
  }

  async function confirmRestore(): Promise<void> {
    if (!token || !restoreTarget || !restoreAck) return
    setRestoring(true)
    setRestoreError(null)
    try {
      const result = await backupApi.restoreBackupNow(token, restoreTarget)
      setRestoreDone(result)
      setRestoreTarget(null)
      setRestoreAck(false)
    } catch (err) {
      setRestoreError(describe(err))
    } finally {
      setRestoring(false)
    }
  }

  return (
    <>
      <AdminPageHeader
        art={ART.adminBackup}
        title="备份与恢复"
        lede="备份含数据库、全部群工作区（uploads / outputs / archive）与版本历史；不含预览缓存 —— 那个能从原文件重新生成，没必要占空间。"
        actions={
          <button type="button" className="ac-btn ac-btn-primary" onClick={handleCreate} disabled={creating || !token}>
            {creating ? '正在备份…' : '立即备份'}
          </button>
        }
      />

      {createError && <Note tone="error">备份失败：{createError}</Note>}
      {listError && <Note tone="error">{listError}</Note>}
      {restoreError && <Note tone="error">恢复失败：{restoreError}</Note>}
      {restoreDone && (
        <Note tone="success">
          {restoreDone.message}
          <br />
          恢复前已自动备份当前状态：
          <span className="ac-mono"> {restoreDone.preRestoreBackupPath.split('/').pop()}</span>
        </Note>
      )}

      <AdminCard title="已有备份" hint={loading ? undefined : `共 ${backups.length} 份`}>
        {loading && <SkeletonRows rows={2} />}
        {!loading && !listError && backups.length === 0 && (
          <EmptyState
            title="还没有任何备份"
            body="点右上角「立即备份」，会在服务器上打一份完整快照。"
            art={ART.emptyFolder}
          />
        )}
        {!loading && backups.length > 0 && (
          <ul className="ac-list">
            {backups.map((b) => (
              <li className="ac-list-row" key={b.name}>
                <div className="ac-list-main">
                  <div className="ac-list-title-line">
                    <span className="ac-list-title ac-mono">{b.name}</span>
                  </div>
                  <div className="ac-list-meta">
                    {formatBytes(b.sizeBytes)} · {formatDateTime(b.createdAt)}
                  </div>
                </div>
                <div className="ac-list-actions">
                  <button type="button" className="ac-btn ac-btn-outline" onClick={() => handleDownload(b.name)}>
                    下载
                  </button>
                  <button
                    type="button"
                    className="ac-btn ac-btn-outline"
                    onClick={() => {
                      setRestoreTarget(b.name)
                      setRestoreAck(false)
                      setRestoreError(null)
                    }}
                  >
                    恢复
                  </button>
                  {pendingDelete === b.name ? (
                    <>
                      <button
                        type="button"
                        className="ac-btn ac-btn-solid"
                        onClick={() => handleDeleteConfirmed(b.name)}
                      >
                        确认删除
                      </button>
                      <button type="button" className="ac-btn ac-btn-outline" onClick={() => setPendingDelete(null)}>
                        取消
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="ac-btn ac-btn-outline ac-btn-quiet"
                      onClick={() => setPendingDelete(b.name)}
                    >
                      删除
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </AdminCard>

      {restoreTarget && (
        <AdminCard title={`恢复 ${restoreTarget}`} className="ac-card-feature">
          <p className="ac-form-lede">
            恢复会用这份备份里的数据库、工作区与版本历史，<strong>覆盖服务器上现有的全部数据</strong>（所有群聊，
            所有人）。系统会先自动为当前状态存一份备份，但覆盖立刻写到磁盘上，而且
            <strong>必须重启服务端进程</strong>，恢复后的数据库才会真正生效。
          </p>
          <label className="ac-checkbox">
            <input type="checkbox" checked={restoreAck} onChange={(e) => setRestoreAck(e.target.checked)} />
            我已知晓风险，确认覆盖当前所有数据
          </label>
          <div className="ac-form-actions">
            <button
              type="button"
              className="ac-btn ac-btn-outline"
              onClick={() => {
                setRestoreTarget(null)
                setRestoreAck(false)
              }}
              disabled={restoring}
            >
              取消
            </button>
            <button
              type="button"
              className="ac-btn ac-btn-solid"
              onClick={confirmRestore}
              disabled={!restoreAck || restoring}
            >
              {restoring ? '恢复中…' : '确认恢复'}
            </button>
          </div>
        </AdminCard>
      )}
    </>
  )
}
