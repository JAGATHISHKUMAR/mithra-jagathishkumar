import { Layers3, Loader2, MapPin, Plus } from 'lucide-react'
import { useId, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { toApiName, type FieldDef, type FormDef, type ListViewDef, type ObjectDef } from '../../../shared/metadata.ts'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { Dialog } from '../../components/ui/Dialog'
import { SummaryLine } from '../../components/ui/SectionHeader'
import { EmptyState } from '../../components/ui/EmptyState'
import { useMetadata } from '../../services/platform/metadataContext'
import { ObjectIcon } from '../records/ObjectIcon'
import { OBJECT_ICONS } from '../records/objectIcons'
import { Page, PageTitle } from '../records/PlatformNotice'
import { inputCls } from '../sourcing/formStyles'
import { COLORS } from './colors'
import { useDraft, working } from './draft'
import { prefixFor } from './naming'
import { Labelled, Toggle, WorkingBadge } from './StudioShell'


export function ObjectsPage() {
  const { snap } = useMetadata()
  const { items } = useDraft()
  const [open, setOpen] = useState(false)
  const objects = working<ObjectDef>(snap, items, 'object').sort((a, b) => a.def.plural_label.localeCompare(b.def.plural_label))
  const fieldCount = (o: string) => working<FieldDef>(snap, items, 'field', o).filter((w) => w.status !== 'deleting').length

  return (
    <Page wide>
      <PageTitle
        title="Record types"
        subtitle="The things your teams track, like customers, visits and sites."
        actions={<Button onClick={() => setOpen(true)}><Plus className="size-4" aria-hidden /> New record type</Button>}
      />
      {objects.length === 0 ? (
        <Card>
          <EmptyState icon={Layers3} title="No record types yet">
            Create one, or <Link className="font-medium text-brand-700 hover:underline" to="/studio/templates">choose your industry</Link> to start from a working setup.
          </EmptyState>
        </Card>
      ) : (
        <>
        <SummaryLine parts={[`${objects.length} record ${objects.length === 1 ? 'type' : 'types'}`, objects.filter((x) => x.status !== 'published').length > 0 && `${objects.filter((x) => x.status !== 'published').length} not published yet`]} />
        <Card className="overflow-hidden">
          <ul className="divide-y divide-line">
            {objects.map(({ def: o, status }) => (
              <li key={o.api_name}>
                <Link to={`/studio/objects/${o.api_name}`} className="flex items-center gap-3 px-4 py-3 hover:bg-canvas/70">
                  <ObjectIcon icon={o.icon} color={o.color} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      <span className="truncate font-medium">{o.label}</span>
                      <WorkingBadge status={status} />
                    </span>
                    <span className="block truncate text-xs text-ink-500">
                      {fieldCount(o.api_name)} fields
                      {o.behaviors.location_aware && <span className="ml-1.5 inline-flex items-center gap-0.5"><MapPin className="size-3" aria-hidden /> location-aware</span>}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
        </>
      )}
      <NewObjectDialog open={open} onClose={() => setOpen(false)} takenPrefixes={objects.map((o) => o.def.key_prefix)} takenNames={objects.map((o) => o.def.api_name)} />
    </Page>
  )
}


/** Creates an object with a name field, a location field (when location-aware), a default form and a list view, staged together. */
function NewObjectDialog({ open, onClose, takenPrefixes, takenNames }: { open: boolean; onClose: () => void; takenPrefixes: string[]; takenNames: string[] }) {
  const uid = useId()
  const { stage, busy } = useDraft()
  const navigate = useNavigate()
  const [label, setLabel] = useState('')
  const [plural, setPlural] = useState('')
  const [apiName, setApiName] = useState('')
  const [prefix, setPrefix] = useState('')
  const [description, setDescription] = useState('')
  const [icon, setIcon] = useState('box')
  const [color, setColor] = useState(COLORS[0])
  const [geo, setGeo] = useState(true)
  const [nameLabel, setNameLabel] = useState('Name')
  const [touched, setTouched] = useState({ api: false, prefix: false, plural: false })
  const [tried, setTried] = useState(false)

  const api = touched.api ? apiName : toApiName(label)
  const kp = touched.prefix ? prefix : label ? prefixFor(label, takenPrefixes) : ''
  const pl = touched.plural ? plural : label ? (label.endsWith('s') ? label : `${label}s`) : ''

  const errors: Record<string, string> = {}
  if (!label.trim()) errors.label = 'Give the object a name.'
  if (!/^c__[a-z][a-z0-9_]{0,39}$/.test(api)) errors.api = 'Use c__ then lower-case letters, digits and underscores.'
  else if (takenNames.includes(api)) errors.api = 'Another object already uses this name.'
  if (!/^[A-Z]{3}$/.test(kp)) errors.prefix = 'Exactly three capital letters.'
  else if (takenPrefixes.includes(kp)) errors.prefix = 'Another object uses this prefix.'
  if (!pl.trim()) errors.plural = 'Needed for lists and menus.'
  if (!nameLabel.trim()) errors.name = 'Records need a name field.'

  const reset = () => {
    setLabel(''); setPlural(''); setApiName(''); setPrefix(''); setDescription(''); setIcon('box'); setColor(COLORS[0]); setGeo(true); setNameLabel('Name')
    setTouched({ api: false, prefix: false, plural: false }); setTried(false)
  }

  const create = async () => {
    setTried(true)
    if (Object.keys(errors).length) return
    const object: ObjectDef = { type: 'object', api_name: api, label: label.trim(), plural_label: pl.trim(), description: description.trim() || undefined, key_prefix: kp, name_field: 'c__name', icon, color, behaviors: { location_aware: geo, trackable_history: true } }
    const fields: FieldDef[] = [
      { type: 'field', object: api, api_name: 'c__name', label: nameLabel.trim(), datatype: 'text', required: true, unique: false, constraints: {}, pii_class: 'none', hot: true },
    ]
    if (geo) fields.push({ type: 'field', object: api, api_name: 'c__location', label: 'Location', datatype: 'geo_point', required: false, unique: false, constraints: {}, pii_class: 'none', hot: false, help_text: 'Pick the point on the Mappls map.' })
    const form: FormDef = { type: 'form', object: api, api_name: 'c__main_form', label: `${label.trim()} form`, sections: [{ id: 'main', label: 'Details', columns: 2, fields: fields.map((f) => ({ field: f.api_name })) }] }
    const view: ListViewDef = { type: 'list_view', object: api, api_name: 'c__all', label: `All ${pl.trim().toLowerCase()}`, columns: ['c__name'], sort: { field: 'c__name', dir: 'asc' }, default_view: 'table' }
    if (await stage([object, ...fields, form, view])) {
      onClose()
      reset()
      navigate(`/studio/objects/${api}`)
    }
  }

  const e = (k: string) => (tried ? errors[k] : undefined)
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="New object"
      description="It starts with a name field, a form and a list. Nothing goes live until you publish."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={() => void create()} disabled={busy}>{busy && <Loader2 className="size-4 animate-spin" aria-hidden />} Save record type</Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Labelled label="Name (singular)" htmlFor={`${uid}-l`} error={e('label')}>
            <input id={`${uid}-l`} value={label} onChange={(ev) => setLabel(ev.target.value)} className={inputCls} placeholder="Shop visit" aria-invalid={!!e('label') || undefined} autoFocus />
          </Labelled>
          <Labelled label="Plural" htmlFor={`${uid}-p`} error={e('plural')}>
            <input id={`${uid}-p`} value={pl} onChange={(ev) => { setPlural(ev.target.value); setTouched((t) => ({ ...t, plural: true })) }} className={inputCls} placeholder="Shop visits" />
          </Labelled>
          <Labelled label="API name" htmlFor={`${uid}-a`} error={e('api')} hint="Used by the API and in rules. Cannot change after publishing.">
            <input id={`${uid}-a`} value={api} onChange={(ev) => { setApiName(ev.target.value); setTouched((t) => ({ ...t, api: true })) }} className={`${inputCls} font-mono`} aria-invalid={!!e('api') || undefined} />
          </Labelled>
          <Labelled label="Record ID prefix" htmlFor={`${uid}-k`} error={e('prefix')} hint={kp ? `IDs look like ${kp}-01J…` : 'Three capital letters'}>
            <input id={`${uid}-k`} value={kp} maxLength={3} onChange={(ev) => { setPrefix(ev.target.value.toUpperCase()); setTouched((t) => ({ ...t, prefix: true })) }} className={`${inputCls} font-mono uppercase`} aria-invalid={!!e('prefix') || undefined} />
          </Labelled>
        </div>
        <Labelled label="Description (optional)" htmlFor={`${uid}-d`}>
          <input id={`${uid}-d`} value={description} onChange={(ev) => setDescription(ev.target.value)} className={inputCls} maxLength={500} />
        </Labelled>
        <Labelled label="Name field label" htmlFor={`${uid}-n`} error={e('name')} hint="The field that names each record in lists, maps and lookups.">
          <input id={`${uid}-n`} value={nameLabel} onChange={(ev) => setNameLabel(ev.target.value)} className={inputCls} />
        </Labelled>
        <IconColorPicker icon={icon} color={color} onIcon={setIcon} onColor={setColor} />
        <Toggle id={`${uid}-g`} checked={geo} onChange={setGeo} label="Location-aware" hint="Adds a Location field picked on the Mappls map, a map view for lists, and distance rules." />
      </div>
    </Dialog>
  )
}

export function IconColorPicker({ icon, color, onIcon, onColor }: { icon: string; color: string; onIcon: (v: string) => void; onColor: (v: string) => void }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <fieldset>
        <legend className="text-sm font-medium">Icon</legend>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {Object.keys(OBJECT_ICONS).map((k) => (
            <button key={k} type="button" onClick={() => onIcon(k)} aria-pressed={icon === k} aria-label={k.replace('-', ' ')} className={`rounded-xl p-0.5 ring-2 ${icon === k ? 'ring-brand-600' : 'ring-transparent hover:ring-line'}`}>
              <ObjectIcon icon={k} color={color} size="sm" />
            </button>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="text-sm font-medium">Colour</legend>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {(COLORS.includes(color) ? COLORS : [color, ...COLORS]).map((c) => (
            <button key={c} type="button" onClick={() => onColor(c)} aria-pressed={color === c} aria-label={`Colour ${c}`} className={`size-7 rounded-full ring-2 ring-offset-2 ${color === c ? 'ring-ink-900' : 'ring-transparent'}`} style={{ backgroundColor: c }} />
          ))}
        </div>
      </fieldset>
    </div>
  )
}
