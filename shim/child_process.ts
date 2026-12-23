/**
 * `child_process` for the Android WebView. Processes are started by the native
 * side (ProcessBuilder). Output arrives as bridge events.
 */
import { EventEmitter } from 'events'
import { showMessageBoxOverlay } from './overlays'
import { openInApp, openInOtherApp } from './open_with'
import { Readable, Writable } from 'stream'
import { Buffer } from 'buffer'
import {
  call,
  listen,
  unlisten,
  newStreamId,
  b64ToBytes,
  bytesToB64,
} from './bridge'

export interface SpawnOptions {
  cwd?: string
  env?: Record<string, string | undefined>
  shell?: boolean | string
  stdio?: any
  detached?: boolean
  windowsHide?: boolean
  signal?: AbortSignal
  [k: string]: any
}

export interface ExecFileOptions extends SpawnOptions {
  encoding?: string | null
  maxBuffer?: number
  killSignal?: string | number
  timeout?: number
}

export class ChildProcess extends EventEmitter {
  public stdin: Writable | null
  public stdout: Readable | null
  public stderr: Readable | null
  public pid: number | undefined
  public exitCode: number | null = null
  public signalCode: string | null = null
  public killed = false
  public connected = false
  public spawnfile = ''
  public spawnargs: string[] = []
  private readonly streamId: string

  public constructor() {
    super()
    this.streamId = newStreamId('p')
    this.stdout = new Readable({ read() {} })
    this.stderr = new Readable({ read() {} })
    this.stdin = new Writable({
      write: (chunk: any, enc: string, done: (e?: Error | null) => void) => {
        const bytes =
          typeof chunk === 'string' ? Buffer.from(chunk, enc as BufferEncoding) : chunk
        if (!this.spawned) {
          // Not started yet: collect the input, it is handed over as a file when we start.
          this.pending.push(Buffer.from(bytes))
          done()
          return
        }
        this.whenSpawned(() =>
          call('proc.write', this.streamId, bytesToB64(bytes))
        ).then(
          () => done(),
          e => done(e)
        )
      },
      final: (done: (e?: Error | null) => void) => {
        if (!this.spawned) {
          this.inputEnded = true
          this.startNow()
          done()
          return
        }
        this.whenSpawned(() => call('proc.end', this.streamId)).then(
          () => done(),
          () => done()
        )
      },
    })
  }

  // The process is started on the next tick, once we know whether its whole input
  // is already known. If it is, git gets it as a file and always sees a clean end of
  // input, instead of relying on a pipe being closed at the right moment.
  private spawned = false
  private inputEnded = false
  private pending: Buffer[] = []
  private ready: Promise<unknown> = Promise.resolve()
  private startFn: ((stdin?: string) => Promise<number>) | null = null
  private onStart: ((p: Promise<number>) => void) | null = null
  // a kill that arrives before the process has been asked for stops it from starting at all
  private requested = false
  private signalSent: string | number = 'SIGTERM'
  private killedEarly: string | null = null
  private releaseHold: (() => void) | null = null

  private startNow() {
    if (this.spawned || !this.startFn) {
      return
    }
    this.spawned = true
    const data = Buffer.concat(this.pending)
    this.pending = []
    const p = this.inputEnded
      ? this.startFn(bytesToB64(data))
      : this.startFn()
    this.ready = p
      .then(() =>
        !this.inputEnded && data.length > 0
          ? call('proc.write', this.streamId, bytesToB64(data))
          : undefined
      )
      .catch(() => {})
    this.onStart?.(p)
  }

  private whenSpawned<T>(fn: () => Promise<T>): Promise<T> {
    return this.ready.then(() => fn())
  }

  public _start(file: string, args: string[], o: SpawnOptions) {
    this.spawnfile = file
    this.spawnargs = [file, ...args]

    const env: Record<string, string> = {}
    for (const [k, v] of Object.entries(o.env ?? {})) {
      if (v !== undefined && v !== null) {
        env[k] = String(v)
      }
    }

    let exited = false
    let outEnded = false
    let errEnded = false
    const maybeClose = () => {
      if (exited && outEnded && errEnded) {
        unlisten(this.streamId)
        this.emit('close', this.exitCode, this.signalCode)
      }
    }

    listen(this.streamId, (type, payload) => {
      switch (type) {
        case 'out':
          this.stdout?.push(Buffer.from(b64ToBytes(payload)))
          break
        case 'err':
          this.stderr?.push(Buffer.from(b64ToBytes(payload)))
          break
        case 'outend':
          outEnded = true
          this.stdout?.push(null)
          maybeClose()
          break
        case 'errend':
          errEnded = true
          this.stderr?.push(null)
          maybeClose()
          break
        case 'exit': {
          const r = JSON.parse(payload)
          exited = true
          this.exitCode = r.signal ? null : r.code
          this.signalCode = r.signal ?? null
          this.emit('exit', this.exitCode, this.signalCode)
          maybeClose()
          break
        }
      }
    })

    this.startFn = async (stdin?: string) => {
      if (!this.killedEarly) {
        await Promise.race([
          holdFetchWhileHidden(file, args),
          new Promise<void>(r => (this.releaseHold = r)),
        ])
      }
      if (this.killedEarly) {
        throw { killedEarly: this.killedEarly }
      }
      this.requested = true
      return call<number>('proc.spawn', this.streamId, {
        file,
        args,
        cwd: o.cwd,
        env,
        shell: o.shell,
        stdin,
      })
    }
    const started = new Promise<number>((resolve, reject) => {
      this.onStart = p => p.then(resolve, reject)
    })
    setTimeout(() => this.startNow(), 0)
    started.then(
      pid => {
        this.pid = pid
        if (this.killed) {
          // the kill may have overtaken the start
          call('proc.kill', this.streamId, this.signalSent).catch(() => {})
        }
        this.emit('spawn')
      },
      e => {
        unlisten(this.streamId)
        if (e?.killedEarly) {
          this.signalCode = e.killedEarly
          this.stdout?.push(null)
          this.stderr?.push(null)
          this.emit('exit', null, this.signalCode)
          this.emit('close', null, this.signalCode)
          return
        }
        const err: any = new Error(`spawn ${file} ${e.code ?? 'ENOENT'}`)
        err.code = e.code ?? 'ENOENT'
        err.errno = -2
        err.syscall = `spawn ${file}`
        err.path = file
        err.spawnargs = args
        this.stdout?.push(null)
        this.stderr?.push(null)
        this.emit('error', err)
        this.emit('close', -2, null)
      }
    )
  }

  public kill(signal: string | number = 'SIGTERM') {
    this.killed = true
    this.signalSent = signal
    if (!this.requested) {
      this.killedEarly = typeof signal === 'string' ? signal : 'SIGTERM'
      this.releaseHold?.()
      return true
    }
    call('proc.kill', this.streamId, signal).catch(() => {})
    return true
  }
  public ref() {}
  public unref() {}
  public disconnect() {}
}

export function spawn(file: string, args?: any, options?: SpawnOptions) {
  let a: string[] = []
  let o: SpawnOptions = {}
  if (Array.isArray(args)) {
    a = args.map(String)
    o = options ?? {}
  } else {
    o = args ?? {}
  }
  if (file === 'android-terminal') {
    // the "terminal" on Android: open Termux (if it is installed)
    const cp = new ChildProcess()
    const dir = a[a.indexOf('--working-directory') + 1] ?? ''
    void call('app.openTerminal', dir).then(
      () => cp.emit('spawn'),
      () => cp.emit('spawn')
    )
    return cp
  }
  if (file === 'flump-editor') {
    // the built-in editor
    const cp = new ChildProcess()
    ;(window as any).__flumpOpenEditor?.(a[a.length - 1] ?? '')
    setTimeout(() => cp.emit('spawn'), 0)
    return cp
  }
  if (file.startsWith('android-editor:')) {
    // a chosen Android editor app
    const cp = new ChildProcess()
    const pkg = file.slice('android-editor:'.length)
    const target = a[a.length - 1] ?? ''
    void (async () => {
      try {
        let name = 'the editor'
        try {
          const list = (await call('app.listEditors')) as Array<{ name: string; pkg: string }>
          name = list.find(e => e.pkg === pkg)?.name ?? name
        } catch {
          // keep the generic name
        }
        await openInApp(pkg, name, target)
        return
      } catch {
        // nothing more to do
      }
    })().then(
      () => cp.emit('spawn'),
      () => cp.emit('spawn')
    )
    return cp
  }
  if (file === 'android-open') {
    // "Other app": the same list of apps for a file or a folder
    const cp = new ChildProcess()
    void openInOtherApp(a[a.length - 1] ?? '').then(
      () => cp.emit('spawn'),
      () => cp.emit('spawn')
    )
    return cp
  }
  const cp = new ChildProcess()
  cp._start(file, a, o)
  if (o.signal) {
    const s = o.signal
    const onAbort = () => {
      cp.kill()
      const err: any = new Error('The operation was aborted')
      err.name = 'AbortError'
      err.code = 'ABORT_ERR'
      // later, so a signal that was already aborted still finds the caller's listeners
      queueMicrotask(() => cp.emit('error', err))
    }
    if (s.aborted) {
      onAbort()
    } else {
      s.addEventListener('abort', onAbort, { once: true })
    }
  }
  return cp
}

/**
 * Android cuts a hidden app off the network, and for a moment after it comes back. Desktop's automatic
 * background fetch that starts in that gap only fails with "Could not resolve host", so a git fetch that
 * starts while the app is not in front waits until it is, and then a little longer for the network.
 */
let shownAt = 0
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    shownAt = Date.now()
  }
})
const SETTLE_MS = 1500

function holdFetchWhileHidden(file: string, args: string[]): Promise<void> {
  if (/(^|\/)(ba|da|a)?sh$/.test(file) || !args.includes('fetch')) {
    return Promise.resolve()
  }
  const settle = () => new Promise<void>(r => window.setTimeout(r, Math.max(0, shownAt + SETTLE_MS - Date.now())))
  if (document.visibilityState === 'visible') {
    // just came back to the front: give the network a moment first
    return Date.now() - shownAt < SETTLE_MS ? settle() : Promise.resolve()
  }
  return new Promise<void>(resolve => {
    const onChange = () => {
      if (document.visibilityState === 'visible') {
        document.removeEventListener('visibilitychange', onChange)
        shownAt = Date.now()
        settle().then(resolve)
      }
    }
    document.addEventListener('visibilitychange', onChange)
  })
}

type ExecCallback = (err: any, stdout: any, stderr: any) => void

export function execFile(file: string, a?: any, b?: any, c?: any) {
  let args: string[] = []
  let opts: ExecFileOptions = {}
  let cb: ExecCallback | undefined
  for (const x of [a, b, c]) {
    if (Array.isArray(x)) {
      args = x.map(String)
    } else if (typeof x === 'function') {
      cb = x
    } else if (x && typeof x === 'object') {
      opts = x
    }
  }

  const cp = spawn(file, args, opts)
  const encoding = opts.encoding === undefined ? 'utf8' : opts.encoding
  const maxBuffer = opts.maxBuffer ?? 1024 * 1024
  const out: Buffer[] = []
  const err: Buffer[] = []
  let outLen = 0
  let errLen = 0
  let failure: any = null
  let finished = false

  const finish = (code: number | null, signal: string | null) => {
    if (finished) {
      return
    }
    finished = true
    const join = (chunks: Buffer[]) => {
      const buf = Buffer.concat(chunks)
      return encoding && encoding !== 'buffer'
        ? buf.toString(encoding as BufferEncoding)
        : buf
    }
    const stdout = join(out)
    const stderr = join(err)
    let e: any = failure
    if (!e && (code !== 0 || signal)) {
      e = new Error(
        `Command failed: ${[file, ...args].join(' ')}\n${
          typeof stderr === 'string' ? stderr : ''
        }`
      )
      e.code = code
      e.killed = cp.killed
      e.signal = signal
      e.cmd = [file, ...args].join(' ')
    }
    if (e) {
      e.stdout = stdout
      e.stderr = stderr
    }
    cb?.(e, stdout, stderr)
  }

  const exceeded = () => {
    failure = new RangeError('stdout maxBuffer length exceeded')
    failure.code = 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'
    cp.kill(opts.killSignal ?? 'SIGTERM')
  }
  cp.stdout?.on('data', (d: Buffer) => {
    outLen += d.length
    if (outLen > maxBuffer) {
      exceeded()
      return
    }
    out.push(d)
  })
  cp.stderr?.on('data', (d: Buffer) => {
    errLen += d.length
    if (errLen > maxBuffer) {
      exceeded()
      return
    }
    err.push(d)
  })
  cp.on('error', e => {
    failure = e
    finish(null, null)
  })
  cp.on('close', (code, signal) => finish(code, signal))

  if (opts.timeout) {
    setTimeout(() => cp.kill(opts.killSignal ?? 'SIGTERM'), opts.timeout)
  }
  return cp
}

export function exec(command: string, a?: any, b?: any) {
  const opts = typeof a === 'object' ? a : {}
  const cb = typeof a === 'function' ? a : b
  return execFile('/system/bin/sh', ['-c', command], opts, cb)
}

export default { spawn, execFile, exec, ChildProcess }
