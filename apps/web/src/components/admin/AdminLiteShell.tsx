/*
 * 精简管理 —— 手机端的管理后台（AdminConsole.tsx 在 ≤640px 下整段换成
 * 这个组件，见该文件的 useIsMobile 分叉）。
 *
 * 桌面那份后台有八个分区，密钥/预算表格、供应商连通性这类操作在手机屏幕
 * 上要么排不下，要么风险太高（改错一个供应商密钥，人不在电脑前不好
 * 立刻确认）。这里只留三件"手机上真的会用到"的事：签发邀请码、管理
 * 成员账号、看一眼用量——都是复用桌面已有的整页组件（AdminMembersPage /
 * AdminUsagePage），不重新画表格或表单。其余分区列出来是为了不让人以为
 * 它们消失了，点开只提示「请在电脑端操作」。
 */

import React, { useState } from 'react'
import { IconArchive, IconPlug, IconPulse, IconRepeat, IconShield, IconTeamSpace } from './icons'
import { IconBook, IconGauge, IconSliders, IconUsers } from '../Icons'
import AdminMembersPage from './AdminMembersPage'
import AdminUsagePage from './AdminUsagePage'
import { goToChat } from './adminRoute'
import { MobileGroupedRow, MobileGroupedSection, MobilePage, MobileToast } from '../mobile/MobileKit'
import '../../styles/admin.css'
import '../../styles/adminPages.css'
import '../../styles/mobileShell.css'

type LiteScreen = 'invites' | 'members' | 'usage'

const DESKTOP_ONLY_ROWS: { label: string; icon: (props: { size?: number }) => React.ReactElement }[] = [
  { label: '概览', icon: IconPulse },
  { label: '模型供给', icon: IconSliders },
  { label: '技能与 MCP', icon: IconPlug },
  { label: '工作准则', icon: IconBook },
  { label: '工作习惯', icon: IconRepeat },
  { label: '团队空间', icon: IconTeamSpace },
  { label: '备份与恢复', icon: IconArchive },
]

export default function AdminLiteShell({ adminName }: { adminName: string }): React.ReactElement {
  const [screen, setScreen] = useState<LiteScreen | null>(null)
  const [toast, setToast] = useState<string | null>(null)

  if (screen === 'invites' || screen === 'members') {
    return (
      <MobilePage title={screen === 'invites' ? '邀请码签发' : '成员管理'} onBack={() => setScreen(null)}>
        <AdminMembersPage />
      </MobilePage>
    )
  }
  if (screen === 'usage') {
    return (
      <MobilePage title="额度一览" onBack={() => setScreen(null)}>
        <AdminUsagePage />
      </MobilePage>
    )
  }

  return (
    <MobilePage title="精简管理" onBack={goToChat}>
      <MobileGroupedSection label={`${adminName} · 管理员`} footer="手机端只放了最常用的三件事——密钥、预算这类改错代价高的设置，请在电脑端打开完整的管理后台。">
        <MobileGroupedRow icon={<IconShield size={17} />} label="邀请码签发" onClick={() => setScreen('invites')} />
        <MobileGroupedRow icon={<IconUsers size={17} />} label="成员管理" onClick={() => setScreen('members')} />
        <MobileGroupedRow icon={<IconGauge size={17} />} label="额度一览" onClick={() => setScreen('usage')} />
      </MobileGroupedSection>

      <MobileGroupedSection label="其他分区">
        {DESKTOP_ONLY_ROWS.map((row) => (
          <MobileGroupedRow
            key={row.label}
            icon={<row.icon size={17} />}
            label={row.label}
            chevron={false}
            onClick={() => setToast('请在电脑端操作')}
          />
        ))}
      </MobileGroupedSection>

      {toast && <MobileToast text={toast} onDone={() => setToast(null)} />}
    </MobilePage>
  )
}
