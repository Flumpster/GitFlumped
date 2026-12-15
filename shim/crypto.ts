import { sha256, sha224, sha512, sha384 } from '@noble/hashes/sha2.js'
import { sha1, md5 } from '@noble/hashes/legacy.js'
import { Buffer } from 'buffer'
import { Writable } from 'stream'

const algos: Record<string, any> = { sha1, sha256, sha224, sha512, sha384, md5 }

class Hash extends Writable {
  private chunks: Uint8Array[] = []
  public constructor(private readonly algo: string) {
    super()
    if (!algos[algo.toLowerCase().replace('-', '')]) {
      throw new Error(`Digest method not supported: ${algo}`)
    }
  }
  public _write(chunk: any, enc: string, done: () => void) {
    this.chunks.push(
      typeof chunk === 'string' ? Buffer.from(chunk, enc as BufferEncoding) : chunk
    )
    done()
  }
  public update(data: any, enc?: string) {
    this.chunks.push(
      typeof data === 'string'
        ? Buffer.from(data, (enc as BufferEncoding) || 'utf8')
        : data
    )
    return this
  }
  public digest(enc?: string): any {
    const fn = algos[this.algo.toLowerCase().replace('-', '')]
    const h = fn.create()
    for (const c of this.chunks) {
      h.update(c)
    }
    const out = Buffer.from(h.digest())
    return enc && enc !== 'buffer' ? out.toString(enc as BufferEncoding) : out
  }
}

export const createHash = (algo: string) => new Hash(algo)

export function randomBytes(n: number) {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(n)))
}
export function randomUUID() {
  return crypto.randomUUID()
}
export function randomInt(max: number) {
  return Math.floor(Math.random() * max)
}
export const webcrypto = crypto
export default { createHash, randomBytes, randomUUID, randomInt, webcrypto }
