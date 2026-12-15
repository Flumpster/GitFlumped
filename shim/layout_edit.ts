/**
 * Edit layout mode: the drag bars between sections (sidebar, lists, diff) become big touch
 * handles, with a bar at the bottom to reset every section or finish.
 * Desktop's own drag code only listens for the mouse, so touch drags are passed on to it as
 * mouse events, which keeps its limits and saved sizes exactly as they are.
 */
let editing = false
let bar: HTMLElement | null = null
let dragging: { handle: HTMLElement; id: number } | null = null

const mouse = (type: string, x: number, y: number) =>
  new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 })

document.addEventListener(
  'pointerdown',
  e => {
    if (!editing || e.pointerType === 'mouse') {
      return
    }
    const handle = (e.target as HTMLElement | null)?.closest?.('.resize-handle') as HTMLElement | null
    if (!handle) {
      return
    }
    e.preventDefault()
    dragging = { handle, id: e.pointerId }
    try {
      handle.setPointerCapture(e.pointerId)
    } catch {}
    handle.dispatchEvent(mouse('mousedown', e.clientX, e.clientY))
  },
  true
)
document.addEventListener(
  'pointermove',
  e => {
    if (dragging && e.pointerId === dragging.id) {
      e.preventDefault()
      document.dispatchEvent(mouse('mousemove', e.clientX, e.clientY))
    }
  },
  true
)
const stop = (e: PointerEvent) => {
  if (dragging && e.pointerId === dragging.id) {
    document.dispatchEvent(mouse('mouseup', e.clientX, e.clientY))
    dragging = null
  }
}
document.addEventListener('pointerup', stop, true)
document.addEventListener('pointercancel', stop, true)

function resetAll() {
  document.querySelectorAll<HTMLElement>('.resizable-component > .resize-handle').forEach(h => {
    h.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }))
  })
}

function stopEditing() {
  editing = false
  document.documentElement.classList.remove('flump-layout-edit')
  bar?.remove()
  bar = null
}

export function editLayout() {
  if (editing) {
    return
  }
  editing = true
  document.documentElement.classList.add('flump-layout-edit')
  bar = document.createElement('div')
  bar.className = 'flump-layout-bar'
  const text = document.createElement('span')
  text.textContent = 'Drag the blue bars'
  const reset = document.createElement('button')
  reset.type = 'button'
  reset.className = 'ghd-android-btn'
  reset.textContent = 'Reset to default'
  reset.onclick = resetAll
  const done = document.createElement('button')
  done.type = 'button'
  done.className = 'ghd-android-btn primary'
  done.textContent = 'Done'
  done.onclick = stopEditing
  bar.append(text, reset, done)
  document.body.appendChild(bar)
}

;(window as any).__flumpEditLayout = editLayout
;(window as any).__flumpResetLayout = resetAll
