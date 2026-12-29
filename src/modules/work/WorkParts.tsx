import { CheckCircle2, ChevronRight, FlaskConical, MapPin, UserRound } from 'lucide-react'
import { Link } from 'react-router'
import { ObjectIcon } from '../records/ObjectIcon'
import { bucketOf, dueText, workLink, type WorkItem } from './workApi'

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 })

function subjectText(s: WorkItem['subjects'][number]): string {
  if (s.datatype === 'currency' && typeof s.value === 'number') return inr.format(s.value)
  if (s.datatype === 'percent' && typeof s.value === 'number') return `${s.value}%`
  if (s.datatype === 'checkbox') return s.value ? s.label : ''
  return s.display
}

const DUE_TONE = { overdue: 'text-red-700', today: 'text-brand-700', upcoming: 'text-ink-500', undated: 'text-ink-500', done: 'text-green-700' } as const

/** One piece of work in a list: what it is, what it is about, when it is due and its state. Opens the record. */
export function WorkRow({ item, today, showAssignee = false }: { item: WorkItem; today: string; showAssignee?: boolean }) {
  const bucket = bucketOf(item, today)
  const about = item.subjects.map(subjectText).filter(Boolean).join(' · ')
  return (
    <li>
      <Link to={workLink(item)} className="flex items-center gap-3 px-4 py-3 hover:bg-canvas focus-visible:bg-canvas">
        <ObjectIcon icon={item.app?.icon} color={item.app?.color} size="sm" />
        <div className="min-w-0 flex-1">
          <p className={`line-clamp-2 text-sm font-medium sm:line-clamp-1 ${item.done ? 'text-ink-500 line-through decoration-ink-300' : ''}`}>{item.title}</p>
          <p className="truncate text-xs text-ink-500">
            <span className="capitalize">{item.noun}</span>
            {about && ` · ${about}`}
          </p>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs">
            <span className={`font-medium ${DUE_TONE[bucket]}`}>{item.done ? 'Done' : dueText(item, today)}</span>
            {item.state && !item.done && <span className="text-ink-500">{item.state.label}</span>}
            {showAssignee && (
              <span className="inline-flex items-center gap-1 text-ink-500">
                <UserRound className="size-3" aria-hidden />
                {item.assignee?.name ?? <span className="font-medium text-amber-800">Not assigned</span>}
              </span>
            )}
            {!item.location && !item.done && (
              <span className="inline-flex items-center gap-1 text-ink-500">
                <MapPin className="size-3" aria-hidden /> No location
              </span>
            )}
            {item.synthetic && (
              <span className="inline-flex items-center gap-1 text-amber-800" title="Added as synthetic sample data">
                <FlaskConical className="size-3" aria-hidden /> Sample
              </span>
            )}
          </p>
        </div>
        {item.done ? <CheckCircle2 className="size-4 shrink-0 text-green-600" aria-label="Done" /> : <ChevronRight className="size-4 shrink-0 text-ink-300" aria-hidden />}
      </Link>
    </li>
  )
}

export function WorkListCard({ items, today, showAssignee, title, empty }: { items: WorkItem[]; today: string; showAssignee?: boolean; title?: string; empty?: string }) {
  return (
    <section className="overflow-hidden rounded-2xl border border-line bg-surface">
      {title && (
        <h2 className="flex items-center justify-between border-b border-line px-4 py-2.5 text-sm font-semibold">
          {title} <span className="text-xs font-medium text-ink-500">{items.length}</span>
        </h2>
      )}
      {items.length === 0 ? (
        <p className="px-4 py-6 text-center text-sm text-ink-500">{empty ?? 'Nothing here.'}</p>
      ) : (
        <ul className="divide-y divide-line">
          {items.map((w) => <WorkRow key={`${w.object}:${w.id}`} item={w} today={today} showAssignee={showAssignee} />)}
        </ul>
      )}
    </section>
  )
}

/** Labels the page when any work shown is synthetic sample data. */
export function SampleNote({ items }: { items: WorkItem[] }) {
  if (!items.some((w) => w.synthetic)) return null
  return (
    <p className="mb-4 flex items-start gap-1.5 text-xs text-ink-500">
      <FlaskConical className="mt-0.5 size-3.5 shrink-0 text-status-pending" aria-hidden />
      Records marked “Sample” are synthetic, not real.
    </p>
  )
}
