/** Loopback TCP server for the credential helper (see lib/trampoline). */
import { EventEmitter } from 'events'
import { Duplex } from 'stream'
import { Buffer } from 'buffer'
import { call, listen, unlisten, b64ToBytes, bytesToB64, newStreamId } from './bridge'

export class Socket extends Duplex {
  public constructor(private readonly connId: string) {
    super()
    listen(connId, (type, payload) => {
      if (type === 'data') {
        this.push(Buffer.from(b64ToBytes(payload)))
      } else if (type === 'end') {
        this.push(null)
        unlisten(connId)
      }
    })
  }
  public _read() {}
  public _write(chunk: any, enc: string, done: (e?: Error | null) => void) {
    const bytes = typeof chunk === 'string' ? Buffer.from(chunk, enc as BufferEncoding) : chunk
    call('net.write', this.connId, bytesToB64(bytes)).then(
      () => done(),
      e => done(e)
    )
  }
  public _final(done: (e?: Error | null) => void) {
    call('net.end', this.connId).then(
      () => done(),
      () => done()
    )
  }
}

export interface AddressInfo {
  address: string
  family: string
  port: number
}

export class Server extends EventEmitter {
  private serverId = newStreamId('s')
  private _port: number | null = null

  public constructor(connectionListener?: (socket: Socket) => void) {
    super()
    if (connectionListener) {
      this.on('connection', connectionListener)
    }
  }

  public listen(port: number, host?: any, cb?: () => void) {
    const done = typeof host === 'function' ? host : cb
    listen(this.serverId, (type, payload) => {
      if (type === 'conn') {
        this.emit('connection', new Socket(payload))
      }
    })
    call<number>('net.listen', this.serverId, port).then(
      p => {
        this._port = p
        done?.()
        this.emit('listening')
      },
      e => this.emit('error', e)
    )
    return this
  }

  public address(): AddressInfo | null {
    return this._port === null
      ? null
      : { address: '127.0.0.1', family: 'IPv4', port: this._port }
  }

  public close(cb?: () => void) {
    unlisten(this.serverId)
    this._port = null
    call('net.close', this.serverId).then(() => cb?.(), () => cb?.())
    return this
  }

  public unref() {
    return this
  }
  public ref() {
    return this
  }
}

export function createServer(listener?: (socket: Socket) => void) {
  return new Server(listener)
}

export function isIPv4(s: string) {
  return /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/.test(s)
}
export function isIPv6(s: string) {
  return s.includes(':')
}
export function isIP(s: string) {
  return isIPv4(s) ? 4 : isIPv6(s) ? 6 : 0
}
export default { createServer, Server, Socket, isIPv4, isIPv6, isIP }
