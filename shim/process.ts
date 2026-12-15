/** A small `process` for the WebView. Real values come from the native side. */
import { EventEmitter } from 'events'
import { getNativeEnv } from './bridge'

const native = getNativeEnv()

const envStore: Record<string, string | undefined> = { ...native.env }
const env = new Proxy(envStore, {
  set(target, key: string, value) {
    // Desktop points LOCAL_GIT_DIRECTORY at "<app dir>/git"; on Android git
    // lives in the bundled prefix instead, so keep that one.
    target[key] = key === 'LOCAL_GIT_DIRECTORY' ? native.prefix : String(value)
    return true
  },
})

class Process extends EventEmitter {
  public env = env as any
  public platform = 'linux'
  public arch = 'arm64'
  public pid = 1
  public ppid = 0
  public type = 'renderer'
  public version = 'v20.0.0'
  public versions: Record<string, string> = { node: '20.0.0', chrome: '120' }
  public execPath = '/system/bin/app_process'
  public argv = ['android']
  public execArgv: string[] = []
  public title = 'GitHub Desktop'
  public exitCode: number | undefined
  public browser = true
  public release = { name: 'node' }
  public stdout = { write: () => true, isTTY: false, columns: 80 }
  public stderr = { write: () => true, isTTY: false, columns: 80 }
  public stdin = null
  public cwd() {
    return native.home
  }
  public chdir() {}
  public umask() {
    return 0o22
  }
  public uptime() {
    return performance.now() / 1000
  }
  public nextTick(fn: (...a: any[]) => void, ...args: any[]) {
    queueMicrotask(() => fn(...args))
  }
  public hrtime = Object.assign(
    (prev?: [number, number]): [number, number] => {
      const t = performance.now()
      const s = Math.floor(t / 1000)
      const n = Math.floor((t % 1000) * 1e6)
      return prev ? [s - prev[0], n - prev[1]] : [s, n]
    },
    { bigint: () => BigInt(Math.floor(performance.now() * 1e6)) }
  )
  public memoryUsage() {
    return { rss: 0, heapTotal: 0, heapUsed: 0, external: 0 }
  }
  public getuid() {
    return 0
  }
  public emitWarning() {}
  public binding() {
    throw new Error('process.binding is not supported')
  }
  public kill() {}
  public exit() {}
  public getSystemVersion() {
    return native.release
  }
}

const process = new Process()
export default process
export { process }
