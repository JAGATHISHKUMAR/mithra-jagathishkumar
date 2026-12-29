import {
  AlignLeft, ArrowDown, ArrowUp, Calendar, CalendarClock, Camera, CheckSquare, ChevronDownSquare, Eye, GripVertical, Hash, IndianRupee, ListChecks, Loader2, Mail, MapPin, PenLine,
  Percent, Phone, Plus, Save, Settings2, Smartphone, Trash2, Type, Undo2, X, type LucideIcon,
} from 'lucide-react'
import { useId, useMemo, useState, type DragEvent, type ReactNode } from 'react'
import { Link } from 'react-router'
import { DATATYPES, toApiName, WIDENINGS, type Datatype, type FieldDef, type FormDef, type ObjectDef, type PicklistValue, type Snapshot } from '../../../shared/metadata.ts'
import type { RecordData } from '../../../shared/records.ts'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { useToast } from '../../components/ui/useToast'
import { RecordForm } from '../records/RecordForm'
import { inputCls } from '../sourcing/formStyles'
import { useDraft, working } from './draft'
import { WorkingBadge } from './StudioShell'
import { welValid } from './welCheck'
import { WelInput } from './WelInput'

type Section = FormDef['sections'][number]
type Placement = Section['fields'][number]
type Selection = { kind: 'field'; api: string } | { kind: 'section'; id: string } | null
type Drag = { kind: 'move'; api: string } | { kind: 'new'; datatype: Datatype } | { kind: 'place'; api: string } | null

/** The answer types an admin adds from the palette, in plain words, grouped as people think of them. */
const PALETTE: { group: string; items: { datatype: Datatype; label: string; icon: LucideIcon }[] }[] = [
  {
    group: 'Write or count',
    items: [
      { datatype: 'text', label: 'Short answer', icon: Type },
      { datatype: 'long_text', label: 'Long answer', icon: AlignLeft },
      { datatype: 'number', label: 'Number', icon: Hash },
      { datatype: 'currency', label: 'Amount (₹)', icon: IndianRupee },
      { datatype: 'percent', label: 'Percent', icon: Percent },
    ],
  },
  {
    group: 'Choose',
    items: [
      { datatype: 'picklist', label: 'Dropdown (pick one)', icon: ChevronDownSquare },
      { datatype: 'multi_picklist', label: 'Pick several', icon: ListChecks },
      { datatype: 'checkbox', label: 'Yes / no', icon: CheckSquare },
    ],
  },
  {
    group: 'When and who',
    items: [
      { datatype: 'date', label: 'Date', icon: Calendar },
      { datatype: 'datetime', label: 'Date and time', icon: CalendarClock },
      { datatype: 'phone', label: 'Phone', icon: Phone },
      { datatype: 'email', label: 'Email', icon: Mail },
    ],
  },
  {
    group: 'Proof from the field',
    items: [
      { datatype: 'photo', label: 'Photos', icon: Camera },
      { datatype: 'signature', label: 'Signature', icon: PenLine },
      { datatype: 'geo_point', label: 'Location on the map', icon: MapPin },
    ],
  },
]
const PALETTE_TYPES = PALETTE.flatMap((g) => g.items)
const typeLabel = (d: Datatype) => PALETTE_TYPES.find((p) => p.datatype === d)?.label ?? DATATYPES[d].label
const typeIcon = (d: Datatype): LucideIcon => PALETTE_TYPES.find((p) => p.datatype === d)?.icon ?? Settings2
const isChoice = (d: Datatype) => d === 'picklist' || d === 'multi_picklist'
const NEW_PREFIX = 'c__new_'
const isNew = (api: string) => api.startsWith(NEW_PREFIX)

/**
 * The form designer (Admin → Forms → a form): one place to add questions, arrange them in sections, say which are
 * required and when they show, and see the form as a phone shows it. Saving puts the form and every new or changed
 * question in the draft together; nothing changes for field teams until the draft is published.
 */
export function FormBuilderTab({ snap, object }: { snap: Snapshot | null; object: ObjectDef }) {
  const draft = useDraft()
  const forms = working<FormDef>(snap, draft.items, 'form', object.api_name).filter((w) => w.status !== 'deleting')
  const fieldsW = working<FieldDef>(snap, draft.items, 'field', object.api_name).filter((w) => w.status !== 'deleting')
  const [selected, setSelected] = useState(forms[0]?.def.api_name ?? '')
  // Bumped after each save, so the designer starts again from what is now in the draft.
  const [round, setRound] = useState(0)
  const current = forms.find((w) => w.def.api_name === selected) ?? forms[0]

  if (!current)
    return (
      <Card className="p-6 text-sm">
        <p>This record type has no form yet, so field teams get one made from all its questions.</p>
        <Button
          className="mt-3"
          onClick={() => void draft.stage({ type: 'form', object: object.api_name, api_name: 'c__main_form', label: `${object.label} form`, sections: [{ id: 'main', label: 'Details', columns: 2, fields: fieldsW.map((f) => ({ field: f.def.api_name })) }] })}
        >
          <Plus className="size-4" aria-hidden /> Design a form
        </Button>
      </Card>
    )

  return (
    <div>
      {forms.length > 1 && (
        <label className="mb-3 flex items-center gap-2 text-sm">
          <span className="text-ink-500">Form</span>
          <select value={current.def.api_name} onChange={(e) => setSelected(e.target.value)} className="rounded-lg border border-line bg-surface px-2.5 py-1.5">
            {forms.map((w) => <option key={w.def.api_name} value={w.def.api_name}>{w.def.label}</option>)}
          </select>
        </label>
      )}
      <Designer
        key={`${current.def.api_name}:${current.itemId ?? 'pub'}:${round}`}
        snap={snap}
        object={object}
        form={current.def}
        status={current.status}
        itemId={current.itemId}
        base={fieldsW.map((w) => w.def)}
        publishedNames={new Set(fieldsW.filter((w) => w.status !== 'new').map((w) => w.def.api_name))}
        onSaved={() => setRound((r) => r + 1)}
      />
    </div>
  )
}

function Designer({ snap, object, form, status, itemId, base, publishedNames, onSaved }: {
  snap: Snapshot | null; object: ObjectDef; form: FormDef; status: 'published' | 'new' | 'changed' | 'deleting'; itemId?: string
  base: FieldDef[]; publishedNames: Set<string>; onSaved: () => void
}) {
  const uid = useId()
  const draft = useDraft()
  const toast = useToast()
  const [label, setLabel] = useState(form.label)
  const [sections, setSections] = useState<Section[]>(form.sections)
  /** Questions added or changed here, by api name (new ones have a temporary name until saved). */
  const [edits, setEdits] = useState<Record<string, FieldDef>>({})
  const [sel, setSel] = useState<Selection>(null)
  const [panel, setPanel] = useState<'settings' | 'preview'>('settings')
  const [drag, setDrag] = useState<Drag>(null)
  const [dropAt, setDropAt] = useState<string | null>(null)
  const [preview, setPreview] = useState<RecordData>({})
  const [counter, setCounter] = useState(1)

  const fields = useMemo(() => {
    const out = base.map((f) => edits[f.api_name] ?? f)
    for (const [api, f] of Object.entries(edits)) if (isNew(api)) out.push(f)
    return out
  }, [base, edits])
  const byName = useMemo(() => new Map(fields.map((f) => [f.api_name, f])), [fields])
  const names = fields.map((f) => f.api_name)
  const placed = new Set(sections.flatMap((s) => s.fields.map((p) => p.field)))
  const unplaced = fields.filter((f) => !placed.has(f.api_name) && !isNew(f.api_name))

  const next: FormDef = {
    ...form,
    label: label.trim() || form.label,
    sections: sections.map(({ visible_when: sw, collapsed, ...s }) => ({
      ...s,
      ...(sw?.trim() ? { visible_when: sw.trim() } : {}),
      ...(collapsed ? { collapsed: true } : {}),
      label: s.label.trim(),
      fields: s.fields.map(({ visible_when, ...p }) => (visible_when?.trim() ? { ...p, visible_when: visible_when.trim() } : p)),
    })),
  }
  const changedFields = Object.entries(edits).filter(([api, f]) => isNew(api) || JSON.stringify(f) !== JSON.stringify(base.find((b) => b.api_name === api)))
  const dirty = JSON.stringify(next) !== JSON.stringify(form) || changedFields.length > 0

  // ---------- What stops a save, in words (each names where to look) ----------
  const problems: { text: string; at: Selection }[] = []
  if (!label.trim()) problems.push({ text: 'Give the form a name.', at: null })
  for (const s of sections) {
    if (!s.label.trim()) problems.push({ text: 'A section has no title.', at: { kind: 'section', id: s.id } })
    if (s.visible_when?.trim() && !welValid(s.visible_when, names)) problems.push({ text: `“${s.label || 'Section'}”: its show-when rule is not complete.`, at: { kind: 'section', id: s.id } })
    for (const p of s.fields) if (p.visible_when?.trim() && !welValid(p.visible_when, names)) problems.push({ text: `“${byName.get(p.field)?.label ?? p.field}”: its show-when rule is not complete.`, at: { kind: 'field', api: p.field } })
  }
  for (const [api, f] of changedFields) {
    if (!f.label.trim()) problems.push({ text: 'A question has no text.', at: { kind: 'field', api } })
    if (isChoice(f.datatype)) {
      const opts = f.picklist_values ?? []
      if (!opts.length) problems.push({ text: `“${f.label || 'Question'}”: add at least one choice.`, at: { kind: 'field', api } })
      else if (opts.some((o) => !o.label.trim()) || new Set(opts.map((o) => o.value)).size !== opts.length) problems.push({ text: `“${f.label}”: every choice needs its own different text.`, at: { kind: 'field', api } })
    }
  }
  const missingRequired = fields.filter((f) => f.required && !placed.has(f.api_name))

  // ---------- Changes ----------
  const editField = (api: string, patch: Partial<FieldDef>) => setEdits((e) => ({ ...e, [api]: { ...(e[api] ?? byName.get(api)!), ...patch } }))
  const editSection = (id: string, patch: Partial<Section>) => setSections((ss) => ss.map((s) => (s.id === id ? { ...s, ...patch } : s)))
  const editPlacement = (api: string, patch: Partial<Placement>) =>
    setSections((ss) => ss.map((s) => ({ ...s, fields: s.fields.map((p) => (p.field === api ? (Object.fromEntries(Object.entries({ ...p, ...patch }).filter(([, v]) => v !== undefined && v !== false)) as Placement) : p)) })))
  const target = (): string => (sel?.kind === 'section' ? sel.id : sel?.kind === 'field' ? (sections.find((s) => s.fields.some((p) => p.field === sel.api))?.id ?? sections.at(-1)!.id) : sections.at(-1)!.id)

  /** Put a question into a section at a position (taking it out of wherever it was). */
  const placeAt = (api: string, sectionId: string, index: number) =>
    setSections((ss) => {
      const from = ss.find((s) => s.fields.some((p) => p.field === api))
      const existing = from?.fields.find((p) => p.field === api) ?? { field: api }
      const without = ss.map((s) => ({ ...s, fields: s.fields.filter((p) => p.field !== api) }))
      return without.map((s) => {
        if (s.id !== sectionId) return s
        // Moving down within the same section: the index counted the card being moved.
        const oldIndex = from?.id === sectionId ? from.fields.findIndex((p) => p.field === api) : -1
        const i = Math.max(0, Math.min(oldIndex >= 0 && oldIndex < index ? index - 1 : index, s.fields.length))
        return { ...s, fields: [...s.fields.slice(0, i), existing, ...s.fields.slice(i)] }
      })
    })

  const addQuestion = (datatype: Datatype, sectionId = target(), index?: number) => {
    const api = `${NEW_PREFIX}${counter}`
    setCounter((c) => c + 1)
    const def: FieldDef = {
      type: 'field', object: object.api_name, api_name: api, label: `${typeLabel(datatype)} question`, datatype,
      required: false, unique: false, constraints: {}, pii_class: 'none', hot: false,
      ...(datatype === 'photo' ? { capture: { max: 5 } } : {}),
      ...(isChoice(datatype) ? { picklist_values: [{ value: 'option_1', label: 'Option 1' }, { value: 'option_2', label: 'Option 2' }] } : {}),
    }
    setEdits((e) => ({ ...e, [api]: def }))
    const s = sections.find((x) => x.id === sectionId)!
    placeAt(api, sectionId, index ?? s.fields.length)
    setSel({ kind: 'field', api })
    setPanel('settings')
  }
  const removeFromForm = (api: string) => {
    setSections((ss) => ss.map((s) => ({ ...s, fields: s.fields.filter((p) => p.field !== api) })))
    if (isNew(api)) setEdits(({ [api]: _gone, ...rest }) => rest)
    setSel(null)
  }
  const move = (api: string, dir: -1 | 1) => {
    const si = sections.findIndex((s) => s.fields.some((p) => p.field === api))
    const pi = sections[si].fields.findIndex((p) => p.field === api)
    if (pi + dir >= 0 && pi + dir < sections[si].fields.length) placeAt(api, sections[si].id, pi + (dir === 1 ? 2 : -1))
    else if (sections[si + dir]) placeAt(api, sections[si + dir].id, dir === 1 ? 0 : sections[si + dir].fields.length)
  }
  const addSection = () => {
    const id = `s${Date.now().toString(36)}`
    setSections((ss) => [...ss, { id, label: 'New section', columns: 2, fields: [] }])
    setSel({ kind: 'section', id })
    setPanel('settings')
  }
  const moveSection = (id: string, dir: -1 | 1) =>
    setSections((ss) => {
      const i = ss.findIndex((s) => s.id === id)
      if (!ss[i + dir]) return ss
      const n = [...ss]
      ;[n[i], n[i + dir]] = [n[i + dir], n[i]]
      return n
    })
  const removeSection = (id: string) => {
    const s = sections.find((x) => x.id === id)!
    setEdits((e) => Object.fromEntries(Object.entries(e).filter(([api]) => !(isNew(api) && s.fields.some((p) => p.field === api)))))
    setSections((ss) => ss.filter((x) => x.id !== id))
    setSel(null)
  }

  // ---------- Drag and drop (the arrow buttons do the same from the keyboard) ----------
  const onDrop = (sectionId: string, index: number) => (e: DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setDropAt(null)
    if (!drag) return
    if (drag.kind === 'new') addQuestion(drag.datatype, sectionId, index)
    else placeAt(drag.api, sectionId, index)
    if (drag.kind !== 'new') setSel({ kind: 'field', api: drag.api })
    setDrag(null)
  }
  const over = (key: string) => (e: DragEvent) => {
    if (!drag) return
    e.preventDefault()
    if (dropAt !== key) setDropAt(key)
  }

  // ---------- Save: new questions get their real names; the form and the questions go in the draft together ----------
  const save = async () => {
    const taken = new Set(base.map((f) => f.api_name))
    const rename = new Map<string, string>()
    for (const [api, f] of changedFields) {
      if (!isNew(api)) continue
      const root = toApiName(f.label)
      let name = root
      for (let i = 2; taken.has(name); i++) name = `${root.slice(0, 40)}_${i}`
      taken.add(name)
      rename.set(api, name)
    }
    const re = (s: string) => s.replace(/\bc__new_\d+\b/g, (m) => rename.get(m) ?? m)
    const fieldDefs = changedFields.map(([api, f]) => ({ ...f, label: f.label.trim(), api_name: rename.get(api) ?? api }))
    const formDef: FormDef = {
      ...next,
      sections: next.sections.map((s) => ({
        ...s,
        ...(s.visible_when ? { visible_when: re(s.visible_when) } : {}),
        fields: s.fields.map((p) => ({ ...p, field: rename.get(p.field) ?? p.field, ...(p.visible_when ? { visible_when: re(p.visible_when) } : {}) })),
      })),
    }
    if (await draft.stage([...fieldDefs, formDef])) {
      toast.show(`Saved to your draft${fieldDefs.length ? ` with ${fieldDefs.length} new or changed question${fieldDefs.length === 1 ? '' : 's'}` : ''}. Publish when you are ready.`)
      onSaved()
    }
  }

  const selField = sel?.kind === 'field' ? byName.get(sel.api) : undefined
  const selPlacement = sel?.kind === 'field' ? sections.flatMap((s) => s.fields).find((p) => p.field === sel.api) : undefined
  const selSection = sel?.kind === 'section' ? sections.find((s) => s.id === sel.id) : undefined
  // The preview shows what is valid now; a half-written rule is left out rather than hiding everything.
  const previewForm: FormDef = { ...next, sections: next.sections.map((s) => ({ ...s, visible_when: s.visible_when && welValid(s.visible_when, names) ? s.visible_when : undefined, fields: s.fields.map((p) => (p.visible_when && !welValid(p.visible_when, names) ? { ...p, visible_when: undefined } : p)) })) }

  return (
    <div>
      {/* The bar: name, state, save. */}
      <Card className="mb-4 p-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-48 flex-1">
            <label htmlFor={`${uid}-fl`} className="text-sm font-medium">Form name</label>
            <input id={`${uid}-fl`} value={label} onChange={(e) => setLabel(e.target.value)} className={inputCls} aria-invalid={!label.trim() || undefined} />
          </div>
          <WorkingBadge status={status} />
          {status === 'changed' && itemId && !dirty && <Button variant="ghost" className="!px-2.5 !py-1.5" onClick={() => void draft.unstage(itemId)}><Undo2 className="size-4" aria-hidden /> Undo my changes</Button>}
          {dirty && <span className="text-xs font-medium text-amber-800">Not saved yet</span>}
          <Button disabled={!dirty || problems.length > 0 || draft.busy} onClick={() => void save()}>
            {draft.busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Save className="size-4" aria-hidden />} Save form
          </Button>
        </div>
        {problems.length > 0 && (
          <ul role="alert" className="mt-3 space-y-0.5 rounded-lg bg-red-50 px-3 py-2 text-sm text-status-overdue">
            {problems.slice(0, 6).map((p, i) => (
              <li key={i}>{p.at ? <button type="button" className="text-left underline decoration-dotted" onClick={() => { setSel(p.at); setPanel('settings') }}>{p.text}</button> : p.text}</li>
            ))}
          </ul>
        )}
        {missingRequired.length > 0 && <p className="mt-2 text-xs text-amber-800">Always required but not on this form: {missingRequired.map((f) => f.label).join(', ')}. Records cannot be saved through this form until you add them.</p>}
      </Card>

      <div className="grid gap-4 lg:grid-cols-[13.5rem_minmax(0,1fr)] xl:grid-cols-[13.5rem_minmax(0,1fr)_22rem]">
        {/* Palette */}
        <aside aria-label="Add questions" className="space-y-4 lg:sticky lg:top-4 lg:self-start">
          <Card className="p-3">
            <h3 className="mb-1 text-sm font-semibold">Add a question</h3>
            <p className="mb-2 text-xs text-ink-500">Click to add to {sel ? 'the selected section' : 'the last section'}, or drag onto the form.</p>
            {PALETTE.map((g) => (
              <div key={g.group} className="mt-2">
                <p className="px-1 text-[11px] font-semibold uppercase tracking-wider text-ink-500">{g.group}</p>
                <ul className="mt-1 grid grid-cols-2 gap-1 lg:grid-cols-1">
                  {g.items.map((it) => (
                    <li key={it.datatype}>
                      <button
                        type="button"
                        draggable
                        onDragStart={() => setDrag({ kind: 'new', datatype: it.datatype })}
                        onDragEnd={() => { setDrag(null); setDropAt(null) }}
                        onClick={() => addQuestion(it.datatype)}
                        className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-brand-50 hover:text-brand-700"
                      >
                        <it.icon className="size-4 shrink-0 text-ink-500" aria-hidden /> {it.label}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            <p className="mt-3 border-t border-line pt-2 text-xs text-ink-500">
              Calculated answers, scores, tables and links to other records: add them under <Link className="font-medium text-brand-700 hover:underline" to={`/studio/objects/${object.api_name}?tab=fields`}>Questions</Link>.
            </p>
          </Card>
          {unplaced.length > 0 && (
            <Card className="p-3">
              <h3 className="mb-1 text-sm font-semibold">Not on this form</h3>
              <ul className="space-y-1">
                {unplaced.map((f) => {
                  const Icon = typeIcon(f.datatype)
                  return (
                    <li key={f.api_name}>
                      <button
                        type="button"
                        draggable
                        onDragStart={() => setDrag({ kind: 'place', api: f.api_name })}
                        onDragEnd={() => { setDrag(null); setDropAt(null) }}
                        onClick={() => { const t = target(); placeAt(f.api_name, t, sections.find((s) => s.id === t)!.fields.length); setSel({ kind: 'field', api: f.api_name }) }}
                        className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-canvas"
                        aria-label={`Put ${f.label} on the form`}
                      >
                        <Icon className="size-4 shrink-0 text-ink-500" aria-hidden />
                        <span className="min-w-0 flex-1 truncate">{f.label}</span>
                        {f.required && <span className="text-[11px] font-medium text-amber-800">required</span>}
                        <Plus className="size-3.5 text-ink-300" aria-hidden />
                      </button>
                    </li>
                  )
                })}
              </ul>
            </Card>
          )}
        </aside>

        {/* The form */}
        <div className="min-w-0 space-y-3">
          {sections.map((s, si) => {
            const active = sel?.kind === 'section' && sel.id === s.id
            return (
              <section key={s.id} aria-label={`Section ${s.label}`} className={`rounded-2xl border bg-surface ${active ? 'border-brand-500 ring-2 ring-brand-100' : 'border-line'}`}>
                <div className="flex items-center gap-2 border-b border-line px-4 py-2.5">
                  <button type="button" onClick={() => { setSel({ kind: 'section', id: s.id }); setPanel('settings') }} className="min-w-0 flex-1 text-left" aria-label={`Section settings: ${s.label || 'untitled'}`}>
                    <span className={`block truncate font-semibold ${s.label.trim() ? '' : 'text-status-overdue'}`}>{s.label.trim() || 'Untitled section'}</span>
                    <span className="flex flex-wrap gap-x-2 text-xs text-ink-500">
                      {s.fields.length} question{s.fields.length === 1 ? '' : 's'} · {s.columns === 1 ? 'one column' : 'two columns'}
                      {s.collapsed && <span>· starts folded</span>}
                      {s.visible_when?.trim() && <span className="inline-flex items-center gap-0.5 text-brand-700"><Eye className="size-3" aria-hidden /> shows only sometimes</span>}
                    </span>
                  </button>
                  <button type="button" disabled={si === 0} onClick={() => moveSection(s.id, -1)} className="rounded-lg p-1.5 text-ink-500 hover:bg-canvas disabled:opacity-30" aria-label={`Move section ${s.label} up`}><ArrowUp className="size-4" aria-hidden /></button>
                  <button type="button" disabled={si === sections.length - 1} onClick={() => moveSection(s.id, 1)} className="rounded-lg p-1.5 text-ink-500 hover:bg-canvas disabled:opacity-30" aria-label={`Move section ${s.label} down`}><ArrowDown className="size-4" aria-hidden /></button>
                </div>
                <ol
                  className={`space-y-2 p-3 ${s.columns === 2 ? 'sm:grid sm:grid-cols-2 sm:gap-2 sm:space-y-0' : ''}`}
                  onDragOver={over(`${s.id}:end`)}
                  onDrop={onDrop(s.id, s.fields.length)}
                >
                  {s.fields.map((p, pi) => {
                    const f = byName.get(p.field)
                    const on = sel?.kind === 'field' && sel.api === p.field
                    const Icon = f ? typeIcon(f.datatype) : X
                    const req = !!f?.required || !!p.required
                    return (
                      <li
                        key={p.field}
                        draggable
                        onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; setDrag({ kind: 'move', api: p.field }) }}
                        onDragEnd={() => { setDrag(null); setDropAt(null) }}
                        onDragOver={over(`${s.id}:${pi}`)}
                        onDrop={onDrop(s.id, pi)}
                        className={`group relative rounded-xl border bg-surface ${on ? 'border-brand-500 ring-2 ring-brand-100' : 'border-line hover:border-ink-300'} ${dropAt === `${s.id}:${pi}` ? 'before:absolute before:-top-1.5 before:left-2 before:right-2 before:h-0.5 before:rounded before:bg-brand-500' : ''}`}
                      >
                        <div className="flex items-start gap-2 p-2.5">
                          <GripVertical className="mt-0.5 size-4 shrink-0 cursor-grab text-ink-300" aria-hidden />
                          <button type="button" onClick={() => { setSel({ kind: 'field', api: p.field }); setPanel('settings') }} className="min-w-0 flex-1 text-left" aria-label={`Question settings: ${f?.label ?? p.field}`}>
                            <span className="flex items-center gap-1.5 text-sm font-medium">
                              <Icon className="size-3.5 shrink-0 text-ink-500" aria-hidden />
                              <span className="truncate">{f?.label || 'Untitled question'}</span>
                              {req && <span className="text-status-overdue" aria-label="required">*</span>}
                            </span>
                            <span className="mt-0.5 flex flex-wrap gap-x-2 text-xs text-ink-500">
                              {f ? typeLabel(f.datatype) : <span className="text-status-overdue">This question was removed</span>}
                              {f && isChoice(f.datatype) && <span>· {(f.picklist_values ?? []).length} choices</span>}
                              {p.readonly && <span>· read-only</span>}
                              {p.visible_when?.trim() && <span className="inline-flex items-center gap-0.5 text-brand-700"><Eye className="size-3" aria-hidden /> shows only sometimes</span>}
                              {isNew(p.field) && <span className="font-medium text-violet-700">· new</span>}
                            </span>
                          </button>
                          {on && (
                            <span className="flex shrink-0">
                              <button type="button" onClick={() => move(p.field, -1)} disabled={si === 0 && pi === 0} className="rounded-lg p-1 text-ink-500 hover:bg-canvas disabled:opacity-30" aria-label={`Move ${f?.label ?? p.field} up`}><ArrowUp className="size-4" aria-hidden /></button>
                              <button type="button" onClick={() => move(p.field, 1)} disabled={si === sections.length - 1 && pi === s.fields.length - 1} className="rounded-lg p-1 text-ink-500 hover:bg-canvas disabled:opacity-30" aria-label={`Move ${f?.label ?? p.field} down`}><ArrowDown className="size-4" aria-hidden /></button>
                              <button type="button" onClick={() => removeFromForm(p.field)} className="rounded-lg p-1 text-ink-500 hover:bg-red-50 hover:text-status-overdue" aria-label={`Take ${f?.label ?? p.field} off the form`}><X className="size-4" aria-hidden /></button>
                            </span>
                          )}
                        </div>
                      </li>
                    )
                  })}
                  <li className={`col-span-full list-none rounded-xl border border-dashed px-3 py-2 text-center text-xs ${dropAt === `${s.id}:end` ? 'border-brand-500 bg-brand-50 text-brand-700' : 'border-line text-ink-500'}`}>
                    {s.fields.length === 0 ? 'Empty section: add or drag questions here' : drag ? 'Drop here to put it at the end' : (
                      <button type="button" className="font-medium text-brand-700 hover:underline" onClick={() => addQuestion('text', s.id)}>+ Add a short-answer question here</button>
                    )}
                  </li>
                </ol>
              </section>
            )
          })}
          <Button variant="secondary" onClick={addSection}><Plus className="size-4" aria-hidden /> Add section</Button>
        </div>

        {/* Settings and phone preview */}
        <aside aria-label="Settings and preview" className="lg:col-span-2 xl:col-span-1 xl:sticky xl:top-4 xl:self-start">
          <div role="tablist" aria-label="Settings or preview" className="mb-2 flex gap-1 rounded-xl border border-line bg-surface p-1">
            {(['settings', 'preview'] as const).map((t) => (
              <button key={t} type="button" role="tab" aria-selected={panel === t} onClick={() => setPanel(t)} className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium ${panel === t ? 'bg-brand-tint text-brand-700 ring-1 ring-inset ring-brand-600/40' : 'text-ink-700 hover:bg-canvas'}`}>
                {t === 'settings' ? <Settings2 className="size-4" aria-hidden /> : <Smartphone className="size-4" aria-hidden />} {t === 'settings' ? 'Settings' : 'Phone preview'}
              </button>
            ))}
          </div>
          {panel === 'preview' ? (
            <div className="mx-auto w-full max-w-[380px] rounded-[2rem] border-[10px] border-ink-900 bg-surface shadow-card">
              <div className="max-h-[70vh] overflow-y-auto p-4">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold">Live preview: {label || form.label}</h3>
                  <button type="button" onClick={() => setPreview({})} className="text-xs font-medium text-brand-700 hover:underline">Clear answers</button>
                </div>
                <p className="mb-3 text-xs text-ink-500">Answer questions to try the show-when rules. Nothing is saved.</p>
                {snap ? (
                  <RecordForm snap={snap} object={object.api_name} form={previewForm} data={preview} prior={null} onChange={(k, v) => setPreview((d) => ({ ...d, [k]: v }))} issues={[]} preview fieldsOverride={fields} />
                ) : (
                  <p className="text-sm text-ink-500">The preview needs the configuration from the server.</p>
                )}
              </div>
            </div>
          ) : selField && selPlacement ? (
            <QuestionSettings
              key={selField.api_name}
              field={selField}
              placement={selPlacement}
              published={publishedNames.has(selField.api_name) && !isNew(selField.api_name)}
              others={fields.filter((f) => f.api_name !== selField.api_name)}
              names={names}
              onField={(patch) => editField(selField.api_name, patch)}
              onPlacement={(patch) => editPlacement(selField.api_name, patch)}
              onRemove={() => removeFromForm(selField.api_name)}
            />
          ) : selSection ? (
            <SectionSettings key={selSection.id} section={selSection} fields={fields} names={names} canRemove={sections.length > 1} onChange={(patch) => editSection(selSection.id, patch)} onRemove={() => removeSection(selSection.id)} />
          ) : (
            <Card className="p-4 text-sm text-ink-700">
              <p className="font-medium">Choose a question or section to change it.</p>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-ink-500">
                <li>Add questions from the left; drag them to change the order.</li>
                <li>A question can show only when an earlier answer calls for it.</li>
                <li>Open the phone preview to see the form as your team will.</li>
              </ul>
            </Card>
          )}
        </aside>
      </div>
    </div>
  )
}

function Panel({ title, children, footer }: { title: string; children: ReactNode; footer?: ReactNode }) {
  return (
    <Card className="p-4">
      <h3 className="mb-3 text-sm font-semibold">{title}</h3>
      <div className="space-y-4">{children}</div>
      {footer && <div className="mt-4 border-t border-line pt-3">{footer}</div>}
    </Card>
  )
}

function Check({ id, checked, disabled, onChange, label, hint }: { id: string; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <label htmlFor={id} className={`flex items-start gap-2.5 text-sm ${disabled ? 'opacity-70' : 'cursor-pointer'}`}>
      <input id={id} type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 size-4 accent-brand-600" />
      <span>
        <span className="font-medium">{label}</span>
        {hint && <span className="block text-xs text-ink-500">{hint}</span>}
      </span>
    </label>
  )
}

const slugOf = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'option'

function QuestionSettings({ field: f, placement: p, published, others, names, onField, onPlacement, onRemove }: {
  field: FieldDef; placement: Placement; published: boolean; others: FieldDef[]; names: string[]
  onField: (patch: Partial<FieldDef>) => void; onPlacement: (patch: Partial<Placement>) => void; onRemove: () => void
}) {
  const uid = useId()
  // A question already in use keeps its kind of answer, or widens it (a number can become an amount); new ones are free.
  const kinds: Datatype[] = published ? [f.datatype, ...(WIDENINGS[f.datatype] ?? [])] : PALETTE_TYPES.map((t) => t.datatype)
  const opts = f.picklist_values ?? []
  const publishedValues = new Set(published ? opts.map((o) => o.value) : [])
  const setOpts = (next: PicklistValue[]) => onField({ picklist_values: next })
  const changeType = (d: Datatype) =>
    onField({
      datatype: d,
      ...(isChoice(d) && !opts.length ? { picklist_values: [{ value: 'option_1', label: 'Option 1' }, { value: 'option_2', label: 'Option 2' }] } : {}),
      ...(d === 'photo' && !f.capture ? { capture: { max: 5 } } : {}),
    })
  const showsWhen = p.visible_when !== undefined
  // The question itself cannot decide when it shows; only answers given before it can.
  const conditionFields = others.filter((o) => !['photo', 'signature', 'line_items', 'geo_point'].includes(o.datatype))

  return (
    <Panel title="Question" footer={<Button variant="ghost" className="!px-2 !py-1 text-status-overdue" onClick={onRemove}><Trash2 className="size-4" aria-hidden /> {published ? 'Take off this form' : 'Delete question'}</Button>}>
      <div>
        <label htmlFor={`${uid}-l`} className="text-sm font-medium">Question</label>
        <input id={`${uid}-l`} value={f.label} onChange={(e) => onField({ label: e.target.value })} className={inputCls} aria-invalid={!f.label.trim() || undefined} autoFocus={!published} />
      </div>
      <div>
        <label htmlFor={`${uid}-h`} className="text-sm font-medium">Help text <span className="font-normal text-ink-500">(optional)</span></label>
        <input id={`${uid}-h`} value={f.help_text ?? ''} maxLength={300} onChange={(e) => onField({ help_text: e.target.value || undefined })} placeholder="Shown under the question" className={inputCls} />
      </div>
      <div>
        <label htmlFor={`${uid}-t`} className="text-sm font-medium">Answer</label>
        <select id={`${uid}-t`} value={f.datatype} onChange={(e) => changeType(e.target.value as Datatype)} className={inputCls} disabled={kinds.length === 1}>
          {kinds.map((d) => <option key={d} value={d}>{typeLabel(d)}</option>)}
        </select>
        {published && <p className="mt-1 text-xs text-ink-500">Answers are already saved for this question, so it keeps its kind of answer{kinds.length > 1 ? ' or one that holds more' : ''}.</p>}
      </div>

      {isChoice(f.datatype) && (
        <fieldset>
          <legend className="text-sm font-medium">Choices</legend>
          <ol className="mt-1.5 space-y-1.5">
            {opts.map((o, i) => (
              <li key={`${o.value}-${i}`} className="flex items-center gap-1.5">
                <span className="w-5 text-right text-xs text-ink-500">{i + 1}</span>
                <input
                  aria-label={`Choice ${i + 1}`}
                  value={o.label}
                  onChange={(e) => setOpts(opts.map((x, j) => (j === i ? { ...x, label: e.target.value, value: publishedValues.has(x.value) ? x.value : slugOf(e.target.value) } : x)))}
                  className="min-w-0 flex-1 rounded-lg border border-line bg-surface px-2 py-1.5 text-sm"
                />
                <button type="button" disabled={i === 0} onClick={() => { const n = [...opts]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; setOpts(n) }} className="rounded p-1 text-ink-500 hover:bg-canvas disabled:opacity-30" aria-label={`Move choice ${i + 1} up`}><ArrowUp className="size-3.5" aria-hidden /></button>
                <button type="button" onClick={() => setOpts(opts.filter((_, j) => j !== i))} className="rounded p-1 text-ink-500 hover:bg-red-50 hover:text-status-overdue" aria-label={`Remove choice ${i + 1}`}><X className="size-3.5" aria-hidden /></button>
              </li>
            ))}
          </ol>
          <button type="button" onClick={() => { const n = opts.length + 1; setOpts([...opts, { value: `option_${n}_${Date.now().toString(36).slice(-3)}`, label: `Option ${n}` }]) }} className="mt-1.5 inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline">
            <Plus className="size-3.5" aria-hidden /> Add a choice
          </button>
          {[...publishedValues].some((v) => !opts.some((o) => o.value === v)) && <p className="mt-1 text-xs text-amber-800">Records that already have a removed choice keep it.</p>}
        </fieldset>
      )}

      {['number', 'currency', 'percent'].includes(f.datatype) && (
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label htmlFor={`${uid}-min`} className="text-sm font-medium">Lowest</label>
            <input id={`${uid}-min`} type="number" value={f.constraints?.min ?? ''} onChange={(e) => onField({ constraints: { ...f.constraints, min: e.target.value === '' ? undefined : Number(e.target.value) } })} className={inputCls} />
          </div>
          <div>
            <label htmlFor={`${uid}-max`} className="text-sm font-medium">Highest</label>
            <input id={`${uid}-max`} type="number" value={f.constraints?.max ?? ''} onChange={(e) => onField({ constraints: { ...f.constraints, max: e.target.value === '' ? undefined : Number(e.target.value) } })} className={inputCls} />
          </div>
        </div>
      )}

      {f.datatype === 'photo' && (
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Photo proof</legend>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label htmlFor={`${uid}-pmin`} className="text-xs text-ink-500">At least</label>
              <input id={`${uid}-pmin`} type="number" min={0} max={10} value={f.capture?.min ?? 0} onChange={(e) => onField({ capture: { ...f.capture, min: Number(e.target.value) || undefined } })} className={inputCls} />
            </div>
            <div>
              <label htmlFor={`${uid}-pmax`} className="text-xs text-ink-500">At most</label>
              <input id={`${uid}-pmax`} type="number" min={1} max={10} value={f.capture?.max ?? 5} onChange={(e) => onField({ capture: { ...f.capture, max: Math.min(10, Math.max(1, Number(e.target.value) || 1)) } })} className={inputCls} />
            </div>
          </div>
          <Check id={`${uid}-geo`} checked={!!f.capture?.geotag_required} onChange={(v) => onField({ capture: { ...f.capture, geotag_required: v || undefined } })} label="Location on every photo" />
          <Check id={`${uid}-cam`} checked={!!f.capture?.camera_only} onChange={(v) => onField({ capture: { ...f.capture, camera_only: v || undefined } })} label="Camera only" hint="No picking old photos from the gallery." />
        </fieldset>
      )}

      <div className="space-y-2 border-t border-line pt-3">
        <Check
          id={`${uid}-req`}
          checked={!!f.required || !!p.required}
          disabled={!!f.required}
          onChange={(v) => onPlacement({ required: v || undefined })}
          label="Required"
          hint={f.required ? 'Always required: it is set on the question itself, for every form.' : 'The form cannot be sent without it.'}
        />
        <Check id={`${uid}-ro`} checked={!!p.readonly} onChange={(v) => onPlacement({ readonly: v || undefined })} label="Read-only on this form" hint="Shown, but nobody changes it here." />
        <Check id={`${uid}-sw`} checked={showsWhen} onChange={(v) => onPlacement({ visible_when: v ? '' : undefined })} label="Show only when…" hint="Ask it only when an earlier answer calls for it." />
        {showsWhen && (
          conditionFields.length ? (
            <WelInput id={`${uid}-swv`} value={p.visible_when ?? ''} onChange={(v) => onPlacement({ visible_when: v })} fields={names} fieldDefs={conditionFields} rows={1} />
          ) : (
            <p className="text-xs text-ink-500">Add another question first: this one shows depending on its answer.</p>
          )
        )}
      </div>
    </Panel>
  )
}

function SectionSettings({ section: s, fields, names, canRemove, onChange, onRemove }: { section: Section; fields: FieldDef[]; names: string[]; canRemove: boolean; onChange: (patch: Partial<Section>) => void; onRemove: () => void }) {
  const uid = useId()
  const conditionFields = fields.filter((o) => !['photo', 'signature', 'line_items', 'geo_point'].includes(o.datatype))
  return (
    <Panel
      title="Section"
      footer={canRemove ? <Button variant="ghost" className="!px-2 !py-1 text-status-overdue" onClick={onRemove}><Trash2 className="size-4" aria-hidden /> Remove section{s.fields.length ? ' (its questions go back to the list)' : ''}</Button> : undefined}
    >
      <div>
        <label htmlFor={`${uid}-t`} className="text-sm font-medium">Section title</label>
        <input id={`${uid}-t`} value={s.label} onChange={(e) => onChange({ label: e.target.value })} className={inputCls} aria-invalid={!s.label.trim() || undefined} />
      </div>
      <fieldset>
        <legend className="text-sm font-medium">Layout on a computer</legend>
        <div className="mt-1.5 flex gap-1 rounded-xl border border-line p-1">
          {([2, 1] as const).map((c) => (
            <button key={c} type="button" aria-pressed={s.columns === c} onClick={() => onChange({ columns: c })} className={`flex-1 rounded-lg px-3 py-1.5 text-sm font-medium ${s.columns === c ? 'bg-brand-tint text-brand-700 ring-1 ring-inset ring-brand-600/40' : 'text-ink-700 hover:bg-canvas'}`}>
              {c === 2 ? 'Two columns' : 'One column'}
            </button>
          ))}
        </div>
        <p className="mt-1 text-xs text-ink-500">Phones always show one column.</p>
      </fieldset>
      <Check id={`${uid}-f`} checked={!!s.collapsed} onChange={(v) => onChange({ collapsed: v || undefined })} label="Starts folded" hint="The person opens it when they need it." />
      <Check id={`${uid}-sw`} checked={s.visible_when !== undefined} onChange={(v) => onChange({ visible_when: v ? '' : undefined })} label="Only show this section when…" hint="The whole section, and every question in it, is hidden otherwise." />
      {s.visible_when !== undefined && <WelInput id={`${uid}-swv`} value={s.visible_when} onChange={(v) => onChange({ visible_when: v })} fields={names} fieldDefs={conditionFields} rows={1} />}
    </Panel>
  )
}
