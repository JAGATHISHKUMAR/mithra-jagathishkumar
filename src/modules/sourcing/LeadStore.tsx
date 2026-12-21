/**
 * Client-side store for sourcing leads, like the task store: seed leads plus what was captured on this device,
 * saved in localStorage for the current day (the synthetic data is regenerated relative to today).
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { seedLeads } from '../../data/leads'
import type { Lead } from '../../types'
import { today } from '../../utils/date'
import { LeadContext, type LeadStoreValue } from './useLeads'

const STORAGE_KEY = 'mithra.leads.v1'
type Saved = { day: string; leads: Lead[] }

function load(): Lead[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return seedLeads
    const saved = JSON.parse(raw) as Saved
    if (saved.day !== today() || !Array.isArray(saved.leads)) return seedLeads
    const ids = new Set(saved.leads.map((l) => l.id))
    if (!seedLeads.every((l) => ids.has(l.id))) return seedLeads
    return saved.leads
  } catch {
    return seedLeads
  }
}

export function LeadProvider({ children }: { children: ReactNode }) {
  const [leads, setLeads] = useState<Lead[]>(load)

  useEffect(() => {
    try {
      if (leads === seedLeads) localStorage.removeItem(STORAGE_KEY)
      else localStorage.setItem(STORAGE_KEY, JSON.stringify({ day: today(), leads } satisfies Saved))
    } catch {
      // Storage blocked: changes still work for this session.
    }
  }, [leads])

  const value = useMemo<LeadStoreValue>(
    () => ({
      leads,
      addLead: (lead) => setLeads((ls) => [lead, ...ls]),
      updateLead: (id, patch) => setLeads((ls) => ls.map((l) => (l.id === id ? { ...l, ...patch, updatedOn: today() } : l))),
      restoreLead: (lead) => setLeads((ls) => ls.map((l) => (l.id === lead.id ? lead : l))),
      removeLead: (id) => setLeads((ls) => ls.filter((l) => l.id !== id)),
      nextLeadId: () => {
        const max = Math.max(0, ...leads.map((l) => Number(l.id.replace(/\D/g, '')) || 0))
        return `LEAD-${String(max + 1).padStart(2, '0')}`
      },
    }),
    [leads],
  )
  return <LeadContext value={value}>{children}</LeadContext>
}
