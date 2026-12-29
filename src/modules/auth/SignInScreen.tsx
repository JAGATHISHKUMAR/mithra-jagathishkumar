import { Capacitor } from '@capacitor/core'
import { ArrowLeft, Building2, KeyRound, Loader2, RefreshCw, ServerOff, ShieldCheck, Smartphone } from 'lucide-react'
import { useCallback, useEffect, useId, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Logo } from '../../components/Logo'
import { PORTALS, type PortalId } from '../../services/auth/portal'
import { Button } from '../../components/ui/Button'
import { papi, PlatformApiError } from '../../services/platform/api'
import type { Session, SignInMethods } from '../../services/auth/session'
import { GoogleButton } from './GoogleButton'
import { googleAvailableHere } from './googleAvailable'
import { inputCls } from '../sourcing/formStyles'
import { Field, FormError, PasswordInput } from './AuthFields'
import { messageOf, useServerErrors, type FormMessage } from './serverErrors'
import { SignupForm } from './SignupForm'
import { useSignupInfo } from './signupInfo'

type Props = {
  /** A brand-new server: create the MITHRA operator here, or (another device) on the server's own computer. */
  setup: 'here' | 'elsewhere' | null
  serverDown: boolean
  notice?: string
  onSignedIn: (s: Session) => void
  onRetry: () => void
  onExploreDemo: () => void
  /** No MITHRA operator exists yet and this is the server's own computer: offer to create one. */
  operatorSetupHere?: boolean
  /** Ways of signing in the server offers; an older server sends none (password only). */
  methods?: SignInMethods
  /** The portal whose sign-in this is (its own link), or null for the general sign-in. */
  portal?: PortalId | null
}

/** What each portal's sign-in says about who gave you your account, and who to ask. */
const WHO_SET_YOU_UP: Record<PortalId | 'general', { from: string; ask: string }> = {
  console: { from: 'set up for you on the MITHRA server', ask: 'Ask whoever runs the MITHRA server to set a new one.' },
  admin: { from: 'you chose when you created the account, or that your MITHRA contact set up for you', ask: 'Ask your MITHRA contact, or another admin in your organisation, to set a new one.' },
  manager: { from: 'your organisation’s admin added for you', ask: 'Ask your organisation’s admin to set a new one.' },
  field: { from: 'your organisation’s admin added for you', ask: 'Ask your organisation’s admin to set a new one.' },
  general: { from: 'your org admin added for you', ask: 'Ask your org admin to set a new one.' },
}

/** The customer-facing portals, for "sign in straight to" links. The MITHRA Console is only reached by its own link. */
const CUSTOMER_PORTALS: PortalId[] = ['field', 'manager', 'admin']
const SHORT: Record<PortalId, string> = { console: 'Console', admin: 'Admin', manager: 'Manager', field: 'Field app' }

/**
 * Sign in. On a brand-new server there is one way in (SaaS): create the MITHRA operator on the server's own
 * computer; the operator then creates each customer with its admin, and the admin invites their people.
 */
export function SignInScreen({ setup, serverDown, notice, onSignedIn, onRetry, onExploreDemo, operatorSetupHere = false, methods, portal = null }: Props) {
  const [operator, setOperator] = useState(false)
  // The operator account belongs to the MITHRA Console; customers' portals do not offer to create it.
  const offerOperator = operatorSetupHere && (portal === null || portal === 'console')
  // A company without an account creates one from the Admin sign-in (?create=1), when the server allows it.
  const [params, setParams] = useSearchParams()
  const signup = useSignupInfo(portal === 'admin' && !serverDown && !setup)
  const creating = !!signup?.open && params.get('create') === '1'
  const showCreate = (on: boolean) => setParams(on ? { create: '1' } : {}, { replace: false })
  return (
    <div className="grid min-h-dvh place-items-center bg-canvas px-4 py-10">
      <div className={`w-full ${creating ? 'max-w-lg' : 'max-w-sm'}`}>
        <div className="mb-6 flex flex-col items-center gap-2">
          <Logo />
          {portal && <PortalBadge portal={portal} />}
        </div>
        <div className="rounded-2xl border border-line bg-surface p-6 shadow-card">
          {operator && offerOperator && !serverDown ? (
            <SetupForm onSignedIn={onSignedIn} onCancel={() => setOperator(false)} />
          ) : serverDown ? (
            <ServerDown onRetry={onRetry} onExploreDemo={onExploreDemo} />
          ) : setup === 'here' ? (
            <SetupForm onSignedIn={onSignedIn} />
          ) : setup === 'elsewhere' ? (
            <SetupElsewhere onRetry={onRetry} onExploreDemo={onExploreDemo} />
          ) : creating && signup ? (
            <SignupForm info={signup} onSignedIn={onSignedIn} onCancel={() => showCreate(false)} />
          ) : (
            <LoginForm notice={notice} onSignedIn={onSignedIn} methods={methods} portal={portal} />
          )}
        </div>
        {signup?.open && !creating && (
          <div className="mt-4 rounded-2xl border border-line bg-surface p-4 text-center">
            <p className="text-sm text-ink-700">New to MITHRA? Set up your organisation in a few minutes.</p>
            <Button variant="secondary" className="mt-2 w-full" onClick={() => showCreate(true)}>
              <Building2 className="size-4" aria-hidden /> Create an account
            </Button>
          </div>
        )}
        {!serverDown && !setup && !operator && !creating && <OtherPortals portal={portal} />}
        {offerOperator && !operator && !serverDown && !setup && (
          <p className="mt-4 text-center text-xs text-ink-500">
            Runs MITHRA for customers?{' '}
            <button type="button" onClick={() => setOperator(true)} className="font-medium text-brand-700 underline-offset-2 hover:underline">Create the operator (Super Admin) account</button>
          </p>
        )}
        <p className="mt-4 text-center text-xs text-ink-500">
          The field workforce platform for every industry. Intelligence on the Ground.
          {!Capacitor.isNativePlatform() && <> <a href="/" className="font-medium text-brand-700 underline-offset-2 hover:underline">About MITHRA</a></>}
        </p>
      </div>
    </div>
  )
}

function ServerDown({ onRetry, onExploreDemo }: { onRetry: () => void; onExploreDemo: () => void }) {
  return (
    <div>
      <ServerOff className="size-6 text-ink-500" aria-hidden />
      <h1 className="mt-3 text-lg font-semibold text-ink-900">Can’t reach the MITHRA server</h1>
      <p className="mt-1 text-sm text-ink-500">You need the server to sign in. Check your connection, or start it with “npm run api”.</p>
      <div className="mt-5 flex flex-col gap-2">
        <Button onClick={onRetry}><RefreshCw className="size-4" aria-hidden /> Try again</Button>
        <Button variant="secondary" onClick={onExploreDemo}>Explore the built-in demo</Button>
      </div>
      <p className="mt-3 text-xs text-ink-500">The demo is a microfinance field team with synthetic customers. Changes stay on this device only.</p>
    </div>
  )
}

function SetupElsewhere({ onRetry, onExploreDemo }: { onRetry: () => void; onExploreDemo: () => void }) {
  return (
    <div>
      <ShieldCheck className="size-6 text-brand-700" aria-hidden />
      <h1 className="mt-3 text-lg font-semibold text-ink-900">MITHRA is not set up yet</h1>
      <p className="mt-1 text-sm text-ink-500">
        No one can sign in to this server yet. First, the MITHRA operator account is created on the computer that runs the server: open this sign-in page in a browser there. The operator then creates your organisation and its admin, who gives you your sign-in.
      </p>
      <div className="mt-5 flex flex-col gap-2">
        <Button onClick={onRetry}><RefreshCw className="size-4" aria-hidden /> It’s set up, sign in</Button>
        <Button variant="secondary" onClick={onExploreDemo}>Explore the built-in demo</Button>
      </div>
    </div>
  )
}

const portalBody = (portal: PortalId | null) => (portal ? { portal } : {})

function PortalBadge({ portal }: { portal: PortalId }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-semibold ${portal === 'console' ? 'bg-ink-900 text-white' : 'bg-brand-50 text-brand-700'}`}>
      {portal === 'console' && <ShieldCheck className="size-3.5" aria-hidden />} {PORTALS[portal].title}
    </span>
  )
}

/** Links to the other sign-in pages, so someone who opened the wrong one finds theirs. */
function OtherPortals({ portal }: { portal: PortalId | null }) {
  if (portal === 'console') return <p className="mt-4 text-center text-xs text-ink-500">Not MITHRA staff? Use the sign-in link your organisation gave you.</p>
  const others = CUSTOMER_PORTALS.filter((p) => p !== portal)
  return (
    <nav aria-label="Other sign-in pages" className="mt-4 text-center text-xs text-ink-500">
      {portal ? 'Not the right page? ' : 'Or go straight to '}
      {others.map((p, i) => (
        <span key={p}>
          {i > 0 && ' · '}
          <Link to={PORTALS[p].path} className="font-medium text-brand-700 underline-offset-2 hover:underline">{SHORT[p]}</Link>
        </span>
      ))}
    </nav>
  )
}

function LoginForm({ notice, onSignedIn, methods, portal }: { notice?: string; onSignedIn: (s: Session) => void; methods?: SignInMethods; portal: PortalId | null }) {
  const who = WHO_SET_YOU_UP[portal ?? 'general']
  const password = methods?.password ?? true
  const google = methods?.google && googleAvailableHere() ? methods.google : null
  const phone = methods?.phone ?? null
  const [view, setView] = useState<'choose' | 'phone'>('choose')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<FormMessage | null>(null)

  const withGoogle = useCallback(
    async (credential: string) => {
      setError(null)
      setBusy(true)
      try {
        onSignedIn(await papi<Session>('/auth/google', { body: { credential, ...portalBody(portal) } }))
      } catch (x) {
        setError(x instanceof PlatformApiError ? messageOf(x) : { text: 'Google sign-in did not work. Try again.' })
        setBusy(false)
      }
    },
    [onSignedIn, portal],
  )

  if (view === 'phone' && phone) return <PhoneForm testDelivery={phone.test_delivery} onSignedIn={onSignedIn} onBack={() => setView('choose')} portal={portal} who={who.from} />

  const others = !!google || !!phone
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-lg font-semibold text-ink-900">{portal ? `Sign in to ${PORTALS[portal].title}` : 'Sign in'}</h1>
        {portal && <p className="mt-1 text-sm text-ink-700">For {PORTALS[portal].audience}.</p>}
        <p className="mt-1 text-sm text-ink-500">{others ? `Use the Google account, mobile number or username ${who.from}.` : `Use the username ${who.from}.`}</p>
      </div>
      {notice && <p role="status" className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">{notice}</p>}
      <FormError message={error} />
      {google && (busy ? <p role="status" className="flex items-center justify-center gap-2 py-2 text-sm text-ink-500"><Loader2 className="size-4 animate-spin" aria-hidden /> Signing in with Google…</p> : <GoogleButton clientId={google.client_id} onCredential={(c) => void withGoogle(c)} />)}
      {phone && (
        <Button variant="secondary" onClick={() => setView('phone')} disabled={busy}>
          <Smartphone className="size-4" aria-hidden /> Sign in with mobile number
        </Button>
      )}
      {others && password && (
        <div className="flex items-center gap-3 text-xs text-ink-500" aria-hidden>
          <span className="h-px flex-1 bg-line" /> or with your username <span className="h-px flex-1 bg-line" />
        </div>
      )}
      {password && <PasswordForm onSignedIn={onSignedIn} autoFocus={!others} portal={portal} forgot={who.ask} />}
      {!password && !others && <p className="text-sm text-ink-500">No way of signing in is switched on for this server. Ask whoever runs it.</p>}
    </div>
  )
}

function PasswordForm({ onSignedIn, autoFocus, portal, forgot }: { onSignedIn: (s: Session) => void; autoFocus: boolean; portal: PortalId | null; forgot: string }) {
  const uid = useId()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const err = useServerErrors()

  async function submit(e: FormEvent) {
    e.preventDefault()
    err.clear()
    const missing: Record<string, string> = {}
    if (!username.trim()) missing.username = 'Enter your username.'
    if (!password) missing.password = 'Enter your password.'
    if (Object.keys(missing).length) return err.setFields(missing)
    setBusy(true)
    try {
      onSignedIn(await papi<Session>('/auth/login', { body: { username: username.trim(), password, ...portalBody(portal) } }))
    } catch (x) {
      err.take(x)
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4" aria-label="Sign in with username and password">
      <FormError message={err.form} />
      <Field id={`${uid}-u`} label="Username" error={err.fields.username}>
        <input id={`${uid}-u`} value={username} onChange={(e) => { setUsername(e.target.value); err.drop('username') }} className={inputCls} autoComplete="username" autoCapitalize="none" spellCheck={false} aria-invalid={!!err.fields.username || undefined} aria-describedby={err.fields.username ? `${uid}-u-err` : undefined} autoFocus={autoFocus} />
      </Field>
      <Field id={`${uid}-p`} label="Password" error={err.fields.password}>
        <PasswordInput id={`${uid}-p`} value={password} onChange={(v) => { setPassword(v); err.drop('password') }} error={err.fields.password} autoComplete="current-password" />
      </Field>
      <Button type="submit" disabled={busy}>
        {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <KeyRound className="size-4" aria-hidden />} Sign in
      </Button>
      <p className="text-xs text-ink-500">Forgotten your password? {forgot}</p>
    </form>
  )
}

/** Mobile number, then the 6-digit code from the SMS. */
function PhoneForm({ testDelivery, onSignedIn, onBack, portal, who }: { testDelivery: boolean; onSignedIn: (s: Session) => void; onBack: () => void; portal: PortalId | null; who: string }) {
  const uid = useId()
  const [phone, setPhone] = useState('')
  const [code, setCode] = useState('')
  const [sent, setSent] = useState<{ otp_id: string; phone: string; resend_after_s: number } | null>(null)
  const [wait, setWait] = useState(0)
  const [busy, setBusy] = useState(false)
  const err = useServerErrors()

  useEffect(() => {
    if (wait <= 0) return
    const t = setTimeout(() => setWait((w) => w - 1), 1000)
    return () => clearTimeout(t)
  }, [wait])

  async function send(e?: FormEvent) {
    e?.preventDefault()
    err.clear()
    if (!phone.trim()) return err.setFields({ phone: 'Enter your mobile number.' })
    setBusy(true)
    try {
      const r = await papi<{ otp_id: string; phone: string; resend_after_s: number }>('/auth/phone/start', { body: { phone: phone.trim() } })
      setSent(r)
      setCode('')
      setWait(r.resend_after_s)
    } catch (x) {
      err.take(x)
    } finally {
      setBusy(false)
    }
  }

  async function verify(e: FormEvent) {
    e.preventDefault()
    err.clear()
    if (!/^\d{6}$/.test(code.trim())) return err.setFields({ code: 'Enter the 6-digit code from the SMS.' })
    setBusy(true)
    try {
      onSignedIn(await papi<Session>('/auth/phone/verify', { body: { otp_id: sent!.otp_id, code: code.trim(), ...portalBody(portal) } }))
    } catch (x) {
      err.take(x)
      setBusy(false)
    }
  }

  const back = (
    <button type="button" onClick={onBack} className="inline-flex items-center gap-1 self-start text-sm font-medium text-brand-700 underline-offset-2 hover:underline">
      <ArrowLeft className="size-4" aria-hidden /> Other ways to sign in
    </button>
  )

  if (!sent)
    return (
      <form onSubmit={send} noValidate className="flex flex-col gap-4">
        {back}
        <div>
          <h1 className="text-lg font-semibold text-ink-900">Sign in with mobile number</h1>
          <p className="mt-1 text-sm text-ink-500">We send a 6-digit code by SMS to the number {who}.</p>
        </div>
        {testDelivery && <TestDeliveryNote />}
        <FormError message={err.form} />
        <Field id={`${uid}-m`} label="Mobile number" error={err.fields.phone} hint="10 digits, or an international number starting with +.">
          <input id={`${uid}-m`} type="tel" inputMode="tel" value={phone} onChange={(e) => { setPhone(e.target.value); err.drop('phone') }} className={inputCls} autoComplete="tel" autoFocus aria-invalid={!!err.fields.phone || undefined} aria-describedby={err.fields.phone ? `${uid}-m-err` : `${uid}-m-hint`} />
        </Field>
        <Button type="submit" disabled={busy}>{busy && <Loader2 className="size-4 animate-spin" aria-hidden />} Send code</Button>
      </form>
    )

  return (
    <form onSubmit={verify} noValidate className="flex flex-col gap-4">
      {back}
      <div>
        <h1 className="text-lg font-semibold text-ink-900">Enter the code</h1>
        <p className="mt-1 text-sm text-ink-500">If {sent.phone} is on a MITHRA account, a code is on its way. It works for 5 minutes.</p>
      </div>
      {testDelivery && <TestDeliveryNote />}
      <FormError message={err.form} />
      <Field id={`${uid}-c`} label="6-digit code" error={err.fields.code}>
        <input id={`${uid}-c`} value={code} onChange={(e) => { setCode(e.target.value.replace(/\D/g, '').slice(0, 6)); err.drop('code') }} className={`${inputCls} font-mono tracking-[0.3em]`} inputMode="numeric" autoComplete="one-time-code" autoFocus aria-invalid={!!err.fields.code || undefined} aria-describedby={err.fields.code ? `${uid}-c-err` : undefined} />
      </Field>
      <Button type="submit" disabled={busy}>{busy && <Loader2 className="size-4 animate-spin" aria-hidden />} Sign in</Button>
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <button type="button" onClick={() => { setSent(null); err.clear() }} className="font-medium text-brand-700 underline-offset-2 hover:underline">Change number</button>
        <button type="button" onClick={() => void send()} disabled={wait > 0 || busy} className="font-medium text-brand-700 underline-offset-2 hover:underline disabled:text-ink-500 disabled:no-underline">
          {wait > 0 ? `Send again in ${wait} s` : 'Send a new code'}
        </button>
      </div>
      <p className="text-xs text-ink-500">No SMS? Check the number with your org admin.</p>
    </form>
  )
}

function TestDeliveryNote() {
  return (
    <p role="note" className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
      Test mode: no SMS is sent. The code appears in the MITHRA server window. Set up an SMS provider before real use.
    </p>
  )
}

/**
 * The first MITHRA operator (Super Admin), who creates customer accounts with their admins, sets plans and
 * modules and watches usage, and never sees customers' records. Only once, on the server's own computer.
 */
function SetupForm({ onSignedIn, onCancel }: { onSignedIn: (s: Session) => void; onCancel?: () => void }) {
  const uid = useId()
  const [name, setName] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const err = useServerErrors()

  async function submit(e: FormEvent) {
    e.preventDefault()
    err.clear()
    const missing: Record<string, string> = {}
    if (!name.trim()) missing.name = 'Enter your name.'
    if (!username.trim()) missing.username = 'Choose a username.'
    if (password.length < 8) missing.password = 'Use at least 8 characters.'
    else if (confirm !== password) missing.confirm = 'The two passwords are different.'
    if (Object.keys(missing).length) return err.setFields(missing)
    setBusy(true)
    try {
      onSignedIn(await papi<Session>('/auth/operator-setup', { body: { name: name.trim(), username: username.trim(), password } }))
    } catch (x) {
      err.take(x)
      setBusy(false)
    }
  }

  const input = (id: string, key: string, value: string, set: (v: string) => void, extra: Record<string, unknown> = {}) => (
    <input id={id} value={value} onChange={(e) => { set(e.target.value); err.drop(key) }} className={inputCls} aria-invalid={!!err.fields[key] || undefined} aria-describedby={err.fields[key] ? `${id}-err` : undefined} {...extra} />
  )

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      <div>
        <ShieldCheck className="size-6 text-brand-700" aria-hidden />
        <h1 className="mt-2 text-lg font-semibold text-ink-900">{onCancel ? 'Create the MITHRA operator' : 'Set up MITHRA'}</h1>
        <p className="mt-1 text-sm text-ink-500">
          {onCancel
            ? 'The operator (Super Admin) creates customer accounts with their admins, sets their plans and modules, and watches their usage. Operators cannot open customers’ records. This can only be done once, on this computer.'
            : 'No one can sign in to this server yet. Start by creating the MITHRA operator account. You then create each customer organisation with its admin, and the admin invites their managers and field team. Operators cannot open customers’ records.'}
        </p>
      </div>
      <FormError message={err.form} />
      <Field id={`${uid}-n`} label="Your name" error={err.fields.name}>
        {input(`${uid}-n`, 'name', name, setName, { autoComplete: 'name', autoFocus: true })}
      </Field>
      <Field id={`${uid}-u`} label="Username" error={err.fields.username} hint="3–40 letters, digits, dots, dashes or underscores.">
        {input(`${uid}-u`, 'username', username, setUsername, { autoComplete: 'username', autoCapitalize: 'none', spellCheck: false })}
      </Field>
      <Field id={`${uid}-p`} label="Password" error={err.fields.password} hint="At least 8 characters.">
        <PasswordInput id={`${uid}-p`} value={password} onChange={(v) => { setPassword(v); err.drop('password') }} error={err.fields.password} autoComplete="new-password" />
      </Field>
      <Field id={`${uid}-r`} label="Repeat password" error={err.fields.confirm}>
        <PasswordInput id={`${uid}-r`} value={confirm} onChange={(v) => { setConfirm(v); err.drop('confirm') }} error={err.fields.confirm} autoComplete="new-password" />
      </Field>
      <Button type="submit" disabled={busy}>
        {busy && <Loader2 className="size-4 animate-spin" aria-hidden />} Create operator and sign in
      </Button>
      {onCancel && <Button type="button" variant="secondary" onClick={onCancel}>Back</Button>}
    </form>
  )
}
