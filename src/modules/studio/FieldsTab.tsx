import { Lock, Pencil, Plus, Trash2, Undo2, X } from 'lucide-react'
import { useId, useState } from 'react'
import { DATATYPE_KEYS, DATATYPES, fillCompatible, FORMULA_TYPES, isCalculated, LINE_COLUMN_TYPES, LINE_ROWS_MAX, PII_CLASSES, SCORABLE_DATATYPES, SCORE_OUTPUTS, toApiName, WIDENINGS, type Datatype, type FieldDef, type FormDef, type LineColumn, type LineColumnType, type ListViewDef, type ObjectDef, type PicklistValue, type Snapshot } from '../../../shared/metadata.ts'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { Dialog } from '../../components/ui/Dialog'
import { inputCls } from '../sourcing/formStyles'
import { useDraft, working, type Working } from './draft'
import { COLORS } from './colors'
import { Labelled, Toggle, WorkingBadge } from './StudioShell'
import { WelInput } from './WelInput'
import { describeWel } from './conditions'
import { WhereUsed } from './WhereUsed'

export function FieldsTab({ snap, object }: { snap: Snapshot | null; object: ObjectDef }) {
  const draft = useDraft()
  const fields = working<FieldDef>(snap, draft.items, 'field', object.api_name)
  const forms = working<FormDef>(snap, draft.items, 'form', object.api_name)
  const views = working<ListViewDef>(snap, draft.items, 'list_view', object.api_name)
  const objects = working<ObjectDef>(snap, draft.items, 'object').filter((o) => o.status !== 'deleting').map((o) => o.def)
  const [editing, setEditing] = useState<FieldDef | 'new' | null>(null)
  const [deleting, setDeleting] = useState<Working<FieldDef> | null>(null)

  /** Deleting a field also takes it off forms and list views, staged in the same changeset. */
  const remove = async (f: FieldDef) => {
    const prunedForms = forms
      .filter((w) => w.status !== 'deleting' && w.def.sections.some((s) => s.fields.some((p) => p.field === f.api_name)))
      .map((w) => ({ ...w.def, sections: w.def.sections.map((s) => ({ ...s, fields: s.fields.filter((p) => p.field !== f.api_name) })) }))
    const prunedViews = views
      .filter((w) => w.status !== 'deleting' && (w.def.columns.includes(f.api_name) || w.def.sort?.field === f.api_name))
      .map((w) => {
        const columns = w.def.columns.filter((c) => c !== f.api_name)
        return { ...w.def, columns: columns.length ? columns : [object.name_field], sort: w.def.sort?.field === f.api_name ? undefined : w.def.sort }
      })
    if (prunedForms.length || prunedViews.length) await draft.stage([...prunedForms, ...prunedViews])
    await draft.stageDeletion('field', `${object.api_name}.${f.api_name}`)
    setDeleting(null)
  }

  return (
    <Card className="overflow-hidden">
      <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
        <p className="text-sm text-ink-500">{fields.filter((f) => f.status !== 'deleting').length} fields</p>
        <Button className="!py-1.5" onClick={() => setEditing('new')}><Plus className="size-4" aria-hidden /> New field</Button>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-canvas text-left text-xs font-semibold uppercase tracking-wide text-ink-500">
            <tr>
              <th scope="col" className="w-10 py-2 pl-4 pr-1 text-right sm:px-4">#</th>
              <th scope="col" className="px-2 py-2 sm:px-4">Label</th>
              <th scope="col" className="hidden px-4 py-2 2xl:table-cell">API name</th>
              <th scope="col" className="px-2 py-2 sm:px-4">Type</th>
              <th scope="col" className="hidden px-4 py-2 md:table-cell">Rules</th>
              <th scope="col" className="px-4 py-2"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {fields.map((w, n) => {
              const f = w.def
              const isName = f.api_name === object.name_field
              const tags = [isName && 'Record name', f.required && 'Required', f.unique && 'No duplicates', f.pii_class !== 'none' && PII_CLASSES[f.pii_class].split(' (')[0]].filter((t): t is string => !!t)
              const chips = <span className="flex flex-wrap gap-1">{tags.map((t) => <span key={t} className="whitespace-nowrap rounded-full bg-canvas px-2 py-0.5 text-xs text-ink-700 ring-1 ring-inset ring-line">{t}</span>)}</span>
              return (
                <tr key={w.key} className={w.status === 'deleting' ? 'opacity-60' : ''}>
                  <td className="py-2.5 pl-4 pr-1 text-right tabular-nums text-ink-500 sm:px-4">{n + 1}</td>
                  <td className="px-2 py-2.5 sm:px-4">
                    <span className="flex items-center gap-2 font-medium">{f.label} <WorkingBadge status={w.status} /></span>
                    {tags.length > 0 && <span className="mt-1 block md:hidden">{chips}</span>}
                  </td>
                  <td className="hidden px-4 py-2.5 font-mono text-xs text-ink-700 2xl:table-cell">{f.api_name}</td>
                  <td className="px-2 py-2.5 sm:whitespace-nowrap sm:px-4">{DATATYPES[f.datatype].label}{f.datatype === 'formula' ? ` (${FORMULA_TYPES[f.formula_type ?? 'number'].toLowerCase()})` : ''}{f.datatype === 'score' && f.score ? ` (${SCORE_OUTPUTS[f.score.output].toLowerCase()})` : ''}{f.scoring ? ` · scored ${f.scoring.weight}${f.scoring.critical ? ', critical' : ''}` : ''}{f.datatype === 'lookup' && f.lookup_object ? ` → ${objects.find((o) => o.api_name === f.lookup_object)?.label ?? f.lookup_object}` : ''}{f.datatype === 'line_items' && f.table ? ` (${f.table.columns.length} column${f.table.columns.length === 1 ? '' : 's'})` : ''}{f.fill_from ? ` · from ${fields.find((x) => x.def.api_name === f.fill_from!.lookup)?.def.label ?? f.fill_from.lookup}` : ''}</td>
                  <td className="hidden px-4 py-2.5 md:table-cell">
                    {tags.length ? chips : <span className="text-ink-500">—</span>}
                  </td>
                  <td className="whitespace-nowrap py-2.5 pl-1 pr-3 text-right sm:px-4">
                    {w.status === 'deleting' ? (
                      <Button variant="ghost" className="!px-2 !py-1" onClick={() => w.itemId && void draft.unstage(w.itemId)}><Undo2 className="size-4" aria-hidden /> Keep</Button>
                    ) : (
                      <>
                        <button onClick={() => setEditing(f)} className="rounded-lg p-1.5 text-ink-500 hover:bg-canvas hover:text-ink-900" aria-label={`Edit ${f.label}`}><Pencil className="size-4" aria-hidden /></button>
                        {isName ? (
                          <span className="inline-grid size-7 place-items-center text-ink-300" title="The name field cannot be deleted; choose another name field in Settings first."><Lock className="size-4" aria-label="Name field, cannot be deleted" /></span>
                        ) : (
                          <button onClick={() => setDeleting(w)} className="rounded-lg p-1.5 text-ink-500 hover:bg-red-50 hover:text-status-overdue" aria-label={`Delete ${f.label}`}><Trash2 className="size-4" aria-hidden /></button>
                        )}
                      </>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {editing && (
        <FieldDialog
          key={editing === 'new' ? 'new' : editing.api_name}
          object={object}
          field={editing === 'new' ? null : editing}
          published={editing !== 'new' && !!snap?.fields[object.api_name]?.some((f) => f.api_name === editing.api_name)}
          taken={fields.map((f) => f.def.api_name)}
          siblings={fields.filter((w) => w.status !== 'deleting').map((w) => w.def)}
          snap={snap}
          objects={objects}
          onClose={() => setEditing(null)}
          onSave={async (f) => {
            const toStage: (FieldDef | FormDef)[] = [f]
            // New fields go onto the first form so field users see them straight away.
            if (editing === 'new') {
              const form = forms.find((w) => w.status !== 'deleting')
              if (form) toStage.push({ ...form.def, sections: form.def.sections.map((s, i) => (i === 0 ? { ...s, fields: [...s.fields, { field: f.api_name }] } : s)) })
            }
            if (await draft.stage(toStage)) setEditing(null)
          }}
          busy={draft.busy}
        />
      )}
      <Dialog
        open={!!deleting}
        onClose={() => setDeleting(null)}
        title={`Delete ${deleting?.def.label ?? 'field'}?`}
        description="Deleted when you publish. It is also taken off forms and list views."
        footer={
          <>
            <Button variant="secondary" onClick={() => setDeleting(null)}>Cancel</Button>
            <Button className="!bg-status-overdue hover:!bg-red-700" onClick={() => deleting && void remove(deleting.def)}>Delete field</Button>
          </>
        }
      >
        <p className="text-sm text-ink-700">Values already stored stay in each record but are no longer shown or editable. Rolling back that publish brings the field and its values back. Its API name is never reused.</p>
        {deleting && snap && <div className="mt-3"><WhereUsed snap={snap} object={object.api_name} field={deleting.def.api_name} /></div>}
      </Dialog>
    </Card>
  )
}

type Draft = Omit<FieldDef, 'default'> & { default?: string | number | boolean }

function FieldDialog({ object, field, published, taken, siblings, snap, objects, onClose, onSave, busy }: { object: ObjectDef; field: FieldDef | null; published: boolean; taken: string[]; siblings: FieldDef[]; snap: Snapshot | null; objects: ObjectDef[]; onClose: () => void; onSave: (f: FieldDef) => Promise<void>; busy: boolean }) {
  const uid = useId()
  const [d, setD] = useState<Draft>(
    field ?? { type: 'field', object: object.api_name, api_name: '', label: '', datatype: 'text', required: false, unique: false, constraints: {}, pii_class: 'none', hot: false },
  )
  const [apiTouched, setApiTouched] = useState(!!field)
  const [tried, setTried] = useState(false)
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }))
  const api = apiTouched ? d.api_name : toApiName(d.label)
  const original = field?.datatype
  const allowedTypes: Datatype[] = published && original ? [original, ...(WIDENINGS[original] ?? [])] : DATATYPE_KEYS
  const pick = d.datatype === 'picklist' || d.datatype === 'multi_picklist'

  const errors: Record<string, string> = {}
  if (!d.label.trim()) errors.label = 'Give the field a label.'
  if (!/^c__[a-z][a-z0-9_]{0,39}$/.test(api) && !(field && api === field.api_name)) errors.api = 'Use c__ then lower-case letters, digits and underscores.'
  else if (!field && taken.includes(api)) errors.api = 'This object already has a field with this name.'
  if (pick && !(d.picklist_values ?? []).length) errors.picklist = 'Add at least one value.'
  if (pick && new Set((d.picklist_values ?? []).map((p) => p.value)).size !== (d.picklist_values ?? []).length) errors.picklist = 'Values must be different from each other.'
  if (d.datatype === 'lookup' && !d.lookup_object) errors.lookup = 'Choose the object this field links to.'
  const calc = d.datatype === 'formula'
  const scoreField = d.datatype === 'score'
  /** Nobody types it: a formula or a score. */
  const derived = calc || scoreField
  const photo = d.datatype === 'photo'
  const scorable = SCORABLE_DATATYPES.includes(d.datatype)
  const sc = scorable ? d.scoring : undefined
  // A formula sees the object's other fields, never another calculated one.
  const plain = siblings.filter((x) => !isCalculated(x) && x.api_name !== api)
  const scoredSiblings = siblings.filter((x) => x.scoring && x.api_name !== api)
  if (calc && !d.formula?.trim()) errors.formula = 'Write the formula.'
  if (scoreField && !scoredSiblings.length) errors.score = 'No field of this object is scored yet: turn on scoring for the checklist questions first.'
  if (sc && d.datatype === 'picklist' && !sc.pass?.length) errors.scoring = 'Tick at least one answer that passes.'
  if (sc && (d.datatype === 'number' || d.datatype === 'percent') && sc.pass_min === undefined && sc.pass_max === undefined) errors.scoring = 'Give the lowest or highest passing value, or both.'
  if (sc && sc.pass_min !== undefined && sc.pass_max !== undefined && sc.pass_min > sc.pass_max) errors.scoring = 'The passing range starts above where it ends.'
  if (sc && !(sc.weight >= 1 && sc.weight <= 100)) errors.scoring = 'The weight is a whole number from 1 to 100.'
  if (photo && d.capture?.min !== undefined && d.capture.max !== undefined && d.capture.min > d.capture.max) errors.capture = 'The least number of photos is more than the most.'
  const rows = d.datatype === 'line_items'
  const cols = d.table?.columns ?? []
  if (rows) {
    if (!cols.length) errors.table = 'Add at least one column.'
    else if (cols.some((c) => !c.label.trim())) errors.table = 'Give every column a name.'
    else if (new Set(cols.map((c) => c.key)).size !== cols.length) errors.table = 'Two columns have the same name.'
    else if (cols.some((c) => c.datatype === 'picklist' && !c.options?.length)) errors.table = 'Pick-one columns need their choices.'
    else if (cols.every((c) => c.formula)) errors.table = 'At least one column must be typed in.'
  }
  // Filled from the linked record: a lookup of this object, and a field of its record that fits this one.
  const draftCtx = useDraft()
  const lookups = siblings.filter((x) => x.datatype === 'lookup' && x.lookup_object && x.api_name !== api && !x.fill_from)
  const fillable = !derived && !photo && !rows && d.datatype !== 'signature'
  const ff = fillable ? d.fill_from : undefined
  const sourceObject = ff ? lookups.find((x) => x.api_name === ff.lookup)?.lookup_object : undefined
  const sourceFields = sourceObject ? working<FieldDef>(snap, draftCtx.items, 'field', sourceObject).filter((w) => w.status !== 'deleting').map((w) => w.def) : []
  const fits = sourceFields.filter((s) => fillCompatible(s, { datatype: d.datatype, lookup_object: d.lookup_object, picklist_values: d.picklist_values }))
  if (ff && (!ff.lookup || !ff.field)) errors.fill = 'Choose the link and the field to copy.'
  else if (ff && !fits.some((s) => s.api_name === ff.field)) errors.fill = 'That field does not fit this one; make both the same kind.'

  const save = async () => {
    setTried(true)
    if (Object.keys(errors).length) return
    const out: FieldDef = {
      type: 'field',
      object: object.api_name,
      api_name: api,
      label: d.label.trim(),
      datatype: d.datatype,
      required: derived ? false : d.required,
      unique: derived || photo || rows || d.datatype === 'signature' ? false : d.unique,
      hot: d.hot || d.unique,
      formula: calc ? d.formula?.trim() : undefined,
      formula_type: calc ? (d.formula_type ?? 'number') : undefined,
      capture: photo && d.capture && Object.values(d.capture).some((v) => v !== undefined && v !== false) ? d.capture : undefined,
      scoring: sc ? {
        weight: sc.weight,
        ...(d.datatype === 'picklist' ? { pass: sc.pass, ...(sc.na?.length ? { na: sc.na } : {}) } : {}),
        ...(d.datatype === 'number' || d.datatype === 'percent' ? { pass_min: sc.pass_min, pass_max: sc.pass_max } : {}),
        ...(sc.critical ? { critical: true } : {}),
      } : undefined,
      score: scoreField ? { output: d.score?.output ?? 'percent', ...(d.score?.output === 'result' && d.score.pass_mark !== undefined ? { pass_mark: d.score.pass_mark } : {}) } : undefined,
      help_text: d.help_text?.trim() || undefined,
      constraints: Object.fromEntries(Object.entries(d.constraints ?? {}).filter(([, v]) => v !== undefined && !Number.isNaN(v))),
      pii_class: d.pii_class,
      picklist_values: pick ? d.picklist_values : undefined,
      lookup_object: d.datatype === 'lookup' ? d.lookup_object : undefined,
      table: rows ? { columns: cols.map((c) => ({ ...c, label: c.label.trim(), required: c.formula ? undefined : c.required || undefined, options: c.datatype === 'picklist' ? c.options : undefined, formula: (c.datatype === 'number' || c.datatype === 'currency') && c.formula?.trim() ? c.formula.trim() : undefined })), max_rows: d.table?.max_rows ?? 50 } : undefined,
      fill_from: ff,
      managers_only: !derived && d.managers_only ? true : undefined,
      default: derived || photo || rows || ff || d.datatype === 'signature' || d.default === '' || d.default === undefined ? undefined : d.datatype === 'checkbox' ? d.default === true || d.default === 'true' : ['number', 'currency', 'percent'].includes(d.datatype) ? Number(d.default) : String(d.default),
    }
    await onSave(out)
  }

  const e = (k: string) => (tried ? errors[k] : undefined)
  const pv = d.picklist_values ?? []
  const setPv = (next: PicklistValue[]) => set('picklist_values', next)
  const numberish = ['number', 'currency', 'percent'].includes(d.datatype)

  return (
    <Dialog
      open
      wide
      onClose={onClose}
      title={field ? `Edit ${field.label}` : 'New field'}
      description={`On ${object.label}. Goes live when you publish.`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={() => void save()} disabled={busy}>Save field</Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Labelled label="Label" htmlFor={`${uid}-l`} error={e('label')}>
            <input id={`${uid}-l`} autoFocus value={d.label} onChange={(ev) => set('label', ev.target.value)} className={inputCls} aria-invalid={!!e('label') || undefined} />
          </Labelled>
          <Labelled label="API name" htmlFor={`${uid}-a`} error={e('api')} hint={field ? 'Fixed after the field is created.' : 'Used in rules, filters and the API.'}>
            <input id={`${uid}-a`} value={api} disabled={!!field} onChange={(ev) => { set('api_name', ev.target.value); setApiTouched(true) }} className={`${inputCls} font-mono`} aria-invalid={!!e('api') || undefined} />
          </Labelled>
          <Labelled label="Type" htmlFor={`${uid}-t`} hint={published ? 'Published fields can only widen (e.g. text → long text); otherwise create a new field.' : DATATYPES[d.datatype].hint}>
            <select id={`${uid}-t`} value={d.datatype} onChange={(ev) => set('datatype', ev.target.value as Datatype)} className={inputCls}>
              {allowedTypes.map((t) => <option key={t} value={t}>{DATATYPES[t].label}</option>)}
            </select>
          </Labelled>
          <Labelled label="Personal data" htmlFor={`${uid}-pii`} hint="Classifies the field for privacy reviews and exports.">
            <select id={`${uid}-pii`} value={d.pii_class} onChange={(ev) => set('pii_class', ev.target.value as FieldDef['pii_class'])} className={inputCls}>
              {Object.entries(PII_CLASSES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Labelled>
        </div>

        {d.datatype === 'lookup' && (
          <Labelled label="Links to" htmlFor={`${uid}-lk`} error={e('lookup')}>
            <select id={`${uid}-lk`} value={d.lookup_object ?? ''} disabled={published} onChange={(ev) => set('lookup_object', ev.target.value || undefined)} className={inputCls} aria-invalid={!!e('lookup') || undefined}>
              <option value="">Choose an object…</option>
              {objects.map((o) => <option key={o.api_name} value={o.api_name}>{o.label}</option>)}
            </select>
          </Labelled>
        )}

        {rows && (
          <LineColumnsEditor
            columns={cols}
            maxRows={d.table?.max_rows ?? 50}
            error={e('table')}
            onChange={(columns, max_rows) => set('table', { columns, max_rows })}
            fieldApi={api}
          />
        )}

        {fillable && lookups.length > 0 && (
          <fieldset className="rounded-xl bg-canvas p-3">
            <legend className="text-sm font-medium">Filled from a linked record</legend>
            <Toggle id={`${uid}-ff`} checked={!!ff} onChange={(v) => set('fill_from', v ? { lookup: lookups[0].api_name, field: '' } : undefined)} label="Copy this from the record a lookup links to" hint="Copied when the record is saved with that link set or changed. Nobody types it." />
            {ff && (
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                {e('fill') && <p role="alert" className="text-xs font-medium text-status-overdue sm:col-span-2">{e('fill')}</p>}
                <Labelled label="Through" htmlFor={`${uid}-ffl`}>
                  <select id={`${uid}-ffl`} value={ff.lookup} onChange={(ev) => set('fill_from', { lookup: ev.target.value, field: '' })} className={inputCls}>
                    {lookups.map((x) => <option key={x.api_name} value={x.api_name}>{x.label} ({objects.find((o) => o.api_name === x.lookup_object)?.label ?? x.lookup_object})</option>)}
                  </select>
                </Labelled>
                <Labelled label="Copy its" htmlFor={`${uid}-fff`} hint={fits.length ? undefined : `${objects.find((o) => o.api_name === sourceObject)?.label ?? 'That record'} has no field of this kind.`}>
                  <select id={`${uid}-fff`} value={ff.field} onChange={(ev) => set('fill_from', { ...ff, field: ev.target.value })} className={inputCls} aria-invalid={!!e('fill') || undefined}>
                    <option value="">Choose a field…</option>
                    {fits.map((s) => <option key={s.api_name} value={s.api_name}>{s.label}</option>)}
                  </select>
                </Labelled>
              </div>
            )}
          </fieldset>
        )}

        {calc && (
          <div className="space-y-3 rounded-xl bg-canvas p-3">
            {siblings.some((x) => x.datatype === 'line_items') && <p className="text-xs text-ink-700">Totals of line items: SUM_OF({siblings.find((x) => x.datatype === 'line_items')!.api_name}, "{siblings.find((x) => x.datatype === 'line_items')!.table?.columns.find((c) => c.datatype === 'number' || c.datatype === 'currency')?.key ?? 'amount'}") adds up a column; COUNT_OF(…) counts the rows.</p>}
            <Labelled label="It produces" htmlFor={`${uid}-ft`} hint="Worked out on every save, and for existing records when you publish.">
              <select id={`${uid}-ft`} value={d.formula_type ?? 'number'} disabled={published} onChange={(ev) => set('formula_type', ev.target.value as FieldDef['formula_type'])} className={inputCls}>
                {Object.entries(FORMULA_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </Labelled>
            <Labelled label="Formula" htmlFor={`${uid}-fx`} error={e('formula')} hint={`For example: ${plain.find((x) => ['number', 'currency'].includes(x.datatype))?.api_name ?? 'c__quantity'} * 1.18, or IF(c__result = 'Fail', 0, 10). Uses the other fields; not other calculated ones.`}>
              <WelInput id={`${uid}-fx`} value={d.formula ?? ''} onChange={(v) => set('formula', v)} fields={plain.map((x) => x.api_name)} placeholder="c__amount * 0.18" />
            </Labelled>
            {d.formula?.trim() && <p className="text-xs text-ink-500">Reads as: {describeWel(d.formula, plain)}</p>}
          </div>
        )}

        {scoreField && (
          <div className="space-y-3 rounded-xl bg-canvas p-3">
            {e('score') && <p role="alert" className="text-xs font-medium text-status-overdue">{e('score')}</p>}
            <div className="grid gap-3 sm:grid-cols-2">
              <Labelled label="It shows" htmlFor={`${uid}-so`} hint="Worked out on every save, and for existing records when you publish.">
                <select id={`${uid}-so`} value={d.score?.output ?? 'percent'} onChange={(ev) => set('score', { ...d.score, output: ev.target.value as 'percent' | 'result' })} className={inputCls}>
                  {Object.entries(SCORE_OUTPUTS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </Labelled>
              {d.score?.output === 'result' && (
                <Labelled label="Pass mark (%)" htmlFor={`${uid}-pm`} hint="Below this, the inspection fails. A failed critical question fails it whatever the score.">
                  <input id={`${uid}-pm`} type="number" min={0} max={100} value={d.score?.pass_mark ?? ''} placeholder="80" onChange={(ev) => set('score', { output: 'result', pass_mark: ev.target.value === '' ? undefined : Number(ev.target.value) })} className={inputCls} />
                </Labelled>
              )}
            </div>
            <p className="text-xs text-ink-700">
              {scoredSiblings.length ? <>Adds up {scoredSiblings.length} scored question{scoredSiblings.length === 1 ? '' : 's'}: {scoredSiblings.map((x) => `${x.label} (${x.scoring!.weight}${x.scoring!.critical ? ', critical' : ''})`).join(', ')}. Unanswered and “not applicable” answers are left out.</> : 'Turn on scoring for the questions it should add up (yes/no, dropdown or number questions).'}
            </p>
          </div>
        )}

        {scorable && (
          <fieldset className="rounded-xl bg-canvas p-3">
            <legend className="text-sm font-medium">Checklist scoring</legend>
            <Toggle id={`${uid}-sc`} checked={!!sc} onChange={(v) => set('scoring', v ? { weight: 10, ...(d.datatype === 'picklist' ? { pass: [] } : {}) } : undefined)} label="Scored question" hint="Counts towards the object's score fields (Bible §30.2)." />
            {sc && (
              <div className="mt-3 space-y-3">
                {e('scoring') && <p role="alert" className="text-xs font-medium text-status-overdue">{e('scoring')}</p>}
                <div className="grid gap-3 sm:grid-cols-2">
                  <Labelled label="Weight (1–100)" htmlFor={`${uid}-w`} hint="What a passing answer is worth.">
                    <input id={`${uid}-w`} type="number" min={1} max={100} value={sc.weight} onChange={(ev) => set('scoring', { ...sc, weight: Number(ev.target.value) })} className={inputCls} />
                  </Labelled>
                  <Toggle id={`${uid}-crit`} checked={!!sc.critical} onChange={(v) => set('scoring', { ...sc, critical: v || undefined })} label="Critical" hint="Failing it fails the whole inspection, whatever the score." />
                </div>
                {d.datatype === 'checkbox' && <p className="text-xs text-ink-700">Passes when ticked; not ticked counts as a fail.</p>}
                {d.datatype === 'picklist' && (
                  <table className="w-full text-sm">
                    <thead><tr className="text-left text-xs text-ink-500"><th className="py-1 font-medium">Answer</th><th className="py-1 font-medium">Passes</th><th className="py-1 font-medium">Not applicable</th></tr></thead>
                    <tbody>
                      {pv.filter((p) => p.value).map((p) => {
                        const pass = !!sc.pass?.includes(p.value)
                        const na = !!sc.na?.includes(p.value)
                        return (
                          <tr key={p.value} className="border-t border-line">
                            <td className="py-1.5">{p.label}</td>
                            <td className="py-1.5"><input type="checkbox" aria-label={`${p.label} passes`} checked={pass} onChange={(ev) => set('scoring', { ...sc, pass: ev.target.checked ? [...(sc.pass ?? []), p.value] : (sc.pass ?? []).filter((x) => x !== p.value), na: (sc.na ?? []).filter((x) => x !== p.value) })} /></td>
                            <td className="py-1.5"><input type="checkbox" aria-label={`${p.label} is not applicable`} checked={na} onChange={(ev) => set('scoring', { ...sc, na: ev.target.checked ? [...(sc.na ?? []), p.value] : (sc.na ?? []).filter((x) => x !== p.value), pass: (sc.pass ?? []).filter((x) => x !== p.value) })} /></td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                )}
                {(d.datatype === 'number' || d.datatype === 'percent') && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Labelled label="Passes from" htmlFor={`${uid}-pmn`} hint="Lowest passing value (optional)."><input id={`${uid}-pmn`} type="number" value={sc.pass_min ?? ''} onChange={(ev) => set('scoring', { ...sc, pass_min: ev.target.value === '' ? undefined : Number(ev.target.value) })} className={inputCls} /></Labelled>
                    <Labelled label="Passes up to" htmlFor={`${uid}-pmx`} hint="Highest passing value (optional)."><input id={`${uid}-pmx`} type="number" value={sc.pass_max ?? ''} onChange={(ev) => set('scoring', { ...sc, pass_max: ev.target.value === '' ? undefined : Number(ev.target.value) })} className={inputCls} /></Labelled>
                  </div>
                )}
              </div>
            )}
          </fieldset>
        )}

        {photo && (
          <fieldset className="rounded-xl bg-canvas p-3">
            <legend className="text-sm font-medium">Evidence rules</legend>
            {e('capture') && <p role="alert" className="text-xs font-medium text-status-overdue">{e('capture')}</p>}
            <div className="mt-1 grid gap-3 sm:grid-cols-2">
              <Labelled label="At least (photos)" htmlFor={`${uid}-pmin`}><input id={`${uid}-pmin`} type="number" min={0} max={10} value={d.capture?.min ?? ''} onChange={(ev) => set('capture', { ...d.capture, min: ev.target.value === '' ? undefined : Number(ev.target.value) })} className={inputCls} /></Labelled>
              <Labelled label="At most (photos)" htmlFor={`${uid}-pmax`}><input id={`${uid}-pmax`} type="number" min={1} max={10} value={d.capture?.max ?? ''} placeholder="10" onChange={(ev) => set('capture', { ...d.capture, max: ev.target.value === '' ? undefined : Number(ev.target.value) })} className={inputCls} /></Labelled>
              <Toggle id={`${uid}-geo`} checked={!!d.capture?.geotag_required} onChange={(v) => set('capture', { ...d.capture, geotag_required: v || undefined })} label="Location on every photo" hint="Refused without the device's position." />
              <Toggle id={`${uid}-cam`} checked={!!d.capture?.camera_only} onChange={(v) => set('capture', { ...d.capture, camera_only: v || undefined })} label="Camera only" hint="Opens the camera on phones instead of the gallery." />
            </div>
          </fieldset>
        )}

        {pick && (
          <fieldset>
            <legend className="text-sm font-medium">Values</legend>
            {e('picklist') && <p className="text-xs font-medium text-status-overdue">{e('picklist')}</p>}
            <ul className="mt-1.5 space-y-1.5">
              {pv.map((p, i) => (
                <li key={i} className="flex items-center gap-2">
                  <input aria-label={`Value ${i + 1} label`} value={p.label} onChange={(ev) => setPv(pv.map((x, j) => (j === i ? { ...x, label: ev.target.value, value: field?.picklist_values?.some((o) => o.value === x.value) ? x.value : ev.target.value.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') } : x)))} className={`${inputCls} !mt-0`} placeholder="Label" />
                  <code className="w-32 shrink-0 truncate text-xs text-ink-500" title="Stored value">{p.value || '—'}</code>
                  <select aria-label={`Value ${i + 1} colour`} value={p.color ?? ''} onChange={(ev) => setPv(pv.map((x, j) => (j === i ? { ...x, color: ev.target.value || undefined } : x)))} className="rounded-lg border border-line bg-surface px-2 py-2 text-sm" style={{ color: p.color }}>
                    <option value="">No colour</option>
                    {[...COLORS, '#16a34a', '#dc2626'].map((c) => <option key={c} value={c} style={{ color: c }}>● {c}</option>)}
                  </select>
                  <button type="button" onClick={() => setPv(pv.filter((_, j) => j !== i))} aria-label={`Remove ${p.label || 'value'}`} className="rounded-lg p-1.5 text-ink-500 hover:bg-canvas"><X className="size-4" aria-hidden /></button>
                </li>
              ))}
            </ul>
            <Button type="button" variant="ghost" className="mt-1.5 !px-2.5 !py-1" onClick={() => setPv([...pv, { value: '', label: '' }])}><Plus className="size-4" aria-hidden /> Add value</Button>
            {published && <p className="text-xs text-ink-500">Removing a value that records use gives a warning when you publish; those records keep the old value.</p>}
          </fieldset>
        )}

        {(numberish || d.datatype === 'text' || d.datatype === 'long_text') && (
          <div className="grid gap-4 sm:grid-cols-3">
            {numberish ? (
              <>
                <Labelled label="Minimum" htmlFor={`${uid}-min`}><input id={`${uid}-min`} type="number" value={d.constraints?.min ?? ''} onChange={(ev) => set('constraints', { ...d.constraints, min: ev.target.value === '' ? undefined : Number(ev.target.value) })} className={inputCls} /></Labelled>
                <Labelled label="Maximum" htmlFor={`${uid}-max`}><input id={`${uid}-max`} type="number" value={d.constraints?.max ?? ''} onChange={(ev) => set('constraints', { ...d.constraints, max: ev.target.value === '' ? undefined : Number(ev.target.value) })} className={inputCls} /></Labelled>
              </>
            ) : (
              <Labelled label="Maximum length" htmlFor={`${uid}-ml`}><input id={`${uid}-ml`} type="number" min={1} value={d.constraints?.max_length ?? ''} onChange={(ev) => set('constraints', { ...d.constraints, max_length: ev.target.value === '' ? undefined : Number(ev.target.value) })} className={inputCls} /></Labelled>
            )}
          </div>
        )}

        {!['geo_point', 'lookup', 'multi_picklist', 'long_text', 'photo', 'signature', 'formula', 'score', 'line_items'].includes(d.datatype) && !ff && (
          <Labelled label="Default value (optional)" htmlFor={`${uid}-def`} hint="Filled in on new records; also used to fill existing records when you make a field required.">
            {d.datatype === 'checkbox' ? (
              <select id={`${uid}-def`} value={d.default === undefined ? '' : String(d.default)} onChange={(ev) => set('default', ev.target.value === '' ? undefined : ev.target.value === 'true')} className={inputCls}>
                <option value="">No default</option><option value="true">Yes</option><option value="false">No</option>
              </select>
            ) : d.datatype === 'picklist' ? (
              <select id={`${uid}-def`} value={String(d.default ?? '')} onChange={(ev) => set('default', ev.target.value || undefined)} className={inputCls}>
                <option value="">No default</option>
                {pv.filter((p) => p.value).map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
              </select>
            ) : (
              <input id={`${uid}-def`} value={d.default === undefined ? '' : String(d.default)} onChange={(ev) => set('default', ev.target.value)} className={inputCls} type={d.datatype === 'date' ? 'date' : 'text'} />
            )}
          </Labelled>
        )}

        <Labelled label="Help text (optional)" htmlFor={`${uid}-h`} hint="Shown under the field on forms.">
          <input id={`${uid}-h`} value={d.help_text ?? ''} maxLength={300} onChange={(ev) => set('help_text', ev.target.value)} className={inputCls} />
        </Labelled>

        {field && published && snap && <WhereUsed snap={snap} object={object.api_name} field={field.api_name} />}

        {!derived && <div className="grid gap-3 sm:grid-cols-3">
          <Toggle id={`${uid}-r`} checked={d.required} onChange={(v) => set('required', v)} label="Required" hint={rows ? 'At least one row.' : 'On every form and in the API.'} />
          {!rows && <Toggle id={`${uid}-u`} checked={d.unique} onChange={(v) => set('unique', v)} label="Unique" hint="No two records share a value." />}
          {!rows && <Toggle id={`${uid}-x`} checked={d.hot || d.unique} onChange={(v) => set('hot', v)} label="Indexed" hint="Fast filtering by exact value." />}
        </div>}
        {!derived && <Toggle id={`${uid}-mo`} checked={!!d.managers_only} onChange={(v) => set('managers_only', v || undefined)} label="Only managers can change it" hint="Field officers see it but cannot set it: a credit limit, a balance, cash to collect." />}
      </div>
    </Dialog>
  )
}

const colKey = (label: string) => label.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^(\d)/, 'c_$1').slice(0, 30) || 'col'

/**
 * The columns of a line-items field (a child table): name, kind, required, choices, and for numbers an optional
 * "worked out as" over the other columns of the same row (qty * rate).
 */
function LineColumnsEditor({ columns, maxRows, error, onChange, fieldApi }: { columns: LineColumn[]; maxRows: number; error?: string; onChange: (c: LineColumn[], maxRows: number) => void; fieldApi: string }) {
  const uid = useId()
  const setCol = (i: number, p: Partial<LineColumn>) => onChange(columns.map((c, j) => (j === i ? { ...c, ...p } : c)), maxRows)
  const add = () => {
    const label = `Column ${columns.length + 1}`
    let key = colKey(label)
    while (columns.some((c) => c.key === key)) key = `${key}_2`
    onChange([...columns, { key, label, datatype: 'text' }], maxRows)
  }
  const numberCol = columns.find((c) => (c.datatype === 'number' || c.datatype === 'currency'))
  return (
    <fieldset className="rounded-xl bg-canvas p-3">
      <legend className="text-sm font-medium">Columns</legend>
      {error && <p role="alert" className="text-xs font-medium text-status-overdue">{error}</p>}
      <ol className="mt-1.5 space-y-2">
        {columns.map((c, i) => {
          const others = columns.filter((x) => x.key !== c.key && !x.formula).map((x) => x.key)
          return (
            <li key={i} className="space-y-1.5 rounded-lg border border-line bg-surface p-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <input aria-label={`Column ${i + 1} name`} value={c.label} onChange={(ev) => setCol(i, { label: ev.target.value, key: columns.filter((_, j) => j !== i).some((x) => x.key === colKey(ev.target.value)) ? c.key : colKey(ev.target.value) })} className={`${inputCls} !mt-0 w-44`} placeholder="e.g. Quantity" />
                <code className="text-xs text-ink-500" title="Used in formulas">{c.key}</code>
                <select aria-label={`Column ${i + 1} kind`} value={c.datatype} onChange={(ev) => setCol(i, { datatype: ev.target.value as LineColumnType, formula: undefined, options: ev.target.value === 'picklist' ? (c.options ?? []) : undefined })} className="rounded-lg border border-line bg-surface px-2 py-2 text-sm">
                  {Object.entries(LINE_COLUMN_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
                {!c.formula && <label className="inline-flex items-center gap-1.5 text-sm"><input type="checkbox" checked={!!c.required} onChange={(ev) => setCol(i, { required: ev.target.checked || undefined })} className="size-4 accent-brand-600" /> Required</label>}
                <button type="button" onClick={() => onChange(columns.filter((_, j) => j !== i), maxRows)} aria-label={`Remove column ${c.label || i + 1}`} className="ml-auto rounded-lg p-1.5 text-ink-500 hover:text-status-overdue"><X className="size-4" aria-hidden /></button>
              </div>
              {c.datatype === 'picklist' && (
                <div>
                  <label htmlFor={`${uid}-o${i}`} className="text-xs text-ink-500">Choices, separated by commas</label>
                  <input id={`${uid}-o${i}`} value={(c.options ?? []).join(', ')} onChange={(ev) => setCol(i, { options: ev.target.value.split(',').map((x) => x.trim()).filter(Boolean).slice(0, 50) })} className={`${inputCls} !mt-0.5`} placeholder="Pcs, Box, Kg" />
                </div>
              )}
              {(c.datatype === 'number' || c.datatype === 'currency') && (
                <div>
                  <label htmlFor={`${uid}-f${i}`} className="text-xs text-ink-500">Worked out as (optional; uses this row's other columns: {others.join(', ') || 'none yet'})</label>
                  <input id={`${uid}-f${i}`} value={c.formula ?? ''} onChange={(ev) => setCol(i, { formula: ev.target.value || undefined, required: undefined })} className={`${inputCls} !mt-0.5 font-mono`} placeholder={others.length >= 2 ? `${others[0]} * ${others[1]}` : 'qty * rate'} />
                </div>
              )}
            </li>
          )
        })}
      </ol>
      <div className="mt-2 flex flex-wrap items-end gap-3">
        {columns.length < 12 && <Button type="button" variant="secondary" onClick={add}><Plus className="size-4" aria-hidden /> Add column</Button>}
        <label className="text-sm">
          <span className="block text-xs text-ink-500">Rows at most</span>
          <input type="number" min={1} max={LINE_ROWS_MAX} value={maxRows} onChange={(ev) => onChange(columns, Math.min(LINE_ROWS_MAX, Math.max(1, Math.round(Number(ev.target.value) || 1))))} className={`${inputCls} !mt-0 w-24`} />
        </label>
      </div>
      {numberCol && <p className="mt-2 text-xs text-ink-700">For a total on the record, add a Calculated field: SUM_OF({fieldApi || 'this_field'}, "{numberCol.key}").</p>}
    </fieldset>
  )
}
