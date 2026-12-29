/**
 * The signed-in session on this device: the bearer token from POST /api/v1/auth/login and the user it belongs to.
 * The token is opaque and expires on the server after 30 days; signing out deletes it there too.
 */
export type Role = 'org_admin' | 'branch_manager' | 'head_office' | 'hr' | 'field_officer' | 'super_admin' | 'billing'

export type SessionUser = {
  id: string
  username: string
  name: string
  role: Role
  /** For field officers: the officer record they sign in as. */
  person: { id: string; name: string; code: string | null; deleted: boolean } | null
  /** The customer organisation (for operators: the MITHRA operators account). */
  org?: { id: string; name: string; sandbox_of?: { id: string; name: string } | null }
  /** Google account email and mobile number this person may sign in with. */
  email?: string | null
  phone?: string | null
  sign_in?: { password: boolean; google: boolean; phone: boolean; google_linked: boolean }
  active: boolean
}

/** Ways of signing in the server has switched on (GET /auth/status). */
export type SignInMethods = {
  password: boolean
  google: { client_id: string } | null
  /** test_delivery: codes are printed in the server window, not sent by SMS. */
  phone: { test_delivery: boolean } | null
  mappls_world: null
}

/**
 * map_token: names this customer to the Mappls World proxy so map use is counted against it (it is not a Mappls key).
 * Sessions saved before accounts existed have none until /auth/me refreshes them.
 */
export type Session = { token: string; expires_at: string; user: SessionUser; map_token?: string }

const KEY = 'mithra.session.v1'
/** Copies of a user's records on this device; removed on sign-out so the next person cannot read them. */
const PERSONAL_KEYS = ['mithra.fielddata.v1', 'mithra.tasks.v2', 'mithra.leadtasks.v1']

export const ROLE_LABEL: Record<Role, string> = { org_admin: 'Org admin', branch_manager: 'Branch manager', head_office: 'Head office', hr: 'HR', field_officer: 'Field officer', super_admin: 'MITHRA operator', billing: 'MITHRA finance' }

let current: Session | null = read()

function read(): Session | null {
  try {
    const raw = localStorage.getItem(KEY)
    const s = raw ? (JSON.parse(raw) as Session) : null
    return s && new Date(s.expires_at).getTime() > Date.now() ? s : null
  } catch {
    return null
  }
}

export const getSession = () => current

export function saveSession(s: Session) {
  // A different person on this device: do not show them the last person's copies.
  const last = localStorage.getItem('mithra.lastUser')
  if (last && last !== s.user.id) clearPersonalData()
  current = s
  try {
    localStorage.setItem(KEY, JSON.stringify(s))
    localStorage.setItem('mithra.lastUser', s.user.id)
  } catch {
    // Storage blocked: the session lasts until the tab closes.
  }
}

/**
 * New details for the session this page already has. Someone else may have signed in from another tab since:
 * then the stored session is theirs, and this page must not put the earlier person back.
 */
function refreshSession(s: Session) {
  if (read()?.token === s.token) saveSession(s)
  else current = s
}

export function updateSessionUser(user: SessionUser) {
  if (!current) return
  refreshSession({ ...current, user })
}

export function updateMapToken(map_token: string) {
  if (!current || current.map_token === map_token) return
  refreshSession({ ...current, map_token })
}

export function clearSession() {
  current = null
  try {
    localStorage.removeItem(KEY)
  } catch {
    // ignore
  }
  clearPersonalData()
}

function clearPersonalData() {
  try {
    for (const k of PERSONAL_KEYS) localStorage.removeItem(k)
  } catch {
    // ignore
  }
}

/** Headers for an API call as the signed-in user. */
export const authHeaders = (): Record<string, string> => (current ? { Authorization: `Bearer ${current.token}` } : {})

// The server answered "your session has ended": the sign-in screen listens for this.
const listeners = new Set<() => void>()
export function onSessionEnded(fn: () => void) {
  listeners.add(fn)
  return () => void listeners.delete(fn)
}
export function sessionEnded() {
  if (!current) return
  clearSession()
  for (const fn of listeners) fn()
}
