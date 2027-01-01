import { API_BASE } from '../apiBase'
import { getSession } from '../auth/session'

// The MITHRA server passes map calls on, meters them per customer and holds the keys. The web app is served by it;
// the Android app reaches it at VITE_API_BASE, like everything else. Only an app build with no server set uses the
// hosted proxy (not metered).
const hostedProxy = 'https://mithra-mapplworld.vercel.app/api/mappls'
const defaultProxy = import.meta.env.MODE === 'android' ? (API_BASE ? `${API_BASE}/api/mappls` : hostedProxy) : '/api/mappls'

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
