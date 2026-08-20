/*
 * Crewmind 落地页脚本（2026-08-20）。
 *
 * 零依赖、零框架，只干六件事：
 *   1. stats 的 count-up（进视口一次性触发）
 *   2. 第一屏之下各小节的滚动入场（IntersectionObserver 加 .is-in）
 *   3. 移动端汉堡菜单 + Contact 面板（同一套 sheet 开关：遮罩 / Esc /
 *      点链接 / resize > 720 都关）
 *   4. 导航 active 态跟随当前小节
 *   5. 背景视频只在第一屏可见时播放（滚出去 pause，省电——与应用端
 *      visibilitychange 暂停氛围媒体的纪律一致）
 *   6. 注销 2026-08-20 之前遗留的 scope='/' 旧 Service Worker（见下面第 6 节）
 *   7. Download 区的版本号：GET /api/version-policy 拿 latestVersions.macos，
 *      拿不到就**什么都不显示**（绝不显示"未知"）
 *
 * 全篇不注册 Service Worker：SW 的 scope 已经收窄到 /app/（见 src/main.tsx）。
 */

const REDUCED_MOTION = window.matchMedia('(prefers-reduced-motion: reduce)').matches

/* ---------------------------------------------------------------------------
 * 1. Stats count-up
 * ------------------------------------------------------------------------ */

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

/* ---------------------------------------------------------------------------
 * 2. 小节滚动入场
 * ------------------------------------------------------------------------ */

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

/* ---------------------------------------------------------------------------
 * 3. 遮罩 + sheet（移动端菜单 / Contact 面板）
 * ------------------------------------------------------------------------ */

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

/* ---------------------------------------------------------------------------
 * 4. 导航 active 态跟随当前小节
 * ------------------------------------------------------------------------ */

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

/* ---------------------------------------------------------------------------
 * 5. 背景视频：只在第一屏可见时播放
 * ------------------------------------------------------------------------ */

const video = document.querySelector('.bg-video')
if (video) {
  // 视频加载不出来（CDN 挂了、离线）时不要在控制台刷屏，页面本来就是黑底，
  // 少了视频依然完整可读。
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
    const videoObserver = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) tryPlay()
          else video.pause()
        })
      },
      { threshold: 0.01 },
    )
    const page = document.getElementById('home')
    if (page) videoObserver.observe(page)
  }

  // 标签页切到后台也停：和应用端氛围媒体的处理保持一致。
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) video.pause()
    else if (video.getBoundingClientRect().bottom > 0) tryPlay()
  })
}

/* ---------------------------------------------------------------------------
 * 6. 清掉 2026-08-20 之前那个 scope='/' 的旧 Service Worker
 *
 * 老版本的应用在站点根路径注册过 SW（scope 就是 '/'）。scope 是注册时定死的，
 * 不会因为新版本把注册改成 '/app/' 就自己收窄——老注册会一直在，继续接管
 * 落地页的导航请求，断网时甚至会拿缓存里的旧聊天界面顶替这张页面。
 * 这里只注销 scope 恰好是站点根的那一个；'/app/' 那个（应用自己注册的）不碰。
 * 落地页自己**不注册任何 SW**。
 * ------------------------------------------------------------------------ */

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

/* ---------------------------------------------------------------------------
 * 7. macOS 版本号
 * ------------------------------------------------------------------------ */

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
