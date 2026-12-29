import { Check, ClipboardPaste, Copy, Download, FileUp, Loader2, Plus, Trash2, Upload, UserPlus } from 'lucide-react'
import { useId, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { fieldsOf, type FieldDef, type ObjectDef } from '../../../shared/metadata.ts'
import { Button } from '../../components/ui/Button'
import { papi, PlatformApiError } from '../../services/platform/api'
import { useMetadata } from '../../services/platform/metadataContext'
import { inputCls } from '../sourcing/formStyles'
import { downloadText, parseSheet, suggestMapping, toCsv, type Target } from './setupSheets'

const ROLE_OPTIONS = [
  { value: 'field_officer', label: 'Field user (with sign-in)' },
  { value: 'none', label: 'Team member, no sign-in yet' },
  { value: 'branch_manager', label: 'Manager' },
  { value: 'head_office', label: 'Head office' },
  { value: 'hr', label: 'HR' },
] as const
type RoleValue = (typeof ROLE_OPTIONS)[number]['value']
type TeamRow = { name: string; phone: string; zone: string; role: RoleValue }
type TeamResult = { row: number; ok: boolean; name: string; code?: string | null; sign_in?: { username: string; password: string; role: string } | null; error?: string }

const blankRow = (): TeamRow => ({ name: '', phone: '', zone: '', role: 'field_officer' })

/** "Manager", "field", "HR"… as typed in a sheet, to a role. */
function roleOf(s: string): RoleValue {
  const t = s.toLowerCase()
  if (/manager|lead|supervisor/.test(t)) return 'branch_manager'
  if (/head|ho\b/.test(t)) return 'head_office'
  if (/\bhr\b|human/.test(t)) return 'hr'
  if (/no sign|none|without/.test(t)) return 'none'
  return 'field_officer'
}

export function CopyText({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      onClick={() => void navigator.clipboard?.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) })}
      className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-brand-700 hover:bg-brand-50"
      aria-label={`Copy ${label}`}
    >
      {copied ? <Check className="size-3.5" aria-hidden /> : <Copy className="size-3.5" aria-hidden />} {copied ? 'Copied' : 'Copy'}
    </button>
  )
}

/**
 * Add the field team several at a time: typed in, or pasted from a spreadsheet (name, mobile, zone, role). Field
 * users and managers get a sign-in with a first password, shown here once to hand out.
 */
export function TeamForm({ onDone, seats }: { onDone: () => void; seats: string }) {
  const uid = useId()
  const [rows, setRows] = useState<TeamRow[]>([blankRow(), blankRow(), blankRow()])
  const [paste, setPaste] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [results, setResults] = useState<TeamResult[] | null>(null)

  const set = (i: number, k: keyof TeamRow, v: string) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, [k]: v } : r)))
  const filled = rows.filter((r) => r.name.trim())

  function usePasted() {
    const sheet = parseSheet(paste ?? '')
    const body = sheet.length && /name/i.test(sheet[0][0] ?? '') ? sheet.slice(1) : sheet
    const got = body.map((c) => ({ name: c[0] ?? '', phone: c[1] ?? '', zone: c[2] ?? '', role: roleOf(c[3] ?? '') }))
    if (!got.length) return setError('Nothing to add: paste rows with a name in the first column.')
    setRows(got)
    setPaste(null)
    setError(null)
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (!filled.length) return setError('Enter at least one name.')
    setBusy(true)
    try {
      const r = await papi<{ results: TeamResult[] }>('/setup/team', { body: { rows: filled.map((x) => ({ name: x.name.trim(), phone: x.phone.trim(), zone: x.zone.trim(), role: x.role })) } })
      setResults(r.results)
      onDone()
    } catch (x) {
      setError(x instanceof PlatformApiError ? [x.message, x.remediation].filter(Boolean).join(' ') : 'Something went wrong. Try again.')
    } finally {
      setBusy(false)
    }
  }

  if (results) {
    const ok = results.filter((r) => r.ok)
    const withSignIn = ok.filter((r) => r.sign_in)
    const sheet = [['Name', 'Team code', 'Username', 'First password', 'Role'], ...withSignIn.map((r) => [r.name, r.code ?? '', r.sign_in!.username, r.sign_in!.password, r.sign_in!.role.replace('_', ' ')])]
    return (
      <div className="flex flex-col gap-3">
        <p role="status" className="text-sm text-ink-700">
          Added {ok.length} of {results.length}.{withSignIn.length ? ' Give each person their username and first password; these passwords are shown only now. They can change it after signing in.' : ''}
        </p>
        <div className="overflow-x-auto rounded-xl border border-line">
          <table className="w-full text-left text-sm">
            <thead className="bg-canvas text-xs text-ink-500">
              <tr><th className="px-3 py-2 font-medium">Name</th><th className="px-3 py-2 font-medium">Team code</th><th className="px-3 py-2 font-medium">Username</th><th className="px-3 py-2 font-medium">First password</th></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {results.map((r) => (
                <tr key={r.row}>
                  <td className="px-3 py-2">{r.name}</td>
                  {r.ok ? (
                    <>
                      <td className="px-3 py-2 font-mono text-xs">{r.code ?? '–'}</td>
                      <td className="px-3 py-2 font-mono text-xs">{r.sign_in?.username ?? 'No sign-in'}</td>
                      <td className="px-3 py-2 font-mono text-xs">{r.sign_in ? <>{r.sign_in.password} <CopyText text={`${r.sign_in.username} / ${r.sign_in.password}`} label={`sign-in for ${r.name}`} /></> : '–'}</td>
                    </>
                  ) : (
                    <td colSpan={3} className="px-3 py-2 text-status-overdue">Not added: {r.error}</td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap gap-2">
          {withSignIn.length > 0 && <Button variant="secondary" onClick={() => downloadText('mithra-sign-ins.csv', toCsv(sheet))}><Download className="size-4" aria-hidden /> Download sign-ins (CSV)</Button>}
          <Button variant="secondary" onClick={() => { setResults(null); setRows([blankRow(), blankRow(), blankRow()]) }}><Plus className="size-4" aria-hidden /> Add more people</Button>
        </div>
      </div>
    )
  }

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-3" aria-label="Add your team">
      <p className="text-xs text-ink-500">{seats}</p>
      {paste !== null ? (
        <div className="flex flex-col gap-2">
          <label htmlFor={`${uid}-paste`} className="text-sm font-medium text-ink-900">Paste rows from your spreadsheet</label>
          <p className="text-xs text-ink-500">Columns in this order: name, mobile, zone, role (field, manager, HR, head office). A heading row is skipped.</p>
          <textarea id={`${uid}-paste`} value={paste} onChange={(e) => setPaste(e.target.value)} rows={6} className={`${inputCls} font-mono text-xs`} placeholder={'Priya Sharma\t9845012345\tJayanagar\tfield\nArjun Rao\t9845098765\tSouth\tmanager'} />
          <div className="flex gap-2">
            <Button type="button" onClick={usePasted}>Use these rows</Button>
            <Button type="button" variant="secondary" onClick={() => setPaste(null)}>Cancel</Button>
          </div>
        </div>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[40rem] text-left text-sm">
              <thead className="text-xs text-ink-500">
                <tr><th className="pb-1 font-medium">Name</th><th className="pb-1 font-medium">Mobile</th><th className="pb-1 font-medium">Zone or area</th><th className="pb-1 font-medium">Access</th><th className="sr-only">Remove</th></tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i}>
                    <td className="py-1 pr-2"><input aria-label={`Name, row ${i + 1}`} value={r.name} onChange={(e) => set(i, 'name', e.target.value)} className={inputCls} autoComplete="off" /></td>
                    <td className="py-1 pr-2"><input aria-label={`Mobile, row ${i + 1}`} type="tel" value={r.phone} onChange={(e) => set(i, 'phone', e.target.value)} className={inputCls} autoComplete="off" /></td>
                    <td className="py-1 pr-2"><input aria-label={`Zone, row ${i + 1}`} value={r.zone} onChange={(e) => set(i, 'zone', e.target.value)} className={inputCls} autoComplete="off" /></td>
                    <td className="py-1 pr-2">
                      <select aria-label={`Access, row ${i + 1}`} value={r.role} onChange={(e) => set(i, 'role', e.target.value)} className={inputCls}>
                        {ROLE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                      </select>
                    </td>
                    <td className="py-1">
                      <button type="button" onClick={() => setRows((rs) => (rs.length > 1 ? rs.filter((_, j) => j !== i) : [blankRow()]))} className="grid size-9 place-items-center rounded-lg text-ink-500 hover:bg-canvas" aria-label={`Remove row ${i + 1}`}>
                        <Trash2 className="size-4" aria-hidden />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="ghost" onClick={() => setRows((rs) => [...rs, blankRow()])}><Plus className="size-4" aria-hidden /> Add a row</Button>
            <Button type="button" variant="ghost" onClick={() => setPaste('')}><ClipboardPaste className="size-4" aria-hidden /> Paste from a spreadsheet</Button>
          </div>
        </>
      )}
      {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
      {paste === null && (
        <div>
          <Button type="submit" disabled={busy}>{busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <UserPlus className="size-4" aria-hidden />} Add {filled.length || ''} {filled.length === 1 ? 'person' : 'people'}</Button>
        </div>
      )}
    </form>
  )
}

// ---------- Clients from a spreadsheet ----------

const SKIP: FieldDef['datatype'][] = ['photo', 'signature', 'formula', 'score', 'line_items']
type ImportResult = { ok: number; failed: number; checked_only: boolean; results: { row: number; ok: boolean; errors?: string[] }[] }

/** Columns a sheet can fill: each field, and for a map point, its latitude and longitude as two columns. */
function targetsOf(fields: FieldDef[]): Target[] {
  return fields
    .filter((f) => !SKIP.includes(f.datatype) && !f.fill_from)
    .flatMap((f) => (f.datatype === 'geo_point' ? [{ key: `${f.api_name}#lat`, label: `${f.label} latitude` }, { key: `${f.api_name}#lng`, label: `${f.label} longitude` }, { key: f.api_name, label: `${f.label} (lat, lng)` }] : [{ key: f.api_name, label: f.label }]))
}

/** How a field takes its value in a sheet. */
function formatHint(f: FieldDef): string {
  switch (f.datatype) {
    case 'date': return '31/12/2026'
    case 'checkbox': return 'yes / no'
    case 'picklist': return (f.picklist_values ?? []).map((p) => p.label).slice(0, 4).join(' / ')
    case 'multi_picklist': return 'values separated by ;'
    case 'lookup': return 'the name or code'
    case 'geo_point': return '12.9716, 77.5946'
    case 'number': case 'currency': case 'percent': return 'a number'
    default: return ''
  }
}

/**
 * Import an object's records from a CSV file or rows pasted from a sheet: columns matched to fields (the admin can
 * change each match), checked by the server first, then saved. Rows that cannot be read are listed with the reason.
 */
export function ImportClients({ object, onDone }: { object: ObjectDef; onDone: () => void }) {
  const uid = useId()
  const { snap } = useMetadata()
  const fields = useMemo(() => (snap ? fieldsOf(snap, object.api_name) : []), [snap, object.api_name])
  const targets = useMemo(() => targetsOf(fields), [fields])
  const fileRef = useRef<HTMLInputElement>(null)
  const [sheet, setSheet] = useState<string[][] | null>(null)
  const [mapping, setMapping] = useState<string[]>([])
  const [paste, setPaste] = useState<string | null>(null)
  const [busy, setBusy] = useState<'check' | 'save' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<ImportResult | null>(null)

  const load = (text: string) => {
    const rows = parseSheet(text)
    if (rows.length < 2) return setError('The sheet needs a heading row and at least one row of data.')
    setError(null)
    setResult(null)
    setSheet(rows)
    setMapping(suggestMapping(rows[0], targets))
  }

  const template = () => {
    const usable = fields.filter((f) => !SKIP.includes(f.datatype))
    downloadText(`${object.plural_label.toLowerCase().replace(/\s+/g, '-')}-template.csv`, toCsv([usable.map((f) => f.label), usable.map(formatHint)]))
  }

  /** Each row as field → text; two latitude/longitude columns become one "lat, lng". */
  const payload = () => {
    if (!sheet) return []
    return sheet.slice(1).map((r) => {
      const out: Record<string, string> = {}
      const geo: Record<string, { lat?: string; lng?: string }> = {}
      mapping.forEach((key, i) => {
        if (!key) return
        const v = r[i] ?? ''
        const [api, part] = key.split('#')
        if (part) (geo[api] ??= {})[part as 'lat' | 'lng'] = v
        else out[api] = v
      })
      for (const [api, g] of Object.entries(geo)) if (g.lat && g.lng) out[api] = `${g.lat}, ${g.lng}`
      return out
    })
  }

  const name = fields.find((f) => f.api_name === object.name_field)
  const missingName = name && !mapping.includes(name.api_name)

  async function send(check: boolean) {
    setError(null)
    if (missingName) return setError(`Match a column to ${name!.label}: every ${object.label.toLowerCase()} needs one.`)
    setBusy(check ? 'check' : 'save')
    try {
      const r = await papi<ImportResult>(`/setup/import/${object.api_name}`, { body: { rows: payload(), check } })
      setResult(r)
      if (!check) onDone()
    } catch (x) {
      setError(x instanceof PlatformApiError ? [x.message, x.remediation].filter(Boolean).join(' ') : 'Something went wrong. Try again.')
    } finally {
      setBusy(null)
    }
  }

  const failed = result?.results.filter((r) => !r.ok) ?? []
  const saved = result && !result.checked_only

  return (
    <div className="flex flex-col gap-3">
      {!sheet && paste === null && (
        <div className="flex flex-wrap gap-2">
          <input ref={fileRef} type="file" accept=".csv,text/csv,text/plain" className="sr-only" aria-label={`CSV file of ${object.plural_label.toLowerCase()}`} onChange={async (e) => { const f = e.target.files?.[0]; if (f) load(await f.text()); e.target.value = '' }} />
          <Button type="button" onClick={() => fileRef.current?.click()}><FileUp className="size-4" aria-hidden /> Choose a CSV file</Button>
          <Button type="button" variant="secondary" onClick={() => setPaste('')}><ClipboardPaste className="size-4" aria-hidden /> Paste from a spreadsheet</Button>
          <Button type="button" variant="ghost" onClick={template}><Download className="size-4" aria-hidden /> Download a template</Button>
          <Link to={`/o/${object.api_name}/new`} className="inline-flex items-center px-2 text-sm font-medium text-brand-700 hover:underline">Or add one by hand</Link>
        </div>
      )}
      {paste !== null && !sheet && (
        <div className="flex flex-col gap-2">
          <label htmlFor={`${uid}-paste`} className="text-sm font-medium text-ink-900">Paste the rows, with the heading row first</label>
          <textarea id={`${uid}-paste`} value={paste} onChange={(e) => setPaste(e.target.value)} rows={6} className={`${inputCls} font-mono text-xs`} />
          <div className="flex gap-2">
            <Button type="button" onClick={() => { load(paste); setPaste(null) }}>Read the rows</Button>
            <Button type="button" variant="secondary" onClick={() => setPaste(null)}>Cancel</Button>
          </div>
        </div>
      )}
      {sheet && !saved && (
        <>
          <p className="text-sm text-ink-700">{sheet.length - 1} row{sheet.length === 2 ? '' : 's'} found. Check which field each column goes to; columns set to “Skip” are left out.</p>
          <div className="overflow-x-auto rounded-xl border border-line">
            <table className="w-full text-left text-sm">
              <thead className="bg-canvas text-xs text-ink-500">
                <tr><th className="px-3 py-2 font-medium">Column in your sheet</th><th className="px-3 py-2 font-medium">First row</th><th className="px-3 py-2 font-medium">Goes to</th></tr>
              </thead>
              <tbody className="divide-y divide-line">
                {sheet[0].map((h, i) => (
                  <tr key={i}>
                    <td className="px-3 py-2 font-medium">{h || `Column ${i + 1}`}</td>
                    <td className="max-w-48 truncate px-3 py-2 text-ink-500">{sheet[1]?.[i] ?? ''}</td>
                    <td className="px-3 py-1.5">
                      <select aria-label={`Field for column ${h || i + 1}`} value={mapping[i] ?? ''} onChange={(e) => setMapping((m) => m.map((x, j) => (j === i ? e.target.value : x === e.target.value && e.target.value ? '' : x)))} className={inputCls}>
                        <option value="">Skip</option>
                        {targets.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-ink-500">Columns were matched by name; nothing is guessed from the values. Places without latitude and longitude can be pinned on the map later.</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="secondary" disabled={!!busy} onClick={() => void send(true)}>{busy === 'check' ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Check className="size-4" aria-hidden />} Check the rows</Button>
            <Button type="button" disabled={!!busy || !result?.checked_only || result.ok === 0} onClick={() => void send(false)}>{busy === 'save' ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Upload className="size-4" aria-hidden />} Import {result?.checked_only ? result.ok : ''} {object.plural_label.toLowerCase()}</Button>
            <Button type="button" variant="ghost" onClick={() => { setSheet(null); setResult(null) }}>Choose another file</Button>
          </div>
          {!result && <p className="text-xs text-ink-500">Check the rows first: nothing is saved until you import.</p>}
        </>
      )}
      {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
      {result && (
        <div role="status" className={`rounded-xl px-3 py-2 text-sm ${failed.length ? 'bg-amber-50 text-amber-900' : 'bg-green-50 text-green-900'}`}>
          <p className="font-medium">
            {result.checked_only
              ? `${result.ok} row${result.ok === 1 ? '' : 's'} ready to import${failed.length ? `, ${failed.length} need${failed.length === 1 ? 's' : ''} fixing first` : ''}.`
              : `${result.ok} ${object.plural_label.toLowerCase()} imported${failed.length ? `; ${failed.length} not imported` : ''}.`}
          </p>
          {failed.length > 0 && (
            <ul className="mt-1 list-disc pl-5 text-xs">
              {failed.slice(0, 15).map((r) => <li key={r.row}>Row {r.row + 2}: {r.errors?.join(' ')}</li>)}
              {failed.length > 15 && <li>…and {failed.length - 15} more.</li>}
            </ul>
          )}
          {failed.length > 0 && <p className="mt-1 text-xs">Row numbers count the heading as row 1, as in your spreadsheet. {result.checked_only ? 'Fix them in the sheet and check again, or import the rest now.' : 'Fix them in the sheet and import just those rows again.'}</p>}
          {saved && <Button type="button" variant="ghost" className="mt-1" onClick={() => { setSheet(null); setResult(null) }}>Import another file</Button>}
        </div>
      )}
    </div>
  )
}
