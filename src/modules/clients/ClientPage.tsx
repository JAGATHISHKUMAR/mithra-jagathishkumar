import { AlertTriangle, ArrowLeft, Building2, CheckCircle2, ChevronRight, FlaskConical, Loader2, Mail, MapPin, Pencil, Phone, Plus, Store, UserRound } from 'lucide-react'
import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useParams } from 'react-router'
import { Button, ButtonLink } from '../../components/ui/Button'
import { Dialog } from '../../components/ui/Dialog'
import { useToast } from '../../components/ui/useToast'
import { papi, PlatformApiError } from '../../services/platform/api'
import { relativeDay } from '../../utils/date'
import { Page, PlatformErrorNotice } from '../records/PlatformNotice'
import { inputCls } from '../sourcing/formStyles'
import { ClientMap } from './ClientMap'
import { STATE_TONE, type ClientDetail, type ClientTypes, type Ref, type Related } from './clientsApi'
import { CheckAreaButton } from '../location/CheckAreaButton'

/**
 * One customer, everything in one place: how to reach them, where they sit (branch, account manager), the work at
 * them (overdue first), and every other record linked to them. Planning the next visit starts from here.
 */
export function ClientPage() {
  const { object = '', id = '' } = useParams()
  const [data, setData] = useState<ClientDetail | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [attempt, setAttempt] = useState(0)
  const [moving, setMoving] = useState(false)
  const reload = () => setAttempt((a) => a + 1)

  useEffect(() => {
    const ctrl = new AbortController()
    papi<ClientDetail>(`/customers/${object}/${id}`, { signal: ctrl.signal }).then(
      (d) => {
        setData(d)
        setError(null)
      },
      (e) => !ctrl.signal.aborted && setError(e),
    )
    return () => ctrl.abort()
  }, [object, id, attempt])

  if (error && !data) return <Page><Back object={object} label="Customers" /><PlatformErrorNotice error={error} onRetry={reload} /></Page>
  if (!data) return <Page><p role="status" className="flex items-center gap-2 text-sm text-ink-500"><Loader2 className="size-4 animate-spin" aria-hidden /> Loading…</p></Page>

  const c = data.customer
  const work = data.related.filter((r) => r.is_work)
  const other = data.related.filter((r) => !r.is_work)
  return (
    <Page wide>
      <Back object={object} label={data.type.plural_label} />
      <header className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-700"><Store className="size-6" aria-hidden /></span>
          <div className="min-w-0">
            <h1 className="truncate text-xl font-semibold text-ink-900">{c.name}</h1>
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-ink-500">
              {data.type.label}
              {c.status && <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATE_TONE[c.status.category]}`}>{c.status.label}</span>}
              {c.synthetic && <span className="inline-flex items-center gap-1 text-xs text-amber-800"><FlaskConical className="size-3" aria-hidden /> Synthetic sample data</span>}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {c.phone && <a href={`tel:${c.phone}`} className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-surface px-3 py-2 text-sm font-medium hover:bg-canvas"><Phone className="size-4" aria-hidden /> Call</a>}
          {c.email && <a href={`mailto:${c.email}`} className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-surface px-3 py-2 text-sm font-medium hover:bg-canvas"><Mail className="size-4" aria-hidden /> Email</a>}
          {data.can_edit && <ButtonLink variant="secondary" to={`/o/${object}/${id}/edit`}><Pencil className="size-4" aria-hidden /> Edit</ButtonLink>}
          <ButtonLink variant="ghost" to={`/o/${object}/${id}`}>All details</ButtonLink>
        </div>
      </header>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <div className="grid gap-4 sm:grid-cols-2">
            <Panel title="How to reach">
              <Fact label="Contact person">{c.contact}</Fact>
              <Fact label="Phone">{c.phone && <a className="text-brand-700 hover:underline" href={`tel:${c.phone}`}>{c.phone}</a>}</Fact>
              <Fact label="Email">{c.email && <a className="break-all text-brand-700 hover:underline" href={`mailto:${c.email}`}>{c.email}</a>}</Fact>
              <Fact label="Address">{c.address}</Fact>
            </Panel>
            <Panel
              title="Who looks after it"
              action={data.can_move && <Button variant="ghost" className="!px-2 !py-1 text-xs" onClick={() => setMoving(true)}><Building2 className="size-3.5" aria-hidden /> Move</Button>}
            >
              <Fact label="Branch">{c.place?.name ?? <span className="text-amber-800">Not in a branch yet</span>}</Fact>
              {c.vertical && <Fact label="Business line">{c.vertical.name}</Fact>}
              {data.type.has_owner && <Fact label="Looked after by">{c.owner?.name ?? <span className="text-amber-800">No one yet{data.can_edit ? ' (Edit to choose)' : ''}</span>}</Fact>}
              <Fact label="Last changed">{relativeDay(c.updated_at.slice(0, 10))}</Fact>
            </Panel>
          </div>

          {work.length > 0 && (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Stat label="Open work" value={String(c.work.open)} />
              <Stat label="Overdue" value={String(c.work.overdue)} tone={c.work.overdue ? 'text-red-700' : undefined} />
              <Stat label="Next due" value={c.work.next_due ? relativeDay(c.work.next_due) : '—'} />
              <Stat label="Last done" value={c.work.last_done ? relativeDay(c.work.last_done) : '—'} />
            </div>
          )}

          {[...work, ...other].map((r) => <RelatedList key={`${r.object}:${r.field}`} rel={r} customerId={id} />)}
          {data.related.length === 0 && <p className="rounded-2xl border border-dashed border-line px-4 py-6 text-center text-sm text-ink-500">Nothing is linked to this {data.type.label.toLowerCase()} yet.</p>}
        </div>

        <aside className="space-y-4">
          <ClientMap object={object} clients={[c]} height="h-64" single />
          {c.location && <p className="text-xs text-ink-500"><MapPin className="mr-1 inline size-3" aria-hidden />{c.location.lat.toFixed(5)}, {c.location.lng.toFixed(5)}</p>}
          {c.location && <CheckAreaButton at={c.location} name={c.name} />}
        </aside>
      </div>

      {moving && <MoveDialog object={object} id={id} name={c.name} place={c.place} vertical={c.vertical} onClose={() => setMoving(false)} onMoved={reload} />}
    </Page>
  )
}

function Back({ object, label }: { object: string; label: string }) {
  return (
    <Link to={`/clients/${object}`} className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-ink-500 hover:text-ink-900">
      <ArrowLeft className="size-4" aria-hidden /> {label}
    </Link>
  )
}

function Panel({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-2xl border border-line bg-surface p-4">
      <h2 className="mb-2 flex items-center justify-between text-sm font-semibold">{title} {action}</h2>
      <dl className="space-y-1.5 text-sm">{children}</dl>
    </section>
  )
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[7.5rem_1fr] gap-2">
      <dt className="text-ink-500">{label}</dt>
      <dd className="min-w-0">{children || <span className="text-ink-500">—</span>}</dd>
    </div>
  )
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="rounded-2xl border border-line bg-surface px-4 py-3">
      <p className="text-xs text-ink-500">{label}</p>
      <p className={`text-lg font-semibold tabular-nums ${tone ?? 'text-ink-900'}`}>{value}</p>
    </div>
  )
}

function RelatedList({ rel, customerId }: { rel: Related; customerId: string }) {
  const add = rel.is_work ? `Plan a ${rel.noun ?? rel.label.toLowerCase()}` : `Add ${rel.label.toLowerCase()}`
  return (
    <section className="overflow-hidden rounded-2xl border border-line bg-surface">
      <h2 className="flex items-center justify-between gap-2 border-b border-line px-4 py-2.5 text-sm font-semibold">
        <span>{rel.plural_label} <span className="text-xs font-medium text-ink-500">{rel.total}</span></span>
        {rel.can_add && (
          <Link to={`/o/${rel.object}/new?${new URLSearchParams({ [rel.field]: customerId })}`} className="inline-flex items-center gap-1 text-xs font-medium text-brand-700 hover:underline">
            <Plus className="size-3.5" aria-hidden /> {add}
          </Link>
        )}
      </h2>
      {rel.records.length === 0 ? (
        <p className="px-4 py-4 text-sm text-ink-500">None yet.</p>
      ) : (
        <ul className="divide-y divide-line">
          {rel.records.map((r) => (
            <li key={r.id}>
              <Link to={`/o/${rel.object}/${r.id}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-canvas">
                <div className="min-w-0 flex-1">
                  <p className={`truncate text-sm font-medium ${r.done ? 'text-ink-500' : ''}`}>{r.name}</p>
                  <p className="flex flex-wrap items-center gap-x-2.5 text-xs text-ink-500">
                    {r.state && <span className={`rounded-full px-1.5 font-medium ${STATE_TONE[r.state.category]}`}>{r.state.label}</span>}
                    {rel.is_work && !r.done && (r.overdue ? <span className="inline-flex items-center gap-0.5 font-medium text-red-700"><AlertTriangle className="size-3" aria-hidden /> Overdue since {relativeDay(r.due!)}</span> : r.due ? <span>Due {relativeDay(r.due)}</span> : <span>No date</span>)}
                    {r.assignee && <span className="inline-flex items-center gap-1"><UserRound className="size-3" aria-hidden /> {r.assignee}</span>}
                    {!rel.is_work && <span>Changed {relativeDay(r.updated_at.slice(0, 10))}</span>}
                  </p>
                </div>
                {r.done ? <CheckCircle2 className="size-4 shrink-0 text-green-600" aria-label="Done" /> : <ChevronRight className="size-4 shrink-0 text-ink-300" aria-hidden />}
              </Link>
            </li>
          ))}
        </ul>
      )}
      {rel.total > rel.records.length && <p className="border-t border-line px-4 py-2 text-xs text-ink-500">Showing the first {rel.records.length} of {rel.total}.</p>}
    </section>
  )
}

/** Move a customer to another branch (and business line); only to places the person covers. */
function MoveDialog({ object, id, name, place, vertical, onClose, onMoved }: { object: string; id: string; name: string; place: Ref | null; vertical: Ref | null; onClose: () => void; onMoved: () => void }) {
  const toast = useToast()
  const [opts, setOpts] = useState<ClientTypes | null>(null)
  const [placeId, setPlaceId] = useState(place?.id ?? '')
  const [verticalId, setVerticalId] = useState(vertical?.id ?? '')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  useEffect(() => {
    papi<ClientTypes>('/customers').then(setOpts, (e) => setProblem(e instanceof Error ? e.message : String(e)))
  }, [])

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setProblem(null)
    try {
      const r = await papi<{ place: Ref | null; vertical: Ref | null }>(`/customers/${object}/${id}/place`, { method: 'PUT', body: { place: placeId || null, vertical: verticalId || null } })
      toast.show(`${name} is now at ${r.place?.name ?? 'no branch'}.`)
      onMoved()
      onClose()
    } catch (err) {
      setProblem(err instanceof PlatformApiError ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const levelName = (lvl: string) => lvl.charAt(0).toUpperCase() + lvl.slice(1)
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Move ${name}`}
      description="Choose where this customer now belongs. Only places your role covers are listed; the people there will see it from now on."
      footer={
        <>
          <Button variant="secondary" type="button" onClick={onClose}>Cancel</Button>
          <Button type="submit" form="move-client" disabled={busy || !opts}>{busy ? 'Moving…' : 'Move'}</Button>
        </>
      }
    >
      <form id="move-client" onSubmit={submit} className="space-y-3">
        {!opts && !problem && <p role="status" className="text-sm text-ink-500">Loading places…</p>}
        {opts && (
          <>
            <label className="block text-sm font-medium">
              Branch or office
              <select value={placeId} onChange={(e) => setPlaceId(e.target.value)} className={`${inputCls} mt-1`}>
                <option value="">No branch</option>
                {opts.places.map((p) => <option key={p.id} value={p.id}>{p.name} ({levelName(p.level)})</option>)}
              </select>
            </label>
            {opts.verticals.length > 0 && (
              <label className="block text-sm font-medium">
                Business line
                <select value={verticalId} onChange={(e) => setVerticalId(e.target.value)} className={`${inputCls} mt-1`}>
                  <option value="">Shared by all</option>
                  {opts.verticals.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
                </select>
              </label>
            )}
          </>
        )}
        {problem && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{problem}</p>}
      </form>
    </Dialog>
  )
}
