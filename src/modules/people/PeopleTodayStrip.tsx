import { ChevronRight, RadioTower } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { papi } from '../../services/platform/api'
import type { Summary } from '../../services/people/peopleApi'
import { rupees } from '../../../shared/people'

/** On the Team page: who is on duty, distance today, and claims waiting, each a way into its page. */
export function PeopleTodayStrip() {
  const [s, setS] = useState<Summary['team'] | null>(null)
  useEffect(() => {
    const ctrl = new AbortController()
    papi<Summary>('/people/summary', { signal: ctrl.signal }).then((r) => setS(r.team ?? null), () => {})
    return () => ctrl.abort()
  }, [])
  if (!s) return null
  const item = 'flex min-w-0 items-center justify-between gap-2 rounded-xl border border-line bg-surface px-3 py-2 text-sm hover:bg-canvas'
  return (
    <nav aria-label="People today" className="mb-4 grid gap-2 sm:grid-cols-3">
      <Link to="/team/live" className={item}>
        <span className="flex items-center gap-2"><RadioTower className="size-4 shrink-0 text-status-completed" aria-hidden /> <span><span className="font-semibold">{s.on_duty_now}</span> on duty now <span className="text-ink-500">· {s.started_today} of {s.people} started today</span></span></span>
        <ChevronRight className="size-4 shrink-0 text-ink-300" aria-hidden />
      </Link>
      <Link to="/team/attendance" className={item}>
        <span><span className="font-semibold">{s.km_today} km</span> travelled today</span>
        <ChevronRight className="size-4 shrink-0 text-ink-300" aria-hidden />
      </Link>
      <Link to="/team/claims" className={item}>
        <span><span className="font-semibold">{s.claims_waiting.count}</span> claims to approve <span className="text-ink-500">· {rupees(s.claims_waiting.amount)}</span></span>
        <ChevronRight className="size-4 shrink-0 text-ink-300" aria-hidden />
      </Link>
    </nav>
  )
}
