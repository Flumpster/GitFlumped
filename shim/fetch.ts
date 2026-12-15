/**
 * Route web requests through Android's HTTP stack. This avoids browser CORS
 * rules (GitHub's OAuth endpoints don't allow browser origins) and means Desktop
 * can set headers such as User-Agent just like it does on desktop.
 */
import { call, b64ToBytes, bytesToB64, newStreamId } from './bridge'

const nativeFetch = window.fetch.bind(window)

/**
 * Android cuts a hidden app off the network, and for a moment after it comes back. A background check that
 * fires in that gap fails with "Unable to resolve host" and only fills the console with warnings. So a
 * request that starts while the app is not in front waits until it is, and then a little longer for the
 * network to come back.
 */
async function waitUntilInFront(signal: AbortSignal): Promise<void> {
  if (document.visibilityState === 'visible') {
    return
  }
  await new Promise<void>((resolve, reject) => {
    const done = () => {
      document.removeEventListener('visibilitychange', onChange)
      signal.removeEventListener('abort', onAbort)
    }
    const onChange = () => {
      if (document.visibilityState === 'visible') {
        done()
        resolve()
      }
    }
    const onAbort = () => {
      done()
      reject(new DOMException('The operation was aborted.', 'AbortError'))
    }
    document.addEventListener('visibilitychange', onChange)
    signal.addEventListener('abort', onAbort)
  })
  await new Promise(r => setTimeout(r, 1500))
}

window.fetch = async function (input: RequestInfo | URL, init?: RequestInit) {
  const req = new Request(input as any, init)
  const url = req.url
  if (!/^https?:/i.test(url) || url.startsWith(location.origin)) {
    return nativeFetch(input as any, init)
  }

  if (req.signal.aborted) {
    throw new DOMException('The operation was aborted.', 'AbortError')
  }

  await waitUntilInFront(req.signal)
  if (req.signal.aborted) {
    throw new DOMException('The operation was aborted.', 'AbortError')
  }

  const headers: Array<[string, string]> = []
  req.headers.forEach((v, k) => headers.push([k, v]))
  const hasBody = !['GET', 'HEAD'].includes(req.method)
  const body = hasBody ? new Uint8Array(await req.arrayBuffer()) : null

  const id = newStreamId('h')
  const onAbort = () => {
    void call('http.abort', id).catch(() => {})
  }
  req.signal.addEventListener('abort', onAbort)

  try {
    const res = await call<{
      status: number
      statusText: string
      headers: Array<[string, string]>
      body: string
      url: string
    }>('http.fetch', id, {
      method: req.method,
      url,
      headers,
      body: body && body.length ? bytesToB64(body) : null,
      redirect: req.redirect,
    })

    const noBody = [101, 204, 205, 304].includes(res.status)
    const h = new Headers()
    for (const [k, v] of res.headers) {
      try {
        h.append(k, v)
      } catch {
        // ignore headers the Headers class rejects
      }
    }
    const response = new Response(noBody ? null : b64ToBytes(res.body), {
      status: res.status,
      statusText: res.statusText,
      headers: h,
    })
    Object.defineProperty(response, 'url', { value: res.url })
    return response
  } catch (e: any) {
    if (req.signal.aborted) {
      throw new DOMException('The operation was aborted.', 'AbortError')
    }
    throw new TypeError(`Failed to fetch: ${e?.message ?? e}`)
  } finally {
    req.signal.removeEventListener('abort', onAbort)
  }
} as typeof window.fetch
