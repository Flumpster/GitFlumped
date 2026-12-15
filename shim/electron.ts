/**
 * A stand-in for Electron. Desktop's UI talks to "the main process" with IPC;
 * on Android both live in the same WebView, so the IPC bus is just in-memory
 * message passing, and the "main process" handlers are in main_process.ts.
 */
import { toggleDevTools } from './devtools'
import { EventEmitter } from 'events'
import { getNativeEnv, call, callSync } from './bridge'
import { promises as fsp } from './fs'
import { openWithPicker } from './open_with'
import { moveToTrash, showTrash } from './trash'

// "Open with…" on a file shows the apps that can open it, in the app's theme (see open_with.ts)
;(window as any).__flumpOpenWith = (path: string) => void openWithPicker(path)
import {
  showPopupMenu,
  showMessageBoxOverlay,
  showFileBrowser,
  showLogsOverlay,
} from './overlays'

type Handler = (event: any, ...args: any[]) => any

const mainOn = new Map<string, Set<Handler>>()
const mainHandle = new Map<string, Handler>()
const rendererOn = new Map<string, Set<Handler>>()

function add(map: Map<string, Set<Handler>>, ch: string, fn: Handler) {
  const set = map.get(ch) ?? new Set()
  set.add(fn)
  map.set(ch, set)
}

// how far the whole interface can be zoomed (pinch and View > Zoom)
const MIN_ZOOM = 0.7
// Zooming in much past this squeezes the four toolbar buttons until their labels are cut short.
// (Worked out from screenshots on the tablet: at 1.1 the four buttons filled 90% of the width, so 1.2 is where they just fill it.)
const MAX_ZOOM = 1.2

export const webContents: any = {
  id: 1,
  session: {},
  send(channel: string, ...args: any[]) {
    const set = rendererOn.get(channel)
    if (!set) {
      return
    }
    for (const fn of [...set]) {
      queueMicrotask(() => fn({ sender: webContents }, ...args))
    }
  },
  isDestroyed: () => false,
  // The View > Zoom menu items and pinch set this property.
  _zoom: 1,
  get zoomFactor(): number {
    return webContents._zoom
  },
  set zoomFactor(z: number) {
    z = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z))
    webContents._zoom = z
    // The zoom is a real viewport scale (see applyViewport in android_ui.ts), so the page's own
    // coordinates, rectangles and screen sizes all stay in step and every popup lands where it should.
    ;(window as any).__flumpZoom = z
    window.dispatchEvent(new Event('flump-viewport'))
  },
  setZoomFactor(z: number) {
    webContents.zoomFactor = z
  },
  getZoomFactor: () => webContents._zoom,
  setZoomLevel() {},
  getZoomLevel: () => 0,
  selectAll: () => document.execCommand('selectAll'),
  copy: () => document.execCommand('copy'),
  cut: () => document.execCommand('cut'),
  paste: () => document.execCommand('paste'),
  undo: () => document.execCommand('undo'),
  redo: () => document.execCommand('redo'),
  openDevTools() {
    toggleDevTools()
  },
  toggleDevTools() {
    toggleDevTools()
  },
  on() {},
  once() {},
}

export const ipcRenderer = {
  send(channel: string, ...args: any[]) {
    const set = mainOn.get(channel)
    if (!set) {
      return
    }
    for (const fn of [...set]) {
      queueMicrotask(() => fn({ sender: webContents, reply: webContents.send }, ...args))
    }
  },
  sendSync(channel: string, ...args: any[]) {
    const event: any = { sender: webContents, returnValue: undefined }
    mainOn.get(channel)?.forEach(fn => fn(event, ...args))
    return event.returnValue
  },
  async invoke(channel: string, ...args: any[]) {
    const h = mainHandle.get(channel)
    if (!h) {
      throw new Error(`No handler registered for '${channel}'`)
    }
    return h({ sender: webContents }, ...args)
  },
  on(channel: string, fn: Handler) {
    add(rendererOn, channel, fn)
    return ipcRenderer
  },
  once(channel: string, fn: Handler) {
    const wrapper: Handler = (...a) => {
      rendererOn.get(channel)?.delete(wrapper)
      return fn(...a)
    }
    add(rendererOn, channel, wrapper)
    return ipcRenderer
  },
  removeListener(channel: string, fn: Handler) {
    rendererOn.get(channel)?.delete(fn)
    return ipcRenderer
  },
  off(channel: string, fn: Handler) {
    return ipcRenderer.removeListener(channel, fn)
  },
  removeAllListeners(channel?: string) {
    if (channel) {
      rendererOn.delete(channel)
    } else {
      rendererOn.clear()
    }
    return ipcRenderer
  },
}

export const ipcMain = {
  on(channel: string, fn: Handler) {
    add(mainOn, channel, fn)
    return ipcMain
  },
  once(channel: string, fn: Handler) {
    const wrapper: Handler = (...a) => {
      mainOn.get(channel)?.delete(wrapper)
      return fn(...a)
    }
    add(mainOn, channel, wrapper)
    return ipcMain
  },
  handle(channel: string, fn: Handler) {
    mainHandle.set(channel, fn)
  },
  removeHandler(channel: string) {
    mainHandle.delete(channel)
  },
  removeListener(channel: string, fn: Handler) {
    mainOn.get(channel)?.delete(fn)
    return ipcMain
  },
}

// ---------------------------------- app ------------------------------------

class App extends EventEmitter {
  public isPackaged = true
  public getName() {
    return 'GitFlumped'
  }
  public getVersion() {
    return getNativeEnv().versionName
  }
  public getLocale() {
    return navigator.language
  }
  public getAppPath() {
    return `${getNativeEnv().filesDir}/app`
  }
  public getPath(name: string) {
    const e = getNativeEnv()
    switch (name) {
      case 'home':
      case 'desktop':
        return e.home
      case 'appData':
        return `${e.filesDir}/appdata`
      case 'userData':
      case 'sessionData':
        return `${e.filesDir}/userdata`
      case 'temp':
        return e.tmp
      case 'logs':
        return e.logs
      case 'crashDumps':
        return `${e.filesDir}/crashes`
      case 'documents':
        return e.documents
      case 'downloads':
        return e.downloads
      case 'exe':
      case 'module':
        return '/system/bin/app_process'
      default:
        return e.documents
    }
  }
  public quit() {
    call('app.exit').catch(() => {})
  }
  public exit() {
    this.quit()
  }
  public focus() {}
  public isReady() {
    return true
  }
  public whenReady() {
    return Promise.resolve()
  }
  public disableHardwareAcceleration() {}
  public setAsDefaultProtocolClient() {
    return true
  }
  public requestSingleInstanceLock() {
    return true
  }
  public setAppUserModelId() {}
  public getGPUFeatureStatus() {
    return {}
  }
}
export const app = new App()

// --------------------------------- shell -----------------------------------

declare const __ANDROID_REPO__: string

export const shell = {
  async openExternal(url: string) {
    // the Notifications settings link goes to Android's own notification settings for this app
    if (url === 'android-notification-settings') {
      await call('app.notificationSettings')
      return
    }
    // the About dialog's "release notes" link goes to this app's own releases
    if (/^https?:\/\/desktop\.github\.com\/release-notes/.test(url)) {
      url = `https://github.com/${__ANDROID_REPO__}/releases`
    }
    // "Open with default program" hands over a file:// link, which apps like Acode refuse.
    // Send those through the same chooser and shared link as "Open in editor".
    if (url.startsWith('file://')) {
      let path = url.slice('file://'.length)
      try {
        path = decodeURIComponent(path)
      } catch (_) {}
      await call('app.openWith', path)
      return
    }
    await call('app.openExternal', url)
  },
  async openPath(path: string) {
    // the logs are in the app's private storage, which no file manager can open: show them in the app
    const trim = (p: string) => p.replace(/\/+$/, '')
    const env = getNativeEnv()
    const logDirs = [trim(env.logs), `${trim(env.filesDir)}/userdata/logs`]
    if (logDirs.includes(trim(path))) {
      const parts: string[] = []
      for (const d of logDirs) {
        try {
          const t = String(await call('app.readLogs', d))
          if (!/^There are no log files yet/.test(t)) {
            parts.push(t)
          }
        } catch {}
      }
      let text = parts.join('\n') || 'There are no log files yet.'
      showLogsOverlay(
        text,
        () => clipboard.writeText(text),
        () => void call('app.shareText', 'GitFlumped logs', text),
        async () => {
          for (const d of logDirs) {
            await call('app.clearLogs', d)
          }
          text = ''
        }
      )
      return ''
    }
    // a file opens in the built-in editor, a folder goes to Android
    try {
      if ((await fsp.stat(path)).isFile()) {
        ;(window as any).__flumpOpenEditor?.(path)
        return ''
      }
    } catch {
      // fall through to Android
    }
    await call('app.openPath', path)
    return ''
  },
  async showItemInFolder(path: string) {
    // show the folder the item is in (a file manager can't pick out one file), never open the file itself
    let dir = path
    try {
      if (!(await fsp.stat(path)).isDirectory()) {
        dir = path.replace(/\/+$/, '').replace(/\/[^/]*$/, '') || '/'
      }
    } catch {
      dir = path.replace(/\/+$/, '').replace(/\/[^/]*$/, '') || '/'
    }
    await call('app.openPath', dir)
  },
  async trashItem(path: string) {
    await moveToTrash(path)
  },
  beep() {},
}

export const clipboard = {
  writeText(text: string) {
    callSync('app.clipboardWrite', text)
  },
  readText() {
    return callSync<string>('app.clipboardRead')
  },
}

export const nativeTheme: any = new EventEmitter()
nativeTheme.themeSource = 'system'
Object.defineProperty(nativeTheme, 'shouldUseDarkColors', {
  get() {
    if (nativeTheme.themeSource === 'dark') {
      return true
    }
    if (nativeTheme.themeSource === 'light') {
      return false
    }
    // The web view's own media query follows the app's (light) theme, so ask Android whether the device is in dark mode.
    try {
      return !!callSync<boolean>('app.darkMode')
    } catch {
      return window.matchMedia('(prefers-color-scheme: dark)').matches
    }
  },
})
window
  .matchMedia('(prefers-color-scheme: dark)')
  .addEventListener?.('change', () => nativeTheme.emit('updated'))

export const webUtils = {
  getPathForFile: (_f: File) => '',
}

// -------------------------------- dialogs ----------------------------------

export const dialog = {
  async showMessageBox(a: any, b?: any) {
    const opts = b ?? a
    const response = await showMessageBoxOverlay(opts)
    return { response, checkboxChecked: false }
  },
  async showOpenDialog(a: any, b?: any) {
    const opts = b ?? a
    const path = await showFileBrowser({
      mode: (opts.properties ?? []).includes('openDirectory') ? 'directory' : 'file',
      title: opts.title,
      defaultPath: opts.defaultPath,
    })
    return { canceled: path === null, filePaths: path ? [path] : [] }
  },
  async showSaveDialog(a: any, b?: any) {
    const opts = b ?? a
    const path = await showFileBrowser({
      mode: 'save',
      title: opts.title,
      defaultPath: opts.defaultPath,
    })
    return { canceled: path === null, filePath: path ?? undefined }
  },
  showErrorBox(title: string, content: string) {
    void showMessageBoxOverlay({ message: title, detail: content, buttons: ['OK'] })
  },
}

// ---------------------------------- menus ----------------------------------

const ROLE_LABELS: Record<string, string> = {
  undo: 'Undo',
  redo: 'Redo',
  cut: 'Cut',
  copy: 'Copy',
  paste: 'Paste',
  selectall: 'Select All',
  delete: 'Delete',
  pasteandmatchstyle: 'Paste and Match Style',
  togglefullscreen: 'Toggle Full Screen',
  zoomin: 'Zoom In',
  zoomout: 'Zoom Out',
  resetzoom: 'Actual Size',
  reload: 'Reload',
  forcereload: 'Force Reload',
  toggledevtools: 'Toggle Developer Tools',
  quit: 'Quit',
  minimize: 'Minimize',
  close: 'Close',
  about: 'About',
}

const ROLE_SHORTCUTS: Record<string, string> = {
  undo: 'Ctrl+Z',
  redo: 'Ctrl+Shift+Z',
  cut: 'Ctrl+X',
  copy: 'Ctrl+C',
  paste: 'Ctrl+V',
  selectall: 'Ctrl+A',
}

const ROLE_ACCELERATORS: Record<string, string> = {
  undo: 'CmdOrCtrl+Z',
  redo: 'CmdOrCtrl+Shift+Z',
  cut: 'CmdOrCtrl+X',
  copy: 'CmdOrCtrl+C',
  paste: 'CmdOrCtrl+V',
  selectall: 'CmdOrCtrl+A',
}

export class MenuItem {
  public id?: string
  public label: string
  public sublabel?: string
  public type: string
  public enabled: boolean
  public visible: boolean
  public checked: boolean
  public accelerator?: string
  public role?: string
  public submenu?: Menu
  public click: (...a: any[]) => void
  public registerAccelerator = true
  /** Shown beside the item only. The keys themselves are already handled by the page, so this never fires anything. */
  public shortcutLabel?: string
  public commandId = 0
  /**
   * Desktop's own menu bar asks for this when an item has a role but no accelerator, and then shows the
   * keys beside the item. It only draws them, the page already handles the keys.
   */
  public getDefaultRoleAccelerator(): string | undefined {
    return ROLE_ACCELERATORS[(this.role ?? '').toLowerCase()]
  }
  public constructor(o: any) {
    this.id = o.id
    this.role = o.role
    this.type = o.type ?? (o.submenu ? 'submenu' : 'normal')
    this.label = o.label ?? ROLE_LABELS[(o.role ?? '').toLowerCase()] ?? ''
    this.sublabel = o.sublabel
    this.enabled = o.enabled !== false
    this.visible = o.visible !== false
    this.checked = !!o.checked
    this.accelerator = o.accelerator
    this.shortcutLabel = ROLE_SHORTCUTS[(o.role ?? '').toLowerCase()]
    if (o.submenu) {
      this.submenu = Array.isArray(o.submenu)
        ? Menu.buildFromTemplate(o.submenu)
        : o.submenu
    }
    const click = o.click
    const role = (o.role ?? '').toLowerCase()
    this.click = (...a: any[]) => {
      if (click) {
        click(this, ...a.slice(1))
      } else if (role && ['undo', 'redo', 'cut', 'copy', 'paste', 'delete'].includes(role)) {
        document.execCommand(role)
      } else if (role === 'selectall') {
        document.execCommand('selectAll')
      } else if (role === 'quit') {
        // File > Exit closes the app
        app.quit()
      } else if (role === 'togglefullscreen') {
        // hides the status bar (clock, Wi-Fi) and the navigation bar, like full screen on Windows
        fullScreen = !fullScreen
        void call('window.fullscreen', fullScreen)
      }
    }
  }
}

let fullScreen = false

export class Menu {
  public items: MenuItem[] = []
  private static applicationMenu: Menu | null = null

  public static buildFromTemplate(template: any[]): Menu {
    const menu = new Menu()
    for (let t of template) {
      // menu text says GitFlumped, not GitHub Desktop
      if (typeof t.label === 'string' && t.label.includes('GitHub Desktop')) {
        t = { ...t, label: t.label.replace(/GitHub Desktop/g, 'GitFlumped') }
      }
      // "Show in your File Manager" is just "Show in File Manager"
      if (typeof t.label === 'string' && /your (&?File &?Manager)/.test(t.label)) {
        t = { ...t, label: t.label.replace(/your (&?File &?Manager)/, '$1') }
      }
      const plain = String(t.label ?? '').replace(/&/g, '')
      // the logs open inside the app, not in a file manager
      if (/^show logs/i.test(plain)) {
        t = { ...t, label: 'S&how logs' }
      }
      // GitHub's support page is for GitHub Desktop, not for this app
      if (/^contact github support/i.test(plain)) {
        continue
      }
      // problems with this app go to this app's own issue list
      if (/^report issue/i.test(plain)) {
        t = {
          ...t,
          click: () => void call('app.openExternal', `https://github.com/${__ANDROID_REPO__}/issues/new`),
        }
      }
      // Copilot is not part of this app
      if (/copilot/i.test(`${t.label ?? ''} ${t.id ?? ''}`)) {
        continue
      }
      if ((t.role ?? '').toLowerCase() === 'editmenu') {
        for (const r of ['undo', 'redo', '-', 'cut', 'copy', 'paste', 'delete', '-', 'selectAll']) {
          menu.items.push(new MenuItem(r === '-' ? { type: 'separator' } : { role: r }))
        }
      } else {
        // View > Edit layout: drag the section bars with big touch handles
        if (t.id === 'increase-active-resizable-width') {
          menu.items.push(new MenuItem({ id: 'flump-edit-layout', label: '&Edit layout', click: () => (window as any).__flumpEditLayout?.() }))
          menu.items.push(new MenuItem({ id: 'flump-reset-layout', label: '&Reset layout', click: () => (window as any).__flumpResetLayout?.() }))
        }
        // Expand and Contract active resizable are replaced by Edit layout and Reset layout
        if (t.id === 'increase-active-resizable-width' || t.id === 'decrease-active-resizable-width') {
          continue
        }
        const item = new MenuItem(t)
        // File > Trash sits just above Exit
        if ((t.role ?? '').toLowerCase() === 'quit' || /^e&?xit$/i.test(plain)) {
          menu.items.push(new MenuItem({ id: 'flump-trash', label: '&Trash…', click: () => void showTrash() }))
        }
        // "Open in other app" would sit right next to "Open with…", which does the same job
        const duplicateOfOpenWith = t.id === 'open-external-editor' && /^open in other app$/i.test(plain)
        // Editor (the built-in one) is always offered, above the chosen external editor (unless that is Editor)
        if (t.id === 'open-external-editor' && !/^open in editor$/i.test(plain)) {
          const be = new MenuItem({
            id: 'flump-open-built-in-editor',
            label: 'Open in &Editor',
            click: () => webContents.send('menu-event', 'open-in-built-in-editor'),
          })
          Object.defineProperty(be, 'enabled', { get: () => item.enabled, set: () => {}, configurable: true })
          menu.items.push(be)
        }
        if (!duplicateOfOpenWith) {
          menu.items.push(item)
        }
        // a link to this repository's Releases page, next to View on GitHub
        if (t.id === 'view-repository-on-github') {
          const rel = new MenuItem({
            id: 'view-releases-on-github',
            label: '&New release on GitHub',
            click: () => webContents.send('menu-event', 'view-releases-on-github'),
          })
          Object.defineProperty(rel, 'enabled', { get: () => item.enabled, set: () => {}, configurable: true })
          menu.items.push(rel)
        }
      }
    }
    return menu
  }
  public static setApplicationMenu(m: Menu | null) {
    Menu.applicationMenu = m
  }
  public static getApplicationMenu() {
    return Menu.applicationMenu
  }
  public append(item: MenuItem) {
    this.items.push(item)
  }
  public insert(pos: number, item: MenuItem) {
    this.items.splice(pos, 0, item)
  }
  public getMenuItemById(id: string): MenuItem | null {
    const walk = (menu: Menu): MenuItem | null => {
      for (const i of menu.items) {
        if (i.id === id) {
          return i
        }
        if (i.submenu) {
          const r = walk(i.submenu)
          if (r) {
            return r
          }
        }
      }
      return null
    }
    return walk(this)
  }
  public popup(o?: { callback?: () => void }) {
    showPopupMenu(this.items, () => o?.callback?.())
  }
}

// ------------------------------- the window --------------------------------

class BrowserWindowImpl extends EventEmitter {
  public webContents = webContents
  public id = 1
  public isDestroyed() {
    return false
  }
  public isFocused() {
    return document.hasFocus()
  }
  public isVisible() {
    return document.visibilityState === 'visible'
  }
  public isMaximized() {
    return true
  }
  public isMinimized() {
    return false
  }
  public isFullScreen() {
    return fullScreen
  }
  public setFullScreen(on: boolean) {
    fullScreen = !!on
    void call('window.fullscreen', fullScreen)
  }
  public show() {}
  public focus() {}
  public blur() {}
  public hide() {}
  public minimize() {}
  public maximize() {}
  public unmaximize() {}
  public close() {}
  public setBackgroundColor() {}
  public setTitle() {}
  public setProgressBar() {}
  public flashFrame() {}
  public setMenuBarVisibility() {}
  public static fromWebContents() {
    return mainWindow
  }
  public static getFocusedWindow() {
    return mainWindow
  }
  public static getAllWindows() {
    return [mainWindow]
  }
}
export const mainWindow = new BrowserWindowImpl()
export const BrowserWindow: any = BrowserWindowImpl

export const session = { defaultSession: { webRequest: {}, resolveProxy: async () => 'DIRECT' } }
export const powerMonitor = new EventEmitter()
export const screen = { getPrimaryDisplay: () => ({ workAreaSize: { width: innerWidth, height: innerHeight } }) }

export default {
  ipcRenderer,
  ipcMain,
  app,
  shell,
  clipboard,
  nativeTheme,
  dialog,
  Menu,
  MenuItem,
  BrowserWindow,
  webContents,
  webUtils,
  session,
  powerMonitor,
  screen,
}

// Pinch to zoom: two fingers change the same zoom factor the View > Zoom items use.
// (screenX/Y, because the page's own coordinates change while it is being zoomed.)
;(() => {
  let startDist = 0
  let startZoom = 1
  // a quick two finger tap puts the zoom back to 100%
  let pinching = false
  let tapStart = 0
  let tapMoved = false
  let tapPos: number[] = []
  const dist = (t: TouchList) =>
    Math.hypot(t[0].screenX - t[1].screenX, t[0].screenY - t[1].screenY)
  // the narrow phone layout is already full size, so there is nothing to zoom
  const phone = () =>
    document.documentElement.classList.contains('ghd-narrow') || document.documentElement.classList.contains('flump-editor-open')
  document.addEventListener(
    'touchstart',
    e => {
      if (phone()) {
        return
      }
      if (e.touches.length === 2) {
        startDist = dist(e.touches)
        startZoom = webContents.zoomFactor
        pinching = false
        tapStart = Date.now()
        tapMoved = false
        tapPos = [e.touches[0].screenX, e.touches[0].screenY, e.touches[1].screenX, e.touches[1].screenY]
      } else {
        startDist = 0
        tapStart = 0
      }
    },
    { passive: true }
  )
  document.addEventListener(
    'touchmove',
    e => {
      if (phone()) {
        return
      }
      if (e.touches.length === 2 && tapStart) {
        const now = [e.touches[0].screenX, e.touches[0].screenY, e.touches[1].screenX, e.touches[1].screenY]
        if (now.some((v, i) => Math.abs(v - tapPos[i]) > 12)) {
          tapMoved = true
        }
      }
      if (e.touches.length === 2 && startDist > 0) {
        const d = dist(e.touches)
        // two fingers scrolling together drift a little apart or together: only a real pinch zooms
        if (!pinching) {
          if (Math.abs(d - startDist) < 40) {
            return
          }
          pinching = true
          startDist = d
          startZoom = webContents.zoomFactor
        }
        const z = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, (startZoom * d) / startDist))
        webContents.zoomFactor = Math.round(z * 100) / 100
      }
    },
    { passive: true }
  )
  document.addEventListener(
    'touchend',
    e => {
      if (phone()) {
        return
      }
      if (e.touches.length < 2) {
        if (tapStart && !tapMoved && Date.now() - tapStart < 350) {
          webContents.zoomFactor = 1
        }
        tapStart = 0
        startDist = 0
      }
    },
    { passive: true }
  )
})()
