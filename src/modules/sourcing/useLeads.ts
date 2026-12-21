import { createContext, use } from 'react'
import type { Lead } from '../../types'

export type LeadStoreValue = {
  /** Seeded demo leads plus leads captured or changed on this device. */
  leads: Lead[]
  addLead: (lead: Lead) => void
  updateLead: (id: string, patch: Partial<Lead>) => void
  /** Put a lead back exactly as it was (Undo). */
  restoreLead: (lead: Lead) => void
  removeLead: (id: string) => void
  nextLeadId: () => string
}

export const LeadContext = createContext<LeadStoreValue | null>(null)

export function useLeads(): LeadStoreValue {
  const ctx = use(LeadContext)
  if (!ctx) throw new Error('useLeads must be used inside <LeadProvider>')
  return ctx
}
