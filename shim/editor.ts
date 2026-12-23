/**
 * The built-in editor: a full screen editor (CodeMirror 6) with a file tree for the repository,
 * tabs, syntax colours, find and replace, and an extra keys row for the Android keyboard.
 * It reads and writes the repository files directly, so nothing has to be handed to another app.
 * Colours follow the app's own theme (dark or light), live.
 */
import { EditorState, Compartment, Transaction } from '@codemirror/state'
import {
  EditorView, keymap, lineNumbers, highlightActiveLineGutter, highlightSpecialChars, drawSelection,
  dropCursor, rectangularSelection, crosshairCursor, highlightActiveLine,
} from '@codemirror/view'
import * as cmd from '@codemirror/commands'
import { openSearchPanel, closeSearchPanel, gotoLine, highlightSelectionMatches, searchKeymap } from '@codemirror/search'
import {
  StreamLanguage, foldGutter, indentOnInput, syntaxHighlighting, defaultHighlightStyle, bracketMatching, foldKeymap,
} from '@codemirror/language'
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from '@codemirror/autocomplete'
import { shell as shellMode } from '@codemirror/legacy-modes/mode/shell'
import { javascript } from '@codemirror/lang-javascript'
import { python } from '@codemirror/lang-python'
import { markdown } from '@codemirror/lang-markdown'
import { json } from '@codemirror/lang-json'
import { css } from '@codemirror/lang-css'
import { html } from '@codemirror/lang-html'
import { xml } from '@codemirror/lang-xml'
import { yaml } from '@codemirror/lang-yaml'
import { java } from '@codemirror/lang-java'
import { cpp } from '@codemirror/lang-cpp'
import { oneDark } from '@codemirror/theme-one-dark'
import { promises as fsp } from './fs'
import { webContents } from './electron'

interface Doc {
  path: string
  name: string
  state: EditorState
  dirty: boolean
  /** when the file was last changed on disk, as of opening or the last save here */
  mtime: number
}

const mtimeOf = async (path: string) => {
  try {
    return (await fsp.stat(path)).mtimeMs
  } catch {
    return 0
  }
}

const MAX_BYTES = 2 * 1024 * 1024
const wrapComp = new Compartment()
const themeComp = new Compartment()

let root: HTMLElement | null = null
let view: EditorView | null = null
let docs: Doc[] = []
let cur: Doc | null = null
let repoRoot = ''
let wrapping = false
let fontSize = 15
const MAX_FONT = 22
let themeWatch: MutationObserver | null = null
// when the keyboard opens the editor gets shorter, so bring the cursor back into view
const keepCursorVisible = () => {
  for (const ms of [50, 250, 500]) {
    setTimeout(() => {
      if (view && view.hasFocus) {
        view.dispatch({ effects: EditorView.scrollIntoView(view.state.selection.main.head, { y: 'nearest', yMargin: 24 }) })
      }
    }, ms)
  }
}
const expanded = new Set<string>()
let ctrl = false
let shift = false
const keyBtns: Record<string, HTMLElement> = {}

const $ = (sel: string) => root!.querySelector(sel) as HTMLElement
const isDark = () => document.body.classList.contains('theme-dark')
const base = (p: string) => p.replace(/\/+$/, '').split('/').pop() || p
const parent = (p: string) => p.replace(/\/+$/, '').replace(/\/[^/]*$/, '') || '/'

try {
  fontSize = Math.min(MAX_FONT, Number(localStorage.getItem('flump.editor.size')) || 15)
  wrapping = localStorage.getItem('flump.editor.wrap') === '1'
} catch {
  // keep the default
}

function langFor(name: string): any {
  const ext = (name.split('.').pop() || '').toLowerCase()
  switch (ext) {
    case 'js': case 'mjs': case 'cjs': return javascript({ jsx: true })
    case 'jsx': return javascript({ jsx: true })
    case 'ts': case 'mts': case 'cts': return javascript({ typescript: true })
    case 'tsx': return javascript({ typescript: true, jsx: true })
    case 'py': return python()
    case 'md': case 'markdown': return markdown()
    case 'json': case 'jsonc': return json()
    case 'css': case 'scss': return css()
    case 'html': case 'htm': return html()
    case 'xml': case 'svg': case 'plist': return xml()
    case 'yml': case 'yaml': return yaml()
    case 'java': case 'kt': case 'gradle': return java()
    case 'c': case 'h': case 'cpp': case 'cc': case 'hpp': return cpp()
    case 'sh': case 'bash': case 'zsh': return StreamLanguage.define(shellMode)
    default: return []
  }
}

/** Dark or light, in the app's own colours. */
function themeFor(dark: boolean): any {
  const own = EditorView.theme(
    {
      '&': { backgroundColor: 'var(--background-color)', color: 'var(--text-color)' },
      '.cm-gutters': {
        backgroundColor: 'var(--box-background-color, var(--background-color))',
        color: 'var(--text-secondary-color)',
        border: 'none',
      },
      '.cm-activeLine': { backgroundColor: dark ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.05)' },
      '.cm-activeLineGutter': { backgroundColor: dark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.08)' },
      '.cm-panels': {
        backgroundColor: 'var(--box-background-color, var(--background-color))',
        color: 'var(--text-color)',
      },
    },
    { dark }
  )
  return dark ? [oneDark, own] : [own]
}

// The usual editor features. (Not the `codemirror` package: Desktop's own diff view uses an older
// package with that name, so this is put together from the separate @codemirror ones.)
const setup: any[] = [
  lineNumbers(),
  highlightActiveLineGutter(),
  highlightSpecialChars(),
  cmd.history(),
  foldGutter(),
  drawSelection(),
  dropCursor(),
  EditorState.allowMultipleSelections.of(true),
  indentOnInput(),
  syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
  bracketMatching(),
  closeBrackets(),
  autocompletion(),
  rectangularSelection(),
  crosshairCursor(),
  highlightActiveLine(),
  highlightSelectionMatches(),
  keymap.of([
    ...closeBracketsKeymap,
    ...cmd.defaultKeymap,
    ...searchKeymap,
    ...cmd.historyKeymap,
    ...foldKeymap,
    ...completionKeymap,
  ]),
]

function extensionsFor(name: string): any[] {
  return [
    ...setup,
    keymap.of([
      cmd.indentWithTab,
      { key: 'Mod-s', run: () => (void save(), true) },
    ]),
    // Android keyboards type through composition, which the beforeinput hook below doesn't see, so CTRL
    // and SHFT are also applied here, where CodeMirror reports every typed character
    EditorView.inputHandler.of((v, from, to, text) => {
      if (text.length !== 1 || !/\S/.test(text)) {
        return false
      }
      if (ctrl) {
        doCombo(text)
        setMod('ctrl', false)
        setMod('shift', false)
        return true
      }
      if (shift) {
        v.dispatch({ changes: { from, to, insert: text.toUpperCase() }, selection: { anchor: from + 1 }, userEvent: 'input.type' })
        setMod('shift', false)
        return true
      }
      return false
    }),
    langFor(name),
    wrapComp.of(wrapping ? EditorView.lineWrapping : []),
    themeComp.of(themeFor(isDark())),
    EditorView.updateListener.of(u => {
      if (u.docChanged && cur && !u.transactions.some(t => t.annotation(Transaction.userEvent) === 'flump.load')) {
        if (!cur.dirty) {
          cur.dirty = true
          drawTabs()
          drawTree()
          updateButtons()
        }
      }
      const p = u.state.selection.main.head
      const l = u.state.doc.lineAt(p)
      const pos = root?.querySelector('#flump-ed-pos')
      if (pos) {
        pos.textContent = `Ln ${l.number}, Col ${p - l.from + 1}`
      }
    }),
  ]
}

function toast(text: string) {
  if (!root) {
    return
  }
  const t = document.createElement('div')
  t.className = 'flump-ed-toast'
  t.textContent = text
  root.appendChild(t)
  setTimeout(() => t.remove(), 3500)
}

/** A small question inside the editor. Resolves to the index of the button pressed. */
function ask(message: string, buttons: string[]): Promise<number> {
  return new Promise(resolve => {
    const wrap = document.createElement('div')
    wrap.className = 'flump-ed-modal'
    const box = document.createElement('div')
    box.className = 'flump-ed-box'
    const p = document.createElement('p')
    p.textContent = message
    const row = document.createElement('div')
    row.className = 'flump-ed-row'
    buttons.forEach((b, i) => {
      const btn = document.createElement('button')
      btn.className = 'ghd-android-btn' + (i === 0 ? ' primary' : '')
      btn.textContent = b
      btn.onclick = () => {
        wrap.remove()
        resolve(i)
      }
      row.appendChild(btn)
    })
    box.append(p, row)
    wrap.appendChild(box)
    root!.appendChild(wrap)
  })
}

async function findRepoRoot(start: string): Promise<string> {
  let dir = start
  for (let i = 0; i < 14 && dir && dir !== '/'; i++) {
    try {
      await fsp.stat(`${dir}/.git`)
      return dir
    } catch {
      dir = parent(dir)
    }
  }
  return start
}

function updateButtons() {
  if (!root) {
    return
  }
  ;($('#flump-ed-save') as HTMLButtonElement).disabled = !cur?.dirty
  const lang = $('#flump-ed-lang')
  lang.textContent = cur ? cur.path.replace(repoRoot + '/', '') : ''
}

function drawTabs() {
  if (!root) {
    return
  }
  const tabs = $('#flump-ed-tabs')
  tabs.innerHTML = ''
  for (const d of docs) {
    const t = document.createElement('div')
    t.className = 'flump-ed-tab' + (d === cur ? ' sel' : '')
    const n = document.createElement('span')
    n.textContent = d.name
    const dot = document.createElement('span')
    dot.className = 'flump-ed-dot'
    dot.style.visibility = d.dirty ? 'visible' : 'hidden'
    const x = document.createElement('span')
    x.className = 'flump-ed-x'
    x.textContent = '×'
    x.onclick = e => {
      e.stopPropagation()
      void closeDoc(d)
    }
    t.append(n, dot, x)
    t.onclick = () => switchTo(d)
    tabs.appendChild(t)
    if (d === cur) {
      t.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
  }
}

async function renderDir(container: HTMLElement, dir: string, depth: number) {
  let entries: any[] = []
  try {
    entries = (await fsp.readdir(dir, { withFileTypes: true })) as any[]
  } catch {
    return
  }
  entries = entries.filter(e => e.name !== '.git')
  entries.sort((a, b) => {
    const da = a.isDirectory() ? 0 : 1
    const db = b.isDirectory() ? 0 : 1
    return da - db || a.name.localeCompare(b.name)
  })
  for (const e of entries) {
    const full = `${dir}/${e.name}`
    const row = document.createElement('div')
    row.style.paddingLeft = `${10 + depth * 16}px`
    if (e.isDirectory()) {
      row.className = 'flump-ed-row-item dir'
      const label = document.createElement('span')
      label.textContent = '▸ ' + e.name
      row.appendChild(label)
      const kids = document.createElement('div')
      const show = async (open: boolean) => {
        label.textContent = (open ? '▾ ' : '▸ ') + e.name
        kids.innerHTML = ''
        if (open) {
          expanded.add(full)
          await renderDir(kids, full, depth + 1)
        } else {
          expanded.delete(full)
        }
      }
      row.onclick = () => void show(!expanded.has(full))
      container.append(row, kids)
      if (expanded.has(full)) {
        void show(true)
      }
    } else {
      const d = docs.find(x => x.path === full)
      row.className = 'flump-ed-row-item' + (cur?.path === full ? ' sel' : '')
      const label = document.createElement('span')
      label.textContent = e.name
      const dot = document.createElement('span')
      dot.className = 'flump-ed-dot'
      dot.style.visibility = d?.dirty ? 'visible' : 'hidden'
      row.append(label, dot)
      row.onclick = () => {
        void openFile(full)
        if (window.innerWidth < 800) {
          root!.classList.remove('tree-open')
        }
      }
      container.appendChild(row)
    }
  }
}

function drawTree() {
  if (!root) {
    return
  }
  const tree = $('#flump-ed-tree')
  const keep = tree.scrollTop
  tree.innerHTML = ''
  const head = document.createElement('div')
  head.className = 'flump-ed-treehead'
  head.textContent = base(repoRoot)
  tree.appendChild(head)
  const body = document.createElement('div')
  tree.appendChild(body)
  void renderDir(body, repoRoot, 0).then(() => {
    tree.scrollTop = keep
  })
}

function switchTo(d: Doc) {
  if (!view) {
    return
  }
  if (cur) {
    cur.state = view.state
  }
  cur = d
  view.setState(d.state)
  view.dispatch({ effects: [wrapComp.reconfigure(wrapping ? EditorView.lineWrapping : []), themeComp.reconfigure(themeFor(isDark()))] })
  drawTabs()
  drawTree()
  updateButtons()
}

// a fast second tap must not open the same file in a second tab
const opening = new Set<string>()
async function openFile(path: string) {
  if (opening.has(path)) {
    return
  }
  opening.add(path)
  try {
    await openFileNow(path)
  } finally {
    opening.delete(path)
  }
}

async function openFileNow(path: string) {
  const have = docs.find(d => d.path === path)
  if (have) {
    switchTo(have)
    return
  }
  let text = ''
  let mtime = 0
  try {
    const st = await fsp.stat(path)
    mtime = st.mtimeMs
    if (st.size > MAX_BYTES) {
      await ask('That file is too big to edit here (over 2 MB).', ['OK'])
      return
    }
    text = String(await fsp.readFile(path, 'utf8'))
  } catch {
    toast('Could not open that file.')
    return
  }
  if (text.includes('\u0000')) {
    await ask("This file contains binary data, so it can't be edited here.", ['OK'])
    return
  }
  if (text.includes('\uFFFD')) {
    // saving would replace the bytes that aren't UTF-8 with a placeholder and damage the file
    await ask("This file isn't plain UTF-8 text, so it can't be edited here without damaging it.", ['OK'])
    return
  }
  // Windows line endings stay Windows line endings: otherwise saving would change every line of the file in git
  const crlf = text.includes('\r\n')
  const name = base(path)
  const d: Doc = {
    path,
    name,
    state: EditorState.create({
      doc: text,
      extensions: crlf ? [...extensionsFor(name), EditorState.lineSeparator.of('\r\n')] : extensionsFor(name),
    }),
    dirty: false,
    mtime,
  }
  docs.push(d)
  switchTo(d)
}

async function saveDoc(d: Doc): Promise<boolean> {
  // sliceDoc joins the lines with the file's own line ending
  const text = (d === cur && view ? view.state : d.state).sliceDoc()
  // If the file was changed by something else since it was opened (switching branch does that), ask first
  const onDisk = await mtimeOf(d.path)
  if (onDisk !== 0 && d.mtime !== 0 && onDisk !== d.mtime) {
    let disk: string | null = null
    try {
      disk = String(await fsp.readFile(d.path, 'utf8'))
    } catch {
      disk = null
    }
    if (disk !== null && disk !== text) {
      const choice = await ask(
        `${d.name} has changed on the device since you opened it, for example by switching branch. Replace it with your version?`,
        ['Cancel', 'Replace']
      )
      if (choice !== 1) {
        return false
      }
    }
  }
  try {
    await fsp.writeFile(d.path, text, 'utf8')
    d.mtime = await mtimeOf(d.path)
    d.dirty = false
    return true
  } catch {
    toast(`Could not save ${d.name}.`)
    return false
  }
}

async function save() {
  if (!cur) {
    return
  }
  if (await saveDoc(cur)) {
    drawTabs()
    drawTree()
    updateButtons()
    // Desktop refreshes the changed files when the window comes to the front
    webContents.send('focus')
  }
}

async function closeDoc(d: Doc) {
  if (d.dirty) {
    const a = await ask(`Save changes to ${d.name}?`, ['Save', "Don't save", 'Cancel'])
    if (a === 2) {
      return
    }
    if (a === 0 && !(await saveDoc(d))) {
      return
    }
  }
  const i = docs.indexOf(d)
  docs.splice(i, 1)
  if (d === cur) {
    cur = null
    const next = docs[Math.min(i, docs.length - 1)]
    if (next) {
      switchTo(next)
    } else if (view) {
      view.setState(EditorState.create({ doc: '', extensions: [...extensionsFor(''), EditorState.readOnly.of(true)] }))
      drawTabs()
      drawTree()
      updateButtons()
    }
  } else {
    drawTabs()
    drawTree()
  }
}

/** Closes the editor. Returns false if the person cancelled. */
let closing: Promise<boolean> | null = null
function closeEditor(): Promise<boolean> {
  closing = closing ?? closeEditorNow().finally(() => (closing = null))
  return closing
}

async function closeEditorNow(): Promise<boolean> {
  if (cur && view) {
    cur.state = view.state
  }
  const dirty = docs.filter(d => d.dirty)
  if (dirty.length) {
    const a = await ask(`${dirty.length} file${dirty.length > 1 ? 's have' : ' has'} unsaved changes.`, ['Save all', "Don't save", 'Cancel'])
    if (a === 2) {
      return false
    }
    if (a === 0) {
      for (const d of dirty) {
        if (!(await saveDoc(d))) {
          return false
        }
      }
    }
  }
  window.removeEventListener('resize', keepCursorVisible)
  themeWatch?.disconnect()
  themeWatch = null
  view?.destroy()
  view = null
  root?.remove()
  root = null
  docs = []
  cur = null
  expanded.clear()
  document.documentElement.classList.remove('flump-editor-open')
  window.dispatchEvent(new Event('flump-viewport'))
  webContents.send('focus')
  return true
}

const setMod = (name: 'ctrl' | 'shift', v: boolean) => {
  if (name === 'ctrl') {
    ctrl = v
  } else {
    shift = v
  }
  keyBtns[name]?.classList.toggle('on', v)
}
const run = (f: (v: EditorView) => any) => {
  if (view) {
    f(view)
    view.focus()
  }
}
// only one of Find and Go to line is open at a time
const closeGoto = () => {
  ;(root?.querySelector('.cm-gotoLine button[name=close]') as HTMLElement | null)?.click()
}
// undo and redo leave the keyboard as it is (up stays up, down stays down)
const runKeep = (f: (v: EditorView) => any) => {
  if (view) {
    f(view)
  }
}
const combos: Record<string, (v: EditorView) => any> = {
  a: cmd.selectAll, z: cmd.undo, y: cmd.redo, f: openSearchPanel, g: gotoLine, '/': cmd.toggleComment,
  d: cmd.copyLineDown, k: cmd.deleteLine, ']': cmd.indentMore, '[': cmd.indentLess,
  s: () => void save(),
  c: () => document.execCommand('copy'),
  x: () => document.execCommand('cut'),
  v: v => void navigator.clipboard?.readText().then(t => v.dispatch(v.state.replaceSelection(t))).catch(() => {}),
}
const doCombo = (k: string) => {
  // CTRL and SHFT together: Ctrl+Shift+Z is redo
  const f = shift && k.toLowerCase() === 'z' ? combos.y : combos[k.toLowerCase()]
  if (!f || !view) {
    return false
  }
  f(view)
  return true
}
const arrows: Record<string, Array<(v: EditorView) => any>> = {
  '←': [cmd.cursorCharLeft, cmd.selectCharLeft, cmd.cursorGroupLeft, cmd.selectGroupLeft],
  '→': [cmd.cursorCharRight, cmd.selectCharRight, cmd.cursorGroupRight, cmd.selectGroupRight],
  '↑': [cmd.cursorLineUp, cmd.selectLineUp, cmd.cursorLineUp, cmd.selectLineUp],
  '↓': [cmd.cursorLineDown, cmd.selectLineDown, cmd.cursorLineDown, cmd.selectLineDown],
  Home: [cmd.cursorLineBoundaryBackward, cmd.selectLineBoundaryBackward, cmd.cursorLineBoundaryBackward, cmd.selectLineBoundaryBackward],
  End: [cmd.cursorLineBoundaryForward, cmd.selectLineBoundaryForward, cmd.cursorLineBoundaryForward, cmd.selectLineBoundaryForward],
}

function buildKeys() {
  const row = $('#flump-ed-keys')
  type K = string | [string, () => void, ('ctrl' | 'shift')?]
  const keys: K[] = [
    ['CTRL', () => { setMod('ctrl', !ctrl); view?.focus() }, 'ctrl'],
    ['⇥', () => { run(shift ? cmd.indentLess : cmd.insertTab); setMod('shift', false) }],
    ['SHFT', () => { setMod('shift', !shift); view?.focus() }, 'shift'],
    ['↶', () => runKeep(cmd.undo)],
    ['↷', () => runKeep(cmd.redo)],
    ['Find', () => { closeGoto(); runKeep(openSearchPanel) }],
    ['Save', () => void save()],
    ['ESC', () => { if (view) { closeSearchPanel(view) } setMod('ctrl', false); setMod('shift', false); view?.focus() }],
    '|', '{', '}', '[', ']', '(', ')', '<', '>', '|',
    '←', '→', '↑', '↓', 'Home', 'End', '|',
    ';', ':', '"', "'", '`', '/', '\\', '=', '#', '*', '_', '$', '+', '-', '&', '!', '?', '@', '%', '|',
  ]
  for (const k of keys) {
    if (k === '|') {
      const s = document.createElement('div')
      s.className = 'flump-ed-sep'
      row.appendChild(s)
      continue
    }
    const [label, fn, name] = Array.isArray(k) ? k : [k, null, undefined]
    const b = document.createElement('button')
    b.textContent = label
    // keep the Android keyboard and the cursor where they are
    b.onpointerdown = e => e.preventDefault()
    b.onclick = () => {
      if (fn) {
        fn()
        // CTRL and SHFT last for one key press, so any other button clears them
        if (!name) {
          setMod('ctrl', false)
          setMod('shift', false)
        }
        return
      }
      if (arrows[label]) {
        run(arrows[label][(shift ? 1 : 0) + (ctrl ? 2 : 0)])
        setMod('shift', false)
        setMod('ctrl', false)
        return
      }
      if (ctrl && doCombo(label)) {
        setMod('ctrl', false)
        setMod('shift', false)
        view?.focus()
        return
      }
      setMod('ctrl', false)
      setMod('shift', false)
      if (view) {
        view.dispatch(view.state.replaceSelection(label))
        view.focus()
      }
    }
    if (name) {
      keyBtns[name] = b
    }
    row.appendChild(b)
  }
}

function build() {
  root = document.createElement('div')
  root.className = 'flump-ed'
  root.innerHTML = `
    <div class="flump-ed-bar">
      <button id="flump-ed-tree-btn" class="ghd-android-btn toggle" aria-label="Show or hide files"><svg width="18" height="15" viewBox="0 0 22 18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" style="display:block"><rect x="1.5" y="1.5" width="19" height="15" rx="2.5"/><path class="pane" d="M4 1.5h4v15H4a2.5 2.5 0 0 1-2.5-2.5V4A2.5 2.5 0 0 1 4 1.5z" fill="currentColor" stroke="none"/><path d="M8 1.5v15"/></svg></button>
      <span class="flump-ed-title"></span>
      <button id="flump-ed-undo" class="ghd-android-btn" aria-label="Undo" style="-webkit-text-stroke:0.7px currentColor">↶</button>
      <button id="flump-ed-redo" class="ghd-android-btn" aria-label="Redo" style="-webkit-text-stroke:0.7px currentColor">↷</button>
      <button id="flump-ed-find" class="ghd-android-btn">Find</button>
      <button id="flump-ed-goto" class="ghd-android-btn">Go to line</button>
      <button id="flump-ed-wrap" class="ghd-android-btn toggle">Wrap</button>
      <button id="flump-ed-smaller" class="ghd-android-btn">A−</button>
      <button id="flump-ed-bigger" class="ghd-android-btn">A+</button>
      <button id="flump-ed-save" class="ghd-android-btn">Save</button>
      <button id="flump-ed-commit" class="ghd-android-btn primary">Commit…</button>
      <button id="flump-ed-close" class="ghd-android-btn">Close</button>
    </div>
    <div class="flump-ed-main">
      <div id="flump-ed-tree"></div>
      <div class="flump-ed-center">
        <div id="flump-ed-tabs"></div>
        <div id="flump-ed-host"></div>
      </div>
    </div>
    <div id="flump-ed-keys"></div>
    <div class="flump-ed-status"><span id="flump-ed-pos">Ln 1, Col 1</span><span id="flump-ed-lang"></span></div>`
  document.body.appendChild(root)
  document.documentElement.classList.add('flump-editor-open')
  window.dispatchEvent(new Event('flump-viewport'))
  if (window.innerWidth >= 800) {
    root.classList.add('tree-open')
  }
  $('.flump-ed-title').textContent = base(repoRoot)
  root.style.setProperty('--flump-ed-size', fontSize + 'px')

  view = new EditorView({
    parent: $('#flump-ed-host'),
    state: EditorState.create({ doc: '', extensions: [...extensionsFor(''), EditorState.readOnly.of(true)] }),
  })

  $('#flump-ed-tree-btn').onclick = () => root!.classList.toggle('tree-open')
  for (const id of ['#flump-ed-undo', '#flump-ed-redo']) {
    $(id).onpointerdown = e => e.preventDefault()
  }
  $('#flump-ed-undo').onclick = () => runKeep(cmd.undo)
  $('#flump-ed-redo').onclick = () => runKeep(cmd.redo)
  $('#flump-ed-find').onclick = () => { closeGoto(); runKeep(openSearchPanel) }
  $('#flump-ed-goto').onclick = () => { if (view) { closeSearchPanel(view) } runKeep(gotoLine) }
  $('#flump-ed-wrap').classList.toggle('on', wrapping)
  $('#flump-ed-wrap').onclick = () => {
    wrapping = !wrapping
    $('#flump-ed-wrap').classList.toggle('on', wrapping)
    try {
      localStorage.setItem('flump.editor.wrap', wrapping ? '1' : '0')
    } catch {
      // not kept
    }
    view?.dispatch({ effects: wrapComp.reconfigure(wrapping ? EditorView.lineWrapping : []) })
  }
  const size = (d: number) => {
    fontSize = Math.max(10, Math.min(MAX_FONT, fontSize + d))
    root!.style.setProperty('--flump-ed-size', fontSize + 'px')
    try {
      localStorage.setItem('flump.editor.size', String(fontSize))
    } catch {
      // not kept
    }
  }
  $('#flump-ed-smaller').onclick = () => size(-1)
  $('#flump-ed-bigger').onclick = () => size(1)
  $('#flump-ed-save').onclick = () => void save()
  $('#flump-ed-close').onclick = () => void closeEditor()
  $('#flump-ed-commit').onclick = async () => {
    if (await closeEditor()) {
      // on to Desktop's Changes view, where the edited files are ready to commit
      webContents.send('menu-event', 'show-changes')
    }
  }
  buildKeys()

  // the editor changes colour with the app
  themeWatch = new MutationObserver(() => {
    view?.dispatch({ effects: themeComp.reconfigure(themeFor(isDark())) })
  })
  themeWatch.observe(document.body, { attributes: true, attributeFilter: ['class'] })
  window.addEventListener('resize', keepCursorVisible)

  // a letter typed on the Android keyboard while CTRL or SHFT is lit
  view.contentDOM.addEventListener('beforeinput', (e: any) => {
    if (e.inputType !== 'insertText' || !e.data || e.data.length !== 1) {
      return
    }
    if (ctrl) {
      e.preventDefault()
      doCombo(e.data)
      setMod('ctrl', false)
      setMod('shift', false)
    } else if (shift) {
      e.preventDefault()
      view!.dispatch(view!.state.replaceSelection(e.data.toUpperCase()))
      setMod('shift', false)
    }
  })
}

/** Opens a file (or a folder, for its tree) in the built-in editor. */
export async function openInEditor(path: string) {
  let isDir = false
  try {
    isDir = (await fsp.stat(path)).isDirectory()
  } catch {
    // opened as a file below, which reports the problem
  }
  if (!root) {
    repoRoot = await findRepoRoot(isDir ? path : parent(path))
    // open the tree down to the file
    for (let d = isDir ? path : parent(path); d.length > repoRoot.length; d = parent(d)) {
      expanded.add(d)
    }
    build()
    drawTabs()
    drawTree()
    updateButtons()
  }
  if (isDir) {
    root!.classList.add('tree-open')
  } else {
    await openFile(path)
  }
}

;(window as any).__flumpOpenEditor = (path: string) => void openInEditor(path)
;(window as any).__flumpEditorBack = () => {
  if (!root) {
    return false
  }
  // with a question on screen, Back answers it with Cancel (or its only button)
  const asked = Array.from(root.querySelectorAll('.flump-ed-modal')).pop()
  if (asked) {
    const buttons = Array.from(asked.querySelectorAll('button'))
    ;(buttons.find(b => b.textContent === 'Cancel') ?? buttons[0])?.click()
    return true
  }
  void closeEditor()
  return true
}
