import { getNativeEnv } from './bridge'
import process from './process'
import './android.css'
import './updater'
import './fetch'
import './android_ui'

const native = getNativeEnv()
;(window as any).__ghdDirname = `${native.filesDir}/app`
;(window as any).global = window
;(window as any).process = process

// Node timers Desktop uses
;(window as any).setImmediate = (fn: (...a: any[]) => void, ...args: any[]) =>
  setTimeout(fn, 0, ...args)
;(window as any).clearImmediate = (id: any) => clearTimeout(id)

// Desktop styles its in-window menu bar and title bar for Windows only; the
// classes are purely cosmetic, so borrow them.
document.body.classList.add('platform-win32')
