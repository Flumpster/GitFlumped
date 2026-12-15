import * as pb from 'path-browserify'
const posix: any = (pb as any).default ?? pb

const win32: any = {
  sep: '\\',
  delimiter: ';',
  join: (...p: string[]) => p.filter(Boolean).join('\\').replace(/[\\/]+/g, '\\'),
  normalize: (p: string) => p.replace(/[\\/]+/g, '\\'),
  resolve: (...p: string[]) => p.filter(Boolean).join('\\').replace(/[\\/]+/g, '\\'),
  basename: (p: string, ext?: string) => {
    const b = p.split(/[\\/]/).filter(Boolean).pop() ?? ''
    return ext && b.endsWith(ext) ? b.slice(0, -ext.length) : b
  },
  dirname: (p: string) => {
    const parts = p.split(/[\\/]/)
    parts.pop()
    return parts.join('\\') || '.'
  },
  extname: posix.extname,
  isAbsolute: (p: string) => /^([a-zA-Z]:)?[\\/]/.test(p),
  relative: (a: string, b: string) => b,
  parse: posix.parse,
  format: posix.format,
}

export const sep = posix.sep
export const delimiter = posix.delimiter
export const join = posix.join
export const resolve = posix.resolve
export const normalize = posix.normalize
export const relative = posix.relative
export const dirname = posix.dirname
export const basename = posix.basename
export const extname = posix.extname
export const isAbsolute = posix.isAbsolute
export const parse = posix.parse
export const format = posix.format
export const toNamespacedPath = (p: string) => p
export { posix, win32 }
export default { ...posix, posix, win32 }
