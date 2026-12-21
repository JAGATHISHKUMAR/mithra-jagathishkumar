import { Loader2, MapPinOff } from 'lucide-react'
import type { MapStatus } from '../../../services/mappls/useMapplsMap'

export function MapStatusOverlay({ status }: { status: MapStatus }) {
  if (status.state === 'ready') return null
  return (
    <div className="absolute inset-0 z-10 grid place-items-center bg-canvas/90 p-6" role={status.state === 'loading' ? 'status' : 'alert'}>
      {status.state === 'loading' && (
        <p className="flex items-center gap-2 text-sm font-medium text-ink-700">
          <Loader2 className="size-5 animate-spin text-brand-600" aria-hidden /> Loading Mappls World map…
        </p>
      )}
      {status.state === 'error' && (
        <div className="max-w-md rounded-card border border-red-200 bg-surface p-6 shadow-card">
          <MapPinOff className="mb-3 size-6 text-status-overdue" aria-hidden />
          <h2 className="font-semibold">The map could not load</h2>
          <p className="mt-1 text-sm text-ink-700">{status.message}</p>
          <p className="mt-2 text-xs text-ink-500">
            Code: {status.code}
            {status.status ? ` · HTTP ${status.status}` : ''}
            {status.code === 'forbidden' && " — check that this page's exact origin is allowed by the proxy."}
            {status.code === 'unauthorized' && ' — the key is missing, wrong or revoked.'}
          </p>
        </div>
      )}
    </div>
  )
}
