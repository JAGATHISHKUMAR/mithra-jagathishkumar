import type { NavManeuver } from '@mapplsworld/immersive'
import { MapplsNavigation, type NavigationProgress, type RouteLike } from '@mapplsworld/maps-gl'
import { Pause, Play, Square, View } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { routeLine, type WorldMap } from '../../services/mappls/worldMap'
import { formatDuration, formatKm } from '../../utils/format'

const SPEEDS = [4, 8, 16] as const

/**
 * Immersive route preview: a simulated drive along a Mappls World route through the 3D World, with the engine's chase
 * camera behind the vehicle. MapplsNavigation (`simulate: true`) is the clock: it gives the position, the next turn,
 * pause, scrub and speed. Where the 3D World cannot open, the same drive runs on the tilted map with its raised
 * buildings. A preview only: no GPS, no voice.
 */
export function ImmersiveRoute({ map, route, onExit, insets, mode = 'bike' }: { map: WorldMap; route: RouteLike; onExit: () => void; insets?: () => { top?: number; bottom?: number; left?: number; right?: number }; mode?: 'bike' | 'car' | 'walk' }) {
  const nav = useRef<MapplsNavigation | null>(null)
  const [progress, setProgress] = useState<NavigationProgress | null>(null)
  const [running, setRunning] = useState(true)
  const [arrived, setArrived] = useState(false)
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(8)
  const speedRef = useRef<number>(speed)
  const insetsRef = useRef(insets)
  useEffect(() => {
    insetsRef.current = insets
  }, [insets])

  /** Tells the 3D World to stand still (a pause) or go on from the last position. */
  const hold = useRef<(() => void) | null>(null)
  const [flat, setFlat] = useState(false)
  /** The drive sets off once its first street is drawn. */
  const [ready, setReady] = useState(false)

  useEffect(() => {
    let ended = false
    let undo = () => {}
    const wasOpen = !!map.world
    const wasRaised = map.getLayerStatus('buildings3d') !== 'hidden'

    void map.openWorld().then(async (why) => {
      if (ended) return
      const world = why ? null : map.world
      setFlat(!world)
      if (!world) map.setLayerVisible('buildings3d', true)

      const line = routeLine(route)
      map.setWorldDriving(true)
      const pad = insetsRef.current?.() ?? {}
      world?.setRoute(line)
      world?.setPadding(pad)
      world?.setCredit({ inset: { y: pad.bottom ?? 0 }, press: 'none' })

      const n = new MapplsNavigation(map, route, {
        simulate: true,
        voice: false,
        speed: speedRef.current,
        follow: !world,
        oneMarker: true,
        ...(world ? {} : { followCamera: { insets: () => insetsRef.current?.() ?? {} } }),
      })
      nav.current = n

      let last: { p: NavigationProgress; at: number; m: number; mps: number } | null = null
      const drive = (p: NavigationProgress, mps: number) => {
        const next = p.upcomingStep?.maneuver
        world?.setNavigation({
          position: p.location,
          heading: p.bearing,
          speedMps: mps,
          route: line,
          progressM: p.fraction * (route.distanceM ?? 0),
          next: next
            ? { type: next.type, modifier: next.modifier as NavManeuver['modifier'], distanceM: p.distanceToManeuverM, location: [next.location.lng, next.location.lat], exitNumber: next.exit }
            : null,
          mode,
          drivingSide: 'left',
          simulated: true,
          timeMs: Date.now(),
        })
      }
      hold.current = () => last && drive(last.p, 0)
      const offs = [
        n.on('progress', (p) => {
          setProgress(p)
          if (!world) return
          // The speed the engine glides at between positions is the preview's (4–16×), so it is measured, not read.
          const at = performance.now()
          const m = p.fraction * (route.distanceM ?? 0)
          const step = last ? (at - last.at) / 1000 : 0
          const mps = last && step > 0 && m >= last.m ? Math.min(400, (m - last.m) / step) : (last?.mps ?? p.speedKmh / 3.6)
          last = { p, at, m, mps }
          drive(p, mps)
        }),
        n.on('arrive', () => {
          setArrived(true)
          setRunning(false)
          // Circle the destination slowly, among its buildings.
          const end = n.progress?.location
          if (world) {
            const [lng, lat] = line[line.length - 1]
            world.setNavigation(null)
            world.orbit({ target: end ?? { lng, lat }, distanceM: 260, pitch: -25, secondsPerTurn: 40 })
          } else map.orbit({ center: end, secondsPerTurn: 40 })
        }),
      ]
      undo = () => {
        offs.forEach((off) => off())
        n.stop()
        nav.current = null
        hold.current = null
        map.setWorldDriving(false)
        if (world && map.world === world) {
          world.stopOrbit()
          world.setNavigation(null)
          world.setPadding(null)
          world.setCredit({ inset: { y: 0 }, press: 'open' })
        }
        if (!world) {
          if (!wasRaised) map.setLayerVisible('buildings3d', false)
          map.easeTo({ pitch: 0, bearing: 0, duration: 500 })
        }
      }

      if (world) {
        const [a, b] = line
        const east = (b[0] - a[0]) * Math.cos((a[1] * Math.PI) / 180)
        await map.standAt({ lng: a[0], lat: a[1] }, ((Math.atan2(east, b[1] - a[1]) * 180) / Math.PI + 360) % 360)
        if (ended) return
      }
      n.start()
      setReady(true)
    })

    return () => {
      ended = true
      setReady(false)
      undo()
      // Leave the map as it was found: 3D stays only if the person had opened it.
      if (!wasOpen) map.closeWorld()
    }
  }, [map, route, mode])

  const toggle = () => {
    const n = nav.current
    if (!n) return
    if (arrived) {
      map.world?.stopOrbit()
      n.seek(0)
      setArrived(false)
      n.resume()
      setRunning(true)
    } else if (running) {
      n.pause()
      hold.current?.()
      setRunning(false)
    } else {
      n.resume()
      setRunning(true)
    }
  }

  const changeSpeed = (s: (typeof SPEEDS)[number]) => {
    setSpeed(s)
    speedRef.current = s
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
            {arrived ? 'Arrived – circling the destination' : step ? step.maneuver.instruction : 'Loading the street in 3D… The first time on a device takes longer.'}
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
          disabled={!ready}
          value={pct}
          onChange={(e) => {
            nav.current?.seek(Number(e.target.value) / 100)
            setArrived(false)
          }}
          className="w-full accent-brand-600"
        />
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-2">
        <button type="button" onClick={toggle} disabled={!ready} className="disabled:opacity-50 inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-hover">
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
      <p className="mt-2 text-[11px] text-ink-500">Simulated drive along the Mappls World road route, at {speed}× speed. A preview, not live navigation.{flat ? ' The 3D World could not open, so this is the tilted map.' : ''}</p>
    </section>
  )
}
