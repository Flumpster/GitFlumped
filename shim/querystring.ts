import * as qs from 'querystring-es3'
export const parse = qs.parse
export const stringify = qs.stringify
export const encode = qs.encode
export const decode = qs.decode
export const escape = encodeURIComponent
export const unescape = (s: string) => {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}
export default { parse, stringify, encode, decode, escape, unescape }
