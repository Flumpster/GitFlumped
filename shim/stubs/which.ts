import { promises as fsp } from '../fs'

/** Minimal `which`: looks through PATH for an executable file. */
export default async function which(
  cmd: string,
  opts: { path?: string; nothrow?: boolean } = {}
): Promise<string | null> {
  const pathEnv = opts.path ?? process.env.PATH ?? ''
  for (const dir of pathEnv.split(':').filter(Boolean)) {
    const candidate = `${dir}/${cmd}`
    try {
      await fsp.access(candidate, 1)
      return candidate
    } catch {
      // keep looking
    }
  }
  if (opts.nothrow) {
    return null
  }
  const err: any = new Error(`not found: ${cmd}`)
  err.code = 'ENOENT'
  throw err
}
which.sync = () => null
