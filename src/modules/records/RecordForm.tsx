import { AlertTriangle } from 'lucide-react'
import { useId, useMemo } from 'react'
import { fieldsOf, type FieldDef, type FormDef, type Snapshot } from '../../../shared/metadata.ts'
import { applyFormulas, visibleFormFields, type RecordData, type RecordIssue } from '../../../shared/records.ts'
import { FieldInput } from './FieldInput'
import { papi } from '../../services/platform/api'

const today = () => new Date().toISOString().slice(0, 10)

/**
 * Renders a form definition (Bible §13.2): sections, 1 or 2 columns, conditional visibility via WEL, form-level
 * requiredness. Shared by field users (records) and the Studio's live preview.
 */
export function RecordForm({
  snap,
  object,
  form,
  data,
  prior,
  onChange,
  issues,
  preview = false,
  fieldsOverride,
  idPrefix,
  locked,
  names,
}: {
  /** Fields this person cannot change now, and why (settled by the workflow, or a manager's to set). */
  locked?: Map<string, string>
  names?: Record<string, string>
  /** Prefix of input ids, so an ErrorSummary can link to them. */
  idPrefix?: string
  snap: Snapshot
  object: string
  form: FormDef
  data: RecordData
  prior: RecordData | null
  onChange: (field: string, value: unknown) => void
  issues: RecordIssue[]
  preview?: boolean
  /** Studio preview: the working (unpublished) field definitions. */
  fieldsOverride?: FieldDef[]
}) {
  const generated = useId()
  const uid = idPrefix ?? generated
  const fields = useMemo(() => new Map((fieldsOverride ?? fieldsOf(snap, object)).map((f) => [f.api_name, f])), [fieldsOverride, snap, object])
  // Calculated fields update as the person types, exactly as the server will work them out.
  const live = applyFormulas([...fields.values()], data, prior, today())
  const visible = visibleFormFields(form, live, prior, today())
  // The workflow's state field changes only through the workflow's actions, never on the form.
  const stateField = snap.workflows?.[object]?.state_field
  const byField = new Map<string, string>()
  for (const i of issues) if (i.field && !byField.has(i.field)) byField.set(i.field, i.message)
  // Fields filled from a linked record show its value as soon as the link is chosen (the server copies it again on save).
  const change = (f: FieldDef, value: unknown) => {
    onChange(f.api_name, value)
    if (f.datatype !== 'lookup' || preview) return
    const fills = [...fields.values()].filter((x) => x.fill_from?.lookup === f.api_name)
    if (!fills.length) return
    if (typeof value !== 'string' || !value || !f.lookup_object) {
      for (const x of fills) onChange(x.api_name, null)
      return
    }
    papi<{ record: { data: RecordData } }>(`/data/${f.lookup_object}/${value}`)
      .then((r) => { for (const x of fills) onChange(x.api_name, r.record.data[x.fill_from!.field] ?? null) })
      .catch(() => {})
  }

  return (
    <div className="space-y-6">
      {form.sections.map((s) => {
        const shown = s.fields.filter((p) => visible.has(p.field) && fields.has(p.field))
        if (!shown.length) return null
        return (
          <Section key={s.id} label={s.label} collapsed={!!s.collapsed && !preview && !shown.some((p) => byField.has(p.field))}>
            <div className={`grid gap-x-4 gap-y-4 ${s.columns === 2 ? 'sm:grid-cols-2' : ''}`}>
              {shown.map((p) => {
                const f = fields.get(p.field)!
                const id = `${uid}-${f.api_name}`
                const err = byField.get(f.api_name)
                const required = f.required || !!p.required
                const wide = f.datatype === 'geo_point' || f.datatype === 'long_text' || f.datatype === 'multi_picklist' || f.datatype === 'line_items'
                const from = f.fill_from ? fields.get(f.fill_from.lookup)?.label : undefined
                const why = preview ? undefined : locked?.get(f.api_name)
                const describedBy = err ? `${id}-err` : why || f.help_text || (f.api_name === stateField && !preview) ? `${id}-hint` : undefined
                return (
                  <div key={f.api_name} className={wide && s.columns === 2 ? 'sm:col-span-2' : ''}>
                    {f.datatype !== 'checkbox' && (
                      <label htmlFor={id} className="text-sm font-medium text-ink-900">
                        {f.label}
                        {f.datatype === 'formula' || f.datatype === 'score' ? <span className="font-normal text-ink-500"> (calculated)</span> : from ? <span className="font-normal text-ink-500"> (from {from})</span> : required ? <span className="text-status-overdue"> *</span> : <span className="font-normal text-ink-500"> (optional)</span>}
                      </label>
                    )}
                    <div className={f.datatype === 'checkbox' ? '' : 'mt-0.5'}>
                      <FieldInput names={names} field={f} value={live[f.api_name]} onChange={(v) => change(f, v)} id={id} invalid={!!err} describedBy={describedBy} required={required} readOnly={(p.readonly || !!why || f.api_name === stateField) && !preview} preview={preview} />
                    </div>
                    {f.api_name === stateField && !preview && !err && <p id={`${id}-hint`} className="mt-1 text-xs text-ink-500">Changes through the actions on the record, not here.</p>}
                    {why && !err && f.api_name !== stateField && <p id={`${id}-hint`} className="mt-1 text-xs text-ink-500">{why}</p>}
                    {f.help_text && !why && !err && f.api_name !== stateField && <p id={`${id}-hint`} className="mt-1 text-xs text-ink-500">{f.help_text}</p>}
                    {err && (
                      <p id={`${id}-err`} className="mt-1 flex items-start gap-1 text-xs font-medium text-status-overdue">
                        <AlertTriangle className="mt-px size-3.5 shrink-0" aria-hidden />
                        {err}
                      </p>
                    )}
                  </div>
                )
              })}
            </div>
          </Section>
        )
      })}
    </div>
  )
}

/** A form section: open, or folded until the person opens it (it opens by itself when it holds a problem). */
function Section({ label, collapsed, children }: { label: string; collapsed: boolean; children: React.ReactNode }) {
  if (!collapsed)
    return (
      <fieldset className="min-w-0">
        <legend className="mb-3 text-sm font-semibold text-ink-900">{label}</legend>
        {children}
      </fieldset>
    )
  return (
    <details className="min-w-0 rounded-xl border border-line p-3">
      <summary className="cursor-pointer text-sm font-semibold text-ink-900">{label}</summary>
      <fieldset className="mt-3 min-w-0" aria-label={label}>{children}</fieldset>
    </details>
  )
}

/** Summary of problems at the top of a form; each links to its field. */
export function ErrorSummary({ issues, fields, idPrefix }: { issues: RecordIssue[]; fields: Map<string, FieldDef>; idPrefix?: string }) {
  if (!issues.length) return null
  return (
    <div role="alert" tabIndex={-1} className="rounded-xl border border-red-200 bg-red-50 p-3.5 text-sm text-red-900">
      <p className="flex items-center gap-1.5 font-semibold">
        <AlertTriangle className="size-4" aria-hidden /> {issues.length === 1 ? 'Fix 1 problem before saving' : `Fix ${issues.length} problems before saving`}
      </p>
      <ul className="mt-1.5 list-disc space-y-0.5 pl-5">
        {issues.map((i, n) => (
          <li key={n}>
            {i.field && fields.has(i.field) && idPrefix ? (
              <a href={`#${idPrefix}-${i.field}`} className="underline">{i.message}</a>
            ) : (
              i.message
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}
