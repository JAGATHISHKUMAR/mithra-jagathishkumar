import { ExternalLink, LayoutGrid, Pencil, Plus, Trash2, Undo2 } from 'lucide-react'
import { useId, useState } from 'react'
import { Link } from 'react-router'
import { toApiName, type AppDef, type ObjectDef } from '../../../shared/metadata.ts'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { Dialog } from '../../components/ui/Dialog'
import { EmptyState } from '../../components/ui/EmptyState'
import { useMetadata } from '../../services/platform/metadataContext'
import { ObjectIcon } from '../records/ObjectIcon'
import { Page, PageTitle } from '../records/PlatformNotice'
import { inputCls } from '../sourcing/formStyles'
import { useDraft, working } from './draft'
import { IconColorPicker } from './ObjectsPage'
import { Labelled, WorkingBadge } from './StudioShell'

/** Apps group objects for a team: they appear in the navigation for field users (Bible §16.3). */
export function AppsPage() {
  const { snap } = useMetadata()
  const draft = useDraft()
  const apps = working<AppDef>(snap, draft.items, 'app')
  const objects = working<ObjectDef>(snap, draft.items, 'object').filter((o) => o.status !== 'deleting').map((o) => o.def)
  const [editing, setEditing] = useState<AppDef | 'new' | null>(null)
  return (
    <Page wide>
      <PageTitle title="Apps" subtitle="Group record types into an app on your teams' menu." actions={<Button onClick={() => setEditing('new')} disabled={!objects.length}><Plus className="size-4" aria-hidden /> New app</Button>} />
      {apps.length === 0 ? (
        <Card><EmptyState icon={LayoutGrid} title="No apps yet">{objects.length ? 'Create one to put your record types on the menu.' : <>First <Link className="font-medium text-brand-700 hover:underline" to="/studio/objects">add a record type</Link> or choose your industry.</>}</EmptyState></Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {apps.map((w) => (
            <Card key={w.key} className={`flex flex-col p-4 ${w.status === 'deleting' ? 'opacity-60' : ''}`}>
              <div className="flex items-start gap-3">
                <ObjectIcon icon={w.def.icon ?? 'box'} color={w.def.color} />
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-2 font-semibold">{w.def.label} <WorkingBadge status={w.status} /></p>
                  <p className="font-mono text-[11px] text-ink-500">{w.def.api_name}</p>
                </div>
              </div>
              {w.def.description && <p className="mt-2 text-sm text-ink-500">{w.def.description}</p>}
              <p className="mt-2 text-xs text-ink-700">{w.def.objects.map((n) => objects.find((o) => o.api_name === n)?.plural_label ?? n).join(' · ')}</p>
              <div className="mt-auto flex flex-wrap gap-1 pt-3">
                {w.status === 'deleting' ? (
                  <Button variant="ghost" className="!px-2.5 !py-1.5" onClick={() => w.itemId && void draft.unstage(w.itemId)}><Undo2 className="size-4" aria-hidden /> Keep</Button>
                ) : (
                  <>
                    {w.status === 'published' && <Link to={`/apps/${w.def.api_name}`} className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-sm font-medium text-brand-700 hover:bg-brand-50"><ExternalLink className="size-4" aria-hidden /> Open</Link>}
                    <Button variant="ghost" className="!px-2.5 !py-1.5" onClick={() => setEditing(w.def)}><Pencil className="size-4" aria-hidden /> Edit</Button>
                    <Button variant="ghost" className="!px-2.5 !py-1.5 !text-ink-500" onClick={() => void draft.stageDeletion('app', w.key)}><Trash2 className="size-4" aria-hidden /> Delete</Button>
                  </>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}
      {editing && <AppDialog app={editing === 'new' ? null : editing} objects={objects} taken={apps.map((a) => a.def.api_name)} onClose={() => setEditing(null)} />}
    </Page>
  )
}

function AppDialog({ app, objects, taken, onClose }: { app: AppDef | null; objects: ObjectDef[]; taken: string[]; onClose: () => void }) {
  const uid = useId()
  const draft = useDraft()
  const [label, setLabel] = useState(app?.label ?? '')
  const [description, setDescription] = useState(app?.description ?? '')
  const [chosen, setChosen] = useState<string[]>(app?.objects ?? [])
  const [icon, setIcon] = useState(app?.icon ?? 'box')
  const [color, setColor] = useState(app?.color ?? '#2f3fe0')
  const [tried, setTried] = useState(false)
  const api = app?.api_name ?? toApiName(label)
  const errors: Record<string, string> = {}
  if (!label.trim()) errors.label = 'Name the app.'
  else if (!app && taken.includes(api)) errors.label = 'Another app has this name.'
  if (!chosen.length) errors.objects = 'Choose at least one object.'
  const save = async () => {
    setTried(true)
    if (Object.keys(errors).length) return
    if (await draft.stage({ type: 'app', api_name: api, label: label.trim(), description: description.trim() || undefined, objects: chosen, icon, color })) onClose()
  }
  const e = (k: string) => (tried ? errors[k] : undefined)
  return (
    <Dialog open onClose={onClose} title={app ? `Edit ${app.label}` : 'New app'} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={() => void save()} disabled={draft.busy}>Save app</Button></>}>
      <div className="space-y-4">
        <Labelled label="Name" htmlFor={`${uid}-l`} error={e('label')}><input id={`${uid}-l`} autoFocus value={label} onChange={(ev) => setLabel(ev.target.value)} className={inputCls} /></Labelled>
        <Labelled label="Description (optional)" htmlFor={`${uid}-d`}><input id={`${uid}-d`} value={description} maxLength={300} onChange={(ev) => setDescription(ev.target.value)} className={inputCls} /></Labelled>
        <fieldset>
          <legend className="text-sm font-medium">Objects, in menu order</legend>
          {e('objects') && <p className="text-xs font-medium text-status-overdue">{e('objects')}</p>}
          <ul className="mt-1.5 space-y-1">
            {objects.map((o) => (
              <li key={o.api_name}>
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" className="size-4 accent-brand-600" checked={chosen.includes(o.api_name)} onChange={(ev) => setChosen((c) => (ev.target.checked ? [...c, o.api_name] : c.filter((x) => x !== o.api_name)))} />
                  {o.plural_label}
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
        <IconColorPicker icon={icon} color={color} onIcon={setIcon} onColor={setColor} />
      </div>
    </Dialog>
  )
}
