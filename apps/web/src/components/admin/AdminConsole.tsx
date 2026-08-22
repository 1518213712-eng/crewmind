/*
 * 管理员后台 —— the second of Crewmind's two surfaces.
 *
 * The chat app is what members use; this is what whoever runs the server uses.
 * It is deliberately a peer of MainLayout rather than a stack of dialogs over
 * it: own route (`#/admin/...`), own nav, own scroll. Everything an operator
 * configures — model supply, spend, capabilities, principles, habits, accounts,
 * backups — is reachable from one list on the left, and the whole directory can
 * be lifted into a native client later without unpicking it from the chat UI.
 *
 * Access is gated on `isAdmin` (carried by the login REST response and cached
 * in AppContext). Non-admins never see the entry point in the sidebar, and if
 * one reaches the URL directly they get an explicit "no permission" page rather
 * than a half-rendered console: every endpoint behind it answers 403 anyway, so
 * saying so plainly beats eight failed requests.
 */

import React, { useEffect } from 'react'
import { useApp } from '../../store/AppContext'
import { IconBook, IconGauge, IconLogout, IconMessage, IconSliders, IconUsers } from '../Icons'
import { IconAdmin, IconArchive, IconPlug, IconPulse, IconRepeat, IconShield, IconTeamSpace } from './icons'
import { adminHref, goToChat, sectionFromHash, useHash, type AdminSection } from './adminRoute'
import AdminSystemPage from './AdminSystemPage'
import AdminProvidersPage from './AdminProvidersPage'
import AdminUsagePage from './AdminUsagePage'
import AdminCapabilitiesPage from './AdminCapabilitiesPage'
import AdminPrinciplesPage from './AdminPrinciplesPage'
import AdminHabitsPage from './AdminHabitsPage'
import AdminMembersPage from './AdminMembersPage'
import AdminTeamsPage from './AdminTeamsPage'
import AdminBackupPage from './AdminBackupPage'
import AdminLiteShell from './AdminLiteShell'
import { artProps } from '../../avatars'
import { useResolvedTheme } from '../../theme'
import { useIsMobile } from '../../utils/useIsMobile'
import '../../styles/admin.css'
import '../../styles/adminPages.css'

interface NavEntry {
  section: AdminSection
  label: string
  /** One line in the nav, so an operator can find the page without opening it. */
  blurb: string
  icon: (props: { size?: number }) => React.ReactElement
}

interface NavGroup {
  label: string
  entries: NavEntry[]
}

/*
 * 分四组，对齐 SidebarNav 的分组密度：从"服务器在跑什么"到"agent 该怎么
 * 干活"再到"谁在用、留了什么底"，是操作员心里排查问题时的自然顺序，
 * 而不是产品功能表。分区题图退役之后（DESIGN.md §0.6），这条分组是
 * 后台八个分区唯一剩下的"一眼分辨"手段。
 */
const NAV_GROUPS: NavGroup[] = [
  {
    label: '运行状态',
    entries: [{ section: 'overview', label: '概览', blurb: '运行参数与系统状态', icon: IconPulse }],
  },
  {
    label: '模型与用量',
    entries: [
      { section: 'providers', label: '模型供给', blurb: '供应商、密钥与连通性', icon: IconSliders },
      { section: 'usage', label: '用量与预算', blurb: 'token 消耗与花费上限', icon: IconGauge },
    ],
  },
  {
    label: '管家行为',
    entries: [
      { section: 'capabilities', label: '技能与 MCP', blurb: '管家可挂载给 AI 同事的能力', icon: IconPlug },
      { section: 'principles', label: '工作准则', blurb: '注入每次任务的全局约定', icon: IconBook },
      { section: 'habits', label: '工作习惯', blurb: '各群积累的派单记忆', icon: IconRepeat },
    ],
  },
  {
    label: '账号与数据',
    entries: [
      { section: 'members', label: '成员与邀请', blurb: '邀请码、账号与密码重置', icon: IconUsers },
      { section: 'teams', label: '团队空间', blurb: '模型来源的作用域分组', icon: IconTeamSpace },
      { section: 'backups', label: '备份与恢复', blurb: '整机快照与回滚', icon: IconArchive },
    ],
  },
]

const SECTION_TITLES: Record<AdminSection, string> = {
  overview: '概览',
  providers: '模型供给',
  usage: '用量与预算',
  capabilities: '技能与 MCP',
  principles: '工作准则',
  habits: '工作习惯',
  members: '成员与邀请',
  teams: '团队空间',
  backups: '备份与恢复',
}

function renderSection(section: AdminSection): React.ReactElement {
  switch (section) {
    case 'providers':
      return <AdminProvidersPage />
    case 'usage':
      return <AdminUsagePage />
    case 'capabilities':
      return <AdminCapabilitiesPage />
    case 'principles':
      return <AdminPrinciplesPage />
    case 'habits':
      return <AdminHabitsPage />
    case 'members':
      return <AdminMembersPage />
    case 'teams':
      return <AdminTeamsPage />
    case 'backups':
      return <AdminBackupPage />
    case 'overview':
    default:
      return <AdminSystemPage />
  }
}

/** Shown when a non-admin reaches `#/admin` by URL. */
function NoPermission(): React.ReactElement {
  const theme = useResolvedTheme()
  return (
    <div className="ac-denied">
      <figure className="ac-denied-figure">
        <img {...artProps('emptyRoom', theme, 'ac-denied-plate')} alt="" />
      </figure>
      <h1 className="ac-denied-title">
        <IconShield size={22} /> 你没有管理员权限
      </h1>
      <p className="ac-denied-body">
        管理后台里的模型密钥、预算、备份与账号都只对管理员开放。如果你需要改这里的设置，
        找一位管理员把你的账号提为管理员，或者请他代为修改。
      </p>
      <button type="button" className="ac-btn ac-btn-solid" onClick={goToChat}>
        返回群聊
      </button>
    </div>
  )
}

export default function AdminConsole(): React.ReactElement {
  const { state, actions } = useApp()
  const isMobile = useIsMobile()
  const hash = useHash()
  const section = sectionFromHash(hash)

  // The console runs a page at a time; scroll position from a previous page is
  // never what you want on the next one.
  useEffect(() => {
    const el = document.querySelector('.ac-content')
    if (el) el.scrollTop = 0
  }, [section])

  // 手机端（AdminLiteShell 分支）有自己的内部页面栈，不跟 hash 同步——
  // 继续按 hash 算出的 section 设标题会跟屏幕上实际显示的页面撕裂
  // （比如 hash 停在 #/admin/overview，但用户已经点进了「邀请码签发」）。
  // 手机端恒用「管理后台」通用标题，不追踪 section；桌面端行为不变。
  useEffect(() => {
    document.title = isMobile ? 'Crewmind 管理后台' : `${SECTION_TITLES[section]} · Crewmind 管理后台`
    return () => {
      document.title = 'Crewmind'
    }
  }, [section, isMobile])

  if (!state.isAdmin) {
    return (
      <div className="ac-shell ac-shell-denied">
        <NoPermission />
      </div>
    )
  }

  /*
   * 精简管理（手机端）：八分区侧栏 + 表格/表单在 390-430 宽的屏幕上要么
   * 排不下、要么改错代价太高（供应商密钥、预算上限）。≤640px 整个换成
   * AdminLiteShell——只列三件常用事，其余分区提示「请在电脑端操作」，
   * 见该文件顶部注释。不复用桌面这份 hash 路由的 section 状态：手机端
   * 是它自己的一份内部页面栈，不需要跟 URL 同步。
   */
  if (isMobile) {
    return <AdminLiteShell adminName={state.user?.name ?? '管理员'} />
  }

  return (
    <div className="ac-shell">
      <nav className="ac-nav" aria-label="管理后台导航">
        <div className="ac-nav-head">
          <span className="ac-nav-mark">
            <IconAdmin size={17} />
          </span>
          <span className="ac-nav-headings">
            <span className="ac-nav-title">管理后台</span>
            <span className="ac-nav-subtitle">{state.user?.name ?? '管理员'} · 管理员</span>
          </span>
        </div>

        <div className="ac-nav-list">
          {NAV_GROUPS.map((group) => (
            <div className="ac-nav-section" key={group.label}>
              <span className="cm-label ac-nav-section-label">{group.label}</span>
              <ul className="ac-nav-section-list">
                {group.entries.map((entry) => {
                  const Icon = entry.icon
                  const active = entry.section === section
                  return (
                    <li key={entry.section}>
                      <a
                        className={`ac-nav-item${active ? ' ac-nav-item-active' : ''}`}
                        href={adminHref(entry.section)}
                        aria-current={active ? 'page' : undefined}
                      >
                        <span className="ac-nav-icon">
                          <Icon size={16} />
                        </span>
                        <span className="ac-nav-text">
                          <span className="ac-nav-label">{entry.label}</span>
                          <span className="ac-nav-blurb">{entry.blurb}</span>
                        </span>
                      </a>
                    </li>
                  )
                })}
              </ul>
            </div>
          ))}
        </div>

        {/* 深色收尾带：与聊天侧栏底部同一形态，一条，收口用 */}
        <div className="ac-nav-foot">
          <button type="button" className="ac-foot-btn" onClick={goToChat}>
            <IconMessage size={15} />
            返回群聊
          </button>
          <button type="button" className="ac-foot-btn" onClick={() => actions.logout()}>
            <IconLogout size={15} />
            退出登录
          </button>
        </div>
      </nav>

      <main className="ac-content" key={section}>
        <div className="ac-content-inner">{renderSection(section)}</div>
      </main>
    </div>
  )
}
