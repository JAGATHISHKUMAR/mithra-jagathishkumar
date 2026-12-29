import { AlertTriangle, CloudOff, Loader2, RotateCcw, ServerOff } from 'lucide-react'
import type { ReactNode } from 'react'
import type { Snapshot } from '../../../shared/metadata.ts'
import { PlatformApiError } from '../../services/platform/api'
import { useMetadata } from '../../services/platform/metadataContext'

/** Problem from a platform call, with its remediation and per-field issues (Bible §7.8 error envelope). */
export function PlatformErrorNotice({ error, onRetry, title }: { error: unknown; onRetry?: () => void; title?: string }) {
  const e = error instanceof PlatformApiError ? error : null
  const message = e?.message ?? (error instanceof Error ? error.message : String(error))
  return (
    <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3.5 text-sm text-red-900">
      <p className="flex items-center gap-1.5 font-semibold">
        {e?.code === 'UNREACHABLE' ? <ServerOff className="size-4" aria-hidden /> : <AlertTriangle className="size-4" aria-hidden />}
        {title ?? (e?.code === 'UNREACHABLE' ? 'MITHRA can’t be reached' : e?.status === 404 ? 'Not found' : 'Something went wrong')}
      </p>
      <p className="mt-0.5">{message}</p>
      {e && e.issues.length > 0 && (
        <ul className="mt-1.5 list-disc space-y-0.5 pl-5">
          {e.issues.map((i, n) => (
            <li key={n}>
              {i.message}
              {i.remediation && <span className="block text-xs text-red-800/80">{i.remediation}</span>}
            </li>
          ))}
        </ul>
      )}
      {e?.remediation && <p className="mt-1 text-xs text-red-800/90">{e.remediation}</p>}
      {e && e.status >= 500 && <p className="mt-1 text-xs text-red-800">If it keeps happening, tell your admin this code: {e.code}</p>}
      {onRetry && e?.status !== 404 && (
        <button onClick={onRetry} className="mt-2 inline-flex items-center gap-1 rounded-lg bg-surface px-2.5 py-1 text-xs font-medium text-red-900 ring-1 ring-red-200 hover:bg-red-100">
          <RotateCcw className="size-3.5" aria-hidden /> Try again
        </button>
      )}
    </div>
  )
}

/** Banner while the device shows its cached configuration because the server is not reachable. */
export function CachedBanner() {
  const { status, refresh } = useMetadata()
  if (status !== 'cached') return null
  return (
    <div role="status" className="flex flex-wrap items-center gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-900">
      <CloudOff className="size-4 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1">No connection to MITHRA. You are seeing the last copy this device saved, and changes can’t be saved until it is back.</span>
      <button onClick={() => void refresh()} className="rounded-lg px-2 py-1 font-medium hover:bg-amber-100">Try again</button>
    </div>
  )
}

/**
 * Renders children with the published snapshot, or the loading / unreachable state when there is none.
 */
export function WithSnapshot({ children }: { children: (snap: Snapshot) => ReactNode }) {
  const { snap, status, error, refresh } = useMetadata()
  if (snap) return <>{children(snap)}</>
  if (status === 'loading')
    return (
      <p role="status" className="flex items-center gap-2 p-6 text-sm text-ink-500">
        <Loader2 className="size-4 animate-spin" aria-hidden /> Loading configuration…
      </p>
    )
  return (
    <div className="mx-auto max-w-xl p-6">
      <PlatformErrorNotice error={error ?? new PlatformApiError(0, { code: 'UNREACHABLE', message: 'The MITHRA platform server is not reachable.' })} onRetry={() => void refresh()} />
      {import.meta.env.DEV && <p className="mt-3 text-sm text-ink-500">
        The platform (objects, forms, Studio) runs on the MITHRA server with its SQLite database. On this computer run <code className="rounded bg-canvas px-1">npm run api</code>; for phones on the same Wi-Fi run <code className="rounded bg-canvas px-1">npm run api:lan</code>.
      </p>}
    </div>
  )
}

/** Page wrapper. Every page starts at the same left edge, so titles do not jump between screens; `wide` only lets it run further right. */
export function Page({ children, wide = false }: { children: ReactNode; wide?: boolean }) {
  return (
    <div className="mx-auto w-full max-w-7xl px-4 py-5 lg:px-8 lg:py-7">
      {wide ? children : <div className="max-w-5xl">{children}</div>}
    </div>
  )
}

export function PageTitle({ title, subtitle, actions, icon }: { title: string; subtitle?: ReactNode; actions?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
      <div className="flex min-w-0 items-center gap-3">
        {icon}
        <div className="min-w-0">
          <h1 className="text-xl font-semibold tracking-tight [overflow-wrap:anywhere] lg:text-2xl">{title}</h1>
          {subtitle && <div className="mt-0.5 text-sm text-ink-500">{subtitle}</div>}
        </div>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}
