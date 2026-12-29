import { MapplsNavigation, type MapplsMap, type NavigationProgress, type RouteLike } from '@mapplsworld/maps-gl'
import { Pause, Play, Square, View } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { formatDuration, formatKm } from '../../utils/format'

const SPEEDS = [4, 8, 16] as const

/**
 * Immersive route preview: a simulated drive along a Mappls World route with the SDK's pitched, heading-up follow camera
 * among the 3D buildings (MapplsNavigation, `simulate: true`). Looking down the street from behind the vehicle keeps
 * the route in sight, where a tilted overview hides it behind buildings. A preview only: no GPS, no voice.
 */
export function ImmersiveRoute({ map, route, onExit, insets }: { map: MapplsMap; route: RouteLike; onExit: () => void; insets?: () => { top?: number; bottom?: number; left?: number; right?: number } }) {
  const nav = useRef<MapplsNavigation | null>(null)
  const [progress, setProgress] = useState<NavigationProgress | null>(null)
  const [running, setRunning] = useState(true)
  const [arrived, setArrived] = useState(false)
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(8)
  const insetsRef = useRef(insets)
  useEffect(() => {
    insetsRef.current = insets
  }, [insets])

  useEffect(() => {
    const was = map.getLayerStatus('buildings3d')
    map.setLayerVisible('buildings3d', true)
    const n = new MapplsNavigation(map, route, {
      simulate: true,
      voice: false,
      speed: 8,
      follow: true,
      oneMarker: true,
      followCamera: { insets: () => insetsRef.current?.() ?? {} },
    })
    nav.current = n
    const offs = [
      n.on('progress', (p) => setProgress(p)),
      n.on('arrive', () => {
        setArrived(true)
        setRunning(false)
        // Circle the destination slowly, among its buildings.
        const end = n.progress?.location
        map.orbit({ center: end, secondsPerTurn: 40 })
      }),
    ]
    n.start()
    return () => {
      offs.forEach((off) => off())
      n.stop()
      nav.current = null
      if (was === 'hidden') map.setLayerVisible('buildings3d', false)
      map.easeTo({ pitch: 0, bearing: 0, duration: 500 })
    }
  }, [map, route])

  const toggle = () => {
    const n = nav.current
    if (!n) return
    if (arrived) {
      n.seek(0)
      setArrived(false)
      n.resume()
      setRunning(true)
    } else if (running) {
      n.pause()
      setRunning(false)
    } else {
      n.resume()
      setRunning(true)
    }
  }

  const changeSpeed = (s: (typeof SPEEDS)[number]) => {
    setSpeed(s)
    nav.current?.setSpeed(s)
  }

  const step = progress?.upcomingStep ?? progress?.currentStep
  const pct = Math.round((progress?.fraction ?? 0) * 100)

  return (
    <section aria-label="Immersive route preview" className="absolute inset-x-3 bottom-3 z-30 rounded-2xl border border-line bg-surface/95 p-3 shadow-card backdrop-blur lg:left-1/2 lg:right-auto lg:w-[30rem] lg:-translate-x-1/2">
      <div className="flex items-start gap-3">
        <View className="mt-0.5 size-5 shrink-0 text-brand-600" aria-hidden />
        <div className="min-w-0 flex-1" aria-live="polite">
          <p className="text-sm font-semibold text-ink-900">
            {arrived ? 'Arrived – circling the destination' : step ? step.maneuver.instruction : 'Starting the preview…'}
          </p>
          {progress && !arrived && (
            <p className="text-xs text-ink-500">
              {step && progress.upcomingStep ? `In ${formatKm(progress.distanceToManeuverM)} · ` : ''}
              {formatKm(progress.distanceRemainingM)} · {formatDuration(progress.durationRemainingS)} left
            </p>
          )}
        </div>
      </div>
      <div className="mt-2.5">
        <label className="sr-only" htmlFor="immersive-seek">Position along the route</label>
        <input
          id="immersive-seek"
          type="range"
          min={0}
          max={100}
          value={pct}
          onChange={(e) => {
            nav.current?.seek(Number(e.target.value) / 100)
            setArrived(false)
          }}
          className="w-full accent-brand-600"
        />
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-2">
        <button type="button" onClick={toggle} className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-hover">
          {running ? <Pause className="size-3.5" aria-hidden /> : <Play className="size-3.5" aria-hidden />}
          {arrived ? 'Replay' : running ? 'Pause' : 'Play'}
        </button>
        <div className="flex rounded-lg border border-line p-0.5" role="group" aria-label="Preview speed">
          {SPEEDS.map((s) => (
            <button key={s} type="button" onClick={() => changeSpeed(s)} aria-pressed={speed === s} className={`rounded-md px-2 py-1 text-xs font-medium ${speed === s ? 'bg-brand-tint text-brand-700 ring-1 ring-inset ring-brand-600/40' : 'text-ink-700 hover:bg-canvas'}`}>
              {s}×
            </button>
          ))}
        </div>
        <button type="button" onClick={onExit} className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-xs font-medium text-ink-700 hover:bg-canvas">
          <Square className="size-3.5" aria-hidden /> Exit preview
        </button>
      </div>
      <p className="mt-2 text-[11px] text-ink-500">Simulated drive along the Mappls World road route, at {speed}× speed. A preview, not live navigation.</p>
    </section>
  )
}
