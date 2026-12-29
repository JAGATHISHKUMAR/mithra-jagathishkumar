import { AlertTriangle, CheckCircle2, ChevronRight, CircleHelp, Loader2, MapPin, ShieldAlert, ThumbsDown, ThumbsUp } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { GRADE_LABEL, GRADES, type Grade } from '../../../shared/location.ts'
import { Dialog } from '../../components/ui/Dialog'
import { amount, checkArea, distance, GRADE_TONE, VERDICT_STYLE, type Area, type Lenses } from './locationApi'

const VERDICT_ICON = { good: CheckCircle2, mixed: AlertTriangle, risky: ShieldAlert, unknown: CircleHelp }

/**
 * Is this area good? The verdict with its reasons, the records inside the circle (nearest first, each with its rank
 * and why), and the places Mappls World lists nearby. Opened from any map, or from a record's own page.
 */
export function AreaSheet({ at, lenses, onClose, onResult, title = 'Check this area' }: {
  at: { lat: number; lng: number } | null
  lenses: Lenses | null
  onClose: () => void
  /** The result, so a map can draw the circle it covers. */
  onResult?: (a: Area | null) => void
  title?: string
}) {
  const [radius, setRadius] = useState<number | null>(null)
  const [state, setState] = useState<{ key: string; area?: Area; error?: string } | null>(null)
  const r = radius ?? lenses?.radius_m ?? 2000
  const key = at ? `${at.lat},${at.lng},${r}` : ''

  useEffect(() => {
    if (!at) return
    const ctl = new AbortController()
    checkArea(at.lat, at.lng, r, ctl.signal)
      .then((area) => { setState({ key, area }); onResult?.(area) })
      .catch((e: unknown) => { if (!ctl.signal.aborted) setState({ key, error: e instanceof Error ? e.message : 'The area could not be checked.' }) })
    return () => ctl.abort()
    // onResult is a callback from the parent; the check runs again only when the place or the circle changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  const loading = !!at && state?.key !== key
  const area = state?.key === key ? state.area : undefined
  const close = () => { onResult?.(null); setRadius(null); onClose() }

  return (
    <Dialog open={!!at} onClose={close} title={title} wide description={at ? <span className="inline-flex items-center gap-1"><MapPin className="size-3.5" aria-hidden /> {at.lat.toFixed(5)}, {at.lng.toFixed(5)}</span> : undefined}>
      <div className="space-y-5">
        <fieldset>
          <legend className="text-sm font-medium">How far around</legend>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {(lenses?.radii ?? [500, 1000, 2000, 5000, 10_000]).map((x) => (
              <button key={x} type="button" aria-pressed={x === r} onClick={() => setRadius(x)} className={`rounded-full px-3 py-1 text-sm font-medium ring-1 ${x === r ? 'bg-brand-tint text-brand-700 ring-1 ring-inset ring-brand-600/40' : 'bg-surface text-ink-700 ring-line hover:bg-canvas'}`}>
                {distance(x)}
              </button>
            ))}
          </div>
        </fieldset>

        {loading && <p role="status" className="flex items-center gap-2 text-sm text-ink-500"><Loader2 className="size-4 animate-spin" aria-hidden /> Checking the area…</p>}
        {state?.key === key && state.error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-status-overdue">{state.error}</p>}

        {area && !loading && (
          <>
            <Verdict area={area} />
            {area.types.filter((t) => t.count > 0 || t.ranked).map((t) => (
              <section key={t.object} aria-label={t.plural_label} className="rounded-xl border border-line">
                <header className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line px-4 py-2.5">
                  <h3 className="font-semibold">{t.plural_label} within {distance(area.radius_m)}: {t.count}</h3>
                  {t.totals.filter((x) => x.value > 0).length > 0 && (
                    <p className="text-xs text-ink-500">{t.totals.filter((x) => x.value > 0).map((x) => `${x.label} ${amount(x.value, x.money)}`).join(' · ')}</p>
                  )}
                </header>
                {t.ranked && t.count > 0 && (
                  <div className="flex flex-wrap gap-1.5 px-4 pt-3" aria-label="How many at each rank">
                    {GRADES.map((g) => (
                      <span key={g} className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium ${t.grades[g] ? GRADE_TONE[g] : 'bg-canvas text-ink-300'}`} title={GRADE_LABEL[g]}>
                        {g} <span className="font-normal">{t.grades[g]}</span>
                      </span>
                    ))}
                  </div>
                )}
                {t.count === 0 ? (
                  <p className="px-4 py-3 text-sm text-ink-500">None of your {t.plural_label.toLowerCase()} are inside this circle.</p>
                ) : (
                  <ul className="divide-y divide-line">
                    {t.nearest.map((n) => (
                      <li key={n.id}>
                        <Link to={n.link} className="flex items-start gap-3 px-4 py-2.5 hover:bg-canvas">
                          {n.grade ? <GradeBadge g={n.grade} /> : <span className="mt-0.5 size-7 shrink-0" aria-hidden />}
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium">{n.name}{n.sample && <span className="ml-1.5 rounded bg-canvas px-1 text-[10px] font-normal text-ink-500">sample</span>}</span>
                            <span className="block text-xs text-ink-500">{distance(n.distance_m)} away{n.grade && ` · ${GRADE_LABEL[n.grade]}`}</span>
                            {n.reasons.length > 0 && <span className="block text-xs text-ink-700">{n.reasons.join(' · ')}</span>}
                          </span>
                          <ChevronRight className="mt-1 size-4 shrink-0 text-ink-300" aria-hidden />
                        </Link>
                      </li>
                    ))}
                    {t.count > t.nearest.length && <li className="px-4 py-2 text-xs text-ink-500">and {t.count - t.nearest.length} more further out</li>}
                  </ul>
                )}
              </section>
            ))}
            <Places area={area} />
            <p className="text-xs text-ink-500">{area.estimate}{area.sample ? ' Some records here are sample data.' : ''}</p>
          </>
        )}
      </div>
    </Dialog>
  )
}

function GradeBadge({ g }: { g: Grade }) {
  return <span className={`mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg text-sm font-bold ${GRADE_TONE[g]}`} aria-label={`Rank ${g}: ${GRADE_LABEL[g]}`}>{g}</span>
}

function Verdict({ area }: { area: Area }) {
  const v = area.verdict
  const s = VERDICT_STYLE[v.level]
  const Icon = VERDICT_ICON[v.level]
  return (
    <section aria-label="Verdict" className={`rounded-xl px-4 py-3 ring-1 ${s.cls}`}>
      <p className="flex items-center gap-2 text-lg font-semibold">
        <Icon className="size-5" aria-hidden /> {s.label}
        {v.score !== null && <span className="ml-auto text-sm font-medium">{v.score} / 100</span>}
      </p>
      <ul className="mt-1.5 list-disc space-y-0.5 pl-5 text-sm">
        {v.reasons.map((r) => <li key={r}>{r}</li>)}
      </ul>
    </section>
  )
}

function Places({ area }: { area: Area }) {
  const p = area.places
  if (p.status === 'none') return null
  return (
    <section aria-label="Places nearby" className="rounded-xl border border-line px-4 py-3">
      <h3 className="font-semibold">Places nearby <span className="text-xs font-normal text-ink-500">from Mappls World</span></h3>
      {p.status === 'unavailable' && <p className="mt-1 text-sm text-amber-800">{p.reason}</p>}
      {p.items.length > 0 && (
        <ul className="mt-2 grid gap-1.5 sm:grid-cols-2">
          {p.items.map((x) => (
            <li key={x.q} className="flex items-center gap-2 text-sm">
              {x.effect === 'good' ? <ThumbsUp className="size-4 text-emerald-700" aria-label="Helps" /> : <ThumbsDown className="size-4 text-red-700" aria-label="Competes" />}
              <span className="flex-1">{x.label}</span>
              <span className="font-medium">{x.count}{x.count >= 50 ? '+' : ''}</span>
              {x.nearest_m !== null && <span className="text-xs text-ink-500">nearest {distance(x.nearest_m)}</span>}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
