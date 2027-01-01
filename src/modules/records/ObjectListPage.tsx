import { CalendarDays, Columns3, Inbox, List, Loader2, Map as MapIcon, Plus, Search, Settings2, Upload } from 'lucide-react'
import { BulkUpload } from '../studio/BulkUpload'
import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { fieldsOf, type FieldDef, type Snapshot } from '../../../shared/metadata.ts'
import { Button, ButtonLink } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { EmptyState } from '../../components/ui/EmptyState'
import { useAuth } from '../../services/auth/authContext'
import { papi, type RecordList, type StoredRecord } from '../../services/platform/api'
import { isBlank } from '../../../shared/records.ts'
import { FieldValue, PicklistPill } from './format'
import { valueText } from './formatText'
import { BoardView, CalendarView } from './ListLayouts'
import { boardFieldOf, dateFieldOf, monthFilter } from './listLayoutFields'
import { ObjectIcon } from './ObjectIcon'
import { Page, PageTitle, PlatformErrorNotice, WithSnapshot } from './PlatformNotice'
import { RecordMap } from './RecordMap'
import { useRecordAccess } from '../../services/platform/useMyAccess'

export function ObjectListPage() {
  const { object = '' } = useParams()
  return <WithSnapshot>{(snap) => (snap.objects[object] ? <ObjectList key={object} snap={snap} object={object} /> : <UnknownObject object={object} />)}</WithSnapshot>
}

export function UnknownObject({ object }: { object: string }) {
  return (
    <Page>
      <EmptyState icon={Inbox} title="This kind of record does not exist" as="h1">
        Nothing called “{object}” is published here. It may not be published yet, or it was deleted.{' '}
        <Link to="/o" className="font-medium text-brand-700 hover:underline">See all records</Link>
      </EmptyState>
    </Page>
  )
}

const PAGE = 50
const MODE_ICON = { table: List, board: Columns3, calendar: CalendarDays, map: MapIcon } as const
const MODE_LABEL = { table: 'Table', board: 'Board', calendar: 'Calendar', map: 'Map' } as const

function ObjectList({ snap, object }: { snap: Snapshot; object: string }) {
  const o = snap.objects[object]
  const fields = fieldsOf(snap, object)
  const views = snap.list_views[object] ?? []
  const geo = fields.find((f) => f.datatype === 'geo_point')
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const viewName = params.get('view') ?? views[0]?.api_name ?? ''
  const view = views.find((v) => v.api_name === viewName)
  const boardField = boardFieldOf(snap, object, fields, view)
  const dateField = dateFieldOf(fields, view)
  const modes = (['table', 'board', 'calendar', 'map'] as const).filter((m) => m === 'table' || (m === 'map' ? !!geo : m === 'board' ? !!boardField : !!dateField))
  type Mode = (typeof modes)[number]
  const asked = (params.get('mode') ?? view?.default_view ?? 'table') as Mode
  const mode: Mode = modes.includes(asked) ? asked : 'table'
  const month = params.get('month')
  const calFilter = mode === 'calendar' && dateField ? monthFilter(dateField, month) : ''
  const q = params.get('q') ?? ''
  const [qInput, setQInput] = useState(q)
  const { canConfigure } = useAuth()
  const acc = useRecordAccess(object)
  const [uploading, setUploading] = useState(false)

  const columns: FieldDef[] = useMemo(() => {
    const byName = new Map(fields.map((f) => [f.api_name, f]))
    const cols = (view?.columns ?? [o.name_field, ...fields.filter((f) => f.api_name !== o.name_field && f.datatype !== 'geo_point' && f.datatype !== 'long_text').slice(0, 4).map((f) => f.api_name)])
      .map((c) => byName.get(c))
      .filter((f): f is FieldDef => !!f)
    return cols.length ? cols : fields.slice(0, 1)
  }, [fields, view, o.name_field])

  const [state, setState] = useState<{ key: string; list: RecordList | null; error: unknown; loadingMore: boolean }>({ key: '', list: null, error: null, loadingMore: false })
  const limit = mode === 'table' ? PAGE : 500
  const key = `${object}|${viewName}|${q}|${mode}|${calFilter}|${snap.seq}`
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const ctrl = new AbortController()
    const qs = new URLSearchParams({ limit: String(limit) })
    if (viewName) qs.set('view', viewName)
    if (q) qs.set('q', q)
    if (calFilter) qs.set('filter', calFilter)
    papi<RecordList>(`/data/${object}?${qs}`, { signal: ctrl.signal }).then(
      (list) => setState({ key, list, error: null, loadingMore: false }),
      (error) => !ctrl.signal.aborted && setState({ key, list: null, error, loadingMore: false }),
    )
    return () => ctrl.abort()
  }, [key, object, viewName, q, limit, calFilter, attempt])

  // Debounced search, kept in the URL so Back and links keep it.
  useEffect(() => {
    if (qInput === q) return
    const t = setTimeout(() => {
      const next = new URLSearchParams(params)
      if (qInput.trim()) next.set('q', qInput.trim())
      else next.delete('q')
      setParams(next, { replace: true })
    }, 300)
    return () => clearTimeout(t)
  }, [qInput, q, params, setParams])

  const current = state.key === key ? state : null
  const list = current?.list ?? null

  const loadMore = async () => {
    if (!list?.next_cursor) return
    setState((s) => ({ ...s, loadingMore: true }))
    const qs = new URLSearchParams({ limit: String(PAGE), cursor: list.next_cursor })
    if (viewName) qs.set('view', viewName)
    if (q) qs.set('q', q)
    try {
      const more = await papi<RecordList>(`/data/${object}?${qs}`)
      setState((s) => (s.key === key && s.list ? { ...s, loadingMore: false, list: { ...more, records: [...s.list.records, ...more.records], names: { ...s.list.names, ...more.names } } } : s))
    } catch (error) {
      setState((s) => ({ ...s, loadingMore: false, error }))
    }
  }

  const setParam = (k: string, v: string | null) => {
    const next = new URLSearchParams(params)
    if (v) next.set(k, v)
    else next.delete(k)
    setParams(next, { replace: true })
  }

  return (
    <Page wide>
      <PageTitle
        icon={<ObjectIcon icon={o.icon} color={o.color} size="lg" />}
        title={o.plural_label}
        subtitle={o.description ?? `${list ? `${list.total} ${list.total === 1 ? 'record' : 'records'}` : 'Records'}${geo ? ' · location-aware' : ''}`}
        actions={
          <>
            {canConfigure && (
              <ButtonLink variant="secondary" to={`/studio/objects/${object}`}>
                <Settings2 className="size-4" aria-hidden /> Configure
              </ButtonLink>
            )}
            {canConfigure && (
              <Button variant="secondary" onClick={() => setUploading(true)}>
                <Upload className="size-4" aria-hidden /> Upload
              </Button>
            )}
            {acc.add && (
              <ButtonLink to={`/o/${object}/new`}>
                <Plus className="size-4" aria-hidden /> New {o.label.toLowerCase()}
              </ButtonLink>
            )}
          </>
        }
      />
      {uploading && <BulkUpload kind={`records:${object}`} title={`Upload ${o.plural_label.toLowerCase()}`} what={o.plural_label.toLowerCase()} onClose={() => setUploading(false)} onDone={() => setAttempt((a) => a + 1)} />}

      <div className="mb-3 flex flex-wrap items-center gap-2">
        {views.length > 0 && (
          <label className="flex items-center gap-2 text-sm">
            <span className="text-ink-500">View</span>
            <select value={viewName} onChange={(e) => setParam('view', e.target.value)} className="rounded-lg border border-line bg-surface px-2.5 py-1.5 text-sm">
              {views.map((v) => <option key={v.api_name} value={v.api_name}>{v.label}</option>)}
            </select>
          </label>
        )}
        <div className="relative min-w-48 flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-300" aria-hidden />
          <input type="search" value={qInput} onChange={(e) => setQInput(e.target.value)} placeholder={`Search ${o.plural_label.toLowerCase()}`} aria-label={`Search ${o.plural_label.toLowerCase()}`} className="w-full rounded-lg border border-line bg-surface py-1.5 pl-9 pr-3 text-sm" />
        </div>
        {modes.length > 1 && (
          <div role="group" aria-label="Show as" className="ml-auto inline-flex rounded-lg border border-line bg-surface p-0.5">
            {modes.map((m) => {
              const Icon = MODE_ICON[m]
              return (
                <button key={m} aria-pressed={mode === m} onClick={() => setParam('mode', m)} className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-sm font-medium ${mode === m ? 'bg-brand-50 text-brand-700' : 'text-ink-700 hover:bg-canvas'}`}>
                  <Icon className="size-4" aria-hidden />
                  {MODE_LABEL[m]}
                </button>
              )
            })}
          </div>
        )}
      </div>
      {view?.filter && <p className="mb-3 text-xs text-ink-500">Filter of this view: <code className="rounded bg-canvas px-1">{view.filter}</code></p>}

      {current?.error && !list ? (
        <PlatformErrorNotice error={current.error} onRetry={() => setAttempt((a) => a + 1)} />
      ) : !list ? (
        <p role="status" className="flex items-center gap-2 py-8 text-sm text-ink-500"><Loader2 className="size-4 animate-spin" aria-hidden /> Loading {o.plural_label.toLowerCase()}…</p>
      ) : mode === 'map' && geo ? (
        <RecordMap object={o} records={list.records} geoField={geo} summaryFields={columns} names={list.names} />
      ) : mode === 'calendar' && dateField ? (
        <CalendarView object={o} records={list.records} field={dateField} month={month} onMonth={(m) => setParam('month', m)} truncated={!!list.next_cursor} />
      ) : mode === 'board' && boardField && list.records.length > 0 ? (
        <>
          <BoardView snap={snap} object={o} records={list.records} names={list.names} closed={list.closed_links} field={boardField} summary={columns} canMove={acc.edit !== 'none'} onMoved={() => setAttempt((a) => a + 1)} />
          {list.next_cursor && <p className="mt-2 text-xs text-ink-500">Showing the first {list.records.length} of {list.total}. Narrow the view or search to see the rest on the board.</p>}
        </>
      ) : list.records.length === 0 ? (
        <Card>
          <EmptyState icon={Inbox} title={q || view?.filter ? 'Nothing matches' : `No ${o.plural_label.toLowerCase()} yet`}>
            {q ? `No ${o.plural_label.toLowerCase()} match “${q}”.` : view?.filter ? 'No records match this view’s filter.' : <>Add the first one with <Link className="font-medium text-brand-700 hover:underline" to={`/o/${object}/new`}>New {o.label.toLowerCase()}</Link>.</>}
          </EmptyState>
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <ul className="divide-y divide-line md:hidden" aria-label={o.plural_label}>
            {list.records.map((r) => (
              <li key={r.id}>
                <Link to={`/o/${object}/${r.id}`} className="block px-4 py-3 hover:bg-canvas/70">
                  <span className="line-clamp-2 text-sm font-medium">{valueText(columns[0], r.data[columns[0].api_name], list.names) || r.id}</span>
                  <span className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-ink-500">
                    {columns.slice(1).filter((c) => !isBlank(r.data[c.api_name])).map((c) => (
                      <span key={c.api_name}>{c.datatype === 'picklist' ? <PicklistPill field={c} value={String(r.data[c.api_name])} /> : valueText(c, r.data[c.api_name], list.names)}</span>
                    ))}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-sm">
              <thead className="bg-canvas text-left text-xs font-semibold uppercase tracking-wide text-ink-500">
                <tr>
                  {columns.map((c) => <th key={c.api_name} scope="col" className="whitespace-nowrap px-4 py-2.5">{c.label}</th>)}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {list.records.map((r: StoredRecord) => (
                  <tr key={r.id} className="cursor-pointer hover:bg-canvas/70" onClick={() => navigate(`/o/${object}/${r.id}`)}>
                    {columns.map((c, i) => (
                      <td key={c.api_name} className="max-w-72 truncate px-4 py-2.5">
                        {i === 0 ? (
                          <Link to={`/o/${object}/${r.id}`} className="font-medium text-ink-900 hover:text-brand-700 hover:underline" onClick={(e) => e.stopPropagation()}>
                            {c.datatype === 'text' ? String(r.data[c.api_name] ?? r.id) : <FieldValue field={c} value={r.data[c.api_name]} names={list.names} closed={list.closed_links} />}
                          </Link>
                        ) : (
                          <FieldValue field={c} value={r.data[c.api_name]} names={list.names} closed={list.closed_links} />
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between gap-3 border-t border-line px-4 py-2.5 text-sm text-ink-500">
            <span>Showing {list.records.length} of {list.total}</span>
            {list.next_cursor && (
              <button onClick={() => void loadMore()} disabled={current?.loadingMore} className="rounded-lg px-3 py-1 font-medium text-brand-700 hover:bg-brand-50 disabled:opacity-50">
                {current?.loadingMore ? 'Loading…' : 'Load more'}
              </button>
            )}
          </div>
        </Card>
      )}
      {current?.error && list ? <div className="mt-3"><PlatformErrorNotice error={current.error} /></div> : null}
    </Page>
  )
}
