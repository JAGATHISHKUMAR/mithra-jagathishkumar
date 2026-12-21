/** Installable web app: register the service worker (production web build only, never inside the Android app). */
import { Capacitor } from '@capacitor/core'

export function registerServiceWorker() {
  if (!import.meta.env.PROD || Capacitor.isNativePlatform() || !('serviceWorker' in navigator)) return
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      // Not fatal: the app works without offline support (e.g. http on a phone, where service workers are not allowed).
    })
  })
}
