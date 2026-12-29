import { Flame, Loader2, MapPinned, Plus, RotateCcw, Save, Store, Trophy, X } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { GRADE_LABEL, GRADES, RADII, type Lens, type LocationSettings, type Measure, type PlaceCheck, type RankPart, type Signal } from '../../../shared/location.ts'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { useToast } from '../../components/ui/useToast'
import { papi } from '../../services/platform/api'
import { Page, PageTitle } from '../records/PlatformNotice'
import { distance, loadLenses } from '../location/locationApi'

type FieldOpt = { api_name: string; label: string; datatype: string; values: { value: string; label: string }[] }
type ObjOpt = { object: string; label: string; plural_label: string; fields: FieldOpt[] }
type Loaded = { settings: LocationSettings; customised: boolean; industry: { id: string; label: string } | null; effective: Lens[]; objects: ObjOpt[] }

const isNum = (f?: FieldOpt) => !!f && ['number', 'currency', 'percent', 'score'].includes(f.datatype)
const isPick = (f?: FieldOpt) => !!f && ['picklist', 'multi_picklist'].includes(f.datatype)
const WEIGHT = { 1: 'Counts a little', 2: 'Counts', 3: 'Counts a lot' } as const
const slug = (s: string, taken: string[]) => {
  const b = s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 34) || 'measure'
  let x = b
  for (let i = 2; taken.includes(x); i++) x = `${b}_${i}`
  return x
}

/**
 * Admin → Maps & areas: what each record type's heatmap can show, how its records are ranked (A best … E worst),
 * and which places nearby make an area better or worse. The industry module brings a starting set; every account
 * changes it to fit how it judges its own customers and areas.
 */
export function MapsAreasPage() {
  const toast = useToast()
  const [data, setData] = useState<Loaded | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [draft, setDraft] = useState<LocationSettings | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  const load = () =>
    papi<Loaded>('/location/settings')
      .then((d) => { setData(d); setDraft({ ...d.settings, lenses: d.effective }) })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : 'Could not load.'))
  useEffect(() => { void load() }, [])

  if (error) return <Page><p role="alert" className="text-status-overdue">{error}</p></Page>
  if (!data || !draft) return <Page><p role="status" className="flex items-center gap-2 text-ink-500"><Loader2 className="size-4 animate-spin" aria-hidden /> Loading…</p></Page>

  const setLens = (object: string, patch: Partial<Lens>) => setDraft({ ...draft, lenses: draft.lenses.map((l) => (l.object === object ? { ...l, ...patch } : l)) })
  const dirty = JSON.stringify(draft) !== JSON.stringify({ ...data.settings, lenses: data.effective })

  const save = async () => {
    setBusy(true)
    setProblem(null)
    try {
      await papi('/location/settings', { method: 'PUT', body: draft })
      await loadLenses(true)
      toast.show('Saved. Every map uses it now.')
      await load()
    } catch (e) {
      setProblem(e instanceof Error ? e.message : 'Could not save.')
    } finally {
      setBusy(false)
    }
  }
  const reset = async () => {
    setBusy(true)
    try {
      await papi('/location/settings', { method: 'DELETE' })
      await loadLenses(true)
      toast.show(`Back to the ${data.industry?.label ?? 'standard'} settings.`)
      await load()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Page wide>
      <PageTitle
        icon={<MapPinned className="size-6 text-brand-700" aria-hidden />}
        title="Maps & areas"
        subtitle={`What every map's heatmap shows, how each record is ranked, and how an area is judged, on the web and on phones. ${data.customised ? 'Your own settings.' : `The ${data.industry?.label ?? 'standard'} settings; change anything to fit how you work.`}`}
        actions={
          <span className="flex gap-2">
            {data.customised && <Button variant="secondary" disabled={busy} onClick={() => void reset()}><RotateCcw className="size-4" aria-hidden /> Back to {data.industry ? 'industry' : 'standard'} settings</Button>}
            <Button disabled={!dirty || busy} onClick={() => void save()}>{busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Save className="size-4" aria-hidden />} Save</Button>
          </span>
        }
      />
      {problem && <p role="alert" className="mb-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-status-overdue">{problem}</p>}

      <Card className="mb-4 p-4">
        <h2 className="font-semibold">How far around an area to look</h2>
        <p className="text-sm text-ink-500">The starting circle when someone checks an area. They can change it each time.</p>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {RADII.map((r) => (
            <button key={r} type="button" aria-pressed={draft.radius_m === r} onClick={() => setDraft({ ...draft, radius_m: r })} className={`rounded-full px-3 py-1 text-sm font-medium ring-1 ${draft.radius_m === r ? 'bg-brand-tint text-brand-700 ring-1 ring-inset ring-brand-600/40' : 'ring-line hover:bg-canvas'}`}>{distance(r)}</button>
          ))}
        </div>
      </Card>

      {data.objects.length === 0 && <Card className="p-4 text-sm text-ink-500">None of your record types has a location field yet. Add a “Location on the map” question to a form first.</Card>}
      <div className="space-y-4">
        {draft.lenses.map((l) => {
          const o = data.objects.find((x) => x.object === l.object)
          return o ? <LensCard key={l.object} lens={l} obj={o} onChange={(p) => setLens(l.object, p)} /> : null
        })}
        <PlacesCard places={draft.places} onChange={(places) => setDraft({ ...draft, places })} />
      </div>
    </Page>
  )
}

function LensCard({ lens, obj, onChange }: { lens: Lens; obj: ObjOpt; onChange: (p: Partial<Lens>) => void }) {
  const field = (api: string) => obj.fields.find((f) => f.api_name === api)
  const firstNum = obj.fields.find(isNum)
  const firstPick = obj.fields.find(isPick)
  const setHeat = (i: number, m: Measure) => onChange({ heat: lens.heat.map((x, j) => (j === i ? m : x)) })
  const setRank = (i: number, p: RankPart) => onChange({ rank: lens.rank.map((x, j) => (j === i ? p : x)) })
  return (
    <Card className="p-4">
      <h2 className="text-lg font-semibold">{obj.plural_label}</h2>
      <div className="mt-3 grid gap-5 lg:grid-cols-2">
        <section aria-label={`${obj.plural_label} heatmaps`}>
          <h3 className="flex items-center gap-1.5 text-sm font-semibold"><Flame className="size-4 text-red-600" aria-hidden /> Heatmaps people can pick</h3>
          <ul className="mt-2 space-y-2">
            {lens.heat.map((m, i) => (
              <li key={m.id} className="rounded-lg border border-line p-2.5">
                <div className="flex items-center gap-2">
                  <input aria-label="Heatmap name" value={m.label} onChange={(e) => setHeat(i, { ...m, label: e.target.value })} className="min-w-0 flex-1 rounded-md border border-line px-2 py-1 text-sm" />
                  {m.signal.kind !== 'count' && <button type="button" onClick={() => onChange({ heat: lens.heat.filter((_, j) => j !== i) })} className="rounded p-1 text-ink-500 hover:bg-red-50 hover:text-status-overdue" aria-label={`Remove ${m.label}`}><X className="size-4" aria-hidden /></button>}
                </div>
                {m.signal.kind === 'count' ? (
                  <p className="mt-1 text-xs text-ink-500">Where they are: every one counts the same.</p>
                ) : (
                  <SignalEditor signal={m.signal} obj={obj} onChange={(signal) => setHeat(i, { ...m, signal })} />
                )}
              </li>
            ))}
          </ul>
          {(firstNum || firstPick) && lens.heat.length < 8 && (
            <div className="mt-2 flex flex-wrap gap-3 text-sm">
              {firstNum && <button type="button" className="inline-flex items-center gap-1 font-medium text-brand-700 hover:underline" onClick={() => onChange({ heat: [...lens.heat, { id: slug(`total_${firstNum.label}`, lens.heat.map((x) => x.id)), label: `Total ${firstNum.label.toLowerCase()}`, signal: { kind: 'sum', field: firstNum.api_name } }] })}><Plus className="size-3.5" aria-hidden /> A total</button>}
              {firstPick && <button type="button" className="inline-flex items-center gap-1 font-medium text-brand-700 hover:underline" onClick={() => onChange({ heat: [...lens.heat, { id: slug(firstPick.values[0]?.label ?? 'which', lens.heat.map((x) => x.id)), label: `${firstPick.label}: ${firstPick.values[0]?.label ?? ''}`.slice(0, 60), signal: { kind: 'match', field: firstPick.api_name, values: firstPick.values.slice(0, 1).map((v) => v.value) } }] })}><Plus className="size-3.5" aria-hidden /> Only some of them</button>}
            </div>
          )}
        </section>

        <section aria-label={`How ${obj.plural_label.toLowerCase()} are ranked`}>
          <h3 className="flex items-center gap-1.5 text-sm font-semibold"><Trophy className="size-4 text-amber-600" aria-hidden /> How each one is ranked</h3>
          <p className="mt-0.5 text-xs text-ink-500">Ranks run {GRADES.map((g) => `${g} ${GRADE_LABEL[g].toLowerCase()}`).join(', ')}. A number counts by where it stands among the others, so no limits have to be guessed.</p>
          {lens.rank.length === 0 && <p className="mt-2 text-sm text-ink-500">Not ranked. An area check still counts them.</p>}
          <ul className="mt-2 space-y-2">
            {lens.rank.map((p, i) => {
              const f = field(p.field)
              return (
                <li key={i} className="rounded-lg border border-line p-2.5 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <select aria-label="Field" value={p.field} onChange={(e) => {
                      const nf = field(e.target.value)!
                      setRank(i, isNum(nf) ? { kind: 'number', field: nf.api_name, worse: 'high', weight: p.weight } : { kind: 'match', field: nf.api_name, values: nf.values.slice(0, 1).map((v) => v.value), weight: p.weight })
                    }} className="rounded-md border border-line px-2 py-1">
                      {obj.fields.map((x) => <option key={x.api_name} value={x.api_name}>{x.label}</option>)}
                    </select>
                    {p.kind === 'number' && (
                      <select aria-label="Which way is worse" value={p.worse} onChange={(e) => setRank(i, { ...p, worse: e.target.value as 'high' | 'low' })} className="rounded-md border border-line px-2 py-1">
                        <option value="high">higher is worse</option>
                        <option value="low">lower is worse</option>
                      </select>
                    )}
                    <select aria-label="How much it counts" value={p.weight} onChange={(e) => setRank(i, { ...p, weight: Number(e.target.value) })} className="rounded-md border border-line px-2 py-1">
                      {([1, 2, 3] as const).map((w) => <option key={w} value={w}>{WEIGHT[w]}</option>)}
                    </select>
                    <button type="button" onClick={() => onChange({ rank: lens.rank.filter((_, j) => j !== i) })} className="ml-auto rounded p-1 text-ink-500 hover:bg-red-50 hover:text-status-overdue" aria-label="Remove this part"><X className="size-4" aria-hidden /></button>
                  </div>
                  {p.kind === 'match' && f && <Values field={f} values={p.values} lead="Bad when it is" onChange={(values) => setRank(i, { ...p, values })} />}
                </li>
              )
            })}
          </ul>
          {obj.fields.length > 0 && lens.rank.length < 6 && (
            <button type="button" className="mt-2 inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline" onClick={() => {
              const f = firstPick ?? firstNum!
              onChange({ rank: [...lens.rank, isNum(f) ? { kind: 'number', field: f.api_name, worse: 'high', weight: 2 } : { kind: 'match', field: f.api_name, values: f.values.slice(0, 1).map((v) => v.value), weight: 2 }] })
            }}><Plus className="size-3.5" aria-hidden /> Add what makes one worse</button>
          )}
          {obj.fields.length === 0 && <p className="mt-2 text-xs text-ink-500">{obj.plural_label} have no numbers or choices to rank by.</p>}
        </section>
      </div>
    </Card>
  )
}

function SignalEditor({ signal, obj, onChange }: { signal: Exclude<Signal, { kind: 'count' }>; obj: ObjOpt; onChange: (s: Signal) => void }) {
  const nums = obj.fields.filter(isNum)
  const picks = obj.fields.filter(isPick)
  const f = obj.fields.find((x) => x.api_name === signal.field)
  return (
    <div className="mt-1.5 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="What it shows" value={signal.kind} onChange={(e) => {
          if (e.target.value === 'sum' && nums[0]) onChange({ kind: 'sum', field: nums[0].api_name })
          if (e.target.value === 'match' && picks[0]) onChange({ kind: 'match', field: picks[0].api_name, values: picks[0].values.slice(0, 1).map((v) => v.value) })
        }} className="rounded-md border border-line px-2 py-1">
          {nums.length > 0 && <option value="sum">Total of</option>}
          {picks.length > 0 && <option value="match">Only those whose</option>}
        </select>
        <select aria-label="Field" value={signal.field} onChange={(e) => {
          const nf = obj.fields.find((x) => x.api_name === e.target.value)!
          onChange(signal.kind === 'sum' ? { kind: 'sum', field: nf.api_name } : { kind: 'match', field: nf.api_name, values: nf.values.slice(0, 1).map((v) => v.value) })
        }} className="rounded-md border border-line px-2 py-1">
          {(signal.kind === 'sum' ? nums : picks).map((x) => <option key={x.api_name} value={x.api_name}>{x.label}</option>)}
        </select>
      </div>
      {signal.kind === 'match' && f && <Values field={f} values={signal.values} lead="is" onChange={(values) => onChange({ ...signal, values })} />}
    </div>
  )
}

function Values({ field, values, lead, onChange }: { field: FieldOpt; values: string[]; lead: string; onChange: (v: string[]) => void }) {
  const uid = useId()
  return (
    <fieldset className="mt-1.5">
      <legend className="text-xs text-ink-500">{lead}</legend>
      <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
        {field.values.map((v) => (
          <label key={v.value} htmlFor={`${uid}-${v.value}`} className="inline-flex items-center gap-1.5 text-sm">
            <input id={`${uid}-${v.value}`} type="checkbox" className="accent-brand-600" checked={values.includes(v.value)} onChange={(e) => {
              const next = e.target.checked ? [...values, v.value] : values.filter((x) => x !== v.value)
              if (next.length) onChange(next)
            }} />
            {v.label}
          </label>
        ))}
      </div>
    </fieldset>
  )
}

function PlacesCard({ places, onChange }: { places: PlaceCheck[]; onChange: (p: PlaceCheck[]) => void }) {
  const set = (i: number, p: PlaceCheck) => onChange(places.map((x, j) => (j === i ? p : x)))
  return (
    <Card className="p-4">
      <h2 className="flex items-center gap-1.5 text-lg font-semibold"><Store className="size-5 text-brand-700" aria-hidden /> Places nearby that make an area better or worse</h2>
      <p className="text-sm text-ink-500">Each one is a search on Mappls World around the area checked. Places that help (markets, schools) raise the score; competitors lower it.</p>
      <ul className="mt-3 space-y-2">
        {places.map((p, i) => (
          <li key={i} className="flex flex-wrap items-center gap-2">
            <input aria-label="Name" value={p.label} onChange={(e) => set(i, { ...p, label: e.target.value })} className="w-48 rounded-md border border-line px-2 py-1 text-sm" />
            <span className="text-xs text-ink-500">search for</span>
            <input aria-label="Search for" value={p.q} onChange={(e) => set(i, { ...p, q: e.target.value })} className="w-40 rounded-md border border-line px-2 py-1 text-sm" />
            <select aria-label="Effect" value={p.effect} onChange={(e) => set(i, { ...p, effect: e.target.value as 'good' | 'bad' })} className="rounded-md border border-line px-2 py-1 text-sm">
              <option value="good">helps</option>
              <option value="bad">competes</option>
            </select>
            <button type="button" onClick={() => onChange(places.filter((_, j) => j !== i))} className="rounded p-1 text-ink-500 hover:bg-red-50 hover:text-status-overdue" aria-label={`Remove ${p.label}`}><X className="size-4" aria-hidden /></button>
          </li>
        ))}
      </ul>
      {places.length < 8 && <button type="button" className="mt-2 inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline" onClick={() => onChange([...places, { q: 'market', label: 'Markets', effect: 'good' }])}><Plus className="size-3.5" aria-hidden /> Add a kind of place</button>}
    </Card>
  )
}
