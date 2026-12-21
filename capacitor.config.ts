import type { CapacitorConfig } from '@capacitor/cli'

/**
 * MITHRA Android app: the built web app (dist/) inside a native WebView.
 * Pages load from https://localhost, a secure context, so location and the microphone work.
 * allowMixedContent lets the app reach the MITHRA API on the office Wi-Fi over plain http (VITE_API_BASE).
 */
const config: CapacitorConfig = {
  appId: 'app.mithra.field',
  appName: 'MITHRA',
  webDir: 'dist',
  android: {
    allowMixedContent: true,
  },
  server: {
    androidScheme: 'https',
    cleartext: true,
  },
}

export default config
