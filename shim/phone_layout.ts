/**
 * The phone layout (a narrow, upright screen). Desktop's two columns become one pane at a time:
 * the lists first, and tapping an item opens its details full screen with a Back button.
 * The styling is in android.css under html.ghd-narrow.
 */
const root = document.documentElement
const narrow = () => root.classList.contains('ghd-narrow')

function repo() {
  return document.getElementById('repository')
}

function ensureBack() {
  const r = repo()
  if (!r || r.querySelector(':scope > .flump-back')) {
    return
  }
  const bar = document.createElement('div')
  bar.className = 'flump-back'
  bar.textContent = '‹  Back to list'
  r.insertBefore(bar, r.firstChild)
}

function setDetail(on: boolean) {
  const r = repo()
  if (!r) {
    return
  }
  ensureBack()
  r.classList.toggle('flump-detail', on)
}

let queued = false
new MutationObserver(() => {
  if (queued || !narrow()) {
    return
  }
  queued = true
  requestAnimationFrame(() => {
    queued = false
    ensureBack()
  })
}).observe(document.body, { childList: true, subtree: true })

document.addEventListener(
  'click',
  e => {
    if (!narrow()) {
      return
    }
    const t = e.target as HTMLElement | null
    if (!t?.closest) {
      return
    }
    if (t.closest('.flump-back')) {
      setDetail(false)
      return
    }
    // a different repository, branch or menu: start from the list again
    if (t.closest('#desktop-app-toolbar, #app-menu-bar')) {
      setDetail(false)
      return
    }
    // a commit or a changed file in the list: show it full screen
    if (t.closest('#repository-sidebar .list-item') && !t.closest('input, button, a, [role="checkbox"]')) {
      setTimeout(() => setDetail(true), 0)
    }
  },
  true
)

// the Android Back key goes from the details back to the list first
;(window as any).__flumpPhoneBack = () => {
  const r = repo()
  if (narrow() && r?.classList.contains('flump-detail')) {
    setDetail(false)
    return true
  }
  return false
}
