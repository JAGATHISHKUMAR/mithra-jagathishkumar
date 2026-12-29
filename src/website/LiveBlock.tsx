import { useRef, type CSSProperties, type ReactNode } from 'react'
import { ART } from './art'
import scooterI from './art/scooter-i.svg'
import vanI from './art/van-i.svg'
import vanJBack from './art/van-j-back.svg'
import { useMotionPaused, useOnScreen } from './motion'

// The block's grid, as in scripts/site-art.mjs: i runs down-right, j down-left, z up.
type P3 = [number, number, number?]
const at = ([i, j, z = 0]: P3) => ({ x: (i - j) * 20, y: (i + j) * 10 - z * 22 })
/** Every story is one loop of 9 seconds; `s` is when in it something happens. */
const when = (s: number): CSSProperties => ({ animationDelay: `${s}s` })
const move = (from: P3, to: P3) => {
  const a = at(from), b = at(to)
  return { '--x': `${a.x - b.x}px`, '--y': `${a.y - b.y}px` }
}

function Tick({ p, s, r = 13 }: { p: P3; s: number; r?: number }) {
  const { x, y } = at(p)
  return (
    <g transform={`translate(${x} ${y}) scale(${r / 13})`}>
      <g className="pop" style={when(s)}><circle r="13" fill="#1f8a55" stroke="#fff" strokeWidth="3" /><path d="M-5.5 .5L-1.5 4.5L6 -4" fill="none" stroke="#fff" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" /></g>
    </g>
  )
}
function Coin({ p, s }: { p: P3; s: number }) {
  const { x, y } = at(p)
  return <g transform={`translate(${x} ${y - 58})`}><g className="coin" style={when(s)}><circle r="11" fill="#f5a524" stroke="#fff" strokeWidth="2.5" /><text y="4.6" textAnchor="middle" fontSize="13" fontWeight="700" fill="#4a2f00">₹</text></g></g>
}
function Ride({ src, stop, from, to, s = 0 }: { src: string; stop: P3; from: P3; to: P3; s?: number }) {
  const { x, y } = at(stop), a = move(from, stop), b = move(to, stop)
  return <g transform={`translate(${x} ${y})`}><image href={src} x="-75" y="-70" width="150" height="120" className="visit" style={{ ...when(s), '--ax': a['--x'], '--ay': a['--y'], '--bx': b['--x'], '--by': b['--y'] } as CSSProperties} /></g>
}
function Crate({ p, w = 0.9, c, s }: { p: [number, number, number]; w?: number; c: [string, string, string]; s: number }) {
  const [i, j, z] = p, h = w * 0.8
  const pts = (...q: P3[]) => q.map((v) => { const { x, y } = at(v); return `${x},${y}` }).join(' ')
  return (
    <g className="land" style={when(s)}>
      <polygon points={pts([i, j + w, z + h], [i + w, j + w, z + h], [i + w, j + w, z], [i, j + w, z])} fill={c[1]} />
      <polygon points={pts([i + w, j + w, z + h], [i + w, j, z + h], [i + w, j, z], [i + w, j + w, z])} fill={c[2]} />
      <polygon points={pts([i, j, z + h], [i + w, j, z + h], [i + w, j + w, z + h], [i, j + w, z + h])} fill={c[0]} />
    </g>
  )
}
const Puffs = ({ p, s = 0 }: { p: P3; s?: number }) => { const { x, y } = at(p); return [0, 1, 2].map((k) => <circle key={k} cx={x} cy={y} r="8" className="puff" style={when(-k * 1.5 - s)} />) }
const Fan = ({ x, y }: { x: number; y: number }) => <g transform={`translate(${x} ${y})`}><path className="fan" d="M-.28 0H.28M0 -.28V.28" stroke="#fff" strokeWidth=".12" strokeLinecap="round" /></g>
const top = (p: P3) => { const { x, y } = at(p); return `matrix(20 10 -20 10 ${x} ${y})` }
const left = (p: P3) => { const { x, y } = at(p); return `matrix(20 10 0 22 ${x} ${y})` }
const right = (p: P3) => { const { x, y } = at(p); return `matrix(20 -10 0 22 ${x} ${y})` }

function Capsule({ p, a, c, s }: { p: P3; a: number; c: string; s: number }) {
  const { x, y } = at(p)
  return <g transform={`translate(${x} ${y - 7})`}><g className="hop" style={when(s)}><g transform={`rotate(${a})`}><rect x="-17" y="-7" width="34" height="14" rx="7" fill="#fff" /><path d="M0 -7H10A7 7 0 0 1 10 7H0Z" fill={c} /></g></g></g>
}

const PATROL = 'M' + ([[6.1, 11], [6.1, 6.3], [9.6, 6.3], [9.6, 1.6]] as P3[]).map((p) => { const { x, y } = at(p); return `${x} ${y}` }).join('L')
const SAMPLE = (() => { const a = at([6.6, 7.6, 1.7]), b = at([10.1, 4.9, 1.2]); return `M${a.x} ${a.y}Q${(a.x + b.x) / 2} ${Math.min(a.y, b.y) - 90} ${b.x} ${b.y}` })()

/** What happens in each industry's block. Without motion, everything stands where its story ends. */
const STORY: Record<string, () => ReactNode> = {
  // The group meeting: each member pays, and the officer's visit is complete.
  'bfsi-field-collection': () => <>{([[4.9, 7.4], [5.4, 8.6], [6.6, 9.1], [8, 8.6], [8.9, 7.4]] as P3[]).map((p, k) => <Coin key={k} p={p} s={0.6 + k * 0.7} />)}<Tick p={[8.6, 6, 2.9]} s={4.6} /></>,
  // The van stops at the shop and the order is unloaded.
  'fmcg-distribution': () => (
    <>
      <Crate p={[6.2, 5.95, 0]} c={['#ffc766', '#f5a524', '#c98212']} s={2.6} />
      <Crate p={[7.2, 5.95, 0]} c={['#ff9a80', '#f2694b', '#bf4a33']} s={3.2} />
      <Crate p={[6.7, 5.95, 0.75]} w={0.8} c={['#e2f1ff', '#bfe0ff', '#93b9e4']} s={3.8} />
      <Tick p={[7.2, 6.3, 3]} s={4.6} />
      <Ride src={vanI} stop={[4.1, 8]} from={[0.4, 8]} to={[10.6, 8]} />
    </>
  ),
  // A generator raises an alarm; the van comes, and it is put right. The lift and the roof units keep running.
  'field-service': () => {
    const g = at([9.7, 6.1, 2.7])
    return (
      <>
        {[1.3, 3.6].map((i) => <g key={i} transform={top([i, 1.4, 9])}><Fan x={0.53} y={0.75} /><Fan x={1.41} y={0.75} /></g>)}
        <g transform={left([6, 3.7, 7.4])}><rect x=".12" y="3" width=".86" height="1.4" fill="#f5a524" className="lift" /></g>
        <g transform={right([7.1, 3.7, 7.4])}><rect x=".15" y="3" width="1.2" height="1.4" fill="#e08f12" className="lift" /></g>
        <g transform={`translate(${g.x} ${g.y})`}><g className="alarm"><circle r="13" fill="#c4271b" stroke="#fff" strokeWidth="3" /><path d="M0 -6V1M0 5.6V6" stroke="#fff" strokeWidth="3.4" strokeLinecap="round" /></g></g>
        <Tick p={[9.7, 6.1, 2.7]} s={4.6} />
        <Ride src={vanJBack} stop={[9.3, 9.9]} from={[9.3, 12.4]} to={[9.3, 9.9]} />
      </>
    )
  },
  // A rider leaves the hub; the parcel is delivered at the house.
  'last-mile-delivery': () => <><Tick p={[10.5, 2.6, 5]} s={5.4} r={15} /><Ride src={scooterI} stop={[6.6, 10.9]} from={[1.8, 10.9]} to={[11, 10.9]} /></>,
  // Checks are ticked off; the failed one stays open until its fix is verified.
  'inspection-audit': () => {
    const box = (y: number, ok: boolean, s: number) => (
      <g key={`${y}${ok}`} transform={`translate(.71 ${y + 0.275})`}><g className="pop" style={when(s)}><rect x="-.31" y="-.275" width=".62" height=".55" rx=".12" fill={ok ? '#3fa66b' : '#f5a524'} /><path d={ok ? 'M-.17 0L-.04 .13L.18 -.13' : 'M0 -.15V.02M0 .15V.16'} fill="none" stroke="#fff" strokeWidth=".1" strokeLinecap="round" strokeLinejoin="round" /></g></g>
    )
    return <><g transform={left([1.3, 9.05, 4.6])}>{box(0.55, true, 0.5)}{box(1.4, true, 1.2)}{box(2.25, false, 1.9)}{box(3.1, true, 2.6)}{box(2.25, true, 4.9)}</g><Puffs p={[8.4, 1.5, 6.8]} /><Puffs p={[9.9, 1.5, 5.6]} s={0.7} /></>
  },
  // Samples go from the representative to the pharmacy, with a clean trail.
  'pharma-field-force': () => {
    const h = at([3.7, 3.1, 7]), b = at([2.95, 8.6, 2.3])
    return (
      <>
        <ellipse cx={h.x} cy={h.y} rx="40" ry="20" className="ripple" />
        <ellipse cx={b.x} cy={b.y} rx="11" ry="7" fill="#ff8d73" className="blink" />
        <Capsule p={[11, 10]} a={-24} c="#f2694b" s={0} /><Capsule p={[9.9, 11.2]} a={20} c="#2f3fe0" s={0.5} />
        <path d={SAMPLE} fill="none" stroke="#2f3fe0" strokeWidth="2.5" strokeDasharray="1 7" strokeLinecap="round" />
        <g className="send" style={{ offsetPath: `path('${SAMPLE}')` }}><rect x="-9" y="-9" width="18" height="16" rx="3" fill="#fff" stroke="#2f3fe0" strokeWidth="2" /><path d="M0 -5V3M-4 -1H4" stroke="#2f3fe0" strokeWidth="2.6" /></g>
        <Tick p={[10.1, 2.8, 4.2]} s={4.4} />
      </>
    )
  },
  // The barrier lets the vehicle in, and the patrol passes every checkpoint.
  'security-services': () => {
    const g = at([7.4, 11.3, 1])
    return (
      <>
        <Ride src={vanJBack} stop={[5.95, 8.6]} from={[5.95, 12.6]} to={[5.95, 7.4]} s={0.9} />
        <g transform={`translate(${g.x} ${g.y})`}><g className="boom"><path d="M0 0L-56 -28" stroke="#fff" strokeWidth="5" strokeLinecap="round" /><path d="M0 0L-56 -28" stroke="#f2694b" strokeWidth="5" strokeDasharray="8 8" /></g></g>
        <g className="patrol" style={{ offsetPath: `path('${PATROL}')` }}><ellipse rx="17" ry="9" className="route-halo" /><ellipse rx="8.5" ry="5.2" className="route-dot" /></g>
        <Tick p={[6.1, 6.3, 0.9]} s={3} r={10} /><Tick p={[9.6, 6.3, 0.9]} s={4.6} r={10} /><Tick p={[9.6, 2.4, 0.9]} s={6.2} r={10} />
      </>
    )
  },
}

/** An industry's block of the town with its own small story playing in it. Decorative; moves only while on screen. */
export function LiveBlock({ module, className = '' }: { module: string; className?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const seen = useOnScreen(ref)
  const paused = useMotionPaused()
  return (
    <div ref={ref} className={`block ${seen && !paused ? '' : 'still'} ${className}`} aria-hidden="true">
      <img src={ART[module].src} alt="" width={524} height={460} loading="lazy" />
      <svg viewBox="-262 -190 524 460">{STORY[module]()}</svg>
    </div>
  )
}
