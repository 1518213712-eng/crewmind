/*
 * 路线 1 · 模式切换（2026-08-21）—— 工作台 / 群聊两套布局的当前档位。
 *
 * 跟 theme.ts 同一个理由不进 store：这是纯 UI 偏好，不参与协议、不需要
 * 跟服务端同步，刷新后从 localStorage 复原就够了。用 useSyncExternalStore
 * 订阅一个模块级小 store，任何组件都能读，不用在树上挂一层 Provider。
 *
 * 默认档位 = 'workbench'：用户定版（design/layout-route1-modes.html 顶注
 * 第 1 条）——单 agent 工作台这次改版权重高于群聊，登录后第一眼看到的
 * 应该是它。
 */

export type WorkspaceMode = 'workbench' | 'groupchat'

export const WORKSPACE_MODE_STORAGE_KEY = 'crewmind:workspaceMode'

const DEFAULT_MODE: WorkspaceMode = 'workbench'

function isMode(value: unknown): value is WorkspaceMode {
  return value === 'workbench' || value === 'groupchat'
}

function readStored(): WorkspaceMode {
  try {
    const raw = localStorage.getItem(WORKSPACE_MODE_STORAGE_KEY)
    return isMode(raw) ? raw : DEFAULT_MODE
  } catch {
    // 隐私模式 / 存储被禁用：不是错误，这次会话就用默认档位。
    return DEFAULT_MODE
  }
}

let mode: WorkspaceMode = readStored()
const listeners = new Set<() => void>()

function emit(): void {
  for (const fn of listeners) fn()
}

export function getWorkspaceMode(): WorkspaceMode {
  return mode
}

export function setWorkspaceMode(next: WorkspaceMode): void {
  if (next === mode) return
  mode = next
  try {
    localStorage.setItem(WORKSPACE_MODE_STORAGE_KEY, next)
  } catch {
    // 存不下就只在本次会话生效，不该因此拒绝切换。
  }
  emit()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

// React 18 的 useSyncExternalStore。放在文件底部保持上面部分零 React 依赖（同 theme.ts）。
import { useSyncExternalStore } from 'react'

export function useWorkspaceMode(): WorkspaceMode {
  return useSyncExternalStore(subscribe, getWorkspaceMode, () => DEFAULT_MODE)
}
