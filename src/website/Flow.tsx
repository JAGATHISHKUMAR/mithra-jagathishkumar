import { useEffect, useRef, useState } from 'react'
import { useMotionPaused, useOnScreen, wantsLessMotion } from './motion'

/** The steps work goes through, played in order: done, where it is now, still to come. */
export function Flow({ steps }: { steps: string[] }) {
  const ref = useRef<HTMLOListElement>(null)
  const seen = useOnScreen(ref)
  const paused = useMotionPaused()
  const [now, setNow] = useState<number | null>(null)
  useEffect(() => {
    if (!seen || paused || wantsLessMotion()) return
    // One more beat than there are steps, so the finished row is seen before it starts again.
    const t = setInterval(() => setNow((n) => ((n ?? -1) + 1) % (steps.length + 1)), 1300)
    return () => clearInterval(t)
  }, [seen, paused, steps.length])
  return (
    <ol className="flow" ref={ref}>
      {steps.map((s, i) => <li key={s} className={now === null || i < now ? '' : i === now ? 'now' : 'todo'}><span className="num" aria-hidden>{i + 1}</span>{s}</li>)}
    </ol>
  )
}
