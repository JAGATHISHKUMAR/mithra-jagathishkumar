import { ArrowDown, ArrowUp, Pencil, Plus, Trash2, Undo2 } from 'lucide-react'
import { useId, useState, type ReactNode } from 'react'
import { LIST_LAYOUTS, toApiName, type FieldDef, type ListViewDef, type ObjectDef, type Snapshot, type ValidationRuleDef, type WorkflowDef } from '../../../shared/metadata.ts'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { Dialog } from '../../components/ui/Dialog'
import { inputCls } from '../sourcing/formStyles'
import { useDraft, working, type Working } from './draft'
import { Labelled, Toggle, WorkingBadge } from './StudioShell'
import { welValid } from './welCheck'
import { WelInput } from './WelInput'

export function Row<T extends { label: string; api_name: string }>({ w, detail, onEdit, onDelete }: { w: Working<T>; detail: ReactNode; onEdit: () => void; onDelete: () => void }) {
  const draft = useDraft()
  return (
    <li className={`flex flex-wrap items-center gap-3 px-4 py-3 ${w.status === 'deleting' ? 'opacity-60' : ''}`}>
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-2 text-sm font-medium">{w.def.label} <WorkingBadge status={w.status} /></p>
        <div className="mt-0.5 text-xs text-ink-500">{detail}</div>
      </div>
      {w.status === 'deleting' ? (
        <Button variant="ghost" className="!px-2 !py-1" onClick={() => w.itemId && void draft.unstage(w.itemId)}><Undo2 className="size-4" aria-hidden /> Keep</Button>
      ) : (
        <span className="flex">
          <button onClick={onEdit} className="rounded-lg p-1.5 text-ink-500 hover:bg-canvas hover:text-ink-900" aria-label={`Edit ${w.def.label}`}><Pencil className="size-4" aria-hidden /></button>
          <button onClick={onDelete} className="rounded-lg p-1.5 text-ink-500 hover:bg-red-50 hover:text-status-overdue" aria-label={`Delete ${w.def.label}`}><Trash2 className="size-4" aria-hidden /></button>
        </span>
      )}
    </li>
  )
}

// ---------- List views ----------

export function ListViewsTab({ snap, object }: { snap: Snapshot | null; object: ObjectDef }) {
  const draft = useDraft()
  const views = working<ListViewDef>(snap, draft.items, 'list_view', object.api_name)
  const fields = working<FieldDef>(snap, draft.items, 'field', object.api_name).filter((w) => w.status !== 'deleting').map((w) => w.def)
  const [editing, setEditing] = useState<ListViewDef | 'new' | null>(null)
  const label = (n: string) => fields.find((f) => f.api_name === n)?.label ?? n
  return (
    <Card className="overflow-hidden">
      <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
        <p className="text-sm text-ink-500">Saved views of records: columns, a filter, sorting, and table or Mappls map.</p>
        <Button className="!py-1.5" onClick={() => setEditing('new')}><Plus className="size-4" aria-hidden /> New view</Button>
      </div>
      {views.length === 0 ? <p className="p-4 text-sm text-ink-500">No views; lists show the name field and the first few fields.</p> : (
        <ul className="divide-y divide-line">
          {views.map((w) => (
            <Row
              key={w.key}
              w={w}
              detail={<>{LIST_LAYOUTS[w.def.default_view ?? 'table'].split(' (')[0]}{w.def.board_field && <> by {label(w.def.board_field)}</>}{w.def.date_field && <> by {label(w.def.date_field)}</>}{' · '}{w.def.columns.map(label).join(', ')}{w.def.filter && <> · filter <code>{w.def.filter}</code></>}{w.def.sort && <> · sorted by {label(w.def.sort.field)} {w.def.sort.dir === 'asc' ? '↑' : '↓'}</>}</>}
              onEdit={() => setEditing(w.def)}
              onDelete={() => void draft.stageDeletion('list_view', w.key)}
            />
          ))}
        </ul>
      )}
      {editing && <ViewDialog snap={snap} object={object} view={editing === 'new' ? null : editing} fields={fields} taken={views.map((v) => v.def.api_name)} onClose={() => setEditing(null)} />}
    </Card>
  )
}

type Layout = keyof typeof LIST_LAYOUTS

function ViewDialog({ snap, object, view, fields, taken, onClose }: { snap: Snapshot | null; object: ObjectDef; view: ListViewDef | null; fields: FieldDef[]; taken: string[]; onClose: () => void }) {
  const uid = useId()
  const draft = useDraft()
  const [label, setLabel] = useState(view?.label ?? '')
  const [columns, setColumns] = useState<string[]>(view?.columns ?? [object.name_field])
  const [filter, setFilter] = useState(view?.filter ?? '')
  const [sort, setSort] = useState(view?.sort ?? { field: object.name_field, dir: 'asc' as const })
  const [mode, setMode] = useState<Layout>(view?.default_view ?? 'table')
  const wf = working<WorkflowDef>(snap, draft.items, 'workflow', object.api_name).find((w) => w.status !== 'deleting')?.def ?? null
  const stateField = wf?.state_field
  const [boardField, setBoardField] = useState(view?.board_field ?? '')
  const [dateField, setDateField] = useState(view?.date_field ?? '')
  const [tried, setTried] = useState(false)
  const names = fields.map((f) => f.api_name)
  const geo = fields.some((f) => f.datatype === 'geo_point')
  const picklists = fields.filter((f) => f.datatype === 'picklist' && !f.fill_from)
  const dates = fields.filter((f) => f.datatype === 'date' || f.datatype === 'datetime' || (f.datatype === 'formula' && f.formula_type === 'date'))
  const layouts = (Object.keys(LIST_LAYOUTS) as Layout[]).filter((l) => l === 'table' || (l === 'map' ? geo : l === 'board' ? picklists.length > 0 : dates.length > 0))
  const api = view?.api_name ?? toApiName(label)
  const errors: Record<string, string> = {}
  if (!label.trim()) errors.label = 'Name the view.'
  else if (!view && taken.includes(api)) errors.label = 'Another view has this name.'
  if (!columns.length) errors.columns = 'Choose at least one column.'
  if (columns.length > 12) errors.columns = 'At most 12 columns.'
  if (!welValid(filter, names)) errors.filter = 'Fix the filter.'
  const layout: Layout = layouts.includes(mode) ? mode : 'table'
  if (layout === 'board' && !boardField && !stateField) errors.board = 'Choose the field whose values are the columns.'
  if (layout === 'calendar' && !dateField && !dates.length) errors.date = 'Choose the date that places each record.'

  const save = async () => {
    setTried(true)
    if (Object.keys(errors).length) return
    const def: ListViewDef = {
      type: 'list_view', object: object.api_name, api_name: api, label: label.trim(), columns, filter: filter.trim() || undefined, sort, default_view: layout,
      board_field: layout === 'board' ? boardField || undefined : undefined,
      date_field: layout === 'calendar' ? dateField || undefined : undefined,
    }
    if (await draft.stage(def)) onClose()
  }
  const e = (k: string) => (tried ? errors[k] : undefined)
  const moveCol = (i: number, d: -1 | 1) => setColumns((c) => { const n = [...c]; [n[i], n[i + d]] = [n[i + d], n[i]]; return n })
  return (
    <Dialog open wide onClose={onClose} title={view ? `Edit ${view.label}` : 'New list view'} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={() => void save()} disabled={draft.busy}>Save view</Button></>}>
      <div className="space-y-4">
        <Labelled label="Name" htmlFor={`${uid}-l`} error={e('label')}>
          <input id={`${uid}-l`} autoFocus value={label} onChange={(ev) => setLabel(ev.target.value)} className={inputCls} placeholder="Overdue this week" />
        </Labelled>
        <fieldset>
          <legend className="text-sm font-medium">Columns, in order</legend>
          {e('columns') && <p className="text-xs font-medium text-status-overdue">{e('columns')}</p>}
          <ul className="mt-1.5 space-y-1">
            {columns.map((c, i) => (
              <li key={c} className="flex items-center gap-2 rounded-lg border border-line px-3 py-1.5 text-sm">
                <span className="flex-1">{fields.find((f) => f.api_name === c)?.label ?? c}</span>
                <button type="button" disabled={i === 0} onClick={() => moveCol(i, -1)} className="rounded p-1 text-ink-500 hover:bg-canvas disabled:opacity-30" aria-label={`Move ${c} up`}><ArrowUp className="size-3.5" aria-hidden /></button>
                <button type="button" disabled={i === columns.length - 1} onClick={() => moveCol(i, 1)} className="rounded p-1 text-ink-500 hover:bg-canvas disabled:opacity-30" aria-label={`Move ${c} down`}><ArrowDown className="size-3.5" aria-hidden /></button>
                <button type="button" onClick={() => setColumns((cs) => cs.filter((x) => x !== c))} className="rounded p-1 text-ink-500 hover:bg-canvas" aria-label={`Remove column ${c}`}><Trash2 className="size-3.5" aria-hidden /></button>
              </li>
            ))}
          </ul>
          <select aria-label="Add a column" value="" onChange={(ev) => ev.target.value && setColumns((c) => [...c, ev.target.value])} className="mt-1.5 rounded-lg border border-dashed border-line bg-surface px-2.5 py-1.5 text-sm">
            <option value="">+ Add a column…</option>
            {fields.filter((f) => !columns.includes(f.api_name) && f.datatype !== 'geo_point').map((f) => <option key={f.api_name} value={f.api_name}>{f.label}</option>)}
          </select>
        </fieldset>
        <Labelled label="Filter (optional)" htmlFor={`${uid}-f`} error={e('filter')}>
          <WelInput id={`${uid}-f`} value={filter} onChange={setFilter} fields={names} fieldDefs={fields} placeholder="c__status = 'overdue' AND c__dpd > 30" />
        </Labelled>
        <div className="grid gap-4 sm:grid-cols-3">
          <Labelled label="Sort by" htmlFor={`${uid}-s`}>
            <select id={`${uid}-s`} value={sort.field} onChange={(ev) => setSort((s) => ({ ...s, field: ev.target.value }))} className={inputCls}>
              {fields.filter((f) => f.datatype !== 'geo_point' && f.datatype !== 'multi_picklist').map((f) => <option key={f.api_name} value={f.api_name}>{f.label}</option>)}
              <option value="updated_at">Last updated</option>
              <option value="created_at">Created</option>
            </select>
          </Labelled>
          <Labelled label="Direction" htmlFor={`${uid}-d`}>
            <select id={`${uid}-d`} value={sort.dir} onChange={(ev) => setSort((s) => ({ ...s, dir: ev.target.value as 'asc' | 'desc' }))} className={inputCls}>
              <option value="asc">Ascending</option><option value="desc">Descending</option>
            </select>
          </Labelled>
          <Labelled label="Opens as" htmlFor={`${uid}-m`} hint={layouts.length < 4 ? `${[!geo && 'Map needs a location field', !picklists.length && 'Board needs a choice field', !dates.length && 'Calendar needs a date field'].filter(Boolean).join('. ')}.` : undefined}>
            <select id={`${uid}-m`} value={layout} onChange={(ev) => setMode(ev.target.value as Layout)} className={inputCls}>
              {layouts.map((l) => <option key={l} value={l}>{l === 'map' ? 'Mappls map' : LIST_LAYOUTS[l]}</option>)}
            </select>
          </Labelled>
        </div>
        {layout === 'board' && (
          <Labelled label="Columns from" htmlFor={`${uid}-b`} error={e('board')} hint={stateField && (!boardField || boardField === stateField) ? 'Moving a card runs the workflow’s action, so approvals and required fields still apply.' : 'Moving a card changes this field.'}>
            <select id={`${uid}-b`} value={boardField} onChange={(ev) => setBoardField(ev.target.value)} className={inputCls}>
              {stateField ? <option value="">Workflow status ({fields.find((f) => f.api_name === stateField)?.label ?? stateField})</option> : <option value="">Choose…</option>}
              {picklists.filter((f) => f.api_name !== stateField).map((f) => <option key={f.api_name} value={f.api_name}>{f.label}</option>)}
            </select>
          </Labelled>
        )}
        {layout === 'calendar' && (
          <Labelled label="Place records by" htmlFor={`${uid}-c`} error={e('date')}>
            <select id={`${uid}-c`} value={dateField} onChange={(ev) => setDateField(ev.target.value)} className={inputCls}>
              {dates.length > 0 && <option value="">{dates[0].label} (first date field)</option>}
              {dates.slice(1).map((f) => <option key={f.api_name} value={f.api_name}>{f.label}</option>)}
            </select>
          </Labelled>
        )}
      </div>
    </Dialog>
  )
}

// ---------- Validation rules ----------

export function RulesTab({ snap, object }: { snap: Snapshot | null; object: ObjectDef }) {
  const draft = useDraft()
  const rules = working<ValidationRuleDef>(snap, draft.items, 'validation_rule', object.api_name)
  const fields = working<FieldDef>(snap, draft.items, 'field', object.api_name).filter((w) => w.status !== 'deleting').map((w) => w.def)
  const [editing, setEditing] = useState<ValidationRuleDef | 'new' | null>(null)
  return (
    <Card className="overflow-hidden">
      <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
        <p className="text-sm text-ink-500">A record is refused, in the app and the API alike, when a rule's condition is TRUE.</p>
        <Button className="!py-1.5" onClick={() => setEditing('new')}><Plus className="size-4" aria-hidden /> New rule</Button>
      </div>
      {rules.length === 0 ? <p className="p-4 text-sm text-ink-500">No validation rules.</p> : (
        <ul className="divide-y divide-line">
          {rules.map((w) => (
            <Row
              key={w.key}
              w={w}
              detail={<>{!w.def.active && <span className="font-medium text-amber-800">Inactive · </span>}<code>{w.def.error_when}</code> → “{w.def.message}”</>}
              onEdit={() => setEditing(w.def)}
              onDelete={() => void draft.stageDeletion('validation_rule', w.key)}
            />
          ))}
        </ul>
      )}
      {editing && <RuleDialog object={object} rule={editing === 'new' ? null : editing} fields={fields} taken={rules.map((r) => r.def.api_name)} onClose={() => setEditing(null)} />}
    </Card>
  )
}

function RuleDialog({ object, rule, fields, taken, onClose }: { object: ObjectDef; rule: ValidationRuleDef | null; fields: FieldDef[]; taken: string[]; onClose: () => void }) {
  const uid = useId()
  const draft = useDraft()
  const [label, setLabel] = useState(rule?.label ?? '')
  const [when, setWhen] = useState(rule?.error_when ?? '')
  const [message, setMessage] = useState(rule?.message ?? '')
  const [field, setField] = useState(rule?.field ?? '')
  const [active, setActive] = useState(rule?.active ?? true)
  const [tried, setTried] = useState(false)
  const names = fields.map((f) => f.api_name)
  const api = rule?.api_name ?? toApiName(label)
  const errors: Record<string, string> = {}
  if (!label.trim()) errors.label = 'Name the rule.'
  else if (!rule && taken.includes(api)) errors.label = 'Another rule has this name.'
  if (!when.trim()) errors.when = 'Write the condition that makes a record invalid.'
  else if (!welValid(when, names)) errors.when = 'Fix the condition.'
  if (!message.trim()) errors.message = 'Tell people how to fix it.'

  const save = async () => {
    setTried(true)
    if (Object.keys(errors).length) return
    const def: ValidationRuleDef = { type: 'validation_rule', object: object.api_name, api_name: api, label: label.trim(), error_when: when.trim(), message: message.trim(), field: field || undefined, active }
    if (await draft.stage(def)) onClose()
  }
  const e = (k: string) => (tried ? errors[k] : undefined)
  return (
    <Dialog open wide onClose={onClose} title={rule ? `Edit ${rule.label}` : 'New validation rule'} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={() => void save()} disabled={draft.busy}>Save rule</Button></>}>
      <div className="space-y-4">
        <Labelled label="Name" htmlFor={`${uid}-l`} error={e('label')}>
          <input id={`${uid}-l`} autoFocus value={label} onChange={(ev) => setLabel(ev.target.value)} className={inputCls} placeholder="Visit must be near the customer" />
        </Labelled>
        <Labelled label="Refuse the record when" htmlFor={`${uid}-w`} error={e('when')}>
          <WelInput id={`${uid}-w`} value={when} onChange={setWhen} fields={names} fieldDefs={fields} rows={3} placeholder="DISTANCE(c__checkin_location, c__customer_location) > 200" />
        </Labelled>
        <Labelled label="Message" htmlFor={`${uid}-m`} error={e('message')} hint="Shown to the person saving. Say what to do.">
          <input id={`${uid}-m`} value={message} maxLength={200} onChange={(ev) => setMessage(ev.target.value)} className={inputCls} />
        </Labelled>
        <Labelled label="Show the message next to" htmlFor={`${uid}-f`}>
          <select id={`${uid}-f`} value={field} onChange={(ev) => setField(ev.target.value)} className={inputCls}>
            <option value="">The top of the form</option>
            {fields.map((f) => <option key={f.api_name} value={f.api_name}>{f.label}</option>)}
          </select>
        </Labelled>
        <Toggle id={`${uid}-a`} checked={active} onChange={setActive} label="Active" hint="Inactive rules are kept but not checked." />
      </div>
    </Dialog>
  )
}
