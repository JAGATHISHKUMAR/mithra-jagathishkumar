/** Mappls World configuration. Only the publishable (mpk_) key is ever read in the browser. */
export const MAPPLS_API_BASE = 'https://api.mappls.world'

export type KeyCheck = { ok: true; key: string } | { ok: false; reason: 'missing' | 'secret-key' | 'bad-format' }

export function getPublishableKey(): KeyCheck {
  const key = (import.meta.env.VITE_MAPPLS_PUBLIC_KEY ?? '').trim()
  if (!key) return { ok: false, reason: 'missing' }
  // Secret keys must never reach the browser; Mappls rejects them from any page anyway.
  if (key.startsWith('msk_')) return { ok: false, reason: 'secret-key' }
  if (!key.startsWith('mpk_')) return { ok: false, reason: 'bad-format' }
  return { ok: true, key }
}

/** Marker colours, kept in step with the CSS status tokens. */
export const MARKER_COLOURS = {
  pending: '#d97706',
  completed: '#16a34a',
  overdue: '#dc2626',
  none: '#64748b',
  group: '#7c3aed',
  branch: '#0b1f33',
} as const
