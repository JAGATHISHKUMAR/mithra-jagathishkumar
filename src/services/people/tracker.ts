/**
 * Sends the device's position while the work day is open, and only then.
 *
 * - In the Android app, a native service (MithraTracker, android/app/.../TrackerService.java) keeps taking positions
 *   with the screen off and the app in the background, shows an "On duty" notification the whole time, and sends
 *   them to the MITHRA server itself. What it could not send waits on the phone and is sent later.
 * - In a browser, positions come from the page while it is open (browsers stop pages in the background), and are
 *   sent every 30 seconds; what could not be sent waits in this browser and is sent later.
 *
 * The server ignores a position sent twice, so a retry never counts the same distance again.
 */
import { Capacitor, registerPlugin } from '@capacitor/core'
import { API_BASE } from '../apiBase'
import { getSession } from '../auth/session'
import { papi, PlatformApiError } from '../platform/api'
import type { Fix } from '../../../shared/people'

type NativeStatus = { running: boolean; queued: number; lastFixAt: number | null; dayId: string | null; permission: 'granted' | 'denied' | 'prompt'; intouch?: IntouchState }
/** Mappls InTouch, for organisations that use it. The native service gets its credentials from the server itself. */
export type IntouchState = 'off' | 'starting' | 'on' | 'error'
type MithraTrackerPlugin = {
  start(o: { dayId: string; apiBase: string; token: string; intervalMs: number }): Promise<NativeStatus>
  stop(): Promise<void>
  status(): Promise<NativeStatus>
  /** Positions the service could not send (no server address, or offline for long), handed to the app to send. */
  drain(): Promise<{ dayId: string | null; points: Fix[] }>
  /** Whether the APK was built with Firebase (google-services.json), so it can get push notifications. */
  pushAvailable(): Promise<{ available: boolean }>
}
/** The one registration of the native plugin (registering twice warns and is ignored). */
export const Native = registerPlugin<MithraTrackerPlugin>('MithraTracker')

export const isPhoneApp = () => Capacitor.isNativePlatform()

export type TrackerState = {
  mode: 'off' | 'phone' | 'browser'
  dayId: string | null
  /** Positions taken and not yet accepted by the server. */
  queued: number
  lastFixAt: number | null
  lastSentAt: number | null
  error: string | null
  intouch: IntouchState
}

const INTERVAL_MS = 30_000
const QUEUE_KEY = (day: string) => `mithra.track.${day}`

let state: TrackerState = { mode: 'off', dayId: null, queued: 0, lastFixAt: null, lastSentAt: null, error: null, intouch: 'off' }
const listeners = new Set<() => void>()
const set = (patch: Partial<TrackerState>) => {
  state = { ...state, ...patch }
  for (const l of listeners) l()
}
export const trackerState = () => state
export function subscribeTracker(l: () => void) {
  listeners.add(l)
  return () => void listeners.delete(l)
}

// ---------- Browser ----------

let watchId: number | null = null
let timer: ReturnType<typeof setInterval> | null = null
let queue: Fix[] = []
let onEnded: (() => void) | null = null

const loadQueue = (day: string): Fix[] => {
  try {
    return JSON.parse(localStorage.getItem(QUEUE_KEY(day)) ?? '[]') as Fix[]
  } catch {
    return []
  }
}
const saveQueue = (day: string) => {
  try {
    if (queue.length) localStorage.setItem(QUEUE_KEY(day), JSON.stringify(queue.slice(-2000)))
    else localStorage.removeItem(QUEUE_KEY(day))
  } catch {
    // Storage full or blocked: the positions stay in memory until sent.
  }
}

async function send(day: string, points: Fix[]): Promise<'ok' | 'ended' | 'failed'> {
  try {
    for (let k = 0; k < points.length; k += 500) await papi('/people/day/points', { body: { day_id: day, points: points.slice(k, k + 500) } })
    return 'ok'
  } catch (e) {
    if (e instanceof PlatformApiError && (e.code === 'DAY_ENDED' || e.status === 404)) return 'ended'
    return 'failed'
  }
}

async function flush() {
  const day = state.dayId
  if (!day || !queue.length) return
  const batch = queue.slice()
  const r = await send(day, batch)
  if (r === 'failed') {
    set({ error: 'Positions are waiting to be sent: no connection to MITHRA.' })
    return
  }
  queue = queue.filter((p) => !batch.includes(p))
  saveQueue(day)
  set({ queued: queue.length, lastSentAt: Date.now(), error: null })
  if (r === 'ended') {
    stopTracking()
    onEnded?.()
  }
}

function startBrowser(day: string) {
  if (!('geolocation' in navigator)) {
    set({ error: 'This browser cannot share its location.' })
    return
  }
  queue = loadQueue(day)
  set({ mode: 'browser', dayId: day, queued: queue.length, error: null })
  let last: Fix | null = null
  watchId = navigator.geolocation.watchPosition(
    (p) => {
      const fix: Fix = { t: p.timestamp || Date.now(), lat: p.coords.latitude, lng: p.coords.longitude, accuracy: Math.round(p.coords.accuracy), speed: p.coords.speed ?? null }
      // At most one position every 15 seconds while standing still; the server decides what counts as travel.
      if (last && fix.t - last.t < 15_000) return
      last = fix
      queue.push(fix)
      saveQueue(day)
      set({ queued: queue.length, lastFixAt: fix.t, error: null })
    },
    (e) => set({ error: e.code === e.PERMISSION_DENIED ? 'Location is blocked for MITHRA. Allow it in the browser to record your day.' : 'No location from this device right now.' }),
    { enableHighAccuracy: true, maximumAge: 10_000, timeout: 60_000 },
  )
  timer = setInterval(() => void flush(), INTERVAL_MS)
}

// ---------- Phone ----------

let nativePoll: ReturnType<typeof setInterval> | null = null

async function syncNative() {
  try {
    const s = await Native.status()
    // Hand-over: positions the service kept (it had no address for the server) are sent from here.
    const kept = await Native.drain()
    if (kept.dayId && kept.points.length) {
      const r = await send(kept.dayId, kept.points)
      if (r === 'ended') {
        await stopTracking()
        onEnded?.()
        return
      }
    }
    set({ queued: s.queued, lastFixAt: s.lastFixAt, intouch: s.intouch ?? 'off', error: s.permission === 'denied' ? 'Location is not allowed for MITHRA. Allow it in the phone’s settings (Allow all the time is not needed).' : null })
  } catch {
    // The service is not there (an older app): nothing to sync.
  }
}

async function startPhone(day: string) {
  const token = getSession()?.token
  if (!token) return
  try {
    const s = await Native.start({ dayId: day, apiBase: API_BASE, token, intervalMs: INTERVAL_MS })
    set({ mode: 'phone', dayId: day, queued: s.queued, lastFixAt: s.lastFixAt, error: s.permission === 'denied' ? 'Location is not allowed for MITHRA. Allow it in the phone’s settings.' : null })
  } catch (e) {
    set({ mode: 'off', error: e instanceof Error ? e.message : 'The phone could not start recording your day.' })
    return
  }
  nativePoll = setInterval(() => void syncNative(), INTERVAL_MS)
}

// ---------- Both ----------

/** Make sure positions are being taken for this open day (on this device). `ended`: told when the server says the day is over. */
export async function ensureTracking(day: string, ended?: () => void) {
  onEnded = ended ?? null
  if (state.mode !== 'off' && state.dayId === day) return
  await stopTracking()
  if (isPhoneApp()) await startPhone(day)
  else startBrowser(day)
}

/** Stop taking positions; anything still waiting is sent first when possible. */
export async function stopTracking() {
  if (watchId !== null) navigator.geolocation.clearWatch(watchId)
  watchId = null
  if (timer) clearInterval(timer)
  timer = null
  if (nativePoll) clearInterval(nativePoll)
  nativePoll = null
  if (state.mode === 'browser') await flush()
  if (state.mode === 'phone') {
    await syncNative()
    await Native.stop().catch(() => {})
  }
  set({ mode: 'off', dayId: null, queued: 0, intouch: 'off' })
}

/** Send what is waiting now (before ending the day, so its distance is complete). */
export async function flushNow() {
  if (state.mode === 'browser') await flush()
  if (state.mode === 'phone') await syncNative()
}
