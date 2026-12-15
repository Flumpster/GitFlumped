/** Locations of the helper programs that git calls back into the app with. */
import { getNativeEnv } from '../bridge'

const bin = () => `${getNativeEnv().prefix}/bin`

export const getDesktopAskpassTrampolinePath = () => `${bin()}/desktop-askpass-trampoline`
export const getDesktopAskpassTrampolineFilename = () => 'desktop-askpass-trampoline'
export const getDesktopCredentialHelperTrampolinePath = () =>
  `${bin()}/desktop-credential-helper-trampoline`
export const getDesktopCredentialHelperTrampolineFilename = () =>
  'desktop-credential-helper-trampoline'
export const getSSHWrapperPath = () => `${bin()}/ssh-wrapper`
export const getSSHWrapperFilename = () => 'ssh-wrapper'
