import { ArrowRight, ChevronLeft, ChevronRight, GripVertical, Loader2 } from 'lucide-react'
import { useState, type DragEvent } from 'react'
import { Link } from 'react-router'
import type { FieldDef, ObjectDef, Snapshot } from '../../../shared/metadata.ts'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { Dialog } from '../../components/ui/Dialog'
import { useToast } from '../../components/ui/useToast'
import { PlatformApiError, papi, type RecordList, type RecordWorkflow, type StoredRecord, type TransitionOption } from '../../services/platform/api'
import { FieldValue } from './format'
import { localDay, monthOf, validMonth } from './listLayoutFields'
import { TransitionDialog } from './WorkflowPanel'

/**
 * Board and calendar layouts of a list (Kissflow's boards and calendar views, done the MITHRA way):
 * a board moves a record by the workflow's own actions, so approvals, required fields and roles still apply;
 * a plain picklist board edits the field, with the record's version checked as on the edit page.
 */

// ---------- Board ----------

type Column = { value: string; label: string }

export function BoardView({ snap, object, records, names, closed, field, summary, canMove, onMoved }: {
  snap: Snapshot
  object: ObjectDef
  records: StoredRecord[]
  names: RecordList['names']
  closed?: string[]
  field: FieldDef
  summary: FieldDef[]
  canMove: boolean
  onMoved: () => void
}) {
  const wf = snap.workflows?.[object.api_name]
  const byWorkflow = wf?.state_field === field.api_name
  const toast = useToast()
  const [dragging, setDragging] = useState<string | null>(null)
  const [over, setOver] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [choose, setChoose] = useState<{ record: StoredRecord; to: Column; wf: RecordWorkflow; options: TransitionOption[] } | null>(null)
  const [run, setRun] = useState<{ record: StoredRecord; wf: RecordWorkflow; t: TransitionOption } | null>(null)

  const columns: Column[] = byWorkflow && wf ? wf.states.map((s) => ({ value: s.value, label: s.label })) : (field.picklist_values ?? []).map((o) => ({ value: o.value, label: o.label }))
  const known = new Set(columns.map((c) => c.value))
  const odd = records.some((r) => !known.has(String(r.data[field.api_name] ?? '')))
  const all: Column[] = odd ? [...columns, { value: '', label: byWorkflow ? 'Other status' : 'Not set' }] : columns
  const inColumn = (c: Column) => records.filter((r) => {
    const v = String(r.data[field.api_name] ?? '')
    return c.value === '' && odd ? !known.has(v) : v === c.value
  })

  const move = async (record: StoredRecord, to: Column) => {
    if (String(record.data[field.api_name] ?? '') === to.value || !to.value) return
    setBusy(record.id)
    try {
      if (byWorkflow) {
        // The workflow decides: only an action the person may take now moves the card.
        const w = await papi<RecordWorkflow>(`/data/${object.api_name}/${record.id}/workflow`)
        const options = w.transitions.filter((t) => t.to.value === to.value && t.available)
        if (!options.length) {
          const why = w.pending ? 'it waits for an approval' : w.transitions.find((t) => t.to.value === to.value)?.reason ?? `no action of “${wf?.label}” leads there from “${w.state.label}”`
          toast.show(`Can’t move it to ${to.label}: ${why}.`)
        } else if (options.length === 1) setRun({ record, wf: w, t: options[0] })
        else setChoose({ record, to, wf: w, options })
      } else {
        await papi(`/data/${object.api_name}/${record.id}`, { method: 'PATCH', body: { [field.api_name]: to.value }, headers: { 'If-Match': `"${record.system_version}"` } })
        toast.show(`Moved to ${to.label}.`)
        onMoved()
      }
    } catch (e) {
      toast.show(e instanceof PlatformApiError && e.status === 409 ? 'Someone changed this record meanwhile. The board is reloaded; try again.' : `Not moved: ${e instanceof Error ? e.message : 'something went wrong'}.`)
      onMoved()
    } finally {
      setBusy(null)
    }
  }

  const drop = (c: Column) => (e: DragEvent) => {
    e.preventDefault()
    setOver(null)
    const r = records.find((x) => x.id === (dragging ?? e.dataTransfer.getData('text/plain')))
    setDragging(null)
    if (r) void move(r, c)
  }

  return (
    <>
      <p className="mb-2 text-xs text-ink-500">
        Columns by {field.label.toLowerCase()}.{' '}
        {canMove ? (byWorkflow ? 'Drag a card, or use “Move to”: it runs the workflow’s action, with its approvals and required fields.' : 'Drag a card, or use “Move to”, to change it.') : 'You can see these records but not move them.'}
      </p>
      <div className="flex gap-3 overflow-x-auto pb-2" role="list" aria-label={`Board by ${field.label}`}>
        {all.map((c) => {
          const items = inColumn(c)
          return (
            <section
              key={c.value || '_other'}
              role="listitem"
              aria-label={`${c.label}, ${items.length}`}
              onDragOver={(e) => { if (canMove && dragging && c.value) { e.preventDefault(); setOver(c.value) } }}
              onDragLeave={() => setOver((o) => (o === c.value ? null : o))}
              onDrop={drop(c)}
              className={`flex w-72 shrink-0 flex-col rounded-xl border bg-canvas/60 ${over === c.value ? 'border-brand-500 ring-2 ring-brand-200' : 'border-line'}`}
            >
              <h3 className="flex items-center justify-between gap-2 px-3 py-2 text-sm font-semibold">
                <span className="truncate">{c.label}</span>
                <span className="rounded-full bg-surface px-2 text-xs font-medium text-ink-500">{items.length}</span>
              </h3>
              <ul className="flex min-h-16 flex-col gap-2 px-2 pb-2">
                {items.map((r) => (
                  <li
                    key={r.id}
                    draggable={canMove && busy !== r.id}
                    onDragStart={(e) => { setDragging(r.id); e.dataTransfer.setData('text/plain', r.id); e.dataTransfer.effectAllowed = 'move' }}
                    onDragEnd={() => { setDragging(null); setOver(null) }}
                    className={`rounded-lg border border-line bg-surface p-2.5 text-sm shadow-sm ${dragging === r.id ? 'opacity-50' : ''}`}
                  >
                    <div className="flex items-start gap-1.5">
                      {canMove && <GripVertical className="mt-0.5 size-4 shrink-0 cursor-grab text-ink-300" aria-hidden />}
                      <div className="min-w-0 flex-1">
                        <Link to={`/o/${object.api_name}/${r.id}`} className="block truncate font-medium text-ink-900 hover:text-brand-700 hover:underline">
                          {String(r.data[object.name_field] ?? r.id)}
                        </Link>
                        <dl className="mt-1 space-y-0.5 text-xs text-ink-500">
                          {summary.filter((f) => f.api_name !== object.name_field && f.api_name !== field.api_name).slice(0, 3).map((f) => (
                            <div key={f.api_name} className="flex gap-1 truncate"><dt className="shrink-0">{f.label}:</dt><dd className="truncate text-ink-700"><FieldValue field={f} value={r.data[f.api_name]} names={names} closed={closed} /></dd></div>
                          ))}
                        </dl>
                      </div>
                      {busy === r.id && <Loader2 className="size-4 animate-spin text-ink-500" aria-label="Moving" />}
                    </div>
                    {canMove && (
                      <select
                        aria-label={`Move ${String(r.data[object.name_field] ?? r.id)} to`}
                        value=""
                        disabled={busy === r.id}
                        onChange={(e) => { const to = columns.find((x) => x.value === e.target.value); if (to) void move(r, to) }}
                        className="mt-2 w-full rounded-md border border-line bg-surface px-2 py-1 text-xs text-ink-700"
                      >
                        <option value="">Move to…</option>
                        {columns.filter((x) => x.value !== String(r.data[field.api_name] ?? '')).map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}
                      </select>
                    )}
                  </li>
                ))}
                {!items.length && <li className="px-1 py-3 text-center text-xs text-ink-500">None</li>}
              </ul>
            </section>
          )
        })}
      </div>

      {choose && (
        <Dialog open onClose={() => setChoose(null)} title={`Move to ${choose.to.label}`} description="More than one action leads there. Choose one." footer={<Button variant="secondary" onClick={() => setChoose(null)}>Cancel</Button>}>
          <div className="flex flex-col gap-2">
            {choose.options.map((t) => (
              <Button key={t.api_name} variant="secondary" onClick={() => { setRun({ record: choose.record, wf: choose.wf, t }); setChoose(null) }}>
                {t.label} <ArrowRight className="size-4" aria-hidden />
              </Button>
            ))}
          </div>
        </Dialog>
      )}
      {run && (
        <TransitionDialog
          snap={snap}
          object={object.api_name}
          record={run.record}
          wf={run.wf}
          transition={run.t}
          onClose={() => setRun(null)}
          onDone={(w) => {
            setRun(null)
            toast.show(w.pending ? `Submitted. It now waits for ${w.pending.steps[0].label.toLowerCase()}.` : `Done. It is now ${w.state.label.toLowerCase()}.`)
            onMoved()
          }}
        />
      )}
    </>
  )
}

// ---------- Calendar ----------

const pad = (n: number) => String(n).padStart(2, '0')
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

export function CalendarView({ object, records, field, month, onMonth, truncated }: {
  object: ObjectDef
  records: StoredRecord[]
  field: FieldDef
  month: string | null
  onMonth: (m: string) => void
  truncated: boolean
}) {
  const [y, m] = validMonth(month).split('-').map(Number)
  const first = new Date(y, m - 1, 1)
  const days = new Date(y, m, 0).getDate()
  const lead = (first.getDay() + 6) % 7 // Monday first
  const [todayKey] = useState(() => localDay(new Date()))
  const byDay = new Map<string, StoredRecord[]>()
  for (const r of records) {
    const d = localDay(r.data[field.api_name])
    if (!d || !d.startsWith(`${y}-${pad(m)}`)) continue
    byDay.set(d, [...(byDay.get(d) ?? []), r])
  }
  const count = [...byDay.values()].reduce((n, l) => n + l.length, 0)
  const title = first.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })
  const shift = (d: number) => onMonth(monthOf(new Date(y, m - 1 + d, 1)))
  const cells: (number | null)[] = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)]
  while (cells.length % 7) cells.push(null)
  const name = (r: StoredRecord) => String(r.data[object.name_field] ?? r.id)

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
        <Button variant="ghost" className="!px-2 !py-1" onClick={() => shift(-1)} aria-label="Previous month"><ChevronLeft className="size-4" aria-hidden /></Button>
        <h2 className="min-w-36 text-center text-sm font-semibold" aria-live="polite">{title}</h2>
        <Button variant="ghost" className="!px-2 !py-1" onClick={() => shift(1)} aria-label="Next month"><ChevronRight className="size-4" aria-hidden /></Button>
        <Button variant="ghost" className="!py-1" onClick={() => onMonth(monthOf())}>This month</Button>
        <span className="ml-auto text-xs text-ink-500">{count} {count === 1 ? 'record' : 'records'} · placed by {field.label}{truncated ? ' · showing the first 500' : ''}</span>
      </div>

      {/* Wide screens: a month grid. */}
      <div className="hidden md:block">
        <div className="grid grid-cols-7 border-b border-line bg-canvas text-xs font-semibold uppercase tracking-wide text-ink-500">
          {WEEKDAYS.map((d) => <div key={d} className="px-2 py-1.5">{d}</div>)}
        </div>
        <div className="grid grid-cols-7">
          {cells.map((d, i) => {
            const key = d ? `${y}-${pad(m)}-${pad(d)}` : ''
            const list = d ? byDay.get(key) ?? [] : []
            return (
              <div key={i} className={`min-h-24 border-b border-r border-line p-1.5 ${d ? '' : 'bg-canvas/50'}`}>
                {d && (
                  <>
                    <p className={`mb-1 text-xs font-medium ${key === todayKey ? 'inline-grid size-5 place-items-center rounded-full bg-brand-600 text-white' : 'text-ink-500'}`}>{d}</p>
                    <ul className="space-y-0.5">
                      {list.slice(0, 3).map((r) => (
                        <li key={r.id}><Link to={`/o/${object.api_name}/${r.id}`} className="block truncate rounded bg-brand-50 px-1.5 py-0.5 text-xs text-brand-700 hover:underline">{name(r)}</Link></li>
                      ))}
                      {list.length > 3 && <li className="px-1.5 text-xs text-ink-500">+{list.length - 3} more</li>}
                    </ul>
                  </>
                )}
              </div>
            )
          })}
        </div>
      </div>

      {/* Phones: the days that have records, as a list. */}
      <ul className="divide-y divide-line md:hidden">
        {[...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([d, list]) => (
          <li key={d} className="px-4 py-2.5">
            <p className="text-xs font-semibold text-ink-500">{new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}{d === todayKey ? ' · today' : ''}</p>
            <ul className="mt-1 space-y-1">
              {list.map((r) => <li key={r.id}><Link to={`/o/${object.api_name}/${r.id}`} className="text-sm font-medium text-ink-900 hover:text-brand-700 hover:underline">{name(r)}</Link></li>)}
            </ul>
          </li>
        ))}
        {!count && <li className="px-4 py-6 text-center text-sm text-ink-500">Nothing in {title}.</li>}
      </ul>
      {!count && <p className="hidden px-4 py-2 text-xs text-ink-500 md:block">Nothing in {title} by {field.label}.</p>}
    </Card>
  )
}
