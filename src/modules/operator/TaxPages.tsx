import { FileText, Landmark, Save } from 'lucide-react'
import { useEffect, useId, useState, type FormEvent } from 'react'
import { GST_STATES, gstinProblem, stateLabel } from '../../../shared/gst.ts'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { useToast } from '../../components/ui/useToast'
import { papi, PlatformApiError } from '../../services/platform/api'
import { downloadFile } from '../../services/platform/download'
import { Page, PageTitle, PlatformErrorNotice } from '../records/PlatformNotice'
import { inputCls } from '../sourcing/formStyles'
import { Labelled } from '../studio/StudioShell'
import { Loading } from './OperatorConsole'
import { useStaffRole } from './staffRole'

export type TaxInfo = { gst: boolean; rate: number | null; supplier_state: string | null }
export type Billing = { legal_name: string; gstin?: string; address: string; state: string; pin?: string; email?: string }
type Supplier = { legal_name: string; trade_name?: string; gstin: string; address: string; pin?: string; email?: string; phone?: string; sac: string; rate: number; prefix: string; state: string; bank?: { account_name: string; account_number: string; ifsc: string; bank_name?: string } }

/** Field errors from the server's issues, by field path (nested paths keep their dots: bank.ifsc). */
const issuesByPath = (e: unknown): Record<string, string> =>
  e instanceof PlatformApiError ? Object.fromEntries(e.issues.filter((i) => i.path).map((i) => [String(i.path), i.message])) : {}

const STATE_OPTIONS = Object.entries(GST_STATES).sort((a, b) => a[1].localeCompare(b[1]))

/** A button that downloads an invoice as a PDF (a GST tax invoice when it was issued with MITHRA's GST details). */
export function InvoicePdfButton({ path, number, onError }: { path: string; number: string; onError?: (e: unknown) => void }) {
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  async function get() {
    setBusy(true)
    try {
      const name = await downloadFile(path, `${number.replace(/\//g, '-')}.pdf`)
      toast.show(`Downloaded ${name}.`)
    } catch (e) {
      if (onError) onError(e)
      else toast.show(e instanceof Error ? e.message : 'The PDF could not be downloaded.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Button variant="ghost" className="px-2 py-1.5" disabled={busy} onClick={() => void get()} aria-label={`Download ${number} as PDF`}>
      <FileText className="size-4" aria-hidden /> {busy ? '…' : 'PDF'}
    </Button>
  )
}

// ---------- Console → Company & tax ----------

const EMPTY: Omit<Supplier, 'state' | 'rate' | 'bank'> & { rate: string; bank_account_name: string; bank_account_number: string; bank_ifsc: string; bank_name: string } = {
  legal_name: '',
  trade_name: '',
  gstin: '',
  address: '',
  pin: '',
  email: '',
  phone: '',
  sac: '',
  rate: '18',
  prefix: 'MW',
  bank_account_name: '',
  bank_account_number: '',
  bank_ifsc: '',
  bank_name: '',
}

/** MITHRA's own GST details, printed on every tax invoice. Operators change them; finance reads them. */
export function TaxSettingsPage() {
  const uid = useId()
  const toast = useToast()
  const ops = useStaffRole() === 'super_admin'
  const [form, setForm] = useState(EMPTY)
  const [saved, setSaved] = useState<Supplier | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const ctrl = new AbortController()
    papi<{ supplier: Supplier | null }>('/operator/settings/tax', { signal: ctrl.signal }).then(
      (r) => {
        setSaved(r.supplier)
        if (r.supplier) {
          const s = r.supplier
          setForm({ legal_name: s.legal_name, trade_name: s.trade_name ?? '', gstin: s.gstin, address: s.address, pin: s.pin ?? '', email: s.email ?? '', phone: s.phone ?? '', sac: s.sac, rate: String(s.rate), prefix: s.prefix, bank_account_name: s.bank?.account_name ?? '', bank_account_number: s.bank?.account_number ?? '', bank_ifsc: s.bank?.ifsc ?? '', bank_name: s.bank?.bank_name ?? '' })
        }
        setLoaded(true)
      },
      (e) => !ctrl.signal.aborted && setError(e),
    )
    return () => ctrl.abort()
  }, [])

  // A field's error goes once it is edited; the rest stay until the next save.
  const [edited, setEdited] = useState<Set<string>>(new Set())
  const errs = Object.fromEntries(Object.entries(issuesByPath(error)).filter(([k]) => !edited.has(k)))
  const gstinHint = form.gstin.trim().length === 15 ? (gstinProblem(form.gstin) ?? `Registered in ${stateLabel(form.gstin.slice(0, 2))}. PAN ${form.gstin.slice(2, 12).toUpperCase()}.`) : 'The 15-character GSTIN of the company that invoices customers.'

  async function save(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    setEdited(new Set())
    const bank = form.bank_account_number || form.bank_ifsc || form.bank_account_name ? { account_name: form.bank_account_name, account_number: form.bank_account_number, ifsc: form.bank_ifsc, bank_name: form.bank_name } : undefined
    try {
      const r = await papi<{ supplier: Supplier }>('/operator/settings/tax', {
        method: 'PUT',
        body: { legal_name: form.legal_name, trade_name: form.trade_name, gstin: form.gstin, address: form.address, pin: form.pin, email: form.email, phone: form.phone, sac: form.sac, rate: Number(form.rate), prefix: form.prefix, bank },
      })
      setSaved(r.supplier)
      toast.show('GST details saved. Invoices issued from now on are tax invoices.')
    } catch (x) {
      setError(x)
    } finally {
      setBusy(false)
    }
  }

  const field = (k: keyof typeof EMPTY, label: string, opts: { hint?: string; path?: string; type?: string; multiline?: boolean; placeholder?: string } = {}) => {
    const id = `${uid}-${k}`
    const err = errs[opts.path ?? k]
    const props = { id, value: form[k], disabled: !ops, placeholder: opts.placeholder, 'aria-invalid': err ? true : undefined, 'aria-describedby': err ? `${id}-err` : opts.hint ? `${id}-hint` : undefined, className: inputCls }
    return (
      <Labelled label={label} htmlFor={id} hint={opts.hint} error={err}>
        {opts.multiline ? <textarea rows={3} {...props} onChange={(e) => change(e.target.value)} /> : <input type={opts.type ?? 'text'} {...props} onChange={(e) => change(e.target.value)} />}
      </Labelled>
    )
    function change(v: string) {
      setForm({ ...form, [k]: v })
      setEdited((s) => new Set(s).add(opts.path ?? k))
    }
  }

  return (
    <Page>
      <PageTitle
        title="Company & tax"
        subtitle="MITHRA’s GST details, printed on every invoice. Plan prices are before GST: once these are saved, each new invoice adds CGST and SGST (customer in the same state) or IGST (another state), and is numbered within the financial year."
      />
      {error && Object.keys(errs).length === 0 ? <PlatformErrorNotice error={error} /> : null}
      {!loaded && !error && <Loading />}
      {loaded && (
        <>
          <Card className="mb-4 p-4 text-sm" role="note">
            {saved ? (
              <p>
                <span className="font-medium text-ink-900">Tax invoices are on.</span> GSTIN {saved.gstin}, {stateLabel(saved.state)}; GST {saved.rate}% on SAC {saved.sac}; next numbers look like {saved.prefix}/yy-yy/0001. Invoices already issued keep the details they were issued with.
              </p>
            ) : (
              <p>
                <span className="font-medium text-ink-900">Tax invoices are off.</span> Until these details are saved, invoices carry no GST and their PDF says it is not a tax invoice.
              </p>
            )}
            {!ops && <p className="mt-1 text-ink-500">Only an operator can change these details.</p>}
          </Card>
          <Card className="p-4">
            <form onSubmit={save} noValidate className="flex flex-col gap-4">
              {error && Object.keys(errs).length > 0 ? <PlatformErrorNotice error={error} title="Check the highlighted fields" /> : null}
              <div className="grid gap-3 sm:grid-cols-2">
                {field('legal_name', 'Legal name', { hint: 'Exactly as on the GST registration.' })}
                {field('trade_name', 'Trade name (optional)')}
                {field('gstin', 'GSTIN', { hint: gstinHint, placeholder: '29ABCDE1234F1Z5' })}
                {field('pin', 'PIN code', { placeholder: '560001' })}
                <div className="sm:col-span-2">{field('address', 'Registered address', { multiline: true })}</div>
                {field('email', 'Billing e-mail (optional)', { type: 'email' })}
                {field('phone', 'Phone (optional)', { type: 'tel' })}
                {field('sac', 'SAC', { hint: 'The 6-digit service accounting code for the subscription, as your accountant has chosen it.' })}
                {field('rate', 'GST rate (%)', { type: 'number', hint: 'Split half and half into CGST and SGST within the state.' })}
                {field('prefix', 'Invoice number prefix', { hint: 'Up to 4 letters or digits: PREFIX/26-27/0001 stays within the 16 characters GST allows.' })}
              </div>
              <fieldset className="rounded-lg border border-line p-3">
                <legend className="flex items-center gap-1.5 px-1 text-sm font-medium text-ink-900"><Landmark className="size-4" aria-hidden /> Bank account for transfers (optional)</legend>
                <div className="grid gap-3 sm:grid-cols-2">
                  {field('bank_account_name', 'Account name', { path: 'bank.account_name' })}
                  {field('bank_account_number', 'Account number', { path: 'bank.account_number' })}
                  {field('bank_ifsc', 'IFSC', { path: 'bank.ifsc', placeholder: 'HDFC0001234' })}
                  {field('bank_name', 'Bank and branch (optional)', { path: 'bank.bank_name' })}
                </div>
              </fieldset>
              {ops && (
                <div className="flex justify-end">
                  <Button type="submit" disabled={busy}><Save className="size-4" aria-hidden /> {busy ? 'Saving…' : 'Save GST details'}</Button>
                </div>
              )}
            </form>
          </Card>
        </>
      )}
    </Page>
  )
}

// ---------- A customer's billing details ----------

/**
 * The customer's billing details for tax invoices: legal name, GSTIN (if registered), address and state. Used by the
 * customer's admin in Plan & usage and by MITHRA staff on the customer page; `path` is the API address for each.
 */
export function BillingDetailsCard({ path, initial, tax, onSaved, who }: { path: string; initial: Billing | null; tax: TaxInfo | null; onSaved?: (b: Billing) => void; who: 'customer' | 'staff' }) {
  const uid = useId()
  const toast = useToast()
  const [open, setOpen] = useState(false)
  const [b, setB] = useState<Billing | null>(initial)
  const [form, setForm] = useState({ legal_name: initial?.legal_name ?? '', gstin: initial?.gstin ?? '', address: initial?.address ?? '', state: initial?.state ?? '', pin: initial?.pin ?? '', email: initial?.email ?? '' })
  const [error, setError] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const [edited, setEdited] = useState<Set<string>>(new Set())
  const errs = Object.fromEntries(Object.entries(issuesByPath(error)).filter(([k]) => !edited.has(k)))
  const gstinState = form.gstin.trim().length >= 2 && GST_STATES[form.gstin.trim().slice(0, 2)] ? form.gstin.trim().slice(0, 2) : null

  async function save(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      setEdited(new Set())
      const r = await papi<{ billing: Billing }>(path, { method: 'PUT', body: { ...form, state: gstinState ?? (form.state || undefined) } })
      setB(r.billing)
      setOpen(false)
      toast.show('Billing details saved. They are used on invoices issued from now on.')
      onSaved?.(r.billing)
    } catch (x) {
      setError(x)
    } finally {
      setBusy(false)
    }
  }

  const input = (k: keyof typeof form, label: string, opts: { hint?: string; multiline?: boolean; type?: string; placeholder?: string } = {}) => {
    const id = `${uid}-${k}`
    const err = errs[k]
    const props = { id, value: form[k], placeholder: opts.placeholder, 'aria-invalid': err ? true : undefined, 'aria-describedby': err ? `${id}-err` : opts.hint ? `${id}-hint` : undefined, className: inputCls }
    return (
      <Labelled label={label} htmlFor={id} hint={opts.hint} error={err}>
        {opts.multiline ? <textarea rows={3} {...props} onChange={(e) => change(e.target.value)} /> : <input type={opts.type ?? 'text'} {...props} onChange={(e) => change(e.target.value)} />}
      </Labelled>
    )
    function change(v: string) {
      setForm({ ...form, [k]: v })
      setEdited((s) => new Set(s).add(k))
    }
  }

  return (
    <Card className="p-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-ink-900">Billing details</h2>
          <p className="text-xs text-ink-500">
            {tax?.gst
              ? `Printed on tax invoices. Prices are before GST; invoices add ${tax.rate}% GST.${who === 'customer' ? ' Give your GSTIN to claim the GST back as input tax credit.' : ''}`
              : 'Printed on invoices. Add the GSTIN if the organisation is registered for GST.'}
          </p>
        </div>
        {!open && <Button variant="secondary" className="shrink-0 px-2.5 py-1.5" onClick={() => setOpen(true)}>{b ? 'Change' : 'Add'}</Button>}
      </div>
      {!open &&
        (b ? (
          <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
            <dt className="text-ink-500">Legal name</dt>
            <dd>{b.legal_name}</dd>
            <dt className="text-ink-500">GSTIN</dt>
            <dd>{b.gstin ?? 'Not registered'}</dd>
            <dt className="text-ink-500">Address</dt>
            <dd className="whitespace-pre-line">{b.address}{b.pin ? ` ${b.pin}` : ''}</dd>
            <dt className="text-ink-500">State</dt>
            <dd>{stateLabel(b.state)}</dd>
            {b.email && (
              <>
                <dt className="text-ink-500">Billing e-mail</dt>
                <dd>{b.email}</dd>
              </>
            )}
          </dl>
        ) : (
          <p className="mt-2 text-sm text-ink-500">Not given yet. {tax?.gst ? 'Without them, invoices go to the account name and are taxed as if in MITHRA’s own state.' : ''}</p>
        ))}
      {open && (
        <form onSubmit={save} noValidate className="mt-3 flex flex-col gap-3" aria-label="Billing details">
          {error && Object.keys(errs).length === 0 ? <PlatformErrorNotice error={error} /> : null}
          {input('legal_name', 'Legal name', { hint: 'As on the GST registration, in English.' })}
          {input('gstin', 'GSTIN (if registered)', { placeholder: '33ABCDE1234F1Z5', hint: form.gstin.trim().length === 15 ? (gstinProblem(form.gstin) ?? `Registered in ${stateLabel(form.gstin.trim().slice(0, 2))}.`) : 'Leave empty if not registered for GST.' })}
          {input('address', 'Billing address', { multiline: true })}
          <div className="grid gap-3 sm:grid-cols-2">
            <Labelled label="State" htmlFor={`${uid}-state`} hint={gstinState ? 'From the GSTIN.' : 'Decides CGST + SGST or IGST.'} error={errs.state}>
              <select id={`${uid}-state`} value={gstinState ?? form.state} disabled={!!gstinState} onChange={(e) => { setForm({ ...form, state: e.target.value }); setEdited((s) => new Set(s).add('state')) }} className={inputCls} aria-invalid={errs.state ? true : undefined} aria-describedby={errs.state ? `${uid}-state-err` : `${uid}-state-hint`}>
                <option value="">Choose the state</option>
                {STATE_OPTIONS.map(([code, name]) => <option key={code} value={code}>{name} ({code})</option>)}
              </select>
            </Labelled>
            {input('pin', 'PIN code', { placeholder: '600002' })}
          </div>
          {input('email', 'Billing e-mail (optional)', { type: 'email' })}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => { setOpen(false); setError(null) }}>Cancel</Button>
            <Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save billing details'}</Button>
          </div>
        </form>
      )}
    </Card>
  )
}
