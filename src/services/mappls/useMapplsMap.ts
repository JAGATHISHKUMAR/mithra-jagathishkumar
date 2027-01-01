import { isSupported, type MapplsMapEvents, type MapplsMapOptions } from '@mapplsworld/maps-gl'
import { useEffect, useRef, useState } from 'react'
import { MAPPLS_API_BASE, mapplsKey } from './config'
import { WorldMap } from './worldMap'

export type MapStatus =
  | { state: 'loading' }
  | { state: 'ready' }
  | { state: 'error'; code: MapplsMapEvents['error']['code'] | 'unsupported' | 'init' | 'quota_used_up'; message: string; status?: number; /** quota_used_up: when it renews, if Mappls World said. */ renews_at?: string }

/**
 * Why the map would not load, asked of the proxy once it has failed: the SDK only reports "style unavailable" or a
 * retried rate limit, but a project whose monthly quota is used up stays blank for days, and people should be told.
 */
export async function diagnoseMap(): Promise<MapStatus | null> {
  try {
    const r = await fetch(`${MAPPLS_API_BASE}/v1/tiles/base.json?key=${encodeURIComponent(mapplsKey())}`, { cache: 'no-store' })
    if (r.status !== 429) return null
    const body = (await r.json().catch(() => null)) as { error?: { code?: string; message?: string; details?: { period?: string; retryAfterS?: number } } } | null
    const period = body?.error?.details?.period
    const wait = body?.error?.details?.retryAfterS ?? Number(r.headers.get('retry-after'))
    // Anything longer than an hour is a used-up quota, not a burst of requests.
    if (period === 'month' || period === 'day' || (Number.isFinite(wait) && wait > 3600))
      return {
        state: 'error',
        code: 'quota_used_up',
        status: 429,
        message: body?.error?.message ?? 'The Mappls World map quota is used up.',
        renews_at: Number.isFinite(wait) && wait > 0 ? new Date(Date.now() + wait * 1000).toISOString() : undefined,
      }
    return null
  } catch {
    return null
  }
}

type Options = Pick<MapplsMapOptions, 'center' | 'zoom' | 'padding'>

/**
 * Creates one Mappls World map on the returned container ref and tears it down on unmount.
 * StrictMode-safe: the second mount gets a fresh map instance.
 */
export function useMapplsMap(options: Options) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [map, setMap] = useState<WorldMap | null>(null)
  const [status, setStatus] = useState<MapStatus>(() => {
    if (!isSupported()) return { state: 'error', code: 'unsupported', message: 'This browser cannot draw the map (WebGL is unavailable).' }
    return { state: 'loading' }
  })
  // Initial camera only; later camera changes go through the map API.
  const initial = useRef(options)

  useEffect(() => {
    const el = containerRef.current
    if (!el || !isSupported()) return

    let instance: WorldMap
    try {
      instance = new WorldMap(el, {
        apiKey: mapplsKey(),
        apiBase: MAPPLS_API_BASE,
        theme: 'light',
        language: 'en',
        ...initial.current,
      })
    } catch (e) {
      // Deferred so the error state is set outside the effect body.
      queueMicrotask(() => setStatus({ state: 'error', code: 'init', message: e instanceof Error ? e.message : String(e) }))
      return
    }

    let cancelled = false
    let diagnosed = false
    let quotaUsedUp = false
    // Once the map has failed, find out whether a used-up quota is why, and say so instead of the generic error.
    const explain = () => {
      if (diagnosed) return
      diagnosed = true
      void diagnoseMap().then((d) => {
        if (!d || cancelled) return
        quotaUsedUp = true
        setStatus(d)
      })
    }
    const offError = instance.on('error', (e) => {
      // The SDK keeps retrying; once the quota is known to be used up, that answer stays on screen.
      if (cancelled || quotaUsedUp) return
      // Only fatal codes blank the map; rate limits are transient and retried by the SDK.
      if (e.code === 'rate_limited') return
      // After load, style_unavailable means an optional style (satellite) has no data: the SDK keeps the current style,
      // and MapViewControls tells the person. Not fatal.
      if (e.code === 'style_unavailable' && instance.isReady) return
      setStatus({ state: 'error', code: e.code, message: e.message, status: e.status })
      if (e.code === 'style_unavailable' || e.code === 'internal') explain()
    })
    instance.ready().then(() => {
      if (cancelled) return
      if (instance.isReady) {
        setMap(instance)
        setStatus((s) => (s.state === 'error' ? s : { state: 'ready' }))
      } else {
        setStatus((s) => (s.state === 'error' ? s : { state: 'error', code: 'style_unavailable', message: 'The map style could not be loaded.' }))
        explain()
      }
    })

    // Keep the drawing in step with the container: grids, sheets and taller immersive views change its size after creation.
    const resizer = new ResizeObserver(() => {
      if (!cancelled) instance.resize()
    })
    resizer.observe(el)

    return () => {
      cancelled = true
      resizer.disconnect()
      offError()
      setMap(null)
      instance.destroy()
    }
  }, [])

  return { containerRef, map, status }
}
