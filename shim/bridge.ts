/**
 * Glue between the Desktop UI code (running inside an Android WebView) and the
 * native Android side. Everything that used to be "Node" or "Electron main"
 * goes through here.
 *
 * Native side exposes `window.AndroidBridge` with two methods:
 *   callSync(method, argsJson) -> resultJson
 *   call(id, method, argsJson)  -> void (answer arrives via window.__nb.r)
 * and pushes events with window.__nb.e(streamId, type, payload).
 */

export interface NativeBridge {
  callSync(method: string, args: string): string
  call(id: number, method: string, args: string): void
}

declare global {
  interface Window {
    AndroidBridge: NativeBridge
    __nb: {
      r: (id: number, ok: boolean, payload: string) => void
      e: (stream: string, type: string, payload: string) => void
    }
  }
}

export class NativeError extends Error {
  public code?: string
  public errno?: number
  public syscall?: string
  public path?: string
  public constructor(message: string, code?: string, path?: string) {
    super(message)
    this.code = code
    this.path = path
    if (code === 'ENOENT') {
      this.errno = -2
    }
  }
}

function toError(payload: string): Error {
  try {
    const e = JSON.parse(payload)
    return new NativeError(e.message ?? String(payload), e.code, e.path)
  } catch {
    return new NativeError(String(payload))
  }
}

let nextId = 1
const pending = new Map<
  number,
  { resolve: (v: any) => void; reject: (e: Error) => void }
>()
const streams = new Map<string, (type: string, payload: string) => void>()

window.__nb = {
  r(id, ok, payload) {
    const p = pending.get(id)
    if (!p) {
      return
    }
    pending.delete(id)
    if (ok) {
      p.resolve(payload === '' ? undefined : JSON.parse(payload))
    } else {
      p.reject(toError(payload))
    }
  },
  e(stream, type, payload) {
    streams.get(stream)?.(type, payload)
  },
}

/** Call a native method and wait for the answer. */
export function call<T = any>(method: string, ...args: any[]): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const id = nextId++
    pending.set(id, { resolve, reject })
    try {
      window.AndroidBridge.call(id, method, JSON.stringify(args))
    } catch (e) {
      pending.delete(id)
      reject(e as Error)
    }
  })
}

/** Call a native method and block until it answers. Use sparingly. */
export function callSync<T = any>(method: string, ...args: any[]): T {
  const raw = window.AndroidBridge.callSync(method, JSON.stringify(args))
  const res = JSON.parse(raw)
  if (res && res.__err) {
    throw new NativeError(res.message, res.code, res.path)
  }
  return res as T
}

/** Listen for events the native side pushes for a stream id. */
export function listen(
  stream: string,
  handler: (type: string, payload: string) => void
) {
  streams.set(stream, handler)
}

export function unlisten(stream: string) {
  streams.delete(stream)
}

export function newStreamId(prefix: string) {
  return `${prefix}${nextId++}`
}

// ---- base64 helpers (binary data crosses the bridge as base64) ----

export function bytesToB64(bytes: Uint8Array): string {
  let s = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    s += String.fromCharCode.apply(
      null,
      bytes.subarray(i, i + chunk) as unknown as number[]
    )
  }
  return btoa(s)
}

export function b64ToBytes(b64: string): Uint8Array {
  const s = atob(b64)
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) {
    out[i] = s.charCodeAt(i)
  }
  return out
}

/** Static facts about the device/app, fetched once at start-up. */
export interface NativeEnv {
  appId: string
  filesDir: string
  prefix: string
  home: string
  tmp: string
  logs: string
  documents: string
  downloads: string
  sdcard: string
  hasAllFiles: boolean
  apiLevel: number
  versionName: string
  isTablet: boolean
  env: Record<string, string>
  model: string
  release: string
}

let cachedEnv: NativeEnv | null = null
export function getNativeEnv(): NativeEnv {
  if (!cachedEnv) {
    cachedEnv = callSync<NativeEnv>('env')
  }
  return cachedEnv
}
