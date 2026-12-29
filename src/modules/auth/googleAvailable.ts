import { Capacitor } from '@capacitor/core'

/**
 * Google blocks its sign-in inside app web views (the Android app is one), so the button is offered in browsers
 * only; the app offers the mobile-number code and the password instead.
 */
export const googleAvailableHere = () => !Capacitor.isNativePlatform()
