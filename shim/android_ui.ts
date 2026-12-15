/**
 * Touch and small-screen adjustments that don't change what Desktop looks like
 * on a tablet, but make it comfortable on a phone.
 */
import { getNativeEnv } from './bridge'

const env = getNativeEnv()
const root = document.documentElement
root.classList.add('ghd-android')
root.classList.add(env.isTablet ? 'ghd-tablet' : 'ghd-phone')

// Desktop's layout needs roughly 700 CSS px of width. Narrower than that, the page switches to the
// one-pane-at-a-time phone layout.
const MIN_WIDTH = 720
function applyViewport() {
  // Zoom (pinch and View > Zoom) scales the viewport itself. The built-in editor always shows at 100%.
  const z = root.classList.contains('flump-editor-open') ? 1 : Number((window as any).__flumpZoom) || 1
  // While zoomed the window's own width follows the zoom, so use the screen's width then
  const deviceWidth = z === 1 ? Math.min(screen.width, window.outerWidth || screen.width) : screen.width
  let meta = document.querySelector('meta[name=viewport]') as HTMLMetaElement | null
  if (!meta) {
    meta = document.createElement('meta')
    meta.name = 'viewport'
    document.head.appendChild(meta)
  }
  // A narrow screen (a phone held upright) gets its own layout at normal size, see phone_layout.ts
  // and the ghd-narrow rules in android.css. Nothing is shrunk, zoomed or dragged around.
  root.classList.toggle('ghd-narrow', deviceWidth < MIN_WIDTH)
  // zoomed in, the page is laid out narrower (width / zoom) so that it still fits the screen
  const width = z === 1 ? 'device-width' : String(Math.round(screen.width / z))
  meta.content = `width=${width}, initial-scale=${z}, minimum-scale=${z}, maximum-scale=${z}, user-scalable=no`
}
applyViewport()
window.addEventListener('resize', applyViewport)
window.addEventListener('orientationchange', applyViewport)
window.addEventListener('flump-viewport', applyViewport)

// Long-press should open the same context menus as a right click.
document.addEventListener('DOMContentLoaded', () => {
  document.body.classList.add('ghd-android-body')
})

// About dialog: Desktop's Beta Channel and Copilot links don't belong in this app, and the
// "Check for Updates" button sits right on the text above it.
function tidyAbout() {
  const about = document.getElementById('about')
  if (!about) {
    return
  }
  const hideBlock = (link: Element) => {
    let el: HTMLElement = link as HTMLElement
    const full = (el.textContent ?? '').trim()
    while (el.parentElement && el.parentElement !== about) {
      const next = el.parentElement
      // climb while the parent holds nothing but this block (not other links or text)
      if (next.querySelectorAll('a').length > 1 || next.querySelector('button')) {
        break
      }
      el = next
      if ((el.textContent ?? '').trim().length > full.length + 80) {
        break
      }
    }
    el.style.display = 'none'
  }
  about.querySelectorAll('a').forEach(a => {
    const t = a.textContent ?? ''
    if (/Beta Channel/i.test(t) || /Copilot/i.test(t)) {
      hideBlock(a)
    }
  })
  about.querySelectorAll('button').forEach(b => {
    if (/Check for Updates/i.test(b.textContent ?? '')) {
      b.style.marginTop = '14px'
      b.style.marginBottom = '0px'
    }
  })
}
new MutationObserver(tidyAbout).observe(document.documentElement, { childList: true, subtree: true })

// Preferences: no Copilot tab. (Hidden rather than removed, because the tabs are found by position.)
function hideCopilotTab() {
  document.querySelectorAll<HTMLElement>('#preferences [role="tab"]').forEach(tab => {
    if ((tab.textContent ?? '').trim() === 'Copilot') {
      tab.style.display = 'none'
    }
  })
}
new MutationObserver(hideCopilotTab).observe(document.documentElement, { childList: true, subtree: true })

import './phone_layout'
