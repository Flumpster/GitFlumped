/**
 * Async context propagation for the browser.
 *
 * Desktop tracks "which repository operation am I part of" through await
 * boundaries using Node's async_hooks. WebViews have no such API, so we get the
 * same effect the way Zone.js does: the whole app is compiled so that async
 * functions use Promise.then (target ES2016), and here we make every
 * Promise.then / timer / microtask remember the context it was created in and
 * restore it when the callback runs.
 */

export type Frame = ReadonlyMap<object, unknown>

let frame: Frame | undefined

export const getFrame = () => frame

export function runInFrame<T>(f: Frame | undefined, fn: () => T): T {
  const prev = frame
  frame = f
  try {
    return fn()
  } finally {
    frame = prev
  }
}

/** Wrap a callback so it runs in the frame that is current right now. */
export function bind<F extends (...a: any[]) => any>(fn: F): F {
  const captured = frame
  return function (this: any, ...a: any[]) {
    return runInFrame(captured, () => fn.apply(this, a))
  } as F
}

const wrapCb = (cb: any) => (typeof cb === 'function' ? bind(cb) : cb)

const origThen = Promise.prototype.then
Promise.prototype.then = function (this: Promise<any>, onF?: any, onR?: any) {
  return origThen.call(this, wrapCb(onF), wrapCb(onR))
} as any

const g = globalThis as any
for (const name of ['setTimeout', 'setInterval'] as const) {
  const orig = g[name].bind(g)
  g[name] = (cb: any, ...rest: any[]) =>
    orig(typeof cb === 'function' ? bind(cb) : cb, ...rest)
}
const origQM = g.queueMicrotask.bind(g)
g.queueMicrotask = (cb: () => void) => origQM(bind(cb))
if (g.requestAnimationFrame) {
  const orig = g.requestAnimationFrame.bind(g)
  g.requestAnimationFrame = (cb: any) => orig(bind(cb))
}

/** Same API as AsyncLocalStorage, for one value. */
export function createContext<T>() {
  const key = {}
  const run = <R>(value: T | undefined, operation: () => R): R => {
    const next = new Map(frame ?? [])
    if (value === undefined) {
      next.delete(key)
    } else {
      next.set(key, value)
    }
    return runInFrame(next, operation)
  }
  return {
    getStore: () => frame?.get(key) as T | undefined,
    run,
    exit: <R>(operation: () => R) => run(undefined, operation),
  }
}
