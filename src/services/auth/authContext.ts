import { createContext, use } from 'react'
import type { Role, SessionUser } from './session'

export type AuthState = {
  /** 'demo': no server to sign in to, exploring the built-in synthetic data on this device only. */
  mode: 'signed-in' | 'demo'
  user: SessionUser | null
  role: Role | 'demo'
  /** Org admins: the Studio, templates, changesets, audit and users. */
  canConfigure: boolean
  /** Org admins and branch managers (and the demo): the branch dashboard and every officer's work. */
  canManage: boolean
  /** Platform record screens need a server session. */
  canUsePlatform: boolean
  /** The officer code (FO-01…) a field officer signs in as; null for everyone else. */
  officerCode: string | null
  signOut: () => Promise<void>
  /** From the demo: go to the sign-in screen. */
  goToSignIn: () => void
}

export const AuthContext = createContext<AuthState | null>(null)

export function useAuth(): AuthState {
  const v = use(AuthContext)
  if (!v) throw new Error('useAuth needs <AuthProvider>')
  return v
}
