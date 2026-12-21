import { isSupported, MapplsMap, type MapplsMapEvents, type MapplsMapOptions } from '@mapplsworld/maps-gl'
import { useEffect, useRef, useState } from 'react'
import { getPublishableKey, MAPPLS_API_BASE } from './config'

export type MapStatus =
  | { state: 'loading' }
  | { state: 'ready' }
  | { state: 'no-key'; reason: 'missing' | 'secret-key' | 'bad-format' }
  | { state: 'error'; code: MapplsMapEvents['error']['code'] | 'unsupported' | 'init'; message: string; status?: number }

type Options = Pick<MapplsMapOptions, 'center' | 'zoom' | 'padding'>

/**
 * Creates one Mappls World map on the returned container ref and tears it down on unmount.
 * StrictMode-safe: the second mount gets a fresh map instance.
 */
export function useMapplsMap(options: Options) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [map, setMap] = useState<MapplsMap | null>(null)
  const [status, setStatus] = useState<MapStatus>(() => {
    const keyCheck = getPublishableKey()
    if (!keyCheck.ok) return { state: 'no-key', reason: keyCheck.reason }
    if (!isSupported()) return { state: 'error', code: 'unsupported', message: 'This browser cannot draw the map (WebGL is unavailable).' }
    return { state: 'loading' }
  })
  // Initial camera only; later camera changes go through the map API.
  const initial = useRef(options)

  useEffect(() => {
    const el = containerRef.current
    const check = getPublishableKey()
    if (!el || !check.ok || !isSupported()) return

    let instance: MapplsMap
    try {
      instance = new MapplsMap(el, {
        apiKey: check.key,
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
    const offError = instance.on('error', (e) => {
      if (cancelled) return
      // Only fatal codes blank the map; rate limits are transient and retried by the SDK.
      if (e.code === 'rate_limited') return
      // After load, style_unavailable means an optional style (satellite) has no data: the SDK keeps the current style,
      // and MapViewControls tells the person. Not fatal.
      if (e.code === 'style_unavailable' && instance.isReady) return
      setStatus({ state: 'error', code: e.code, message: e.message, status: e.status })
    })
    instance.ready().then(() => {
      if (cancelled) return
      if (instance.isReady) {
        setMap(instance)
        setStatus((s) => (s.state === 'error' ? s : { state: 'ready' }))
      } else {
        setStatus((s) => (s.state === 'error' ? s : { state: 'error', code: 'style_unavailable', message: 'The map style could not be loaded.' }))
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
