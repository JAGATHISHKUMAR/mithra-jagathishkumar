/** Android app only: hardware back button and status bar. Does nothing on the web. */
import { App } from '@capacitor/app'
import { Capacitor } from '@capacitor/core'
import { StatusBar, Style } from '@capacitor/status-bar'

export function initNativeApp() {
  if (!Capacitor.isNativePlatform()) return
  document.documentElement.classList.add('native-app')
  // Back goes back through the app's pages; on the first page it leaves the app.
  void App.addListener('backButton', ({ canGoBack }) => {
    if (canGoBack) window.history.back()
    else void App.exitApp()
  })
  // Dark icons on the white top bar.
  void StatusBar.setStyle({ style: Style.Light }).catch(() => {})
  void StatusBar.setBackgroundColor({ color: '#FFFFFF' }).catch(() => {})
}
