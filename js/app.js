/* Minimalist Flat Client Runtime
 * Zero dependencies: theme toggle, PJAX router + prefetch, WAAPI transitions,
 * TOC scroll-spy, reading progress, code copy, flat lightbox, lazy Mermaid,
 * Giscus theme sync, and Pagefind search integration.
 */

const THEME_KEY = 'mf-theme'
const PENDING_HIGHLIGHT_KEY = 'mf-pending-highlight'
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
const pageCache = new Map()
const articleSectionCache = new WeakMap()
let activeRouteController = null
let activeTocObserver = null
let activeTocCleanup = null
let activeScrollCleanup = null
let activeJumpHighlightTimer = null
let activeJumpHighlightEl = null
let activeSearchHighlightCleanup = null
let searchInstancePromise = null
let mermaidPromise = null
let mermaidRenderToken = 0
let lastSearchSeq = 0
let lastQuickSearchSeq = 0
let quickSearchPanelAnim = null
let quickSearchWrapAnim = null
let quickSearchSyncForPage = null
let quickSearchRenderedPath = ''
let renderedPath = ''
let renderedSearch = window.location.search

function getTheme() {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'
}

function setTheme(theme) {
  const next = theme === 'dark' ? 'dark' : 'light'
  document.documentElement.dataset.theme = next
  try {
    localStorage.setItem(THEME_KEY, next)
  } catch (_) {}

  const meta = document.getElementById('meta-theme-color')
  if (meta) meta.setAttribute('content', next === 'dark' ? '#0a0a0a' : '#ffffff')

  const toggleBtn = document.getElementById('theme-toggle')
  if (toggleBtn) {
    toggleBtn.setAttribute('aria-label', next === 'dark' ? '切换到浅色主题' : '切换到深色主题')
  }

  window.dispatchEvent(new CustomEvent('site:themechange', { detail: { theme: next } }))
}

function initHeaderControls() {
  const themeBtn = document.getElementById('theme-toggle')
  if (themeBtn && !themeBtn.dataset.bound) {
    themeBtn.dataset.bound = 'true'
    themeBtn.addEventListener('click', () => {
      setTheme(getTheme() === 'dark' ? 'light' : 'dark')
    })
  }

  const menuBtn = document.getElementById('menu-toggle')
  const drawer = document.getElementById('mobile-drawer')
  if (menuBtn && drawer && !menuBtn.dataset.bound) {
    menuBtn.dataset.bound = 'true'
    menuBtn.addEventListener('click', () => {
      const open = drawer.classList.toggle('is-open')
      if (open) closeQuickSearch({ immediate: true })
      menuBtn.setAttribute('aria-expanded', open ? 'true' : 'false')
      drawer.setAttribute('aria-hidden', open ? 'false' : 'true')
    })
  }

  const topBtn = document.getElementById('back-to-top')
  if (topBtn && !topBtn.dataset.bound) {
    topBtn.dataset.bound = 'true'
    topBtn.addEventListener('click', () => {
      window.scrollTo({ top: 0, behavior: reducedMotion.matches ? 'auto' : 'smooth' })
    })
  }

  if (!document.body.dataset.shortcutsBound) {
    document.body.dataset.shortcutsBound = 'true'
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        if (isQuickSearchOpen()) {
          closeQuickSearch({ restoreFocus: true })
          return
        }
        closeLightbox()
        closeMobileDrawer()
        return
      }
      const tag = event.target?.tagName
      const isEditable = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || event.target?.isContentEditable
      if (isEditable) return

      if ((event.key === '/' && !event.metaKey && !event.ctrlKey && !event.altKey) ||
          ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k')) {
        event.preventDefault()
        const input = document.getElementById('search-input')
        if (input) {
          input.focus()
          input.select()
        } else {
          openQuickSearch()
        }
      }
    })
  }
}

function closeMobileDrawer() {
  const drawer = document.getElementById('mobile-drawer')
  const menuBtn = document.getElementById('menu-toggle')
  if (drawer) {
    drawer.classList.remove('is-open')
    drawer.setAttribute('aria-hidden', 'true')
  }
  if (menuBtn) menuBtn.setAttribute('aria-expanded', 'false')
}

function updateActiveNav() {
  const main = document.getElementById('main-content')
  const activePath = main?.dataset.navActive || '/'
  document.querySelectorAll('[data-nav-path]').forEach(link => {
    const match = link.dataset.navPath === activePath
    link.classList.toggle('is-active', match)
    if (match) link.setAttribute('aria-current', 'page')
    else link.removeAttribute('aria-current')
  })
}

/* ---------------- Smooth Details Accordions (.course-card & .flat-toggle) ---------------- */
function bindSmoothDetails(root = document) {
  root.querySelectorAll('details.course-card, details.flat-toggle').forEach(details => {
    if (details.dataset.accordionBound) return
    details.dataset.accordionBound = 'true'

    const summary = details.querySelector(':scope > summary')
    const panel = details.querySelector(':scope > .course-card__panel, :scope > .flat-toggle__body')
    if (!summary || !panel) return

    let currentAnim = null

    summary.addEventListener('click', event => {
      if (reducedMotion.matches || typeof panel.animate !== 'function') return
      event.preventDefault()

      if (currentAnim) {
        currentAnim.cancel()
        currentAnim = null
      }

      const isCurrentlyExpanded = details.hasAttribute('open') && details.dataset.expanded !== 'false'

      if (isCurrentlyExpanded) {
        details.dataset.expanded = 'false'
        const startHeight = panel.getBoundingClientRect().height
        panel.style.overflow = 'hidden'
        currentAnim = panel.animate(
          [
            { height: `${startHeight}px`, opacity: 1 },
            { height: '0px', opacity: 0 }
          ],
          { duration: 200, easing: 'cubic-bezier(0.2, 0, 0, 1)' }
        )
        currentAnim.onfinish = () => {
          details.removeAttribute('open')
          details.removeAttribute('data-expanded')
          panel.style.removeProperty('overflow')
          currentAnim = null
        }
        currentAnim.oncancel = () => {
          panel.style.removeProperty('overflow')
          currentAnim = null
        }
      } else {
        details.setAttribute('open', '')
        details.dataset.expanded = 'true'
        const targetHeight = panel.scrollHeight
        panel.style.overflow = 'hidden'
        currentAnim = panel.animate(
          [
            { height: '0px', opacity: 0 },
            { height: `${targetHeight}px`, opacity: 1 }
          ],
          { duration: 240, easing: 'cubic-bezier(0.2, 0, 0, 1)' }
        )
        currentAnim.onfinish = () => {
          panel.style.removeProperty('overflow')
          currentAnim = null
        }
        currentAnim.oncancel = () => {
          panel.style.removeProperty('overflow')
          currentAnim = null
        }
      }
    })
  })
}

/* ---------------- Code Block Toolbars & Copy Button ---------------- */
function detectCodeLanguage(figure) {
  const classes = Array.from(figure.classList)
  const lang = classes.find(name => name !== 'highlight' && name !== 'mermaid')
  if (!lang || lang === 'plain' || lang === 'plaintext') return 'TEXT'
  return lang.toUpperCase()
}

function enhanceCodeBlocks(root) {
  root.querySelectorAll('figure.highlight').forEach(figure => {
    if (figure.dataset.enhanced || figure.classList.contains('mermaid')) return
    figure.dataset.enhanced = 'true'

    const lang = detectCodeLanguage(figure)
    const table = figure.querySelector(':scope > table')
    if (table) {
      const scrollWrap = document.createElement('div')
      scrollWrap.className = 'code-scroll'
      table.before(scrollWrap)
      scrollWrap.appendChild(table)
    }

    const toolbar = document.createElement('div')
    toolbar.className = 'code-toolbar'

    const label = document.createElement('span')
    label.textContent = lang

    const copyBtn = document.createElement('button')
    copyBtn.type = 'button'
    copyBtn.className = 'code-copy-btn'
    copyBtn.textContent = 'COPY'
    copyBtn.addEventListener('click', async () => {
      const codeEl = figure.querySelector('.code pre') || figure.querySelector('pre')
      const text = codeEl ? codeEl.innerText : ''
      try {
        await navigator.clipboard.writeText(text)
      } catch (_) {
        const ta = document.createElement('textarea')
        ta.value = text
        ta.style.position = 'fixed'
        ta.style.opacity = '0'
        document.body.appendChild(ta)
        ta.select()
        document.execCommand('copy')
        ta.remove()
      }
      copyBtn.classList.add('is-copied')
      copyBtn.textContent = 'COPIED'
      window.setTimeout(() => {
        copyBtn.classList.remove('is-copied')
        copyBtn.textContent = 'COPY'
      }, 1600)
    })

    toolbar.append(label, copyBtn)
    figure.prepend(toolbar)
  })
}

/* ---------------- Tables & Images + Lightbox ---------------- */
function enhanceTables(root) {
  root.querySelectorAll('table').forEach(table => {
    if (table.closest('figure.highlight') || table.closest('.table-wrap')) return
    const wrap = document.createElement('div')
    wrap.className = 'table-wrap'
    table.before(wrap)
    wrap.appendChild(table)
  })
}

function openLightbox(src, alt) {
  const box = document.getElementById('flat-lightbox')
  const img = document.getElementById('flat-lightbox-img')
  const caption = document.getElementById('flat-lightbox-caption')
  if (!box || !img) return

  img.src = src
  img.alt = alt || ''
  if (caption) {
    caption.textContent = alt || ''
    caption.style.display = alt ? 'block' : 'none'
  }
  box.classList.add('is-open')
  box.setAttribute('aria-hidden', 'false')
  document.body.style.overflow = 'hidden'
}

function closeLightbox() {
  const box = document.getElementById('flat-lightbox')
  if (!box || !box.classList.contains('is-open')) return
  box.classList.remove('is-open')
  box.setAttribute('aria-hidden', 'true')
  document.body.style.removeProperty('overflow')
}

function initLightboxControls() {
  const box = document.getElementById('flat-lightbox')
  const closeBtn = document.getElementById('flat-lightbox-close')
  if (!box || box.dataset.bound) return
  box.dataset.bound = 'true'
  closeBtn?.addEventListener('click', closeLightbox)
  box.addEventListener('click', event => {
    if (event.target === box) closeLightbox()
  })
}

function enhanceImages(root) {
  root.querySelectorAll('img').forEach(img => {
    if (img.dataset.enhanced) return
    img.dataset.enhanced = 'true'
    if (!img.getAttribute('loading')) img.setAttribute('loading', 'lazy')

    const alt = (img.getAttribute('alt') || '').trim()
    const parent = img.parentElement
    if (alt && parent && parent.tagName === 'P' && parent.childNodes.length === 1) {
      const figure = document.createElement('figure')
      figure.className = 'img-figure'
      const caption = document.createElement('figcaption')
      caption.textContent = alt
      parent.replaceWith(figure)
      figure.append(img, caption)
    }

    img.addEventListener('click', () => {
      openLightbox(img.currentSrc || img.src, alt)
    })
  })
}

/* ---------------- Reading Progress & TOC Scroll-Spy ---------------- */
function initReadingProgress() {
  if (activeScrollCleanup) {
    activeScrollCleanup()
    activeScrollCleanup = null
  }
  const bar = document.getElementById('read-progress')
  const article = document.getElementById('article-body')
  if (!bar) return
  if (!article) {
    bar.style.transform = 'scaleX(0)'
    return
  }

  let ticking = false
  const update = () => {
    ticking = false
    const rect = article.getBoundingClientRect()
    const viewport = window.innerHeight
    const total = Math.max(1, article.offsetHeight - viewport * 0.6)
    const scrolled = Math.max(0, Math.min(total, -rect.top + 80))
    bar.style.transform = `scaleX(${scrolled / total})`
  }
  const onScroll = () => {
    if (!ticking) {
      ticking = true
      requestAnimationFrame(update)
    }
  }
  window.addEventListener('scroll', onScroll, { passive: true })
  window.addEventListener('resize', onScroll, { passive: true })
  update()
  activeScrollCleanup = () => {
    window.removeEventListener('scroll', onScroll)
    window.removeEventListener('resize', onScroll)
  }
}

function initTocSpy() {
  if (activeTocObserver) {
    activeTocObserver.disconnect()
    activeTocObserver = null
  }
  if (activeTocCleanup) {
    activeTocCleanup()
    activeTocCleanup = null
  }

  const desktopToc = document.getElementById('desktop-toc') || document.querySelector('.post-toc')
  const dock = document.getElementById('mobile-toc-dock')
  const mobileToc = document.getElementById('mobile-toc') || document.querySelector('.mobile-toc')
  const mobileCurrent = document.getElementById('mobile-toc-current')
  const article = document.getElementById('article-body')
  if (!article || (!desktopToc && !mobileToc)) return

  const desktopLinks = desktopToc ? Array.from(desktopToc.querySelectorAll('.toc-link')) : []
  const mobileLinks = mobileToc ? Array.from(mobileToc.querySelectorAll('.toc-link')) : []
  const seedLinks = desktopLinks.length ? desktopLinks : mobileLinks
  if (!seedLinks.length) return

  const desktopLinkMap = new Map()
  const mobileLinkMap = new Map()
  const targets = []

  const indexLinks = (links, map) => {
    links.forEach(link => {
      const hash = decodeURIComponent((link.getAttribute('href') || '').replace(/^#/, ''))
      if (!hash) return
      const heading = document.getElementById(hash)
      if (heading) map.set(heading, link)
    })
  }

  indexLinks(desktopLinks, desktopLinkMap)
  indexLinks(mobileLinks, mobileLinkMap)
  seedLinks.forEach(link => {
    const hash = decodeURIComponent((link.getAttribute('href') || '').replace(/^#/, ''))
    if (!hash) return
    const heading = document.getElementById(hash)
    if (heading && !targets.includes(heading)) targets.push(heading)
  })
  if (!targets.length) return

  const desktopTocScroll = desktopToc ? (desktopToc.querySelector('.toc') || desktopToc) : null
  let activeHeading = null
  const setActive = heading => {
    if (!heading || heading === activeHeading) return
    activeHeading = heading

    desktopLinks.forEach(l => l.classList.remove('is-active'))
    mobileLinks.forEach(l => l.classList.remove('is-active'))

    const dActive = desktopLinkMap.get(heading)
    const mActive = mobileLinkMap.get(heading)
    if (dActive) {
      dActive.classList.add('is-active')
      if (desktopTocScroll && desktopToc && desktopToc.offsetParent !== null) {
        const tocRect = desktopTocScroll.getBoundingClientRect()
        const linkRect = dActive.getBoundingClientRect()
        if (linkRect.top < tocRect.top + 24) {
          desktopTocScroll.scrollTop -= (tocRect.top + 24 - linkRect.top)
        } else if (linkRect.bottom > tocRect.bottom - 24) {
          desktopTocScroll.scrollTop += (linkRect.bottom - (tocRect.bottom - 24))
        }
      }
    }
    if (mActive) {
      mActive.classList.add('is-active')
    }
    if (mobileCurrent) {
      mobileCurrent.textContent = (dActive || mActive)?.textContent?.trim() || heading.textContent.trim()
    }
  }

  const narrowQuery = window.matchMedia('(max-width: 860px)')
  const pickActiveHeading = () => {
    const threshold = narrowQuery.matches ? 148 : 128
    let current = targets[0]
    for (const heading of targets) {
      if (heading.getBoundingClientRect().top <= threshold) {
        current = heading
      } else {
        break
      }
    }
    setActive(current)
  }

  activeTocObserver = new IntersectionObserver(() => {
    pickActiveHeading()
  }, { rootMargin: '-80px 0px -65% 0px', threshold: 0 })
  targets.forEach(el => activeTocObserver.observe(el))

  /* Smooth WAAPI open/close for narrow-viewport docked TOC */
  const mobileSummary = mobileToc?.querySelector(':scope > .mobile-toc__summary')
  const mobileBody = mobileToc?.querySelector(':scope > .mobile-toc__body')
  let mobileAnim = null

  const setMobileExpanded = expand => {
    if (!mobileToc || !mobileSummary || !mobileBody) return
    const isOpen = mobileToc.hasAttribute('open') && mobileToc.dataset.expanded !== 'false'
    if (expand === isOpen) return

    if (mobileAnim) {
      mobileAnim.cancel()
      mobileAnim = null
    }

    mobileSummary.setAttribute('aria-expanded', expand ? 'true' : 'false')

    if (reducedMotion.matches || typeof mobileBody.animate !== 'function') {
      if (expand) {
        mobileToc.setAttribute('open', '')
        mobileToc.dataset.expanded = 'true'
      } else {
        mobileToc.removeAttribute('open')
        mobileToc.removeAttribute('data-expanded')
      }
      return
    }

    if (expand) {
      mobileToc.setAttribute('open', '')
      mobileToc.dataset.expanded = 'true'
      const targetHeight = mobileBody.scrollHeight
      mobileBody.style.overflow = 'hidden'
      mobileAnim = mobileBody.animate(
        [
          { height: '0px', opacity: 0 },
          { height: `${targetHeight}px`, opacity: 1 }
        ],
        { duration: 220, easing: 'cubic-bezier(0.2, 0, 0, 1)' }
      )
      mobileAnim.onfinish = () => {
        mobileBody.style.removeProperty('overflow')
        mobileAnim = null
      }
      mobileAnim.oncancel = () => {
        mobileBody.style.removeProperty('overflow')
        mobileAnim = null
      }
    } else {
      mobileToc.dataset.expanded = 'false'
      const startHeight = mobileBody.getBoundingClientRect().height
      mobileBody.style.overflow = 'hidden'
      mobileAnim = mobileBody.animate(
        [
          { height: `${startHeight}px`, opacity: 1 },
          { height: '0px', opacity: 0 }
        ],
        { duration: 180, easing: 'cubic-bezier(0.2, 0, 0, 1)' }
      )
      mobileAnim.onfinish = () => {
        mobileToc.removeAttribute('open')
        mobileToc.removeAttribute('data-expanded')
        mobileBody.style.removeProperty('overflow')
        mobileAnim = null
      }
      mobileAnim.oncancel = () => {
        mobileBody.style.removeProperty('overflow')
        mobileAnim = null
      }
    }
  }

  const onSummaryClick = event => {
    event.preventDefault()
    const isOpen = mobileToc.hasAttribute('open') && mobileToc.dataset.expanded !== 'false'
    setMobileExpanded(!isOpen)
  }
  const onMobileLinkClick = () => setMobileExpanded(false)
  const onDocClick = event => {
    if (dock && mobileToc?.hasAttribute('open') && !dock.contains(event.target)) {
      setMobileExpanded(false)
    }
  }
  const onKeyDown = event => {
    if (event.key === 'Escape' && mobileToc?.hasAttribute('open')) {
      setMobileExpanded(false)
    }
  }

  if (mobileSummary) mobileSummary.addEventListener('click', onSummaryClick)
  mobileLinks.forEach(link => link.addEventListener('click', onMobileLinkClick))
  document.addEventListener('click', onDocClick)
  document.addEventListener('keydown', onKeyDown)

  /* Sticky dock visual merge when pinned beneath the header (always visible, never hides) */
  const sentinel = document.querySelector('.mobile-toc-sentinel')
  let sentinelObserver = null
  if (sentinel && dock && typeof IntersectionObserver === 'function') {
    sentinelObserver = new IntersectionObserver(entries => {
      const entry = entries[0]
      if (!entry) return
      dock.classList.toggle('is-stuck', !entry.isIntersecting)
    }, { rootMargin: '-64px 0px 0px 0px', threshold: 0 })
    sentinelObserver.observe(sentinel)
  }

  let scrollTicking = false

  const updateOnScroll = () => {
    scrollTicking = false
    pickActiveHeading()
  }

  const onScroll = () => {
    if (!scrollTicking) {
      scrollTicking = true
      requestAnimationFrame(updateOnScroll)
    }
  }

  const onBreakpointChange = event => {
    if (event.matches) {
      if (dock && !reducedMotion.matches && typeof dock.animate === 'function') {
        dock.animate(
          [
            { opacity: 0, transform: 'translate3d(0, -8px, 0)' },
            { opacity: 1, transform: 'translate3d(0, 0, 0)' }
          ],
          { duration: 220, easing: 'cubic-bezier(0.2, 0, 0, 1)' }
        )
      }
    } else {
      if (mobileToc?.hasAttribute('open')) setMobileExpanded(false)
      if (desktopToc && !reducedMotion.matches && typeof desktopToc.animate === 'function') {
        desktopToc.animate(
          [
            { opacity: 0, transform: 'translate3d(14px, 0, 0)' },
            { opacity: 1, transform: 'translate3d(0, 0, 0)' }
          ],
          { duration: 220, easing: 'cubic-bezier(0.2, 0, 0, 1)' }
        )
      }
    }
    pickActiveHeading()
  }

  window.addEventListener('scroll', onScroll, { passive: true })
  if (typeof narrowQuery.addEventListener === 'function') {
    narrowQuery.addEventListener('change', onBreakpointChange)
  } else if (typeof narrowQuery.addListener === 'function') {
    narrowQuery.addListener(onBreakpointChange)
  }

  pickActiveHeading()

  activeTocCleanup = () => {
    if (mobileAnim) mobileAnim.cancel()
    if (sentinelObserver) sentinelObserver.disconnect()
    if (mobileSummary) mobileSummary.removeEventListener('click', onSummaryClick)
    mobileLinks.forEach(link => link.removeEventListener('click', onMobileLinkClick))
    document.removeEventListener('click', onDocClick)
    document.removeEventListener('keydown', onKeyDown)
    window.removeEventListener('scroll', onScroll)
    if (typeof narrowQuery.removeEventListener === 'function') {
      narrowQuery.removeEventListener('change', onBreakpointChange)
    } else if (typeof narrowQuery.removeListener === 'function') {
      narrowQuery.removeListener(onBreakpointChange)
    }
  }
}

/* ---------------- Lazy Mermaid Rendering + Theme Sync ---------------- */
function collectMermaidNodes(root) {
  const candidates = root.querySelectorAll('pre > code.mermaid, pre > code.language-mermaid, figure.highlight.mermaid')
  const boxes = []
  candidates.forEach(node => {
    const box = document.createElement('div')
    box.className = 'mermaid-box'
    let source = ''
    if (node.tagName === 'FIGURE') {
      const codePre = node.querySelector('.code pre') || node.querySelector('pre')
      source = codePre ? codePre.textContent : ''
      node.replaceWith(box)
    } else {
      source = node.textContent || ''
      const pre = node.parentElement
      if (pre && pre.tagName === 'PRE') pre.replaceWith(box)
      else node.replaceWith(box)
    }
    box.dataset.mermaidSource = source.trim()
    boxes.push(box)
  })
  return boxes
}

async function renderMermaidBoxes(root = document) {
  const existing = Array.from(root.querySelectorAll('.mermaid-box[data-mermaid-source]'))
  const newlyCollected = collectMermaidNodes(root)
  const boxes = [...existing, ...newlyCollected]
  if (!boxes.length) return

  const article = document.querySelector('[data-mermaid-cdn]')
  const cdnUrl = article?.dataset.mermaidCdn || 'https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.esm.min.mjs'

  try {
    if (!mermaidPromise) {
      mermaidPromise = import(cdnUrl).then(mod => mod.default || mod)
    }
    const mermaid = await mermaidPromise
    const isDark = getTheme() === 'dark'
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'loose',
      theme: 'base',
      themeVariables: isDark
        ? {
            background: '#0a0a0a',
            primaryColor: '#161616',
            primaryTextColor: '#f5f5f5',
            primaryBorderColor: '#f5f5f5',
            lineColor: '#f5f5f5',
            secondaryColor: '#222222',
            tertiaryColor: '#111111',
            noteBkgColor: '#ffcc00',
            noteTextColor: '#000000',
            noteBorderColor: '#f5f5f5',
            actorBkg: '#161616',
            actorBorder: '#f5f5f5',
            actorTextColor: '#f5f5f5',
            signalColor: '#f5f5f5',
            signalTextColor: '#f5f5f5',
            fontFamily: 'Inter, PingFang SC, Noto Sans SC, sans-serif'
          }
        : {
            background: '#ffffff',
            primaryColor: '#f5f5f5',
            primaryTextColor: '#000000',
            primaryBorderColor: '#000000',
            lineColor: '#000000',
            secondaryColor: '#e8e8e8',
            tertiaryColor: '#fafafa',
            noteBkgColor: '#ffcc00',
            noteTextColor: '#000000',
            noteBorderColor: '#000000',
            actorBkg: '#ffffff',
            actorBorder: '#000000',
            actorTextColor: '#000000',
            signalColor: '#000000',
            signalTextColor: '#000000',
            fontFamily: 'Inter, PingFang SC, Noto Sans SC, sans-serif'
          }
    })

    const token = ++mermaidRenderToken
    for (let i = 0; i < boxes.length; i += 1) {
      const box = boxes[i]
      const source = box.dataset.mermaidSource
      if (!source) continue
      const id = `mf-mermaid-${token}-${i}`
      const { svg } = await mermaid.render(id, source)
      if (token !== mermaidRenderToken) return
      box.innerHTML = svg
    }
  } catch (error) {
    boxes.forEach(box => {
      if (!box.querySelector('svg')) {
        const pre = document.createElement('pre')
        pre.textContent = box.dataset.mermaidSource || 'Mermaid 渲染失败'
        box.innerHTML = ''
        box.appendChild(pre)
      }
    })
    console.warn('[minimalist-flat] Mermaid render failed:', error)
  }
}

/* ---------------- Giscus Comments ---------------- */
function isSafariBrowser() {
  const ua = navigator.userAgent || ''
  return /Safari/i.test(ua) && !/Chrome|Chromium|CriOS|Edg|OPR|Firefox|FxiOS/i.test(ua)
}

function normalizeOrigin(urlStr) {
  if (!urlStr) return ''
  try {
    return new URL(urlStr).origin
  } catch (_) {
    return urlStr.replace(/\/+$/, '')
  }
}

function getGiscusTheme(container, theme) {
  const raw = theme === 'dark'
    ? (container.dataset.darkTheme || 'dark')
    : (container.dataset.lightTheme || 'light')
  if (raw.startsWith('/')) {
    const siteOrigin = normalizeOrigin(container.dataset.siteOrigin || '')
    const useHttpsFallback =
      window.location.protocol === 'http:' &&
      isSafariBrowser() &&
      /^https:\/\//i.test(siteOrigin)
    const origin = useHttpsFallback ? siteOrigin : window.location.origin
    return `${origin}${raw}`
  }
  return raw
}

function mountGiscus() {
  const container = document.getElementById('giscus-container')
  if (!container || container.dataset.mounted === 'true') return
  container.dataset.mounted = 'true'
  container.innerHTML = ''

  const script = document.createElement('script')
  script.src = 'https://giscus.app/client.js'
  script.setAttribute('data-repo', container.dataset.repo)
  script.setAttribute('data-repo-id', container.dataset.repoId)
  script.setAttribute('data-category-id', container.dataset.categoryId)
  script.setAttribute('data-mapping', container.dataset.mapping || 'pathname')
  script.setAttribute('data-strict', '0')
  script.setAttribute('data-reactions-enabled', container.dataset.reactionsEnabled || '1')
  script.setAttribute('data-emit-metadata', '0')
  script.setAttribute('data-input-position', 'bottom')
  script.setAttribute('data-theme', getGiscusTheme(container, getTheme()))
  script.setAttribute('data-lang', container.dataset.lang || 'zh-CN')
  script.setAttribute('crossorigin', 'anonymous')
  script.async = true
  container.appendChild(script)
}

function syncGiscusTheme(theme) {
  const container = document.getElementById('giscus-container')
  const iframe = container?.querySelector('iframe.giscus-frame')
  if (!container || !iframe) return
  iframe.contentWindow?.postMessage(
    { giscus: { setConfig: { theme: getGiscusTheme(container, theme) } } },
    'https://giscus.app'
  )
}

/* ---------------- Pagefind Search ---------------- */
function escapeText(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function normalizeUrl(url, baseUrl) {
  if (!url) return baseUrl
  if (/^https?:\/\//.test(url)) return url
  if (url.startsWith('/')) return url
  const base = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`
  return `${base}${url}`
}

async function getSearchIndex(modulePath) {
  if (!searchInstancePromise) {
    searchInstancePromise = import(modulePath).then(mod => {
      const api = typeof mod.createInstance === 'function'
        ? mod.createInstance({ bundlePath: '/pagefind/' })
        : mod
      if (typeof api.init === 'function') api.init()
      return api
    })
  }
  return searchInstancePromise
}

function canonicalPathname(pathname) {
  let p = String(pathname || '/')
  try {
    p = decodeURIComponent(p)
  } catch (_) {}
  p = p.replace(/\/index\.html$/i, '/').replace(/\/+$/, '')
  return p || '/'
}

function escapeRegExp(value) {
  return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function extractCleanText(root) {
  if (!root) return ''
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement
      if (!parent) return NodeFilter.FILTER_REJECT
      if (parent.closest('.katex-mathml, .gutter, .code-toolbar, script, style')) {
        return NodeFilter.FILTER_REJECT
      }
      return NodeFilter.FILTER_ACCEPT
    }
  })
  const parts = []
  let current
  while ((current = walker.nextNode())) {
    if (current.nodeValue) parts.push(current.nodeValue)
  }
  return parts.join(' ').replace(/\s+/g, ' ').trim()
}

function getArticleSections(article) {
  if (!article) return []
  const cached = articleSectionCache.get(article)
  if (cached) return cached

  const sections = []
  let current = { id: '', title: '文章开头', headingEl: null, blocks: [] }
  const pushCurrent = () => {
    if (current.headingEl || current.blocks.length) {
      sections.push(current)
    }
  }

  const walk = container => {
    for (const child of Array.from(container.children)) {
      if (child.tagName === 'DETAILS' && child.classList.contains('flat-toggle')) {
        const body = child.querySelector(':scope > .flat-toggle__body')
        if (body) walk(body)
        continue
      }
      if (/^H[1-4]$/.test(child.tagName)) {
        pushCurrent()
        current = {
          id: child.id || '',
          title: extractCleanText(child) || '小节',
          headingEl: child,
          blocks: []
        }
        continue
      }
      if (/^(P|UL|OL|BLOCKQUOTE|PRE|FIGURE|TABLE)$/.test(child.tagName) ||
          child.classList.contains('table-wrap')) {
        const text = extractCleanText(child)
        if (text) current.blocks.push({ el: child, text })
      }
    }
  }

  walk(article)
  pushCurrent()
  articleSectionCache.set(article, sections)
  return sections
}

function buildLocalExcerpt(text, query, tokens) {
  const source = String(text || '').replace(/\s+/g, ' ').trim()
  if (!source) return ''

  const lower = source.toLowerCase()
  const qLower = String(query || '').toLowerCase()
  let matchIdx = qLower ? lower.indexOf(qLower) : -1
  if (matchIdx === -1) {
    for (const token of tokens) {
      const idx = lower.indexOf(token)
      if (idx !== -1 && (matchIdx === -1 || idx < matchIdx)) {
        matchIdx = idx
      }
    }
  }

  const windowSize = 96
  let snippet = source
  if (source.length > windowSize) {
    const start = matchIdx === -1 ? 0 : Math.max(0, matchIdx - 28)
    const end = Math.min(source.length, start + windowSize)
    const prefix = start > 0 ? '…' : ''
    const suffix = end < source.length ? '…' : ''
    snippet = `${prefix}${source.slice(start, end).trim()}${suffix}`
  }

  const escaped = escapeText(snippet)
  const uniqueTokens = Array.from(new Set(tokens.filter(Boolean)))
    .sort((a, b) => b.length - a.length)
  if (!uniqueTokens.length) return escaped

  const pattern = new RegExp(`(${uniqueTokens.map(escapeRegExp).join('|')})`, 'gi')
  return escaped.replace(pattern, '<mark>$1</mark>')
}

function searchCurrentArticle(rawQuery) {
  const article = document.getElementById('article-body')
  if (!article) return []

  const query = String(rawQuery || '').trim()
  const tokens = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!tokens.length) return []

  const qLower = query.toLowerCase()
  const sections = getArticleSections(article)
  const matches = []

  sections.forEach((section, order) => {
    const titleLower = section.title.toLowerCase()
    const bodyText = section.blocks.map(b => b.text).join(' ')
    const combinedLower = `${titleLower} ${bodyText.toLowerCase()}`
    if (!tokens.every(token => combinedLower.includes(token))) return

    const headingPhraseHit = titleLower.includes(qLower)
    const headingAllHit = tokens.every(token => titleLower.includes(token))
    const headingAnyHit = tokens.some(token => titleLower.includes(token))
    const bodyPhraseHit = bodyText.toLowerCase().includes(qLower)

    let bestBlock = null
    let bestBlockScore = -1
    for (const block of section.blocks) {
      const bLower = block.text.toLowerCase()
      const allHit = tokens.every(token => bLower.includes(token))
      const phraseHit = bLower.includes(qLower)
      const hitCount = tokens.reduce((sum, token) => sum + (bLower.includes(token) ? 1 : 0), 0)
      if (!hitCount) continue
      const bScore = (phraseHit ? 40 : 0) + (allHit ? 20 : 0) + hitCount
      if (bScore > bestBlockScore) {
        bestBlockScore = bScore
        bestBlock = block
      }
    }

    let score = 0
    if (headingPhraseHit) score += 120
    else if (headingAllHit) score += 80
    else if (headingAnyHit) score += 40
    if (bodyPhraseHit) score += 35
    if (bestBlock && bestBlockScore >= 20) score += 15

    const targetEl = headingAnyHit && section.headingEl
      ? section.headingEl
      : (bestBlock?.el || section.headingEl || article)
    const excerptSource = bestBlock?.text || bodyText
    const excerpt = excerptSource ? buildLocalExcerpt(excerptSource, query, tokens) : ''

    matches.push({
      title: section.title,
      excerpt,
      hash: section.id,
      targetEl,
      score,
      order
    })
  })

  matches.sort((a, b) => (b.score - a.score) || (a.order - b.order))
  return matches
}

function clearActiveSearchHighlights() {
  if (activeSearchHighlightCleanup) {
    activeSearchHighlightCleanup()
    activeSearchHighlightCleanup = null
  }
  if (activeJumpHighlightTimer) {
    clearTimeout(activeJumpHighlightTimer)
    activeJumpHighlightTimer = null
  }
  if (activeJumpHighlightEl) {
    activeJumpHighlightEl.classList.remove('is-jump-target')
    activeJumpHighlightEl = null
  }
}

function expandAncestorDetails(el) {
  if (!el) return
  let ancestor = el.closest('details')
  while (ancestor) {
    ancestor.setAttribute('open', '')
    ancestor.dataset.expanded = 'true'
    ancestor = ancestor.parentElement?.closest('details') || null
  }
}

function collectSectionElements(headingEl) {
  if (!headingEl) return []
  const match = headingEl.tagName?.match(/^H([1-6])$/)
  if (!match) return [headingEl]

  const rank = Number(match[1])
  const elements = [headingEl]
  let sibling = headingEl.nextElementSibling
  while (sibling) {
    const nextHeading = sibling.tagName?.match(/^H([1-6])$/)
    if (nextHeading && Number(nextHeading[1]) <= rank) break
    elements.push(sibling)
    sibling = sibling.nextElementSibling
  }
  return elements
}

function applyFallbackJumpHighlight(targetEl) {
  if (!targetEl) return
  if (activeJumpHighlightTimer) {
    clearTimeout(activeJumpHighlightTimer)
    activeJumpHighlightTimer = null
  }
  if (activeJumpHighlightEl) {
    activeJumpHighlightEl.classList.remove('is-jump-target')
    activeJumpHighlightEl = null
  }
  targetEl.classList.add('is-jump-target')
  activeJumpHighlightEl = targetEl
  activeJumpHighlightTimer = window.setTimeout(() => {
    targetEl.classList.remove('is-jump-target')
    if (activeJumpHighlightEl === targetEl) activeJumpHighlightEl = null
    activeJumpHighlightTimer = null
  }, 2700)
}

function highlightTermsInElements(elements, rawQuery) {
  const query = String(rawQuery || '').trim()
  if (!query || !Array.isArray(elements) || !elements.length) return []

  const splitTokens = query.split(/\s+/).filter(Boolean)
  const rawTokens = splitTokens.length > 1 ? [query, ...splitTokens] : splitTokens
  const uniqueTokens = Array.from(new Set(rawTokens))
    .sort((a, b) => b.length - a.length)
  if (!uniqueTokens.length) return []

  const regex = new RegExp(`(${uniqueTokens.map(escapeRegExp).join('|')})`, 'gi')
  const MAX_MARKS = 24
  const textNodes = []

  for (const el of elements) {
    if (!el || !el.isConnected) continue
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT
        const parent = node.parentElement
        if (!parent) return NodeFilter.FILTER_REJECT
        if (parent.closest('.katex-mathml, .katex, .mermaid-box, .gutter, .code-toolbar, script, style, mark.search-jump-mark')) {
          return NodeFilter.FILTER_REJECT
        }
        return NodeFilter.FILTER_ACCEPT
      }
    })
    let node
    while ((node = walker.nextNode())) {
      regex.lastIndex = 0
      if (regex.test(node.nodeValue)) {
        textNodes.push(node)
      }
    }
  }

  const createdMarks = []
  for (const node of textNodes) {
    if (createdMarks.length >= MAX_MARKS) break
    const text = node.nodeValue
    regex.lastIndex = 0
    const frag = document.createDocumentFragment()
    let cursor = 0
    let match
    let replaced = false

    while ((match = regex.exec(text)) !== null) {
      if (createdMarks.length >= MAX_MARKS) break
      if (match.index > cursor) {
        frag.appendChild(document.createTextNode(text.slice(cursor, match.index)))
      }
      const mark = document.createElement('mark')
      mark.className = 'search-jump-mark'
      mark.textContent = match[0]
      frag.appendChild(mark)
      createdMarks.push(mark)
      cursor = match.index + match[0].length
      replaced = true
      if (match[0].length === 0) regex.lastIndex += 1
    }

    if (!replaced) continue
    if (cursor < text.length) {
      frag.appendChild(document.createTextNode(text.slice(cursor)))
    }
    node.replaceWith(frag)
  }

  if (!createdMarks.length) return []

  let timerId = null
  const unwrap = () => {
    if (timerId) {
      clearTimeout(timerId)
      timerId = null
    }
    const parents = new Set()
    for (const mark of createdMarks) {
      if (!mark.isConnected) continue
      const parent = mark.parentNode
      if (!parent) continue
      parents.add(parent)
      mark.replaceWith(document.createTextNode(mark.textContent || ''))
    }
    parents.forEach(parent => {
      if (typeof parent.normalize === 'function') parent.normalize()
    })
  }

  timerId = window.setTimeout(() => {
    unwrap()
    if (activeSearchHighlightCleanup === unwrap) {
      activeSearchHighlightCleanup = null
    }
  }, 2900)

  activeSearchHighlightCleanup = unwrap
  return createdMarks
}

function jumpToElementInPage(targetEl, hashId, push = true, searchQuery = '') {
  if (!targetEl) return

  clearActiveSearchHighlights()
  expandAncestorDetails(targetEl)

  if (push && hashId) {
    try {
      const nextUrl = new URL(window.location.href)
      nextUrl.hash = encodeURIComponent(hashId)
      history.replaceState({ ...(history.state || {}), scrollTop: window.scrollY }, '')
      history.pushState({ scrollTop: null, canGoBack: true }, '', nextUrl.href)
    } catch (_) {}
  } else if (push) {
    history.replaceState({ ...(history.state || {}), scrollTop: window.scrollY }, '')
  }

  const behavior = reducedMotion.matches ? 'auto' : 'smooth'
  if (searchQuery) {
    const scope = /^H[1-6]$/.test(targetEl.tagName) ? collectSectionElements(targetEl) : [targetEl]
    const marks = highlightTermsInElements(scope, searchQuery)
    if (marks.length > 0) {
      expandAncestorDetails(marks[0])
      if (/^H[1-6]$/.test(targetEl.tagName) && targetEl.contains(marks[0])) {
        targetEl.scrollIntoView({ behavior, block: 'start' })
      } else {
        marks[0].scrollIntoView({ behavior, block: 'center' })
      }
      return
    }
  }

  const blockPos = /^H[1-6]$/.test(targetEl.tagName) ? 'start' : 'center'
  targetEl.scrollIntoView({ behavior, block: blockPos })
  applyFallbackJumpHighlight(targetEl)
}

function applyCrossPageSearchHighlight(hash, searchQuery) {
  clearActiveSearchHighlights()
  if (!searchQuery) return false

  const article = document.getElementById('article-body')
  if (!article) return false

  if (hash) {
    let hashId = hash.replace(/^#/, '')
    try {
      hashId = decodeURIComponent(hashId)
    } catch (_) {}
    const anchor = hashId ? document.getElementById(hashId) : null
    if (anchor) {
      expandAncestorDetails(anchor)
      const scope = /^H[1-6]$/.test(anchor.tagName) ? collectSectionElements(anchor) : [anchor]
      const marks = highlightTermsInElements(scope, searchQuery)
      if (marks.length > 0) {
        expandAncestorDetails(marks[0])
        if (anchor.contains(marks[0])) {
          anchor.scrollIntoView({ behavior: 'auto', block: 'start' })
        } else {
          marks[0].scrollIntoView({ behavior: 'auto', block: 'center' })
        }
      } else {
        anchor.scrollIntoView({ behavior: 'auto', block: 'start' })
        applyFallbackJumpHighlight(anchor)
      }
      return true
    }
  }

  const localHits = searchCurrentArticle(searchQuery)
  if (localHits.length > 0) {
    const best = localHits[0]
    expandAncestorDetails(best.targetEl)
    const scope = /^H[1-6]$/.test(best.targetEl.tagName) ? collectSectionElements(best.targetEl) : [best.targetEl]
    const marks = highlightTermsInElements(scope, searchQuery)
    if (marks.length > 0) {
      expandAncestorDetails(marks[0])
      marks[0].scrollIntoView({ behavior: 'auto', block: 'center' })
    } else {
      best.targetEl.scrollIntoView({ behavior: 'auto', block: 'center' })
      applyFallbackJumpHighlight(best.targetEl)
    }
    return true
  }

  const marks = highlightTermsInElements([article], searchQuery)
  if (marks.length > 0) {
    expandAncestorDetails(marks[0])
    marks[0].scrollIntoView({ behavior: 'auto', block: 'center' })
    return true
  }

  return false
}

function isQuickSearchOpen() {
  const panel = document.getElementById('quick-search-panel')
  return Boolean(panel && !panel.hidden && panel.dataset.state !== 'closing')
}

function animateQuickResultsWrap(wrap, panel, show, updateDom) {
  if (!wrap || !panel) return

  if (quickSearchWrapAnim) {
    quickSearchWrapAnim.cancel()
    quickSearchWrapAnim = null
  }

  if (panel.hidden || reducedMotion.matches || typeof wrap.animate !== 'function') {
    if (show) {
      updateDom()
      wrap.hidden = false
      panel.classList.add('has-results')
    } else {
      wrap.hidden = true
      panel.classList.remove('has-results')
      updateDom()
    }
    return
  }

  if (show) {
    const wasHidden = wrap.hidden
    const startHeight = wasHidden ? 0 : wrap.getBoundingClientRect().height
    updateDom()
    wrap.hidden = false
    panel.classList.add('has-results')
    const targetHeight = wrap.scrollHeight
    if (Math.abs(targetHeight - startHeight) < 2) return
    wrap.style.overflow = 'hidden'
    quickSearchWrapAnim = wrap.animate(
      [
        { height: `${startHeight}px`, opacity: wasHidden ? 0 : 1 },
        { height: `${targetHeight}px`, opacity: 1 }
      ],
      { duration: 180, easing: 'cubic-bezier(0.2, 0, 0, 1)' }
    )
    quickSearchWrapAnim.onfinish = () => {
      wrap.style.removeProperty('overflow')
      quickSearchWrapAnim = null
    }
    quickSearchWrapAnim.oncancel = () => {
      wrap.style.removeProperty('overflow')
      quickSearchWrapAnim = null
    }
  } else {
    if (wrap.hidden) {
      panel.classList.remove('has-results')
      updateDom()
      return
    }
    const startHeight = wrap.getBoundingClientRect().height
    wrap.style.overflow = 'hidden'
    quickSearchWrapAnim = wrap.animate(
      [
        { height: `${startHeight}px`, opacity: 1 },
        { height: '0px', opacity: 0 }
      ],
      { duration: 160, easing: 'cubic-bezier(0.2, 0, 0, 1)' }
    )
    quickSearchWrapAnim.onfinish = () => {
      wrap.hidden = true
      panel.classList.remove('has-results')
      updateDom()
      wrap.style.removeProperty('overflow')
      quickSearchWrapAnim = null
    }
    quickSearchWrapAnim.oncancel = () => {
      wrap.style.removeProperty('overflow')
      quickSearchWrapAnim = null
    }
  }
}

function openQuickSearch() {
  const pageSearchInput = document.getElementById('search-input')
  if (pageSearchInput) {
    pageSearchInput.focus()
    pageSearchInput.select()
    return
  }

  const panel = document.getElementById('quick-search-panel')
  const toggle = document.getElementById('quick-search-toggle')
  const input = document.getElementById('quick-search-input')
  if (!panel || !toggle || !input) return

  closeMobileDrawer()

  if (quickSearchPanelAnim) {
    quickSearchPanelAnim.cancel()
    quickSearchPanelAnim = null
  }

  panel.hidden = false
  panel.dataset.state = 'open'
  panel.setAttribute('aria-hidden', 'false')
  toggle.setAttribute('aria-expanded', 'true')
  toggle.classList.add('is-active')

  if (!reducedMotion.matches && typeof panel.animate === 'function') {
    quickSearchPanelAnim = panel.animate(
      [
        { opacity: 0, transform: 'translate3d(0, -10px, 0)' },
        { opacity: 1, transform: 'translate3d(0, 0, 0)' }
      ],
      { duration: 200, easing: 'cubic-bezier(0.2, 0, 0, 1)' }
    )
    quickSearchPanelAnim.onfinish = () => {
      quickSearchPanelAnim = null
    }
    quickSearchPanelAnim.oncancel = () => {
      quickSearchPanelAnim = null
    }
  }

  if (typeof quickSearchSyncForPage === 'function') {
    quickSearchSyncForPage()
  }
  input.focus()
  if (input.value) input.select()
  getSearchIndex(panel.dataset.pagefindModule || '/js/blog-search/pagefind.js').catch(() => {})
}

function closeQuickSearch(options = {}) {
  const { immediate = false, clear = false, restoreFocus = false } = options
  const panel = document.getElementById('quick-search-panel')
  const toggle = document.getElementById('quick-search-toggle')
  const input = document.getElementById('quick-search-input')
  const clearBtn = document.getElementById('quick-search-clear')
  const wrap = document.getElementById('quick-search-results-wrap')
  const resultsEl = document.getElementById('quick-search-results')

  const resetFields = () => {
    if (!clear) return
    lastQuickSearchSeq += 1
    quickSearchRenderedPath = ''
    if (input) input.value = ''
    if (clearBtn) clearBtn.hidden = true
    if (wrap) wrap.hidden = true
    if (panel) panel.classList.remove('has-results')
    if (resultsEl) resultsEl.innerHTML = ''
  }

  if (!panel || panel.hidden) {
    resetFields()
    return
  }

  if (quickSearchPanelAnim) {
    quickSearchPanelAnim.cancel()
    quickSearchPanelAnim = null
  }
  if (quickSearchWrapAnim) {
    quickSearchWrapAnim.cancel()
    quickSearchWrapAnim = null
  }

  if (toggle) {
    toggle.setAttribute('aria-expanded', 'false')
    toggle.classList.remove('is-active')
  }
  panel.setAttribute('aria-hidden', 'true')

  const finalize = () => {
    panel.hidden = true
    delete panel.dataset.state
    resetFields()
    if (restoreFocus && toggle) toggle.focus()
  }

  if (immediate || reducedMotion.matches || typeof panel.animate !== 'function') {
    finalize()
    return
  }

  panel.dataset.state = 'closing'
  quickSearchPanelAnim = panel.animate(
    [
      { opacity: 1, transform: 'translate3d(0, 0, 0)' },
      { opacity: 0, transform: 'translate3d(0, -8px, 0)' }
    ],
    { duration: 150, easing: 'cubic-bezier(0.2, 0, 0, 1)' }
  )
  quickSearchPanelAnim.onfinish = () => {
    quickSearchPanelAnim = null
    finalize()
  }
  quickSearchPanelAnim.oncancel = () => {
    quickSearchPanelAnim = null
  }
}

function initQuickSearch() {
  const panel = document.getElementById('quick-search-panel')
  const toggle = document.getElementById('quick-search-toggle')
  const input = document.getElementById('quick-search-input')
  const clearBtn = document.getElementById('quick-search-clear')
  const closeBtn = document.getElementById('quick-search-close')
  const wrap = document.getElementById('quick-search-results-wrap')
  const resultsEl = document.getElementById('quick-search-results')
  const moreLink = document.getElementById('quick-search-more')
  const moreLabel = document.getElementById('quick-search-more-label')
  if (!panel || !toggle || !input || panel.dataset.bound === 'true') return
  panel.dataset.bound = 'true'

  const MAX_QUICK_RESULTS = 5
  const modulePath = panel.dataset.pagefindModule || '/js/blog-search/pagefind.js'
  const searchUrl = panel.dataset.searchUrl || '/search/'
  const baseUrl = panel.dataset.baseUrl || '/'

  let timer = null
  let selectedIdx = -1
  let currentLocalMatches = []

  const getSelectableItems = () => {
    if (!wrap || wrap.hidden) return []
    return Array.from(wrap.querySelectorAll('.quick-search__link, #quick-search-more'))
  }

  const updateSelection = nextIdx => {
    const items = getSelectableItems()
    if (!items.length) {
      selectedIdx = -1
      return
    }
    selectedIdx = ((nextIdx % items.length) + items.length) % items.length
    items.forEach((el, idx) => {
      const active = idx === selectedIdx
      el.classList.toggle('is-selected', active)
      if (active) el.scrollIntoView({ block: 'nearest' })
    })
  }

  const buildMoreHref = query => {
    const sep = searchUrl.includes('?') ? '&' : '?'
    return `${searchUrl}${sep}q=${encodeURIComponent(query)}`
  }

  const clearSelection = () => {
    selectedIdx = -1
    if (wrap) {
      wrap.querySelectorAll('.is-selected').forEach(el => el.classList.remove('is-selected'))
    }
  }

  const collapseResults = () => {
    clearSelection()
    currentLocalMatches = []
    quickSearchRenderedPath = ''
    animateQuickResultsWrap(wrap, panel, false, () => {
      resultsEl.innerHTML = ''
    })
  }

  const renderQuickResults = (query, localAll, otherLoaded, globalTotalHits, pagefindFailed = false) => {
    const maxLocal = otherLoaded.length > 0 ? 3 : MAX_QUICK_RESULTS
    const localShown = localAll.slice(0, maxLocal)
    const otherShown = otherLoaded.slice(0, MAX_QUICK_RESULTS - localShown.length)
    currentLocalMatches = localShown

    const totalShown = localShown.length + otherShown.length
    if (!totalShown) {
      if (pagefindFailed) {
        resultsEl.innerHTML = '<li class="quick-search__empty">无法加载搜索索引，请前往搜索页重试。</li>'
        moreLabel.textContent = '前往搜索页'
      } else {
        resultsEl.innerHTML = `<li class="quick-search__empty">未找到与「${escapeText(query)}」相关的结果</li>`
        moreLabel.textContent = '前往搜索页筛选查看'
      }
      return
    }

    const localHtml = localShown.map((item, idx) => {
      const href = item.hash ? `#${escapeText(encodeURIComponent(item.hash))}` : '#article-body'
      return `
        <li class="quick-search__item" role="option">
          <a href="${href}" class="quick-search__link" data-quick-local-idx="${idx}">
            <div class="quick-search__row">
              <span class="quick-search__title">${escapeText(item.title)}</span>
              <span class="quick-search__tag quick-search__tag--local">本页</span>
            </div>
            ${item.excerpt ? `<div class="quick-search__excerpt">${item.excerpt}</div>` : ''}
          </a>
        </li>`
    }).join('')

    const otherHtml = otherShown.map(item => {
      const title = escapeText(item.meta?.title || '无标题')
      const collection = escapeText(item.meta?.collection || '')
      const topSub = Array.isArray(item.sub_results) && item.sub_results.length
        ? item.sub_results[0]
        : null
      const href = escapeText(normalizeUrl(topSub?.url || item.url, baseUrl))
      const rawSubTitle = (topSub?.title || '').trim()
      const showSubTitle = rawSubTitle && rawSubTitle !== (item.meta?.title || '').trim()
      const excerpt = topSub?.excerpt || item.excerpt || ''
      return `
        <li class="quick-search__item" role="option">
          <a href="${href}" class="quick-search__link" data-search-query="${escapeText(query)}">
            <div class="quick-search__row">
              <span class="quick-search__title">${title}</span>
              ${collection ? `<span class="quick-search__tag">${collection}</span>` : ''}
            </div>
            ${showSubTitle ? `<div class="quick-search__sub">${escapeText(rawSubTitle)}</div>` : ''}
            ${excerpt ? `<div class="quick-search__excerpt">${excerpt}</div>` : ''}
          </a>
        </li>`
    }).join('')

    resultsEl.innerHTML = localHtml + otherHtml

    if (pagefindFailed) {
      moreLabel.textContent = '前往搜索页'
    } else if (otherLoaded.length > otherShown.length || globalTotalHits > otherShown.length + (localAll.length > 0 ? 1 : 0)) {
      moreLabel.textContent = `查看全部 ${globalTotalHits} 条结果`
    } else {
      moreLabel.textContent = '在搜索页查看完整结果'
    }
  }

  const runQuickSearch = async rawQuery => {
    const query = rawQuery.trim()
    clearBtn.hidden = query.length === 0

    if (!query) {
      lastQuickSearchSeq += 1
      collapseResults()
      return
    }

    moreLink.href = buildMoreHref(query)
    const seq = ++lastQuickSearchSeq
    const currentPath = canonicalPathname(window.location.pathname)
    quickSearchRenderedPath = currentPath
    const localAll = searchCurrentArticle(query)

    if (localAll.length > 0) {
      clearSelection()
      animateQuickResultsWrap(wrap, panel, true, () => {
        renderQuickResults(query, localAll, [], 0, false)
      })
    } else if (wrap.hidden) {
      animateQuickResultsWrap(wrap, panel, true, () => {
        resultsEl.innerHTML = '<li class="quick-search__empty">搜索中…</li>'
        moreLabel.textContent = '在搜索页查看完整结果'
      })
    } else if (!resultsEl.querySelector('.quick-search__link')) {
      resultsEl.innerHTML = '<li class="quick-search__empty">搜索中…</li>'
    }

    try {
      const index = await getSearchIndex(modulePath)
      const response = await index.search(query)
      if (seq !== lastQuickSearchSeq) return

      const rawHits = response?.results || []
      const globalTotalHits = rawHits.length
      const sliceHits = rawHits.slice(0, 8)
      const loaded = await Promise.all(sliceHits.map(item => item.data()))
      if (seq !== lastQuickSearchSeq) return

      const otherLoaded = loaded.filter(item => {
        try {
          const itemPath = new URL(normalizeUrl(item.url, baseUrl), window.location.origin).pathname
          return canonicalPathname(itemPath) !== currentPath
        } catch (_) {
          return true
        }
      })

      clearSelection()
      animateQuickResultsWrap(wrap, panel, true, () => {
        renderQuickResults(query, localAll, otherLoaded, globalTotalHits, false)
      })
    } catch (error) {
      if (seq !== lastQuickSearchSeq) return
      clearSelection()
      animateQuickResultsWrap(wrap, panel, true, () => {
        renderQuickResults(query, localAll, [], 0, true)
      })
      console.warn('[minimalist-flat] Quick search failed:', error)
    }
  }

  quickSearchSyncForPage = () => {
    const currentPath = canonicalPathname(window.location.pathname)
    const query = input.value.trim()
    if (!query) {
      quickSearchRenderedPath = ''
      currentLocalMatches = []
      return
    }
    if (quickSearchRenderedPath === currentPath) return
    clearTimeout(timer)
    lastQuickSearchSeq += 1
    clearSelection()
    currentLocalMatches = []
    resultsEl.innerHTML = ''
    runQuickSearch(query)
  }

  resultsEl.addEventListener('click', event => {
    const anchor = event.target.closest('a[data-quick-local-idx]')
    if (!anchor) return
    event.preventDefault()
    const match = currentLocalMatches[Number(anchor.dataset.quickLocalIdx)]
    if (!match) return
    const query = input.value.trim()
    closeQuickSearch()
    jumpToElementInPage(match.targetEl, match.hash, true, query)
  })

  toggle.addEventListener('click', () => {
    if (isQuickSearchOpen()) closeQuickSearch()
    else openQuickSearch()
  })

  closeBtn?.addEventListener('click', () => {
    closeQuickSearch({ restoreFocus: true })
  })

  clearBtn?.addEventListener('click', () => {
    clearTimeout(timer)
    input.value = ''
    clearBtn.hidden = true
    collapseResults()
    input.focus()
  })

  input.addEventListener('input', () => {
    clearTimeout(timer)
    timer = setTimeout(() => runQuickSearch(input.value), 120)
  })

  input.addEventListener('keydown', event => {
    if (event.key === 'ArrowDown') {
      const items = getSelectableItems()
      if (!items.length) return
      event.preventDefault()
      updateSelection(selectedIdx + 1)
    } else if (event.key === 'ArrowUp') {
      const items = getSelectableItems()
      if (!items.length) return
      event.preventDefault()
      updateSelection(selectedIdx - 1)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const items = getSelectableItems()
      const active = selectedIdx >= 0 ? items[selectedIdx] : null
      if (active?.dataset.quickLocalIdx !== undefined) {
        const match = currentLocalMatches[Number(active.dataset.quickLocalIdx)]
        if (match) {
          const query = input.value.trim()
          closeQuickSearch()
          jumpToElementInPage(match.targetEl, match.hash, true, query)
        }
        return
      }
      if (active?.href) {
        navigateTo(active.href, { push: true, searchQuery: active.dataset.searchQuery || '' })
        return
      }
      const query = input.value.trim()
      if (query) {
        navigateTo(buildMoreHref(query), { push: true })
      }
    } else if (event.key === 'Escape') {
      event.preventDefault()
      closeQuickSearch({ restoreFocus: true })
    }
  })

  document.addEventListener('click', event => {
    if (!isQuickSearchOpen()) return
    if (panel.contains(event.target) || toggle.contains(event.target)) return
    closeQuickSearch()
  })
}

function initSearchPage() {
  const root = document.getElementById('site-search')
  if (!root || root.dataset.bound === 'true') return
  root.dataset.bound = 'true'

  const input = document.getElementById('search-input')
  const clearBtn = document.getElementById('search-clear')
  const statusEl = document.getElementById('search-status')
  const resultsEl = document.getElementById('search-results')
  const filterBtns = Array.from(root.querySelectorAll('.filter-btn'))
  const modulePath = root.dataset.pagefindModule || '/js/blog-search/pagefind.js'
  const baseUrl = root.dataset.baseUrl || '/'

  let currentFilter = 'all'
  let timer = null

  const backBtn = document.getElementById('search-back-btn')
  if (backBtn && !backBtn.dataset.bound) {
    backBtn.dataset.bound = 'true'
    backBtn.addEventListener('click', () => {
      let sameOriginReferrer = false
      try {
        if (document.referrer) {
          const refUrl = new URL(document.referrer)
          sameOriginReferrer =
            refUrl.origin === window.location.origin &&
            canonicalPathname(refUrl.pathname) !== canonicalPathname(window.location.pathname)
        }
      } catch (_) {}
      if (history.state?.canGoBack || (sameOriginReferrer && window.history.length > 1)) {
        window.history.back()
      } else {
        navigateTo('/', { push: true })
      }
    })
  }

  const syncUrl = (query, filter) => {
    try {
      const url = new URL(window.location.href)
      if (query) url.searchParams.set('q', query)
      else url.searchParams.delete('q')
      if (filter && filter !== 'all') url.searchParams.set('type', filter)
      else url.searchParams.delete('type')
      renderedSearch = url.search
      history.replaceState(history.state, '', url.pathname + url.search)
    } catch (_) {}
  }

  const renderEmpty = message => {
    resultsEl.innerHTML = `<li class="search-empty">${escapeText(message)}</li>`
  }

  const runSearch = async rawQuery => {
    const query = rawQuery.trim()
    clearBtn.classList.toggle('is-visible', query.length > 0)
    syncUrl(query, currentFilter)

    if (!query) {
      statusEl.textContent = ''
      resultsEl.innerHTML = ''
      return
    }

    const seq = ++lastSearchSeq
    statusEl.textContent = '搜索中…'

    try {
      const index = await getSearchIndex(modulePath)
      const searchOptions = currentFilter === 'all'
        ? undefined
        : { filters: { collection: [currentFilter] } }
      const response = await index.search(query, searchOptions)
      if (seq !== lastSearchSeq) return

      const rawHits = response?.results || []
      const loaded = await Promise.all(rawHits.slice(0, 30).map(item => item.data()))
      if (seq !== lastSearchSeq) return

      const filtered = currentFilter === 'all'
        ? loaded
        : loaded.filter(item => item.meta?.collection === currentFilter)

      statusEl.innerHTML = `<span class="search-status__count">${filtered.length}</span>篇匹配`

      if (!filtered.length) {
        renderEmpty(`未找到与「${query}」相关的内容。`)
        return
      }

      resultsEl.innerHTML = filtered.map(item => {
        const title = escapeText(item.meta?.title || '无标题')
        const collection = escapeText(item.meta?.collection || '')
        const date = escapeText(item.meta?.date || '')
        const sections = Array.isArray(item.sub_results) && item.sub_results.length
          ? item.sub_results.slice(0, 5)
          : [{ title: '文章开头', url: item.url, excerpt: item.excerpt || '' }]

        const sectionsHtml = sections.map(sec => {
          const href = escapeText(normalizeUrl(sec.url || item.url, baseUrl))
          const secTitle = escapeText(sec.title || '文章开头')
          const excerpt = sec.excerpt || ''
          return `<li><a href="${href}" class="search-section-link" data-search-query="${escapeText(query)}"><span class="search-section-link__title">${secTitle}</span><span class="search-section-link__excerpt">${excerpt}</span></a></li>`
        }).join('')

        return `
          <li class="search-card">
            <div class="search-card__head">
              <h2 class="search-card__title">${title}</h2>
              <div class="search-card__meta">
                ${collection ? `<span class="label-tag">${collection}</span>` : ''}
                ${date ? `<time datetime="${date}">${date}</time>` : ''}
              </div>
            </div>
            <ul class="search-sections">${sectionsHtml}</ul>
          </li>`
      }).join('')
    } catch (error) {
      if (seq !== lastSearchSeq) return
      statusEl.textContent = '索引加载失败'
      renderEmpty('无法加载 Pagefind 搜索索引，请确认已通过构建或预览脚本启动站点。')
      console.warn('[minimalist-flat] Search failed:', error)
    }
  }

  input.addEventListener('input', () => {
    clearTimeout(timer)
    timer = setTimeout(() => runSearch(input.value), 160)
  })

  clearBtn.addEventListener('click', () => {
    input.value = ''
    input.focus()
    runSearch('')
  })

  filterBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      currentFilter = btn.dataset.filter || 'all'
      filterBtns.forEach(b => b.classList.toggle('is-active', b === btn))
      runSearch(input.value)
    })
  })

  const params = new URLSearchParams(window.location.search)
  const initialType = params.get('type')
  if (initialType === 'Note' || initialType === 'Blog') {
    currentFilter = initialType
    filterBtns.forEach(b => b.classList.toggle('is-active', b.dataset.filter === currentFilter))
  }

  const initialQuery = params.get('q') || ''
  if (initialQuery) {
    input.value = initialQuery
    runSearch(initialQuery)
  } else {
    input.focus()
  }
}

/* ---------------- Page Init Lifecycle ---------------- */
function initPage() {
  updateActiveNav()
  const main = document.getElementById('main-content')
  if (!main) return

  bindSmoothDetails(main)
  const article = document.getElementById('article-body')
  if (article) {
    enhanceCodeBlocks(article)
    enhanceTables(article)
    enhanceImages(article)
    renderMermaidBoxes(article)
  }
  initReadingProgress()
  initTocSpy()
  initSearchPage()
  if (typeof quickSearchSyncForPage === 'function') {
    quickSearchSyncForPage()
  }
  mountGiscus()

  try {
    const rawPending = sessionStorage.getItem(PENDING_HIGHLIGHT_KEY)
    if (rawPending) {
      sessionStorage.removeItem(PENDING_HIGHLIGHT_KEY)
      const pending = JSON.parse(rawPending)
      if (
        pending?.query &&
        Date.now() - Number(pending.ts || 0) < 15000 &&
        pending.path === canonicalPathname(window.location.pathname)
      ) {
        applyCrossPageSearchHighlight(window.location.hash, pending.query)
      }
    }
  } catch (_) {}
}

/* ---------------- Lightweight PJAX Router + Prefetch ---------------- */
function isInternalNavigable(anchor) {
  if (!anchor || anchor.tagName !== 'A') return false
  if (anchor.hasAttribute('download') || anchor.getAttribute('target') === '_blank') return false
  const href = anchor.getAttribute('href')
  if (!href || href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:') || href.startsWith('javascript:')) {
    return false
  }
  let url
  try {
    url = new URL(anchor.href, window.location.href)
  } catch (_) {
    return false
  }
  if (url.origin !== window.location.origin) return false
  if (/\.(png|jpe?g|gif|webp|svg|pdf|zip|json|xml|txt)$/i.test(url.pathname)) return false
  return true
}

function fetchPageHtml(url) {
  const key = url.split('#')[0]
  if (pageCache.has(key)) return pageCache.get(key)
  const promise = fetch(key, { credentials: 'same-origin' })
    .then(res => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return res.text()
    })
    .catch(err => {
      pageCache.delete(key)
      throw err
    })
  pageCache.set(key, promise)
  if (pageCache.size > 40) {
    const firstKey = pageCache.keys().next().value
    pageCache.delete(firstKey)
  }
  return promise
}

async function navigateTo(targetUrl, options = {}) {
  const { push = true, scrollTop = null, searchQuery = '' } = options
  let url
  try {
    url = new URL(targetUrl, window.location.href)
  } catch (_) {
    window.location.href = targetUrl
    return
  }

  closeQuickSearch({ immediate: true, clear: url.pathname.startsWith('/search/') })
  closeMobileDrawer()
  closeLightbox()
  clearActiveSearchHighlights()

  const targetPath = canonicalPathname(url.pathname)
  const currentRenderedPath = renderedPath || canonicalPathname(window.location.pathname)

  // Same-document navigation (hash jump or back from hash to top/saved scroll)
  if (targetPath === currentRenderedPath && url.search === renderedSearch) {
    if (url.hash) {
      const hashId = decodeURIComponent(url.hash.slice(1))
      const target = document.getElementById(hashId)
      if (target) {
        jumpToElementInPage(target, hashId, push, searchQuery)
      }
      return
    }
    if (push && searchQuery) {
      applyCrossPageSearchHighlight('', searchQuery)
      return
    }
    if (!push) {
      window.scrollTo({ top: typeof scrollTop === 'number' ? scrollTop : 0, behavior: 'auto' })
      return
    }
  }

  if (activeRouteController) activeRouteController.abort()
  const controller = new AbortController()
  activeRouteController = controller

  const root = document.documentElement
  root.classList.remove('is-route-complete')
  root.classList.add('is-route-loading')

  try {
    const html = await fetchPageHtml(url.href)
    if (controller.signal.aborted) return

    const parser = new DOMParser()
    const doc = parser.parseFromString(html, 'text/html')
    const incomingMain = doc.getElementById('main-content')
    const currentMain = document.getElementById('main-content')
    if (!incomingMain || !currentMain) {
      window.location.href = url.href
      return
    }

    const swap = () => {
      if (push) {
        history.replaceState({ ...(history.state || {}), scrollTop: window.scrollY }, '')
        history.pushState({ scrollTop: 0, canGoBack: true }, '', url.href)
      }
      document.title = doc.title || document.title
      currentMain.replaceWith(incomingMain)
      renderedPath = targetPath
      renderedSearch = url.search
      initPage()

      const didHighlightJump = Boolean(searchQuery) && applyCrossPageSearchHighlight(url.hash, searchQuery)
      if (!didHighlightJump) {
        if (url.hash) {
          const anchor = document.getElementById(decodeURIComponent(url.hash.slice(1)))
          if (anchor) {
            anchor.scrollIntoView({ behavior: 'auto' })
          } else {
            window.scrollTo(0, 0)
          }
        } else if (typeof scrollTop === 'number') {
          window.scrollTo(0, scrollTop)
        } else {
          window.scrollTo(0, 0)
        }
      }

      if (!reducedMotion.matches && typeof incomingMain.animate === 'function') {
        incomingMain.animate(
          [
            { opacity: 0, transform: 'translate3d(0, 8px, 0)' },
            { opacity: 1, transform: 'translate3d(0, 0, 0)' }
          ],
          { duration: 220, easing: 'cubic-bezier(0.2, 0, 0, 1)' }
        )
      }
    }

    if (!reducedMotion.matches && typeof currentMain.animate === 'function') {
      const fadeOut = currentMain.animate(
        [
          { opacity: 1 },
          { opacity: 0 }
        ],
        { duration: 100, easing: 'linear' }
      )
      await fadeOut.finished.catch(() => {})
      if (controller.signal.aborted) return
    }

    swap()
  } catch (error) {
    if (!controller.signal.aborted) {
      if (searchQuery) {
        try {
          sessionStorage.setItem(PENDING_HIGHLIGHT_KEY, JSON.stringify({
            path: canonicalPathname(url.pathname),
            query: searchQuery,
            ts: Date.now()
          }))
        } catch (_) {}
      }
      window.location.href = url.href
    }
  } finally {
    if (activeRouteController === controller) {
      root.classList.remove('is-route-loading')
      root.classList.add('is-route-complete')
      window.setTimeout(() => root.classList.remove('is-route-complete'), 320)
    }
  }
}

function initRouter() {
  document.addEventListener('click', event => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return
    }
    const anchor = event.target.closest('a')
    if (!isInternalNavigable(anchor)) return
    event.preventDefault()
    navigateTo(anchor.href, { push: true, searchQuery: anchor.dataset.searchQuery || '' })
  })

  document.addEventListener('pointerenter', event => {
    const anchor = event.target?.closest?.('a')
    if (!isInternalNavigable(anchor)) return
    const key = anchor.href.split('#')[0]
    if (key === window.location.href.split('#')[0]) return
    fetchPageHtml(key).catch(() => {})
  }, { capture: true, passive: true })

  window.addEventListener('popstate', event => {
    const savedTop = typeof event.state?.scrollTop === 'number' ? event.state.scrollTop : 0
    navigateTo(window.location.href, { push: false, scrollTop: savedTop })
  })
}

/* ---------------- Boot ---------------- */
window.addEventListener('site:themechange', event => {
  const nextTheme = event.detail?.theme || getTheme()
  syncGiscusTheme(nextTheme)
  renderMermaidBoxes(document)
})

renderedPath = canonicalPathname(window.location.pathname)
renderedSearch = window.location.search
initHeaderControls()
initQuickSearch()
initLightboxControls()
initRouter()
initPage()
