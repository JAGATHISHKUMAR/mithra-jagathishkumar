import { AlertTriangle, ChevronRight, FlaskConical, List, Loader2, Map as MapIcon, Plus, Search, Store, Upload, UserRound } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { ButtonLink, Button } from '../../components/ui/Button'
import { EmptyState } from '../../components/ui/EmptyState'
import { SummaryLine } from '../../components/ui/SectionHeader'
import { Tabs } from '../../components/ui/Tabs'
import { useAuth } from '../../services/auth/authContext'
import { papi } from '../../services/platform/api'
import { relativeDay } from '../../utils/date'
import { Page, PageTitle, PlatformErrorNotice } from '../records/PlatformNotice'
import { inputCls } from '../sourcing/formStyles'
import { BulkUpload } from '../studio/BulkUpload'
import { ClientMap } from './ClientMap'
import { STATE_TONE, type Client, type ClientList, type ClientTypes } from './clientsApi'


/**
 * Customers: whoever the organisation's field work is for (customers, borrowers, outlets, doctors, sites…), one tab per
 * kind the account's industry has. Each shows its branch, account manager, status and work, as a list or on the map.
 * A branch manager sees their branches' customers only; a field officer, their own.
 */
export function ClientsPage() {
  const { object: asked } = useParams()
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const auth = useAuth()
  const [types, setTypes] = useState<ClientTypes | null>(null)
  const [list, setList] = useState<ClientList | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [attempt, setAttempt] = useState(0)
  const [uploading, setUploading] = useState(false)
  // Pages after the first, asked for one at a time ("Show more"); the first page comes with the list itself.
  const [more, setMore] = useState<Client[]>([])
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const reload = () => setAttempt((a) => a + 1)

  const q = params.get('q') ?? ''
  const place = params.get('place') ?? ''
  const status = params.get('status') ?? ''
  const owner = params.get('owner') ?? ''
  const view = params.get('view') === 'map' ? 'map' : 'list'
  const set = (k: string, v: string) => {
    const p = new URLSearchParams(params)
    if (v) p.set(k, v)
    else p.delete(k)
    setParams(p, { replace: true })
  }

  useEffect(() => {
    const ctrl = new AbortController()
    papi<ClientTypes>('/customers', { signal: ctrl.signal }).then(setTypes, (e) => !ctrl.signal.aborted && setError(e))
    return () => ctrl.abort()
  }, [attempt])

  const type = types?.types.find((t) => t.object === asked) ?? types?.types[0] ?? null
  const object = type?.object ?? null

  // Search is typed; wait for a pause before asking the server.
  const [typed, setTyped] = useState(q)
  useEffect(() => {
    if (typed === q) return
    const t = setTimeout(() => set('q', typed.trim()), 300)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [typed])

  useEffect(() => {
    if (!object) return
    const ctrl = new AbortController()
    const qs = new URLSearchParams(Object.entries({ q, place, status, owner, ...(view === 'map' ? { view: 'map' } : {}) }).filter(([, v]) => v))
    papi<ClientList>(`/customers/${object}?${qs}`, { signal: ctrl.signal }).then(
      (l) => {
        setList(l)
        setMore([])
        setNextCursor(l.next_cursor)
        setError(null)
      },
      (e) => !ctrl.signal.aborted && setError(e),
    )
    return () => ctrl.abort()
  }, [object, q, place, status, owner, view, attempt])

  /** The next page of the same search, added below. */
  async function showMore() {
    if (!object || !nextCursor || loadingMore) return
    setLoadingMore(true)
    try {
      const qs = new URLSearchParams(Object.entries({ q, place, status, owner, cursor: nextCursor }).filter(([, v]) => v))
      const l = await papi<ClientList>(`/customers/${object}?${qs}`)
      setMore((m) => [...m, ...l.customers])
      setNextCursor(l.next_cursor)
    } catch (e) {
      setError(e)
    } finally {
      setLoadingMore(false)
    }
  }

  const placeOptions = useMemo(() => {
    if (!types) return []
    // Indented by depth, so the tree (zone → region → branch) reads in a plain dropdown.
    const byParent = new Map<string | null, typeof types.places>()
    const ids = new Set(types.places.map((p) => p.id))
    for (const p of types.places) {
      const parent = p.parent_id && ids.has(p.parent_id) ? p.parent_id : null
      byParent.set(parent, [...(byParent.get(parent) ?? []), p])
    }
    const out: { id: string; label: string }[] = []
    const walk = (parent: string | null, depth: number) => {
      for (const p of (byParent.get(parent) ?? []).sort((a, b) => a.name.localeCompare(b.name))) {
        out.push({ id: p.id, label: `${'\u2003'.repeat(depth)}${p.name}` })
        walk(p.id, depth + 1)
      }
    }
    walk(null, 0)
    return out
  }, [types])

  if (error && !types) return <Page><PlatformErrorNotice error={error} onRetry={reload} /></Page>
  if (!types) return <Page><Loading /></Page>
  if (!type) {
    return (
      <Page>
        <PageTitle title="Customers" />
        <EmptyState icon={Store} title="No customer lists in your setup yet">
          Customers come with your industry (borrowers, outlets, doctors, sites…). {auth.canConfigure ? <Link className="font-medium text-brand-700 underline" to="/studio/templates">Choose your industry</Link> : 'Ask your org admin to choose your industry.'}
        </EmptyState>
      </Page>
    )
  }

  const filtered = !!(q || place || status || owner)
  const rows = list && list.type.object === object ? [...list.customers, ...more] : null
  return (
    <Page wide>
      <PageTitle
        title={types.types.length === 1 ? type.plural_label : 'Customers'}
        subtitle={auth.role === 'field_officer' ? `The ${type.plural_label.toLowerCase()} you look after, and the work at each.` : `Where each one sits, who looks after it, and the work at it. You see the ${type.plural_label.toLowerCase()} your role covers.`}
        actions={
          <>
            {auth.canConfigure && (
              <Button variant="secondary" onClick={() => setUploading(true)}>
                <Upload className="size-4" aria-hidden /> Upload
              </Button>
            )}
            {type.can_add && (
              <ButtonLink to={`/o/${type.object}/new`}>
                <Plus className="size-4" aria-hidden /> Add {type.label.toLowerCase()}
              </ButtonLink>
            )}
          </>
        }
      />
      {types.types.length > 1 && (
        <Tabs<string>
          label="Kind of customer"
          value={type.object}
          onChange={(o) => {
            navigate(`/clients/${o}${params.get('view') ? '?view=map' : ''}`)
            setTyped('')
          }}
          tabs={types.types.map((t) => ({ id: t.object, label: t.plural_label, count: t.count }))}
        />
      )}

      <div className="mb-3 flex flex-wrap items-end gap-2">
        <label className="relative min-w-[14rem] flex-1">
          <span className="sr-only">Search {type.plural_label.toLowerCase()}</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-500" aria-hidden />
          <input type="search" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Name, phone, address, branch…" className={`${inputCls} pl-9`} />
        </label>
        {placeOptions.length > 0 && (
          <Select label="Branch" value={place} onChange={(v) => set('place', v)} options={[{ id: '', label: 'All places' }, ...placeOptions, { id: 'none', label: 'No place yet' }]} />
        )}
        {type.statuses.length > 0 && <Select label="Status" value={status} onChange={(v) => set('status', v)} options={[{ id: '', label: 'Any status' }, ...type.statuses.map((s) => ({ id: s.value, label: s.label }))]} />}
        {type.has_owner && list && (
          <Select label="Looked after by" value={owner} onChange={(v) => set('owner', v)} options={[{ id: '', label: 'Anyone' }, ...list.owners.map((o) => ({ id: o.id, label: o.name })), { id: 'none', label: 'No one yet' }]} />
        )}
        <div role="group" aria-label="Show as" className="flex gap-1 rounded-xl border border-line bg-surface p-1">
          {(['list', 'map'] as const).map((v) => (
            <button key={v} type="button" aria-pressed={view === v} onClick={() => set('view', v === 'map' ? 'map' : '')} className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium ${view === v ? 'bg-brand-tint text-brand-700 ring-1 ring-inset ring-brand-600/40' : 'text-ink-700 hover:bg-canvas'}`}>
              {v === 'list' ? <List className="size-4" aria-hidden /> : <MapIcon className="size-4" aria-hidden />} {v === 'list' ? 'List' : 'Map'}
            </button>
          ))}
        </div>
      </div>

      {list && list.type.object === object && (
        <SummaryLine
          parts={[
            filtered ? `${list.matched} of ${list.total} ${type.plural_label.toLowerCase()}` : `${list.total} ${type.plural_label.toLowerCase()}`,
            list.with_overdue > 0 && `${list.with_overdue} with overdue work`,
            type.has_owner && list.unassigned > 0 && `${list.unassigned} not looked after by anyone`,
            placeOptions.length > 0 && list.unplaced > 0 && `${list.unplaced} not in a branch`,
            list.without_location ? `${list.without_location} without a location` : null,
          ]}
        />
      )}

      {error ? (
        <PlatformErrorNotice error={error} onRetry={reload} />
      ) : !rows ? (
        <Loading />
      ) : rows.length === 0 ? (
        <EmptyState icon={Store} title={filtered ? `No ${type.plural_label.toLowerCase()} match` : `No ${type.plural_label.toLowerCase()} yet`}>
          {filtered ? 'Try another search or filter.' : auth.canConfigure ? 'Add them one by one, or upload a spreadsheet of them.' : type.can_add ? `Add the first ${type.label.toLowerCase()}.` : 'None have been given to you yet.'}
        </EmptyState>
      ) : view === 'map' ? (
        <>
          {list?.capped && <p className="mb-2 text-xs text-ink-500">The map shows the first {rows.length} of {list.matched} that have a location. Search or choose a branch to see the rest.</p>}
          <ClientMap object={type.object} clients={rows} />
        </>
      ) : (
        <>
          {rows.some((c) => c.synthetic) && (
            <p className="mb-3 flex items-start gap-1.5 text-xs text-ink-500">
              <FlaskConical className="mt-0.5 size-3.5 shrink-0 text-status-pending" aria-hidden />
              Rows marked “Sample” are synthetic, not real.
            </p>
          )}
          <ClientTable object={type.object} rows={rows} showPlace={placeOptions.length > 0} showOwner={type.has_owner} hasWork={type.work.length > 0} />
          {nextCursor && (
            <div className="mt-3 flex items-center justify-center gap-3 text-sm text-ink-500">
              Showing {rows.length} of {list?.matched ?? rows.length}.
              <Button variant="secondary" onClick={() => void showMore()} disabled={loadingMore}>{loadingMore ? 'Loading…' : `Show ${Math.min(100, (list?.matched ?? 0) - rows.length)} more`}</Button>
            </div>
          )}
        </>
      )}

      {uploading && (
        <BulkUpload
          kind={`records:${type.object}`}
          title={`Upload ${type.plural_label.toLowerCase()}`}
          what={type.plural_label.toLowerCase()}
          onClose={() => setUploading(false)}
          onDone={reload}
        />
      )}
    </Page>
  )
}

function Loading() {
  return <p role="status" className="flex items-center gap-2 py-6 text-sm text-ink-500"><Loader2 className="size-4 animate-spin" aria-hidden /> Loading…</p>
}

function Select({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: { id: string; label: string }[] }) {
  return (
    <label className="text-xs font-medium text-ink-500">
      {label}
      <select value={value} onChange={(e) => onChange(e.target.value)} className={`${inputCls} mt-0.5 block min-w-[10rem]`}>
        {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
      </select>
    </label>
  )
}

function WorkCell({ c }: { c: Client }) {
  if (!c.work.open && !c.work.done) return <span className="text-ink-500">None yet</span>
  return (
    <span>
      {c.work.open} open
      {c.work.overdue > 0 && (
        <span className="ml-1 inline-flex items-center gap-0.5 font-medium text-red-700">
          <AlertTriangle className="size-3" aria-hidden /> {c.work.overdue} overdue
        </span>
      )}
    </span>
  )
}

/** A table on wide screens; on a phone each customer is a card with the same facts. */
function ClientTable({ object, rows, showPlace, showOwner, hasWork }: { object: string; rows: Client[]; showPlace: boolean; showOwner: boolean; hasWork: boolean }) {
  const to = (c: Client) => `/clients/${object}/${c.id}`
  return (
    <>
      <div className="hidden overflow-hidden rounded-2xl border border-line bg-surface md:block">
        <table className="w-full text-sm">
          <thead className="bg-canvas text-left text-xs font-medium text-ink-500">
            <tr>
              <th scope="col" className="px-4 py-2.5">Name</th>
              {showPlace && <th scope="col" className="px-3 py-2.5">Branch</th>}
              {showOwner && <th scope="col" className="px-3 py-2.5">Looked after by</th>}
              <th scope="col" className="px-3 py-2.5">Status</th>
              {hasWork && <th scope="col" className="px-3 py-2.5">Work</th>}
              {hasWork && <th scope="col" className="px-3 py-2.5">Next due</th>}
              {hasWork && <th scope="col" className="px-3 py-2.5">Last done</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((c) => (
              <tr key={c.id} className="hover:bg-canvas">
                <td className="px-4 py-2.5">
                  <Link to={to(c)} className="font-medium text-ink-900 hover:text-brand-700 hover:underline">{c.name}</Link>
                  {c.synthetic && <span className="ml-1.5 inline-flex items-center gap-0.5 text-xs text-amber-800" title="Synthetic sample data"><FlaskConical className="size-3" aria-hidden /> Sample</span>}
                  <p className="max-w-[22rem] truncate text-xs text-ink-500">{[c.contact, c.phone, c.address].filter(Boolean).join(' · ') || '—'}</p>
                </td>
                {showPlace && <td className="px-3 py-2.5">{c.place?.name ?? <span className="text-amber-800">No place</span>}</td>}
                {showOwner && <td className="px-3 py-2.5">{c.owner?.name ?? <span className="text-amber-800">No one</span>}</td>}
                <td className="px-3 py-2.5">{c.status ? <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATE_TONE[c.status.category]}`}>{c.status.label}</span> : '—'}</td>
                {hasWork && <td className="px-3 py-2.5"><WorkCell c={c} /></td>}
                {hasWork && <td className={`px-3 py-2.5 ${c.work.overdue ? 'text-red-700' : ''}`}>{c.work.next_due ? relativeDay(c.work.next_due) : '—'}</td>}
                {hasWork && <td className="px-3 py-2.5 text-ink-700">{c.work.last_done ? relativeDay(c.work.last_done) : '—'}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface md:hidden">
        {rows.map((c) => (
          <li key={c.id}>
            <Link to={to(c)} className="flex items-center gap-3 px-4 py-3 hover:bg-canvas">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">
                  {c.name}
                  {c.synthetic && <span className="ml-1.5 text-xs font-normal text-amber-800">Sample</span>}
                </p>
                <p className="truncate text-xs text-ink-500">{[showPlace && c.place?.name, c.address].filter(Boolean).join(' · ') || '—'}</p>
                <p className="mt-0.5 flex flex-wrap items-center gap-x-2.5 text-xs text-ink-700">
                  {c.status && <span className={`rounded-full px-1.5 font-medium ${STATE_TONE[c.status.category]}`}>{c.status.label}</span>}
                  {hasWork && <WorkCell c={c} />}
                  {showOwner && c.owner && <span className="inline-flex items-center gap-1 text-ink-500"><UserRound className="size-3" aria-hidden /> {c.owner.name}</span>}
                </p>
              </div>
              <ChevronRight className="size-4 shrink-0 text-ink-300" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
    </>
  )
}
