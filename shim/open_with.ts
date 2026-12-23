/**
 * The shared steps for opening a file or a folder in an editor app or in "other app".
 */
import { call } from './bridge'
import { showMessageBoxOverlay, showLayer, el } from './overlays'
import { promises as fsp } from './fs'

async function isFolder(path: string) {
  try {
    return (await fsp.stat(path)).isDirectory()
  } catch {
    return false
  }
}

/** Opens a file or a folder in an app. An app can't be handed a whole folder, so a folder gets a short how-to first. */
export async function openInApp(pkg: string, name: string, target: string) {
  if (await isFolder(target)) {
    const rel = target.replace(/^\/storage\/emulated\/0\/?/, '')
    const card = /^\/storage\/(?!emulated\/)[^/]+\/?/.exec(target)
    const shown = card ? target.slice(card[0].length) : rel
    const trail = shown ? shown.split('/').join('  ›  ') : '(top level)'
    const choice = await showMessageBoxOverlay({
      message: `Open this folder in ${name}`,
      detail:
        `${name} can't be handed a whole folder by another app, so you pick it inside ${name}.\n\n` +
        `1. Continue opens ${name}.\n` +
        `2. Choose Add folder (or Open folder).\n` +
        `3. In its file browser, go to the folder below, starting from ${card ? 'the SD card' : 'Internal storage'}.\n` +
        `4. Tap the tick button to open it.\n\n` +
        `Folder:\n${trail}\n\n` +
        `Full path: ${target}`,
      buttons: ['Continue', 'Cancel'],
      defaultId: 0,
      cancelId: 1,
    })
    if (choice !== 0) {
      return
    }
  }
  await call('app.openInEditor', pkg, target)
}

/** "Other app": Android's own chooser. */
export async function openInOtherApp(target: string) {
  await call('app.openWith', target)
}

/**
 * "Open with…" on a file: a list of the apps that can open it, drawn in the app's own theme.
 * "Other…" hands over to Android's own chooser, and so does a folder or an empty list.
 */
export async function openWithPicker(target: string) {
  if (await isFolder(target)) {
    await openInOtherApp(target)
    return
  }
  let apps: Array<{ pkg: string; cls: string; name: string; icon?: string }> = []
  try {
    apps = (await call('app.listOpenWith', target)) ?? []
  } catch (_) {}
  if (!apps.length) {
    await openInOtherApp(target)
    return
  }
  const backdrop = el('dialog', 'ghd-android-backdrop')
  const box = el('div', 'ghd-android-dialog')
  box.appendChild(el('h2', 'ghd-android-dialog-title', 'Open with'))
  const list = el('div', 'flump-pick-list')
  // starred apps stay at the top of the list, and the choice is remembered
  const KEY = 'flump.openwith.pinned'
  let pinned: string[] = []
  try {
    pinned = JSON.parse(localStorage.getItem(KEY) || '[]')
  } catch (_) {}
  const draw = () => {
    list.textContent = ''
    const ordered = [...apps].sort((x, y) => {
      const px = pinned.includes(x.pkg) ? 0 : 1
      const py = pinned.includes(y.pkg) ? 0 : 1
      return px - py || x.name.localeCompare(y.name)
    })
    for (const a of ordered) {
      const line = el('div', 'flump-pick-line')
      const row = el('button', 'flump-pick-row')
      if (a.icon) {
        const img = el('img')
        img.src = `data:image/png;base64,${a.icon}`
        img.alt = ''
        row.appendChild(img)
      } else {
        row.appendChild(el('span', 'flump-pick-noicon'))
      }
      row.appendChild(el('span', 'flump-pick-name', a.name))
      row.onclick = () => {
        backdrop.remove()
        void call('app.openWithApp', target, a.pkg, a.cls)
      }
      const isPinned = pinned.includes(a.pkg)
      const star = el('button', 'flump-pick-star', isPinned ? '★' : '☆')
      star.title = isPinned ? 'Unpin' : 'Pin to the top'
      if (isPinned) {
        star.classList.add('on')
      }
      star.onclick = () => {
        pinned = isPinned ? pinned.filter(p => p !== a.pkg) : [...pinned, a.pkg]
        try {
          localStorage.setItem(KEY, JSON.stringify(pinned))
        } catch (_) {}
        draw()
      }
      line.appendChild(row)
      line.appendChild(star)
      list.appendChild(line)
    }
  }
  draw()
  box.appendChild(list)
  const buttons = el('div', 'ghd-android-dialog-buttons')
  const other = el('button', 'ghd-android-btn', 'Other…')
  other.onclick = () => {
    backdrop.remove()
    void openInOtherApp(target)
  }
  const cancel = el('button', 'ghd-android-btn', 'Cancel')
  cancel.onclick = () => backdrop.remove()
  buttons.appendChild(other)
  buttons.appendChild(cancel)
  box.appendChild(buttons)
  backdrop.appendChild(box)
  showLayer(backdrop, () => backdrop.remove())
}
