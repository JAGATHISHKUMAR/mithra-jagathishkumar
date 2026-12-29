import { fieldTemplateReady } from '../../data/platformFieldData'
import { useAuth } from '../auth/authContext'
import { useMetadata } from './metadataContext'

/**
 * Which industry modules this person's organisation runs. The microfinance (BFSI) screens — customers, visit
 * planner, sourcing, voice report, branch dashboard — appear only where BFSI Field Collection is installed.
 * The demo is the microfinance demo, so it has them too.
 */
export function useModules(): { bfsi: boolean } {
  const { mode } = useAuth()
  const { snap } = useMetadata()
  return { bfsi: mode === 'demo' || fieldTemplateReady(snap) }
}
