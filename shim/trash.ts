/**
 * The app's own Trash. Android has none, so discarded changes and removed repositories are moved into a
 * folder the app keeps, and File > Trash lists them. Restore puts an item back where it came from.
 */
import { call } from './bridge'
import { showMessageBoxOverlay, showLayer, el } from './overlays'

type Entry = { id: string; path: string; name: string; time: number; dir: boolean; size: number }

function ago(t: number) {
  const m = Math.max(0, Math.round((Date.now() - t) / 60000))
  if (m < 1) return 'just now'
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  if (h < 24) return `${h} h ago`
  const d = Math.round(h / 24)
  return `${d} day${d === 1 ? '' : 's'} ago`
}

function sizeText(n: number) {
  if (n < 0) return ''
  if (n < 1024) return `${n} B`
  if (n < 1048576) return `${Math.round(n / 1024)} KB`
  return `${(n / 1048576).toFixed(1)} MB`
}

/** Where an item came from: its folder, without the storage prefix, as "Documents › GitHub". */
function fromText(path: string) {
  const parent = path.replace(/\/[^/]*$/, '').replace(/^\/storage\/emulated\/0\/?/, '').replace(/^\/storage\/[^/]+/, 'SD card').replace(/^\//, '')
  return parent ? `From ${parent.split('/').join(' › ')}` : 'From Internal storage'
}

/** Moves a file or folder into the Trash. */
export async function moveToTrash(path: string) {
  await call('trash.move', path)
}

async function restore(e: Entry) {
  let r: string = await call('trash.restore', e.id, '')
  if (r === 'exists') {
    const choice = await showMessageBoxOverlay({
      message: `“${e.name}” already exists there`,
      detail: `Something is already at\n${e.path}\n\nRestore next to it, or replace it. A replaced item goes to the Trash.`,
      buttons: ['Restore next to it', 'Replace', 'Cancel'],
      defaultId: 0,
      cancelId: 2,
    })
    if (choice === 2) return false
    r = await call('trash.restore', e.id, choice === 1 ? 'replace' : 'beside')
  }
  return String(r).startsWith('ok:')
}

/** File > Trash */
export async function showTrash() {
  const backdrop = el('dialog', 'ghd-android-backdrop')
  const box = el('div', 'ghd-android-dialog')
  box.appendChild(el('h2', 'ghd-android-dialog-title', 'Trash'))
  const note = el('p', 'ghd-android-dialog-detail', 'Items stay here for 30 days, then are deleted for good.')
  box.appendChild(note)
  const list = el('div', 'flump-trash-list')
  box.appendChild(list)
  const buttons = el('div', 'ghd-android-dialog-buttons')
  const emptyBtn = el('button', 'ghd-android-btn flump-trash-del', 'Empty Trash')
  const close = el('button', 'ghd-android-btn primary', 'Close')
  close.onclick = () => backdrop.remove()
  buttons.append(emptyBtn, close)
  box.appendChild(buttons)
  backdrop.appendChild(box)

  const draw = async () => {
    let items: Entry[] = []
    try {
      items = (await call('trash.list')) ?? []
    } catch (_) {}
    list.textContent = ''
    emptyBtn.disabled = items.length === 0
    if (!items.length) {
      list.appendChild(el('div', 'flump-trash-empty', 'The Trash is empty.'))
      return
    }
    for (const e of items) {
      const row = el('div', 'flump-trash-row')
      const info = el('div', 'flump-trash-info')
      const top = el('div', 'flump-trash-top')
      top.appendChild(el('div', 'flump-trash-name', `${e.dir ? '📁 ' : ''}${e.name}`))
      info.appendChild(top)
      info.appendChild(el('div', 'flump-trash-sub', fromText(e.path)))
      const back = el('button', 'ghd-android-btn primary', 'Restore')
      back.onclick = async () => {
        try {
          if (await restore(e)) await draw()
        } catch (err: any) {
          await showMessageBoxOverlay({ message: 'Could not restore', detail: String(err?.message ?? err), buttons: ['OK'] })
        }
      }
      const del = el('button', 'ghd-android-btn flump-trash-del', 'Delete')
      del.onclick = async () => {
        const c = await showMessageBoxOverlay({
          message: `Delete “${e.name}” for good?`,
          detail: 'This can’t be undone.',
          buttons: ['Delete', 'Cancel'],
          defaultId: 1,
          cancelId: 1,
        })
        if (c === 0) {
          await call('trash.delete', e.id)
          await draw()
        }
      }
      const acts = el('div', 'flump-trash-actions')
      acts.append(del, back)
      // the time sits in the middle of the row, level with the buttons
      row.append(info, el('div', 'flump-trash-time', [ago(e.time), sizeText(e.size)].filter(Boolean).join(' · ')), acts)
      list.appendChild(row)
    }
  }
  emptyBtn.onclick = async () => {
    const c = await showMessageBoxOverlay({
      message: 'Empty the Trash?',
      detail: 'Everything in it is deleted for good. This can’t be undone.',
      buttons: ['Empty Trash', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
    })
    if (c === 0) {
      await call('trash.empty')
      await draw()
    }
  }
  await draw()
  showLayer(backdrop, () => backdrop.remove())
}
