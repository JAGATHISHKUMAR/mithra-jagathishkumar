/**
 * Notifications in the Android app, through Firebase Cloud Messaging (@capacitor/push-notifications).
 *
 * Offered only when both sides are set up: the APK was built with google-services.json (MithraTracker.pushAvailable)
 * and the server has FCM_SERVICE_ACCOUNT (preferences say push.app). The registration token goes to the server,
 * which sends through Firebase; tapping a notification opens the page it points to.
 */
import { Capacitor } from '@capacitor/core'
import { PushNotifications } from '@capacitor/push-notifications'
import { papi } from '../platform/api'
import { Native } from '../people/tracker'
const TOKEN_KEY = 'mithra.fcm.token'

/** Whether this install of the app can receive push at all. */
export async function appPushBuiltIn(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false
  try {
    return (await Native.pushAvailable()).available
  } catch {
    return false
  }
}

export const appPushToken = () => localStorage.getItem(TOKEN_KEY)

/** Ask Android for permission, get the token from Firebase and give it to the server. */
export async function enableAppPush(): Promise<void> {
  let perm = await PushNotifications.checkPermissions()
  if (perm.receive === 'prompt' || perm.receive === 'prompt-with-rationale') perm = await PushNotifications.requestPermissions()
  if (perm.receive !== 'granted') throw new Error('Notifications are turned off for MITHRA. Allow them in the phone’s settings, then try again.')
  const token = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Firebase did not answer. Check the phone is online, then try again.')), 20_000)
    void PushNotifications.addListener('registration', (t) => {
      clearTimeout(timer)
      resolve(t.value)
    })
    void PushNotifications.addListener('registrationError', (e) => {
      clearTimeout(timer)
      reject(new Error(`Firebase refused the registration: ${e.error}`))
    })
    void PushNotifications.register()
  }).finally(() => void PushNotifications.removeAllListeners().then(listenForTaps))
  await papi('/notifications/app-device', { body: { token, platform: 'android' } })
  localStorage.setItem(TOKEN_KEY, token)
}

/** Stop push on this phone (and on sign-out, so the next person does not get these messages). */
export async function disableAppPush(): Promise<void> {
  const token = appPushToken()
  localStorage.removeItem(TOKEN_KEY)
  if (token) await papi('/notifications/app-device', { method: 'DELETE', body: { token } }).catch(() => undefined)
  await PushNotifications.unregister().catch(() => undefined)
}

let navigateTo: ((url: string) => void) | null = null
function listenForTaps() {
  void PushNotifications.addListener('pushNotificationActionPerformed', (a) => {
    const url = (a.notification.data as { url?: unknown } | undefined)?.url
    if (typeof url === 'string' && url.startsWith('/') && navigateTo) navigateTo(url)
  })
}

/**
 * After sign-in in the app: open tapped notifications in the app, and refresh the token Firebase may have rotated
 * (only when push was turned on here before and permission is still granted).
 */
export async function startAppPush(navigate: (url: string) => void): Promise<void> {
  navigateTo = navigate
  if (!(await appPushBuiltIn())) return
  listenForTaps()
  if (!appPushToken()) return
  const perm = await PushNotifications.checkPermissions().catch(() => null)
  if (perm?.receive === 'granted') await enableAppPush().catch(() => undefined)
}
