import { PoweredBy } from '../../components/PoweredBy'
import { useEffect, useState } from 'react'
import { papi } from '../../services/platform/api'

type Info = { organisation: string; address: string; stopped: boolean }

/**
 * The page a customer reaches from "To stop these messages: …". No sign-in: the link itself is signed. It names
 * the organisation and the (masked) address, and stops with one press.
 */
export function OptOutPage({ token }: { token: string }) {
  const [info, setInfo] = useState<Info | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const ctrl = new AbortController()
    papi<Info>(`/optout/${encodeURIComponent(token)}`, { signal: ctrl.signal })
      .then(setInfo)
      .catch((e: unknown) => {
        if (!ctrl.signal.aborted) setError(e instanceof Error ? e.message : 'This link could not be opened.')
      })
    return () => ctrl.abort()
  }, [token])

  const stop = async () => {
    setBusy(true)
    setError(null)
    try {
      setInfo(await papi<Info>(`/optout/${encodeURIComponent(token)}`, { method: 'POST' }))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That did not work. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="grid min-h-dvh place-items-center bg-canvas p-4">
      <div className="w-full max-w-md rounded-2xl bg-surface p-6 shadow-card ring-1 ring-line">
        <p className="text-xs font-medium uppercase tracking-wide text-ink-500">Messages</p>
        {!info && !error && <p role="status" className="mt-3 text-sm text-ink-500">Opening…</p>}
        {error && <p role="alert" className="mt-3 text-sm font-medium text-status-overdue">{error}</p>}
        {info && !info.stopped && (
          <>
            <h1 className="mt-2 text-xl font-semibold text-ink-900">Stop messages from {info.organisation}?</h1>
            <p className="mt-2 text-sm text-ink-700">No more messages from {info.organisation} will be sent to {info.address}.</p>
            <button type="button" onClick={() => void stop()} disabled={busy} className="mt-5 w-full rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-60">
              {busy ? 'Stopping…' : 'Stop these messages'}
            </button>
          </>
        )}
        {info?.stopped && (
          <>
            <h1 className="mt-2 text-xl font-semibold text-ink-900">Messages stopped</h1>
            <p role="status" className="mt-2 text-sm text-ink-700">{info.organisation} will send no more messages to {info.address}. To start them again, ask {info.organisation}.</p>
          </>
        )}
        <p className="mt-6 text-xs text-ink-500">MITHRA · <PoweredBy /></p>
      </div>
    </main>
  )
}
