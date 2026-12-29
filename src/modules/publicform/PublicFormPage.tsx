import { PoweredBy } from '../../components/PoweredBy'
import { CheckCircle2, Loader2, ShieldCheck } from 'lucide-react'
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { solvePow } from '../../../shared/proofOfWork.ts'
import { PlatformApiError, papi } from '../../services/platform/api'

type Question = {
  api_name: string
  label: string
  datatype: string
  required: boolean
  help_text: string | null
  picklist_values: { value: string; label: string }[] | null
  constraints: { max_length?: number; min?: number; max?: number }
}
type Page = { form: { title: string; intro: string | null; consent_text: string | null; organisation: string; fields: Question[] }; challenge: { token: string; bits: number } }
type Sent = { ok: true; message: string; reference: string | null }

const inputCls = 'mt-1 block w-full rounded-xl border border-line bg-surface px-3 py-2 text-sm text-ink-900 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-200 aria-[invalid=true]:border-status-overdue'

/**
 * A public form (/f/<link>): anyone may answer, no sign-in. While the person types, the page solves the small
 * check the server asks for (spam protection); a hidden field catches bots. Answers are kept if the page has to
 * fetch a new check.
 */
export function PublicFormPage({ id }: { id: string }) {
  const uid = useId()
  const [page, setPage] = useState<Page | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [values, setValues] = useState<Record<string, unknown>>({})
  const [consent, setConsent] = useState(false)
  const [trap, setTrap] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState<Sent | null>(null)
  const solved = useRef<{ token: string; nonce: Promise<number> } | null>(null)
  const summary = useRef<HTMLDivElement>(null)

  const load = useCallback(async (signal?: AbortSignal) => {
    const p = await papi<Page>(`/public/forms/${encodeURIComponent(id)}`, { signal })
    setPage(p)
    solved.current = { token: p.challenge.token, nonce: solvePow(p.challenge.token, p.challenge.bits, signal) }
    solved.current.nonce.catch(() => {})
    return p
  }, [id])

  useEffect(() => {
    const ctrl = new AbortController()
    const t = setTimeout(() => load(ctrl.signal).catch((e: unknown) => {
      if (!ctrl.signal.aborted) setLoadError(e instanceof Error ? e.message : 'This form could not be opened.')
    }), 0)
    return () => { clearTimeout(t); ctrl.abort() }
  }, [load])

  useEffect(() => {
    if (page) document.title = `${page.form.title} · ${page.form.organisation}`
  }, [page])

  const set = (k: string, v: unknown) => {
    setValues((x) => ({ ...x, [k]: v }))
    setErrors(({ [k]: _drop, ...rest }) => rest)
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!page || busy) return
    // Checked here first so a person sees every gap at once; the server checks again.
    const missing: Record<string, string> = {}
    for (const q of page.form.fields) {
      const v = values[q.api_name]
      if (q.required && (v === undefined || v === '' || v === null || (Array.isArray(v) && !v.length))) missing[q.api_name] = `${q.label} is needed.`
    }
    if (page.form.consent_text && !consent) missing.consent = 'Tick the box to agree before sending.'
    setErrors(missing)
    setError(null)
    if (Object.keys(missing).length) {
      requestAnimationFrame(() => summary.current?.focus())
      return
    }
    setBusy(true)
    try {
      const current = solved.current!
      const nonce = await current.nonce
      const answers: Record<string, unknown> = {}
      for (const q of page.form.fields) {
        const v = values[q.api_name]
        if (v === undefined || v === '') continue
        answers[q.api_name] = q.datatype === 'datetime' && typeof v === 'string' ? new Date(v).toISOString() : v
      }
      setSent(await papi<Sent>(`/public/forms/${encodeURIComponent(id)}`, { body: { token: current.token, nonce, answers, consent, website: trap || undefined } }))
      window.scrollTo({ top: 0 })
    } catch (err) {
      if (err instanceof PlatformApiError) {
        if (err.code.startsWith('CHALLENGE_')) await load().catch(() => {})
        const own = Object.fromEntries(err.issues.filter((i) => i.path).map((i) => [i.path!, i.message]))
        setErrors(own)
        setError(Object.keys(own).length ? null : err.message)
      } else setError('Sending did not work. Check your connection and try again.')
      requestAnimationFrame(() => summary.current?.focus())
    } finally {
      setBusy(false)
    }
  }

  const issues = Object.entries(errors)
  return (
    <main className="min-h-dvh bg-canvas px-4 py-8 sm:py-12">
      <div className="mx-auto w-full max-w-xl">
        {!page && !loadError && <p role="status" className="flex items-center gap-2 text-sm text-ink-500"><Loader2 className="size-4 animate-spin" aria-hidden /> Opening the form…</p>}
        {loadError && (
          <div className="rounded-2xl bg-surface p-6 shadow-card ring-1 ring-line">
            <h1 className="text-xl font-semibold text-ink-900">This form is not available</h1>
            <p role="alert" className="mt-2 text-sm text-ink-700">{loadError}</p>
          </div>
        )}
        {page && sent && (
          <div className="rounded-2xl bg-surface p-6 shadow-card ring-1 ring-line">
            <CheckCircle2 className="size-8 text-status-done" aria-hidden />
            <h1 className="mt-3 text-xl font-semibold text-ink-900">Sent</h1>
            <p role="status" className="mt-2 text-sm text-ink-700">{sent.message}</p>
            {sent.reference && <p className="mt-3 text-sm text-ink-500">Your reference: <span className="font-medium text-ink-900">{sent.reference}</span></p>}
          </div>
        )}
        {page && !sent && (
          <form noValidate onSubmit={(e) => void submit(e)} className="rounded-2xl bg-surface p-6 shadow-card ring-1 ring-line">
            <p className="text-xs font-medium uppercase tracking-wide text-ink-500">{page.form.organisation}</p>
            <h1 className="mt-1 text-2xl font-semibold text-ink-900">{page.form.title}</h1>
            {page.form.intro && <p className="mt-2 whitespace-pre-line text-sm text-ink-700">{page.form.intro}</p>}

            <div ref={summary} tabIndex={-1} className="outline-none">
              {(issues.length > 0 || error) && (
                <div role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-900">
                  {error ?? (issues.length === 1 ? issues[0][1] : `${issues.length} answers need attention.`)}
                </div>
              )}
            </div>

            <div className="mt-5 space-y-4">
              {page.form.fields.map((q) => {
                const fid = `${uid}-${q.api_name}`
                const err = errors[q.api_name]
                return (
                  <div key={q.api_name}>
                    {q.datatype !== 'checkbox' && (
                      <label htmlFor={fid} className="text-sm font-medium text-ink-900">
                        {q.label} {q.required ? <span className="text-status-overdue">*</span> : <span className="font-normal text-ink-500">(optional)</span>}
                      </label>
                    )}
                    {q.help_text && <p id={`${fid}-h`} className="text-xs text-ink-500">{q.help_text}</p>}
                    <Answer q={q} id={fid} value={values[q.api_name]} onChange={(v) => set(q.api_name, v)} invalid={!!err} describedBy={[q.help_text && `${fid}-h`, err && `${fid}-e`].filter(Boolean).join(' ') || undefined} />
                    {err && <p id={`${fid}-e`} className="mt-1 text-sm text-status-overdue">{err}</p>}
                  </div>
                )
              })}

              {/* The trap: off screen and skipped by keyboard and screen readers. People never fill it. */}
              <div aria-hidden="true" style={{ position: 'absolute', left: '-10000px', top: 'auto', width: 1, height: 1, overflow: 'hidden' }}>
                <label htmlFor={`${uid}-website`}>Website (leave empty)</label>
                <input id={`${uid}-website`} name="website" type="text" tabIndex={-1} autoComplete="off" value={trap} onChange={(e) => setTrap(e.target.value)} />
              </div>

              {page.form.consent_text && (
                <div>
                  <label className="flex items-start gap-2.5 text-sm text-ink-900">
                    <input type="checkbox" checked={consent} onChange={(e) => { setConsent(e.target.checked); setErrors(({ consent: _d, ...r }) => r) }} aria-invalid={!!errors.consent || undefined} aria-describedby={errors.consent ? `${uid}-ce` : undefined} className="mt-0.5 size-4 accent-brand-600" />
                    <span>{page.form.consent_text}</span>
                  </label>
                  {errors.consent && <p id={`${uid}-ce`} className="mt-1 text-sm text-status-overdue">{errors.consent}</p>}
                </div>
              )}
            </div>

            <button type="submit" disabled={busy} className="mt-6 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-60">
              {busy && <Loader2 className="size-4 animate-spin" aria-hidden />} {busy ? 'Sending…' : 'Send'}
            </button>
            <p className="mt-4 flex items-center gap-1.5 text-xs text-ink-500"><ShieldCheck className="size-3.5" aria-hidden /> Your answers go to {page.form.organisation} only. Protected against spam, with no tracking.</p>
          </form>
        )}
        <p className="mt-6 text-center text-xs text-ink-500">MITHRA · <PoweredBy /></p>
      </div>
    </main>
  )
}

function Answer({ q, id, value, onChange, invalid, describedBy }: { q: Question; id: string; value: unknown; onChange: (v: unknown) => void; invalid: boolean; describedBy?: string }) {
  const common = { id, 'aria-invalid': invalid || undefined, 'aria-describedby': describedBy, 'aria-required': q.required || undefined }
  const s = value === undefined || value === null ? '' : String(value)
  switch (q.datatype) {
    case 'long_text':
      return <textarea {...common} rows={4} maxLength={q.constraints.max_length ?? 2000} value={s} onChange={(e) => onChange(e.target.value)} className={inputCls} />
    case 'picklist':
      return (
        <select {...common} value={s} onChange={(e) => onChange(e.target.value)} className={inputCls}>
          <option value="">Choose…</option>
          {q.picklist_values?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      )
    case 'multi_picklist': {
      const list = Array.isArray(value) ? (value as string[]) : []
      return (
        <fieldset {...common} className="mt-1 flex flex-wrap gap-x-4 gap-y-1.5" aria-label={q.label}>
          {q.picklist_values?.map((o) => (
            <label key={o.value} className="flex items-center gap-1.5 text-sm">
              <input type="checkbox" checked={list.includes(o.value)} onChange={(e) => onChange(e.target.checked ? [...list, o.value] : list.filter((x) => x !== o.value))} className="size-4 accent-brand-600" /> {o.label}
            </label>
          ))}
        </fieldset>
      )
    }
    case 'checkbox':
      return (
        <label className="flex items-center gap-2.5 text-sm font-medium text-ink-900">
          <input {...common} type="checkbox" checked={value === true} onChange={(e) => onChange(e.target.checked)} className="size-4 accent-brand-600" />
          {q.label} {q.required && <span className="text-status-overdue">*</span>}
        </label>
      )
    case 'number': case 'currency': case 'percent':
      return <input {...common} inputMode="decimal" value={s} onChange={(e) => onChange(e.target.value)} className={inputCls} />
    case 'date':
      return <input {...common} type="date" value={s} onChange={(e) => onChange(e.target.value)} className={inputCls} />
    case 'datetime':
      return <input {...common} type="datetime-local" value={s} onChange={(e) => onChange(e.target.value)} className={inputCls} />
    case 'phone':
      return <input {...common} type="tel" inputMode="tel" autoComplete="tel" value={s} onChange={(e) => onChange(e.target.value)} className={inputCls} />
    case 'email':
      return <input {...common} type="email" autoComplete="email" value={s} onChange={(e) => onChange(e.target.value)} className={inputCls} />
    case 'url':
      return <input {...common} type="url" inputMode="url" value={s} onChange={(e) => onChange(e.target.value)} className={inputCls} placeholder="https://" />
    default:
      return <input {...common} type="text" maxLength={q.constraints.max_length ?? 255} value={s} onChange={(e) => onChange(e.target.value)} className={inputCls} />
  }
}
