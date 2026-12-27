/**
 * Tiny DOM overlays that replace native OS UI Electron used to provide:
 * context menus, message boxes and the folder/file picker.
 */
import { getNativeEnv, call } from './bridge'
import { promises as fsp } from './fs'

let lastX = 20
let lastY = 20
document.addEventListener(
  'pointerdown',
  e => {
    lastX = e.clientX
    lastY = e.clientY
  },
  true
)
document.addEventListener(
  'contextmenu',
  e => {
    lastX = e.clientX
    lastY = e.clientY
  },
  true
)

// Desktop's own dialogs live in the browser's top layer, so our overlays must
// be modal dialogs too or they open behind them.
export function showLayer(d: HTMLElement, onBack?: () => void) {
  ;(d as any).__flumpBack = onBack
  d.addEventListener('cancel', e => e.preventDefault())
  document.body.appendChild(d)
  try {
    ;(d as HTMLDialogElement).showModal()
  } catch (_) {}
}

// Android's Back button closes the popup on top. One that has nothing safe to close with (a download
// in progress, say) lets Back send the app to the background as usual.
;(window as any).__flumpOverlayBack = () => {
  const all = document.querySelectorAll('dialog.ghd-android-backdrop')
  const back = (all[all.length - 1] as any)?.__flumpBack
  if (!back) {
    return false
  }
  back()
  return true
}

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls?: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  if (cls) {
    e.className = cls
  }
  if (text !== undefined) {
    e.textContent = text
  }
  return e
}

/** Remove access-key markers: "&File" -> "File", "&&" -> "&". */
export function stripMnemonic(label: string) {
  return label.replace(/&(.)/g, '$1')
}

// ------------------------------ context menu -------------------------------

/** "CmdOrCtrl+Shift+N" is shown as "Ctrl+Shift+N". */
function showKeys(a: string) {
  return a.replace(/CommandOrControl|CmdOrCtrl|Command|Cmd|Control/gi, 'Ctrl').replace(/Option/gi, 'Alt')
}

export function showPopupMenu(items: any[], onClose: () => void) {
  const backdrop = el('dialog', 'ghd-android-backdrop ghd-android-transparent')
  const menu = el('div', 'ghd-android-menu')
  backdrop.appendChild(menu)
  let done = false
  showLayer(backdrop, () => close())
  const close = () => {
    if (done) {
      return
    }
    done = true
    window.removeEventListener('resize', place)
    backdrop.remove()
    onClose()
  }

  const render = (list: any[], parent: any[] | null, title?: string) => {
    menu.textContent = ''
    if (parent) {
      const back = el('button', 'ghd-android-menu-item ghd-android-menu-back', `‹  ${title ?? 'Back'}`)
      back.onclick = e => {
        e.stopPropagation()
        render(parent, null)
      }
      menu.appendChild(back)
    }
    for (const item of list) {
      if (item.visible === false) {
        continue
      }
      if (item.type === 'separator') {
        menu.appendChild(el('div', 'ghd-android-menu-sep'))
        continue
      }
      const b = el('button', 'ghd-android-menu-item')
      const mark = el('span', 'ghd-android-menu-check', item.checked ? '✓' : '')
      const label = el('span', 'ghd-android-menu-label', stripMnemonic(item.label ?? ''))
      b.append(mark, label)
      const keys = item.accelerator ?? item.shortcutLabel
      if (keys && !item.submenu) {
        b.appendChild(el('span', 'ghd-android-menu-keys', showKeys(String(keys))))
      }
      if (item.submenu) {
        b.appendChild(el('span', 'ghd-android-menu-arrow', '›'))
      }
      if (item.enabled === false) {
        b.disabled = true
      }
      b.onclick = e => {
        e.stopPropagation()
        if (item.submenu) {
          render(item.submenu.items, list, stripMnemonic(item.label ?? ''))
        } else {
          // Electron reports the chosen item before the menu's close callback.
          try {
            item.click({}, undefined, undefined)
          } finally {
            close()
          }
        }
      }
      menu.appendChild(b)
    }
  }
  render(items, null)

  // The page can be zoomed (CSS zoom on the root), which scales left, top and sizes. So the menu is
  // put roughly where the finger was, measured on the real screen, and then nudged onto the screen.
  function place() {
    const z = Number((document.documentElement.style as any).zoom) || 1
    menu.style.maxHeight = `${(innerHeight - 16) / z}px`
    menu.style.left = `${lastX / z}px`
    menu.style.top = `${lastY / z}px`
    const r = menu.getBoundingClientRect()
    const wantX = Math.max(8, Math.min(r.left, innerWidth - r.width - 8))
    const wantY = Math.max(8, Math.min(r.top, innerHeight - r.height - 8))
    menu.style.left = `${parseFloat(menu.style.left) + (wantX - r.left) / z}px`
    menu.style.top = `${parseFloat(menu.style.top) + (wantY - r.top) / z}px`
  }
  place()
  // A menu opened while the keyboard is up (long press in a list with a search box) was sized for the
  // shorter window, which cut off its last items such as Remove. Size it again when the window changes.
  window.addEventListener('resize', place)

  backdrop.addEventListener('pointerdown', e => {
    if (e.target === backdrop) {
      close()
    }
  })
  new MutationObserver(place).observe(menu, { childList: true })
}

// ------------------------------- message box -------------------------------

export function showMessageBoxOverlay(o: {
  message?: string
  detail?: string
  title?: string
  buttons?: string[]
  defaultId?: number
  cancelId?: number
}): Promise<number> {
  return new Promise(resolve => {
    const backdrop = el('dialog', 'ghd-android-backdrop')
    const box = el('div', 'ghd-android-dialog')
    if (o.message || o.title) {
      box.appendChild(el('h2', 'ghd-android-dialog-title', o.message ?? o.title))
    }
    if (o.detail) {
      box.appendChild(el('p', 'ghd-android-dialog-detail', o.detail))
    }
    const row = el('div', 'ghd-android-dialog-buttons')
    const buttons = o.buttons?.length ? o.buttons : ['OK']
    buttons.forEach((label, i) => {
      const b = el('button', 'ghd-android-btn', stripMnemonic(label))
      if (i === (o.defaultId ?? 0)) {
        b.classList.add('primary')
      }
      b.onclick = () => {
        backdrop.remove()
        resolve(i)
      }
      row.appendChild(b)
    })
    box.appendChild(row)
    backdrop.appendChild(box)
    // Back means the cancel button. With several buttons and none that cancels, it does nothing.
    const cancel =
      o.cancelId ?? (buttons.length === 1 ? 0 : buttons.findIndex(b => /^(cancel|no|later|close)$/i.test(stripMnemonic(b))))
    showLayer(backdrop, () => {
      if (cancel >= 0) {
        backdrop.remove()
        resolve(cancel)
      }
    })
  })
}

// ---------------------------------- logs -----------------------------------

/** Shows the app's logs in a dialog, with Copy and Share. Nothing is saved anywhere. */
export function showLogsOverlay(text: string, onCopy: () => void, onShare: () => void, onClear?: () => Promise<void>, title = 'Logs') {
  const backdrop = el('dialog', 'ghd-android-backdrop')
  const box = el('div', 'ghd-android-dialog ghd-android-logs')
  const head = el('div', 'ghd-android-logs-head')
  head.appendChild(el('h2', 'ghd-android-dialog-title', title))
  const pre = el('pre', 'ghd-android-logs-text', text)
  if (onClear) {
    const clear = el('button', 'ghd-android-btn', 'Clear')
    clear.onclick = async () => {
      try {
        await onClear()
      } catch (_) {}
      pre.textContent = 'The logs are cleared. New lines will show here next time you open it.'
    }
    head.appendChild(clear)
  }
  box.appendChild(head)
  box.appendChild(pre)
  const row = el('div', 'ghd-android-dialog-buttons')
  const copy = el('button', 'ghd-android-btn', 'Copy')
  copy.onclick = () => {
    onCopy()
    copy.textContent = 'Copied'
  }
  const share = el('button', 'ghd-android-btn', 'Share')
  share.onclick = () => onShare()
  const close = el('button', 'ghd-android-btn primary', 'Close')
  close.onclick = () => backdrop.remove()
  row.append(copy, share, close)
  box.appendChild(row)
  backdrop.appendChild(box)
  showLayer(backdrop, () => backdrop.remove())
  // newest lines are at the bottom of each file, start there
  pre.scrollTop = 0
}

// ------------------------------ file browser -------------------------------

export function showFileBrowser(o: {
  mode: 'directory' | 'file' | 'save'
  title?: string
  defaultPath?: string
}): Promise<string | null> {
  const env = getNativeEnv()
  return new Promise(resolve => {
    const backdrop = el('dialog', 'ghd-android-backdrop')
    const box = el('div', 'ghd-android-dialog ghd-android-browser')
    backdrop.appendChild(box)
    box.appendChild(
      el(
        'h2',
        'ghd-android-dialog-title',
        o.title ??
          (o.mode === 'directory'
            ? 'Choose a folder'
            : o.mode === 'save'
            ? 'Save as'
            : 'Choose a file')
      )
    )

    const pathInput = el('input', 'ghd-android-path')
    pathInput.type = 'text'
    pathInput.spellcheck = false
    pathInput.autocapitalize = 'off'
    const shortcuts = el('div', 'ghd-android-shortcuts')
    const list = el('div', 'ghd-android-filelist')
    const status = el('div', 'ghd-android-status')
    const nameInput = el('input', 'ghd-android-path')
    nameInput.type = 'text'
    nameInput.placeholder = 'File name'
    nameInput.autocapitalize = 'off'

    const mkBtn = (label: string, fn: () => void, cls = '') => {
      const b = el('button', `ghd-android-btn ${cls}`, label)
      b.onclick = fn
      return b
    }

    let current = env.sdcard
    const finish = (r: string | null) => {
      backdrop.remove()
      resolve(r)
    }

    const load = async (dir: string) => {
      status.textContent = ''
      try {
        const real = await fsp.realpath(dir)
        const entries = (await fsp.readdir(real, { withFileTypes: true })) as any[]
        current = real
        pathInput.value = real
        list.textContent = ''
        const up = el('button', 'ghd-android-file dir', '↰  ..')
        up.onclick = () => load(real.replace(/\/[^/]*$/, '') || '/')
        list.appendChild(up)
        entries
          .filter(e => e.isDirectory() || (o.mode !== 'directory' && !e.isDirectory()))
          .sort(
            (a, b) =>
              Number(b.isDirectory()) - Number(a.isDirectory()) ||
              a.name.localeCompare(b.name)
          )
          .forEach(e => {
            const isDir = e.isDirectory()
            const b = el('button', `ghd-android-file ${isDir ? 'dir' : ''}`, `${isDir ? '📁' : '📄'}  ${e.name}`)
            b.onclick = () => {
              const full = `${real === '/' ? '' : real}/${e.name}`
              if (isDir) {
                load(full)
              } else if (o.mode === 'file') {
                finish(full)
              } else {
                nameInput.value = e.name
              }
            }
            list.appendChild(b)
          })
      } catch (e: any) {
        status.textContent = `Can’t open ${dir}: ${e?.message ?? e}`
      }
    }

    pathInput.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        void load(pathInput.value)
      }
    })

    shortcuts.appendChild(mkBtn('Shared storage', () => load(env.sdcard)))
    shortcuts.appendChild(mkBtn('App storage', () => load(env.documents.startsWith(env.filesDir) ? env.documents : `${env.filesDir}/Documents`)))
    if (!env.hasAllFiles) {
      shortcuts.appendChild(
        mkBtn('Allow all files…', () => {
          void call('app.requestAllFiles')
        })
      )
    }

    box.append(shortcuts, pathInput, list, status)
    if (o.mode === 'save') {
      nameInput.value = (o.defaultPath ?? '').split('/').pop() ?? ''
      box.appendChild(nameInput)
    }

    const row = el('div', 'ghd-android-dialog-buttons')
    row.appendChild(mkBtn('Cancel', () => finish(null)))
    if (o.mode === 'directory') {
      row.appendChild(mkBtn('Select this folder', () => finish(current), 'primary'))
    } else if (o.mode === 'save') {
      row.appendChild(
        mkBtn(
          'Save',
          () => nameInput.value && finish(`${current}/${nameInput.value}`),
          'primary'
        )
      )
    }
    box.appendChild(row)
    showLayer(backdrop, () => finish(null))

    const start =
      o.defaultPath && o.mode !== 'save' ? o.defaultPath : o.defaultPath ? o.defaultPath.replace(/\/[^/]*$/, '') : env.documents
    void load(start).then(() => {
      if (!current || status.textContent) {
        void load(env.filesDir)
      }
    })
  })
}
