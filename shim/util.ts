/**
 * Node's `util` as a browser package, plus what newer Node versions have and the package lacks.
 * Desktop's git progress parser calls stripVTControlCharacters on every line git prints.
 */
import * as base from 'util-pkg'
export * from 'util-pkg'

// eslint-disable-next-line no-control-regex
const ANSI = /[\u001B\u009B][[\]()#;?]*(?:(?:(?:(?:;[-a-zA-Z\d/#&.:=?%@~_]+)*|[a-zA-Z\d]+(?:;[-a-zA-Z\d/#&.:=?%@~_]*)*)?\u0007)|(?:(?:\d{1,4}(?:;\d{0,4})*)?[\dA-PR-TZcf-ntqry=><~]))/g

export function stripVTControlCharacters(text: string): string {
  return String(text).replace(ANSI, '')
}

const util: any = { ...(base as any), stripVTControlCharacters }
export default util
