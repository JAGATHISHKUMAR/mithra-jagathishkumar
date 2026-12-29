import { Building2, Loader2 } from 'lucide-react'
import { useId, useState, type FormEvent } from 'react'
import { Button } from '../../components/ui/Button'
import type { Session } from '../../services/auth/session'
import { papi } from '../../services/platform/api'
import { inputCls } from '../sourcing/formStyles'
import { Field, FormError, PasswordInput } from './AuthFields'
import { useServerErrors } from './serverErrors'
import type { SignupInfo } from './signupInfo'

/**
 * The company, the person signing up (who becomes its admin) and its industry. The server creates a trial
 * account with the industry's forms, workflow and app set up, and signs the person in to MITHRA Admin.
 */
export function SignupForm({ info, initialIndustry = '', onSignedIn, onCancel }: { info: SignupInfo; initialIndustry?: string; onSignedIn: (s: Session) => void; onCancel: () => void }) {
  const uid = useId()
  const [form, setForm] = useState({ company: '', name: '', phone: '', email: '', username: '', password: '', industry: info.industries.some((m) => m.id === initialIndustry) ? initialIndustry : '' })
  const [busy, setBusy] = useState(false)
  const err = useServerErrors()
  const set = (k: keyof typeof form) => (v: string) => {
    setForm((f) => ({ ...f, [k]: v }))
    err.drop(k)
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    err.clear()
    const missing: Record<string, string> = {}
    if (form.company.trim().length < 2) missing.company = 'Enter your company’s name.'
    if (!form.name.trim()) missing.name = 'Enter your name.'
    if (!form.industry) missing.industry = 'Choose your industry.'
    if (!/^[a-z0-9._-]{3,40}$/i.test(form.username.trim())) missing.username = 'Use 3–40 letters, digits, dots, dashes or underscores.'
    if (form.password.length < 8) missing.password = 'Use at least 8 characters.'
    if (Object.keys(missing).length) return err.setFields(missing)
    setBusy(true)
    try {
      const body = { company: form.company.trim(), name: form.name.trim(), username: form.username.trim(), password: form.password, industry: form.industry, phone: form.phone.trim(), email: form.email.trim() }
      onSignedIn(await papi<Session>('/auth/signup', { body }))
    } catch (x) {
      err.take(x)
      setBusy(false)
    }
  }

  const text = (k: 'company' | 'name' | 'phone' | 'email' | 'username', label: string, extra: { hint?: string; type?: string; autoComplete?: string } = {}) => (
    <Field id={`${uid}-${k}`} label={label} error={err.fields[k]} hint={extra.hint}>
      <input
        id={`${uid}-${k}`}
        type={extra.type ?? 'text'}
        value={form[k]}
        onChange={(e) => set(k)(e.target.value)}
        className={inputCls}
        autoComplete={extra.autoComplete ?? 'off'}
        autoCapitalize={k === 'username' || k === 'email' ? 'none' : undefined}
        spellCheck={k === 'username' || k === 'email' ? false : undefined}
        aria-invalid={!!err.fields[k] || undefined}
        aria-describedby={err.fields[k] ? `${uid}-${k}-err` : extra.hint ? `${uid}-${k}-hint` : undefined}
      />
    </Field>
  )

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4" aria-label="Create your organisation’s account">
      <div>
        <h1 className="text-lg font-semibold text-ink-900">Create your organisation’s account</h1>
        <p className="mt-1 text-sm text-ink-500">
          Free for {info.trial_days ?? 30} days. You become its admin: you add your people, and change the forms, names and workflow to fit how you work.
        </p>
      </div>
      <FormError message={err.form} />
      {text('company', 'Company name', { autoComplete: 'organization' })}
      <fieldset className="grid gap-4 border-t border-line pt-4 sm:grid-cols-2">
        <legend className="mb-1 text-sm font-semibold text-ink-900">You</legend>
        <div className="sm:col-span-2">{text('name', 'Your name', { autoComplete: 'name' })}</div>
        {text('phone', 'Mobile number', { type: 'tel', autoComplete: 'tel', hint: 'Optional.' })}
        {text('email', 'Work email', { type: 'email', autoComplete: 'email', hint: 'Optional.' })}
      </fieldset>
      <fieldset className="border-t border-line pt-4" aria-describedby={err.fields.industry ? `${uid}-industry-err` : `${uid}-industry-hint`}>
        <legend className="text-sm font-semibold text-ink-900">Industry</legend>
        <p id={`${uid}-industry-hint`} className="text-xs text-ink-500">Sets up the forms, workflow and field app for your kind of work. You can change all of it later.</p>
        <div className="mt-2 grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Industry">
          {info.industries.map((m) => {
            const on = form.industry === m.id
            return (
              <label key={m.id} htmlFor={`${uid}-ind-${m.id}`} className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-2.5 ${on ? 'border-brand-600 bg-brand-50' : 'border-line'}`}>
                <input id={`${uid}-ind-${m.id}`} type="radio" name={`${uid}-industry`} className="mt-0.5 size-4 accent-brand-600" checked={on} onChange={() => set('industry')(m.id)} />
                <span>
                  <span className="block text-sm font-medium text-ink-900">{m.label}</span>
                  <span className="block text-xs text-ink-500">{m.industry}</span>
                </span>
              </label>
            )
          })}
        </div>
        {err.fields.industry && <p id={`${uid}-industry-err`} className="mt-1 text-xs font-medium text-status-overdue">{err.fields.industry}</p>}
      </fieldset>
      <fieldset className="grid gap-4 border-t border-line pt-4 sm:grid-cols-2">
        <legend className="mb-1 text-sm font-semibold text-ink-900">Your sign-in</legend>
        {text('username', 'Username', { autoComplete: 'username', hint: 'You sign in to MITHRA Admin with it.' })}
        <Field id={`${uid}-password`} label="Password" error={err.fields.password} hint="At least 8 characters.">
          <PasswordInput id={`${uid}-password`} value={form.password} onChange={set('password')} error={err.fields.password} autoComplete="new-password" />
        </Field>
      </fieldset>
      <Button type="submit" disabled={busy}>
        {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Building2 className="size-4" aria-hidden />} {busy ? 'Setting up your account…' : 'Create account'}
      </Button>
      <p className="text-center text-sm text-ink-500">
        Already have an account?{' '}
        <button type="button" onClick={onCancel} className="font-medium text-brand-700 underline-offset-2 hover:underline">Sign in</button>
      </p>
    </form>
  )
}
