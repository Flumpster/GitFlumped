/**
 * Lets the DevTools "Select folder" buttons (Sources workspace and Overrides) use a real folder
 * on the device. DevTools reads and writes a folder through the old DOMFileSystem entry API, which
 * a WebView can't give it from a folder chooser, so this implements that API on top of the app's
 * own file access and wires it to the app's folder chooser.
 */
import { promises as fsp } from './fs'

const STORE_KEY = 'flumpdevtoolsfolders'

type Ok<T> = (value: T) => void
type Fail = (error: Error) => void

function domError(name: string, message: string): Error {
  return Object.assign(new Error(message), { name })
}

/** Turns a path typed by DevTools into one below the root, with no ".." escapes. */
function below(root: string, rel: string): string {
  const parts: string[] = []
  for (const part of rel.split('/')) {
    if (part === '' || part === '.') {
      continue
    }
    if (part === '..') {
      parts.pop()
    } else {
      parts.push(part)
    }
  }
  return parts.length ? `${root}/${parts.join('/')}` : root
}

function run<T>(work: () => Promise<T>, ok: Ok<T>, fail: Fail) {
  work().then(
    v => ok(v),
    e => fail(e && e.name ? e : domError(e && e.code === 'ENOENT' ? 'NotFoundError' : 'InvalidStateError', String(e?.message ?? e)))
  )
}

class DeviceEntry {
  public readonly name: string
  public readonly fullPath: string
  public readonly isFile: boolean
  public readonly isDirectory: boolean

  public constructor(
    protected readonly root: string,
    protected readonly path: string,
    isDir: boolean,
    public readonly filesystem: any
  ) {
    this.isDirectory = isDir
    this.isFile = !isDir
    this.fullPath = path === root ? '/' : path.slice(root.length)
    this.name = path.slice(path.lastIndexOf('/') + 1)
  }

  protected make(path: string, isDir: boolean): DeviceEntry {
    return isDir
      ? new DeviceDirectory(this.root, path, this.filesystem)
      : new DeviceFile(this.root, path, this.filesystem)
  }

  public getMetadata(ok: Ok<{ modificationTime: Date; size: number }>, fail: Fail = () => {}) {
    run(
      async () => {
        const s = await fsp.stat(this.path)
        return { modificationTime: new Date(s.mtimeMs), size: s.size }
      },
      ok,
      fail
    )
  }

  public getParent(ok: Ok<DeviceDirectory>, fail: Fail = () => {}) {
    const parent = this.path === this.root ? this.root : this.path.slice(0, this.path.lastIndexOf('/'))
    run(async () => new DeviceDirectory(this.root, parent.length < this.root.length ? this.root : parent, this.filesystem), ok, fail)
  }

  public remove(ok: () => void, fail: Fail = () => {}) {
    run(
      async () => {
        if (this.isDirectory) {
          await fsp.rmdir(this.path)
        } else {
          await fsp.unlink(this.path)
        }
      },
      () => ok(),
      fail
    )
  }

  public moveTo(parent: DeviceDirectory, newName: string | undefined, ok: Ok<DeviceEntry>, fail: Fail = () => {}) {
    const target = `${(parent as any).path}/${newName || this.name}`
    run(
      async () => {
        await fsp.rename(this.path, target)
        return this.make(target, this.isDirectory)
      },
      ok,
      fail
    )
  }
}

class DeviceFile extends DeviceEntry {
  public constructor(root: string, path: string, filesystem: any) {
    super(root, path, false, filesystem)
  }

  public file(ok: Ok<File>, fail: Fail = () => {}) {
    run(
      async () => {
        const [data, s] = await Promise.all([fsp.readFile(this.path), fsp.stat(this.path)])
        return new File([data as any], this.name, { lastModified: s.mtimeMs })
      },
      ok,
      fail
    )
  }

  public createWriter(ok: Ok<any>, fail: Fail = () => {}) {
    const path = this.path
    const writer: any = {
      position: 0,
      length: 0,
      onwriteend: null,
      onerror: null,
      write(blob: Blob) {
        blob
          .arrayBuffer()
          .then(buf => fsp.writeFile(path, new Uint8Array(buf)))
          .then(
            () => {
              writer.length = blob.size
              writer.position = blob.size
              writer.onwriteend?.({})
            },
            e => writer.onerror?.(e)
          )
      },
      truncate(size: number) {
        fsp.truncate(path, size).then(
          () => {
            writer.length = size
            writer.onwriteend?.({})
          },
          e => writer.onerror?.(e)
        )
      },
    }
    run(async () => writer, ok, fail)
  }
}

class DeviceDirectory extends DeviceEntry {
  public constructor(root: string, path: string, filesystem: any) {
    super(root, path, true, filesystem)
  }

  private open(rel: string, opts: { create?: boolean; exclusive?: boolean } | undefined, wantDir: boolean, ok: Ok<DeviceEntry>, fail: Fail) {
    const target = below(this.root, `${this.path.slice(this.root.length)}/${rel}`)
    run(
      async () => {
        let s: any = null
        try {
          s = await fsp.stat(target)
        } catch {
          s = null
        }
        if (s) {
          if (opts?.create && opts.exclusive) {
            throw domError('InvalidModificationError', 'already exists')
          }
          if (s.isDirectory() !== wantDir) {
            throw domError('TypeMismatchError', 'wrong kind of entry')
          }
        } else if (opts?.create) {
          if (wantDir) {
            await fsp.mkdir(target, { recursive: true })
          } else {
            await fsp.writeFile(target, new Uint8Array(0))
          }
        } else {
          throw domError('NotFoundError', 'not found')
        }
        return this.make(target, wantDir)
      },
      ok,
      fail
    )
  }

  public getFile(rel: string, opts: any, ok: Ok<DeviceEntry>, fail: Fail = () => {}) {
    this.open(rel, opts, false, ok, fail)
  }

  public getDirectory(rel: string, opts: any, ok: Ok<DeviceEntry>, fail: Fail = () => {}) {
    this.open(rel, opts, true, ok, fail)
  }

  public createReader() {
    let done = false
    return {
      readEntries: (ok: Ok<DeviceEntry[]>, fail: Fail = () => {}) => {
        if (done) {
          ok([])
          return
        }
        done = true
        run(
          async () => {
            const list = await fsp.readdir(this.path, { withFileTypes: true })
            return list.map((d: any) => this.make(`${this.path}/${d.name}`, d.isDirectory()))
          },
          ok,
          fail
        )
      },
    }
  }

  public removeRecursively(ok: () => void, fail: Fail = () => {}) {
    run(() => fsp.rm(this.path, { recursive: true, force: true }), () => ok(), fail)
  }
}

/** A folder on the device shaped like the browser's DOMFileSystem. */
function folderFileSystem(path: string, name: string) {
  const fileSystem: any = { name, root: null }
  fileSystem.root = new DeviceDirectory(path, path, fileSystem)
  return fileSystem
}

// ------------------------------------------------------------------ the DevTools host

const folders = new Map<string, { path: string; fileSystem: any }>()
let counter = 0

function saved(): string[] {
  try {
    return JSON.parse(localStorage.getItem(STORE_KEY) || '[]')
  } catch {
    return []
  }
}

function remember(list: string[]) {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(list))
  } catch {
    // not remembered, that's all
  }
}

function describe(path: string, type: string) {
  const name = `flumpfolder${++counter}`
  folders.set(name, { path, fileSystem: folderFileSystem(path, name) })
  return { fileSystemName: name, fileSystemPath: path, rootURL: `filesystem:flump/${name}/`, type }
}

/** Replaces the DevTools host's file system methods so the folder chooser and real folders are used. */
export function connectFolders(host: any) {
  const events = host.events
  const originalIsolated = host.isolatedFileSystem?.bind(host)

  host.addFileSystem = async (type?: string) => {
    const { dialog } = await import('./electron')
    const picked = await dialog.showOpenDialog({
      title: 'Choose a folder for DevTools',
      properties: ['openDirectory'],
    })
    const path = picked.filePaths[0]?.replace(/\/+$/, '')
    if (picked.canceled || !path) {
      return
    }
    const known = saved()
    if (!known.includes(path)) {
      remember([...known, path])
    }
    events.dispatchEventToListeners('fileSystemAdded', {
      fileSystem: describe(path, typeof type === 'string' ? type : ''),
    })
  }

  host.removeFileSystem = (path: string) => {
    remember(saved().filter(p => p !== path))
    events.dispatchEventToListeners('fileSystemRemoved', path)
  }

  host.isolatedFileSystem = (name: string, rootURL: string) =>
    folders.get(name)?.fileSystem ?? originalIsolated?.(name, rootURL)

  // folders added earlier come back when the panel opens again
  for (const path of saved()) {
    events.dispatchEventToListeners('fileSystemAdded', { fileSystem: describe(path, '') })
  }
}
