import { useEffect, useSyncExternalStore } from 'react'
import { getSession, ROLE_LABEL, type Role } from '../auth/session'
import { papi } from './api'

/**
 * The organisation's own names for the roles (Admin → Names & terms), e.g. "Branch manager" → "Area lead".
 * Loaded once per signed-in session; until then, and for the demo and MITHRA staff, the default names.
 */
let labels: Record<Role, string> = ROLE_LABEL
let loadedFor: string | null = null
const subs = new Set<() => void>()
const emit = () => subs.forEach((f) => f())

function load() {
  const s = getSession()
  const key = s && s.user.role !== 'super_admin' && s.user.role !== 'billing' ? s.token : null
  if (key === loadedFor) return
  loadedFor = key
  if (!key) {
    labels = ROLE_LABEL
    emit()
    return
  }
  papi<{ roles: Partial<Record<Role, string>> }>('/terms').then(
    (r) => { if (loadedFor === key) { labels = { ...ROLE_LABEL, ...r.roles }; emit() } },
    () => undefined,
  )
}

/** After the admin renames the roles: every screen shows the new names at once. */
export function setRoleLabels(roles: Partial<Record<Role, string>>) {
  labels = { ...ROLE_LABEL, ...roles }
  emit()
}

/** The current name of a role, for text built outside components. Components use useRoleLabels to follow changes. */
export const roleLabel = (r: string): string => labels[r as Role] ?? r

export function useRoleLabels(): Record<Role, string> {
  const v = useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f) } }, () => labels)
  useEffect(load)
  return v
}
