import { AlertTriangle, ChevronRight, Lightbulb, Sparkles, Target } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { Card } from '../../components/ui/Card'
import { papi } from '../../services/platform/api'

export type Nudge = { id: string; tone: 'urgent' | 'act' | 'tip'; title: string; why: string; action: { label: string; to: string } | null }

const TONE = {
  urgent: { icon: AlertTriangle, cls: 'bg-red-50 text-red-700', label: 'Needs attention' },
  act: { icon: Target, cls: 'bg-amber-50 text-amber-800', label: 'Worth doing' },
  tip: { icon: Lightbulb, cls: 'bg-brand-50 text-brand-700', label: 'Tip' },
} as const

/**
 * Next best actions (scope "me") or coaching for a manager (scope "team"). Worked out by fixed rules on the server,
 * each with its reason; a nudge disappears by itself once its cause is gone.
 */
export function NudgesCard({ scope, className = '' }: { scope: 'me' | 'team'; className?: string }) {
  const [nudges, setNudges] = useState<Nudge[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [open, setOpen] = useState<string | null>(null)

  useEffect(() => {
    const ctrl = new AbortController()
    papi<{ nudges: Nudge[] }>(`/nudges?scope=${scope}`, { signal: ctrl.signal }).then(
      (r) => setNudges(r.nudges),
      () => !ctrl.signal.aborted && setFailed(true),
    )
    return () => ctrl.abort()
  }, [scope])

  // Nothing to say (or it could not be worked out): no empty card in the way.
  if (failed || !nudges || nudges.length === 0) return null
  const title = scope === 'me' ? 'Next best actions' : 'Coaching nudges'
  return (
    <Card className={`p-4 ${className}`} aria-labelledby={`nudges-${scope}`}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 id={`nudges-${scope}`} className="flex items-center gap-1.5 text-sm font-semibold">
            <Sparkles className="size-4 text-brand-600" aria-hidden /> {title}
          </h2>
          <p className="mt-0.5 text-xs text-ink-500">Choose one to see why.</p>
        </div>
        <span className="rounded-full bg-canvas px-2 py-0.5 text-xs font-medium text-ink-700">{nudges.length}</span>
      </div>
      <ul className="mt-3 divide-y divide-line">
        {nudges.map((n) => {
          const t = TONE[n.tone]
          const Icon = t.icon
          const shown = open === n.id
          return (
            <li key={n.id} className="py-2.5">
              <div className="flex items-start gap-3">
                <span className={`mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg ${t.cls}`} title={t.label}>
                  <Icon className="size-4" aria-hidden />
                  <span className="sr-only">{t.label}:</span>
                </span>
                <div className="min-w-0 flex-1">
                  <button type="button" onClick={() => setOpen(shown ? null : n.id)} aria-expanded={shown} className="text-left text-sm font-medium hover:underline">
                    {n.title}
                  </button>
                  {shown && <p className="mt-1 text-xs text-ink-500">Why: {n.why}</p>}
                </div>
                {n.action && (
                  <Link to={n.action.to} className="inline-flex shrink-0 items-center gap-0.5 rounded-lg px-2 py-1 text-xs font-medium text-brand-700 hover:bg-brand-50">
                    {n.action.label} <ChevronRight className="size-3.5" aria-hidden />
                  </Link>
                )}
              </div>
            </li>
          )
        })}
      </ul>
    </Card>
  )
}
