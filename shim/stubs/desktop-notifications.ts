/**
 * Replacement for the desktop-notifications library: shows Android's own notifications.
 * The real work happens in main_process.ts (show, tap) and in the native app (permission, settings).
 */
import { call } from '../bridge'

export type DesktopNotificationPermission = 'default' | 'granted' | 'denied'
export const supportsNotifications = () => true
export const supportsNotificationsPermissionRequest = () => true
/** opened through shell.openExternal, which sends this to Android's notification settings */
export const getNotificationSettingsUrl = () => 'android-notification-settings'
export const getNotificationsPermission = async (): Promise<DesktopNotificationPermission> => {
  try {
    return (await call('app.notificationsPermission')) as DesktopNotificationPermission
  } catch {
    return 'granted'
  }
}
export const requestNotificationsPermission = async () => {
  try {
    return !!(await call('app.requestNotifications'))
  } catch {
    return false
  }
}
export const showNotification = async () => null
export const initializeNotifications = () => {}
export const terminateNotifications = () => {}
export const onNotificationEvent = () => {}
