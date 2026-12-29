import { createContext, use } from 'react'
import type { FieldDataSource } from './demo'

export type FieldDataState = {
  /** Bumps whenever the field data is replaced; screens keyed on it re-read the data module. */
  version: number
  source: FieldDataSource
  /** Why the field app is not on live platform records (null when it is). */
  fallbackReason: 'not-installed' | 'unreachable' | 'load-failed' | null
  /** Re-read the records from the platform. */
  reload: () => void
  /** A change that could not be saved to the platform (shown once, then cleared). */
  syncError: string | null
  reportSyncError: (message: string | null) => void
  /** Admins, managers and the demo choose whose day the field screens show; field officers always see their own. */
  canChooseOfficer: boolean
  setViewAs: (officerCode: string) => void
}

export const FieldDataContext = createContext<FieldDataState | null>(null)

export function useFieldData(): FieldDataState {
  const ctx = use(FieldDataContext)
  if (!ctx) throw new Error('useFieldData must be used inside <FieldDataProvider>')
  return ctx
}
