import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useLocation } from 'react-router'
import { useAuth } from '../services/auth/authContext'
import { useMetadata } from '../services/platform/metadataContext'
import { applyFieldData, buildDemoData, emptyFieldData, type FieldData, type FieldDataSource } from './demo'
import { FieldDataContext, type FieldDataState } from './fieldDataContext'
import { fieldTemplateReady, loadPlatformFieldData } from './platformFieldData'

const CACHE_KEY = 'mithra.fielddata.v1'
const VIEW_AS_KEY = 'mithra.viewAs.v1'
/** With nothing saved on the device, how long to wait for the platform before showing the built-in data. */
const WAIT_MS = 2500
const PLATFORM_AREAS = ['/o', '/apps', '/studio', '/work', '/team']
const inPlatformArea = (path: string) => PLATFORM_AREAS.some((a) => path === a || path.startsWith(`${a}/`))

function readCache(): FieldData | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY)
    return raw ? { ...(JSON.parse(raw) as FieldData), source: 'cached' } : null
  } catch {
    return null
  }
}

function writeCache(d: FieldData) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(d))
  } catch {
    // Storage full or blocked: the app still works online.
  }
}

/** The records themselves, without where they came from: equal keys mean nothing on screen changes. */
const dataKey = (d: FieldData) => JSON.stringify({ ...d, source: null })

/** The data as the signed-in person sees it: opened as their own officer (or the one chosen), when that officer exists. */
const asOfficer = (d: FieldData, code: string | null): FieldData => (code && d.officers.some((o) => o.id === code) ? { ...d, currentOfficerId: code } : d)

/**
 * Loads the field app's data (officers, groups, borrowers, tasks, visits) from platform records.
 * Starts at once from this device's last copy when there is one and refreshes in the background; falls back
 * to the built-in synthetic data only in the demo (not signed in). A signed-in organisation never sees the built-in
 * data: without the BFSI module, or before the server answers, its microfinance screens are empty (and hidden).
 */
export function FieldDataProvider({ children }: { children: ReactNode }) {
  const { snap, status, error } = useMetadata()
  const { pathname } = useLocation()
  const { officerCode, mode } = useAuth()
  // What to show when the platform's records are not available: the demo's built-in data, or nothing.
  const signedIn = mode === 'signed-in'
  const fallback = useCallback((useCache: boolean) => (useCache ? readCache() : null) ?? (signedIn ? emptyFieldData() : buildDemoData()), [signedIn])
  // Admins and managers are not an officer themselves: they choose whose day the field screens show.
  const [viewAs, setViewAsState] = useState<string | null>(() => {
    try {
      return localStorage.getItem(VIEW_AS_KEY)
    } catch {
      return null
    }
  })
  const chosen = officerCode ?? viewAs
  const chosenRef = useRef(chosen)
  // Declared before the effects that re-apply the data, so they see the new choice.
  useEffect(() => {
    chosenRef.current = chosen
  }, [chosen])
  const forPerson = useCallback((d: FieldData): FieldData => asOfficer(d, chosenRef.current), [])
  // The device copy, shown straight away while the platform is asked (applied once, before the first render).
  const [boot] = useState(() => {
    const cached = readCache()
    if (cached) applyFieldData(asOfficer(cached, chosen))
    return cached
  })
  const last = useRef<{ data: FieldData; reason: FieldDataState['fallbackReason'] } | null>(boot ? { data: boot, reason: null } : null)
  const shown = useRef(boot ? dataKey(asOfficer(boot, chosen)) : '')
  const [ready, setReady] = useState(!!boot)
  const [version, setVersion] = useState(0)
  const [source, setSource] = useState<FieldDataSource>(boot?.source ?? 'demo')
  const [fallbackReason, setFallbackReason] = useState<FieldDataState['fallbackReason']>(null)
  const [syncError, setSyncError] = useState<string | null>(null)
  const [reloadTick, setReloadTick] = useState(0)
  const sourceRef = useRef<FieldDataSource>(boot?.source ?? 'demo')

  const apply = useCallback((raw: FieldData, reason: FieldDataState['fallbackReason']) => {
    last.current = { data: raw, reason }
    const d = forPerson(raw)
    setFallbackReason(reason)
    setReady(true)
    const key = dataKey(d)
    applyFieldData(d)
    sourceRef.current = d.source
    setSource(d.source)
    // Same records as on screen: keep the screens (and anything being typed) as they are.
    if (key === shown.current) return
    shown.current = key
    setVersion((v) => v + 1)
  }, [forPerson])

  // Another officer chosen, or the officer link changed: show the same records as that person.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- re-applies the loaded records for the newly chosen officer
    if (last.current) apply(last.current.data, last.current.reason)
  }, [chosen, apply])

  const setViewAs = useCallback((code: string) => {
    try {
      localStorage.setItem(VIEW_AS_KEY, code)
    } catch {
      // ignore
    }
    setViewAsState(code)
  }, [])

  const live = status === 'live'
  // 'cached' with an error: the server was asked and did not answer.
  const unreachable = status === 'unavailable' || (status === 'cached' && !!error)
  const installed = fieldTemplateReady(snap)

  useEffect(() => {
    if (!live) {
      // Already on platform records: keep them (a poll failed); the device copy is the same data.
      if (!unreachable || sourceRef.current === 'platform') return
      // eslint-disable-next-line react-hooks/set-state-in-effect -- the platform server answered "not reachable"
      apply(fallback(true), 'unreachable')
      return
    }
    if (!installed) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- follows the server's published configuration
      apply(fallback(false), 'not-installed')
      return
    }
    let cancelled = false
    loadPlatformFieldData()
      .then((d) => {
        if (cancelled) return
        writeCache(d)
        apply(d, null)
      })
      .catch(() => {
        if (!cancelled && sourceRef.current !== 'platform') apply(fallback(true), 'load-failed')
      })
    return () => {
      cancelled = true
    }
  }, [live, unreachable, installed, reloadTick, apply, fallback])

  // Nothing on the device yet and no answer: show the built-in data, and switch when the platform answers.
  useEffect(() => {
    if (ready) return
    const t = setTimeout(() => apply(fallback(false), 'unreachable'), WAIT_MS)
    return () => clearTimeout(t)
  }, [ready, apply, fallback])

  // Records may have changed in Studio or the record pages: re-read when coming back to the field screens.
  const prevPath = useRef(pathname)
  useEffect(() => {
    const leftPlatform = inPlatformArea(prevPath.current) && !inPlatformArea(pathname)
    prevPath.current = pathname
    if (leftPlatform && installed && live) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- navigation is the external trigger for a re-read
      setReloadTick((n) => n + 1)
    }
  }, [pathname, installed, live])

  const reload = useCallback(() => setReloadTick((n) => n + 1), [])
  const value = useMemo<FieldDataState>(
    () => ({ version, source, fallbackReason, reload, syncError, reportSyncError: setSyncError, canChooseOfficer: !officerCode, setViewAs }),
    [version, source, fallbackReason, reload, syncError, officerCode, setViewAs],
  )

  if (!ready)
    return (
      <div role="status" className="grid min-h-dvh place-items-center bg-canvas text-sm text-ink-500">
        Loading field data…
      </div>
    )
  return <FieldDataContext value={value}>{children}</FieldDataContext>
}
