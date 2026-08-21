/*
 * 能力询问卡——capability_prompt / capability_resolved 的渲染。真正被点名
 * 的那个人（askedOfId）看到的是 CapabilityDialog 弹窗（MainLayout.tsx 全局
 * 挂载，跟房间视图无关，工作台一个字没改就已经在用），这张卡只在"待批
 * 阶段、且不是自己"时给一行等待提示（工作台一人一群，这种情况理论上不会
 * 出现，但保留判断跟群聊 TaskCard 的同一处逻辑对齐，不假设 askedOfId 永远
 * 是自己）；"已裁决"之后则对所有人（含被点名的本人，弹窗已经关掉了）留一
 * 行永久记录——不然弹窗一关，"刚才管家问了什么、答的是什么"就无处可查。
 */

import React from 'react'
import { BUTLER_DISPLAY_NAME } from '@shared/protocol'
import { useApp } from '../../store/AppContext'
import type { CapabilityStreamAtom } from '../../utils/workbenchStream'
import type { ItemDensity } from './ToolChip'

export default function CapabilityCard({
  entry,
  density = 'full',
}: {
  entry: CapabilityStreamAtom
  density?: ItemDensity
}): React.ReactElement | null {
  const { state } = useApp()
  const { prompt, resolved } = entry.entry
  const name = prompt.capabilityName

  if (!resolved) {
    if (state.user && prompt.askedOfId === state.user.id) return null
    return (
      <div className={`wi-capability wi-density-${density}`}>
        {BUTLER_DISPLAY_NAME}建议启用「{name}」，等待处理…
      </div>
    )
  }

  return (
    <div className={`wi-capability wi-density-${density}`}>
      {resolved.accepted
        ? `已启用「${name}」${resolved.resolvedBy ? `（${resolved.resolvedBy} 同意）` : ''}`
        : `「${name}」暂未启用${resolved.resolvedBy ? `（${resolved.resolvedBy} 选择暂不）` : '（超时未回应）'}`}
    </div>
  )
}
