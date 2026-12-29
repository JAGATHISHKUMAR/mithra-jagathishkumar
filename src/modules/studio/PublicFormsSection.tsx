import { Copy, ExternalLink, FileInput, ListChecks, Pause, Pencil, Play, ShieldCheck, Trash2, X } from 'lucide-react'
import { useCallback, useEffect, useId, useState } from 'react'
import { Link } from 'react-router'
import { fieldsOf, isCalculated, type FieldDef } from '../../../shared/metadata.ts'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { Dialog } from '../../components/ui/Dialog'
import { EmptyState } from '../../components/ui/EmptyState'
import { Menu } from '../../components/ui/Menu'
import { useToast } from '../../components/ui/useToast'
import { papi, PlatformApiError } from '../../services/platform/api'
import { useMetadata } from '../../services/platform/metadataContext'
import { formatDateTime } from '../records/formatText'
import { PlatformErrorNotice } from '../records/PlatformNotice'
import { inputCls } from '../sourcing/formStyles'
import { Labelled } from './StudioShell'

type PublicForm = {
  id: string; label: string; object: string; fields: { field: string; required?: boolean }[]; defaults: Record<string, unknown>
  title: string; intro: string | null; thank_you: string | null; consent_text: string | null; daily_limit: number; notify_roles: string[]
  status: 'live' | 'paused'; link: string; link_is_relative: boolean; last_day: { taken: number; blocked: number }; taken_in_all: number; last_taken_at: string | null
}
type Listing = { forms: PublicForm[]; protection: { proof_of_work_bits: number; min_seconds: number; per_network_hour: number; max_links: number }; public_url_set: boolean }
type Answer = { outcome: 'accepted' | 'blocked' | 'duplicate'; reason: string | null; record_id: string | null; created_at: string }

const ASKABLE = new Set(['text', 'long_text', 'number', 'currency', 'percent', 'checkbox', 'date', 'datetime', 'picklist', 'multi_picklist', 'phone', 'email', 'url'])
const ROLES: Record<string, string> = { org_admin: 'Org admins', branch_manager: 'Branch managers', head_office: 'Head office', hr: 'HR', field_officer: 'Field officers' }
const CONSENT = 'I agree to be contacted about this enquiry by phone, SMS, WhatsApp or e-mail.'
const fullLink = (f: PublicForm) => (f.link_is_relative ? `${window.location.origin}${f.link}` : f.link)

/**
 * Public forms (Admin → Integrations): a link anyone can answer that makes one record, e.g. a website enquiry or a
 * QR code at a branch. Spam protection is built in; the log shows every answer taken or refused.
 */
export function PublicFormsSection({ adding, setAdding }: { adding: boolean; setAdding: (v: boolean) => void }) {
  const toast = useToast()
  const { snap } = useMetadata()
  const [data, setData] = useState<Listing | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [editing, setEditing] = useState<PublicForm | 'new' | null>(null)
  const [answers, setAnswers] = useState<PublicForm | null>(null)
  const [closing, setClosing] = useState<PublicForm | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      setData(await papi<Listing>('/public-forms'))
      setError(null)
    } catch (e) {
      setError(e)
    }
  }, [])
  useEffect(() => {
    const t = setTimeout(() => void load(), 0)
    return () => clearTimeout(t)
  }, [load])

  const act = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true)
    try {
      await fn()
      toast.show(done)
      await load()
    } catch (e) {
      setError(e)
    } finally {
      setBusy(false)
    }
  }
  const copy = (f: PublicForm) => void navigator.clipboard?.writeText(fullLink(f)).then(() => toast.show('Link copied.'), () => toast.show('Copying is blocked here: select the link instead.'))
  const objLabel = (o: string) => snap?.objects[o]?.label ?? o

  return (
    <div className="space-y-4">
      {error ? <PlatformErrorNotice error={error} onRetry={() => void load()} /> : null}
      {data && (
        <Card className="flex gap-3 p-4">
          <ShieldCheck className="mt-0.5 size-5 shrink-0 text-status-done" aria-hidden />
          <div className="text-sm text-ink-700">
            <p className="font-medium text-ink-900">Spam protection is on for every form</p>
            <p className="mt-1">
              A hidden trap field, a check the visitor’s browser solves while they type, no answers sent in under {data.protection.min_seconds} seconds, each page usable once,
              at most {data.protection.per_network_hour} answers an hour from one network, at most {data.protection.max_links} web links, and repeated answers taken once.
              No CAPTCHA, nothing for the visitor to do, and no third party sees the answers.
            </p>
            {!data.public_url_set && <p className="mt-2 text-amber-800">Links below use this browser’s address. Ask whoever runs the server to set PUBLIC_URL to the address customers reach.</p>}
          </div>
        </Card>
      )}
      {data && !data.forms.length && (
        <Card>
          <EmptyState icon={FileInput} title="No public forms yet">
            Make a form anyone can fill in without signing in, for example an enquiry form for your website or a QR code at a branch. Each answer becomes a record, and the people you choose are told.
          </EmptyState>
        </Card>
      )}
      {data && data.forms.length > 0 && (
        <Card className="overflow-hidden">
          <ul className="divide-y divide-line">
            {data.forms.map((f) => (
              <li key={f.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                    {f.label}
                    <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${f.status === 'live' ? 'bg-green-50 text-green-800' : 'bg-amber-50 text-amber-800'}`}>{f.status === 'live' ? 'Taking answers' : 'Paused'}</span>
                  </p>
                  <p className="mt-0.5 text-xs text-ink-500">
                    Makes a {objLabel(f.object).toLowerCase()} · last 24 hours: {f.last_day.taken} taken, {f.last_day.blocked} refused · {f.taken_in_all} in all{f.last_taken_at ? ` · last ${formatDateTime(f.last_taken_at)}` : ''}
                  </p>
                  <p className="mt-1 truncate font-mono text-xs text-ink-700">{fullLink(f)}</p>
                </div>
                <Button variant="secondary" className="!py-1.5" onClick={() => copy(f)} aria-label={`Copy the link of ${f.label}`}><Copy className="size-4" aria-hidden /> Copy link</Button>
                <a href={fullLink(f)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm font-medium text-brand-700 hover:bg-brand-50"><ExternalLink className="size-4" aria-hidden /> Open</a>
                <Menu
                  label={`More for ${f.label}`}
                  disabled={busy}
                  items={[
                    { label: 'Edit…', icon: <Pencil className="size-4" aria-hidden />, onSelect: () => setEditing(f) },
                    { label: 'Answers and refusals', icon: <ListChecks className="size-4" aria-hidden />, onSelect: () => setAnswers(f) },
                    f.status === 'live'
                      ? { label: 'Pause', icon: <Pause className="size-4" aria-hidden />, onSelect: () => void act(() => papi(`/public-forms/${f.id}`, { method: 'PATCH', body: { status: 'paused' } }), `${f.label} paused. The link says it is not taking answers.`) }
                      : { label: 'Take answers again', icon: <Play className="size-4" aria-hidden />, onSelect: () => void act(() => papi(`/public-forms/${f.id}`, { method: 'PATCH', body: { status: 'live' } }), `${f.label} is taking answers again.`) },
                    { label: 'Close for good…', icon: <Trash2 className="size-4" aria-hidden />, danger: true, onSelect: () => setClosing(f) },
                  ]}
                />
              </li>
            ))}
          </ul>
        </Card>
      )}

      {(editing || adding) && snap && <FormDialog form={editing && editing !== 'new' ? editing : null} onClose={() => { setEditing(null); setAdding(false) }} onSaved={async (f, isNew) => { setEditing(null); setAdding(false); toast.show(isNew ? `${f.label} is live. Copy its link to share it.` : 'Saved.'); await load() }} />}
      {answers && <AnswersDialog form={answers} onClose={() => setAnswers(null)} />}
      <Dialog
        open={!!closing}
        onClose={() => setClosing(null)}
        title={`Close ${closing?.label ?? ''} for good?`}
        description="The link stops working at once and cannot be opened again. Answers already taken stay as records. To stop for a while instead, pause it."
        footer={<><Button variant="secondary" onClick={() => setClosing(null)}>Keep it</Button><Button disabled={busy} onClick={() => closing && void act(() => papi(`/public-forms/${closing.id}`, { method: 'DELETE' }), `${closing.label} closed.`).then(() => setClosing(null))}>Close the form</Button></>}
      >
        <span />
      </Dialog>
    </div>
  )
}

function FormDialog({ form, onClose, onSaved }: { form: PublicForm | null; onClose: () => void; onSaved: (f: PublicForm, isNew: boolean) => void }) {
  const uid = useId()
  const { snap } = useMetadata()
  const objects = Object.values(snap?.objects ?? {}).sort((a, b) => a.label.localeCompare(b.label))
  const [label, setLabel] = useState(form?.label ?? '')
  const [object, setObject] = useState(form?.object ?? '')
  const [asked, setAsked] = useState<{ field: string; required?: boolean }[]>(form?.fields ?? [])
  const [fixed, setFixed] = useState<[string, string][]>(Object.entries(form?.defaults ?? {}).map(([k, v]) => [k, typeof v === 'boolean' ? (v ? 'true' : 'false') : String(v)]))
  const [title, setTitle] = useState(form?.title ?? '')
  const [intro, setIntro] = useState(form?.intro ?? '')
  const [thanks, setThanks] = useState(form?.thank_you ?? '')
  const [consent, setConsent] = useState<string | null>(form ? form.consent_text : CONSENT)
  const [limit, setLimit] = useState(String(form?.daily_limit ?? 100))
  const [roles, setRoles] = useState<string[]>(form?.notify_roles ?? ['org_admin'])
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)

  const fields = snap && object ? fieldsOf(snap, object) : []
  const wf = object ? snap?.workflows?.[object] : undefined
  const askable = fields.filter((f) => ASKABLE.has(f.datatype) && !f.fill_from && f.api_name !== wf?.state_field)
  const fixable = fields.filter((f) => !isCalculated(f) && !f.fill_from && f.api_name !== wf?.state_field && !asked.some((a) => a.field === f.api_name) && ['text', 'picklist', 'checkbox', 'number', 'email', 'phone', 'url'].includes(f.datatype))
  const needed = fields.filter((f) => f.required && f.default === undefined && !isCalculated(f) && !f.fill_from && f.api_name !== wf?.state_field && !asked.some((a) => a.field === f.api_name) && !fixed.some(([k, v]) => k === f.api_name && v.trim()))
  const toggle = (f: FieldDef) => setAsked((a) => (a.some((x) => x.field === f.api_name) ? a.filter((x) => x.field !== f.api_name) : [...a, { field: f.api_name }]))

  const save = async () => {
    const e: Record<string, string> = {}
    if (label.trim().length < 2) e.label = 'Name the form, e.g. Website enquiry.'
    if (!object) e.object = 'Choose the record type each answer makes.'
    if (!asked.length) e.fields = 'Choose at least one question.'
    else if (needed.length) e.fields = `${needed.map((f) => f.label).join(', ')} ${needed.length === 1 ? 'is' : 'are'} needed on every record: ask ${needed.length === 1 ? 'it' : 'them'}, or set a value below.`
    if (title.trim().length < 2) e.title = 'Give the page a heading.'
    const n = Number(limit)
    if (!Number.isInteger(n) || n < 1 || n > 1000) e.limit = '1 to 1,000 a day.'
    setErrors(e)
    if (Object.keys(e).length) return
    setBusy(true)
    const defaults = Object.fromEntries(fixed.filter(([k, v]) => k && v.trim()).map(([k, v]) => [k, fields.find((f) => f.api_name === k)?.datatype === 'checkbox' ? v === 'true' : v.trim()]))
    const body = { label: label.trim(), object, fields: asked, defaults, title: title.trim(), intro: intro.trim() || undefined, thank_you: thanks.trim() || undefined, consent_text: consent?.trim() || undefined, daily_limit: n, notify_roles: roles }
    try {
      const r = form ? await papi<{ form: PublicForm }>(`/public-forms/${form.id}`, { method: 'PATCH', body: { ...body, consent_text: consent?.trim() || null, intro: intro.trim() || null, thank_you: thanks.trim() || null } }) : await papi<{ form: PublicForm }>('/public-forms', { body })
      onSaved(r.form, !form)
    } catch (err) {
      setErrors({ _: err instanceof PlatformApiError ? err.message : 'The form could not be saved.' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open wide onClose={onClose} title={form ? `Edit ${form.label}` : 'New public form'} description="Anyone with the link can answer, without signing in. Each answer becomes a record." footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={() => void save()} disabled={busy}>{form ? 'Save' : 'Make the form'}</Button></>}>
      <div className="space-y-4">
        {errors._ && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-2.5 text-sm text-red-900">{errors._}</p>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Labelled label="Name (for you)" htmlFor={`${uid}-n`} error={errors.label}>
            <input id={`${uid}-n`} value={label} onChange={(e) => setLabel(e.target.value)} className={inputCls} placeholder="Website enquiry" />
          </Labelled>
          <Labelled label="Each answer makes a" htmlFor={`${uid}-o`} error={errors.object} hint={form ? 'Fixed once the form is made.' : undefined}>
            <select id={`${uid}-o`} value={object} disabled={!!form} onChange={(e) => { setObject(e.target.value); setAsked([]); setFixed([]) }} className={inputCls}>
              <option value="">Choose…</option>
              {objects.map((o) => <option key={o.api_name} value={o.api_name}>{o.label}</option>)}
            </select>
          </Labelled>
        </div>

        {object && (
          <fieldset>
            <legend className="text-sm font-medium">Questions</legend>
            <p className="text-xs text-ink-500">Only these are shown. Links to other records, map points, photos and tables are never asked on a public form.</p>
            {errors.fields && <p className="mt-1 text-sm font-medium text-status-overdue">{errors.fields}</p>}
            <ul className="mt-2 grid gap-1.5 sm:grid-cols-2">
              {askable.map((f) => {
                const on = asked.find((a) => a.field === f.api_name)
                return (
                  <li key={f.api_name} className={`flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm ${on ? 'border-brand-200 bg-brand-50/50' : 'border-line'}`}>
                    <label className="flex flex-1 items-center gap-2">
                      <input type="checkbox" checked={!!on} onChange={() => toggle(f)} className="size-4 accent-brand-600" /> {f.label}
                    </label>
                    {on && (
                      <label className="flex items-center gap-1 text-xs text-ink-500">
                        <input type="checkbox" checked={!!(on.required || f.required)} disabled={f.required} onChange={(e) => setAsked((a) => a.map((x) => (x.field === f.api_name ? { ...x, required: e.target.checked } : x)))} className="size-3.5 accent-brand-600" /> Must answer
                      </label>
                    )}
                  </li>
                )
              })}
            </ul>
          </fieldset>
        )}

        {object && (
          <fieldset>
            <legend className="text-sm font-medium">Every answer gets</legend>
            <p className="text-xs text-ink-500">Values set on each record without asking, e.g. Source = Website.</p>
            <ul className="mt-2 space-y-1.5">
              {fixed.map(([k, v], i) => {
                const f = fields.find((x) => x.api_name === k)
                const set = (nk: string, nv: string) => setFixed((x) => x.map((p, j) => (j === i ? [nk, nv] : p)))
                return (
                  <li key={i} className="flex items-center gap-2">
                    <select aria-label={`Field ${i + 1}`} value={k} onChange={(e) => set(e.target.value, '')} className={`${inputCls} !mt-0 flex-1`}>
                      <option value="">Choose a field…</option>
                      {[...(f ? [f] : []), ...fixable.filter((x) => x.api_name !== k && !fixed.some(([fk]) => fk === x.api_name))].map((x) => <option key={x.api_name} value={x.api_name}>{x.label}</option>)}
                    </select>
                    {f?.datatype === 'picklist' ? (
                      <select aria-label={`Value of ${f.label}`} value={v} onChange={(e) => set(k, e.target.value)} className={`${inputCls} !mt-0 flex-1`}>
                        <option value="">Choose…</option>
                        {f.picklist_values?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                      </select>
                    ) : f?.datatype === 'checkbox' ? (
                      <select aria-label={`Value of ${f.label}`} value={v} onChange={(e) => set(k, e.target.value)} className={`${inputCls} !mt-0 flex-1`}><option value="">Choose…</option><option value="true">Yes</option><option value="false">No</option></select>
                    ) : (
                      <input aria-label={`Value of ${f?.label ?? 'the field'}`} value={v} onChange={(e) => set(k, e.target.value)} className={`${inputCls} !mt-0 flex-1`} />
                    )}
                    <button type="button" onClick={() => setFixed((x) => x.filter((_, j) => j !== i))} aria-label={`Remove ${f?.label ?? 'this value'}`} className="grid size-8 place-items-center rounded-lg text-ink-500 hover:bg-canvas"><X className="size-4" aria-hidden /></button>
                  </li>
                )
              })}
            </ul>
            {fixable.some((x) => !fixed.some(([k]) => k === x.api_name)) && <button type="button" onClick={() => setFixed((x) => [...x, ['', '']])} className="mt-1.5 text-sm font-medium text-brand-700 hover:underline">+ Set a value</button>}
          </fieldset>
        )}

        <Labelled label="Heading on the page" htmlFor={`${uid}-t`} error={errors.title}>
          <input id={`${uid}-t`} value={title} onChange={(e) => setTitle(e.target.value)} className={inputCls} placeholder="Ask us about a loan" />
        </Labelled>
        <Labelled label="Text under the heading (optional)" htmlFor={`${uid}-i`}>
          <textarea id={`${uid}-i`} rows={2} maxLength={1000} value={intro} onChange={(e) => setIntro(e.target.value)} className={inputCls} placeholder="Leave your details and our officer will call you within a working day." />
        </Labelled>
        <Labelled label="Thank-you message (optional)" htmlFor={`${uid}-y`}>
          <input id={`${uid}-y`} maxLength={500} value={thanks} onChange={(e) => setThanks(e.target.value)} className={inputCls} placeholder="Thank you. We have your details and will be in touch." />
        </Labelled>
        <div>
          <label className="flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" checked={consent !== null} onChange={(e) => setConsent(e.target.checked ? CONSENT : null)} className="size-4 accent-brand-600" /> Ask the visitor to agree before sending
          </label>
          {consent !== null && <textarea aria-label="What they agree to" rows={2} maxLength={500} value={consent} onChange={(e) => setConsent(e.target.value)} className={inputCls} />}
          <p className="mt-1 text-xs text-ink-500">Recommended when you ask for a phone number or e-mail (India’s DPDP Act asks for clear consent).</p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Labelled label="Answers a day, at most" htmlFor={`${uid}-d`} error={errors.limit}>
            <input id={`${uid}-d`} inputMode="numeric" value={limit} onChange={(e) => setLimit(e.target.value)} className={inputCls} />
          </Labelled>
          <fieldset>
            <legend className="text-sm font-medium">Tell, in the inbox</legend>
            <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
              {Object.entries(ROLES).map(([r, l]) => (
                <label key={r} className="flex items-center gap-1.5 text-sm">
                  <input type="checkbox" checked={roles.includes(r)} onChange={(e) => setRoles((x) => (e.target.checked ? [...x, r] : x.filter((y) => y !== r)))} className="size-4 accent-brand-600" /> {l}
                </label>
              ))}
            </div>
          </fieldset>
        </div>
      </div>
    </Dialog>
  )
}

const OUTCOME: Record<Answer['outcome'], { label: string; cls: string }> = {
  accepted: { label: 'Taken', cls: 'bg-green-50 text-green-800' },
  duplicate: { label: 'Repeat, taken once', cls: 'bg-canvas text-ink-700' },
  blocked: { label: 'Refused', cls: 'bg-red-50 text-red-800' },
}

function AnswersDialog({ form, onClose }: { form: PublicForm; onClose: () => void }) {
  const [rows, setRows] = useState<Answer[] | null>(null)
  const [error, setError] = useState<unknown>(null)
  useEffect(() => {
    const ctrl = new AbortController()
    papi<{ answers: Answer[] }>(`/public-forms/${form.id}/answers`, { signal: ctrl.signal }).then((r) => setRows(r.answers), (e) => !ctrl.signal.aborted && setError(e))
    return () => ctrl.abort()
  }, [form.id])
  return (
    <Dialog open wide onClose={onClose} title={`Answers to ${form.label}`} description="The last 100, taken or refused. Network addresses are never stored." footer={<Button onClick={onClose}>Close</Button>}>
      {error ? <PlatformErrorNotice error={error} /> : !rows ? <p role="status" className="text-sm text-ink-500">Loading…</p> : !rows.length ? <p className="text-sm text-ink-500">No answers yet.</p> : (
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-ink-500"><tr><th scope="col" className="py-1.5">When</th><th scope="col">What happened</th><th scope="col">Why</th><th scope="col">Record</th></tr></thead>
          <tbody className="divide-y divide-line">
            {rows.map((a, i) => (
              <tr key={i}>
                <td className="py-1.5 pr-2 text-ink-700">{formatDateTime(a.created_at)}</td>
                <td className="pr-2"><span className={`rounded-full px-2 py-0.5 text-xs font-medium ${OUTCOME[a.outcome].cls}`}>{OUTCOME[a.outcome].label}</span></td>
                <td className="pr-2 text-ink-700">{a.reason ?? '—'}</td>
                <td>{a.record_id ? <Link to={`/o/${form.object}/${a.record_id}`} className="font-medium text-brand-700 hover:underline">{a.record_id}</Link> : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Dialog>
  )
}
