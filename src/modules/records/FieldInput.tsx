import { Loader2, MapPin, Plus, Search, X } from 'lucide-react'
import { useCallback, useEffect, useId, useMemo, useState } from 'react'
import type { FieldDef, LineColumn } from '../../../shared/metadata.ts'
import { liveRows, totalColumns, type GeoValue } from '../../../shared/records.ts'
import { papi, type RecordList } from '../../services/platform/api'
import { useMetadata } from '../../services/platform/metadataContext'
import { inputCls } from '../sourcing/formStyles'
import { PhotoInput, SignatureInput } from './Evidence'
import { valueText } from './formatText'
import { LocationPicker, type AddressFromMap, type PickedLocation } from '../sourcing/LocationPicker'

type Props = { field: FieldDef; value: unknown; onChange: (v: unknown) => void; id: string; invalid: boolean; describedBy?: string; required: boolean; readOnly?: boolean; preview?: boolean; /** Names of linked records the server already sent, by id. */ names?: Record<string, string> }

/** One input per datatype (Bible §8.4). The value shape matches what the server stores. */
export function FieldInput({ field: f, value, onChange, id, invalid, describedBy, required, readOnly, preview, names }: Props) {
  const common = { id, 'aria-invalid': invalid || undefined, 'aria-describedby': describedBy, 'aria-required': required || undefined, disabled: readOnly }
  const str = value === null || value === undefined ? '' : String(value)
  // Copied from the linked record when saved: shown, never typed.
  if (f.fill_from)
    return <output id={id} aria-describedby={describedBy} className="flex min-h-10 items-center rounded-xl bg-canvas px-3 py-2 text-sm text-ink-900">{value === null || value === undefined || value === '' ? <span className="text-ink-500">Filled in when saved</span> : valueText(f, value)}</output>
  switch (f.datatype) {
    case 'line_items':
      return <LineItemsInput field={f} value={value} onChange={onChange} id={id} invalid={invalid} describedBy={describedBy} readOnly={readOnly} />
    case 'long_text':
      return <textarea {...common} rows={3} value={str} onChange={(e) => onChange(e.target.value)} className={inputCls} maxLength={f.constraints?.max_length ?? 10_000} />
    case 'number':
    case 'currency':
    case 'percent':
      return (
        <div className="relative">
          {f.datatype === 'currency' && <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-ink-500">₹</span>}
          <input {...common} inputMode="decimal" value={str} onChange={(e) => onChange(e.target.value)} className={`${inputCls} ${f.datatype === 'currency' ? 'pl-7' : ''} ${f.datatype === 'percent' ? 'pr-8' : ''}`} />
          {f.datatype === 'percent' && <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-ink-500">%</span>}
        </div>
      )
    case 'checkbox':
      return (
        <label className="flex min-h-10 items-center gap-2.5 text-sm">
          <input {...common} type="checkbox" checked={value === true} onChange={(e) => onChange(e.target.checked)} className="size-4 accent-brand-600" />
          {f.label}
        </label>
      )
    case 'date':
      return <input {...common} type="date" value={str.slice(0, 10)} onChange={(e) => onChange(e.target.value)} className={inputCls} />
    case 'datetime':
      return <input {...common} type="datetime-local" value={str ? toLocalInput(str) : ''} onChange={(e) => onChange(e.target.value ? new Date(e.target.value).toISOString() : '')} className={inputCls} />
    case 'picklist':
      return (
        <select {...common} value={str} onChange={(e) => onChange(e.target.value)} className={inputCls}>
          <option value="">{required ? 'Choose…' : '— None —'}</option>
          {(f.picklist_values ?? []).map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
        </select>
      )
    case 'multi_picklist': {
      const set = new Set(Array.isArray(value) ? (value as string[]) : [])
      return (
        <fieldset {...common} className="flex flex-wrap gap-x-4 gap-y-1.5 pt-1" aria-label={f.label}>
          {(f.picklist_values ?? []).map((p) => (
            <label key={p.value} className="flex items-center gap-2 text-sm">
              <input type="checkbox" disabled={readOnly} checked={set.has(p.value)} onChange={(e) => { const next = new Set(set); if (e.target.checked) next.add(p.value); else next.delete(p.value); onChange([...next]) }} className="size-4 accent-brand-600" />
              {p.label}
            </label>
          ))}
        </fieldset>
      )
    }
    case 'lookup':
      return <LookupInput names={names} field={f} value={typeof value === 'string' ? value : null} onChange={onChange} id={id} invalid={invalid} describedBy={describedBy} readOnly={readOnly} />
    case 'geo_point':
      return preview ? (
        <div className="grid h-28 place-items-center rounded-xl border border-dashed border-line bg-canvas text-sm text-ink-500">
          <span className="flex items-center gap-1.5"><MapPin className="size-4" aria-hidden /> Mappls map picker</span>
        </div>
      ) : (
        <GeoInput field={f} value={value as GeoValue | null} onChange={onChange} />
      )
    case 'phone':
      return <input {...common} type="tel" inputMode="tel" autoComplete="off" value={str} onChange={(e) => onChange(e.target.value)} className={inputCls} placeholder="+91 98765 43210" />
    case 'email':
      return <input {...common} type="email" value={str} onChange={(e) => onChange(e.target.value)} className={inputCls} />
    case 'photo':
      return <PhotoInput field={f} value={value} onChange={onChange} id={id} invalid={invalid} describedBy={describedBy} readOnly={readOnly} preview={preview} />
    case 'signature':
      return <SignatureInput field={f} value={value} onChange={onChange} id={id} invalid={invalid} describedBy={describedBy} readOnly={readOnly} preview={preview} />
    case 'formula':
    case 'score':
      return <output id={id} aria-describedby={describedBy} className="flex min-h-10 items-center rounded-xl bg-canvas px-3 py-2 text-sm font-medium tabular-nums text-ink-900">{valueText(f, value)}</output>
    case 'url':
      return <input {...common} type="url" value={str} onChange={(e) => onChange(e.target.value)} className={inputCls} placeholder="https://" />
    default:
      return <input {...common} value={str} onChange={(e) => onChange(e.target.value)} className={inputCls} maxLength={f.constraints?.max_length ?? 255} />
  }
}

type Row = Record<string, unknown>

/**
 * Line items: a small table that grows a row at a time. On a phone each row is a card. Worked-out columns
 * (qty * rate) update as the person types, exactly as the server will work them out.
 */
function LineItemsInput({ field: f, value, onChange, id, invalid, describedBy, readOnly }: { field: FieldDef; value: unknown; onChange: (v: unknown) => void; id: string; invalid: boolean; describedBy?: string; readOnly?: boolean }) {
  const cols = f.table?.columns ?? []
  const max = f.table?.max_rows ?? 50
  const rows: Row[] = Array.isArray(value) ? (value as Row[]) : []
  const shown = liveRows(f, rows)
  const setCell = (i: number, key: string, v: unknown) => onChange(rows.map((r, j) => (j === i ? { ...r, [key]: v } : r)))
  const add = () => onChange([...rows, Object.fromEntries(cols.filter((c) => !c.formula).map((c) => [c.key, c.datatype === 'checkbox' ? false : '']))])
  const totals = totalColumns(cols).map((c) => ({ c, sum: shown.reduce((s, r) => s + (Number(r[c.key]) || 0), 0) }))
  const cell = (c: LineColumn, r: Row, i: number) => {
    const label = `${c.label}, row ${i + 1}`
    const v = r[c.key]
    const s = v === null || v === undefined ? '' : String(v)
    if (c.formula) return <output aria-label={label} className="block py-2 text-sm tabular-nums">{s === '' ? '—' : c.datatype === 'currency' ? `₹${Number(v).toLocaleString('en-IN')}` : Number(v).toLocaleString('en-IN')}</output>
    if (c.datatype === 'checkbox') return <input type="checkbox" aria-label={label} disabled={readOnly} checked={v === true} onChange={(e) => setCell(i, c.key, e.target.checked)} className="size-4 accent-brand-600" />
    if (c.datatype === 'picklist')
      return (
        <select aria-label={label} disabled={readOnly} value={s} onChange={(e) => setCell(i, c.key, e.target.value)} className={`${inputCls} !mt-0`}>
          <option value="">{c.required ? 'Choose…' : '—'}</option>
          {(c.options ?? []).map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
      )
    if (c.datatype === 'date') return <input type="date" aria-label={label} disabled={readOnly} value={s.slice(0, 10)} onChange={(e) => setCell(i, c.key, e.target.value)} className={`${inputCls} !mt-0`} />
    const numeric = c.datatype === 'number' || c.datatype === 'currency'
    return <input aria-label={label} disabled={readOnly} inputMode={numeric ? 'decimal' : undefined} value={s} onChange={(e) => setCell(i, c.key, e.target.value)} className={`${inputCls} !mt-0 ${numeric ? 'text-right tabular-nums' : ''}`} maxLength={255} />
  }
  return (
    <div id={id} role="group" aria-describedby={describedBy} aria-invalid={invalid || undefined} className={`rounded-xl border ${invalid ? 'border-status-overdue' : 'border-line'} bg-surface p-2`}>
      {rows.length === 0 ? (
        <p className="px-1 py-2 text-sm text-ink-500">No rows yet.</p>
      ) : (
        <>
          {/* Wide screens: a table. */}
          <table className="hidden w-full text-sm sm:table">
            <thead>
              <tr className="text-left text-xs text-ink-500">
                {cols.map((c) => <th key={c.key} scope="col" className={`px-1 pb-1 font-medium ${c.datatype === 'number' || c.datatype === 'currency' ? 'text-right' : ''}`}>{c.label}{c.required && !c.formula ? <span className="text-status-overdue"> *</span> : ''}</th>)}
                <th scope="col" className="w-8"><span className="sr-only">Remove</span></th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r, i) => (
                <tr key={i} className="align-middle">
                  {cols.map((c) => <td key={c.key} className="px-1 py-0.5">{cell(c, r, i)}</td>)}
                  <td className="px-1">{!readOnly && <button type="button" onClick={() => onChange(rows.filter((_, j) => j !== i))} aria-label={`Remove row ${i + 1}`} className="grid size-7 place-items-center rounded-md text-ink-500 hover:bg-canvas"><X className="size-3.5" aria-hidden /></button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {/* Phones: a card per row. */}
          <ol className="space-y-2 sm:hidden">
            {shown.map((r, i) => (
              <li key={i} className="rounded-lg border border-line p-2">
                <div className="mb-1 flex items-center justify-between text-xs font-semibold text-ink-500">
                  Row {i + 1}
                  {!readOnly && <button type="button" onClick={() => onChange(rows.filter((_, j) => j !== i))} aria-label={`Remove row ${i + 1}`} className="grid size-7 place-items-center rounded-md hover:bg-canvas"><X className="size-3.5" aria-hidden /></button>}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {cols.map((c) => (
                    <div key={c.key} className={c.datatype === 'text' ? 'col-span-2' : ''}>
                      <span className="text-xs text-ink-500">{c.label}</span>
                      {cell(c, r, i)}
                    </div>
                  ))}
                </div>
              </li>
            ))}
          </ol>
        </>
      )}
      <div className="mt-1 flex flex-wrap items-center justify-between gap-2 px-1">
        {!readOnly && rows.length < max ? (
          <button type="button" onClick={add} className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-sm font-medium text-brand-700 hover:bg-canvas"><Plus className="size-4" aria-hidden /> Add a row</button>
        ) : <span className="text-xs text-ink-500">{rows.length >= max ? `At most ${max} rows.` : ''}</span>}
        {rows.length > 0 && totals.length > 0 && (
          <p className="text-sm tabular-nums text-ink-700">
            {totals.map((t) => `${t.c.label}: ${t.c.datatype === 'currency' ? `₹${t.sum.toLocaleString('en-IN', { maximumFractionDigits: 2 })}` : t.sum.toLocaleString('en-IN')}`).join(' · ')}
          </p>
        )}
      </div>
    </div>
  )
}

function toLocalInput(iso: string) {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}

/** A point on the Mappls map: tap, drag, search, or the device position; reverse geocoding names it. */
function GeoInput({ field, value, onChange }: { field: FieldDef; value: GeoValue | null; onChange: (v: unknown) => void }) {
  const picked: PickedLocation | null = useMemo(() => (value ? { location: { lat: value.lat, lng: value.lng }, method: 'map' } : null), [value])
  const onPick = useCallback((v: PickedLocation) => onChange({ lat: v.location.lat, lng: v.location.lng }), [onChange])
  const onAddress = useCallback(
    (a: AddressFromMap) => {
      if (value) onChange({ lat: value.lat, lng: value.lng, label: a.address })
    },
    [onChange, value],
  )
  const label = field.label.toLowerCase()
  return (
    <div>
      <LocationPicker value={picked} onChange={onPick} onAddress={onAddress} ariaLabel={`Pick the ${label} on the map`} tapHint={`Tap the map to set the ${label}`} pinTitle={`${field.label} (drag to adjust)`} />
      {value?.label && <p className="mt-1 text-xs text-ink-500">Address from Mappls: {value.label}</p>}
    </div>
  )
}

/** Search records of the target object by name (generated data API, q=). */
function LookupInput({ field, value, onChange, id, invalid, describedBy, readOnly, names }: { names?: Record<string, string>; field: FieldDef; value: string | null; onChange: (v: unknown) => void; id: string; invalid: boolean; describedBy?: string; readOnly?: boolean }) {
  const { snap } = useMetadata()
  const target = field.lookup_object ? snap?.objects[field.lookup_object] : undefined
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const [results, setResults] = useState<RecordList | null>(null)
  const [loading, setLoading] = useState(false)
  const [picked, setSelectedName] = useState<string | null>(null)
  // The server's name first: the linked record itself may be outside this person's reach.
  const selectedName = picked ?? (value ? names?.[value] : null) ?? null
  const listId = useId()

  // Name of the current value (editing an existing record).
  useEffect(() => {
    if (!value || !field.lookup_object || selectedName) return
    const ctrl = new AbortController()
    papi<{ record: { data: Record<string, unknown> } }>(`/data/${field.lookup_object}/${value}`, { signal: ctrl.signal })
      .then((r) => setSelectedName(String(r.record.data[target?.name_field ?? ''] ?? value)))
      .catch(() => {})
    return () => ctrl.abort()
  }, [value, field.lookup_object, target?.name_field, selectedName])

  useEffect(() => {
    if (!open || !field.lookup_object) return
    const ctrl = new AbortController()
    const t = setTimeout(() => {
      setLoading(true)
      papi<RecordList>(`/data/${field.lookup_object}?limit=8&q=${encodeURIComponent(q)}&sort=${target?.name_field ?? 'updated_at'}:asc`, { signal: ctrl.signal })
        .then(setResults)
        .catch(() => setResults(null))
        .finally(() => setLoading(false))
    }, 250)
    return () => {
      clearTimeout(t)
      ctrl.abort()
    }
  }, [q, open, field.lookup_object, target?.name_field])

  if (value)
    return (
      <div className={`flex min-h-10 items-center justify-between gap-2 rounded-xl border px-3 py-2 text-sm ${invalid ? 'border-status-overdue' : 'border-line'} bg-surface`}>
        <span className="truncate font-medium">{selectedName ?? value}</span>
        {!readOnly && (
          <button type="button" onClick={() => { onChange(null); setSelectedName(null) }} aria-label={`Clear ${field.label}`} className="grid size-6 place-items-center rounded-md text-ink-500 hover:bg-canvas">
            <X className="size-3.5" aria-hidden />
          </button>
        )}
      </div>
    )
  return (
    <div className="relative">
      <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-300" aria-hidden />
      <input
        id={id}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        disabled={readOnly}
        value={q}
        onChange={(e) => { setQ(e.target.value); setOpen(true) }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        placeholder={`Search ${target?.plural_label.toLowerCase() ?? 'records'}`}
        className={`${inputCls} pl-9`}
      />
      {open && (
        <ul id={listId} role="listbox" className="absolute z-30 mt-1 max-h-64 w-full overflow-y-auto rounded-xl border border-line bg-surface p-1 shadow-card">
          {loading && !results && <li className="flex items-center gap-2 px-3 py-2 text-sm text-ink-500"><Loader2 className="size-4 animate-spin" aria-hidden /> Searching…</li>}
          {results?.records.length === 0 && <li className="px-3 py-2 text-sm text-ink-500">No {target?.plural_label.toLowerCase() ?? 'records'} match.</li>}
          {results?.records.map((r) => {
            const name = String(r.data[target?.name_field ?? ''] ?? r.id)
            return (
              <li key={r.id} role="option" aria-selected={false}>
                <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => { onChange(r.id); setSelectedName(name); setQ(''); setOpen(false) }} className="w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-canvas">
                  <span className="font-medium">{name}</span>
                  {(r.data.mw__code ?? r.data.mw__phone) ? <span className="ml-2 text-xs text-ink-500">{String(r.data.mw__code ?? r.data.mw__phone)}</span> : null}
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

