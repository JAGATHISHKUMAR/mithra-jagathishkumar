import { ArrowLeft, ExternalLink, Layers3, Trash2, Undo2 } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import type { FieldDef, ObjectDef, Snapshot } from '../../../shared/metadata.ts'
import { Button, ButtonLink } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { Dialog } from '../../components/ui/Dialog'
import { EmptyState } from '../../components/ui/EmptyState'
import { SectionHeader } from '../../components/ui/SectionHeader'
import { papi } from '../../services/platform/api'
import { useMetadata } from '../../services/platform/metadataContext'
import { ObjectIcon } from '../records/ObjectIcon'
import { Page, PageTitle, PlatformErrorNotice } from '../records/PlatformNotice'
import { inputCls } from '../sourcing/formStyles'
import { useDraft, working } from './draft'
import { FieldsTab } from './FieldsTab'
import { FormBuilderTab } from './FormBuilderTab'
import { IconColorPicker } from './ObjectsPage'
import { Labelled, Toggle, WorkingBadge } from './StudioShell'
import { ListViewsTab, RulesTab } from './ViewsRulesTabs'
import { WorkflowTab } from './WorkflowTab'
import { AutomationsTab } from './AutomationsTab'
import { NotificationsTab, ReportsTab } from './NoticesReportsTabs'

const TABS = [
  { id: 'fields', label: 'Fields' },
  { id: 'form', label: 'Form' },
  { id: 'views', label: 'Lists' },
  { id: 'rules', label: 'Checks' },
  { id: 'workflow', label: 'Workflow' },
  { id: 'automations', label: 'Automations' },
  { id: 'notifications', label: 'Messages' },
  { id: 'reports', label: 'Reports' },
  { id: 'settings', label: 'Settings' },
  { id: 'api', label: 'For developers' },
] as const
type TabId = (typeof TABS)[number]['id']

export function ObjectDetailPage() {
  const { object = '' } = useParams()
  const { snap } = useMetadata()
  const draft = useDraft()
  const [params, setParams] = useSearchParams()
  const tab = (TABS.some((t) => t.id === params.get('tab')) ? params.get('tab') : 'fields') as TabId
  const w = working<ObjectDef>(snap, draft.items, 'object').find((x) => x.def.api_name === object)

  if (!w)
    return (
      <Page>
        <EmptyState icon={Layers3} title="Object not found" as="h1">
          There is no record type “{object}”, published or in your draft. <Link className="font-medium text-brand-700 hover:underline" to="/studio/objects">Back to record types</Link>
        </EmptyState>
      </Page>
    )
  const o = w.def
  const published = !!snap?.objects[o.api_name]

  return (
    <Page wide>
      <Link to="/studio/objects" className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline">
        <ArrowLeft className="size-4" aria-hidden /> Record types
      </Link>
      <PageTitle
        icon={<ObjectIcon icon={o.icon} color={o.color} size="lg" />}
        title={o.label}
        subtitle={<span className="flex flex-wrap items-center gap-2">{o.plural_label} <WorkingBadge status={w.status} /></span>}
        actions={published ? <ButtonLink variant="secondary" to={`/o/${o.api_name}`}><ExternalLink className="size-4" aria-hidden /> Open records</ButtonLink> : undefined}
      />
      {w.status === 'deleting' && (
        <div role="status" className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-900">
          <span className="flex-1">This record type, its fields, forms, views and rules will be deleted when you publish.</span>
          <Button variant="secondary" className="!py-1.5" onClick={() => w.itemId && void draft.unstage(w.itemId)}><Undo2 className="size-4" aria-hidden /> Keep it</Button>
        </div>
      )}
      <div role="tablist" aria-label={`${o.label} configuration`} className="mb-4 flex gap-1 overflow-x-auto border-b border-line">
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            id={`tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls="object-tabpanel"
            onClick={() => setParams({ tab: t.id }, { replace: true })}
            className={`shrink-0 border-b-2 px-3 py-2 text-sm font-medium ${tab === t.id ? 'border-brand-600 text-brand-700' : 'border-transparent text-ink-500 hover:text-ink-900'}`}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id="object-tabpanel" aria-labelledby={`tab-${tab}`}>
        {tab === 'fields' && <FieldsTab snap={snap} object={o} />}
        {tab === 'form' && <FormBuilderTab snap={snap} object={o} />}
        {tab === 'views' && <ListViewsTab snap={snap} object={o} />}
        {tab === 'rules' && <RulesTab snap={snap} object={o} />}
        {tab === 'workflow' && <WorkflowTab snap={snap} object={o} />}
        {tab === 'automations' && <AutomationsTab snap={snap} object={o} />}
        {tab === 'notifications' && <NotificationsTab snap={snap} object={o} />}
        {tab === 'reports' && <ReportsTab snap={snap} object={o} />}
        {tab === 'settings' && <SettingsTab key={JSON.stringify(o)} snap={snap} object={o} published={published} deleting={w.status === 'deleting'} />}
        {tab === 'api' && <ApiTab object={o} published={published} />}
      </div>
    </Page>
  )
}

function SettingsTab({ snap, object, published, deleting }: { snap: Snapshot | null; object: ObjectDef; published: boolean; deleting: boolean }) {
  const uid = useId()
  const draft = useDraft()
  const navigate = useNavigate()
  const [d, setD] = useState<ObjectDef>(object)
  const [confirm, setConfirm] = useState(false)
  const fields = working<FieldDef>(snap, draft.items, 'field', object.api_name).filter((w) => w.status !== 'deleting').map((w) => w.def)
  const nameCandidates = fields.filter((f) => ['text', 'phone', 'email'].includes(f.datatype))
  const hasGeo = fields.some((f) => f.datatype === 'geo_point')
  const dirty = JSON.stringify(d) !== JSON.stringify(object)
  const set = <K extends keyof ObjectDef>(k: K, v: ObjectDef[K]) => setD((x) => ({ ...x, [k]: v }))

  const save = async () => {
    const out = { ...d, label: d.label.trim(), plural_label: d.plural_label.trim(), description: d.description?.trim() || undefined }
    // Turning on location-awareness needs a location field: stage one with it.
    const extra: FieldDef[] = out.behaviors.location_aware && !hasGeo ? [{ type: 'field', object: object.api_name, api_name: 'c__location', label: 'Location', datatype: 'geo_point', required: false, unique: false, constraints: {}, pii_class: 'none', hot: false }] : []
    await draft.stage([out, ...extra])
  }

  const remove = async () => {
    setConfirm(false)
    if (await draft.stageDeletion('object', object.api_name)) navigate('/studio/objects')
  }

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
      <Card className="space-y-4 p-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <Labelled label="Name (singular)" htmlFor={`${uid}-l`}><input id={`${uid}-l`} value={d.label} onChange={(e) => set('label', e.target.value)} className={inputCls} /></Labelled>
          <Labelled label="Plural" htmlFor={`${uid}-p`}><input id={`${uid}-p`} value={d.plural_label} onChange={(e) => set('plural_label', e.target.value)} className={inputCls} /></Labelled>
          <Labelled label="API name" htmlFor={`${uid}-a`} hint="Fixed."><input id={`${uid}-a`} value={d.api_name} disabled className={`${inputCls} font-mono`} /></Labelled>
          <Labelled label="Record ID prefix" htmlFor={`${uid}-k`} hint={published ? 'Fixed once records may exist.' : 'Three capital letters.'}>
            <input id={`${uid}-k`} value={d.key_prefix} maxLength={3} disabled={published} onChange={(e) => set('key_prefix', e.target.value.toUpperCase())} className={`${inputCls} font-mono`} />
          </Labelled>
        </div>
        <Labelled label="Description" htmlFor={`${uid}-d`}><input id={`${uid}-d`} value={d.description ?? ''} maxLength={500} onChange={(e) => set('description', e.target.value)} className={inputCls} /></Labelled>
        <Labelled label="Name field" htmlFor={`${uid}-n`} hint="Names each record in lists, maps and lookups.">
          <select id={`${uid}-n`} value={d.name_field} onChange={(e) => set('name_field', e.target.value)} className={inputCls}>
            {nameCandidates.map((f) => <option key={f.api_name} value={f.api_name}>{f.label}</option>)}
          </select>
        </Labelled>
        <IconColorPicker icon={d.icon ?? 'box'} color={d.color ?? '#2f3fe0'} onIcon={(v) => set('icon', v)} onColor={(v) => set('color', v)} />
        <Toggle id={`${uid}-g`} checked={d.behaviors.location_aware} onChange={(v) => set('behaviors', { ...d.behaviors, location_aware: v })} label="Location-aware" hint={hasGeo ? 'Map views and distance rules use its location field.' : 'Turning this on also adds a Location field.'} />
        <Toggle id={`${uid}-h`} checked={d.behaviors.trackable_history} onChange={(v) => set('behaviors', { ...d.behaviors, trackable_history: v })} label="Track field history" hint="Each record keeps who changed which field, from what to what." />
        <div className="flex justify-end gap-2 border-t border-line pt-4">
          <Button variant="secondary" disabled={!dirty} onClick={() => setD(object)}>Reset</Button>
          <Button disabled={!dirty || draft.busy || !d.label.trim() || !d.plural_label.trim()} onClick={() => void save()}>Save settings</Button>
        </div>
      </Card>
      <Card className="h-fit border-red-200 p-5">
        <SectionHeader title="Delete object" />
        <p className="text-sm text-ink-700">Removes the object with its fields, forms, views and rules when published. Records stay stored and return if you roll back. Its name and prefix are never reused.</p>
        <Button variant="secondary" className="mt-3 !text-status-overdue" disabled={deleting} onClick={() => setConfirm(true)}><Trash2 className="size-4" aria-hidden /> Delete record type…</Button>
      </Card>
      <Dialog
        open={confirm}
        onClose={() => setConfirm(false)}
        title={`Delete ${object.label}?`}
        description="Deleted when you publish; the review shows how many records it affects."
        footer={<><Button variant="secondary" onClick={() => setConfirm(false)}>Cancel</Button><Button className="!bg-status-overdue hover:!bg-red-700" onClick={() => void remove()}>Delete when published</Button></>}
      >
        <p className="text-sm text-ink-700">Lookups from other objects that point here block publishing until they are removed.</p>
      </Dialog>
    </div>
  )
}

type Describe = { indexes: string[]; endpoints: { method: string; path: string; description: string }[] }
type Usage = { used_by: { type: string; key: string; label: string }[]; versions: { version_number: number; published_at: string; changeset_id: string; changeset_title: string | null }[] }

function ApiTab({ object, published }: { object: ObjectDef; published: boolean }) {
  const { snap } = useMetadata()
  const [describe, setDescribe] = useState<Describe | null>(null)
  const [usage, setUsage] = useState<Usage | null>(null)
  const [error, setError] = useState<unknown>(null)
  useEffect(() => {
    if (!published) return
    const ctrl = new AbortController()
    Promise.all([papi<Describe>(`/metadata/describe/${object.api_name}`, { signal: ctrl.signal }), papi<Usage>(`/metadata/components/object/${object.api_name}`, { signal: ctrl.signal })]).then(
      ([d, u]) => { setDescribe(d); setUsage(u) },
      (e) => !ctrl.signal.aborted && setError(e),
    )
    return () => ctrl.abort()
  }, [object.api_name, published, snap?.seq])

  if (!published) return <Card className="p-5 text-sm text-ink-500">The API for this object appears once it is published.</Card>
  if (error) return <PlatformErrorNotice error={error} />
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
      <Card className="p-5">
        <SectionHeader title="Generated REST API" subtitle="Same validation as the forms. Errors come back as { code, message, issues, remediation }." />
        <ul className="divide-y divide-line">
          {describe?.endpoints.map((e) => (
            <li key={`${e.method} ${e.path}`} className="py-2.5 text-sm">
              <p className="font-mono text-xs"><span className="mr-2 inline-block w-14 rounded bg-canvas px-1.5 py-0.5 text-center font-semibold">{e.method}</span>{e.path}</p>
              <p className="mt-0.5 text-ink-500">{e.description}</p>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-xs text-ink-500">Full definition: <span className="font-mono">GET /api/v1/metadata/describe/{object.api_name}</span>. No sign-in yet: keep the server on a trusted network.</p>
      </Card>
      <div className="space-y-5">
        <Card className="p-5">
          <SectionHeader title="Used by" />
          {!usage ? <p className="text-sm text-ink-500">Loading…</p> : usage.used_by.length === 0 ? <p className="text-sm text-ink-500">Nothing outside this object refers to it.</p> : (
            <ul className="space-y-1 text-sm">{usage.used_by.map((u) => <li key={`${u.type}:${u.key}`}>{u.label} <span className="text-xs text-ink-500">· {u.type.replace('_', ' ')}</span></li>)}</ul>
          )}
        </Card>
        <Card className="p-5">
          <SectionHeader title="Indexes" />
          {describe?.indexes.length ? <ul className="space-y-1 font-mono text-xs">{describe.indexes.map((i) => <li key={i}>{i}</li>)}</ul> : <p className="text-sm text-ink-500">None. Mark fields “Indexed” to filter by them quickly.</p>}
        </Card>
        {usage && (
          <Card className="p-5">
            <SectionHeader title="Versions" />
            <ul className="space-y-1 text-sm">{usage.versions.map((v) => <li key={v.version_number}><Link className="text-brand-700 hover:underline" to={`/studio/changesets/${v.changeset_id}`}>Version {v.version_number}</Link><span className="text-xs text-ink-500"> · {v.changeset_title ?? v.changeset_id}</span></li>)}</ul>
          </Card>
        )}
      </div>
    </div>
  )
}
