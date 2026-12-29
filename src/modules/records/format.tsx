import { Link } from 'react-router'
import type { FieldDef } from '../../../shared/metadata.ts'
import { isBlank, totalColumns } from '../../../shared/records.ts'
import { FileFacts, FileImage } from './Evidence'
import { formatDate, valueText } from './formatText'

export function PicklistPill({ field, value }: { field: FieldDef; value: string }) {
  const color = field.picklist_values?.find((p) => p.value === value)?.color
  const label = field.picklist_values?.find((p) => p.value === value)?.label ?? value
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-canvas px-2 py-0.5 text-xs font-medium text-ink-700 ring-1 ring-inset ring-line">
      {color && <span className="size-2 rounded-full" style={{ backgroundColor: color }} aria-hidden />}
      {label}
    </span>
  )
}

const cellText = (datatype: string, v: unknown) =>
  v === null || v === undefined || v === '' ? '—' : datatype === 'currency' ? `₹${Number(v).toLocaleString('en-IN', { maximumFractionDigits: 2 })}` : datatype === 'number' ? Number(v).toLocaleString('en-IN') : datatype === 'checkbox' ? (v ? 'Yes' : 'No') : datatype === 'date' ? formatDate(String(v)) : String(v)

/** Line items on a record page: the rows, and a total under each number column. */
function LineItemsTable({ field, rows }: { field: FieldDef; rows: Record<string, unknown>[] }) {
  const cols = field.table?.columns ?? []
  const num = (d: string) => d === 'number' || d === 'currency'
  const summed = new Set(totalColumns(cols).map((c) => c.key))
  return (
    <div className="overflow-x-auto rounded-lg ring-1 ring-line">
      <table className="w-full text-sm">
        <caption className="sr-only">{field.label}</caption>
        <thead className="bg-canvas text-left text-xs text-ink-500">
          <tr>{cols.map((c) => <th key={c.key} scope="col" className={`px-2.5 py-1.5 font-medium ${num(c.datatype) ? 'text-right' : ''}`}>{c.label}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((r, i) => <tr key={i}>{cols.map((c) => <td key={c.key} className={`px-2.5 py-1.5 ${num(c.datatype) ? 'text-right tabular-nums' : ''}`}>{cellText(c.datatype, r[c.key])}</td>)}</tr>)}
        </tbody>
        {summed.size > 0 && rows.length > 1 && (
          <tfoot className="border-t border-line font-medium">
            <tr>{cols.map((c, i) => <td key={c.key} className={`px-2.5 py-1.5 ${num(c.datatype) ? 'text-right tabular-nums' : ''}`}>{summed.has(c.key) ? cellText(c.datatype, rows.reduce((s, r) => s + (Number(r[c.key]) || 0), 0)) : i === 0 ? 'Total' : ''}</td>)}</tr>
          </tfoot>
        )}
      </table>
    </div>
  )
}

/** Rich value for tables and detail pages. */
export function FieldValue({ field, value, names = {}, full = false, closed }: { field: FieldDef | undefined; value: unknown; names?: Record<string, string>; full?: boolean; /** Linked records this person cannot open: their name, without a link. */ closed?: string[] }) {
  if (isBlank(value) || !field) return <span className="text-ink-500">{isBlank(value) ? '—' : String(value)}</span>
  if (field.datatype === 'line_items') return full ? <LineItemsTable field={field} rows={value as Record<string, unknown>[]} /> : <>{valueText(field, value)}</>
  if (field.datatype === 'picklist') return <PicklistPill field={field} value={String(value)} />
  if (field.datatype === 'multi_picklist') return <span className="flex flex-wrap gap-1">{(value as string[]).map((v) => <PicklistPill key={v} field={field} value={v} />)}</span>
  if (field.datatype === 'lookup' && closed?.includes(String(value))) return <>{names[String(value)] ?? String(value)}</>
  if (field.datatype === 'lookup' && field.lookup_object)
    return (
      <Link to={`/o/${field.lookup_object}/${String(value)}`} className="font-medium text-brand-700 hover:underline" onClick={(e) => e.stopPropagation()}>
        {names[String(value)] ?? String(value)}
      </Link>
    )
  if (field.datatype === 'url') return <a href={String(value)} target="_blank" rel="noreferrer" className="text-brand-700 hover:underline">{String(value)}</a>
  if (field.datatype === 'email') return <a href={`mailto:${String(value)}`} className="text-brand-700 hover:underline">{String(value)}</a>
  if (field.datatype === 'phone') return <a href={`tel:${String(value)}`} className="text-brand-700 hover:underline">{String(value)}</a>
  if (field.datatype === 'photo')
    return (
      <span className="flex flex-wrap gap-2">
        {(value as string[]).map((id, i) => (
          <span key={id} className="w-28">
            <FileImage id={id} alt={`${field.label} ${i + 1}`} className="aspect-square w-28 rounded-lg ring-1 ring-line" />
            <FileFacts id={id} />
          </span>
        ))}
      </span>
    )
  if (field.datatype === 'signature') return <FileImage id={String(value)} alt={`${field.label}: signed`} className="h-16 w-48 rounded-lg bg-white ring-1 ring-line" />
  if (field.datatype === 'score' && typeof value === 'string')
    return <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-semibold ${value === 'fail' ? 'bg-red-50 text-status-overdue' : 'bg-green-50 text-status-completed'}`}>{value === 'fail' ? 'Fail' : 'Pass'}</span>
  if (field.datatype === 'long_text') return <span className="whitespace-pre-line">{String(value)}</span>
  if (['currency', 'number', 'percent'].includes(field.datatype)) return <span className="tabular-nums">{valueText(field, value, names)}</span>
  return <>{valueText(field, value, names)}</>
}
