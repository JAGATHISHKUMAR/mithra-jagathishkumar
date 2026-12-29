import { AlertTriangle, RotateCcw } from 'lucide-react'
import { describeMapplsError } from '../../services/mappls/errors'

export function ApiErrorNotice({ error, onRetry, compact = false }: { error: unknown; onRetry?: () => void; compact?: boolean }) {
  const e = describeMapplsError(error)
  return (
    <div role="alert" className={`rounded-xl border border-red-200 bg-red-50 text-sm text-red-900 ${compact ? 'p-2.5' : 'p-3.5'}`}>
      <p className="flex items-center gap-1.5 font-semibold">
        <AlertTriangle className="size-4" aria-hidden /> {e.title}
      </p>
      <p className="mt-0.5">{e.message}</p>
      {(e.code || e.requestId) && <p className="mt-1 text-xs text-red-700/80">{[e.code, e.requestId].filter(Boolean).join(' · ')}</p>}
      {onRetry && e.retryable && (
        <button onClick={onRetry} className="mt-2 inline-flex items-center gap-1 rounded-lg bg-surface px-2.5 py-1 text-xs font-medium text-red-900 ring-1 ring-red-200 hover:bg-red-100">
          <RotateCcw className="size-3.5" aria-hidden /> Try again
        </button>
      )}
    </div>
  )
}
