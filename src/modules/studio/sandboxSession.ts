import { getSession, saveSession, type Session } from '../../services/auth/session'

/** The live session, kept on this device while the admin works in the sandbox. */
const LIVE = 'mithra.liveSession'

export type SandboxStatus = {
  is_sandbox: boolean
  live: { id: string; name: string }
  sandbox: { id: string; created_at: string; refreshed_at: string; changes: number; conflicts: number } | null
}
export type SandboxChange = { type: string; key: string; label: string; op: 'upsert' | 'delete' }
export type SandboxConflict = SandboxChange & { reason: string }

/** Switch this device to the sandbox session, keeping the live one to come back to, and start the app again. */
export function switchToSandbox(s: Session, to = '/studio') {
  const live = getSession()
  if (live) localStorage.setItem(LIVE, JSON.stringify(live))
  saveSession(s)
  window.location.assign(to)
}

export function hasLiveSession() {
  try {
    const raw = localStorage.getItem(LIVE)
    return !!raw && new Date((JSON.parse(raw) as Session).expires_at).getTime() > Date.now()
  } catch {
    return false
  }
}

/** Back to the live session (false when it has ended: sign in again). */
export function backToLive(to = '/studio/changesets') {
  try {
    const raw = localStorage.getItem(LIVE)
    const s = raw ? (JSON.parse(raw) as Session) : null
    localStorage.removeItem(LIVE)
    if (!s || new Date(s.expires_at).getTime() <= Date.now()) return false
    saveSession(s)
    window.location.assign(to)
    return true
  } catch {
    return false
  }
}

