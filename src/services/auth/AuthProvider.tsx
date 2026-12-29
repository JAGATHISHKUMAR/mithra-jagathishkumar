import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router'
import { SignInScreen } from '../../modules/auth/SignInScreen'
import type { SignInMethods } from './session'
import { isUnreachable, papi, PlatformApiError } from '../platform/api'
import { AuthContext, type AuthState } from './authContext'
import { clearSession, getSession, onSessionEnded, saveSession, updateMapToken, updateSessionUser, type Session, type SessionUser } from './session'
import { OperatorConsole } from '../../modules/operator/OperatorConsole'
import { WrongPortal } from '../../modules/auth/WrongPortal'
import { WebOnly } from '../../modules/auth/WebOnly'
import { Capacitor } from '@capacitor/core'
import { entryPortalOf, PORTALS, portalAllows, portalOfPath, SIGN_IN_PATH, signInPortal, TODAY_PATH } from './portal'
import { isStaff } from '../../../shared/portals.ts'
import { appPushToken, disableAppPush, startAppPush } from '../push/appPush'

const DEMO_KEY = 'mithra.demo'

type Phase =
  | { name: 'checking' }
  | { name: 'sign-in'; serverDown: boolean; notice?: string; operatorHere?: boolean; methods?: SignInMethods }
  | { name: 'setup'; allowedHere: boolean; operatorHere: boolean }
  | { name: 'ready'; mode: 'signed-in' | 'demo' }

function initialPhase(): Phase {
  if (getSession()) return { name: 'ready', mode: 'signed-in' }
  try {
    if (sessionStorage.getItem(DEMO_KEY) === '1') return { name: 'ready', mode: 'demo' }
  } catch {
    // ignore
  }
  return { name: 'checking' }
}

/**
 * Who is using MITHRA. A saved session opens the app at once (so it works offline) and is re-checked with the
 * server in the background. Without one, the sign-in screen is shown, or the first-time setup when the server
 * has no users yet. With no server at all (the hosted demo, or the API not running) the built-in synthetic
 * data can still be explored.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [phase, setPhase] = useState<Phase>(initialPhase)
  const [user, setUser] = useState<SessionUser | null>(() => getSession()?.user ?? null)
  const { pathname } = useLocation()
  const navigate = useNavigate()
  // Each portal has its own link (/console, /admin, /manage, /field) and sign-in; its pages keep showing it.
  const portal = signInPortal(pathname)
  const entry = entryPortalOf(pathname)
  const atSignIn = pathname.replace(/\/+$/, '') === SIGN_IN_PATH

  const ask = useCallback(async (notice?: string) => {
    setPhase({ name: 'checking' })
    try {
      const s = await papi<{ needs_setup: boolean; setup_allowed_here?: boolean; operator_setup_allowed_here?: boolean; methods?: SignInMethods }>('/auth/status', { signal: AbortSignal.timeout(6000) })
      const operatorHere = s.operator_setup_allowed_here === true
      setPhase(s.needs_setup ? { name: 'setup', allowedHere: s.setup_allowed_here === true, operatorHere } : { name: 'sign-in', serverDown: false, notice, operatorHere, methods: s.methods })
    } catch (e) {
      // Unreachable, or a host without the platform API (404): nothing to sign in to.
      setPhase({ name: 'sign-in', serverDown: isUnreachable(e) || (e instanceof PlatformApiError && e.status === 404), notice })
    }
  }, [])

  // No saved session: ask the server whether anyone can sign in yet (ask is stable, so this runs once).
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the server's answer decides the first screen
    if (initialPhase().name === 'checking') void ask()
  }, [ask])

  // Re-check a saved session: the role or officer link may have changed, or the account been switched off.
  useEffect(() => {
    if (!getSession()) return
    papi<{ user: SessionUser; map_token?: string }>('/auth/me')
      .then((r) => {
        updateSessionUser(r.user)
        if (r.map_token) updateMapToken(r.map_token)
        setUser(r.user)
      })
      .catch(() => {
        // Offline: keep working with the saved session. A 401 ends the session through onSessionEnded.
      })
  }, [])

  // In the Android app: tapped notifications open their page, and a rotated Firebase token is sent again.
  const userId = user?.id ?? null
  useEffect(() => {
    if (userId && Capacitor.isNativePlatform()) void startAppPush((url) => navigate(url)).catch(() => undefined)
  }, [userId, navigate])

  useEffect(
    () =>
      onSessionEnded(() => {
        setUser(null)
        void ask('Your session has ended. Sign in again.')
      }),
    [ask],
  )

  const signedIn = useCallback((s: Session) => {
    try {
      sessionStorage.removeItem(DEMO_KEY)
    } catch {
      // ignore
    }
    saveSession(s)
    setUser(s.user)
    setPhase({ name: 'ready', mode: 'signed-in' })
    // Signed in at a portal's link: start on that portal's home. Elsewhere (a bookmarked page), stay there.
    const at = entryPortalOf(window.location.pathname)
    if (at && portalAllows(at, s.user.role)) navigate(PORTALS[at].home, { replace: true })
  }, [navigate])

  const exploreDemo = useCallback(() => {
    try {
      sessionStorage.setItem(DEMO_KEY, '1')
    } catch {
      // ignore
    }
    setPhase({ name: 'ready', mode: 'demo' })
  }, [])

  const signOut = useCallback(async () => {
    // The phone stops getting this person's notifications before the session ends (the server needs it to forget).
    if (getSession() && appPushToken()) await disableAppPush().catch(() => undefined)
    if (getSession()) await papi('/auth/logout', { method: 'POST' }).catch(() => undefined)
    clearSession()
    setUser(null)
    // Signing out on a portal's page returns to that portal's own link, where the next person signs in.
    const at = portalOfPath(window.location.pathname)
    if (at && window.location.pathname !== PORTALS[at].path) navigate(PORTALS[at].path, { replace: true })
    else if (window.location.pathname === TODAY_PATH) navigate(SIGN_IN_PATH, { replace: true })
    await ask()
  }, [ask, navigate])

  const goToSignIn = useCallback(() => {
    try {
      sessionStorage.removeItem(DEMO_KEY)
    } catch {
      // ignore
    }
    void ask()
  }, [ask])

  const mode = phase.name === 'ready' ? phase.mode : 'demo'
  const value = useMemo<AuthState>(() => {
    const role = mode === 'demo' || !user ? 'demo' : user.role
    return {
      mode,
      user,
      role,
      canConfigure: role === 'org_admin',
      canManage: role !== 'field_officer',
      canUsePlatform: role !== 'demo',
      officerCode: role === 'field_officer' ? (user?.person?.code ?? null) : null,
      signOut,
      goToSignIn,
    }
  }, [mode, user, signOut, goToSignIn])

  if (phase.name === 'checking')
    return (
      <div role="status" className="grid min-h-dvh place-items-center bg-canvas text-sm text-ink-500">
        Checking sign-in…
      </div>
    )
  if (phase.name === 'sign-in' || phase.name === 'setup')
    return (
      <SignInScreen
        key={portal ?? 'general'}
        setup={phase.name === 'setup' ? (phase.allowedHere ? 'here' : 'elsewhere') : null}
        serverDown={phase.name === 'sign-in' && phase.serverDown}
        notice={phase.name === 'sign-in' ? phase.notice : undefined}
        operatorSetupHere={phase.operatorHere === true}
        methods={phase.name === 'sign-in' ? phase.methods : undefined}
        portal={portal}
        onSignedIn={signedIn}
        onRetry={() => void ask()}
        onExploreDemo={exploreDemo}
      />
    )
  // The phone app is for the field, managers, head office and HR; Admin and the console are on the web.
  if (Capacitor.isNativePlatform() && mode === 'signed-in' && user && (user.role === 'org_admin' || isStaff(user.role))) return <WebOnly user={user} onSignOut={() => void signOut()} />
  // A portal's link while signed in: go to its home, or say whose portal it is if it is not this person's.
  if (entry && mode === 'signed-in' && user) {
    if (!portalAllows(entry, user.role)) return <WrongPortal portal={entry} user={user} onSignOut={() => void signOut()} />
    return <Navigate to={PORTALS[entry].home} replace />
  }
  if ((entry || atSignIn) && mode === 'demo') return <Navigate to={TODAY_PATH} replace />
  // MITHRA's own operators get the Super Admin console only: no field app, no customer data (Bible §36.1).
  if (mode === 'signed-in' && user && isStaff(user.role)) return <OperatorConsole user={user} onSignOut={() => void signOut()} />
  // The general sign-in while signed in: managers and admins start on their team, field users on Today.
  if (atSignIn) return <Navigate to={user?.role === 'field_officer' ? TODAY_PATH : PORTALS.manager.home} replace />
  // A different person (or the demo) starts every screen and device copy afresh.
  return (
    <AuthContext value={value}>
      <SessionScope key={user?.id ?? 'demo'}>{children}</SessionScope>
    </AuthContext>
  )
}

function SessionScope({ children }: { children: ReactNode }) {
  // Operator addresses mean nothing to anyone else (say, after an operator signs out on this device): go home.
  const { pathname } = useLocation()
  if (pathname === '/operator' || pathname.startsWith('/operator/')) return <Navigate to={TODAY_PATH} replace />
  return children
}
