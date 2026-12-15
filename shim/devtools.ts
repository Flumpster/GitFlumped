/**
 * "Toggle Developer Tools" on Android: a WebView has no DevTools window, so this runs Chrome's own
 * DevTools screen (the same front end as Chrome and Desktop on Windows) inside the app. It talks to
 * the page through chobitsu, which speaks the Chrome DevTools Protocol from inside the page. On a
 * wide screen the panel is docked on the right with the app squeezed into the left half, like
 * Desktop. On a phone it slides up from the bottom.
 */
import chobitsu from 'chobitsu'
import { connectFolders } from './devtools_fs'

let box: HTMLDivElement | null = null
let frame: HTMLIFrameElement | null = null
let zoomWatcher: MutationObserver | null = null
let onWindowMessage: ((e: MessageEvent) => void) | null = null
let menuTimer = 0
let onResize: (() => void) | null = null
let hookTimer: number | undefined

// Everything the page logs is kept (even while the panel is closed) and replayed whenever the panel
// opens, like the Console in Chrome. chobitsu itself only holds messages back until the first open.
const MAX_HISTORY = 2000
const history: string[] = []
let live: ((message: string) => void) | null = null
const isConsoleEvent = (m: string) => {
  const head = m.slice(0, 80)
  return head.includes('"method":"Runtime.consoleAPICalled"') || head.includes('"method":"Runtime.exceptionThrown"')
}
/**
 * Errors from commands typed into the Console come back with chobitsu's own wrapper frames in the
 * stack. Keep only the frames from the typed code, so it reads like Chrome: "at <anonymous>:1:1".
 */
function tidyEvalError(message: string): string {
  if (!message.includes('"exceptionDetails"')) {
    return message
  }
  try {
    const data = JSON.parse(message)
    const fix = (obj: any) => {
      const d: string | undefined = obj?.description
      if (typeof d !== 'string') {
        return
      }
      const lines = d.split('\n')
      const at = lines.findIndex(l => l.includes('eval at '))
      if (at < 0) {
        return
      }
      const m = /<anonymous>:(\d+):(\d+)\)?$/.exec(lines[at])
      const col = m ? Math.max(1, parseInt(m[2], 10) - 14) : 1
      obj.description = [...lines.slice(0, at), `    at <anonymous>:1:${col}`].join('\n')
    }
    fix(data.result?.exceptionDetails?.exception)
    fix(data.result?.result)
    return JSON.stringify(data)
  } catch {
    return message
  }
}

chobitsu.setOnMessage((message: string) => {
  if (isConsoleEvent(message)) {
    history.push(message)
    if (history.length > MAX_HISTORY) {
      history.shift()
    }
    live?.(message)
  } else {
    frame?.contentWindow?.postMessage(tidyEvalError(message), location.origin)
  }
})
// turn the Runtime domain on right away so nothing is held back before the first open
chobitsu.sendRawMessage(JSON.stringify({ id: -1, method: 'Runtime.enable' }))

/** The panel follows the app's theme: Chrome's dark DevTools in dark mode, the light one otherwise. */
const isDark = () => document.body.classList.contains('theme-dark')
const colors = () =>
  isDark()
    ? { page: '#202124', bar: '#3c3c3c', grip: '#5f6368', line: '#3c4043', text: '#bdc1c6' }
    : { page: '#ffffff', bar: '#f1f3f4', grip: '#9aa0a6', line: '#dadce0', text: '#5f6368' }

const currentZoom = () => parseFloat((document.documentElement.style as any).zoom || '1') || 1

const SIZE_KEY = 'flumpdevtoolssize'
const MIN_WIDE = 280
const MIN_TALL = 160
const GRIP = 20
const HIT_OUT = 28
// the same kind of invisible touch area on the inner side too, over the edge of the DevTools page
const HIT_IN = 28
const CLOSE_W = 40
let size: { w?: number; h?: number } = {}
try {
  size = JSON.parse(localStorage.getItem(SIZE_KEY) || '{}') || {}
} catch {
  size = {}
}
let panelW = 0
let panelH = 0
let handle: HTMLDivElement | null = null

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

/** Sizes the panel in real pixels, whatever zoom the app is at. */
function layout() {
  if (!box) {
    return
  }
  const z = currentZoom()
  const w = window.innerWidth
  const h = window.innerHeight
  const wide = w >= 900
  const s = box.style
  s.zoom = String(1 / z)
  s.flexDirection = wide ? 'row' : 'column'
  if (handle) {
    const hs = handle.style
    hs.width = wide ? `${GRIP}px` : '100%'
    hs.height = wide ? '100%' : `${GRIP}px`
    hs.cursor = wide ? 'ew-resize' : 'ns-resize'
    hs.borderRight = wide ? `1px solid ${colors().line}` : '0'
    hs.borderBottom = wide ? '0' : `1px solid ${colors().line}`
    const grip = handle.firstElementChild as HTMLElement | null
    if (grip) {
      grip.style.width = wide ? '5px' : '48px'
      grip.style.height = wide ? '48px' : '5px'
    }
    // invisible extra touch area just outside the panel, so the edge is easy to catch
    const hit = handle.lastElementChild as HTMLElement | null
    if (hit && hit !== grip) {
      hit.style.left = wide ? `-${HIT_OUT}px` : '0'
      hit.style.top = wide ? '0' : `-${HIT_OUT}px`
      hit.style.width = wide ? `${HIT_OUT + GRIP + HIT_IN}px` : '100%'
      hit.style.height = wide ? '100%' : `${HIT_OUT + GRIP + HIT_IN}px`
    }
  }
  if (wide) {
    panelW = clamp(size.w ?? Math.round((w * 3) / 4), MIN_WIDE, w - 40)
    s.top = '0'
    s.right = '0'
    s.bottom = 'auto'
    s.left = 'auto'
    s.width = `${panelW}px`
    s.height = `${h}px`
  } else {
    panelH = clamp(size.h ?? Math.round(h * 0.6), MIN_TALL, h - 120)
    s.top = 'auto'
    s.right = '0'
    s.left = '0'
    s.bottom = '0'
    s.width = `${w}px`
    s.height = `${panelH}px`
  }
}

/** The grab strip on the left (or top on a phone) that resizes the panel by dragging. */
function makeHandle(): HTMLDivElement {
  const el = document.createElement('div')
  Object.assign(el.style, {
    flex: 'none',
    background: colors().bar,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    touchAction: 'none',
    boxSizing: 'border-box',
  })
  el.title = 'Drag to resize'
  const grip = document.createElement('div')
  Object.assign(grip.style, { background: colors().grip, borderRadius: '2px', pointerEvents: 'none' })
  el.appendChild(grip)
  el.style.position = 'relative'
  const hit = document.createElement('div')
  hit.style.position = 'absolute'
  hit.style.touchAction = 'none'
  el.appendChild(hit)

  let start: { x: number; y: number; w: number; h: number } | null = null
  el.addEventListener('pointerdown', e => {
    el.setPointerCapture(e.pointerId)
    start = { x: e.screenX, y: e.screenY, w: panelW, h: panelH }
    if (frame) {
      frame.style.pointerEvents = 'none'
    }
    e.preventDefault()
  })
  el.addEventListener('pointermove', e => {
    if (!start) {
      return
    }
    if (window.innerWidth >= 900) {
      size.w = start.w + (start.x - e.screenX)
    } else {
      size.h = start.h + (start.y - e.screenY)
    }
    layout()
  })
  const stop = () => {
    if (!start) {
      return
    }
    start = null
    if (frame) {
      frame.style.pointerEvents = ''
    }
    try {
      localStorage.setItem(SIZE_KEY, JSON.stringify(size))
    } catch {
      // not remembered, that's all
    }
  }
  el.addEventListener('pointerup', stop)
  el.addEventListener('pointercancel', stop)
  return el
}

/**
 * Our own close button sits in the top right corner, so move DevTools' toolbar (with its three dots
 * menu) left by the button's width. The toolbar lives in the DevTools page, so look for it for a while.
 */
function reserveCloseSpace(target: HTMLIFrameElement) {
  let tries = 0
  let shown = false
  // keep the DevTools page invisible until its toolbar has been moved, so nothing visibly jumps
  const show = () => {
    if (!shown && target === frame) {
      shown = true
      window.setTimeout(() => {
        if (target === frame) {
          target.style.opacity = '1'
        }
      }, 60)
    }
  }
  const timer = window.setInterval(() => {
    const host = findToolbarHost(target.contentDocument)
    if (host) {
      ;(host as HTMLElement).style.marginRight = `${CLOSE_W}px`
      show()
    }
    // never leave it hidden for long, even if the toolbar can't be found
    if (tries > 24) {
      show()
    }
    if ((host && tries > 60) || ++tries > 240 || target !== frame) {
      window.clearInterval(timer)
    }
  }, 50)
}

function findToolbarHost(root: Document | ShadowRoot | null): Element | null {
  if (!root) {
    return null
  }
  for (const el of Array.from(root.querySelectorAll('*'))) {
    if (el.getAttribute('aria-label') === 'Customize and control DevTools') {
      const host = (el.getRootNode() as ShadowRoot).host
      if (host) {
        return host
      }
    }
    if (el.shadowRoot) {
      const found = findToolbarHost(el.shadowRoot)
      if (found) {
        return found
      }
    }
  }
  return null
}

/** Waits for the DevTools page to create its host object, then connects the folder chooser to it. */
function hookHost(target: HTMLIFrameElement) {
  let tries = 0
  window.clearInterval(hookTimer)
  hookTimer = window.setInterval(() => {
    const host = (target.contentWindow as any)?.InspectorFrontendHost
    if (host?.events) {
      window.clearInterval(hookTimer)
      connectFolders(host)
    } else if (++tries > 300) {
      window.clearInterval(hookTimer)
    }
  }, 50)
}

// Android's Back button closes the panel first when it is open
;(window as any).__flumpDevToolsBack = () => {
  if (box) {
    close()
    return true
  }
  return false
}

/**
 * DevTools puts its dropdown menus (the three dots and its sub menus) flush against the right edge of
 * its page, which clips the menu's border and the space after the shortcuts. Keep them a little inside.
 */
const MENU_GAP = 10
function keepMenusInside(target: HTMLIFrameElement | null) {
  const doc = target?.contentDocument
  const view = target?.contentWindow
  if (!doc || !view || !doc.body) {
    return
  }
  const maxRight = view.innerWidth - MENU_GAP
  for (const host of Array.from(doc.body.children)) {
    const widget = host.shadowRoot?.querySelector('.widget') as HTMLElement | null
    if (!widget || !widget.querySelector('.soft-context-menu')) {
      continue
    }
    const right = widget.getBoundingClientRect().right
    if (right > maxRight) {
      const left = parseFloat(widget.style.left) || 0
      widget.style.left = `${Math.max(0, left - (right - maxRight))}px`
    }
  }
}

function close() {
  window.clearInterval(menuTimer)
  chobitsu.sendRawMessage(JSON.stringify({ id: -2, method: 'Overlay.setShowViewportSizeOnResize', params: { show: false } }))
  window.clearInterval(hookTimer)
  if (onWindowMessage) {
    window.removeEventListener('message', onWindowMessage)
  }
  if (onResize) {
    window.removeEventListener('resize', onResize)
  }
  zoomWatcher?.disconnect()
  live = null
  box?.remove()
  box = null
  handle = null
  frame = null
  onWindowMessage = null
  onResize = null
  zoomWatcher = null
}

export function toggleDevTools() {
  if (box) {
    close()
    return
  }
  try {
    // Chrome's own DevTools theme, matching the app
    localStorage.setItem('uiTheme', isDark() ? '"dark"' : '"default"')
  } catch {
    // fine, it will follow the system
  }

  box = document.createElement('div')
  Object.assign(box.style, {
    position: 'fixed',
    zIndex: '2147483000',
    background: colors().page,
    boxSizing: 'border-box',
    display: 'flex',
  })
  handle = makeHandle()
  box.appendChild(handle)
  frame = document.createElement('iframe')
  Object.assign(frame.style, { flex: '1 1 0', minWidth: '0', minHeight: '0', border: '0', background: colors().page, opacity: '0' })
  box.appendChild(frame)

  const x = document.createElement('button')
  // a bold cross drawn like the other DevTools icons (the gear and the three dots)
  x.innerHTML =
    '<svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M5 5l10 10M15 5L5 15"/></svg>'
  x.title = 'Close'
  x.setAttribute('aria-label', 'Close')
  Object.assign(x.style, {
    position: 'absolute',
    top: window.innerWidth >= 900 ? '0' : `${GRIP}px`,
    right: '0',
    width: `${CLOSE_W}px`,
    height: '27px',
    padding: '0',
    border: '0',
    background: colors().bar,
    color: isDark() ? '#d5d5d5' : '#5f6368',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
  })
  x.onclick = () => close()
  box.appendChild(x)
  document.documentElement.appendChild(box)

  // the DevTools front end and the page talk through postMessage
  const origin = location.origin
  const target = frame
  onWindowMessage = (e: MessageEvent) => {
    if (e.source !== target.contentWindow || typeof e.data !== 'string') {
      return
    }
    // DevTools asks for a little "width x height" box in the top right whenever the window is resized
    // (the keyboard opening does that), and chobitsu never turns it off again. Never turn it on.
    if (e.data.includes('"method":"Overlay.setShowViewportSizeOnResize"')) {
      try {
        const msg = JSON.parse(e.data)
        msg.params = { ...(msg.params || {}), show: false }
        chobitsu.sendRawMessage(JSON.stringify(msg))
        return
      } catch {
        // fall through and send it as it is
      }
    }
    chobitsu.sendRawMessage(e.data)
    // once the Console asks for messages, give it the whole history and then the live ones
    if (e.data.includes('"method":"Runtime.enable"')) {
      for (const m of history) {
        target.contentWindow?.postMessage(m, origin)
      }
      live = m => target.contentWindow?.postMessage(m, origin)
    }
  }
  window.addEventListener('message', onWindowMessage)

  layout()
  onResize = () => layout()
  window.addEventListener('resize', onResize)
  zoomWatcher = new MutationObserver(() => layout())
  zoomWatcher.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] })

  frame.src = `devtools/chii_app.html?embedded=${encodeURIComponent(origin)}`
  hookHost(frame)
  reserveCloseSpace(frame)
  window.clearInterval(menuTimer)
  menuTimer = window.setInterval(() => keepMenusInside(frame), 100)
}
