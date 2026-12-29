import { AlertTriangle, CloudOff, Info, LogIn, X } from 'lucide-react'
import { dataSource } from '../data/demo'
import { useFieldData } from '../data/fieldDataContext'
import { useAuth } from '../services/auth/authContext'
import { useMetadata } from '../services/platform/metadataContext'
import { useModules } from '../services/platform/useModules'

/** Where the field screens' data comes from when it is not live platform records, and saves that failed. */
export function FieldDataBanner() {
  const { fallbackReason, syncError, reportSyncError, reload } = useFieldData()
  const { refresh } = useMetadata()
  const { mode, goToSignIn } = useAuth()
  // Only the microfinance screens use these records; other organisations are not told about them.
  const { bfsi } = useModules()

  return (
    <>
      {syncError && (
        <div role="alert" className="flex items-start gap-2 border-b border-red-200 bg-red-50 px-4 py-2 text-sm text-red-800">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1">{syncError}</span>
          <button onClick={() => reportSyncError(null)} aria-label="Dismiss" className="rounded p-0.5 hover:bg-red-100"><X className="size-4" aria-hidden /></button>
        </div>
      )}
      {mode === 'demo' && (
        <div role="status" className="flex flex-wrap items-center gap-2 border-b border-brand-100 bg-brand-50 px-4 py-2 text-sm text-brand-900">
          <Info className="size-4 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1">You are exploring the built-in demo data. Changes stay on this device and are not sent to MITHRA.</span>
          <button onClick={goToSignIn} className="flex items-center gap-1.5 rounded-lg px-2 py-1 font-medium hover:bg-brand-100"><LogIn className="size-4" aria-hidden /> Sign in</button>
        </div>
      )}
      {mode !== 'demo' && bfsi && (fallbackReason === 'unreachable' || fallbackReason === 'load-failed') && (
        <div role="status" className="flex flex-wrap items-center gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-900">
          <CloudOff className="size-4 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1">
            {fallbackReason === 'unreachable' ? 'The MITHRA platform server is not reachable' : 'The records could not be loaded'}
            {dataSource === 'cached' ? ': the microfinance screens show the records this device saved last. Changes stay on this device for today and are not sent to MITHRA.' : ': the microfinance screens are empty until it answers.'}
          </span>
          <button onClick={() => void refresh().then(reload)} className="rounded-lg px-2 py-1 font-medium hover:bg-amber-100">Try again</button>
        </div>
      )}
    </>
  )
}
