import { Loader2, Lock, Plus, Save, ShieldCheck, Trash2, Undo2 } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { useSearchParams } from 'react-router'
import { LEVEL_LABEL, LEVELS, tidy, type AccessMap, type Level, type RecordAccess, type ScreenKey } from '../../../shared/access.ts'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { Dialog } from '../../components/ui/Dialog'
import { SectionHeader } from '../../components/ui/SectionHeader'
import { useToast } from '../../components/ui/useToast'
import { papi, PlatformApiError } from '../../services/platform/api'
import { Page, PageTitle, PlatformErrorNotice } from '../records/PlatformNotice'
import { inputCls } from '../sourcing/formStyles'
import { Labelled, Toggle } from './StudioShell'
import { DATA_SCOPE_LABEL, DATA_SCOPES, type DataScope } from '../../../shared/org.ts'

type Role = { id: string; name: string; base: string; custom: boolean; editable: boolean; description: string | null; people: number; access: AccessMap; changed: { by: string; at: string } | null }
type Obj = { api_name: string; label: string; plural_label: string; is_team: boolean; assignable: boolean }
type Screen = { key: ScreenKey; label: string; hint: string }
type Person = { id: string; name: string; role: string; access_role: string | null }
type Data = { roles: Role[]; objects: Obj[]; screens: Screen[]; people: Person[] }

const cellSelect = 'rounded-lg border border-line bg-surface px-2 py-1.5 text-sm disabled:opacity-60'
const PRESETS: { label: string; value: RecordAccess }[] = [
  { label: 'Full access', value: { see: 'all', add: true, edit: 'all', remove: 'all' } },
  { label: 'Their own', value: { see: 'own', add: true, edit: 'own', remove: 'own' } },
  { label: 'Read only', value: { see: 'all', add: false, edit: 'none', remove: 'none' } },
  { label: 'No access', value: { see: 'none', add: false, edit: 'none', remove: 'none' } },
]

/**
 * Admin → Users → Roles & access: what each role may see and do with each record type, and which team screens it
 * uses. Only org admins open this page; the server enforces the result everywhere.
 */
export function AccessPage() {
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [n, setN] = useState(0)
  const [params, setParams] = useSearchParams()
  const [creating, setCreating] = useState(false)
  useEffect(() => {
    const ctrl = new AbortController()
    papi<Data>('/access', { signal: ctrl.signal }).then((d) => { setData(d); setError(null) }, (e) => !ctrl.signal.aborted && setError(e))
    return () => ctrl.abort()
  }, [n])
  if (error) return <Page><PlatformErrorNotice error={error} onRetry={() => setN((x) => x + 1)} /></Page>
  if (!data) return <Page><p className="flex items-center gap-2 text-sm text-ink-500"><Loader2 className="size-4 animate-spin" aria-hidden /> Loading…</p></Page>
  const role = data.roles.find((r) => r.id === params.get('role')) ?? data.roles.find((r) => r.id === 'base:field_officer') ?? data.roles[0]
  const select = (id: string) => setParams({ role: id }, { replace: true })
  const baseName = (b: string) => data.roles.find((r) => r.id === `base:${b}`)?.name ?? b

  return (
    <Page wide>
      <PageTitle title="Roles & access" subtitle="What each role may see and do with every kind of record, and which team screens it uses. It applies everywhere: lists, maps, reports, approvals, meetings and imports." />
      <div className="grid gap-4 lg:grid-cols-[16rem_minmax(0,1fr)]">
        <nav aria-label="Roles" className="flex flex-col gap-3">
          {[{ title: 'Sign-in roles', roles: data.roles.filter((r) => !r.custom) }, { title: 'Custom roles', roles: data.roles.filter((r) => r.custom) }].map((g) => (
            <div key={g.title}>
              <h2 className="mb-1 px-1 !font-sans !text-xs font-semibold uppercase !tracking-wider text-ink-500">{g.title}</h2>
              {!g.roles.length && <p className="px-1 text-sm text-ink-500">None yet.</p>}
              <ul className="flex flex-col gap-1">
                {g.roles.map((r) => (
                  <li key={r.id}>
                    <button type="button" aria-current={r.id === role.id ? 'page' : undefined} onClick={() => select(r.id)} className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-sm ${r.id === role.id ? 'bg-brand-50 font-medium text-brand-700' : 'text-ink-700 hover:bg-canvas'}`}>
                      <span className="flex min-w-0 items-center gap-1.5"><span className="truncate">{r.name}</span>{!r.editable && <Lock className="size-3.5 shrink-0 text-ink-500" aria-label="fixed" />}</span>
                      <span className="shrink-0 text-xs text-ink-500">{r.people} {r.people === 1 ? 'person' : 'people'}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          <Button variant="secondary" onClick={() => setCreating(true)}><Plus className="size-4" aria-hidden /> New role</Button>
        </nav>
        <RoleEditor key={`${role.id}:${role.changed?.at ?? ''}`} role={role} data={data} baseName={baseName} onSaved={(d) => setData(d)} onDeleted={(d) => { setData(d); select('base:field_officer') }} />
      </div>
      <NewRoleDialog open={creating} onClose={() => setCreating(false)} baseName={baseName} onCreated={(id, roles) => { setData({ ...data, roles }); select(id); setCreating(false) }} />
    </Page>
  )
}

const COVERS_HINT: Record<DataScope, string> = {
  all: 'Business heads, HR and finance: every zone, branch and vertical.',
  place: 'Zonal, regional, area and branch managers: where they sit and everything under it.',
  vertical: 'Vertical or product heads: their business lines in every place.',
  place_vertical: 'Their business lines, only where they sit and under it.',
}

function RoleEditor({ role, data, baseName, onSaved, onDeleted }: { role: Role; data: Data; baseName: (b: string) => string; onSaved: (d: Data) => void; onDeleted: (d: Data) => void }) {
  const uid = useId()
  const toast = useToast()
  const [access, setAccess] = useState<AccessMap>(role.access)
  const [name, setName] = useState(role.name)
  const [description, setDescription] = useState(role.description ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)
  const locked = !role.editable
  const dirty = JSON.stringify(access) !== JSON.stringify(role.access) || (role.custom && (name !== role.name || description !== (role.description ?? '')))
  const rowOf = (api: string) => access.records[api] ?? access.other
  const setRow = (api: string | null, v: RecordAccess) => setAccess((a) => (api === null ? { ...a, other: tidy(v) } : { ...a, records: { ...a.records, [api]: tidy(v) } }))
  const setAll = (v: RecordAccess) => setAccess((a) => ({ ...a, records: Object.fromEntries(data.objects.map((o) => [o.api_name, v])), other: v, screens: a.screens }))

  async function save() {
    setBusy(true)
    setError(null)
    try {
      const r = await papi<{ roles: Role[] }>(`/access/roles/${encodeURIComponent(role.id)}`, { method: 'PUT', body: { access, ...(role.custom ? { name: name.trim(), description: description.trim() || null } : {}) } })
      onSaved({ ...data, roles: r.roles })
      toast.show(`${role.custom ? name.trim() : role.name}: access saved. It applies from their next action.`)
    } catch (e) {
      setError(e instanceof PlatformApiError ? e.message : 'Could not save. Try again.')
    } finally {
      setBusy(false)
    }
  }
  async function remove() {
    setBusy(true)
    try {
      const r = await papi<{ moved: number; roles: Role[] }>(`/access/roles/${encodeURIComponent(role.id)}`, { method: 'DELETE' })
      toast.show(`${role.name} removed.${r.moved ? ` ${r.moved} ${r.moved === 1 ? 'person is' : 'people are'} back on ${baseName(role.base)}.` : ''}`)
      onDeleted({ ...data, roles: r.roles, people: data.people.map((p) => (p.access_role === role.id ? { ...p, access_role: null } : p)) })
    } catch (e) {
      toast.show(e instanceof PlatformApiError ? e.message : 'Could not remove the role.')
      setBusy(false)
    }
  }

  const levelSelect = (api: string | null, label: string, key: 'see' | 'edit' | 'remove', row: RecordAccess) => (
    <select aria-label={`${key === 'see' ? 'See' : key === 'edit' ? 'Edit' : 'Remove'}, ${label}`} disabled={locked} value={row[key]} onChange={(e) => setRow(api, { ...row, [key]: e.target.value as Level })} className={cellSelect}>
      {LEVELS.map((l) => <option key={l} value={l} disabled={key !== 'see' && l !== 'none' && rankOf(l) > rankOf(row.see)}>{LEVEL_LABEL[l]}</option>)}
    </select>
  )
  const rows: { api: string | null; label: string; hint: string | null }[] = [
    ...data.objects.map((o) => ({ api: o.api_name, label: o.plural_label, hint: o.is_team ? 'Your team list' : o.assignable ? null : 'Not assigned to anyone: “their own” means ones they added' })),
    { api: null, label: 'Record types added later', hint: 'Until you set them here' },
  ]

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Card className="p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-semibold text-ink-900"><ShieldCheck className="size-5 text-brand-700" aria-hidden /> {role.name}</h2>
            <p className="text-sm text-ink-500">
              {role.custom ? `Built on ${baseName(role.base)}: same app and approval steps, its own access.` : role.base === 'org_admin' ? role.description : `Everyone signed in as ${role.name.toLowerCase()} without a custom role.`}
              {role.changed && ` Last changed by ${role.changed.by}.`}
            </p>
          </div>
          {role.custom && <Button variant="ghost" onClick={() => setDeleting(true)}><Trash2 className="size-4" aria-hidden /> Remove role</Button>}
        </div>
        {role.custom && (
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <Labelled label="Name" htmlFor={`${uid}-name`}><input id={`${uid}-name`} value={name} onChange={(e) => setName(e.target.value)} className={inputCls} /></Labelled>
            <Labelled label="What it is for" htmlFor={`${uid}-desc`}><input id={`${uid}-desc`} value={description} onChange={(e) => setDescription(e.target.value)} className={inputCls} /></Labelled>
          </div>
        )}
      </Card>

      <Card className="p-5">
        <SectionHeader title="Covers" subtitle="Which part of the organisation this role works in. Where each person sits (their place and verticals) is set under Organisation." />
        <fieldset disabled={locked} className="grid gap-2 sm:grid-cols-2">
          <legend className="sr-only">What {role.name} covers</legend>
          {DATA_SCOPES.map((d: DataScope) => (
            <label key={d} className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 text-sm ${access.data === d ? 'border-brand-600 bg-brand-50' : 'border-line'} ${locked ? 'cursor-not-allowed opacity-70' : ''}`}>
              <input type="radio" name={`${uid}-covers`} value={d} checked={access.data === d} onChange={() => setAccess((a) => ({ ...a, data: d }))} className="mt-0.5 accent-brand-600" />
              <span>
                <span className="block font-medium text-ink-900">{DATA_SCOPE_LABEL[d]}</span>
                <span className="block text-xs text-ink-500">{COVERS_HINT[d]}</span>
              </span>
            </label>
          ))}
        </fieldset>
      </Card>

      <Card className="p-5">
        <SectionHeader title="Records" subtitle="“Their own” means assigned to them or added by them; for removing, only ones they added." />
        {!locked && (
          <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
            <span className="text-ink-500">Set every row to:</span>
            {PRESETS.map((p) => <Button key={p.label} variant="secondary" className="!px-2.5 !py-1" onClick={() => setAll(p.value)}>{p.label}</Button>)}
          </div>
        )}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[36rem] text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs uppercase tracking-wider text-ink-500">
                <th scope="col" className="py-2 pr-3 font-semibold">Record type</th>
                <th scope="col" className="px-2 py-2 font-semibold">See</th>
                <th scope="col" className="px-2 py-2 font-semibold">Add</th>
                <th scope="col" className="px-2 py-2 font-semibold">Edit</th>
                <th scope="col" className="px-2 py-2 font-semibold">Remove</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ api, label, hint }) => {
                const row = api === null ? access.other : rowOf(api)
                return (
                  <tr key={api ?? '_other'} className="border-b border-line last:border-0">
                    <th scope="row" className="py-2 pr-3 text-left font-medium text-ink-900">{label}{hint && <span className="block text-xs font-normal text-ink-500">{hint}</span>}</th>
                    <td className="px-2 py-2">{levelSelect(api, label, 'see', row)}</td>
                    <td className="px-2 py-2"><input type="checkbox" aria-label={`Add, ${label}`} disabled={locked || row.see === 'none'} checked={row.add} onChange={(e) => setRow(api, { ...row, add: e.target.checked })} className="size-4 accent-brand-600" /></td>
                    <td className="px-2 py-2">{levelSelect(api, label, 'edit', row)}</td>
                    <td className="px-2 py-2">{levelSelect(api, label, 'remove', row)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </Card>

      <Card className="p-5">
        <SectionHeader title="Team screens" subtitle="Each person’s own work day, claims, month and meetings are always theirs." />
        <div className="grid gap-3 sm:grid-cols-2">
          {data.screens.map((s) => (
            <div key={s.key} className={locked ? 'pointer-events-none opacity-70' : ''}>
              <Toggle id={`${uid}-${s.key}`} label={s.label} hint={s.hint} checked={access.screens[s.key]} onChange={(v) => setAccess((a) => ({ ...a, screens: { ...a.screens, [s.key]: v } }))} />
            </div>
          ))}
        </div>
      </Card>

      {!locked && (
        <div className={`flex flex-wrap items-center justify-end gap-2 rounded-2xl border border-line bg-surface/95 p-3 ${dirty ? 'sticky bottom-2 z-10 shadow-sm backdrop-blur' : ''}`}>
          {error && <p role="alert" className="mr-auto text-sm text-status-overdue">{error}</p>}
          {!error && <p className="mr-auto text-sm text-ink-500" aria-live="polite">{dirty ? 'Unsaved changes.' : 'No changes.'}</p>}
          <Button variant="secondary" disabled={!dirty || busy} onClick={() => { setAccess(role.access); setName(role.name); setDescription(role.description ?? '') }}><Undo2 className="size-4" aria-hidden /> Discard</Button>
          <Button disabled={!dirty || busy || (role.custom && name.trim().length < 2)} onClick={() => void save()}>{busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Save className="size-4" aria-hidden />} Save access</Button>
        </div>
      )}

      {role.base !== 'org_admin' && <PeopleCard role={role} data={data} baseName={baseName} onChanged={onSaved} />}

      <Dialog open={deleting} onClose={() => setDeleting(false)} title={`Remove ${role.name}?`} description={role.people ? `${role.people} ${role.people === 1 ? 'person goes' : 'people go'} back to ${baseName(role.base)}’s access.` : 'Nobody has this role.'}
        footer={<><Button variant="secondary" onClick={() => setDeleting(false)}>Keep it</Button><Button onClick={() => void remove()} disabled={busy} className="!bg-status-overdue hover:!bg-red-700"><Trash2 className="size-4" aria-hidden /> Remove</Button></>}>
        <p className="text-sm text-ink-700">The audit log keeps a record of it.</p>
      </Dialog>
    </div>
  )
}

const rankOf = (l: Level) => LEVELS.indexOf(l)

/** The people signed in with this role's base: which access each has. */
function PeopleCard({ role, data, baseName, onChanged }: { role: Role; data: Data; baseName: (b: string) => string; onChanged: (d: Data) => void }) {
  const toast = useToast()
  const people = data.people.filter((p) => p.role === role.base)
  const options = data.roles.filter((r) => r.custom && r.base === role.base)
  const [saving, setSaving] = useState<string | null>(null)
  async function assign(p: Person, roleId: string | null) {
    setSaving(p.id)
    try {
      await papi(`/access/people/${p.id}`, { method: 'PUT', body: { role_id: roleId } })
      const fresh = await papi<Data>('/access')
      onChanged(fresh)
      toast.show(`${p.name} now has ${roleId ? options.find((o) => o.id === roleId)?.name : baseName(role.base)} access.`)
    } catch (e) {
      toast.show(e instanceof PlatformApiError ? e.message : 'Could not change it.')
    } finally {
      setSaving(null)
    }
  }
  return (
    <Card className="p-5">
      <SectionHeader title={`People signed in as ${baseName(role.base)}`} subtitle={options.length ? 'Give someone a custom role, or keep the standard access.' : `Create a custom role built on ${baseName(role.base)} to give some of them different access.`} />
      {!people.length ? <p className="text-sm text-ink-500">Nobody yet. Add people under Users or Setup.</p> : (
        <ul className="divide-y divide-line">
          {people.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="text-sm font-medium text-ink-900">{p.name}</span>
              <span className="flex items-center gap-2">
                {saving === p.id && <Loader2 className="size-4 animate-spin text-ink-500" aria-hidden />}
                <select aria-label={`Access, ${p.name}`} disabled={!options.length || saving === p.id} value={p.access_role ?? ''} onChange={(e) => void assign(p, e.target.value || null)} className={cellSelect}>
                  <option value="">{baseName(role.base)} (standard)</option>
                  {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                </select>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

function NewRoleDialog({ open, onClose, baseName, onCreated }: { open: boolean; onClose: () => void; baseName: (b: string) => string; onCreated: (id: string, roles: Role[]) => void }) {
  const uid = useId()
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [base, setBase] = useState('branch_manager')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function create() {
    if (name.trim().length < 2) return setError('Give the role a name.')
    setBusy(true)
    setError(null)
    try {
      const r = await papi<{ id: string; roles: Role[] }>('/access/roles', { body: { name: name.trim(), description: description.trim() || null, base } })
      setName('')
      setDescription('')
      onCreated(r.id, r.roles)
    } catch (e) {
      setError(e instanceof PlatformApiError ? e.message : 'Could not create it.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open={open} onClose={onClose} title="New role" description="It starts with the access of the role it is built on; change it after."
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={() => void create()} disabled={busy}>{busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Plus className="size-4" aria-hidden />} Create role</Button></>}>
      <div className="flex flex-col gap-4">
        <Labelled label="Name" htmlFor={`${uid}-n`} error={error ?? undefined}><input id={`${uid}-n`} value={name} onChange={(e) => { setName(e.target.value); setError(null) }} className={inputCls} placeholder="e.g. Collections supervisor" aria-invalid={!!error || undefined} aria-describedby={error ? `${uid}-n-err` : undefined} /></Labelled>
        <Labelled label="What it is for (optional)" htmlFor={`${uid}-d`}><input id={`${uid}-d`} value={description} onChange={(e) => setDescription(e.target.value)} className={inputCls} /></Labelled>
        <Labelled label="Built on" htmlFor={`${uid}-b`} hint="Decides the app they use, their licence and their approval steps.">
          <select id={`${uid}-b`} value={base} onChange={(e) => setBase(e.target.value)} className={inputCls}>
            {['branch_manager', 'head_office', 'hr', 'field_officer'].map((b) => <option key={b} value={b}>{baseName(b)}</option>)}
          </select>
        </Labelled>
      </div>
    </Dialog>
  )
}
