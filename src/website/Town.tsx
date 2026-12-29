import { Check } from 'lucide-react'
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { Link } from 'react-router'
import { ART } from './art'
import scooterI from './art/scooter-i.svg'
import delivery from './art/town-delivery.svg'
import fmcg from './art/town-fmcg.svg'
import inspection from './art/town-inspection.svg'
import microfinance from './art/town-microfinance.svg'
import office from './art/town-office.svg'
import park from './art/town-park.svg'
import pharma from './art/town-pharma.svg'
import roads from './art/town-roads.svg'
import security from './art/town-security.svg'
import service from './art/town-service.svg'
import vanIBack from './art/van-i-back.svg'
import vanI from './art/van-i.svg'
import vanJBack from './art/van-j-back.svg'
import vanJ from './art/van-j.svg'
import { USE_CASES } from './content'
import { useMotionPaused, wantsLessMotion } from './motion'
import { MotionButton } from './MotionButton'

// The drawing's grid (P in scripts/site-art.mjs) and its frame.
const FRAME = { x: -965, y: -230, w: 1930, h: 1230 }
const at = (i: number, j: number, z = 0) => ({ x: (i - j) * 20, y: (i + j) * 10 - z * 22 })
const pct = (v: number, of: number) => `${(v / of) * 100}%`
/** A drawing with its own frame (x, y, w, h), standing at a grid point. */
const box = (p: { x: number; y: number }, x: number, y: number, w: number): CSSProperties => ({ left: pct(p.x + x - FRAME.x, FRAME.w), top: pct(p.y + y - FRAME.y, FRAME.h), width: pct(w, FRAME.w) })

/** Rows of blocks from the back to the front; traffic on the road before a row is drawn between the rows. */
const ROWS = [[office, pharma, service], [security, fmcg, delivery], [microfinance, park, inspection]]
type Ride = { src: string; from: [number, number]; to: [number, number]; s: number; delay: number }
// Lanes: a road's centre line is at -1.5, 13.5, 28.5 or 43.5; traffic keeps to one side of it and
// fades before the outer corners, where two roads' vehicles would meet.
const TRAFFIC: Ride[][] = [
  [{ src: vanJ, from: [-1.5, 1], to: [-1.5, 40], s: 21, delay: 4 }],
  [{ src: vanIBack, from: [40, 12.9], to: [2, 12.9], s: 24, delay: 9 }],
  [{ src: scooterI, from: [2, 29.2], to: [40, 29.2], s: 17, delay: 6 }, { src: vanIBack, from: [40, 27.9], to: [2, 27.9], s: 27, delay: 20 }],
  [{ src: vanI, from: [1, 44.1], to: [40, 44.1], s: 23, delay: 12 }, { src: vanJBack, from: [44.2, 40], to: [44.2, 0], s: 25, delay: 3 }, { src: vanJ, from: [42.7, 0], to: [42.7, 40], s: 29, delay: 17 }],
]
function Traffic({ rides }: { rides: Ride[] }) {
  return rides.map((r, k) => {
    const a = at(...r.from), b = at(...r.to)
    // cqw: hundredths of the town's width, so the ride scales with it.
    const move = { '--dx': `${((b.x - a.x) / FRAME.w) * 100}cqw`, '--dy': `${((b.y - a.y) / FRAME.w) * 100}cqw`, animationDuration: `${r.s}s`, animationDelay: `-${r.delay}s` } as CSSProperties
    return <img key={k} src={r.src} alt="" width={150} height={120} className="ride" style={{ ...box(a, -75, -70, 150), ...move }} />
  })
}

/** One officer's day along the roads, passing every industry; and how far along it each industry is reached. */
const ROUTE = [[2, 28.5], [13.5, 28.5], [13.5, 13.5], [28.5, 13.5], [28.5, 28.5], [40, 28.5]].map(([i, j]) => at(i, j))
const PATH = 'M' + ROUTE.map((p) => `${p.x} ${p.y}`).join('L')
const REACHED: Record<string, number> = { 'bfsi-field-collection': 0.07, 'security-services': 0.32, 'pharma-field-force': 0.46, 'fmcg-distribution': 0.54, 'field-service': 0.63, 'last-mile-delivery': 0.74, 'inspection-audit': 0.92 }
const DAY = 26_000
/** The part of the loop spent travelling; then the finished day stands for a moment. */
const TRAVEL = 0.84

/**
 * An invented town with a block for every industry. With `live`, the hero: blocks rise, traffic drives, an officer
 * travels the route and each industry's pin is ticked as it is reached. Pins open the industry's page. It moves only
 * while on screen, can be paused, and stands still for people who ask their device for less motion.
 */
export function Town({ live = false }: { live?: boolean }) {
  const root = useRef<HTMLDivElement>(null)
  const paused = useMotionPaused()
  const [seen, setSeen] = useState(true)

  useEffect(() => {
    const el = root.current
    if (!live || !el || wantsLessMotion()) return
    const loop = { duration: DAY, iterations: Infinity, delay: 1400, fill: 'backwards' as const }
    const done = [
      el.querySelector('.route')!.animate([{ strokeDashoffset: 1 }, { strokeDashoffset: 0, offset: TRAVEL }, { strokeDashoffset: 0 }], loop),
      el.querySelector('.route-you')!.animate([{ offsetDistance: '0%' }, { offsetDistance: '100%', offset: TRAVEL }, { offsetDistance: '100%' }], loop),
      ...[...el.querySelectorAll<HTMLElement>('.tick')].map((t) => {
        const r = Number(t.dataset.at) * TRAVEL
        return t.animate([{ transform: 'scale(0)' }, { transform: 'scale(0)', offset: r }, { transform: 'scale(1.35)', offset: r + 0.01 }, { transform: 'scale(1)', offset: r + 0.018 }, { transform: 'scale(1)', offset: 0.985 }, { transform: 'scale(0)' }], loop)
      }),
    ]
    const io = new IntersectionObserver(([e]) => setSeen(e.isIntersecting))
    io.observe(el)
    return () => { done.forEach((d) => d.cancel()); io.disconnect() }
  }, [live])

  useEffect(() => {
    if (!live) return
    for (const a of root.current?.getAnimations({ subtree: true }) ?? []) {
      // Leave finished entrances alone: playing one again would replay it.
      if (a.playState === 'finished') continue
      if (paused || !seen) a.pause()
      else a.play()
    }
  }, [live, paused, seen])

  return (
    <div className={`town ${live ? 'live' : ''}`} ref={root}>
      <img src={roads} alt="" className="town-roads" width={FRAME.w} height={FRAME.h} fetchPriority={live ? 'high' : 'auto'} loading={live ? 'eager' : 'lazy'} />
      {live && (
        <svg viewBox={`${FRAME.x} ${FRAME.y} ${FRAME.w} ${FRAME.h}`} className="town-route" aria-hidden="true">
          <path d={PATH} className="route-edge" />
          <path d={PATH} className="route-ahead" />
          <path d={PATH} className="route" pathLength={1} />
        </svg>
      )}
      {ROWS.map((row, b) => (
        <div key={b} className="town-row">
          {live && <Traffic rides={TRAFFIC[b]} />}
          {row.map((src, a) => <img key={src} src={src} alt="" className="town-block" width={524} height={460} loading={live ? 'eager' : 'lazy'} style={{ ...box(at(a * 15, b * 15), -262, -190, 524), animationDelay: `${0.1 + (a + b) * 0.13}s` }} />)}
        </div>
      ))}
      {live && (
        <>
          <div className="town-row"><Traffic rides={TRAFFIC[3]} /></div>
          <svg viewBox={`${FRAME.x} ${FRAME.y} ${FRAME.w} ${FRAME.h}`} className="town-air" aria-hidden="true">
            <g className="route-you" style={{ offsetPath: `path('${PATH}')` }}>
              <ellipse rx="26" ry="14" className="route-halo" />
              <ellipse rx="13" ry="8" className="route-dot" />
            </g>
            {[at(38.4, 31.5, 6.7), at(39.9, 31.5, 5.5)].flatMap((p, c) => [0, 1, 2].map((k) => <circle key={`${c}${k}`} cx={p.x} cy={p.y} r="9" className="puff" style={{ animationDelay: `${-k * 1.5 - c * 0.7}s` }} />))}
            {[0, 1].map((k) => { const p = at(21, 35.8); return <ellipse key={k} cx={p.x} cy={p.y} rx="52" ry="26" className="ripple" style={{ animationDelay: `${-k * 2.2}s` }} /> })}
            {[[-760, 40, 1], [-200, -130, 0.75]].map(([x, y, s], k) => (
              <g key={k} className="cloud" style={{ animationDelay: `${-k * 31 - 8}s` }}>
                <path transform={`translate(${x} ${y}) scale(${s})`} d="M20 60a26 26 0 0 1 6-51 38 38 0 0 1 70-9 30 30 0 0 1 46 20 21 21 0 0 1 2 40z" />
              </g>
            ))}
          </svg>
          <nav aria-label="Industries in the town" className="town-pins">
            {USE_CASES.map((u, k) => {
              const a = ART[u.module]
              const p = at(...a.pin)
              return (
                <Link key={u.slug} to={`/use-cases/${u.slug}`} className="town-pin" style={{ left: pct(p.x - FRAME.x, FRAME.w), top: pct(p.y - FRAME.y, FRAME.h), animationDelay: `${0.9 + k * 0.1}s` }}>
                  <a.icon aria-hidden /><span>{u.short}</span>
                  <i className="tick" data-at={REACHED[u.module]} aria-hidden="true"><Check /></i>
                </Link>
              )
            })}
          </nav>
          <MotionButton className="town-pause" />
        </>
      )}
    </div>
  )
}
