import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { papi } from '../../services/platform/api'
import { ensureTracking, flushNow, isPhoneApp, stopTracking, subscribeTracker, trackerState } from '../../services/people/tracker'
import type { DayView } from '../../services/people/peopleApi'
import type { PayPolicy, Vehicle } from '../../../shared/people'

/** `intouch`: this organisation's phones also share the work day with Mappls InTouch. */
type Today = { today: string; day: DayView | null; policy: PayPolicy; intouch?: boolean }

export type Position = { lat: number; lng: number; accuracy: number }

/** One reading of the device's position (for the start and the end of the day). */
export async function currentPosition(timeout = 15_000): Promise<Position | null> {
  if (!('geolocation' in navigator)) return null
  const read = (options: PositionOptions) =>
    new Promise<Position | 'denied' | null>((resolve) =>
      navigator.geolocation.getCurrentPosition(
        (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: Math.round(p.coords.accuracy) }),
        (e) => resolve(e.code === e.PERMISSION_DENIED ? 'denied' : null),
        options,
      ),
    )
  let got = await read({ enableHighAccuracy: true, timeout, maximumAge: 30_000 })
  // Indoors the exact fix can take too long: a rougher one from the network is better than none.
  if (got === null) got = await read({ enableHighAccuracy: false, timeout, maximumAge: 120_000 })
  return got === 'denied' ? null : got
}

/** This device records the day it started (a day started on the phone is not also recorded by a browser). */
export const recordsHere = (day: DayView) => day.source === (isPhoneApp() ? 'phone' : 'browser')

/** The signed-in person's work day today, and starting, ending and resuming it. */
export function useWorkDay() {
  const [data, setData] = useState<Today | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [busy, setBusy] = useState<'start' | 'end' | 'resume' | null>(null)
  const tracker = useSyncExternalStore(subscribeTracker, trackerState)

  const load = useCallback(async () => {
    try {
      setData(await papi<Today>('/people/me/today'))
      setError(null)
    } catch (e) {
      setError(e)
    }
  }, [])

  useEffect(() => {
    const t = window.setTimeout(() => void load(), 0)
    return () => window.clearTimeout(t)
  }, [load])

  const day = data?.day ?? null
  // Keep recording an open day after the app was closed and opened again.
  useEffect(() => {
    if (day?.on_duty && recordsHere(day)) void ensureTracking(day.id, () => void load())
  }, [day?.id, day?.on_duty, day, load])

  // The distance on screen follows the day; after the end, wait for the road distance.
  useEffect(() => {
    if (!day) return
    const pending = !day.on_duty && day.road_status === 'pending'
    if (!day.on_duty && !pending) return
    const t = setTimeout(() => void load(), pending ? 3_000 : 60_000)
    return () => clearTimeout(t)
  }, [day, load])

  const start = useCallback(async () => {
    setBusy('start')
    setError(null)
    try {
      const position = await currentPosition()
      const r = await papi<{ day: DayView }>('/people/day/start', { body: { position, source: isPhoneApp() ? 'phone' : 'browser' } })
      await ensureTracking(r.day.id, () => void load())
      await load()
    } catch (e) {
      setError(e)
    } finally {
      setBusy(null)
    }
  }, [load])

  const end = useCallback(async (vehicle: Vehicle) => {
    setBusy('end')
    setError(null)
    try {
      await flushNow()
      // The server already has the last recorded position, so a slow fix here is not worth waiting long for.
      const position = await currentPosition(6_000)
      await papi('/people/day/end', { body: { position, vehicle } })
      await stopTracking()
      await load()
    } catch (e) {
      setError(e)
    } finally {
      setBusy(null)
    }
  }, [load])

  const resume = useCallback(async () => {
    setBusy('resume')
    setError(null)
    try {
      const r = await papi<{ day: DayView }>('/people/day/resume', { method: 'POST' })
      if (recordsHere(r.day)) await ensureTracking(r.day.id, () => void load())
      await load()
    } catch (e) {
      setError(e)
    } finally {
      setBusy(null)
    }
  }, [load])

  return { data, day, error, busy, tracker, start, end, resume, reload: load }
}
