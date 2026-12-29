import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, Loader2, Upload } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { Button } from '../../components/ui/Button'
import { Dialog } from '../../components/ui/Dialog'
import { useToast } from '../../components/ui/useToast'
import { papi } from '../../services/platform/api'
import { PlatformErrorNotice } from '../records/PlatformNotice'
import { downloadText, toCsv } from './setupSheets'

type Column = { name: string; required: boolean; help: string; example: string }
type Row = { row: number; ok: boolean; action?: 'added' | 'updated'; errors?: string[]; sign_in?: { name: string; username: string; password: string } }
type Outcome = { checked_only: boolean; added: number; updated: number; failed: number; results: Row[] }

/**
 * Bulk upload, the same three steps for places, people and every record type:
 *   1. download the template (required columns end in *), fill it in Excel or Google Sheets;
 *   2. choose the file: every row is checked and nothing is saved;
 *   3. import the rows that passed. People get a first password, shown once, to hand out.
 * A row whose code (place code, employee code) already exists updates it.
 */
export function BulkUpload({ kind, title, what, onClose, onDone }: { kind: string; title: string; what: string; onClose: () => void; onDone?: () => void }) {
  const uid = useId()
  const toast = useToast()
  const [columns, setColumns] = useState<Column[] | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [checked, setChecked] = useState<Outcome | null>(null)
  const [done, setDone] = useState<Outcome | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)

  useEffect(() => {
    const ctrl = new AbortController()
    papi<{ columns: Column[] }>(`/org/uploads/${encodeURIComponent(kind)}`, { signal: ctrl.signal }).then((r) => setColumns(r.columns), (e) => !ctrl.signal.aborted && setError(e))
    return () => ctrl.abort()
  }, [kind])

  const send = (check: boolean) => papi<Outcome>(`/org/uploads/${encodeURIComponent(kind)}/file?check=${check}&name=${encodeURIComponent(file!.name)}`, { body: file! })

  async function check(f: File) {
    setFile(f)
    setChecked(null)
    setError(null)
    setBusy(true)
    try {
      const r = await papi<Outcome>(`/org/uploads/${encodeURIComponent(kind)}/file?check=true&name=${encodeURIComponent(f.name)}`, { body: f })
      setChecked(r)
    } catch (e) {
      setError(e)
    } finally {
      setBusy(false)
    }
  }

  async function run() {
    setBusy(true)
    setError(null)
    try {
      const r = await send(false)
      setDone(r)
      toast.show(`${r.added} added, ${r.updated} updated${r.failed ? `, ${r.failed} not imported` : ''}.`)
      onDone?.()
    } catch (e) {
      setError(e)
    } finally {
      setBusy(false)
    }
  }

  const template = () => columns && downloadText(`${kind.replace(/[^a-z0-9_-]+/gi, '-')}-template.csv`, toCsv([columns.map((c) => c.name + (c.required ? ' *' : ''))]))
  const signIns = done?.results.filter((r) => r.sign_in) ?? []
  const good = checked ? checked.added + checked.updated : 0
  const shown = done ?? checked

  return (
    <Dialog
      open
      wide
      onClose={onClose}
      title={title}
      description={`Upload ${what} from Excel (.xlsx) or a CSV file. Rows are checked first; nothing is saved until you import.`}
      footer={
        done ? (
          <Button onClick={onClose}>Done</Button>
        ) : (
          <>
            <Button variant="secondary" onClick={onClose}>Cancel</Button>
            <Button disabled={!checked || !good || busy} onClick={() => void run()}>
              {busy && checked ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Upload className="size-4" aria-hidden />} Import {good} {good === 1 ? 'row' : 'rows'}
            </Button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-4">
        {error ? <PlatformErrorNotice error={error} /> : null}
        {!done && (
          <ol className="flex flex-col gap-3 text-sm">
            <li className="rounded-xl border border-line p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p><span className="font-semibold">1. Fill in the template.</span> <span className="text-ink-500">Columns marked * are required.</span></p>
                <Button variant="secondary" className="!px-3 !py-1.5" onClick={template} disabled={!columns}><Download className="size-4" aria-hidden /> Template</Button>
              </div>
              {columns && (
                <div className="mt-2 overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="text-left text-ink-500"><tr><th scope="col" className="py-1 pr-3 font-medium">Column</th><th scope="col" className="py-1 font-medium">What to put</th></tr></thead>
                    <tbody className="divide-y divide-line">
                      {columns.map((c) => (
                        <tr key={c.name}>
                          <td className="whitespace-nowrap py-1 pr-3 font-medium">{c.name}{c.required && <span className="text-status-overdue" aria-label="required"> *</span>}</td>
                          <td className="py-1 text-ink-700">{c.help}{c.example && <span className="text-ink-500"> e.g. {c.example}</span>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </li>
            <li className="rounded-xl border border-line p-3">
              <label htmlFor={`${uid}-f`} className="font-semibold">2. Choose the file to check</label>
              <input id={`${uid}-f`} type="file" accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="mt-2 block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-brand-50 file:px-3 file:py-1.5 file:font-medium file:text-brand-700" onChange={(e) => e.target.files?.[0] && void check(e.target.files[0])} />
              {busy && !checked && <p role="status" className="mt-2 flex items-center gap-2 text-ink-500"><Loader2 className="size-4 animate-spin" aria-hidden /> Checking every row…</p>}
            </li>
          </ol>
        )}
        {shown && (
          <section aria-live="polite" className="text-sm">
            <p className="flex flex-wrap items-center gap-x-4 gap-y-1">
              {done ? <span className="flex items-center gap-1.5 font-semibold text-green-800"><CheckCircle2 className="size-4" aria-hidden /> Imported</span> : <span className="flex items-center gap-1.5 font-semibold"><FileSpreadsheet className="size-4" aria-hidden /> {file?.name}</span>}
              <span>{shown.added} {done ? 'added' : 'to add'}</span>
              <span>{shown.updated} {done ? 'updated' : 'to update'}</span>
              {shown.failed > 0 && <span className="font-medium text-status-overdue">{shown.failed} with problems{done ? ' (not imported)' : ''}</span>}
            </p>
            {shown.failed > 0 && (
              <div className="mt-2 max-h-64 overflow-auto rounded-xl border border-red-200">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-red-50 text-left text-red-900"><tr><th scope="col" className="px-3 py-1.5">Sheet row</th><th scope="col" className="px-3 py-1.5">What to fix</th></tr></thead>
                  <tbody className="divide-y divide-red-100">
                    {shown.results.filter((r) => !r.ok).map((r) => (
                      <tr key={r.row}>
                        {/* Row 1 of the sheet is the headings. */}
                        <td className="whitespace-nowrap px-3 py-1.5 align-top tabular-nums">{r.row + 2}</td>
                        <td className="px-3 py-1.5"><ul className="flex flex-col gap-0.5">{(r.errors ?? []).map((e, i) => <li key={i} className="flex gap-1.5"><AlertTriangle className="mt-0.5 size-3 shrink-0 text-status-overdue" aria-hidden />{e}</li>)}</ul></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {!done && checked && !checked.failed && <p className="mt-2 text-green-800">Every row is ready.</p>}
            {!done && checked && checked.failed > 0 && good > 0 && <p className="mt-2 text-ink-500">You can import the {good} good rows now and upload the others after fixing them; rows with a code that exists update it.</p>}
          </section>
        )}
        {signIns.length > 0 && (
          <section className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm">
            <p className="font-semibold text-amber-900">First passwords: shown only now</p>
            <p className="text-amber-900">Give each person theirs privately; they change it when they first sign in. They can also sign in with their mobile number.</p>
            <Button variant="secondary" className="mt-2 !px-3 !py-1.5" onClick={() => downloadText('first-passwords.csv', toCsv([['Sheet row', 'Name', 'Username', 'First password'], ...signIns.map((r) => [String(r.row + 2), r.sign_in!.name, r.sign_in!.username, r.sign_in!.password])]))}>
              <Download className="size-4" aria-hidden /> Download the {signIns.length} sign-ins
            </Button>
          </section>
        )}
      </div>
    </Dialog>
  )
}
