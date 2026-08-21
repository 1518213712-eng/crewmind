/*
 * 工作台输入区 —— 从 WorkbenchView.tsx 抽出来的独立组件（GAP-WORKBENCH.md
 * 线 3 前置：composer 抽离，纯重构，行为零变化）。
 *
 * 抽离动机：线 3（输入与效率：A7/A8/A14/A15）跟线 1（结果与控制：
 * A1/A2/A3/A4/A13/A18）撞在同一个文件 WorkbenchView.tsx 上，GAP-WORKBENCH.md
 * §4 定的解法是先把 composer 段独立成组件，两条线各管各的文件。
 *
 * 这一版只做「原样搬家」：状态（text、fileInputRef）、行为（handleSend、
 * handleKeyDown、回形针上传）、JSX（.wb-composer 及其子树）跟 WorkbenchView.tsx
 * 里原来的一模一样，没有新增任何功能——A7/A8/A14/A15 在下一个 commit 里
 * 单独加，方便回归时能一眼看出"抽离"和"加功能"是两件事。
 */

import React, { useRef, useState } from 'react'
import type { TaskSummary } from '@shared/protocol'
import { useApp } from '../../store/AppContext'
import { IconPaperclip, IconArrowUp } from '../Icons'

export default function WorkbenchComposer({
  agentName,
  activeTask,
}: {
  /** 同事名字，用于占位文案（"给 XX 发消息…"）。 */
  agentName: string
  /** 正在跑/排队的任务——有值时发送会带上它的 taskId，服务端按 steer 处理。 */
  activeTask: TaskSummary | undefined
}): React.ReactElement {
  const { actions } = useApp()
  const [text, setText] = useState('')
  const fileInputRef = useRef<HTMLInputElement>(null)

  function handleSend(): void {
    const trimmed = text.trim()
    if (!trimmed) return
    actions.sendMessage(trimmed, activeTask?.taskId)
    setText('')
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>): void {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleSend()
    }
  }

  return (
    <div className="wb-composer">
      <div className="wb-composer-col">
        <div className="wb-composer-box">
          <button type="button" className="wb-composer-icon-btn" onClick={() => fileInputRef.current?.click()}>
            <IconPaperclip size={16} />
          </button>
          <input
            ref={fileInputRef}
            type="file"
            style={{ display: 'none' }}
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) void actions.uploadFile(file)
              e.target.value = ''
            }}
          />
          <textarea
            className="wb-composer-input"
            rows={1}
            placeholder={`给${agentName}发消息、或者插一句纠偏…`}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={handleKeyDown}
          />
          <button type="button" className="wb-composer-send" onClick={handleSend} disabled={!text.trim()}>
            <IconArrowUp size={15} />
          </button>
        </div>
        <div className="wb-composer-hint">
          {activeTask
            ? `Enter 发送，Shift+Enter 换行——发送时会追加进${agentName}正在跑的这一轮，不会打断当前步骤`
            : 'Enter 发送，Shift+Enter 换行'}
        </div>
      </div>
    </div>
  )
}
