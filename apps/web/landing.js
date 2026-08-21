/*
 * Crewmind 落地页脚本（2026-08-21，v6 · 背景改视频）。
 *
 * 零依赖、零框架，只干这几件事：
 *   0. 中英文切换（I18N 字典 + data-i18n 标记 + localStorage 记忆）
 *   1. stats 的 count-up（进视口一次性触发）
 *   2. 第一屏之下各小节的滚动入场（IntersectionObserver 加 .is-in）
 *   3. 移动端汉堡菜单 + Contact 面板（同一套 sheet 开关：遮罩 / Esc /
 *      点链接 / resize > 720 都关）
 *   4. 导航 active 态跟随当前小节
 *   5. hero 视频只在第一屏可见时播放；Download 那节的氛围视频同一纪律
 *      （滚出视口 pause，reduced-motion 下**根本不给它 source**，只剩 poster）
 *   6. 全页背景视频（#bgVideo）：source 按 matchMedia 结果惰性挂载
 *      （reduced-motion 下不挂，退到静态兜底图），播放调度和 hero 视频
 *      互斥——IntersectionObserver 盯 hero，任意时刻只播一条，避免两条
 *      视频同时解码（见 driveSiteBgSchedule）
 *   7. 注销 2026-08-20 之前遗留的 scope='/' 旧 Service Worker
 *   8. Download 区的版本号：GET /api/version-policy 拿 latestVersions.macos，
 *      拿不到就**什么都不显示**（绝不显示"未知"）
 *   9. 全页背景层里那块点阵数字雨 canvas（30fps 限帧、后台暂停、窄屏与
 *      reduced-motion 下根本不启动）
 *
 * v6 之前这里还有一条"素材容缺"（配图 <figure data-media> 加载失败就整个
 * 收起来）——How it works / Features / Self-hosted 三节的九张配图这一轮
 * 全撤了（见 index.html 对应小节的注释、design/landing-restyle.html 的
 * 撤图说明卡片），HTML 里再没有 data-media 节点，这段逻辑随之整段删掉，
 * 不是遗漏。
 *
 * 全篇不注册 Service Worker：SW 的 scope 已经收窄到 /app/（见 src/main.tsx）。
 */

const REDUCED_MOTION = window.matchMedia('(prefers-reduced-motion: reduce)').matches

/* ---------------------------------------------------------------------------
 * 0. 中英双语
 *
 * 全站文案就这一份字典。HTML 里写的是英文默认值（没有 JS 也能读），带
 * data-i18n="key" 的节点由 applyLang() 批量替换 textContent，
 * data-i18n-label="key" 替换 aria-label。<title>、meta description、
 * <html lang> 与 <html data-lang>（中文标题字体的 CSS 分支靠它）一起跟着切。
 *
 * 加文案的规矩：**先在两个语言里都写好再上 HTML**——applyLang 遇到字典里没有
 * 的 key 会跳过（保留 HTML 里的英文），不会抛错，但那就成了半截中文页。
 * ------------------------------------------------------------------------ */

const I18N = {
  en: {
    'meta.title': 'Crewmind — AI Coworkers On Your Own Server',
    'meta.desc':
      'One group chat per project. Brief an AI coworker there; the work runs on your own server and the files stay in the room.',

    'nav.home': 'Home',
    'nav.features': 'Features',
    'nav.download': 'Download',
    'nav.contact': 'Contact',
    'nav.signIn': 'Sign in',
    'nav.homeAria': 'Crewmind home',
    'nav.menuAria': 'Menu',
    'nav.langAria': 'Language',

    'hero.trust': 'Self-hosted · Open source',
    'hero.line1': 'AI Coworkers',
    'hero.line2': 'On Your Own Server',
    'hero.sub':
      'One group chat per project. Brief an AI coworker there; the work runs on your own server and the files stay in the room.',
    'hero.cta': 'Open Workspace',

    'stats.providers': 'Model Providers',
    'stats.clients': 'Clients',
    'stats.server': 'On Your Server',
    'stats.setup': 'Setup Time',

    'how.eyebrow': 'How it works',
    'how.title': 'Three steps to the first deliverable',
    'how.s1.name': 'Stand up the server',
    'how.s1.note': 'Install Crewmind on a machine you control, add your teammates, open one room per project.',
    'how.s2.name': '@ the butler in the project room',
    'how.s2.note':
      "Describe the job in plain language. The butler picks the model, attaches the skills and assigns a coworker; the work runs in that room's own workspace.",
    'how.s3.name': 'Files land in the room',
    'how.s3.note':
      "Documents, spreadsheets and decks land in the room's shared folder, versioned, ready to open and edit.",

    'feat.eyebrow': 'Features',
    'feat.title': 'Built around delegated work',
    'feat.f1.name': 'Delegation happens in the chat',
    'feat.f1.note': '@ an AI coworker in a project room and it takes the job. No ticket queue, no separate console.',
    'feat.f2.name': 'Deliverables, not replies',
    'feat.f2.note':
      'Coworkers produce .docx, .xlsx and .pptx, editable in the browser; every change is kept as a version.',
    'feat.f3.name': 'Several people, one running task',
    'feat.f3.note':
      'Teammates can redirect a task while it runs. Conflicting instructions surface as a prompt instead of being silently merged.',
    'feat.f4.name': 'Usage and budgets, per room',
    'feat.f4.note':
      'A built-in dashboard breaks token spend down by provider, room and member. Spending caps are optional.',
    'feat.f5.name': 'Data stays on your hardware',
    'feat.f5.note': 'Rooms, files, transcripts and provider keys exist only on the machine you run.',

    'priv.eyebrow': 'Self-hosted & private',
    'priv.title': 'The only thing that leaves is the model call',
    'priv.lead':
      'Crewmind is one server you operate. The database, the room workspaces and every generated file live there. Outbound traffic is limited to a single kind: the model call you configured, to the provider you chose, with the key you supplied. There is no Crewmind account to create.',
    'priv.p1': 'Runs on your laptop, a VPS, or a box on your LAN. No Crewmind cloud in the path.',
    'priv.p2':
      'Provider keys are encrypted at rest (AES-256-GCM); the master key is not in the database or in backups, and no endpoint returns them.',
    'priv.p3': 'Reachable over your LAN or a tunnel you control. You decide how far it is exposed.',
    'priv.p4': 'Open source. Read it, audit it, fork it.',

    'get.eyebrow': 'Get Crewmind',
    'get.title': 'Pick a client, keep the same server',
    'get.mac.name': 'macOS',
    'get.mac.button': 'Download for macOS',
    'get.mac.note':
      'Apple silicon only. The build is unsigned: on first launch, right-click the app and choose Open.',
    'get.ios.name': 'iPhone',
    'get.ios.s1': 'Open this page in Safari',
    'get.ios.s2': 'Tap the Share button',
    'get.ios.s3': 'Choose "Add to Home Screen"',
    'get.web.name': 'Web',
    'get.web.link': 'Continue in browser',
    'get.web.note': 'Any modern browser. Nothing to install.',

    'foot.copy': '© 2026 Crewmind',
    'foot.tag': 'Self-hosted · Open source',
    'foot.by': 'Created by Calvin',

    'contact.title': 'Contact',
    'contact.note':
      'Crewmind is self-hosted: your rooms, files and model keys stay on your own server, so there is nothing for us to look up on your behalf. Write for deployment, licensing or security questions.',
  },

  zh: {
    'meta.title': 'Crewmind — 跑在你自己服务器上的 AI 同事',
    'meta.desc':
      '一个项目一个群。在群里把任务交给 AI 同事，任务在你自己的服务器上执行，产出的文件留在群里。',

    'nav.home': '首页',
    'nav.features': '功能',
    'nav.download': '下载',
    'nav.contact': '联系',
    'nav.signIn': '登录',
    'nav.homeAria': 'Crewmind 首页',
    'nav.menuAria': '菜单',
    'nav.langAria': '语言',

    'hero.trust': '自托管 · 开源',
    'hero.line1': 'AI 同事',
    'hero.line2': '在你自己的服务器上',
    'hero.sub':
      '一个项目一个群。在群里把任务交给 AI 同事，任务在你自己的服务器上执行，产出的文件留在群里。',
    'hero.cta': '进入工作台',

    'stats.providers': '模型厂商',
    'stats.clients': '客户端',
    'stats.server': '数据在你的服务器',
    'stats.setup': '部署时间',

    'how.eyebrow': '运作方式',
    'how.title': '三步拿到第一份产出',
    'how.s1.name': '部署服务器，拉进团队',
    'how.s1.note': '把 Crewmind 装在你掌握的机器上，把同事加进来，一个项目开一个群。',
    'how.s2.name': '在项目群里 @ 小柯',
    'how.s2.note':
      '用日常语言把任务说清楚。管家负责选模型、挂技能、指派 AI 同事，任务在这个群自己的工作区里执行。',
    'how.s3.name': '文件落在群里',
    'how.s3.note': '文档、表格、幻灯片进入群的共享文件夹，带版本记录，点开即可编辑。',

    'feat.eyebrow': '功能',
    'feat.title': '围绕“把任务派出去”设计',
    'feat.f1.name': '派活就在群聊里完成',
    'feat.f1.note': '在项目群里 @ 一位 AI 同事，它就接手这件事。不用开工单，也不用切到另一个控制台。',
    'feat.f2.name': '交付物是文件，不是回复',
    'feat.f2.note': '产出 .docx、.xlsx、.pptx，浏览器里直接编辑，每次改动留一份版本快照。',
    'feat.f3.name': '一件任务，多人同时下指令',
    'feat.f3.note': '任务运行中可以由多位同事继续下指令；指令冲突时会弹出提示，不会被静默合并。',
    'feat.f4.name': '用量与预算，按群拆分',
    'feat.f4.note': '内置看板按厂商、群聊、成员拆分 token 消耗。花费上限可设可不设，不设也能跑。',
    'feat.f5.name': '数据留在你的机器上',
    'feat.f5.note': '群聊记录、文件、模型密钥只存在你运行的那台机器上。',

    'priv.eyebrow': '自托管 · 隐私',
    'priv.title': '只有模型调用会出站',
    'priv.lead':
      'Crewmind 就是你自己运维的一台服务器。数据库、各群工作区、所有生成的文件都在上面。出站流量只有一种：你配置的那次模型调用，发往你选定的厂商，用你自己的密钥。没有 Crewmind 账号，也没有需要向我们注册的环节。',
    'priv.p1': '可以跑在你的电脑、一台 VPS 或局域网里的机器上；链路里没有 Crewmind 的云。',
    'priv.p2': '厂商密钥加密存储在服务器（AES-256-GCM，主密钥不入库、不进备份），任何接口都不回传。',
    'priv.p3': '通过局域网或你自己的隧道访问；开放到哪一步由你决定。',
    'priv.p4': '开源。代码可通读、可审计、可自行维护分支。',

    'get.eyebrow': '获取 Crewmind',
    'get.title': '换客户端，不换服务器',
    'get.mac.name': 'macOS',
    'get.mac.button': '下载 macOS 版',
    'get.mac.note': '仅 Apple 芯片。安装包未签名：首次打开需右键点应用并选「打开」。',
    'get.ios.name': 'iPhone',
    'get.ios.s1': '用 Safari 打开这个页面',
    'get.ios.s2': '点分享按钮',
    'get.ios.s3': '选「添加到主屏幕」',
    'get.web.name': '浏览器',
    'get.web.link': '在浏览器里继续',
    'get.web.note': '任意现代浏览器，无需安装。',

    'foot.copy': '© 2026 Crewmind',
    'foot.tag': '自托管 · 开源',
    'foot.by': '作者 Calvin',

    'contact.title': '联系',
    'contact.note':
      'Crewmind 是自托管的：群聊、文件和模型密钥都在你自己的服务器上，我们这边查不到任何东西。部署、授权与安全问题可以写信来。',
  },
}

const LANG_KEY = 'crewmindLang'
const SUPPORTED_LANGS = Object.keys(I18N)
// <html lang> 要的是 BCP 47 标签，CSS 分支要的是字典的 key，两者分开。
const HTML_LANG = { en: 'en', zh: 'zh-CN' }

function readStoredLang() {
  try {
    const stored = localStorage.getItem(LANG_KEY)
    return SUPPORTED_LANGS.includes(stored) ? stored : null
  } catch {
    // Safari 无痕模式下 localStorage 会抛——那就每次按浏览器语言来。
    return null
  }
}

function detectLang() {
  const stored = readStoredLang()
  if (stored) return stored
  const tags = [navigator.language || '', ...(navigator.languages || [])].join(' ')
  return /\bzh\b|zh-/i.test(tags) ? 'zh' : 'en'
}

// 每个初始化块外面单独包一层 try-catch（2026-08-21 加）：这几段互不依赖，
// 谁也不该因为别人抛异常而陪着不跑——上一次是 CSS 注释 token 引发连锁，
// 这一次把规矩定下来，往下每个编号块都是同一模式，出错只打日志，不吞、
// 不重抛、不影响其他块。
try {
  const descriptionMeta = document.querySelector('meta[name="description"]')
  const langButtons = Array.from(document.querySelectorAll('[data-lang-set]'))

  function applyLang(lang) {
    const dict = I18N[lang]
    if (!dict) return

    document.querySelectorAll('[data-i18n]').forEach((el) => {
      const value = dict[el.dataset.i18n]
      if (typeof value === 'string') el.textContent = value
    })

    document.querySelectorAll('[data-i18n-label]').forEach((el) => {
      const value = dict[el.dataset.i18nLabel]
      if (typeof value === 'string') el.setAttribute('aria-label', value)
    })

    document.title = dict['meta.title']
    if (descriptionMeta) descriptionMeta.setAttribute('content', dict['meta.desc'])

    const root = document.documentElement
    root.lang = HTML_LANG[lang] || lang
    root.dataset.lang = lang // 中文标题的字体分支是 html[data-lang='zh']

    langButtons.forEach((btn) => {
      btn.setAttribute('aria-pressed', String(btn.dataset.langSet === lang))
    })
  }

  const setLang = (lang) => {
    applyLang(lang)
    try {
      localStorage.setItem(LANG_KEY, lang)
    } catch {
      // 存不下就算了，只是下次不记得而已。
    }
  }

  langButtons.forEach((btn) => {
    btn.addEventListener('click', () => setLang(btn.dataset.langSet))
  })

  applyLang(detectLang())
} catch (err) {
  console.error('[landing] 0. 中英双语初始化失败，其余小节继续跑', err)
}

/* ---------------------------------------------------------------------------
 * 1. Stats count-up
 * ------------------------------------------------------------------------ */

try {
  const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3)

  function runCountUp(el, index) {
    const target = Number(el.dataset.target || '0')
    const suffix = el.dataset.suffix || ''
    const decimals = Number(el.dataset.decimals || '0')
    const format = (value) => value.toFixed(decimals) + suffix

    if (REDUCED_MOTION) {
      el.textContent = format(target)
      return
    }

    const duration = 1500 + index * 80
    const startDelay = 480 + index * 90

    window.setTimeout(() => {
      const t0 = performance.now()
      const tick = (now) => {
        const p = Math.min(1, (now - t0) / duration)
        el.textContent = format(target * easeOutCubic(p))
        if (p < 1) requestAnimationFrame(tick)
        else el.textContent = format(target)
      }
      requestAnimationFrame(tick)
    }, startDelay)
  }

  const statValues = Array.from(document.querySelectorAll('.stat-value'))
  statValues.forEach((el) => {
    el.textContent = (0).toFixed(Number(el.dataset.decimals || '0')) + (el.dataset.suffix || '')
  })

  if ('IntersectionObserver' in window) {
    const statsObserver = new IntersectionObserver(
      (entries, observer) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return
          // 一次性：跑完就不再观察，滚上滚下不会重播。
          observer.unobserve(entry.target)
          runCountUp(entry.target, statValues.indexOf(entry.target))
        })
      },
      { threshold: 0.25 },
    )
    statValues.forEach((el) => statsObserver.observe(el))
  } else {
    statValues.forEach((el, i) => runCountUp(el, i))
  }
} catch (err) {
  console.error('[landing] 1. stats count-up 初始化失败，其余小节继续跑', err)
}

/* ---------------------------------------------------------------------------
 * 2. 小节滚动入场
 * ------------------------------------------------------------------------ */

try {
  const revealTargets = Array.from(document.querySelectorAll('.reveal'))

  if (REDUCED_MOTION || !('IntersectionObserver' in window)) {
    revealTargets.forEach((el) => el.classList.add('is-in'))
  } else {
    const revealObserver = new IntersectionObserver(
      (entries, observer) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return
          entry.target.classList.add('is-in')
          observer.unobserve(entry.target)
        })
      },
      { threshold: 0.2, rootMargin: '0px 0px -8% 0px' },
    )
    revealTargets.forEach((el) => revealObserver.observe(el))
  }
} catch (err) {
  console.error('[landing] 2. 小节滚动入场初始化失败，其余小节继续跑', err)
}

/* ---------------------------------------------------------------------------
 * 3. 遮罩 + sheet（移动端菜单 / Contact 面板）
 * ------------------------------------------------------------------------ */

try {
  const overlay = document.getElementById('overlay')
  const burger = document.getElementById('burger')
  const mobileMenu = document.getElementById('mobile-menu')
  const sheets = new Map([['contact', document.getElementById('sheet-contact')]])

  let openSheet = null // 'menu' | 'contact' | null

  function closeSheet() {
    if (!openSheet) return
    if (mobileMenu) mobileMenu.hidden = true
    sheets.forEach((el) => {
      if (el) el.hidden = true
    })
    if (overlay) overlay.hidden = true
    if (burger) burger.setAttribute('aria-expanded', 'false')
    document.body.classList.remove('menu-open')
    openSheet = null
  }

  function showSheet(name) {
    if (openSheet === name) {
      closeSheet()
      return
    }
    closeSheet()
    const el = name === 'menu' ? mobileMenu : sheets.get(name)
    if (!el) return
    el.hidden = false
    if (overlay) overlay.hidden = false
    if (name === 'menu' && burger) burger.setAttribute('aria-expanded', 'true')
    document.body.classList.add('menu-open')
    openSheet = name
  }

  if (burger) {
    burger.addEventListener('click', () => showSheet('menu'))
  }

  if (overlay) {
    overlay.addEventListener('click', closeSheet)
  }

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeSheet()
  })

  // data-sheet 的链接（桌面 nav 的 Contact + 菜单里的 Contact）开面板而不是跳走。
  document.querySelectorAll('[data-sheet]').forEach((link) => {
    link.addEventListener('click', (event) => {
      event.preventDefault()
      showSheet(link.dataset.sheet)
    })
  })

  // 菜单里的锚点链接：先关菜单（body 解锁滚动），再让浏览器平滑滚过去。
  // 语言那两颗是 <button>，不在这个选择器里——切完语言菜单不会关，看得见变化。
  document.querySelectorAll('.sheet-menu a').forEach((link) => {
    link.addEventListener('click', (event) => {
      if (link.dataset.sheet) return // 上面那条已经处理
      const href = link.getAttribute('href') || ''
      if (!href.startsWith('#')) {
        closeSheet() // Sign in：整页跳走，顺手把状态清掉
        return
      }
      event.preventDefault()
      closeSheet()
      const target = document.querySelector(href)
      if (!target) return
      target.scrollIntoView({ behavior: REDUCED_MOTION ? 'auto' : 'smooth', block: 'start' })
      history.replaceState(null, '', href)
    })
  })

  window.addEventListener('resize', () => {
    if (window.innerWidth > 720 && openSheet === 'menu') closeSheet()
  })
} catch (err) {
  console.error('[landing] 3. 菜单 / Contact 面板初始化失败，其余小节继续跑', err)
}

/* ---------------------------------------------------------------------------
 * 4. 导航 active 态跟随当前小节
 * ------------------------------------------------------------------------ */

try {
  const navLinks = Array.from(document.querySelectorAll('[data-section]'))
  const sectionIds = ['home', 'how', 'features', 'private', 'download']
  // 'how' 归到 Home 之后没有对应导航项，'private' 归到 Features 之后同理——
  // 把它们映射到最接近的那个导航项，滚动时高亮不会莫名其妙地空掉。
  const sectionToNav = { home: 'home', how: 'home', features: 'features', private: 'features', download: 'download' }

  function markActive(navName) {
    navLinks.forEach((link) => {
      const on = link.dataset.section === navName
      link.classList.toggle('is-active', on)
      if (on) link.setAttribute('aria-current', 'page')
      else link.removeAttribute('aria-current')
    })
  }

  /*
   * 判定「当前是哪一节」用滚动位置而不是 IntersectionObserver 的可见比例：
   * 屏幕一高，相邻两节会同时满足任何一个 threshold，可见性判据就会在两者之间
   * 反复横跳。这里改成"视口上方 40% 那条线落在哪一节里"，任何屏高下都只有
   * 一个答案。
   */
  function updateActiveSection() {
    const line = window.scrollY + window.innerHeight * 0.4
    let current = sectionIds[0]
    sectionIds.forEach((id) => {
      const el = document.getElementById(id)
      if (!el) return
      const top = el.getBoundingClientRect().top + window.scrollY
      if (top <= line) current = id
    })
    markActive(sectionToNav[current])
  }

  let activeTicking = false
  function scheduleActiveUpdate() {
    if (activeTicking) return
    activeTicking = true
    requestAnimationFrame(() => {
      activeTicking = false
      updateActiveSection()
    })
  }

  window.addEventListener('scroll', scheduleActiveUpdate, { passive: true })
  window.addEventListener('resize', scheduleActiveUpdate)
  updateActiveSection()
} catch (err) {
  console.error('[landing] 4. 导航 active 态初始化失败，其余小节继续跑', err)
}

/* ---------------------------------------------------------------------------
 * 5. 氛围视频：只在自己那一节可见时播放
 *
 * 两处视频（第一屏的背景、Download 那节的氛围）同一条纪律：滚出视口就 pause，
 * 标签页切后台也 pause，加载失败一声不吭（页面本来就是黑底，少了照样完整）。
 * ------------------------------------------------------------------------ */

function driveAmbientVideo(video, sectionId) {
  if (!video) return

  // 加载不出来（CDN 挂了、素材还没到、离线）时不要在控制台刷屏。
  video.addEventListener(
    'error',
    (event) => {
      event.stopPropagation()
    },
    true,
  )

  const tryPlay = () => {
    const p = video.play()
    if (p && typeof p.catch === 'function') p.catch(() => {})
  }

  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) tryPlay()
          else video.pause()
        })
      },
      { threshold: 0.01 },
    )
    const host = document.getElementById(sectionId)
    if (host) observer.observe(host)
  }

  // 标签页切到后台也停：和应用端氛围媒体的处理保持一致。
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) video.pause()
    else if (video.getBoundingClientRect().bottom > 0) tryPlay()
  })
}

// hero 自己的氛围视频：这条调度独立包一层——它炸了不该拖累下面 download
// 那条氛围视频、更不该拖累再往下的 stats/reveal 之后所有初始化（那几段已经
// 在各自的 try 里跑过了，这里保护的是 5/6/7/8/9 这几段还没跑到的部分）。
try {
  driveAmbientVideo(document.querySelector('.bg-video'), 'home')
} catch (err) {
  console.error('[landing] 5a. hero 氛围视频调度失败，其余小节继续跑', err)
}

/*
 * Download 那节的氛围视频：source 是脚本挂上去的，所以 reduced-motion 下它
 * **根本不会有可播放的源**——元素只剩 poster 那一张静止图，连字节都不下。
 * 素材（landing/motion/section-ambient.mp4 与同名 -poster.jpg）还没到位时，
 * 这一节就是纯黑底 + scrim，排版一模一样。
 */
try {
  const ambient = document.querySelector('.ambient-video')
  if (ambient) {
    if (REDUCED_MOTION) {
      ambient.removeAttribute('autoplay')
      ambient.removeAttribute('loop')
    } else if (ambient.dataset.src) {
      const source = document.createElement('source')
      source.type = 'video/mp4'
      source.src = ambient.dataset.src
      ambient.appendChild(source)
      ambient.load()
      driveAmbientVideo(ambient, 'download')
    }
  }
} catch (err) {
  console.error('[landing] 5b. download 氛围视频调度失败，其余小节继续跑', err)
}

/* ---------------------------------------------------------------------------
 * 6. 全页背景视频（#bgVideo）：惰性挂载 source + 与 hero 视频的播放调度
 *
 * source 不写死在 HTML 里，按 matchMedia 结果由这里挂载——reduced-motion
 * 下压根不挂，视频一字节不下载，元素只剩 .site-bg-art 那张静态兜底图
 * （design/assets-landing/site-bg-tall@2x.jpg，已拷进 public/landing/）。
 * 视频加载失败（CDN 挂了、离线）同样退到兜底图，两种情况都靠 .site-bg
 * 上的 data-fallback 属性切换（见 landing.css 的 .site-bg[data-fallback]）。
 *
 * 播放调度：hero 自己的视频（上面第 5 节 driveAmbientVideo 那条）和这条
 * 全页背景视频任意时刻最多一条在解码——IntersectionObserver 盯着 hero 的
 * #home，hero 在视口内就暂停这条背景视频，hero 滚出视口就播放。两条视频
 * 各自的 IntersectionObserver 都在观测同一个目标（#home）、同一条件
 * （entry.isIntersecting），浏览器对同一目标的多个 observer 在同一次
 * 通知批次里同步触发，因此互斥在实践中成立；没有必要为了理论上的原子性
 * 把 hero 自己的视频调度重写进这条新逻辑——那会碰到"hero 一字节不动"的
 * 红线之外的 JS，选择让两条调度分别独立、互不改写对方。
 *
 * design/landing-restyle.html 的 "v4 · 背景改视频" 说明卡片里有这套调度
 * 的稿子专属实测（IntersectionObserver + 真实来回滚动断言）；生产这份
 * 更简单——真实浏览器视口本身就没有稿子里那个"模拟视口"的问题，不需要
 * 稿子里的 pinBackgroundToStagePort 补偿脚本。手机端默认也走这条播放
 * 调度（不只是桌面）：见 index.html 里 .site-bg 上面那段注释的"手机端"
 * 一节。
 * ------------------------------------------------------------------------ */

function driveSiteBgSchedule(bgVideo, heroSectionId) {
  if (!bgVideo) return

  const host = document.getElementById(heroSectionId)
  if (!host) return

  const tryPlay = () => {
    const p = bgVideo.play()
    if (p && typeof p.catch === 'function') p.catch(() => {})
  }

  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) bgVideo.pause()
          else tryPlay()
        })
      },
      { threshold: 0.01 },
    )
    observer.observe(host)
  }

  // 标签页切回前台：只在 hero 已经滚出视口时才恢复播放，避免和 hero 自己
  // 的视频撞在一起同时解码。
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      bgVideo.pause()
    } else if (host.getBoundingClientRect().bottom <= 0) {
      tryPlay()
    }
  })
}

try {
  const siteBg = document.querySelector('.site-bg')
  const bgVideo = document.getElementById('bgVideo')

  if (bgVideo) {
    // 加载不出来时退到静态兜底图，不在控制台刷屏。
    bgVideo.addEventListener(
      'error',
      (event) => {
        event.stopPropagation()
        if (siteBg) siteBg.dataset.fallback = ''
      },
      true,
    )

    if (REDUCED_MOTION) {
      if (siteBg) siteBg.dataset.fallback = ''
    } else if (bgVideo.dataset.src) {
      const source = document.createElement('source')
      source.type = 'video/mp4'
      source.src = bgVideo.dataset.src
      bgVideo.appendChild(source)
      bgVideo.load()
      driveSiteBgSchedule(bgVideo, 'home')
    }
  }
} catch (err) {
  console.error('[landing] 6. 全页背景视频调度失败，其余小节继续跑', err)
}

/* ---------------------------------------------------------------------------
 * 7. 清掉 2026-08-20 之前那个 scope='/' 的旧 Service Worker
 *
 * 老版本的应用在站点根路径注册过 SW（scope 就是 '/'）。scope 是注册时定死的，
 * 不会因为新版本把注册改成 '/app/' 就自己收窄——老注册会一直在，继续接管
 * 落地页的导航请求，断网时甚至会拿缓存里的旧聊天界面顶替这张页面。
 * 这里只注销 scope 恰好是站点根的那一个；'/app/' 那个（应用自己注册的）不碰。
 * 落地页自己**不注册任何 SW**。
 * ------------------------------------------------------------------------ */

try {
  if ('serviceWorker' in navigator && navigator.serviceWorker.getRegistrations) {
    navigator.serviceWorker
      .getRegistrations()
      .then((regs) => {
        regs.forEach((reg) => {
          if (reg.scope === new URL('/', location.href).href) reg.unregister().catch(() => {})
        })
      })
      .catch(() => {})
  }
} catch (err) {
  console.error('[landing] 7. 旧 Service Worker 清理失败，其余小节继续跑', err)
}

/* ---------------------------------------------------------------------------
 * 8. macOS 版本号
 * ------------------------------------------------------------------------ */

try {
  const versionEl = document.getElementById('dl-version')
  if (versionEl) {
    // 这个端点要求登录（服务端 requireAuthedUser），匿名访客会拿到 401 ——
    // 那就安静地不显示版本号。宁可没有，也不要显示"未知"。
    fetch('/api/version-policy', { headers: { accept: 'application/json' } })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        const version = data && data.policy && data.policy.latestVersions && data.policy.latestVersions.macos
        if (typeof version === 'string' && version.trim() !== '') {
          versionEl.textContent = `v${version.trim()}`
          versionEl.hidden = false
        }
      })
      .catch(() => {})
  }
} catch (err) {
  console.error('[landing] 8. macOS 版本号获取失败，其余小节继续跑', err)
}

/* ---------------------------------------------------------------------------
 * 9. 全页背景层的点阵数字雨
 *
 * 第一屏那段视频里最有辨识度的东西就是这片下落的点阵字符。视频只覆盖第一屏，
 * 所以第一屏之下由这块 canvas 接着画——同一批字形（0 1 8 S # % < *）、同一支
 * 淡紫（rgba(214,180,255,·)）、同样的等宽点阵字体（能拿到 Bubbledot 就用它，
 * 拿不到退等宽），视觉上是一条连续的语言，不是两套东西。
 *
 * 三条纪律，都是为了不跟内容抢资源：
 *   - **限帧 30fps**：rAF 照常跑，但两帧之间不到 33ms 就直接返回；
 *   - **标签页切后台就停**（visibilitychange），后台不烧 CPU；
 *   - **≤720px 与 prefers-reduced-motion 下根本不启动**——移动端省电，
 *     减弱动效时一帧都不画（CSS 里同时 display:none，双保险）。
 *
 * 拖尾不是用半透明黑盖出来的（那会在透明的 canvas 上糊出一层黑纱，把底下的
 * 辉光压掉），而是 destination-out **擦 alpha**：每帧把已有像素的不透明度削掉
 * 一点，字符自己就淡出了，辉光一点没被弄脏。
 * ------------------------------------------------------------------------ */

function startRainCanvas() {
  const canvas = document.querySelector('.site-bg-rain')
  if (!canvas) return

  const ctx = canvas.getContext('2d')
  if (!ctx) return

  const CHARS = ['0', '1', '8', 'S', '#', '%', '<', '*']
  const COL_W = 18 // 列宽
  const ROW_H = 16 // 落一格的距离：字符因此是一个个的，不是拖成一条竖线
  const FONT_PX = 13
  const FRAME_MS = 1000 / 30
  const FADE = 0.09 // 每帧削掉的 alpha：约 0.8s 一个字符淡尽
  const MOBILE_Q = window.matchMedia('(max-width: 720px)')

  let w = 0
  let h = 0
  let columns = []
  let raf = 0
  let lastFrame = 0

  const newColumn = () => ({
    // 起始偏移各不相同，不然所有列会齐刷刷地一起下来
    y: -Math.random() * 600,
    speed: 1.2 + Math.random() * 2, // 1.2–3.2 px/frame
  })

  function resize() {
    // 高 DPI 屏上按设备像素画，但封顶 2×：再高只是白烧 GPU，点阵看不出差别。
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    w = window.innerWidth
    h = window.innerHeight
    canvas.width = Math.round(w * dpr)
    canvas.height = Math.round(h * dpr)
    canvas.style.width = `${w}px`
    canvas.style.height = `${h}px`
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.font = `${FONT_PX}px "BubbledotICG-FinePos", "Geist Pixel Circle", ui-monospace, monospace`
    ctx.textBaseline = 'top'

    const wanted = Math.ceil(w / COL_W)
    const next = []
    for (let i = 0; i < wanted; i++) next.push(columns[i] || newColumn())
    columns = next
  }

  function frame(now) {
    raf = requestAnimationFrame(frame)
    if (now - lastFrame < FRAME_MS) return
    lastFrame = now

    // 拖尾：擦 alpha，不涂黑。
    ctx.globalCompositeOperation = 'destination-out'
    ctx.fillStyle = `rgba(0, 0, 0, ${FADE})`
    ctx.fillRect(0, 0, w, h)

    ctx.globalCompositeOperation = 'source-over'
    ctx.fillStyle = 'rgba(214, 180, 255, 0.5)'

    for (let i = 0; i < columns.length; i++) {
      const col = columns[i]
      const before = Math.floor(col.y / ROW_H)
      col.y += col.speed
      const after = Math.floor(col.y / ROW_H)

      // 只在跨过一整格时落一个字符：字符之间因此有间隔，字形看得清。
      if (after !== before && after * ROW_H > -ROW_H && after * ROW_H < h) {
        ctx.fillText(CHARS[(Math.random() * CHARS.length) | 0], i * COL_W + 3, after * ROW_H)
      }

      if (col.y > h + ROW_H * 4) {
        columns[i] = newColumn()
      }
    }
  }

  function start() {
    if (raf) return
    resize()
    lastFrame = 0
    raf = requestAnimationFrame(frame)
  }

  function stop() {
    if (!raf) return
    cancelAnimationFrame(raf)
    raf = 0
    ctx.clearRect(0, 0, w, h)
  }

  // 窄屏或减弱动效时一帧都不画。两个条件都可能在运行中变化（转屏、系统设置）。
  function sync() {
    if (MOBILE_Q.matches || REDUCED_MOTION) stop()
    else start()
  }

  let resizeTimer = 0
  window.addEventListener('resize', () => {
    window.clearTimeout(resizeTimer)
    resizeTimer = window.setTimeout(() => {
      if (raf) resize()
      sync()
    }, 150)
  })

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stop()
    else sync()
  })

  if (MOBILE_Q.addEventListener) MOBILE_Q.addEventListener('change', sync)

  sync()

  // 字体是异步的：Bubbledot 到位后重设 ctx.font 再画（在此之前是等宽兜底）。
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => {
      if (raf) resize()
    })
  }
}

try {
  startRainCanvas()
} catch (err) {
  console.error('[landing] 9. 点阵数字雨初始化失败', err)
}
