/** Store for sourcing leads. A signed-in organisation's leads live on the server; the device keeps a copy. Sample leads stay on the device. */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { customers } from '../../data/demo'
import { useFieldData } from '../../data/fieldDataContext'
import { seedLeads } from '../../data/leads'
import { useAuth } from '../../services/auth/authContext'
import { papi } from '../../services/platform/api'
import type { Lead } from '../../types'
import { today } from '../../utils/date'
import { LeadContext, type LeadStoreValue } from './useLeads'

const STORAGE_KEY = 'mithra.leads.v1'
/** `pending`: ids not yet accepted by the server. Missing on copies saved before leads went to the server. */
type Saved = { day: string; leads: Lead[]; pending?: string[] }
const NONE: Lead[] = []

/**
 * Sample leads belong to the demo and to organisations loaded with sample data: those are rebuilt every day.
 * Everyone else starts empty, and what they capture stays on the device until it is removed.
 */
function load(key: string, seeds: Lead[]): Lead[] {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return seeds
    const saved = JSON.parse(raw) as Saved
    if (!Array.isArray(saved.leads)) return seeds
    if (!seeds.length) return saved.leads
    if (saved.day !== today()) return seeds
    const ids = new Set(saved.leads.map((l) => l.id))
    return seeds.every((l) => ids.has(l.id)) ? saved.leads : seeds
  } catch {
    return seeds
  }
}

function pendingOf(key: string): string[] | undefined {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? '') as Saved).pending
  } catch {
    return undefined
  }
}

export function LeadProvider({ children }: { children: ReactNode }) {
  const { mode, user } = useAuth()
  useFieldData() // re-render when the records are replaced
  const seeds = mode !== 'signed-in' || customers.some((c) => c.synthetic) ? seedLeads : NONE
  const key = seeds === NONE ? `${STORAGE_KEY}.${user?.id ?? ''}` : STORAGE_KEY
  const [state, setState] = useState(() => ({ key, leads: load(key, seeds) }))
  if (state.key !== key) setState({ key, leads: load(key, seeds) })
  const leads = state.leads
  const setLeads = useCallback((change: (ls: Lead[]) => Lead[]) => setState((s) => ({ ...s, leads: change(s.leads) })), [])
  const server = mode === 'signed-in' && seeds === NONE
  const [unsent, setUnsent] = useState<string[]>([])
  /** The store key whose server list has been read in this session. */
  const [synced, setSynced] = useState('')

  const send = useCallback((lead: Lead) => {
    setUnsent((u) => (u.includes(lead.id) ? u : [...u, lead.id]))
    papi(`/leads/${lead.id}`, { method: 'PUT', body: lead }).then(
      () => setUnsent((u) => u.filter((id) => id !== lead.id)),
      () => {}, // Kept on the device and sent again next time.
    )
  }, [])

  // The server's leads, then whatever this device still holds that the server has not had.
  useEffect(() => {
    if (!server) return
    let gone = false
    const mine = load(key, NONE)
    const pending = pendingOf(key)
    papi<{ leads: Lead[] }>('/leads').then((r) => {
      if (gone) return
      const known = new Set(r.leads.map((l) => l.id))
      const owed = mine.filter((l) => (pending ? pending.includes(l.id) : !known.has(l.id)))
      const replaced = new Set(owed.map((l) => l.id))
      setState({ key, leads: [...owed, ...r.leads.filter((l) => !replaced.has(l.id))] })
      setSynced(key)
      owed.forEach(send)
    }, () => {})
    return () => {
      gone = true
    }
  }, [server, key, send])

  useEffect(() => {
    try {
      if (state.leads === seedLeads || state.leads === NONE) return
      // Until the server's list has been read, keep what was already owed to it.
      const owedNow = () => {
        if (!server) return undefined
        if (synced === state.key) return unsent
        const before = pendingOf(state.key)
        return before && [...new Set([...before, ...unsent])]
      }
      localStorage.setItem(state.key, JSON.stringify({ day: today(), leads: state.leads, pending: owedNow() } satisfies Saved))
    } catch {
      // Storage blocked: changes still work for this session.
    }
  }, [state, server, unsent, synced])

  const value = useMemo<LeadStoreValue>(
    () => ({
      leads,
      addLead: (lead) => {
        setLeads((ls) => [lead, ...ls])
        if (server) send(lead)
      },
      updateLead: (id, patch) => {
        const old = leads.find((l) => l.id === id)
        if (!old) return
        const next = { ...old, ...patch, updatedOn: today() }
        setLeads((ls) => ls.map((l) => (l.id === id ? next : l)))
        if (server) send(next)
      },
      restoreLead: (lead) => {
        setLeads((ls) => ls.map((l) => (l.id === lead.id ? lead : l)))
        if (server) send(lead)
      },
      removeLead: (id) => {
        setLeads((ls) => ls.filter((l) => l.id !== id))
        setUnsent((u) => u.filter((x) => x !== id))
        if (server) papi(`/leads/${id}`, { method: 'DELETE' }).catch(() => {})
      },
      nextLeadId: () => {
        // Many people add leads at once: on the server a running number would collide.
        if (server) return `LEAD-${Date.now().toString(36).toUpperCase()}${Math.random().toString(36).slice(2, 5).toUpperCase()}`
        const max = Math.max(0, ...leads.map((l) => Number(l.id.replace(/\D/g, '')) || 0))
        return `LEAD-${String(max + 1).padStart(2, '0')}`
      },
    }),
    [leads, setLeads, server, send],
  )
  return <LeadContext value={value}>{children}</LeadContext>
}
