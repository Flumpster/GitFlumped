/**
 * The "main process" half of Desktop, running inside the WebView next to the
 * UI. This is a port of app/src/main-process/main.ts: same IPC channels, same
 * menus (built by Desktop's own menu code), but backed by Android instead of
 * Electron.
 */
import {
  ipcMain,
  Menu,
  app,
  shell,
  clipboard,
  nativeTheme,
  dialog,
  mainWindow,
  webContents,
} from './electron'
import { call, listen, getNativeEnv } from './bridge'
import { showFileBrowser } from './overlays'
import { buildDefaultMenu } from '@desktop/main-process/menu/build-default-menu'
import { buildContextMenu } from '@desktop/main-process/menu/build-context-menu'
import { getAllMenuItems } from '@desktop/main-process/menu/get-all-menu-items'
import { menuFromElectronMenu } from '@desktop/models/app-menu'
import { parseAppURL } from '@desktop/lib/parse-app-url'
import './layout_edit'
import './editor'
import { getMainGUID, saveGUIDFile } from '@desktop/lib/get-main-guid'

const send = (channel: string, ...args: any[]) => webContents.send(channel, ...args)

function sendAppMenu() {
  const appMenu = Menu.getApplicationMenu()
  if (appMenu) {
    try {
      send('app-menu', menuFromElectronMenu(appMenu as any))
    } catch (e) {
      console.error('Could not build the app menu', e)
    }
  } else {
    console.error('No application menu is set')
  }
}

function handleAppURL(url: string) {
  const action = parseAppURL(url)
  send('url-action', action)
}

// Desktop's global `log` is only installed once its UI starts, which is after this file runs.
const log = {
  info: (...a: any[]) => console.info(...a),
  error: (...a: any[]) => console.error(...a),
}

// ---- keyboard shortcuts: on Windows and Linux Electron runs a menu item when its shortcut is pressed.
// There is no native menu here, so a connected keyboard is handled by reading the shortcuts off the menu.
const CODE_KEYS: Record<string, string> = {
  Comma: ',', Period: '.', Slash: '/', Backslash: '\\', Minus: '-', Equal: '=', Backquote: '`',
  BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: "'", Space: 'Space', Enter: 'Enter',
  NumpadEnter: 'Enter', Escape: 'Esc', Backspace: 'Backspace', Delete: 'Delete', Tab: 'Tab',
  ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Home: 'Home', End: 'End',
  PageUp: 'PageUp', PageDown: 'PageDown',
}

function keyOfEvent(e: KeyboardEvent): string | undefined {
  if (/^Key[A-Z]$/.test(e.code)) {
    return e.code.slice(3)
  }
  if (/^Digit\d$/.test(e.code)) {
    return e.code.slice(5)
  }
  if (/^F\d+$/.test(e.code)) {
    return e.code
  }
  return CODE_KEYS[e.code]
}

function comboOf(ctrl: boolean, alt: boolean, shift: boolean, key: string) {
  return [ctrl ? 'Ctrl' : '', alt ? 'Alt' : '', shift ? 'Shift' : '', key].filter(Boolean).join('+')
}

function normalizeAccelerator(acc: string): string {
  let ctrl = false
  let alt = false
  let shift = false
  let key = ''
  for (const raw of acc.split('+')) {
    const t = raw.trim()
    switch (t.toLowerCase()) {
      case 'cmdorctrl':
      case 'commandorcontrol':
      case 'ctrl':
      case 'control':
      case 'cmd':
      case 'command':
      case 'super':
      case 'meta':
        ctrl = true
        break
      case 'alt':
      case 'option':
        alt = true
        break
      case 'shift':
        shift = true
        break
      case 'plus':
        key = '='
        shift = true
        break
      case 'escape':
        key = 'Esc'
        break
      case '':
        break
      default:
        key = t.length === 1 ? t.toUpperCase() : t
    }
  }
  return comboOf(ctrl, alt, shift, key)
}

function installShortcuts() {
  window.addEventListener(
    'keydown',
    (e: KeyboardEvent) => {
      if (e.repeat) {
        return
      }
      // inside the built-in editor the keys belong to the editor
      if (document.documentElement.classList.contains('flump-editor-open')) {
        return
      }
      const key = keyOfEvent(e)
      if (!key) {
        return
      }
      const ctrl = e.ctrlKey || e.metaKey
      // plain keys are for typing, only shortcuts with Ctrl or Alt, and the F keys, are menu shortcuts
      if (!ctrl && !e.altKey && !/^F\d+$/.test(key)) {
        return
      }
      const menu = Menu.getApplicationMenu() as any
      if (!menu) {
        return
      }
      const combo = comboOf(ctrl, e.altKey, e.shiftKey, key)
      for (const item of getAllMenuItems(menu) as any[]) {
        if (!item.accelerator || item.submenu) {
          continue
        }
        if (normalizeAccelerator(String(item.accelerator)) !== combo) {
          continue
        }
        if (item.enabled === false || item.visible === false) {
          continue
        }
        e.preventDefault()
        e.stopPropagation()
        item.click({ preventDefault: () => {}, sender: webContents }, mainWindow, webContents)
        return
      }
    },
    true
  )
}

export function startMainProcess() {
  installShortcuts()
  // the repositories offered when the app's icon is held: the one you are in, then the last few before it
  ;(window as any).__flumpRecent = (repos: any[], recentIds: number[], currentId: number) => {
    try {
      const ids = [currentId, ...recentIds.filter(i => i !== currentId)]
      const list = ids
        .map(id => repos.find(r => r.id === id))
        .filter(Boolean)
        .slice(0, 4)
        .map(r => ({ name: String(r.alias ?? r.name), path: String(r.path) }))
      void call('app.setShortcuts', JSON.stringify(list))
    } catch {
      // shortcuts are a convenience
    }
  }
  // ---- window focus -> renderer (Desktop refreshes repositories on focus)
  window.addEventListener('focus', () => send('focus'))
  window.addEventListener('blur', () => send('blur'))
  document.addEventListener('visibilitychange', () => {
    send(document.visibilityState === 'visible' ? 'focus' : 'blur')
  })

  // ---- links opened from outside (OAuth sign-in comes back this way)
  listen('app', (type, payload) => {
    if (type === 'url') {
      handleAppURL(payload)
    } else if (type === 'openrepo') {
      // picked from the icon's shortcuts
      send('cli-action', { kind: 'open-repository', path: payload })
    } else if (type === 'darkmode') {
      // the device went to or from dark mode
      nativeTheme.emit('updated')
    } else if (type === 'notification') {
      // a tap on one of our notifications: Desktop opens whatever it was about
      try {
        const n = JSON.parse(payload)
        send('notification-event', 'click', n.id, n.info ?? undefined)
      } catch {
        // ignore a broken payload
      }
    }
  })

  nativeTheme.on('updated', () => send('native-theme-updated'))

  Menu.setApplicationMenu(
    buildDefaultMenu({
      selectedShell: null,
      selectedExternalEditor: null,
      askForConfirmationOnRepositoryRemoval: false,
      askForConfirmationOnForcePush: false,
    }) as any
  )

  ipcMain.on('update-accounts', () => {})
  ipcMain.on('resolved-image-token', () => {})

  ipcMain.on('update-preferred-app-menu-item-labels', (_: any, labels: any) => {
    const newMenu = buildDefaultMenu(labels) as any
    const currentMenu = Menu.getApplicationMenu() as any

    if (currentMenu === null) {
      Menu.setApplicationMenu(newMenu)
      sendAppMenu()
      return
    }

    let menuHasChanged = false
    for (const newItem of getAllMenuItems(newMenu)) {
      const id = (newItem as any).id
      if (!id) {
        continue
      }
      const currentItem = currentMenu.getMenuItemById(id)
      if (!currentItem) {
        menuHasChanged = true
      } else {
        if (currentItem.label !== newItem.label) {
          menuHasChanged = true
        }
        if (currentItem.enabled !== newItem.enabled) {
          newItem.enabled = currentItem.enabled
          menuHasChanged = true
        }
      }
    }
    if (menuHasChanged) {
      Menu.setApplicationMenu(newMenu)
      sendAppMenu()
    }
  })

  ipcMain.on('execute-menu-item-by-id', (event: any, id: string) => {
    const currentMenu = Menu.getApplicationMenu()
    const menuItem = currentMenu?.getMenuItemById(id)
    if (menuItem) {
      const fakeEvent = { preventDefault: () => {}, sender: event.sender }
      menuItem.click(fakeEvent, mainWindow, event.sender)
    }
  })

  ipcMain.on('update-menu-state', (_: any, items: any[]) => {
    let changed = false
    const currentMenu = Menu.getApplicationMenu()
    if (currentMenu === null) {
      return
    }
    for (const { id, state } of items) {
      const menuItem = currentMenu.getMenuItemById(id)
      if (!menuItem) {
        // Copilot and Expand/Contract active resizable are removed on purpose, so that isn't an error
        if (!/copilot|resizable-width/i.test(id)) {
          log.error(`Unknown menu id: ${id}`)
        }
        continue
      }
      if (state.enabled !== undefined && menuItem.enabled !== state.enabled) {
        menuItem.enabled = state.enabled
        changed = true
      }
    }
    if (changed) {
      Menu.setApplicationMenu(currentMenu)
      sendAppMenu()
    }
  })

  ipcMain.on('get-app-menu', () => sendAppMenu())

  ipcMain.handle('show-contextual-menu', (_: any, items: any[]) => {
    // when Editor (the built-in one) is also the chosen external editor, Desktop lists it twice: show it once
    const hide = new Set<number>()
    const seen = new Set<string>()
    items.forEach((it, i) => {
      const key = typeof it.label === 'string' ? it.label.toLowerCase() : ''
      if (key === 'open in other app') {
        hide.add(i)
      }
      if (key === 'open in editor') {
        if (seen.has(key)) {
          hide.add(i)
        }
        seen.add(key)
      }
    })
    return new Promise(resolve => {
      const menu = buildContextMenu(items, indices => resolve(indices)) as any
      // Desktop's menu builder doesn't pass "visible" on, so hide the copies here
      for (const i of hide) {
        if (menu.items?.[i]) {
          menu.items[i].visible = false
        }
      }
      // Open in Editor goes above Open in <chosen editor>
      const labels: string[] = items.map(it => (typeof it.label === 'string' ? it.label.toLowerCase() : ''))
      const ed = labels.findIndex((l, i) => l === 'open in editor' && !hide.has(i))
      const other = labels.findIndex((l, i) => l.startsWith('open in ') && l !== 'open in editor' && !hide.has(i))
      if (menu.items && ed > other && other >= 0) {
        const [moved] = menu.items.splice(ed, 1)
        menu.items.splice(other, 0, moved)
      }
      menu.popup({ callback: () => resolve(null) })
    })
  })

  ipcMain.handle('write-clipboard-text', async (_: any, text: string) =>
    clipboard.writeText(text)
  )
  ipcMain.handle('check-for-updates', async () => undefined)
  ipcMain.on('quit-and-install-updates', () => {})
  ipcMain.on('quit-app', () => app.quit())
  ipcMain.on('minimize-window', () => {})
  ipcMain.on('maximize-window', () => {})
  ipcMain.on('unmaximize-window', () => {})
  ipcMain.on('close-window', () => app.quit())
  ipcMain.handle('is-window-maximized', async () => true)
  ipcMain.handle('get-apple-action-on-double-click', async () => 'None')
  ipcMain.handle('get-current-window-state', async () => 'maximized')
  ipcMain.handle('get-current-window-zoom-factor', async () => 1)
  ipcMain.on('set-window-zoom-factor', () => {})
  ipcMain.on('update-window-background-color', () => {})
  ipcMain.on('show-certificate-trust-dialog', () => {})
  ipcMain.on('log', (_: any, level: string, message: string) => {
    const fn = (console as any)[level] ?? console.log
    fn.call(console, `[desktop] ${message}`)
  })
  ipcMain.on('uncaught-exception', (_: any, error: Error) =>
    console.error('Uncaught exception', error)
  )
  ipcMain.on('send-error-report', (_: any, error: Error) =>
    console.error('Error report', error)
  )

  ipcMain.handle('open-external', async (_: any, url: string) => {
    try {
      await shell.openExternal(url)
      return true
    } catch (e) {
      log.error(`Call to openExternal failed: '${e}'`)
      return false
    }
  })

  ipcMain.handle('get-path', async (_: any, name: string) => app.getPath(name))
  ipcMain.handle('get-app-architecture', async () => 'arm64')
  ipcMain.handle('get-app-path', async () => app.getAppPath())
  ipcMain.handle('get-exec-path', async () => '/system/bin/app_process')
  ipcMain.handle('is-running-under-arm64-translation', async () => false)
  ipcMain.handle('move-to-applications-folder', async () => {})
  ipcMain.handle('move-to-trash', (_: any, path: string) => shell.trashItem(path))
  ipcMain.handle('show-item-in-folder', async (_: any, path: string) =>
    shell.showItemInFolder(path)
  )
  ipcMain.handle('confirm-reveal-directory', async () => false)
  ipcMain.on('unsafe-open-directory', (_: any, path: string) => {
    void shell.openPath(path)
  })
  ipcMain.on('select-all-window-contents', () => webContents.selectAll())
  ipcMain.on('dialog-did-open', () => {})
  ipcMain.handle('is-in-application-folder', async () => null)
  ipcMain.handle('resolve-proxy', async () => 'DIRECT')

  ipcMain.handle('show-save-dialog', async (_: any, options: any) => {
    const r = await dialog.showSaveDialog(options)
    return r.canceled ? null : r.filePath ?? null
  })
  ipcMain.handle('show-open-dialog', async (_: any, options: any) => {
    const r = await dialog.showOpenDialog(options)
    return r.canceled ? null : r.filePaths[0] ?? null
  })

  ipcMain.handle('is-window-focused', async () => document.hasFocus())
  ipcMain.on('focus-window', () => {})
  ipcMain.on('set-native-theme-source', (_: any, name: string) => {
    nativeTheme.themeSource = name
    nativeTheme.emit('updated')
  })
  ipcMain.handle('should-use-dark-colors', async () => nativeTheme.shouldUseDarkColors)

  ipcMain.handle('get-guid', () => getMainGUID())
  ipcMain.handle('save-guid', (_: any, guid: string) => saveGUIDFile(guid))

  ipcMain.handle('show-notification', async (_: any, title: string, body: string, userInfo?: any) => {
    const id = `n${Date.now()}${Math.floor(Math.random() * 1e6)}`
    await call('app.notify', title, body, id, userInfo ? JSON.stringify(userInfo) : '').catch(() => {})
    return id
  })
  ipcMain.handle('get-notifications-permission', async () =>
    call('app.notificationsPermission').catch(() => 'granted')
  )
  ipcMain.handle('request-notifications-permission', async () => {
    // Android asks on its own screen and answers later, so wait for the answer before the Options page looks again
    const first = await call('app.requestNotifications').catch(() => false)
    if (first) {
      return true
    }
    for (let i = 0; i < 240; i++) {
      await new Promise(r => setTimeout(r, 500))
      const p = await call('app.notificationsPermission').catch(() => 'denied')
      if (p === 'granted') {
        return true
      }
      if (p !== 'default') {
        return false
      }
    }
    return false
  })
  ipcMain.on('renderer-ready', () => {})
  ipcMain.on('will-quit', () => {})

  // HTML5 Notification isn't available in Android WebViews; route it to the
  // system notification tray.
  const NativeNotification: any = class {
    public static permission = 'granted'
    public static requestPermission() {
      return Promise.resolve('granted')
    }
    public onclick: null | (() => void) = null
    public onshow: null | (() => void) = null
    public onerror: null | (() => void) = null
    public constructor(title: string, o?: { body?: string }) {
      void call('app.notify', title, o?.body ?? '')
      setTimeout(() => this.onshow?.(), 0)
    }
    public close() {}
    public addEventListener(ev: string, fn: () => void) {
      if (ev === 'show') {
        setTimeout(fn, 0)
      }
    }
  }
  ;(window as any).Notification = NativeNotification

  // Ask for broader storage access at first launch so repositories can live
  // in normal folders such as Documents.
  const env = getNativeEnv()
  if (!env.hasAllFiles) {
    log.info('Shared storage access is not granted yet; using app storage')
  }
}

export { showFileBrowser }
