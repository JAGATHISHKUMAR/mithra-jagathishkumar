import { BatteryLow, Download, Loader2, MapPin, RadioTower, RefreshCw, UsersRound } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { StatCard } from '../../components/ui/StatCard'
import { MapViewControls } from '../../components/map/MapViewControls'
import { MapStatusOverlay } from '../customers/map/MapStatusOverlay'
import { inputCls } from '../sourcing/formStyles'
import { Page, PageTitle, PlatformErrorNotice } from '../records/PlatformNotice'
import { useMapplsMap } from '../../services/mappls/useMapplsMap'
import { papi } from '../../services/platform/api'
import { useRoleLabels } from '../../services/platform/roleLabels'
import type { DayView, Live, LivePerson, Person } from '../../services/people/peopleApi'
import { istTime } from '../../../shared/people'

const BENGALURU = { lat: 12.9716, lng: 77.5946 }
const STATUS: Record<LivePerson['status'], { label: string; colour: string; cls: string }> = {
  on_duty: { label: 'On duty', colour: '#16a34a', cls: 'bg-green-50 text-green-800 ring-green-200' },
  on_duty_quiet: { label: 'On duty · no recent position', colour: '#d97706', cls: 'bg-amber-50 text-amber-800 ring-amber-200' },
  ended: { label: 'Day ended', colour: '#64748b', cls: 'bg-canvas text-ink-700 ring-line' },
  not_started: { label: 'Not started', colour: '#94a3b8', cls: 'bg-canvas text-ink-500 ring-line' },
}

const ago = (iso: string, now: number) => {
  const min = Math.round((now - Date.parse(iso)) / 60_000)
  return min < 1 ? 'just now' : min < 60 ? `${min} min ago` : `${Math.floor(min / 60)} h ${min % 60} min ago`
}

function StatusBadge({ status }: { status: LivePerson['status'] }) {
  return <span className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${STATUS[status].cls}`}>{STATUS[status].label}</span>
}

/**
 * Where the team is now: the last position of everyone on duty today, from their phones, on the Mappls World map.
 * Positions are recorded only between Start day and End day; after that a person shows where their day ended.
 */
export function LivePage() {
  const [data, setData] = useState<Live | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [params, setParams] = useSearchParams()
  const selected = params.get('who')
  const roles = useRoleLabels()

  const load = useCallback(async () => {
    try {
      setData(await papi<Live>('/people/live'))
      setError(null)
    } catch (e) {
      setError(e)
    }
  }, [])
  useEffect(() => {
    const first = window.setTimeout(() => void load(), 0)
    const t = setInterval(() => void load(), 30_000)
    return () => {
      window.clearTimeout(first)
      clearInterval(t)
    }
  }, [load])

  const now = data ? Date.parse(data.now) : 0
  const people = data?.people ?? []
  const count = (s: LivePerson['status']) => people.filter((p) => p.status === s).length
  const placed = people.filter((p) => p.day?.last)

  return (
    <Page wide>
      <PageTitle
        title="Live map"
        subtitle="Where your team is while on duty today. Refreshes every 30 seconds."
        actions={<Button variant="secondary" onClick={() => void load()}><RefreshCw className="size-4" aria-hidden /> Refresh</Button>}
      />
      {error ? <div className="mb-4"><PlatformErrorNotice error={error} onRetry={() => void load()} /></div> : null}
      {!data && !error ? <p role="status" className="flex items-center gap-2 text-sm text-ink-500"><Loader2 className="size-4 animate-spin" aria-hidden /> Loading the team…</p> : data && (
        <>
          <p className="text-sm text-ink-700 sm:hidden">{count('on_duty') + count('on_duty_quiet')} on duty · {count('not_started')} not started · {count('ended')} ended</p>
          <div className="hidden gap-3 sm:grid sm:grid-cols-2 lg:grid-cols-4">
            <StatCard label="On duty now" value={count('on_duty') + count('on_duty_quiet')} icon={RadioTower} tone="completed" hint={count('on_duty_quiet') ? `${count('on_duty_quiet')} with no recent position` : undefined} />
            <StatCard label="Day ended" value={count('ended')} icon={MapPin} />
            <StatCard label="Not started" value={count('not_started')} icon={UsersRound} tone="pending" />
            <StatCard label="Km today" value={Math.round(people.reduce((s, p) => s + (p.day?.km ?? 0), 0) * 10) / 10} icon={MapPin} />
          </div>
          <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
            <LiveMap people={placed} selected={selected} onSelect={(id) => setParams(id ? { who: id } : {}, { replace: true })} stale={data.stale_after_min} />
            <Card className="max-h-[min(70dvh,620px)] overflow-y-auto">
              <ul className="divide-y divide-line">
                {people.map((p) => (
                  <li key={p.user.id} className={selected === p.user.id ? 'bg-brand-50' : ''}>
                    <div className="flex items-start justify-between gap-2 px-4 py-3">
                      <div className="min-w-0">
                        <button type="button" onClick={() => setParams(selected === p.user.id ? {} : { who: p.user.id }, { replace: true })} disabled={!p.day?.last} className="text-left font-medium text-brand-700 hover:underline disabled:text-ink-900 disabled:no-underline" aria-pressed={selected === p.user.id}>
                          {p.user.name}
                        </button>
                        <p className="text-xs text-ink-500">{roles[p.user.role]}</p>
                        {p.day && <DayLine day={p.day} now={now} />}
                      </div>
                      <StatusBadge status={p.status} />
                    </div>
                    {p.day && <Link to={`/team/days/${p.day.id}`} className="block px-4 pb-2 text-xs font-medium text-brand-700 hover:underline">Route and details</Link>}
                  </li>
                ))}
                {people.length === 0 && <li className="px-4 py-6 text-sm text-ink-500">Nobody on the team yet. Add people under Users in Admin.</li>}
              </ul>
            </Card>
          </div>
        </>
      )}
    </Page>
  )
}

function DayLine({ day, now }: { day: DayView; now: number }) {
  return (
    <p className="mt-0.5 text-xs text-ink-700">
      {istTime(day.started_at)}–{day.ended_at ? istTime(day.ended_at) : 'now'} · {day.km} km
      {day.last && <> · seen {ago(day.last.at, now)}</>}
      {day.last?.battery != null && day.last.battery < 0.2 && <span className="ml-1 inline-flex items-center gap-0.5 text-amber-800"><BatteryLow className="size-3.5" aria-hidden /> {Math.round(day.last.battery * 100)}%</span>}
    </p>
  )
}

function LiveMap({ people, selected, onSelect, stale }: { people: LivePerson[]; selected: string | null; onSelect: (id: string | null) => void; stale: number }) {
  const first = people[0]?.day?.last
  const { containerRef, map, status } = useMapplsMap({ center: first ? { lat: first.lat, lng: first.lng } : BENGALURU, zoom: 11 })
  useEffect(() => {
    if (!map) return
    return map.on('marker-click', ({ id }) => {
      if (id.startsWith('live:')) onSelect(id.slice(5))
    })
  }, [map, onSelect])
  useEffect(() => {
    if (!map) return
    map.clearMarkers('live:')
    for (const p of people) {
      const l = p.day!.last!
      map.addMarker({ id: `live:${p.user.id}`, location: { lat: l.lat, lng: l.lng }, kind: 'pin', colour: STATUS[p.status].colour, label: p.user.name.split(/\s+/)[0], title: `${p.user.name}: ${STATUS[p.status].label}`, selected: selected === p.user.id })
    }
  }, [map, people, selected])
  const frame = people.map((p) => p.user.id).join(',')
  useEffect(() => {
    if (!map) return
    const pts = people.map((p) => ({ lat: p.day!.last!.lat, lng: p.day!.last!.lng }))
    if (pts.length > 1) map.fitBounds(pts, { padding: 64, maxZoom: 15 })
    else if (pts.length === 1) map.flyTo({ center: pts[0], zoom: 14 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, frame])
  useEffect(() => {
    const p = people.find((x) => x.user.id === selected)
    if (map && p?.day?.last) map.flyTo({ center: { lat: p.day.last.lat, lng: p.day.last.lng }, zoom: 15 })
  }, [map, selected, people])
  return (
    <div className="relative h-[min(70dvh,620px)] min-h-[380px] overflow-hidden rounded-2xl border border-line">
      <div ref={containerRef} className="h-full w-full" aria-label="Map of the team’s last positions" />
      <MapStatusOverlay status={status} />
      {status.state === 'ready' && <MapViewControls map={map} className="absolute right-3 top-3 z-10" />}
      {status.state === 'ready' && people.length === 0 && <p role="status" className="absolute left-1/2 top-1/2 z-10 -translate-x-1/2 -translate-y-1/2 rounded-lg border border-line bg-surface px-3 py-2 text-sm shadow-card">Nobody has started their day yet.</p>}
      <ul aria-label="Colours" className="absolute bottom-8 left-3 z-10 space-y-1 rounded-lg border border-line bg-surface/95 px-2.5 py-2 text-xs shadow-card">
        <li className="flex items-center gap-1.5"><span className="size-2.5 rounded-full bg-[#16a34a]" aria-hidden /> On duty</li>
        <li className="flex items-center gap-1.5"><span className="size-2.5 rounded-full bg-[#d97706]" aria-hidden /> No position for {stale} min</li>
        <li className="flex items-center gap-1.5"><span className="size-2.5 rounded-full bg-[#64748b]" aria-hidden /> Where the day ended</li>
      </ul>
    </div>
  )
}

const todayIso = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10)

/** Who worked on a day: start, end, hours and distance, for managers and HR. Downloadable as CSV. */
export function AttendancePage() {
  const [params, setParams] = useSearchParams()
  const date = /^\d{4}-\d{2}-\d{2}$/.test(params.get('date') ?? '') ? params.get('date')! : todayIso()
  const [data, setData] = useState<{ date: string; today: string; rows: { user: Person; day: DayView | null }[] } | null>(null)
  const [error, setError] = useState<unknown>(null)
  const roles = useRoleLabels()
  useEffect(() => {
    const ctrl = new AbortController()
    papi<NonNullable<typeof data>>(`/people/attendance?date=${date}`, { signal: ctrl.signal }).then((r) => { setData(r); setError(null) }, (e) => !ctrl.signal.aborted && setError(e))
    return () => ctrl.abort()
  }, [date])

  const rows = useMemo(() => data?.rows ?? [], [data])
  const present = rows.filter((r) => r.day)
  const csv = useMemo(() => {
    const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)
    const lines = [['Date', 'Name', 'Role', 'Status', 'Start', 'End', 'Hours', 'Km', 'Km basis', 'Ended automatically'].join(',')]
    for (const r of rows) {
      const d = r.day
      lines.push([date, r.user.name, roles[r.user.role], d ? (d.on_duty ? 'On duty' : 'Present') : 'Absent', d ? istTime(d.started_at) : '', d?.ended_at ? istTime(d.ended_at) : '', d ? String(Math.round((d.duty_ms / 3_600_000) * 100) / 100) : '', d ? String(d.km) : '', d ? d.km_basis : '', d?.ended_how === 'auto' ? 'yes' : ''].map(esc).join(','))
    }
    return lines.join('\n')
  }, [rows, date, roles])
  const download = () => {
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }))
    const a = Object.assign(document.createElement('a'), { href: url, download: `attendance-${date}.csv` })
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <Page wide>
      <PageTitle
        title="Attendance"
        subtitle="Who started their day, when, and how far they travelled"
        actions={
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-sm font-medium">Day <input type="date" value={date} max={data?.today ?? todayIso()} onChange={(e) => e.target.value && setParams({ date: e.target.value }, { replace: true })} className={`${inputCls} mt-0 w-auto`} /></label>
            <Button variant="secondary" onClick={download} disabled={!rows.length}><Download className="size-4" aria-hidden /> CSV</Button>
          </div>
        }
      />
      {error ? <PlatformErrorNotice error={error} /> : !data ? <p role="status" className="flex items-center gap-2 text-sm text-ink-500"><Loader2 className="size-4 animate-spin" aria-hidden /> Loading attendance…</p> : (
        <>
          <p className="mb-3 text-sm text-ink-700">{present.length} of {rows.length} present · {Math.round(present.reduce((s, r) => s + (r.day?.km ?? 0), 0) * 10) / 10} km in all</p>
          <div className="overflow-x-auto rounded-2xl border border-line bg-surface">
            <table className="w-full text-sm">
              <caption className="sr-only">Attendance on {date}</caption>
              <thead className="border-b border-line bg-canvas text-left text-xs text-ink-500">
                <tr>
                  <th scope="col" className="px-4 py-2 font-medium">Person</th>
                  <th scope="col" className="px-3 py-2 font-medium">Status</th>
                  <th scope="col" className="px-3 py-2 font-medium">Start</th>
                  <th scope="col" className="hidden px-3 py-2 font-medium sm:table-cell">End</th>
                  <th scope="col" className="hidden px-3 py-2 font-medium sm:table-cell">Hours</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">Km</th>
                  <th scope="col" className="px-4 py-2"><span className="sr-only">Route</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map(({ user, day }) => (
                  <tr key={user.id}>
                    <th scope="row" className="px-4 py-2 text-left font-normal"><span className="font-medium">{user.name}</span><span className="block text-xs text-ink-500">{roles[user.role]}</span></th>
                    <td className="px-3 py-2">{day ? (day.on_duty ? <span className="text-green-800">On duty</span> : day.ended_how === 'auto' ? <span className="text-amber-800">Not ended</span> : 'Present') : <span className="text-ink-500">Absent</span>}</td>
                    <td className="px-3 py-2 tabular-nums">{day ? istTime(day.started_at) : '–'}</td>
                    <td className="hidden px-3 py-2 tabular-nums sm:table-cell">{day?.ended_at ? istTime(day.ended_at) : '–'}</td>
                    <td className="hidden px-3 py-2 sm:table-cell">{day ? day.hours : '–'}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{day ? day.km : '–'}</td>
                    <td className="px-4 py-2 text-right">{day && <Link to={`/team/days/${day.id}`} className="text-sm font-medium text-brand-700 hover:underline">Route</Link>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Page>
  )
}
