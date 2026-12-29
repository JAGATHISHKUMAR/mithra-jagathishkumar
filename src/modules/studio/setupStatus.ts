import { useCallback, useEffect, useState } from 'react'
import { papi } from '../../services/platform/api'
import { useMetadata } from '../../services/platform/metadataContext'

export type StepId = 'industry' | 'team' | 'people' | 'clients' | 'automations' | 'go_live'
export type SetupStatus = {
  company: string
  industry: { id: string; label: string; installed: boolean } | null
  team: { members: number; object: string }
  people: { by_role: Record<string, number>; linked_officers: number }
  licences: { plan: string; limits: { full: number | null; field: number | null }; used: { full: number; field: number } }
  clients: { object: string; label: string; plural_label: string; count: number }[]
  work: { count: number; objects: { object: string; label: string; plural_label: string; noun: string; count: number }[] }
  automations: { active: number; suggested: number }
  done: Record<StepId, boolean>
  next: { step: StepId; reason: string } | null
}

/** The team and their sign-ins are one step on the page. */
export const stepOf = (s: StepId) => (s === 'people' ? 'team' : s)

/** Where the organisation's setup stands (GET /setup), reloaded when the configuration is published. */
export function useSetupStatus() {
  const { snap } = useMetadata()
  const [status, setStatus] = useState<SetupStatus | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [n, setN] = useState(0)
  useEffect(() => {
    const ctrl = new AbortController()
    papi<SetupStatus>('/setup', { signal: ctrl.signal }).then((s) => { setStatus(s); setError(null) }, (e) => !ctrl.signal.aborted && setError(e))
    return () => ctrl.abort()
  }, [n, snap?.seq])
  const reload = useCallback(() => setN((x) => x + 1), [])
  return { status, error, reload, setStatus }
}

