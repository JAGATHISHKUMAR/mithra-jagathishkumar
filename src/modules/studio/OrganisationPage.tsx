import { ArrowDown, ArrowUp, Building2, ChevronRight, Download, FileJson, Loader2, MapPin, Network, Pencil, Plus, Search, Trash2, Upload, Wand2 } from 'lucide-react'
import { useEffect, useId, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router'
import { CLAIM_APPROVALS, type ClaimApproval, type IndustryPreset, type Place, type Vertical } from '../../../shared/org.ts'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { Dialog } from '../../components/ui/Dialog'
import { EmptyState } from '../../components/ui/EmptyState'
import { SectionHeader, SummaryLine } from '../../components/ui/SectionHeader'
import { Tabs } from '../../components/ui/Tabs'
import { useToast } from '../../components/ui/useToast'
import { geocodeAddress } from '../../services/mappls/geocoding'
import { papi, PlatformApiError } from '../../services/platform/api'
import { Page, PageTitle, PlatformErrorNotice } from '../records/PlatformNotice'
import { inputCls } from '../sourcing/formStyles'
import { BulkUpload } from './BulkUpload'
import { downloadText } from './setupSheets'
import { Labelled } from './StudioShell'

type Level = { key: string; name: string }
type Settings = { levels: Level[]; vertical_label: string; claim_approval: ClaimApproval; saved: boolean }
type PlaceRow = Place & { people: number }
type Overview = {
  settings: Settings
  industry: { id: string; label: string } | null
  preset: IndustryPreset
  places: PlaceRow[]
  verticals: Vertical[]
  labels: { data: Record<string, string>; claim_approval: Record<ClaimApproval, string> }
}
type Person = { id: string; name: string; role: string; role_label: string; active: boolean; phone: string | null; employee_code: string | null; place_id: string | null; manager_id: string | null; manager_name: string | null; verticals: string[] }

type TabId = 'places' | 'people' | 'verticals' | 'levels' | 'config'

/**
 * Admin → Organisation: how this account is organised. Levels (Zone → Region → Area → Branch…), the places in a tree,
 * business lines (verticals), where each person sits and who they report to, and the whole setup as one file.
 * Roles say how much of it each person covers (Roles & access).
 */
export function OrganisationPage() {
  const [params, setParams] = useSearchParams()
  const tab = (params.get('tab') as TabId) || 'places'
  const [data, setData] = useState<Overview | null>(null)
  const [people, setPeople] = useState<Person[] | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [attempt, setAttempt] = useState(0)
  const reload = () => setAttempt((a) => a + 1)

  useEffect(() => {
    const ctrl = new AbortController()
    Promise.all([papi<Overview>('/org', { signal: ctrl.signal }), papi<{ people: Person[] }>('/org/people', { signal: ctrl.signal })]).then(
      ([o, p]) => {
        setData(o)
        setPeople(p.people)
        setError(null)
      },
      (e) => !ctrl.signal.aborted && setError(e),
    )
    return () => ctrl.abort()
  }, [attempt])

  if (error && !data) return <Page><PlatformErrorNotice error={error} onRetry={reload} /></Page>
  if (!data || !people) return <Page><p role="status" className="flex items-center gap-2 text-sm text-ink-500"><Loader2 className="size-4 animate-spin" aria-hidden /> Loading…</p></Page>

  const vLabel = data.settings.vertical_label
  const unplaced = people.filter((p) => p.active && p.role !== 'org_admin' && !p.place_id).length
  return (
    <Page wide>
      <PageTitle title="Organisation" subtitle="Your zones, regions, branches and offices, your business lines, and who reports to whom. Roles decide how much of it each person sees." />
      {!data.settings.saved && <StartingPoint data={data} onApplied={reload} />}
      <SummaryLine parts={[`${data.places.filter((p) => p.active).length} places`, `${data.settings.levels.map((l) => l.name).join(' → ')}`, `${data.verticals.filter((v) => v.active).length} ${vLabel.toLowerCase()}s`, unplaced > 0 && `${unplaced} ${unplaced === 1 ? 'person has' : 'people have'} no place yet`]} />
      <Tabs<TabId>
        label="Organisation"
        value={tab}
        onChange={(t) => setParams(t === 'places' ? {} : { tab: t }, { replace: true })}
        tabs={[
          { id: 'places', label: 'Places', count: data.places.filter((p) => p.active).length },
          { id: 'people', label: 'People & reporting', count: people.filter((p) => p.active).length },
          { id: 'verticals', label: `${vLabel}s`, count: data.verticals.filter((v) => v.active).length },
          { id: 'levels', label: 'Levels & claim approval' },
          { id: 'config', label: 'Import & export' },
        ]}
      />
      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
        {tab === 'places' && <PlacesTab data={data} people={people} onChanged={reload} />}
        {tab === 'people' && <PeopleTab data={data} people={people} onChanged={reload} />}
        {tab === 'verticals' && <VerticalsTab data={data} onChanged={reload} />}
        {tab === 'levels' && <LevelsTab data={data} onChanged={reload} />}
        {tab === 'config' && <ConfigTab onChanged={reload} />}
      </div>
    </Page>
  )
}

/** Until the admin saves their own, the industry's structure is offered as a starting point. */
function StartingPoint({ data, onApplied }: { data: Overview; onApplied: () => void }) {
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const p = data.preset
  async function apply() {
    setBusy(true)
    try {
      const r = await papi<{ applied: { verticals: number; roles: number } }>('/org/preset', { method: 'POST' })
      toast.show(`Starting point saved: ${r.applied.verticals} ${data.settings.vertical_label.toLowerCase()}s and ${r.applied.roles} roles added. Change any of it.`)
      onApplied()
    } catch (e) {
      setError(e)
      setBusy(false)
    }
  }
  return (
    <Card className="mb-4 border-brand-100 bg-brand-50/60 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 text-sm">
          <p className="flex items-center gap-2 font-semibold text-ink-900"><Wand2 className="size-4 text-brand-700" aria-hidden /> Suggested for {data.industry?.label ?? 'most field teams'}</p>
          <p className="mt-1 text-ink-700">Levels: {p.settings.levels.map((l) => l.name).join(' → ')}. {p.settings.vertical_label}s: {p.verticals.join(', ')}.</p>
          <p className="text-ink-700">Roles: {p.roles.map((r) => `${r.name} (${data.labels.data[r.data].toLowerCase()})`).join('; ')}.</p>
          <p className="mt-1 text-xs text-ink-500">Every name is only a suggestion: rename, add or remove levels, verticals and roles to match how your company works.</p>
        </div>
        <Button disabled={busy} onClick={() => void apply()}>{busy && <Loader2 className="size-4 animate-spin" aria-hidden />} Use this starting point</Button>
      </div>
      {error ? <div className="mt-3"><PlatformErrorNotice error={error} /></div> : null}
    </Card>
  )
}

// ---------- Places ----------

function PlacesTab({ data, people, onChanged }: { data: Overview; people: Person[]; onChanged: () => void }) {
  const [editing, setEditing] = useState<{ place: PlaceRow | null; parent: string | null; level: string } | null>(null)
  const [uploading, setUploading] = useState(false)
  const [q, setQ] = useState('')
  const [showOff, setShowOff] = useState(false)
  const levels = data.settings.levels
  const levelName = (k: string) => levels.find((l) => l.key === k)?.name ?? k
  const children = useMemo(() => {
    const m = new Map<string | null, PlaceRow[]>()
    for (const p of data.places) if (showOff || p.active) m.set(p.parent_id, [...(m.get(p.parent_id) ?? []), p])
    return m
  }, [data.places, showOff])
  const managerName = (id: string | null) => (id ? people.find((p) => p.id === id)?.name : undefined)
  const match = (p: PlaceRow) => !q.trim() || `${p.name} ${p.code} ${p.address ?? ''}`.toLowerCase().includes(q.trim().toLowerCase())
  const nextLevel = (k: string) => levels[levels.findIndex((l) => l.key === k) + 1]

  const row = (p: PlaceRow, depth: number): ReactNode => {
    const kids = children.get(p.id) ?? []
    const below = nextLevel(p.level)
    return (
      <li key={p.id}>
        {(match(p) || q.trim() === '') && (
          <div className={`flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line py-2 pr-2 ${p.active ? '' : 'text-ink-500'}`} style={{ paddingLeft: `${0.75 + depth * 1.5}rem` }}>
            {depth > 0 && <ChevronRight className="size-3.5 text-ink-400" aria-hidden />}
            <span className="min-w-0 flex-1">
              <span className="font-medium text-ink-900">{p.name}</span>
              <span className="ml-2 rounded-full bg-canvas px-2 py-0.5 text-[11px] font-medium text-ink-500 ring-1 ring-inset ring-line">{levelName(p.level)}</span>
              <span className="ml-2 font-mono text-xs text-ink-500">{p.code}</span>
              {!p.active && <span className="ml-2 text-xs">· switched off</span>}
              <span className="block text-xs text-ink-500">
                {[p.address, p.lat != null && <span key="m" className="inline-flex items-center gap-0.5"><MapPin className="size-3" aria-hidden />on the map</span>, managerName(p.manager_id) && `Manager: ${managerName(p.manager_id)}`, `${p.people} ${p.people === 1 ? 'person' : 'people'}`].filter(Boolean).map((x, i) => <span key={i}>{i > 0 && ' · '}{x}</span>)}
              </span>
            </span>
            {below && p.active && <Button variant="ghost" className="!px-2 !py-1 text-xs" onClick={() => setEditing({ place: null, parent: p.id, level: below.key })}><Plus className="size-3.5" aria-hidden /> {below.name}</Button>}
            <Button variant="secondary" className="!px-2 !py-1" onClick={() => setEditing({ place: p, parent: p.parent_id, level: p.level })} aria-label={`Edit ${p.name}`}><Pencil className="size-3.5" aria-hidden /> Edit</Button>
          </div>
        )}
        {kids.length > 0 && <ul>{kids.map((k) => row(k, depth + 1))}</ul>}
      </li>
    )
  }
  const roots = children.get(null) ?? []
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <label className="relative min-w-56 flex-1">
          <span className="sr-only">Find a place</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-400" aria-hidden />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find by name, code or address" className={`${inputCls} !mt-0 pl-9`} />
        </label>
        <label className="flex items-center gap-2 text-sm text-ink-700"><input type="checkbox" checked={showOff} onChange={(e) => setShowOff(e.target.checked)} className="accent-brand-600" /> Show switched off</label>
        <Button variant="secondary" onClick={() => setUploading(true)}><Upload className="size-4" aria-hidden /> Upload places</Button>
        <Button onClick={() => setEditing({ place: null, parent: null, level: levels[0].key })}><Plus className="size-4" aria-hidden /> Add {levels[0].name.toLowerCase()}</Button>
      </div>
      {roots.length === 0 ? (
        <Card><EmptyState icon={Building2} title="No places yet">Add your {levels.map((l) => l.name.toLowerCase()).join(', ')} one by one, or upload them all from a sheet. Each place has a code your other sheets can refer to.</EmptyState></Card>
      ) : (
        <Card className="overflow-hidden"><ul aria-label="Places">{roots.map((r) => row(r, 0))}</ul></Card>
      )}
      {editing && <PlaceDialog data={data} people={people} place={editing.place} parent={editing.parent} level={editing.level} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); onChanged() }} />}
      {uploading && <BulkUpload kind="places" title="Upload places" what={levels.map((l) => l.name.toLowerCase() + 's').join(', ')} onClose={() => setUploading(false)} onDone={onChanged} />}
    </>
  )
}

function useIssues() {
  const [fields, setFields] = useState<Record<string, string>>({})
  const [form, setForm] = useState<unknown>(null)
  return {
    fields,
    form,
    clear: () => { setFields({}); setForm(null) },
    take: (e: unknown) => (e instanceof PlatformApiError && e.issues.some((i) => i.path) ? setFields(Object.fromEntries(e.issues.filter((i) => i.path).map((i) => [String(i.path), i.message]))) : setForm(e)),
  }
}

function PlaceDialog({ data, people, place, parent, level, onClose, onSaved }: { data: Overview; people: Person[]; place: PlaceRow | null; parent: string | null; level: string; onClose: () => void; onSaved: () => void }) {
  const uid = useId()
  const toast = useToast()
  const levels = data.settings.levels
  const [lv, setLv] = useState(level)
  const [name, setName] = useState(place?.name ?? '')
  const [code, setCode] = useState(place?.code ?? '')
  const [parentId, setParentId] = useState(parent ?? '')
  const [address, setAddress] = useState(place?.address ?? '')
  const [lat, setLat] = useState(place?.lat != null ? String(place.lat) : '')
  const [lng, setLng] = useState(place?.lng != null ? String(place.lng) : '')
  const [phone, setPhone] = useState(place?.phone ?? '')
  const [manager, setManager] = useState(place?.manager_id ?? '')
  const [active, setActive] = useState(place?.active ?? true)
  const [busy, setBusy] = useState(false)
  const [finding, setFinding] = useState<string | null>(null)
  const err = useIssues()
  const at = levels.findIndex((l) => l.key === lv)
  const parents = data.places.filter((p) => p.active && p.id !== place?.id && levels.findIndex((l) => l.key === p.level) < at && levels.findIndex((l) => l.key === p.level) >= 0)

  async function find() {
    if (!address.trim()) return setFinding('Type the address first.')
    setFinding('Looking it up on Mappls…')
    try {
      const hit = await geocodeAddress(address.trim())
      if (!hit) return setFinding('Mappls found no match; check the address, or type the latitude and longitude.')
      setLat(hit.location.lat.toFixed(6))
      setLng(hit.location.lng.toFixed(6))
      setFinding(`Found: ${hit.name}. Check it is the right place.`)
    } catch {
      setFinding('The address search is not available now; type the latitude and longitude instead.')
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    err.clear()
    setBusy(true)
    const body = { level: lv, name: name.trim(), code: code.trim(), parent_id: at === 0 ? null : parentId || null, address: address.trim() || null, lat: lat ? Number(lat) : null, lng: lng ? Number(lng) : null, phone: phone.trim() || null, manager_id: manager || null, ...(place ? { active } : {}) }
    try {
      if (place) await papi(`/org/places/${place.id}`, { method: 'PATCH', body })
      else await papi('/org/places', { body })
      toast.show(`${place ? 'Saved' : 'Added'} ${body.name}.`)
      onSaved()
    } catch (x) {
      err.take(x)
      setBusy(false)
    }
  }
  const f = `${uid}-form`
  return (
    <Dialog open onClose={onClose} title={place ? `Edit ${place.name}` : `Add a ${levels[at]?.name.toLowerCase() ?? 'place'}`} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" form={f} disabled={busy}>{busy && <Loader2 className="size-4 animate-spin" aria-hidden />} {place ? 'Save' : 'Add'}</Button></>}>
      <form id={f} onSubmit={submit} noValidate className="grid gap-4 sm:grid-cols-2">
        {err.form ? <div className="sm:col-span-2"><PlatformErrorNotice error={err.form} /></div> : null}
        <Labelled label="Level" htmlFor={`${uid}-l`} error={err.fields.level}>
          <select id={`${uid}-l`} value={lv} onChange={(e) => setLv(e.target.value)} className={inputCls}>{levels.map((l) => <option key={l.key} value={l.key}>{l.name}</option>)}</select>
        </Labelled>
        {at > 0 ? (
          <Labelled label="Under" htmlFor={`${uid}-p`} error={err.fields.parent_id} hint={parents.length ? undefined : `Add a ${levels[at - 1].name.toLowerCase()} first.`}>
            <select id={`${uid}-p`} value={parentId} onChange={(e) => setParentId(e.target.value)} className={inputCls} aria-invalid={!!err.fields.parent_id || undefined}>
              <option value="">Choose…</option>
              {parents.map((p) => <option key={p.id} value={p.id}>{p.name} ({levels.find((l) => l.key === p.level)?.name}, {p.code})</option>)}
            </select>
          </Labelled>
        ) : <div className="hidden sm:block" />}
        <Labelled label="Name" htmlFor={`${uid}-n`} error={err.fields.name}><input id={`${uid}-n`} value={name} onChange={(e) => setName(e.target.value)} className={inputCls} autoFocus aria-invalid={!!err.fields.name || undefined} /></Labelled>
        <Labelled label="Code" htmlFor={`${uid}-c`} error={err.fields.code} hint="Unique. Sheets and other systems use it."><input id={`${uid}-c`} value={code} onChange={(e) => setCode(e.target.value)} className={`${inputCls} font-mono`} autoCapitalize="characters" spellCheck={false} aria-invalid={!!err.fields.code || undefined} /></Labelled>
        <div className="sm:col-span-2">
          <Labelled label="Address" htmlFor={`${uid}-a`} error={err.fields.address}>
            <div className="flex gap-2"><input id={`${uid}-a`} value={address} onChange={(e) => setAddress(e.target.value)} className={inputCls} /><Button variant="secondary" className="mt-1 shrink-0" onClick={() => void find()}><MapPin className="size-4" aria-hidden /> Find on map</Button></div>
          </Labelled>
          {finding && <p role="status" className="mt-1 text-xs text-ink-500">{finding}</p>}
        </div>
        <Labelled label="Latitude" htmlFor={`${uid}-lat`} error={err.fields.lat}><input id={`${uid}-lat`} inputMode="decimal" value={lat} onChange={(e) => setLat(e.target.value)} className={inputCls} placeholder="12.9299" /></Labelled>
        <Labelled label="Longitude" htmlFor={`${uid}-lng`} error={err.fields.lng}><input id={`${uid}-lng`} inputMode="decimal" value={lng} onChange={(e) => setLng(e.target.value)} className={inputCls} placeholder="77.5826" /></Labelled>
        <Labelled label="Phone" htmlFor={`${uid}-ph`} error={err.fields.phone}><input id={`${uid}-ph`} type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} className={inputCls} /></Labelled>
        <Labelled label="Manager" htmlFor={`${uid}-m`} error={err.fields.manager_id}>
          <select id={`${uid}-m`} value={manager} onChange={(e) => setManager(e.target.value)} className={inputCls}><option value="">None</option>{people.filter((p) => p.active).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        </Labelled>
        {place && <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} className="accent-brand-600" /> In use <span className="text-xs text-ink-500">(switch off a place that closed; its history stays)</span></label>}
        {err.fields.active && <p className="text-xs font-medium text-status-overdue sm:col-span-2">{err.fields.active}</p>}
      </form>
    </Dialog>
  )
}

// ---------- People ----------

function PeopleTab({ data, people, onChanged }: { data: Overview; people: Person[]; onChanged: () => void }) {
  const [editing, setEditing] = useState<Person | null>(null)
  const [uploading, setUploading] = useState(false)
  const [q, setQ] = useState('')
  const placeName = (id: string | null) => (id ? data.places.find((p) => p.id === id)?.name ?? '—' : null)
  const vName = (id: string) => data.verticals.find((v) => v.id === id)?.name ?? id
  const shown = people.filter((p) => !q.trim() || `${p.name} ${p.employee_code ?? ''} ${p.role_label}`.toLowerCase().includes(q.trim().toLowerCase()))
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <label className="relative min-w-56 flex-1">
          <span className="sr-only">Find a person</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-400" aria-hidden />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find by name, employee code or role" className={`${inputCls} !mt-0 pl-9`} />
        </label>
        <Link to="/studio/users" className="text-sm font-medium text-brand-700 hover:underline">Sign-ins and roles are under Users</Link>
        <Button onClick={() => setUploading(true)}><Upload className="size-4" aria-hidden /> Upload people</Button>
      </div>
      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-canvas text-left text-xs font-semibold uppercase tracking-wide text-ink-500">
              <tr><th scope="col" className="px-4 py-2.5">Name</th><th scope="col" className="px-4 py-2.5">Employee code</th><th scope="col" className="px-4 py-2.5">Role</th><th scope="col" className="px-4 py-2.5">Place</th><th scope="col" className="px-4 py-2.5">Reports to</th><th scope="col" className="hidden px-4 py-2.5 lg:table-cell">{data.settings.vertical_label}s</th><th scope="col" className="px-4 py-2.5"><span className="sr-only">Actions</span></th></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {shown.map((p) => (
                <tr key={p.id} className={p.active ? '' : 'text-ink-500'}>
                  <td className="whitespace-nowrap px-4 py-2 font-medium">{p.name}{!p.active && <span className="ml-1 text-xs font-normal">(switched off)</span>}</td>
                  <td className="whitespace-nowrap px-4 py-2 font-mono text-xs">{p.employee_code ?? '—'}</td>
                  <td className="whitespace-nowrap px-4 py-2">{p.role_label}</td>
                  <td className="whitespace-nowrap px-4 py-2">{placeName(p.place_id) ?? (p.role === 'org_admin' ? '—' : <span className="font-medium text-amber-700">Not placed</span>)}</td>
                  <td className="whitespace-nowrap px-4 py-2">{p.manager_name ?? '—'}</td>
                  <td className="hidden px-4 py-2 lg:table-cell">{p.verticals.length ? p.verticals.map(vName).join(', ') : '—'}</td>
                  <td className="whitespace-nowrap px-4 py-2 text-right"><Button variant="secondary" className="!px-2.5 !py-1" onClick={() => setEditing(p)} aria-label={`Place ${p.name}`}><Pencil className="size-4" aria-hidden /> Edit</Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      {editing && <PersonDialog data={data} people={people} person={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); onChanged() }} />}
      {uploading && <BulkUpload kind="users" title="Upload people" what="people with their sign-in, role, place and manager" onClose={() => setUploading(false)} onDone={onChanged} />}
    </>
  )
}

function PersonDialog({ data, people, person, onClose, onSaved }: { data: Overview; people: Person[]; person: Person; onClose: () => void; onSaved: () => void }) {
  const uid = useId()
  const toast = useToast()
  const [place, setPlace] = useState(person.place_id ?? '')
  const [manager, setManager] = useState(person.manager_id ?? '')
  const [code, setCode] = useState(person.employee_code ?? '')
  const [verticals, setVerticals] = useState<string[]>(person.verticals)
  const [busy, setBusy] = useState(false)
  const err = useIssues()
  const levelName = (k: string) => data.settings.levels.find((l) => l.key === k)?.name ?? k
  async function submit(e: FormEvent) {
    e.preventDefault()
    err.clear()
    setBusy(true)
    try {
      const r = await papi<{ records_placed: number }>(`/org/people/${person.id}`, { method: 'PUT', body: { place_id: place || null, manager_id: manager || null, employee_code: code.trim() || null, verticals } })
      toast.show(`Saved ${person.name}.${r.records_placed ? ` ${r.records_placed} of their records now sit at their place.` : ''}`)
      onSaved()
    } catch (x) {
      err.take(x)
      setBusy(false)
    }
  }
  const f = `${uid}-form`
  return (
    <Dialog open onClose={onClose} title={`Where ${person.name} sits`} description="Their place and verticals decide what their role covers; their manager approves their claims first." footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" form={f} disabled={busy}>{busy && <Loader2 className="size-4 animate-spin" aria-hidden />} Save</Button></>}>
      <form id={f} onSubmit={submit} noValidate className="flex flex-col gap-4">
        {err.form ? <PlatformErrorNotice error={err.form} /> : null}
        <Labelled label="Place" htmlFor={`${uid}-p`} error={err.fields.place_id}>
          <select id={`${uid}-p`} value={place} onChange={(e) => setPlace(e.target.value)} className={inputCls}><option value="">Not placed</option>{data.places.filter((p) => p.active).map((p) => <option key={p.id} value={p.id}>{p.name} ({levelName(p.level)}, {p.code})</option>)}</select>
        </Labelled>
        <Labelled label="Reports to" htmlFor={`${uid}-m`} error={err.fields.manager_id}>
          <select id={`${uid}-m`} value={manager} onChange={(e) => setManager(e.target.value)} className={inputCls}><option value="">Nobody</option>{people.filter((p) => p.active && p.id !== person.id).map((p) => <option key={p.id} value={p.id}>{p.name} · {p.role_label}</option>)}</select>
        </Labelled>
        <Labelled label="Employee code" htmlFor={`${uid}-c`} error={err.fields.employee_code} hint="Your HR code. Uploads match people by it."><input id={`${uid}-c`} value={code} onChange={(e) => setCode(e.target.value)} className={`${inputCls} font-mono`} /></Labelled>
        {data.verticals.some((v) => v.active) && (
          <fieldset>
            <legend className="text-sm font-medium text-ink-900">{data.settings.vertical_label}s</legend>
            <div className="mt-1.5 flex flex-wrap gap-2">
              {data.verticals.filter((v) => v.active).map((v) => (
                <label key={v.id} className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-sm ${verticals.includes(v.id) ? 'border-brand-600 bg-brand-50' : 'border-line'}`}>
                  <input type="checkbox" checked={verticals.includes(v.id)} onChange={(e) => setVerticals((s) => (e.target.checked ? [...s, v.id] : s.filter((x) => x !== v.id)))} className="accent-brand-600" /> {v.name}
                </label>
              ))}
            </div>
            {err.fields.verticals && <p className="mt-1 text-xs font-medium text-status-overdue">{err.fields.verticals}</p>}
          </fieldset>
        )}
      </form>
    </Dialog>
  )
}

// ---------- Verticals ----------

function VerticalsTab({ data, onChanged }: { data: Overview; onChanged: () => void }) {
  const uid = useId()
  const toast = useToast()
  const [name, setName] = useState('')
  const [code, setCode] = useState('')
  const [error, setError] = useState<unknown>(null)
  const label = data.settings.vertical_label
  async function add(e: FormEvent) {
    e.preventDefault()
    setError(null)
    try {
      await papi('/org/verticals', { body: { name: name.trim(), code: code.trim() || name.trim().toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '') } })
      toast.show(`Added ${name.trim()}.`)
      setName('')
      setCode('')
      onChanged()
    } catch (x) {
      setError(x)
    }
  }
  async function toggle(v: Vertical) {
    try {
      await papi(`/org/verticals/${v.id}`, { method: 'PATCH', body: { active: !v.active } })
      onChanged()
    } catch (x) {
      setError(x)
    }
  }
  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_22rem]">
      <Card className="overflow-hidden">
        {data.verticals.length === 0 ? <EmptyState icon={Network} title={`No ${label.toLowerCase()}s`}>{label}s are business lines (for example Microfinance, Gold Loan). People belong to one or more; a {label.toLowerCase()} head sees only theirs. Leave this empty if you have none.</EmptyState> : (
          <ul className="divide-y divide-line">
            {data.verticals.map((v) => (
              <li key={v.id} className={`flex items-center gap-3 px-4 py-2.5 text-sm ${v.active ? '' : 'text-ink-500'}`}>
                <span className="flex-1 font-medium">{v.name} <span className="ml-1 font-mono text-xs text-ink-500">{v.code}</span></span>
                <Button variant="ghost" className="!px-2.5 !py-1" onClick={() => void toggle(v)}>{v.active ? 'Switch off' : 'Switch on'}</Button>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card className="p-4">
        <SectionHeader title={`Add a ${label.toLowerCase()}`} />
        <form onSubmit={add} className="flex flex-col gap-3">
          {error ? <PlatformErrorNotice error={error} /> : null}
          <Labelled label="Name" htmlFor={`${uid}-n`}><input id={`${uid}-n`} value={name} onChange={(e) => setName(e.target.value)} className={inputCls} /></Labelled>
          <Labelled label="Code" htmlFor={`${uid}-c`} hint="Optional; made from the name."><input id={`${uid}-c`} value={code} onChange={(e) => setCode(e.target.value)} className={`${inputCls} font-mono`} /></Labelled>
          <Button type="submit" disabled={name.trim().length < 2}><Plus className="size-4" aria-hidden /> Add</Button>
        </form>
      </Card>
    </div>
  )
}

// ---------- Levels and claim approval ----------

const keyFrom = (name: string, taken: Set<string>) => {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^(\d)/, 'l_$1').slice(0, 24) || 'level'
  let k = /^[a-z]/.test(base) ? base : `l_${base}`
  for (let i = 2; taken.has(k); i++) k = `${base}_${i}`
  return k
}

function LevelsTab({ data, onChanged }: { data: Overview; onChanged: () => void }) {
  const uid = useId()
  const toast = useToast()
  const [levels, setLevels] = useState<Level[]>(data.settings.levels)
  const [vLabel, setVLabel] = useState(data.settings.vertical_label)
  const [claims, setClaims] = useState<ClaimApproval>(data.settings.claim_approval)
  const [newName, setNewName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const used = new Set(data.places.map((p) => p.level))
  const move = (i: number, d: number) => setLevels((ls) => { const c = [...ls]; [c[i], c[i + d]] = [c[i + d], c[i]]; return c })
  async function save() {
    setBusy(true)
    setError(null)
    try {
      await papi('/org/settings', { method: 'PUT', body: { levels, vertical_label: vLabel.trim(), claim_approval: claims } })
      toast.show('Saved.')
      onChanged()
    } catch (x) {
      setError(x)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card className="p-5">
        <SectionHeader title="Levels" subtitle="From the top down. Rename any of them; a level that has places cannot be removed." />
        <ol className="flex flex-col gap-2">
          {levels.map((l, i) => (
            <li key={l.key} className="flex items-center gap-2">
              <span className="w-5 text-right text-xs tabular-nums text-ink-500">{i + 1}</span>
              <input aria-label={`Level ${i + 1} name`} value={l.name} onChange={(e) => setLevels((ls) => ls.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} className={`${inputCls} !mt-0`} />
              <Button variant="ghost" className="!px-1.5" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move ${l.name} up`}><ArrowUp className="size-4" aria-hidden /></Button>
              <Button variant="ghost" className="!px-1.5" disabled={i === levels.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${l.name} down`}><ArrowDown className="size-4" aria-hidden /></Button>
              <Button variant="ghost" className="!px-1.5" disabled={used.has(l.key) || levels.length === 1} title={used.has(l.key) ? 'Places use this level' : undefined} onClick={() => setLevels((ls) => ls.filter((_, j) => j !== i))} aria-label={`Remove ${l.name}`}><Trash2 className="size-4" aria-hidden /></Button>
            </li>
          ))}
        </ol>
        <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (newName.trim().length < 2) return; setLevels((ls) => [...ls, { key: keyFrom(newName, new Set(ls.map((x) => x.key))), name: newName.trim() }]); setNewName('') }}>
          <label htmlFor={`${uid}-new`} className="sr-only">New level</label>
          <input id={`${uid}-new`} value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Add a level, e.g. Office" className={`${inputCls} !mt-0`} />
          <Button type="submit" variant="secondary" disabled={levels.length >= 8}><Plus className="size-4" aria-hidden /> Add</Button>
        </form>
      </Card>
      <Card className="flex flex-col gap-4 p-5">
        <Labelled label="What you call a business line" htmlFor={`${uid}-v`} hint="Vertical, Business line, Product, Division, Channel…"><input id={`${uid}-v`} value={vLabel} onChange={(e) => setVLabel(e.target.value)} className={inputCls} /></Labelled>
        <fieldset>
          <legend className="text-sm font-medium text-ink-900">How claims are approved</legend>
          <div className="mt-1.5 flex flex-col gap-2">
            {CLAIM_APPROVALS.map((c) => (
              <label key={c} className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 text-sm ${claims === c ? 'border-brand-600 bg-brand-50' : 'border-line'}`}>
                <input type="radio" name={`${uid}-claims`} checked={claims === c} onChange={() => setClaims(c)} className="mt-0.5 accent-brand-600" />
                <span>{data.labels.claim_approval[c]}<span className="block text-xs text-ink-500">{c === 'manager' ? 'The reporting manager’s approval is final; finance only pays.' : 'Finance (anyone whose role can pay) checks every claim the manager approved.'} Someone with no reporting manager is approved by a claims approver who covers them.</span></span>
              </label>
            ))}
          </div>
        </fieldset>
        {error ? <PlatformErrorNotice error={error} /> : null}
        <div><Button disabled={busy} onClick={() => void save()}>{busy && <Loader2 className="size-4 animate-spin" aria-hidden />} Save</Button></div>
      </Card>
    </div>
  )
}

// ---------- The whole setup as one file ----------

type ConfigResult = { checked_only: boolean; applied: boolean; verticals: number; places: number; roles: number; problems: { where: string; message: string }[] }

function ConfigTab({ onChanged }: { onChanged: () => void }) {
  const uid = useId()
  const toast = useToast()
  const [file, setFile] = useState<{ name: string; json: unknown } | null>(null)
  const [result, setResult] = useState<ConfigResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  async function download() {
    try {
      const r = await papi<unknown>('/org/config')
      downloadText('organisation-config.json', JSON.stringify(r, null, 2), 'application/json')
    } catch (x) {
      setError(x)
    }
  }
  async function send(json: unknown, check: boolean) {
    setBusy(true)
    setError(null)
    try {
      const r = await papi<ConfigResult>(`/org/config${check ? '?check=true' : ''}`, { body: json })
      setResult(r)
      if (r.applied) {
        toast.show(`Applied: ${r.places} places, ${r.verticals} verticals, ${r.roles} roles.`)
        onChanged()
      }
    } catch (x) {
      setError(x)
    } finally {
      setBusy(false)
    }
  }
  async function choose(f: File) {
    setResult(null)
    try {
      const json = JSON.parse(await f.text()) as unknown
      setFile({ name: f.name, json })
      await send(json, true)
    } catch {
      setError(new PlatformApiError(422, { code: 'UNREADABLE_FILE', message: 'That file is not a configuration file (JSON).' }))
    }
  }
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card className="p-5">
        <SectionHeader title="Export" subtitle="Levels, the claim rule, verticals, places and roles with what they cover, as one file. People are not in it." />
        <Button variant="secondary" onClick={() => void download()}><Download className="size-4" aria-hidden /> Download configuration</Button>
        <p className="mt-3 text-xs text-ink-500">Use it to keep a copy, to prepare changes in a file, or to start another account from this one.</p>
      </Card>
      <Card className="p-5">
        <SectionHeader title="Apply a configuration file" subtitle="For implementation engineers setting up an account: it is checked first; nothing changes unless every part fits." />
        <label htmlFor={`${uid}-f`} className="sr-only">Configuration file</label>
        <input id={`${uid}-f`} type="file" accept=".json,application/json" className="block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-brand-50 file:px-3 file:py-1.5 file:font-medium file:text-brand-700" onChange={(e) => e.target.files?.[0] && void choose(e.target.files[0])} />
        {busy && <p role="status" className="mt-2 flex items-center gap-2 text-sm text-ink-500"><Loader2 className="size-4 animate-spin" aria-hidden /> Checking…</p>}
        {error ? <div className="mt-3"><PlatformErrorNotice error={error} /></div> : null}
        {result && (
          <div className="mt-3 text-sm" aria-live="polite">
            <p className="flex items-center gap-2 font-medium"><FileJson className="size-4" aria-hidden /> {file?.name}: {result.places} places, {result.verticals} verticals, {result.roles} roles</p>
            {result.problems.length > 0 ? (
              <ul className="mt-2 flex flex-col gap-1 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-900">{result.problems.map((p, i) => <li key={i}><span className="font-semibold">{p.where}:</span> {p.message}</li>)}</ul>
            ) : result.applied ? <p className="mt-2 text-green-800">Applied.</p> : (
              <div className="mt-2 flex items-center gap-3"><span className="text-green-800">Everything fits.</span><Button disabled={busy} onClick={() => void send(file!.json, false)}><Upload className="size-4" aria-hidden /> Apply it</Button></div>
            )}
          </div>
        )}
      </Card>
    </div>
  )
}

