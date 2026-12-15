import * as legacy from 'url-legacy'
export const parse = legacy.parse
export const format = legacy.format
export const resolve = legacy.resolve
export const resolveObject = (legacy as any).resolveObject
export const Url = (legacy as any).Url
export const URL = globalThis.URL
export const URLSearchParams = globalThis.URLSearchParams

export function fileURLToPath(u: string | URL): string {
  const url = typeof u === 'string' ? new URL(u) : u
  if (url.protocol !== 'file:') {
    throw new TypeError('The URL must be of scheme file')
  }
  return decodeURIComponent(url.pathname)
}

export function pathToFileURL(path: string): URL {
  const abs = path.startsWith('/') ? path : `/${path}`
  return new URL(`file://${abs.split('/').map(encodeURIComponent).join('/')}`)
}

export function domainToASCII(s: string) {
  return s
}
export default { parse, format, resolve, URL, URLSearchParams, fileURLToPath, pathToFileURL }
