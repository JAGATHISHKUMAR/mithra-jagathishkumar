import { KeyRound, Loader2, MapPinOff } from 'lucide-react'
import type { MapStatus } from '../../../services/mappls/useMapplsMap'

const KEY_MESSAGES = {
  missing: 'No Mappls World publishable key is configured.',
  'secret-key': 'The configured key is a secret key (msk_). Secret keys must never be used in the browser.',
  'bad-format': 'The configured key does not look like a Mappls World publishable key (it should start with mpk_).',
} as const

export function MapStatusOverlay({ status }: { status: MapStatus }) {
  if (status.state === 'ready') return null
  return (
    <div className="absolute inset-0 z-10 grid place-items-center bg-canvas/90 p-6" role={status.state === 'loading' ? 'status' : 'alert'}>
      {status.state === 'loading' && (
        <p className="flex items-center gap-2 text-sm font-medium text-ink-700">
          <Loader2 className="size-5 animate-spin text-brand-600" aria-hidden /> Loading Mappls World map…
        </p>
      )}
      {status.state === 'no-key' && (
        <div className="max-w-md rounded-card border border-line bg-surface p-6 shadow-card">
          <KeyRound className="mb-3 size-6 text-brand-700" aria-hidden />
          <h2 className="font-semibold">Map not configured</h2>
          <p className="mt-1 text-sm text-ink-700">{KEY_MESSAGES[status.reason]}</p>
          <ol className="mt-3 list-decimal space-y-1 pl-5 text-sm text-ink-500">
            <li>Create a publishable key (mpk_…) in the Mappls World console, restricted to this site's origin.</li>
            <li>Put it in <code className="rounded bg-canvas px-1">.env</code> as <code className="rounded bg-canvas px-1">VITE_MAPPLS_PUBLIC_KEY=mpk_…</code></li>
            <li>Restart the dev server.</li>
          </ol>
        </div>
      )}
      {status.state === 'error' && (
        <div className="max-w-md rounded-card border border-red-200 bg-surface p-6 shadow-card">
          <MapPinOff className="mb-3 size-6 text-status-overdue" aria-hidden />
          <h2 className="font-semibold">The map could not load</h2>
          <p className="mt-1 text-sm text-ink-700">{status.message}</p>
          <p className="mt-2 text-xs text-ink-500">
            Code: {status.code}
            {status.status ? ` · HTTP ${status.status}` : ''}
            {status.code === 'forbidden' && " — check that the key's allowed origins include this page's origin."}
            {status.code === 'unauthorized' && ' — the key is missing, wrong or revoked.'}
          </p>
        </div>
      )}
    </div>
  )
}
