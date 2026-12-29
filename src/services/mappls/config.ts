import { getSession } from '../auth/session'

const productionProxy = 'https://mithra-mapplworld.vercel.app/api/mappls'
// The web app (dev and preview) goes through the MITHRA server, which meters each call per customer. The Android
// build has no same-origin server, so it uses the hosted proxy (not metered) unless VITE_MAPPLS_PROXY_BASE is set.
const defaultProxy = import.meta.env.MODE === 'android' ? productionProxy : '/api/mappls'

/** The browser talks only to our proxy; this placeholder is replaced server-side. */
export const MAPPLS_PROXY_KEY = 'browser-proxy'

/**
 * The key the SDK sends to our proxy: the signed-in customer's map token, so the proxy can count the call against
 * that customer; the placeholder for the demo. Either way the proxy swaps in its own Mappls key.
 */
export const mapplsKey = () => getSession()?.map_token ?? MAPPLS_PROXY_KEY
export const MAPPLS_API_BASE = (import.meta.env.VITE_MAPPLS_PROXY_BASE?.trim() || defaultProxy).replace(/\/+$/, '')

/** Marker colours, kept in step with the CSS status tokens. */
export const MARKER_COLOURS = {
  pending: '#d97706',
  completed: '#16a34a',
  overdue: '#dc2626',
  none: '#64748b',
  group: '#7c3aed',
  branch: '#0b1f33',
} as const
