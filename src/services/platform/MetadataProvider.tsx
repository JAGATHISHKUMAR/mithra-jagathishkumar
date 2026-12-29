import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Snapshot } from '../../../shared/metadata.ts'
import { API_BASE } from '../apiBase'
import { authHeaders, sessionEnded } from '../auth/session'
import { PlatformApiError } from './api'
import { MetadataContext, type MetadataState } from './metadataContext'

// v2: module names changed from wm__ to mw__; a copy saved before that is not used.
const CACHE_KEY = 'mithra.snapshot.v2'
const POLL_MS = 15_000

function readCache(): Snapshot | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY)
    return raw ? (JSON.parse(raw) as Snapshot) : null
  } catch {
    return null
  }
}

/**
 * Keeps the published metadata snapshot (Bible §7.10) in memory and on the device. Polls every 15 s while the
 * page is visible and on focus, using ETag so an unchanged snapshot costs one empty 304 response.
 */
export function MetadataProvider({ children }: { children: ReactNode }) {
  const [snap, setSnap] = useState<Snapshot | null>(readCache)
  const [status, setStatus] = useState<MetadataState['status']>(() => (readCache() ? 'cached' : 'loading'))
  const [error, setError] = useState<PlatformApiError | null>(null)
  const hash = useRef(snap?.hash ?? null)

  const refresh = useCallback(async () => {
    try {
      const res = await fetch(`${API_BASE}/api/v1/metadata/snapshot`, {
        headers: { ...authHeaders(), ...(hash.current ? { 'If-None-Match': `"${hash.current}"` } : {}) },
        signal: AbortSignal.timeout(10_000),
      })
      if (res.status === 304) {
        setStatus('live')
        setError(null)
        return
      }
      if (res.status === 401) sessionEnded()
      if (!res.ok) throw new PlatformApiError(res.status, res.status === 502 || res.status === 504 ? { code: 'UNREACHABLE', message: 'The MITHRA platform server is not running.' } : await res.json().catch(() => ({})))
      const next = (await res.json()) as Snapshot
      hash.current = next.hash
      setSnap(next)
      setStatus('live')
      setError(null)
      try {
        localStorage.setItem(CACHE_KEY, JSON.stringify(next))
      } catch {
        // Storage full or blocked: the app still works, just not offline.
      }
    } catch (e) {
      setStatus(hash.current ? 'cached' : 'unavailable')
      setError(e instanceof PlatformApiError ? e : new PlatformApiError(0, { code: 'UNREACHABLE', message: 'The MITHRA platform server is not reachable.', remediation: 'Start it with "npm run api", then try again.' }))
    }
  }, [])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- first fetch from the server, an external system
    void refresh()
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void refresh()
    }, POLL_MS)
    const onFocus = () => void refresh()
    window.addEventListener('focus', onFocus)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', onFocus)
    }
  }, [refresh])

  const value = useMemo(() => ({ snap, status, error, refresh }), [snap, status, error, refresh])
  return <MetadataContext value={value}>{children}</MetadataContext>
}
