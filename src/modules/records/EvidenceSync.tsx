import { CloudOff, RotateCcw } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { Button } from '../../components/ui/Button'
import { useAuth } from '../../services/auth/authContext'
import { allWaiting, onQueueChange, removeWaiting, syncBound, type Waiting } from './evidenceQueue'

/**
 * Photos and signatures of saved records that are still on this device: sent in the background (at start, when
 * the connection comes back, every 30 seconds) and attached to their records. Shown only while some are left.
 */
export function EvidenceSync() {
  const { user } = useAuth()
  const userId = user?.id ?? null
  const [rows, setRows] = useState<Waiting[]>([])
  const [busy, setBusy] = useState(false)

  const refresh = useCallback(async () => {
    if (!userId) return
    try {
      setRows((await allWaiting()).filter((w) => w.user === userId && w.record))
    } catch {
      setRows([])
    }
  }, [userId])

  const run = useCallback(async () => {
    if (!userId) return
    setBusy(true)
    try {
      await syncBound(userId)
    } catch {
      /* the device store is unavailable; nothing to send */
    } finally {
      setBusy(false)
      await refresh()
    }
  }, [userId, refresh])

  useEffect(() => {
    if (!userId || typeof indexedDB === 'undefined') return
    const onLine = () => void run()
    const first = window.setTimeout(onLine, 0)
    const timer = window.setInterval(onLine, 30_000)
    window.addEventListener('online', onLine)
    const off = onQueueChange(() => void refresh())
    return () => {
      window.clearTimeout(first)
      window.clearInterval(timer)
      window.removeEventListener('online', onLine)
      off()
    }
  }, [userId, run, refresh])

  if (!rows.length) return null
  const failed = rows.filter((w) => w.error)
  const waiting = rows.length - failed.length
  return (
    <section aria-label="Files waiting on this device" className="mx-4 mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 lg:mx-6">
      {waiting > 0 && (
        <p className="flex items-start gap-1.5" role="status">
          <CloudOff className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>{waiting} photo{waiting === 1 ? ' or signature' : 's or signatures'} of saved records {waiting === 1 ? 'is' : 'are'} kept on this device and will be added to {waiting === 1 ? 'its record' : 'their records'} when there is a connection.</span>
        </p>
      )}
      {failed.length > 0 && (
        <ul className="mt-2 space-y-1">
          {failed.map((w) => (
            <li key={w.key} className="flex flex-wrap items-center gap-2">
              <span>A {w.kind} could not be added: {w.error}</span>
              <Button type="button" variant="ghost" className="!px-2 !py-1" onClick={() => void removeWaiting(w.key)}>Discard it</Button>
            </li>
          ))}
        </ul>
      )}
      {waiting > 0 && (
        <Button type="button" variant="secondary" className="mt-2 !px-3 !py-1.5" disabled={busy} onClick={() => void run()}>
          <RotateCcw className="size-4" aria-hidden /> {busy ? 'Sending…' : 'Try now'}
        </Button>
      )}
    </section>
  )
}
