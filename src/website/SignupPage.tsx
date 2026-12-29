import { Check, Loader2 } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'
import { SignupForm } from '../modules/auth/SignupForm'
import type { SignupInfo } from '../modules/auth/signupInfo'
import { getSession, saveSession, type Session } from '../services/auth/session'
import { papi } from '../services/platform/api'
import { ART } from './art'
import { LiveBlock } from './LiveBlock'
import { usePageMeta } from './usePageMeta'

type State = { name: 'loading' } | { name: 'down' } | { name: 'ready'; info: SignupInfo }

/** Sign-up on the website: the same form and the same server call as MITHRA Admin's "Create an account". */
export function SignupPage() {
  usePageMeta('Create an account · MITHRA', 'Create your organisation’s MITHRA account and start with a setup for your industry.')
  const [params] = useSearchParams()
  const [state, setState] = useState<State>({ name: 'loading' })
  const [signedInAs] = useState(() => getSession()?.user.name ?? null)

  const load = useCallback(
    (signal?: AbortSignal) =>
      papi<SignupInfo>('/auth/signup', { signal }).then(
        // A host without the platform API can answer with a web page instead: that is not a sign-up.
        (info) => setState(Array.isArray(info?.industries) ? { name: 'ready', info } : { name: 'down' }),
        () => signal?.aborted || setState({ name: 'down' }),
      ),
    [],
  )
  useEffect(() => {
    const c = new AbortController()
    void load(c.signal)
    return () => c.abort()
  }, [load])

  const signedIn = (s: Session) => {
    saveSession(s)
    window.location.assign('/studio')
  }
  const info = state.name === 'ready' && state.info.open ? state.info : null
  const lic = info?.licences

  return (
    <section className="signup">
      <div className="wrap signup-grid">
        <div className="signup-copy">
          <h2 className="t-1">Start with your industry, ready to use.</h2>
          <ul className="ticks">
            {info && <li><Check aria-hidden />{info.trial_days ?? 30}-day trial{lic?.full && lic.field ? `, for up to ${lic.full} office and ${lic.field} field users` : ''}</li>}
            <li><Check aria-hidden />Forms, workflow and rules set up for you</li>
            <li><Check aria-hidden />You go straight in to MITHRA Admin</li>
          </ul>
          <LiveBlock module={ART[params.get('industry') ?? ''] ? params.get('industry')! : 'fmcg-distribution'} className="signup-art" />
        </div>
        <div className="signup-card">
          {state.name === 'loading' && <p role="status" className="signup-wait"><Loader2 className="animate-spin" aria-hidden /> Loading the form…</p>}
          {state.name === 'down' && (
            <div role="alert">
              <h1 className="t-3">Sign-up isn’t available right now</h1>
              <p>The MITHRA server did not answer. Nothing was sent.</p>
              <button type="button" className="btn" onClick={() => { setState({ name: 'loading' }); void load() }}>Try again</button>
            </div>
          )}
          {state.name === 'ready' && !info && (
            <div>
              <h1 className="t-3">New accounts are by invitation</h1>
              <p>Your MITHRA contact can create your organisation’s account. If you already have one, sign in.</p>
              <a href="/admin" className="btn">Sign in</a>
            </div>
          )}
          {info && (
            <>
              {signedInAs && <p className="signup-note">You are signed in as {signedInAs}. Creating an account signs you in to the new one on this device.</p>}
              <SignupForm info={info} initialIndustry={params.get('industry') ?? ''} onSignedIn={signedIn} onCancel={() => window.location.assign('/admin')} />
            </>
          )}
        </div>
      </div>
    </section>
  )
}
