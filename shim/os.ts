import { getNativeEnv } from './bridge'

export const EOL = '\n'
export const homedir = () => getNativeEnv().home
export const tmpdir = () => getNativeEnv().tmp
export const platform = () => 'linux' as const
export const type = () => 'Linux'
export const arch = () => 'arm64'
export const release = () => '5.10.0'
export const hostname = () => getNativeEnv().model || 'android'
export const endianness = () => 'LE' as const
export const cpus = () => [] as any[]
export const totalmem = () => 4 * 1024 * 1024 * 1024
export const freemem = () => 1024 * 1024 * 1024
export const userInfo = () => ({
  username: 'android',
  uid: 0,
  gid: 0,
  shell: '/system/bin/sh',
  homedir: getNativeEnv().home,
})
export const networkInterfaces = () => ({})
export const constants = { signals: {} }
export default {
  EOL,
  homedir,
  tmpdir,
  platform,
  type,
  arch,
  release,
  hostname,
  endianness,
  cpus,
  totalmem,
  freemem,
  userInfo,
  networkInterfaces,
  constants,
}
