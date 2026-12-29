import { useEffect, useState } from 'react'
import { papi } from '../../services/platform/api'

export type Industry = { id: string; label: string; industry: string; pattern: string }
export type SignupInfo = { open: boolean; trial_days: number | null; /** People the trial allows; an older server does not say. */ licences?: { full: number | null; field: number | null } | null; industries: Industry[] }

/** Whether this server lets a company create its own account, and the industries it can choose. */
export function useSignupInfo(ask: boolean): SignupInfo | null {
  const [info, setInfo] = useState<SignupInfo | null>(null)
  useEffect(() => {
    if (!ask) return
    const c = new AbortController()
    // An older server, or one that is down, has no sign-up: the page then only offers sign-in.
    papi<SignupInfo>('/auth/signup', { signal: c.signal }).then(setInfo, () => undefined)
    return () => c.abort()
  }, [ask])
  return ask ? info : null
}
