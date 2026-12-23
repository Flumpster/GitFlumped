/**
 * `fs` for the Android WebView. Every call goes to the native side, which does
 * the real file-system work (git itself reads/writes the same files directly).
 *
 * Paths under /app/ are Desktop's bundled assets (static images, gitignore
 * templates, …) and are served from the APK's assets by the native side.
 */
import { Readable, Writable } from 'stream'
import { Buffer } from 'buffer'
import { call, callSync, b64ToBytes, bytesToB64, NativeError, getNativeEnv } from './bridge'

const ERR_TEXT: Record<string, string> = {
  ENOENT: 'no such file or directory',
  EEXIST: 'file already exists',
  ENOTDIR: 'not a directory',
  EISDIR: 'illegal operation on a directory',
  EACCES: 'permission denied',
  EPERM: 'operation not permitted',
  ENOTEMPTY: 'directory not empty',
  EINVAL: 'invalid argument',
  ELOOP: 'too many symbolic links encountered',
  EBADF: 'bad file descriptor',
}

function wrap(syscall: string, path: string | undefined, e: any) {
  if (e && e.code && !e.syscall) {
    const text = ERR_TEXT[e.code] ?? e.message
    const err = new NativeError(
      `${e.code}: ${text}, ${syscall}${path ? ` '${path}'` : ''}`,
      e.code,
      path
    ) as any
    err.syscall = syscall
    err.errno = e.code === 'ENOENT' ? -2 : e.code === 'EEXIST' ? -17 : -1
    return err
  }
  return e
}

async function c<T = any>(
  syscall: string,
  path: string | undefined,
  method: string,
  ...args: any[]
): Promise<T> {
  try {
    return await call<T>(method, ...args)
  } catch (e) {
    throw wrap(syscall, path, e)
  }
}

function cs<T = any>(
  syscall: string,
  path: string | undefined,
  method: string,
  ...args: any[]
): T {
  try {
    return callSync<T>(method, ...args)
  } catch (e) {
    throw wrap(syscall, path, e)
  }
}

const S_IFMT = 0o170000
const S_IFREG = 0o100000
const S_IFDIR = 0o040000
const S_IFLNK = 0o120000

export class Stats {
  public dev = 0
  public ino = 0
  public mode = 0
  public nlink = 1
  public uid = 0
  public gid = 0
  public rdev = 0
  public size = 0
  public blksize = 4096
  public blocks = 0
  public atimeMs = 0
  public mtimeMs = 0
  public ctimeMs = 0
  public birthtimeMs = 0
  public atime: Date
  public mtime: Date
  public ctime: Date
  public birthtime: Date
  public constructor(s: any) {
    Object.assign(this, s)
    this.atime = new Date(this.atimeMs)
    this.mtime = new Date(this.mtimeMs)
    this.ctime = new Date(this.ctimeMs)
    this.birthtime = new Date(this.birthtimeMs || this.ctimeMs)
  }
  public isFile() {
    return (this.mode & S_IFMT) === S_IFREG
  }
  public isDirectory() {
    return (this.mode & S_IFMT) === S_IFDIR
  }
  public isSymbolicLink() {
    return (this.mode & S_IFMT) === S_IFLNK
  }
  public isFIFO() {
    return false
  }
  public isSocket() {
    return false
  }
  public isBlockDevice() {
    return false
  }
  public isCharacterDevice() {
    return false
  }
}

export class Dirent {
  public constructor(public name: string, private readonly t: string) {}
  public isFile() {
    return this.t === 'f'
  }
  public isDirectory() {
    return this.t === 'd'
  }
  public isSymbolicLink() {
    return this.t === 'l'
  }
  public isFIFO() {
    return false
  }
  public isSocket() {
    return false
  }
  public isBlockDevice() {
    return false
  }
  public isCharacterDevice() {
    return false
  }
}

export const constants = {
  F_OK: 0,
  R_OK: 4,
  W_OK: 2,
  X_OK: 1,
  O_RDONLY: 0,
  O_WRONLY: 1,
  O_RDWR: 2,
  O_CREAT: 0o100,
  O_EXCL: 0o200,
  O_TRUNC: 0o1000,
  O_APPEND: 0o2000,
  O_NOFOLLOW: 0o100000, // the arm64 value, which differs from x86
  COPYFILE_EXCL: 1,
  S_IFMT,
  S_IFREG,
  S_IFDIR,
  S_IFLNK,
}

type Enc = string | null | undefined | { encoding?: string | null; flag?: string }

function encOf(o: Enc): string | null {
  if (typeof o === 'string') {
    return o
  }
  return o?.encoding ?? null
}

function decode(b: Uint8Array, enc: string | null): any {
  const buf = Buffer.from(b.buffer, b.byteOffset, b.byteLength)
  return enc && enc !== 'buffer' ? buf.toString(enc as BufferEncoding) : buf
}

function toBytes(data: any, enc?: string | null): Uint8Array {
  if (typeof data === 'string') {
    return Buffer.from(data, (enc as BufferEncoding) || 'utf8')
  }
  if (data instanceof Uint8Array) {
    return data
  }
  if (data instanceof ArrayBuffer) {
    return new Uint8Array(data)
  }
  return Buffer.from(String(data))
}

const p = (x: any) => (typeof x === 'string' ? x : String(x))

// ------------------------------- async API ---------------------------------

async function readFile(path: any, o?: Enc) {
  const b64: string = await c('open', p(path), 'fs.readFile', p(path))
  return decode(b64ToBytes(b64), encOf(o))
}

async function writeFile(path: any, data: any, o?: Enc | { mode?: number }) {
  const opts = (typeof o === 'object' && o) || {}
  await c('open', p(path), 'fs.writeFile', p(path), bytesToB64(toBytes(data, encOf(o as Enc))), {
    flag: (opts as any).flag ?? 'w',
    mode: (opts as any).mode,
  })
}

async function appendFile(path: any, data: any, o?: Enc) {
  await c('open', p(path), 'fs.writeFile', p(path), bytesToB64(toBytes(data, encOf(o))), {
    flag: 'a',
  })
}

async function stat(path: any) {
  return new Stats(await c('stat', p(path), 'fs.stat', p(path), false))
}
async function lstat(path: any) {
  return new Stats(await c('lstat', p(path), 'fs.stat', p(path), true))
}

async function readdir(path: any, o?: { withFileTypes?: boolean } | string) {
  const list: Array<{ n: string; t: string }> = await c(
    'scandir',
    p(path),
    'fs.readdir',
    p(path)
  )
  if (typeof o === 'object' && o?.withFileTypes) {
    return list.map(e => new Dirent(e.n, e.t))
  }
  return list.map(e => e.n)
}

async function mkdir(path: any, o?: { recursive?: boolean } | number) {
  const recursive = typeof o === 'object' && !!o?.recursive
  return c<string | undefined>('mkdir', p(path), 'fs.mkdir', p(path), recursive)
}

// Desktop cleans up after a git command with rmdir on the folder its temp file sat in. That is right on a
// computer where every temp file gets its own folder, but here the temp file sits straight in the app's temp
// folder, so the empty temp folder was removed and the next LFS progress file failed with ENOENT.
function isAppTempDir(path: any) {
  try {
    const tmp = String(getNativeEnv().tmp || '').replace(/\/+$/, '')
    return !!tmp && String(p(path)).replace(/\/+$/, '') === tmp
  } catch (_) {
    return false
  }
}
async function rm(path: any, o?: { recursive?: boolean; force?: boolean }) {
  if (isAppTempDir(path)) {
    return
  }
  await c('rm', p(path), 'fs.rm', p(path), !!o?.recursive, !!o?.force)
}
async function rmdir(path: any, o?: { recursive?: boolean }) {
  if (isAppTempDir(path)) {
    return
  }
  await c('rmdir', p(path), 'fs.rm', p(path), !!o?.recursive, false, true)
}
async function unlink(path: any) {
  await c('unlink', p(path), 'fs.unlink', p(path))
}
async function rename(a: any, b: any) {
  await c('rename', p(a), 'fs.rename', p(a), p(b))
}
async function realpath(path: any) {
  return c<string>('realpath', p(path), 'fs.realpath', p(path))
}
async function readlink(path: any) {
  return c<string>('readlink', p(path), 'fs.readlink', p(path))
}
async function symlink(target: any, path: any) {
  await c('symlink', p(path), 'fs.symlink', p(target), p(path))
}
async function copyFile(a: any, b: any, mode?: number) {
  await c('copyfile', p(a), 'fs.copyFile', p(a), p(b), mode ?? 0)
}
async function cp(a: any, b: any, o?: { recursive?: boolean }) {
  await c('cp', p(a), 'fs.cp', p(a), p(b), !!o?.recursive)
}
async function utimes(path: any, atime: any, mtime: any) {
  const s = (d: any) => (d instanceof Date ? d.getTime() / 1000 : Number(d))
  await c('utimes', p(path), 'fs.utimes', p(path), s(atime), s(mtime))
}
async function chmod(path: any, mode: number | string) {
  await c('chmod', p(path), 'fs.chmod', p(path), Number(mode))
}
async function mkdtemp(prefix: string) {
  return c<string>('mkdtemp', prefix, 'fs.mkdtemp', prefix)
}
async function access(path: any, mode?: number) {
  // the built-in "editor" is not a file: Desktop checks it exists before launching it
  if (path === 'flump-editor' || path === 'android-open' || path === 'android-terminal' || String(path).startsWith('android-editor:')) {
    return
  }
  await c('access', p(path), 'fs.access', p(path), mode ?? 0)
}
async function truncate(path: any, len?: number) {
  await c('truncate', p(path), 'fs.truncate', p(path), len ?? 0)
}

export class FileHandle {
  public constructor(public readonly fd: number, private readonly path: string) {}

  public async stat() {
    return new Stats(await c('fstat', this.path, 'fs.fstat', this.fd))
  }
  public async chmod(mode: number) {
    await c('fchmod', this.path, 'fs.fchmod', this.fd, mode)
  }
  public async sync() {
    await c('fsync', this.path, 'fs.fsync', this.fd)
  }
  public async datasync() {
    return this.sync()
  }
  public async truncate(len = 0) {
    await c('ftruncate', this.path, 'fs.ftruncate', this.fd, len)
  }
  public async read(
    buffer: Uint8Array,
    offset = 0,
    length = buffer.length - offset,
    position: number | null = null
  ) {
    const b64: string = await c('read', this.path, 'fs.fread', this.fd, length, position)
    const bytes = b64ToBytes(b64)
    buffer.set(bytes, offset)
    return { bytesRead: bytes.length, buffer }
  }
  public async readFile(o?: Enc) {
    const b64: string = await c('read', this.path, 'fs.fread', this.fd, -1, 0)
    return decode(b64ToBytes(b64), encOf(o))
  }
  public async write(data: any, ...rest: any[]) {
    // write(string, position, encoding) or write(buffer, offset, length, position)
    let bytes: Uint8Array
    let position: number | null = null
    if (typeof data === 'string') {
      bytes = toBytes(data, rest[1])
      position = typeof rest[0] === 'number' ? rest[0] : null
    } else {
      const o = rest[0] && typeof rest[0] === 'object' ? rest[0] : { offset: rest[0], length: rest[1], position: rest[2] }
      const all = toBytes(data)
      const offset = o.offset ?? 0
      bytes = all.subarray(offset, offset + (o.length ?? all.length - offset))
      position = typeof o.position === 'number' ? o.position : null
    }
    const n: number = await c('write', this.path, 'fs.fwrite', this.fd, bytesToB64(bytes), position)
    return { bytesWritten: n, buffer: data }
  }
  public async writeFile(data: any, o?: Enc) {
    await c('write', this.path, 'fs.fwrite', this.fd, bytesToB64(toBytes(data, encOf(o))), null)
  }
  public async close() {
    await c('close', this.path, 'fs.fclose', this.fd)
  }
  public async [Symbol.asyncDispose]() {
    await this.close()
  }
}

async function open(path: any, flags: string | number = 'r', mode?: number) {
  const fd: number = await c('open', p(path), 'fs.open', p(path), flags, mode ?? 0o666)
  return new FileHandle(fd, p(path))
}

export const promises = {
  readFile,
  writeFile,
  appendFile,
  stat,
  lstat,
  readdir,
  mkdir,
  rm,
  rmdir,
  unlink,
  rename,
  realpath,
  readlink,
  symlink,
  copyFile,
  cp,
  utimes,
  chmod,
  mkdtemp,
  access,
  truncate,
  open,
  constants,
}

// ------------------------------- sync API ----------------------------------

export function existsSync(path: any): boolean {
  try {
    return callSync<boolean>('fs.exists', p(path))
  } catch {
    return false
  }
}
export function readFileSync(path: any, o?: Enc) {
  const b64: string = cs('open', p(path), 'fs.readFile', p(path))
  return decode(b64ToBytes(b64), encOf(o))
}
export function writeFileSync(path: any, data: any, o?: Enc) {
  cs('open', p(path), 'fs.writeFile', p(path), bytesToB64(toBytes(data, encOf(o))), {
    flag: 'w',
  })
}
export function statSync(path: any) {
  return new Stats(cs('stat', p(path), 'fs.stat', p(path), false))
}
export function lstatSync(path: any) {
  return new Stats(cs('lstat', p(path), 'fs.stat', p(path), true))
}
export function readdirSync(path: any) {
  return cs<Array<{ n: string }>>('scandir', p(path), 'fs.readdir', p(path)).map(e => e.n)
}
export function mkdirSync(path: any, o?: { recursive?: boolean }) {
  return cs('mkdir', p(path), 'fs.mkdir', p(path), !!o?.recursive)
}
export function realpathSync(path: any) {
  return cs<string>('realpath', p(path), 'fs.realpath', p(path))
}

// ----------------------------- callback API --------------------------------

function cb(fn: (...a: any[]) => Promise<any>) {
  return (...args: any[]) => {
    const callback = args.pop() as (e: any, r?: any) => void
    fn(...args).then(
      r => callback(null, r),
      e => callback(e)
    )
  }
}
const readFileCb = cb(readFile)
const statCb = cb(stat)
const lstatCb = cb(lstat)
const readdirCb = cb(readdir)
const writeFileCb = cb(writeFile)
const appendFileCb = cb(appendFile)
const mkdirCb = cb(mkdir)
const unlinkCb = cb(unlink)
const rmdirCb = cb(rmdir)
const rmCb = cb(rm)
const accessCb = cb(access)
const renameCb = cb(rename)
const realpathCb = cb(realpath)
const copyFileCb = cb(copyFile)
export {
  readFileCb as readFile,
  statCb as stat,
  lstatCb as lstat,
  readdirCb as readdir,
  writeFileCb as writeFile,
  appendFileCb as appendFile,
  mkdirCb as mkdir,
  unlinkCb as unlink,
  rmdirCb as rmdir,
  rmCb as rm,
  accessCb as access,
  renameCb as rename,
  realpathCb as realpath,
  copyFileCb as copyFile,
}

// -------------------------------- streams ----------------------------------

export function createReadStream(
  path: any,
  o?: { start?: number; end?: number; encoding?: string; highWaterMark?: number }
) {
  const opts = typeof o === 'object' ? o : {}
  let pos = opts.start ?? 0
  const end = opts.end ?? Infinity
  const hwm = opts.highWaterMark ?? 64 * 1024
  const stream: any = new Readable({
    highWaterMark: hwm,
    read() {
      if (pos > end) {
        this.push(null)
        return
      }
      const stop = Math.min(end + 1, pos + hwm)
      call<string>('fs.readFile', p(path), pos, stop).then(
        b64 => {
          const bytes = b64ToBytes(b64)
          if (bytes.length === 0) {
            this.push(null)
            return
          }
          pos += bytes.length
          const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
          this.push(opts.encoding ? buf.toString(opts.encoding as BufferEncoding) : buf)
          if (bytes.length < stop - (pos - bytes.length)) {
            this.push(null)
          }
        },
        e => this.destroy(wrap('open', p(path), e))
      )
    },
  })
  stream.path = p(path)
  return stream
}

export function createWriteStream(path: any, o?: { flags?: string }) {
  let first = true
  const append = o?.flags === 'a'
  const stream: any = new Writable({
    write(chunk: any, enc: string, done: (e?: Error | null) => void) {
      const bytes = toBytes(chunk, enc)
      call('fs.writeFile', p(path), bytesToB64(bytes), {
        flag: first && !append ? 'w' : 'a',
      }).then(
        () => {
          first = false
          done()
        },
        e => done(wrap('open', p(path), e))
      )
    },
    final(done: (e?: Error | null) => void) {
      if (first && !append) {
        call('fs.writeFile', p(path), '', { flag: 'w' }).then(
          () => done(),
          e => done(e)
        )
      } else {
        done()
      }
    },
  })
  stream.path = p(path)
  return stream
}

// Desktop only watches a log file for hook output; on Android we poll instead.
export class FSWatcher {
  private handlers = new Map<string, Array<(...a: any[]) => void>>()
  private timer: any
  public constructor(path: string, listener?: (event: string, f: string) => void) {
    let last = -1
    this.timer = setInterval(async () => {
      try {
        const s = await stat(path)
        if (last !== -1 && s.mtimeMs !== last) {
          listener?.('change', path)
          this.emit('change', 'change', path)
        }
        last = s.mtimeMs
      } catch (e) {
        this.emit('error', e)
      }
    }, 500)
  }
  public on(ev: string, fn: (...a: any[]) => void) {
    const l = this.handlers.get(ev) ?? []
    l.push(fn)
    this.handlers.set(ev, l)
    return this
  }
  private emit(ev: string, ...a: any[]) {
    this.handlers.get(ev)?.forEach(f => f(...a))
  }
  public close() {
    clearInterval(this.timer)
  }
}
export function watch(path: any, a?: any, b?: any) {
  const listener = typeof a === 'function' ? a : b
  return new FSWatcher(p(path), listener)
}

export type ReadStream = ReturnType<typeof createReadStream>
export type WriteStream = ReturnType<typeof createWriteStream>

const fsDefault = {
  promises,
  constants,
  existsSync,
  readFileSync,
  writeFileSync,
  statSync,
  lstatSync,
  readdirSync,
  mkdirSync,
  realpathSync,
  createReadStream,
  createWriteStream,
  watch,
  Stats,
  readFile: readFileCb,
  stat: statCb,
  lstat: lstatCb,
  readdir: readdirCb,
  writeFile: writeFileCb,
  mkdir: mkdirCb,
  unlink: unlinkCb,
  access: accessCb,
  rename: renameCb,
}
export default fsDefault
