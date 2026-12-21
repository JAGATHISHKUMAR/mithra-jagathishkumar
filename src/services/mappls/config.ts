const productionProxy = 'https://mithra-mapplworld.vercel.app/api/mappls'
const defaultProxy = import.meta.env.PROD && import.meta.env.MODE !== 'android'
  ? '/api/mappls'
  : productionProxy

/** The browser talks only to our proxy; this placeholder is replaced server-side. */
export const MAPPLS_PROXY_KEY = 'browser-proxy'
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
