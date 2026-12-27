/**
 * In-app updates, the same way as the PS5 Web UI Finder app: look at the newest release of this
 * project on GitHub, download the APK inside the app (progress bar), check it against the release's
 * SHA-256 file and let Android install it over the top. No web page involved.
 * The repository is private, so GitHub is asked with the signed-in account's token.
 */
import { call } from './bridge'
import { el, showLayer, showLogsOverlay } from './overlays'

declare const __ANDROID_REPO__: string

type Release = {
  tag: string
  version: string
  assets: Array<{ name: string; url: string }>
}

const verParts = (v: string) => {
  const m = String(v).trim().replace(/^v/i, '').match(/^(\d+)\.(\d+)(?:\.(\d+))?/)
  return m ? [+m[1], +m[2], +(m[3] || 0)] : null
}

function isNewer(a: string, b: string) {
  const x = verParts(a)
  const y = verParts(b)
  if (!x || !y) {
    return false
  }
  for (let i = 0; i < 3; i++) {
    if (x[i] !== y[i]) {
      return x[i] > y[i]
    }
  }
  return false
}

/** The access token of the account signed in to github.com, if any. */
async function getToken(): Promise<string> {
  try {
    const list = await call<Array<{ account: string; password: string }>>(
      'secure.list',
      'GitHub - https://api.github.com'
    )
    const v = list[0]?.password ?? ''
    const prefix = 'github-desktop-oauth:'
    if (v.startsWith(prefix)) {
      return JSON.parse(v.slice(prefix.length))?.credential?.accessToken ?? ''
    }
    return v
  } catch (_) {
    return ''
  }
}

// the newest release, or with test set the newest test build, which keeps its version in its title
async function fetchLatest(token: string, test = false): Promise<Release | { none: true }> {
  const headers: Record<string, string> = { Accept: 'application/vnd.github+json' }
  if (token) {
    headers.Authorization = `Bearer ${token}`
  }
  const r = await fetch(`https://api.github.com/repos/${__ANDROID_REPO__}/releases/${test ? 'tags/latest-test' : 'latest'}`, {
    headers,
    cache: 'no-store',
  })
  if (r.status === 404) {
    return { none: true }
  }
  if (!r.ok) {
    throw new Error(`http ${r.status}`)
  }
  const j = await r.json()
  const tag = String((test ? j.name : j.tag_name) || '')
  if (!verParts(tag)) {
    throw new Error('bad tag')
  }
  const assets = (Array.isArray(j.assets) ? j.assets : []).map((a: any) => ({
    name: String(a.name || ''),
    // the API address works for private repositories too (with the token)
    url: String(a.url || ''),
  }))
  return { tag, version: tag.replace(/^v/i, ''), assets }
}

// a test build counts as newer than the release it is numbered from, and by its test number after that
const testNo = (v: string) => +((String(v).match(/-test\.(\d+)/) || [])[1] || 0)
const isNewerTest = (a: string, b: string) => isNewer(a, b) || (!isNewer(b, a) && testNo(a) > testNo(b))

const hasApk = (rel: Release) => rel.assets.some(a => /\.apk$/i.test(a.name))
// a release numbered above the test goes straight on, so there is one install and not two
const releaseWins = (rel: Release | { none: true }, test: Release) =>
  !('none' in rel) && hasApk(rel) && isNewer(rel.version, test.version)

const DEV = 'flumpdev'
function devOn() {
  try {
    return localStorage.getItem(DEV) === '1'
  } catch (_) {
    return false
  }
}
function devSet(on: boolean) {
  try {
    localStorage.setItem(DEV, on ? '1' : '')
  } catch (_) {}
  void call('dev.set', on).catch(() => {})
}
// the app behind the page keeps its own note of it, for the tools that run there
if (devOn()) {
  void call('dev.set', true).catch(() => {})
}

async function newerTest(token: string, current: string): Promise<Release | null> {
  try {
    const t = await fetchLatest(token, true)
    return !('none' in t) && isNewerTest(t.version, current) && t.assets.some(a => /\.apk$/i.test(a.name)) ? t : null
  } catch (_) {
    return null
  }
}

// --------------------------------- the dialog --------------------------------

type View = {
  title: string
  text: string
  pct?: number | null // null: no bar, <0: unknown length
  ok?: string
  no?: string
  onOk?: () => void
  onNo?: () => void
}

let current: HTMLElement | null = null
// the text line and bar of the dialog on screen, so progress can change them in place
let live: { title: HTMLElement; text: HTMLElement; fill: HTMLElement | null; key: string } | null = null

function view(o: View) {
  current?.remove()
  live = null
  const backdrop = el('dialog', 'ghd-android-backdrop')
  const box = el('div', 'ghd-android-dialog')
  const titleEl = el('h2', 'ghd-android-dialog-title', o.title)
  box.appendChild(titleEl)
  const textEl = el('p', 'ghd-android-dialog-detail', o.text)
  box.appendChild(textEl)
  let fill: HTMLElement | null = null
  if (o.pct !== undefined && o.pct !== null) {
    const bar = el('div', 'ghd-android-progress')
    fill = el('div', o.pct < 0 ? 'indeterminate' : '')
    if (o.pct >= 0) {
      fill.style.width = `${Math.min(100, o.pct)}%`
    }
    bar.appendChild(fill)
    box.appendChild(bar)
  }
  const row = el('div', 'ghd-android-dialog-buttons')
  const add = (label: string | undefined, fn: (() => void) | undefined, primary: boolean) => {
    if (!label) {
      return
    }
    const b = el('button', 'ghd-android-btn', label)
    if (primary) {
      b.classList.add('primary')
    }
    b.onclick = () => fn?.()
    row.appendChild(b)
  }
  add(o.no, o.onNo, false)
  add(o.ok, o.onOk, true)
  box.appendChild(row)
  backdrop.appendChild(box)
  // not while there is a progress bar: there the button stops the download
  showLayer(backdrop, o.onNo && (o.pct === undefined || o.pct === null) ? o.onNo : undefined)
  current = backdrop
  live = { title: titleEl, text: textEl, fill, key: `${o.ok ?? ''}|${o.no ?? ''}` }
}

/** Download progress: changes the text and the bar of the dialog already on screen, so the bar glides instead of being redrawn. */
function progressView(o: View) {
  if (
    current &&
    current.isConnected &&
    live &&
    live.fill &&
    live.key === `${o.ok ?? ''}|${o.no ?? ''}` &&
    o.pct !== undefined &&
    o.pct !== null
  ) {
    live.title.textContent = o.title
    live.text.textContent = o.text
    if (o.pct < 0) {
      live.fill.classList.add('indeterminate')
      live.fill.style.width = ''
    } else {
      live.fill.classList.remove('indeterminate')
      live.fill.style.width = `${Math.min(100, o.pct)}%`
    }
    return
  }
  view(o)
}

function hide() {
  current?.remove()
  current = null
}

function info(title: string, text: string) {
  view({ title, text, no: 'OK', onNo: hide })
}

function ask(title: string, text: string, yes: string, no: string): Promise<boolean> {
  return new Promise(resolve => {
    view({
      title,
      text,
      ok: yes,
      no,
      onOk: () => {
        hide()
        resolve(true)
      },
      onNo: () => {
        hide()
        resolve(false)
      },
    })
  })
}

// ------------------------------- download + install ----------------------------

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
const mb = (n: number) => `${(n / 1048576).toFixed(1)} MB`
const status = () => call<any>('update.status')

async function runUpdate(rel: Release, token: string) {
  const file = rel.assets.find(a => /\.apk$/i.test(a.name))
  const sums = rel.assets.find(a => a.name.toLowerCase() === 'sha256sums-android.txt')
  if (!file) {
    info('Update', `The Android file for version ${rel.version} isn’t on the release yet. Try again in a few minutes.`)
    return
  }
  const fail = (msg: string) =>
    view({ title: 'Update failed', text: msg, ok: 'Try again', no: 'Close', onOk: start, onNo: hide })
  const ready = () =>
    view({
      title: 'Ready to install',
      text: `Version ${rel.version} has been downloaded and checked.`,
      ok: 'Install now',
      no: 'Later',
      onOk: install,
      onNo: hide,
    })

  // One bar for the whole update, from nothing to full: the download takes the first part, then checking and
  // installing carry on from where it stopped. It never goes back and never turns into a scanning bar.
  let shown = 0
  const go = (o: View, pct: number) => {
    shown = Math.max(shown, Math.min(100, pct))
    progressView({ ...o, pct: shown })
  }

  async function start() {
    // The "GitFlumped was updated, tap to open it" notification only shows if notifications are allowed,
    // so Android 13 and up are asked once, while the download runs.
    void call<string>('app.notificationsPermission')
      .then(p => (p === 'default' ? call('app.requestNotifications') : null))
      .catch(() => {})
    if (!sums) {
      fail(
        `Version ${rel.version} was published without its fingerprint file (SHA256SUMS-android.txt). GitFlumped uses that file to check the download is genuine, so it won’t install this version. Nothing was downloaded. Re-run the release build on GitHub so the file is attached, then try again.`
      )
      return
    }
    const cancel = () => {
      call('update.cancel').catch(() => {})
    }
    shown = 0
    go({ title: 'Downloading update', text: 'Starting…', no: 'Cancel', onNo: cancel }, 0)
    try {
      await call('update.start', file!.url, sums.url, token)
    } catch (e: any) {
      fail(String(e?.message ?? e))
      return
    }
    for (;;) {
      await sleep(250)
      let s: any
      try {
        s = await status()
      } catch (_) {
        fail('The update stopped unexpectedly.')
        return
      }
      if (s.phase === 'downloading') {
        go(
          {
            title: 'Downloading update',
            text: s.total ? `${mb(s.received)} of ${mb(s.total)}` : mb(s.received),
            no: 'Cancel',
            onNo: cancel,
          },
          // the download is the first 88 percent (with no known size it still moves smoothly)
          s.total ? (s.received / s.total) * 88 : 88 * (1 - Math.exp(-s.received / 2e7))
        )
      } else if (s.phase === 'done') {
        go({ title: 'Installing update', text: 'Checked. Handing it to Android…', no: 'Close', onNo: hide }, 90)
        install() // the download passed its check, so go straight to installing
        return
      } else if (s.phase === 'idle') {
        hide() // cancelled
        return
      } else {
        fail(s.error || 'The download didn’t work.')
        return
      }
    }
  }

  async function install() {
    let r: string
    try {
      r = String(await call('update.install'))
    } catch (e) {
      r = `error:${e}`
    }
    if (r === 'permission') {
      view({
        title: 'One more step',
        text: 'Android needs your OK first. Switch on “Allow from this source” in the screen that opened, then come back and tap Install now.',
        ok: 'Install now',
        no: 'Close',
        onOk: install,
        onNo: hide,
      })
    } else if (r.startsWith('error')) {
      fail(r.slice(6) || 'The update couldn’t be installed.')
    } else if (r === 'none') {
      ready()
    } else {
      go({ title: 'Installing update', text: 'Waiting for Android…', no: 'Close', onNo: hide }, 92)
      for (let i = 0; i < 2400; i++) {
        // up to 10 minutes; Android replaces (and restarts) the app when the install finishes
        await sleep(250)
        let s: any
        try {
          s = await status()
        } catch (_) {
          return
        }
        if (s.phase === 'prompt') {
          go({ title: 'Installing update', text: 'Follow the Android screen to finish installing.', no: 'Close', onNo: hide }, shown)
        } else if (s.phase === 'done') {
          ready() // the install screen was cancelled
          return
        } else if (s.phase === 'error') {
          fail(s.error || 'Android couldn’t install the update.')
          return
        } else if (s.phase === 'installed') {
          go({ title: 'Updated', text: 'The new version is installed.', no: 'Close', onNo: hide }, 100)
          return
        } else {
          go({ title: 'Installing update', text: 'Waiting for Android…', no: 'Close', onNo: hide }, shown + 0.15) // creeps on slowly
        }
      }
    }
  }

  start()
}

// ------------------------------- the About dialog ------------------------------

// what About says under Check for Updates, with one Update button when there is something newer
let aboutMsg = 'Checks GitHub for newer versions.'
let aboutRel: Release | null = null
let aboutToken = ''
let aboutBusy = false

const aboutOpen = () => !!document.querySelector('#about .flump-repo-link')

function paintAbout() {
  const link = document.querySelector('#about .flump-repo-link')
  if (!link) {
    return
  }
  let box = link.querySelector<HTMLElement>('.flump-upd')
  const fresh = !box
  if (!box) {
    box = el('span', 'flump-upd')
    const get = el('button', 'ghd-android-btn primary', 'Update')
    get.setAttribute('type', 'button')
    get.onclick = () => {
      if (aboutRel) {
        void runUpdate(aboutRel, aboutToken)
      }
    }
    box.append(el('span', 'flump-upd-msg'), get)
    link.prepend(box)
  }
  // only real changes are written, the dialog is watched and would otherwise repaint for ever
  const msg = box.firstElementChild as HTMLElement
  const get = box.lastElementChild as HTMLElement
  if (msg.textContent !== aboutMsg) {
    msg.textContent = aboutMsg
  }
  const show = aboutRel ? '' : 'none'
  if (get.style.display !== show) {
    get.style.display = show
  }
  // a quick check as soon as About opens
  if (fresh) {
    void aboutCheck()
  }
}

async function aboutCheck() {
  if (aboutBusy) {
    return
  }
  aboutBusy = true
  aboutRel = null
  aboutMsg = 'Checking…'
  paintAbout()
  try {
    const current = await call<string>('app.version')
    aboutToken = await getToken()
    let test = devOn() ? await newerTest(aboutToken, current) : null
    let full: Release | { none: true } | null = null
    if (test) {
      try {
        full = await fetchLatest(aboutToken)
      } catch (_) {}
      if (full && releaseWins(full, test)) {
        test = null
      }
    }
    const rel = test ?? full ?? (await fetchLatest(aboutToken))
    if ('none' in rel) {
      aboutMsg = aboutToken
        ? 'No release has been published yet.'
        : 'No release found. Sign in to GitHub in this app so the project’s releases can be seen.'
    } else if (!test && !isNewer(rel.version, current)) {
      const at = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      aboutMsg = `You’re up to date. Last checked today at ${at}.`
    } else if (!hasApk(rel)) {
      aboutMsg = `Version ${rel.version} is being built. Try again in a few minutes.`
    } else {
      aboutRel = rel
      aboutMsg = `Version ${rel.version} is available.`
    }
  } catch (_) {
    aboutMsg = 'Couldn’t reach GitHub. Check your internet connection and try again.'
  } finally {
    aboutBusy = false
    paintAbout()
  }
}

// ---------------------------------- the check ----------------------------------

const LATER = 'flumpupdlater'
let busy = false

async function check(inBackground: boolean): Promise<boolean> {
  if (busy) {
    return true
  }
  busy = true
  try {
    const current = await call<string>('app.version')
    const token = await getToken()
    let rel: Release | { none: true }
    // a test build never offers a release by itself, the About page still checks on request
    if (inBackground && !devOn() && /-test/i.test(current)) {
      return true
    }
    let test = devOn() ? await newerTest(token, current) : null
    if (test) {
      try {
        if (releaseWins(await fetchLatest(token), test)) {
          test = null
        }
      } catch (_) {}
    }
    try {
      rel = test ?? (await fetchLatest(token))
    } catch (_) {
      if (!inBackground) {
        info('Check for updates', 'Couldn’t reach GitHub. Check your internet connection and try again.')
      }
      return false
    }
    if ('none' in rel) {
      if (!inBackground) {
        info(
          'Check for updates',
          token
            ? 'No release has been published yet.'
            : 'No release found. Sign in to GitHub in this app so the project’s releases can be seen.'
        )
      }
      return true
    }
    if (!test && !isNewer(rel.version, current)) {
      if (!inBackground) {
        info('Check for updates', 'You’re up to date.')
      }
      return true
    }
    // the release is up but the Android file isn't built yet, so say nothing until it is
    if (inBackground && !hasApk(rel)) {
      return true
    }
    if (inBackground) {
      try {
        const l = JSON.parse(localStorage.getItem(LATER) ?? '{}')
        if (l.v === rel.version && Date.now() - l.t < 864e5) {
          return true
        }
      } catch (_) {}
    }
    const yes = await ask(
      'Update available',
      `Version ${rel.version} is ready. You have ${current}. Download it now?`,
      'Download',
      'Later'
    )
    if (yes) {
      await runUpdate(rel, token)
    } else {
      try {
        localStorage.setItem(LATER, JSON.stringify({ v: rel.version, t: Date.now() }))
      } catch (_) {}
    }
  } finally {
    busy = false
  }
  return true
}

/**
 * Look for a new version when the app starts, and again whenever it comes back to the front after a
 * while. Desktop's own startup check is only a backup: this one retries if the network isn't up yet.
 */
let lastCheck = 0
async function startupCheck(attempt: number) {
  const reached = await check(true).catch(() => false)
  if (reached) {
    lastCheck = Date.now()
  } else if (attempt < 4) {
    setTimeout(() => void startupCheck(attempt + 1), 3000 * attempt)
  }
}
setTimeout(() => void startupCheck(1), 300)
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && Date.now() - lastCheck > (devOn() ? 60e3 : 3600e3)) {
    void startupCheck(1)
  }
})

// Desktop's own "check for updates" (About dialog, and quietly when it starts) calls this.
;(window as any).__flumpCheckUpdates = (inBackground: boolean) => {
  if (inBackground) {
    setTimeout(() => void check(true), 1500)
  } else if (aboutOpen()) {
    void aboutCheck()
  } else {
    void check(false)
  }
}

// The About dialog: the switch, under the link to the repository
let taps = 0
function devRow() {
  const link = document.querySelector('#about .flump-repo-link')
  const old = document.querySelector('.flump-dev')
  if (!link || !devOn()) {
    old?.remove()
    return
  }
  if (old) {
    return
  }
  const row = el('div', 'flump-dev')
  const off = el('button', 'ghd-android-btn', 'Developer mode: on')
  off.setAttribute('type', 'button')
  off.onclick = () => {
    devSet(false)
    row.remove()
  }
  const tools = el('button', 'ghd-android-btn', 'Testing tools')
  tools.setAttribute('type', 'button')
  tools.onclick = () => void devTools()
  row.append(off, tools)
  link.appendChild(row)
}

// A block of text to read, copy or share
function devText(title: string, text: string, onClear?: () => Promise<void>) {
  showLogsOverlay(
    text,
    () => void call('app.clipboardWrite', text),
    () => void call('app.shareText', title, text),
    onClear,
    title
  )
}

async function devTools() {
  const backdrop = el('dialog', 'ghd-android-backdrop')
  const box = el('div', 'ghd-android-dialog')
  box.appendChild(el('h2', 'ghd-android-dialog-title', 'Testing tools'))
  const list = el('div', 'dv-tools')
  let touching = false
  try {
    touching = await call<boolean>('dev.touches')
  } catch (_) {}
  const touch = el('button', 'ghd-android-btn')
  const label = () => (touch.textContent = `Show touches: ${touching ? 'on' : 'off'}`)
  label()
  touch.onclick = () => {
    touching = !touching
    label()
    void call('dev.setTouches', touching)
  }
  const log = el('button', 'ghd-android-btn', 'Crash and error log')
  log.onclick = async () => {
    const text = await call<string>('dev.log')
    devText(
      'Crash and error log',
      text || 'Nothing has gone wrong since developer mode was turned on.',
      async () => void (await call('dev.clearLog'))
    )
  }
  const device = el('button', 'ghd-android-btn', 'Device details')
  device.onclick = async () => devText('Device details', await call<string>('dev.device'))
  list.append(touch, log, device)
  box.appendChild(list)
  const buttons = el('div', 'ghd-android-dialog-buttons')
  const close = el('button', 'ghd-android-btn primary', 'Close')
  close.onclick = () => backdrop.remove()
  buttons.appendChild(close)
  box.appendChild(buttons)
  backdrop.appendChild(box)
  showLayer(backdrop, () => backdrop.remove())
}
document.addEventListener('click', e => {
  if (!(e.target as HTMLElement).closest?.('#about img') || devOn() || ++taps < 10) {
    return
  }
  taps = 0
  devSet(true)
  devRow()
})
new MutationObserver(() => {
  devRow()
  paintAbout()
}).observe(document.documentElement, { childList: true, subtree: true })
