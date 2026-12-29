import { Layers, Loader2, Plus, Save, Trash2 } from 'lucide-react'
import { useEffect, useId, useState, type ReactNode } from 'react'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { SectionHeader } from '../../components/ui/SectionHeader'
import { useToast } from '../../components/ui/useToast'
import { inputCls } from '../sourcing/formStyles'
import { Toggle } from '../studio/StudioShell'
import { Page, PageTitle, PlatformErrorNotice } from '../records/PlatformNotice'
import { papi } from '../../services/platform/api'
import type { PolicyView } from '../../services/people/peopleApi'
import { CLAIM_KIND_LABEL, describeRule, VEHICLE_LABEL, VEHICLES, type IncentiveRule, type PayGrade, type PayPolicy } from '../../../shared/people'

const LIMIT_KINDS = ['food', 'lodging', 'fuel', 'phone', 'other'] as const

function Money({ id, label, value, onChange, hint, disabled, blank = false, empty = 'No limit' }: { id: string; label: ReactNode; value: number | undefined; onChange: (v: number | undefined) => void; hint?: string; disabled: boolean; blank?: boolean; empty?: string }) {
  return (
    <label htmlFor={id} className="text-sm font-medium">
      {label}
      <input
        id={id}
        inputMode="decimal"
        disabled={disabled}
        value={value ?? ''}
        placeholder={blank ? empty : undefined}
        onChange={(e) => {
          const t = e.target.value.replace(/[^\d.]/g, '')
          onChange(t === '' ? (blank ? undefined : 0) : Number(t))
        }}
        className={inputCls}
      />
      {hint && <span className="mt-1 block text-xs font-normal text-ink-500">{hint}</span>}
    </label>
  )
}

/** Travel rates, allowances, limits and incentive rules. HR and org admins change them; everyone else reads them. */
export function PayPolicyPage() {
  const uid = useId()
  const [data, setData] = useState<PolicyView | null>(null)
  const [p, setP] = useState<PayPolicy | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const toast = useToast()
  useEffect(() => {
    papi<PolicyView>('/people/policy').then((r) => { setData(r); setP(r.policy) }, setError)
  }, [])

  const ro = !data?.can_edit
  const changed = !!data && !!p && JSON.stringify(p) !== JSON.stringify(data.policy)
  const save = async () => {
    if (!p) return
    setBusy(true)
    setError(null)
    try {
      const r = await papi<{ policy: PayPolicy }>('/people/policy', { method: 'PUT', body: { policy: p } })
      setData((d) => (d ? { ...d, policy: r.policy } : d))
      setP(r.policy)
      toast.show('Saved. New claims and this month’s incentives use it now.')
    } catch (e) {
      setError(e)
    } finally {
      setBusy(false)
    }
  }
  const setRule = (k: number, r: IncentiveRule | null) => p && setP({ ...p, incentives: { rules: r ? p.incentives.rules.map((x, i) => (i === k ? r : x)) : p.incentives.rules.filter((_, i) => i !== k) } })
  const firstWork = data?.work[0]
  const setGrade = (k: number, g: PayGrade | null) => {
    if (!p) return
    const gone = g ? null : p.grades[k].id
    setP({
      ...p,
      grades: g ? p.grades.map((x, i) => (i === k ? g : x)) : p.grades.filter((_, i) => i !== k),
      // Removing a grade takes its people back to the standard rates and it off any incentive.
      grade_of: gone ? Object.fromEntries(Object.entries(p.grade_of).filter(([, v]) => v !== gone)) : p.grade_of,
      incentives: gone ? { rules: p.incentives.rules.map((r) => (r.grades?.includes(gone) ? { ...r, grades: r.grades.filter((x) => x !== gone) } : r)) } : p.incentives,
    })
  }
  const addGrade = () => {
    if (!p) return
    const n = p.grades.length + 1
    let id = `grade-${n}`
    while (p.grades.some((g) => g.id === id)) id += 'x'
    setP({ ...p, grades: [...p.grades, { id, name: ['Executive', 'Senior executive', 'Team lead', 'Manager'][n - 1] ?? `Grade ${n}` }] })
  }
  const view = data && p ? { ...data, grades: p.grades.map((g) => ({ id: g.id, name: g.name })) } : null

  return (
    <Page>
      <PageTitle
        title="Pay rules"
        subtitle={ro ? 'The rates and rules your organisation uses. HR and org admins change them.' : 'Travel rates, allowances, claim limits and incentives. Changes apply at once; paid claims stay as they were.'}
        actions={!ro && <Button onClick={() => void save()} disabled={!changed || busy}>{busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Save className="size-4" aria-hidden />} Save</Button>}
      />
      {error ? <div className="mb-4"><PlatformErrorNotice error={error} /></div> : null}
      {!p || !data ? !error && <p role="status" className="flex items-center gap-2 text-sm text-ink-500"><Loader2 className="size-4 animate-spin" aria-hidden /> Loading…</p> : (
        <div className="space-y-4">
          <Card className="p-5">
            <SectionHeader title="Work day" />
            <Toggle id={`${uid}-loc`} checked={p.require_location} onChange={(v) => !ro && setP({ ...p, require_location: v })} label="Starting a day needs the device’s location" hint="Recommended: travel is worked out from it. Turn off for teams who only need attendance." />
          </Card>
          <Card className="p-5">
            <SectionHeader title="Travel" subtitle="Paid by the km on the distance along the road (Mappls World), or the GPS distance when the road one is not available." />
            <div className="grid gap-3 sm:grid-cols-3">
              {VEHICLES.map((v) => (
                <Money key={v} id={`${uid}-r-${v}`} disabled={ro} label={`${VEHICLE_LABEL[v]} (₹ a km)`} value={p.travel.rate_per_km[v]} onChange={(n) => setP({ ...p, travel: { ...p.travel, rate_per_km: { ...p.travel.rate_per_km, [v]: n ?? 0 } } })} hint={v === 'public_transport' ? '0: people claim their tickets instead' : undefined} />
              ))}
              <Money id={`${uid}-maxkm`} disabled={ro} label="Daily km to flag above" value={p.travel.max_km_per_day} onChange={(n) => setP({ ...p, travel: { ...p.travel, max_km_per_day: Math.max(1, n ?? 1) } })} hint="Claims over it are marked for the approver." />
            </div>
          </Card>
          <Card className="p-5">
            <SectionHeader title="Daily allowance" subtitle="Drafted for each day on duty long enough. 0 turns it off." />
            <div className="grid gap-3 sm:grid-cols-3">
              <Money id={`${uid}-da`} disabled={ro} label="Amount (₹ a day)" value={p.daily_allowance.amount} onChange={(n) => setP({ ...p, daily_allowance: { ...p.daily_allowance, amount: n ?? 0 } })} />
              <Money id={`${uid}-dah`} disabled={ro} label="After this many hours" value={p.daily_allowance.min_hours} onChange={(n) => setP({ ...p, daily_allowance: { ...p.daily_allowance, min_hours: Math.min(24, n ?? 0) } })} />
            </div>
          </Card>
          <Card className="p-5">
            <SectionHeader title="Claim limits" subtitle="The most per claim. Leave empty for no limit." />
            <div className="grid gap-3 sm:grid-cols-3">
              {LIMIT_KINDS.map((k) => <Money key={k} id={`${uid}-l-${k}`} disabled={ro} blank label={`${CLAIM_KIND_LABEL[k]} (₹)`} value={p.limits[k]} onChange={(n) => setP({ ...p, limits: { ...p.limits, [k]: n } })} />)}
              <Money id={`${uid}-rcpt`} disabled={ro} label="Receipt photo needed above (₹)" value={p.receipt_above} onChange={(n) => setP({ ...p, receipt_above: n ?? 0 })} />
            </div>
          </Card>
          <Card className="p-5">
            <SectionHeader
              title="Grades"
              subtitle={ro ? (data.mine ? `You are in the ${data.mine.name} grade.` : 'You follow the standard rates above.') : 'Levels of the team that are paid differently. Leave a box empty to follow the standard rate above.'}
              action={!ro && p.grades.length < 10 && <Button variant="secondary" onClick={addGrade}><Layers className="size-4" aria-hidden /> Add a grade</Button>}
            />
            {p.grades.length === 0 && <p className="text-sm text-ink-500">No grades: everyone follows the standard rates.</p>}
            <ul className="space-y-3">
              {p.grades.map((g, k) => <GradeRow key={g.id} grade={g} ro={ro} onChange={(x) => setGrade(k, x)} base={p} />)}
            </ul>
            {!ro && p.grades.length > 0 && data.people.length > 0 && (
              <div className="mt-4">
                <h3 className="!font-sans text-sm font-semibold">Who is in which grade</h3>
                <ul className="mt-2 grid gap-2 sm:grid-cols-2">
                  {data.people.map((u) => (
                    <li key={u.id} className="flex items-center justify-between gap-2 rounded-lg border border-line px-3 py-2 text-sm">
                      <span className="min-w-0 truncate">{u.name}</span>
                      <select aria-label={`Grade, ${u.name}`} value={p.grade_of[u.id] ?? ''} onChange={(e) => {
                        const go = { ...p.grade_of }
                        if (e.target.value) go[u.id] = e.target.value
                        else delete go[u.id]
                        setP({ ...p, grade_of: go })
                      }} className="rounded-lg border border-line bg-surface px-2 py-1 text-sm">
                        <option value="">Standard</option>
                        {p.grades.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                      </select>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </Card>
          <Card className="p-5">
            <SectionHeader
              title="Incentives"
              subtitle="Earned from work finished in the month, for people on the field team. Rules add up."
              action={!ro && firstWork && p.incentives.rules.length < 20 && (
                <Button variant="secondary" onClick={() => setP({ ...p, incentives: { rules: [...p.incentives.rules, { kind: 'per_item', object: firstWork.object, amount: 50 }] } })}><Plus className="size-4" aria-hidden /> Add a rule</Button>
              )}
            />
            {!firstWork && <p className="text-sm text-ink-500">Install a module with field work first: incentives count its finished work.</p>}
            {p.incentives.rules.length === 0 && firstWork && <p className="text-sm text-ink-500">No incentives yet.</p>}
            <ul className="space-y-3">
              {p.incentives.rules.map((r, k) => <RuleRow key={k} k={k} rule={r} data={view!} ro={ro} onChange={(x) => setRule(k, x)} />)}
            </ul>
          </Card>
        </div>
      )}
    </Page>
  )
}

function RuleRow({ k, rule: r, data, ro, onChange }: { k: number; rule: IncentiveRule; data: PolicyView; ro: boolean; onChange: (r: IncentiveRule | null) => void }) {
  const uid = useId()
  const work = data.work
  const obj = r.object ? work.find((w) => w.object === r.object) : null
  const sel = 'mt-1 rounded-lg border border-line bg-surface px-2 py-1.5 text-sm'
  const switchKind = (kind: IncentiveRule['kind']) => {
    const o = r.object ?? work[0].object
    const scope = { when: null, grades: r.grades }
    if (kind === 'per_item') onChange({ kind, object: o, amount: 50, ...scope })
    else if (kind === 'levels') onChange({ kind, object: o, levels: [{ from: 1, amount: 40 }, { from: 30, amount: 60 }, { from: 50, amount: 80 }], ...scope })
    else if (kind === 'share_of_field') {
      const w = work.find((x) => x.numbers.length) ?? work[0]
      onChange({ kind, object: w.object, field: w.numbers[0]?.api_name ?? '', percent: 1, ...scope })
    } else onChange({ kind, object: null, count: 20, bonus: 1000, ...scope })
  }
  const num = (v: string) => Number(v.replace(/[^\d.]/g, '') || '0')
  return (
    <li className="rounded-xl border border-line p-3">
      <p className="text-sm font-medium">{describeRule(r, data)}</p>
      {!ro && (
        <div className="mt-2 flex flex-wrap items-end gap-3 text-sm">
          <label htmlFor={`${uid}-k`}>Rule
            <select id={`${uid}-k`} value={r.kind} onChange={(e) => switchKind(e.target.value as IncentiveRule['kind'])} className={`${sel} block`}>
              <option value="per_item">An amount for each finished one</option>
              <option value="share_of_field" disabled={!work.some((w) => w.numbers.length)}>A share of a number on each</option>
              <option value="target">A bonus for reaching a number</option>
              <option value="levels">Levels: more for each as the count rises</option>
            </select>
          </label>
          <label htmlFor={`${uid}-o`}>Work
            <select id={`${uid}-o`} value={r.object ?? ''} onChange={(e) => {
              const o = e.target.value || null
              if (r.kind === 'target' || r.kind === 'levels') onChange({ ...r, object: o, when: o ? r.when : null })
              else if (o && r.kind === 'share_of_field') onChange({ ...r, object: o, field: work.find((w) => w.object === o)?.numbers[0]?.api_name ?? '' })
              else if (o) onChange({ ...r, object: o })
            }} className={`${sel} block`}>
              {(r.kind === 'target' || r.kind === 'levels') && <option value="">Any work</option>}
              {work.filter((w) => r.kind !== 'share_of_field' || w.numbers.length).map((w) => <option key={w.object} value={w.object}>{w.label}</option>)}
            </select>
          </label>
          {r.kind === 'per_item' && <label htmlFor={`${uid}-a`}>₹ each<input id={`${uid}-a`} inputMode="decimal" value={r.amount} onChange={(e) => onChange({ ...r, amount: num(e.target.value) })} className={`${sel} block w-28`} /></label>}
          {r.kind === 'share_of_field' && (
            <>
              <label htmlFor={`${uid}-f`}>Of
                <select id={`${uid}-f`} value={r.field} onChange={(e) => onChange({ ...r, field: e.target.value })} className={`${sel} block`}>
                  {obj?.numbers.map((f) => <option key={f.api_name} value={f.api_name}>{f.label}</option>)}
                </select>
              </label>
              <label htmlFor={`${uid}-p`}>%<input id={`${uid}-p`} inputMode="decimal" value={r.percent} onChange={(e) => onChange({ ...r, percent: Math.min(100, num(e.target.value)) })} className={`${sel} block w-20`} /></label>
            </>
          )}
          {r.kind === 'target' && (
            <>
              <label htmlFor={`${uid}-c`}>Finished in the month<input id={`${uid}-c`} inputMode="numeric" value={r.count} onChange={(e) => onChange({ ...r, count: Math.max(1, Math.round(num(e.target.value))) })} className={`${sel} block w-24`} /></label>
              <label htmlFor={`${uid}-b`}>Bonus ₹<input id={`${uid}-b`} inputMode="decimal" value={r.bonus} onChange={(e) => onChange({ ...r, bonus: num(e.target.value) })} className={`${sel} block w-28`} /></label>
            </>
          )}
          {r.kind === 'levels' && (
            <fieldset className="flex flex-wrap items-end gap-2">
              <legend className="sr-only">Levels</legend>
              {r.levels.map((l, i) => (
                <span key={i} className="flex items-end gap-1 rounded-lg bg-canvas p-1.5">
                  <label htmlFor={`${uid}-lf${i}`}>From<input id={`${uid}-lf${i}`} inputMode="numeric" value={l.from} onChange={(e) => onChange({ ...r, levels: r.levels.map((x, j) => (j === i ? { ...x, from: Math.max(1, Math.round(num(e.target.value))) } : x)) })} className={`${sel} block w-16`} /></label>
                  <label htmlFor={`${uid}-la${i}`}>₹ each<input id={`${uid}-la${i}`} inputMode="decimal" value={l.amount} onChange={(e) => onChange({ ...r, levels: r.levels.map((x, j) => (j === i ? { ...x, amount: num(e.target.value) } : x)) })} className={`${sel} block w-20`} /></label>
                  {r.levels.length > 1 && <Button variant="ghost" className="!p-1.5" aria-label={`Remove level ${i + 1}`} onClick={() => onChange({ ...r, levels: r.levels.filter((_, j) => j !== i) })}><Trash2 className="size-4" aria-hidden /></Button>}
                </span>
              ))}
              {r.levels.length < 6 && <Button variant="ghost" className="!py-1.5" onClick={() => { const last = r.levels[r.levels.length - 1]; onChange({ ...r, levels: [...r.levels, { from: last.from + 10, amount: last.amount + 20 }] }) }}><Plus className="size-4" aria-hidden /> Level</Button>}
            </fieldset>
          )}
          {obj && obj.choices.length > 0 && (
            <label htmlFor={`${uid}-w`}>Only where
              <select id={`${uid}-w`} value={r.when ? `${r.when.field}=${r.when.value}` : ''} onChange={(e) => {
                const v = e.target.value
                if (!v) return onChange({ ...r, when: null })
                const [field, ...rest] = v.split('=')
                onChange({ ...r, when: { field, value: rest.join('=') } })
              }} className={`${sel} block max-w-64`}>
                <option value="">All of them</option>
                {obj.choices.map((c) => (
                  <optgroup key={c.api_name} label={c.label}>
                    {c.values.map((v) => <option key={v.value} value={`${c.api_name}=${v.value}`}>{c.label} is {v.label}</option>)}
                  </optgroup>
                ))}
              </select>
            </label>
          )}
          {data.grades.length > 0 && (
            <fieldset className="flex flex-wrap items-center gap-2">
              <legend className="mb-1">For grades</legend>
              {data.grades.map((g) => (
                <label key={g.id} className="flex items-center gap-1 rounded-lg border border-line px-2 py-1">
                  <input type="checkbox" checked={!!r.grades?.includes(g.id)} onChange={(e) => onChange({ ...r, grades: e.target.checked ? [...(r.grades ?? []), g.id] : (r.grades ?? []).filter((x) => x !== g.id) })} />
                  {g.name}
                </label>
              ))}
              {!r.grades?.length && <span className="text-xs text-ink-500">None ticked: everyone</span>}
            </fieldset>
          )}
          <Button variant="ghost" onClick={() => onChange(null)} aria-label={`Remove rule ${k + 1}`}><Trash2 className="size-4" aria-hidden /> Remove</Button>
        </div>
      )}
    </li>
  )
}

function GradeRow({ grade: g, base, ro, onChange }: { grade: PayGrade; base: PayPolicy; ro: boolean; onChange: (g: PayGrade | null) => void }) {
  const uid = useId()
  return (
    <li className="rounded-xl border border-line p-3">
      <div className="flex flex-wrap items-end gap-3">
        <label htmlFor={`${uid}-n`} className="text-sm font-medium">Grade name
          <input id={`${uid}-n`} disabled={ro} value={g.name} onChange={(e) => onChange({ ...g, name: e.target.value })} className={inputCls} />
        </label>
        {!ro && <Button variant="ghost" onClick={() => onChange(null)} aria-label={`Remove grade ${g.name}`}><Trash2 className="size-4" aria-hidden /> Remove</Button>}
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        {VEHICLES.map((v) => (
          <Money key={v} id={`${uid}-r-${v}`} disabled={ro} blank empty="Standard" label={`${VEHICLE_LABEL[v]} (₹ a km)`} value={g.rate_per_km?.[v]} onChange={(n) => onChange({ ...g, rate_per_km: { ...g.rate_per_km, [v]: n } })} hint={`Standard: ₹${base.travel.rate_per_km[v]}`} />
        ))}
        <Money id={`${uid}-da`} disabled={ro} blank empty="Standard" label="Daily allowance (₹)" value={g.daily_allowance} onChange={(n) => onChange({ ...g, daily_allowance: n })} hint={`Standard: ₹${base.daily_allowance.amount}`} />
        {LIMIT_KINDS.map((k) => (
          <Money key={k} id={`${uid}-l-${k}`} disabled={ro} blank empty="Standard" label={`${CLAIM_KIND_LABEL[k]} limit (₹)`} value={g.limits?.[k]} onChange={(n) => onChange({ ...g, limits: { ...g.limits, [k]: n } })} hint={base.limits[k] === undefined ? 'Standard: no limit' : `Standard: ₹${base.limits[k]}`} />
        ))}
      </div>
    </li>
  )
}
