/** `keytar` on Android: tokens are kept in the native Keystore-encrypted store. */
import { call } from '../bridge'

export const getPassword = (service: string, account: string): Promise<string | null> =>
  call('secure.get', service, account)
export const setPassword = (service: string, account: string, password: string): Promise<void> =>
  call('secure.set', service, account, password)
export const deletePassword = (service: string, account: string): Promise<boolean> =>
  call('secure.delete', service, account)
export const findCredentials = (service: string): Promise<Array<{ account: string; password: string }>> =>
  call('secure.list', service)
export default { getPassword, setPassword, deletePassword, findCredentials }
