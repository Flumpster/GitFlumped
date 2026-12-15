import { promises, FileHandle } from './fs'
export { FileHandle }
export const readFile = promises.readFile
export const writeFile = promises.writeFile
export const appendFile = promises.appendFile
export const stat = promises.stat
export const lstat = promises.lstat
export const readdir = promises.readdir
export const mkdir = promises.mkdir
export const rm = promises.rm
export const rmdir = promises.rmdir
export const unlink = promises.unlink
export const rename = promises.rename
export const realpath = promises.realpath
export const readlink = promises.readlink
export const symlink = promises.symlink
export const copyFile = promises.copyFile
export const cp = promises.cp
export const utimes = promises.utimes
export const chmod = promises.chmod
export const mkdtemp = promises.mkdtemp
export const access = promises.access
export const truncate = promises.truncate
export const open = promises.open
export const constants = promises.constants
export default promises
