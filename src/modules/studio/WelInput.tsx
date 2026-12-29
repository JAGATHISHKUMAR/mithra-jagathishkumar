import { CheckCircle2, Code2, ListFilter, Plus, X, XCircle } from 'lucide-react'
import { useState } from 'react'
import type { FieldDef } from '../../../shared/metadata.ts'
import { compileWel, WEL_FUNCTIONS } from '../../../shared/wel.ts'
import { inputCls } from '../sourcing/formStyles'
import { asConditionField, needsValue, opsFor, parseWel, rowsToWel, TODAY, type Op, type Row, type Rows } from './conditions'

const smallCls = 'rounded-lg border border-line bg-surface px-2 py-1.5 text-sm'

/**
 * A condition box (Bible Ch.11). Given the object's fields it starts as rows (field · operator · value, all or any),
 * which write the WEL for you; "Formula" shows the expression itself for anything rows cannot say. Either way the
 * expression is checked live against the object's fields.
 */
export function WelInput({ id, value, onChange, fields, fieldDefs: rawDefs, placeholder, rows = 2 }: { id: string; value: string; onChange: (v: string) => void; fields: string[]; fieldDefs?: FieldDef[]; placeholder?: string; rows?: number }) {
  const fieldDefs = rawDefs?.map(asConditionField)
  const parsed = fieldDefs ? parseWel(value) : null
  const [mode, setMode] = useState<'rows' | 'formula'>(fieldDefs && parsed ? 'rows' : 'formula')
  const r = value.trim() ? compileWel(value, new Set([...fields, 'id', 'created_at', 'updated_at'])) : null
  const canRows = !!fieldDefs && !!parsed
  const showRows = mode === 'rows' && canRows

  return (
    <div>
      {fieldDefs && (
        <div className="mb-1.5 flex gap-1" role="group" aria-label="How to write the condition">
          <button type="button" onClick={() => setMode('rows')} aria-pressed={showRows} disabled={!canRows} title={canRows ? undefined : 'This formula is too complex for rows: edit it as a formula.'} className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium disabled:opacity-50 ${showRows ? 'bg-brand-50 text-brand-700' : 'text-ink-500 hover:bg-canvas'}`}>
            <ListFilter className="size-3.5" aria-hidden /> Conditions
          </button>
          <button type="button" onClick={() => setMode('formula')} aria-pressed={!showRows} className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium ${!showRows ? 'bg-brand-50 text-brand-700' : 'text-ink-500 hover:bg-canvas'}`}>
            <Code2 className="size-3.5" aria-hidden /> Formula
          </button>
        </div>
      )}
      {showRows ? (
        <RowsEditor id={id} value={parsed} fields={fieldDefs} onChange={(c) => onChange(rowsToWel(c, fieldDefs))} />
      ) : (
        <textarea
          id={id}
          rows={rows}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          spellCheck={false}
          placeholder={placeholder}
          aria-invalid={r && !r.ok ? true : undefined}
          aria-describedby={`${id}-wel`}
          className={`${inputCls} font-mono !text-[13px]`}
        />
      )}
      <p id={`${id}-wel`} aria-live="polite" className="mt-1 flex items-start gap-1 text-xs">
        {!r ? (
          <span className="text-ink-500">{showRows ? 'No conditions: always.' : <>Fields by api_name, e.g. <code>c__amount &gt; 1000 AND ISBLANK(c__notes)</code>. Functions: {WEL_FUNCTIONS.slice(0, 10).join(', ')}…</>}</span>
        ) : r.ok ? (
          <span className="flex min-w-0 items-center gap-1 text-green-800"><CheckCircle2 className="size-3.5 shrink-0" aria-hidden /> Valid{showRows ? '' : r.refs.length ? ` · uses ${r.refs.map((x) => fieldDefs?.find((f) => f.api_name === x)?.label ?? x).join(', ')}` : ''}</span>
        ) : (
          <span className="flex items-start gap-1 font-medium text-status-overdue"><XCircle className="mt-px size-3.5 shrink-0" aria-hidden /> {r.error.message}</span>
        )}
      </p>
    </div>
  )
}

function RowsEditor({ id, value, fields, onChange }: { id: string; value: Rows; fields: FieldDef[]; onChange: (c: Rows) => void }) {
  // Incomplete rows are kept here while being filled in; the expression holds only the complete ones.
  const [draft, setDraft] = useState<Rows>(value)
  const set = (c: Rows) => { setDraft(c); onChange(c) }
  const by = new Map(fields.map((f) => [f.api_name, f]))
  const usable = fields.filter((f) => f.datatype !== 'multi_picklist')
  const edit = (i: number, patch: Partial<Row>) => set({ ...draft, rows: draft.rows.map((r, j) => (j === i ? { ...r, ...patch } : r)) })

  return (
    <div id={id} className="space-y-2 rounded-xl border border-line bg-canvas/50 p-2.5">
      {draft.rows.length > 1 && (
        <label className="flex items-center gap-1.5 text-sm">
          Match
          <select value={draft.join} onChange={(e) => set({ ...draft, join: e.target.value as Rows['join'] })} className={smallCls}>
            <option value="AND">all of these</option>
            <option value="OR">any of these</option>
          </select>
        </label>
      )}
      {draft.rows.map((row, i) => {
        const f = by.get(row.field)
        const ops = opsFor(f)
        return (
          <div key={i} className="flex flex-wrap items-center gap-1.5">
            {i > 0 && <span className="w-8 text-xs font-semibold text-ink-500">{draft.join === 'AND' ? 'and' : 'or'}</span>}
            <select aria-label={`Condition ${i + 1}: field`} value={row.field} onChange={(e) => {
              const nf = by.get(e.target.value)
              const nops = opsFor(nf)
              edit(i, { field: e.target.value, op: nops.some((o) => o.op === row.op) ? row.op : nops[0].op, value: '' })
            }} className={`${smallCls} min-w-36`}>
              <option value="">Choose a field…</option>
              {usable.map((x) => <option key={x.api_name} value={x.api_name}>{x.label}</option>)}
            </select>
            <select aria-label={`Condition ${i + 1}: test`} value={row.op} onChange={(e) => edit(i, { op: e.target.value as Op })} className={smallCls}>
              {ops.map((o) => <option key={o.op} value={o.op}>{o.label}</option>)}
            </select>
            {needsValue(row.op) && <ValueInput label={`Condition ${i + 1}: value`} field={f} value={row.value} onChange={(v) => edit(i, { value: v })} />}
            <button type="button" onClick={() => set({ ...draft, rows: draft.rows.filter((_, j) => j !== i) })} aria-label={`Remove condition ${i + 1}`} className="rounded-lg p-1.5 text-ink-500 hover:bg-surface hover:text-status-overdue">
              <X className="size-4" aria-hidden />
            </button>
          </div>
        )
      })}
      <button type="button" onClick={() => setDraft({ ...draft, rows: [...draft.rows, { field: '', op: 'eq', value: '' }] })} className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-sm font-medium text-brand-700 hover:bg-surface">
        <Plus className="size-4" aria-hidden /> Add condition
      </button>
    </div>
  )
}

function ValueInput({ label, field, value, onChange }: { label: string; field: FieldDef | undefined; value: string; onChange: (v: string) => void }) {
  if (field?.datatype === 'picklist' && field.picklist_values?.length)
    return (
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className={smallCls}>
        <option value="">Choose…</option>
        {field.picklist_values.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
      </select>
    )
  if (field?.datatype === 'date' || field?.datatype === 'datetime')
    return (
      <span className="inline-flex items-center gap-1">
        <select aria-label={`${label}: kind`} value={value === TODAY ? 'today' : 'date'} onChange={(e) => onChange(e.target.value === 'today' ? TODAY : '')} className={smallCls}>
          <option value="today">today</option>
          <option value="date">a date</option>
        </select>
        {value !== TODAY && <input aria-label={label} type="date" value={value} onChange={(e) => onChange(e.target.value)} className={smallCls} />}
      </span>
    )
  const numeric = field && ['number', 'currency', 'percent'].includes(field.datatype)
  return <input aria-label={label} type={numeric ? 'number' : 'text'} inputMode={numeric ? 'decimal' : undefined} value={value} onChange={(e) => onChange(e.target.value)} className={`${smallCls} w-40`} />
}
