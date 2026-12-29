import { Capacitor } from '@capacitor/core'
import { PORTALS, type PortalId } from '../../../shared/portals'
import { API_BASE } from '../apiBase'

export { PORTALS, SIGN_IN_PATH, TODAY_PATH, homePortalOf, portalAllows, type PortalId } from '../../../shared/portals'

const under = (pathname: string, p: string) => pathname === p || pathname.startsWith(`${p}/`)

/** A portal's own link (/console, /admin, /manage, /field), or null. */
export function entryPortalOf(pathname: string): PortalId | null {
  const p = pathname.replace(/\/+$/, '') || '/'
  return (Object.values(PORTALS).find((x) => x.path === p)?.id as PortalId | undefined) ?? null
}

const FIELD_PAGES = ['/work', '/collections', '/map', '/planner', '/customers', '/sourcing', '/tasks', '/voice']

/**
 * The portal a page belongs to, so a session that ends there shows that portal's sign-in. Pages shared by several
 * portals (records, apps, approvals) Today and the general sign-in have none.
 */
export function portalOfPath(pathname: string): PortalId | null {
  const entry = entryPortalOf(pathname)
  if (entry) return entry
  if (under(pathname, '/operator')) return 'console'
  if (under(pathname, '/studio')) return 'admin'
  if (under(pathname, '/team') || under(pathname, '/manager')) return 'manager'
  if (FIELD_PAGES.some((p) => under(pathname, p))) return 'field'
  return null
}

/** The portal whose sign-in this page shows. The Android app is the field app. */
export function signInPortal(pathname: string): PortalId | null {
  return portalOfPath(pathname) ?? (Capacitor.isNativePlatform() ? 'field' : null)
}

/** The site's address, for links people are given. The Android app's own address (https://localhost) is not one. */
export function siteBase(): string {
  if (Capacitor.isNativePlatform()) return /^https?:\/\//.test(API_BASE) ? API_BASE : ''
  return window.location.origin
}

export const portalLink = (id: PortalId) => `${siteBase()}${PORTALS[id].path}`
