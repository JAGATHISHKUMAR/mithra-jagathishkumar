import { createContext, use } from 'react'
import type { Snapshot } from '../../../shared/metadata.ts'
import type { PlatformApiError } from './api'

export type MetadataState = {
  /** The latest published snapshot, or the last one cached on this device. */
  snap: Snapshot | null
  /** live: in step with the server · cached: server unreachable, showing the device copy · unavailable: nothing yet. */
  status: 'loading' | 'live' | 'cached' | 'unavailable'
  error: PlatformApiError | null
  /** Fetch now (after publishing, or on "Try again"). */
  refresh: () => Promise<void>
}

export const MetadataContext = createContext<MetadataState | null>(null)

export function useMetadata(): MetadataState {
  const ctx = use(MetadataContext)
  if (!ctx) throw new Error('useMetadata must be used inside <MetadataProvider>')
  return ctx
}
