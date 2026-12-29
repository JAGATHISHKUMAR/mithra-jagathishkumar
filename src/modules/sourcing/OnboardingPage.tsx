import { AlertTriangle, ArrowLeft, ArrowRight, Check, CheckCircle2, ClipboardList, Loader2, ShieldCheck, Users, XCircle } from 'lucide-react'
import { useId, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { ApiErrorNotice } from '../../components/ui/ApiErrorNotice'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { EmptyState } from '../../components/ui/EmptyState'
import { useToast } from '../../components/ui/useToast'
import { CURRENT_OFFICER_ID, groups } from '../../data/demo'
import { getOfficer } from '../../data/selectors'
import { useAsync } from '../../hooks/useAsync'
import { travelFrom } from '../../services/mappls/routing'
import type { IdDocument, Lead, LeadApplication, LoanDetails, Task } from '../../types'
import { isoDay, today } from '../../utils/date'
import { formatDuration, formatINR, formatKm } from '../../utils/format'
import { haversineMeters } from '../../utils/geo'
import { useTasks } from '../tasks/useTasks'
import { Field } from './form'
import { errAttrs, inputCls } from './formStyles'
import { DEMO_ANNUAL_RATE, eligibility, findDuplicates, FREQUENCIES, ID_DOCUMENTS, LOAN_PRODUCTS, monthlyInstalment } from './leadRules'
import { useLeads } from './useLeads'

const STEPS = ['Applicant', 'Group', 'Loan need', 'KYC & consent', 'Review'] as const
const TENURES = [12, 18, 24] as const

type Draft = {
  dateOfBirth: string
  occupation: string
  income: string
  existing: string
  groupId: string
  product: string
  amount: string
  tenure: number
  frequency: LoanDetails['frequency']
  purpose: string
  idProof: IdDocument | ''
  addressProof: IdDocument | ''
  originalsSeen: boolean
  creditBureau: boolean
  dataUse: boolean
  verifyDate: string
  verifyTime: string
}
type Errors = Partial<Record<keyof Draft, string>>

export function OnboardingPage() {
  const { id } = useParams()
  const lead = useLeads().leads.find((l) => l.id === id)
  if (!lead) {
    return (
      <div className="page-left max-w-3xl p-4 lg:p-8">
        <EmptyState as="h1" icon={Users} title="Lead not found">
          <Link to="/sourcing" className="text-brand-700 underline">Back to sourcing</Link>
        </EmptyState>
      </div>
    )
  }
  if (lead.stage === 'applied' || lead.stage === 'dropped') {
    return (
      <div className="page-left max-w-3xl p-4 lg:p-8">
        <EmptyState as="h1" icon={ClipboardList} title={lead.stage === 'applied' ? 'Application already submitted' : 'This lead was dropped'}>
          <Link to={`/sourcing/${lead.id}`} className="text-brand-700 underline">Open {lead.name}</Link>
        </EmptyState>
      </div>
    )
  }
  return <Onboarding lead={lead} />
}

/** Step-by-step onboarding application for a lead. Nothing is saved until Submit; Back keeps every answer. */
function Onboarding({ lead }: { lead: Lead }) {
  const uid = useId()
  const fid = (f: string) => `${uid}-${f}`
  const navigate = useNavigate()
  const toast = useToast()
  const { leads, updateLead, restoreLead } = useLeads()
  const { addTask, removeTask } = useTasks()
  const [step, setStep] = useState(0)
  const [errors, setErrors] = useState<Errors>({})
  const [acks, setAcks] = useState<Record<string, boolean>>({})
  const [d, setD] = useState<Draft>({
    dateOfBirth: '',
    occupation: lead.occupation ?? '',
    income: '',
    existing: '0',
    groupId: '',
    product: LOAN_PRODUCTS[0],
    amount: lead.loanInterest ? String(lead.loanInterest) : '',
    tenure: 12,
    frequency: 'Weekly',
    purpose: '',
    idProof: '',
    addressProof: '',
    originalsSeen: false,
    creditBureau: false,
    dataUse: false,
    verifyDate: isoDay(1),
    verifyTime: '10:00',
  })
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }))

  // Group meeting points ranked by road time from the applicant's home (Mappls Matrix, two-wheeler).
  const travel = useAsync(`onb-matrix:${lead.id}:${lead.location.lat},${lead.location.lng}`, () => travelFrom(lead.location, groups.map((g) => g.location), 'bike'))
  const ranked = useMemo(() => {
    const rows = groups.map((g, i) => ({
      group: g,
      durationS: travel.status === 'ok' ? travel.data.durationS[i] : null,
      distanceM: travel.status === 'ok' ? travel.data.distanceM[i] : null,
      straightM: haversineMeters(lead.location, g.location),
    }))
    return rows.sort((a, b) => (a.durationS ?? Infinity) - (b.durationS ?? Infinity) || a.straightM - b.straightM)
  }, [travel, lead.location])
  const recommended = travel.status === 'ok' ? ranked.find((r) => r.durationS !== null)?.group.id : undefined
  const groupId = d.groupId || recommended || ''

  const amount = Number(d.amount) || 0
  const income = Number(d.income) || 0
  const existing = Number(d.existing) || 0
  const checks = eligibility({ dateOfBirth: d.dateOfBirth, monthlyHouseholdIncome: income, existingMonthlyRepayments: existing, amount, tenureMonths: d.tenure })
  const duplicates = findDuplicates({ name: lead.name, phone: lead.phone, location: lead.location }, leads, lead.id)
  const toAck = [...checks.filter((c) => !c.ok && c.level === 'warn').map((c) => c.title), ...duplicates.map((x) => `Possible duplicate: ${x.name} (${x.why})`)]
  const blocked = checks.filter((c) => !c.ok && c.level === 'block')

  const validate = (s: number): Errors => {
    const e: Errors = {}
    if (s === 0) {
      if (!d.dateOfBirth) e.dateOfBirth = 'Enter the date of birth.'
      else if (d.dateOfBirth > today()) e.dateOfBirth = 'Date of birth cannot be in the future.'
      if (d.occupation.trim().length < 2) e.occupation = 'Enter the livelihood or business.'
      if (!(income > 0)) e.income = 'Enter the household’s monthly income.'
      if (!(existing >= 0) || d.existing === '') e.existing = 'Enter 0 if there are no other loans.'
    }
    if (s === 1 && !groupId) e.groupId = 'Choose a group to join.'
    if (s === 2) {
      if (!(amount >= 5000 && amount <= 100000)) e.amount = 'Enter an amount between ₹5,000 and ₹1,00,000.'
      if (d.purpose.trim().length < 3) e.purpose = 'Say what the loan is for.'
    }
    if (s === 3) {
      if (!d.idProof) e.idProof = 'Choose the identity document you saw.'
      if (!d.addressProof) e.addressProof = 'Choose the address document you saw.'
      if (!d.originalsSeen) e.originalsSeen = 'Confirm you saw the original documents.'
      if (!d.creditBureau) e.creditBureau = 'The applicant’s consent for a credit bureau check is required.'
      if (!d.dataUse) e.dataUse = 'The applicant’s consent to store these details is required.'
    }
    if (s === 4) {
      if (!d.verifyDate || d.verifyDate < today()) e.verifyDate = 'Pick today or a later date.'
    }
    return e
  }

  /** Show step `s` with its errors and put focus on the first wrong field. */
  const showErrors = (s: number, e: Errors) => {
    setStep(s)
    setErrors(e)
    requestAnimationFrame(() => document.getElementById(fid(Object.keys(e)[0]))?.focus())
  }

  const go = (to: number) => {
    if (to > step) {
      for (let s = step; s < to; s++) {
        const e = validate(s)
        if (Object.keys(e).length) return showErrors(s, e)
      }
    }
    setErrors({})
    setStep(to)
    requestAnimationFrame(() => document.getElementById(fid('step-title'))?.focus())
  }

  const allAcked = toAck.every((t) => acks[t])
  const submit = () => {
    for (let s = 0; s <= 4; s++) {
      const e = validate(s)
      if (Object.keys(e).length) return showErrors(s, e)
    }
    if (blocked.length || !allAcked) return
    const ranks = ranked.find((r) => r.group.id === groupId)
    const task: Task = {
      synthetic: true,
      id: `TSK-V-${lead.id}-${Date.now().toString(36)}`,
      type: 'verification',
      status: 'pending',
      officerId: CURRENT_OFFICER_ID,
      leadId: lead.id,
      dueDate: d.verifyDate,
      dueTime: d.verifyTime,
      title: `Home verification – ${lead.name}`,
      notes: `New customer onboarding: check residence and see KYC originals (${d.idProof}, ${d.addressProof}).`,
    }
    const application: LeadApplication = {
      submittedOn: today(),
      dateOfBirth: d.dateOfBirth,
      occupation: d.occupation.trim(),
      monthlyHouseholdIncome: income,
      existingMonthlyRepayments: existing,
      groupId,
      groupTravel: ranks?.durationS != null && ranks.distanceM != null ? { durationS: ranks.durationS, distanceM: ranks.distanceM } : undefined,
      loan: { product: d.product, amount, tenureMonths: d.tenure, frequency: d.frequency, purpose: d.purpose.trim() },
      kyc: { idProof: d.idProof as IdDocument, addressProof: d.addressProof as IdDocument, originalsSeen: d.originalsSeen },
      consents: { creditBureau: d.creditBureau, dataUse: d.dataUse },
      acknowledged: toAck,
      verificationTaskId: task.id,
    }
    const before = lead
    updateLead(lead.id, { stage: 'applied', occupation: application.occupation, application })
    addTask(task)
    toast.show(`Application for ${lead.name} submitted. Home verification added to your tasks.`, () => {
      restoreLead(before)
      removeTask(task.id)
    })
    navigate(`/sourcing/${lead.id}`)
  }

  const emi = monthlyInstalment(amount, d.tenure)
  const officerName = (oid: string) => getOfficer(oid)?.name ?? oid

  return (
    <div className="page-left max-w-4xl space-y-4 p-4 lg:p-8">
      <Link to={`/sourcing/${lead.id}`} className="inline-flex items-center gap-1 text-sm text-ink-500 hover:text-ink-900">
        <ArrowLeft className="size-4" aria-hidden /> {lead.name}
      </Link>
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Onboard {lead.name}</h1>
        <p className="mt-1 text-sm text-ink-500">{lead.phone} · {lead.locality}. Nothing is saved until you submit.</p>
      </div>

      <ol className="grid grid-cols-5 gap-1" aria-label="Onboarding steps">
        {STEPS.map((s, i) => (
          <li key={s}>
            <button
              type="button"
              onClick={() => go(i)}
              aria-current={step === i ? 'step' : undefined}
              className={`flex w-full flex-col items-center gap-1 rounded-lg px-1 py-2 text-center text-[11px] font-medium sm:flex-row sm:text-xs ${step === i ? 'bg-brand-50 text-brand-700' : i < step ? 'text-ink-900 hover:bg-canvas' : 'text-ink-500 hover:bg-canvas'}`}
            >
              <span className={`grid size-6 shrink-0 place-items-center rounded-full text-xs ${i < step ? 'bg-brand-600 text-white' : step === i ? 'bg-brand-600 text-white' : 'bg-canvas ring-1 ring-line'}`}>
                {i < step ? <Check className="size-3.5" aria-label="done" /> : i + 1}
              </span>
              <span className="max-sm:sr-only">{s}</span>
            </button>
          </li>
        ))}
      </ol>

      <Card className="p-5">
        <h2 id={fid('step-title')} tabIndex={-1} className="text-lg font-semibold outline-none">
          <span className="text-ink-500">Step {step + 1} of {STEPS.length}:</span> {STEPS[step]}
        </h2>

        {step === 0 && (
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <Field id={fid('dateOfBirth')} label="Date of birth" error={errors.dateOfBirth}>
              <input id={fid('dateOfBirth')} type="date" max={today()} value={d.dateOfBirth} onChange={(e) => set('dateOfBirth', e.target.value)} className={inputCls} {...errAttrs(fid('dateOfBirth'), errors.dateOfBirth)} />
            </Field>
            <Field id={fid('occupation')} label="Livelihood / business" error={errors.occupation}>
              <input id={fid('occupation')} value={d.occupation} onChange={(e) => set('occupation', e.target.value)} className={inputCls} {...errAttrs(fid('occupation'), errors.occupation)} />
            </Field>
            <Field id={fid('income')} label="Household income per month (₹)" error={errors.income} hint="All earning members of the household together.">
              <input id={fid('income')} type="number" inputMode="numeric" min={0} step={500} value={d.income} onChange={(e) => set('income', e.target.value)} className={inputCls} {...errAttrs(fid('income'), errors.income, 'h')} />
            </Field>
            <Field id={fid('existing')} label="Existing loan repayments per month (₹)" error={errors.existing} hint="Every loan the household repays now, from any lender.">
              <input id={fid('existing')} type="number" inputMode="numeric" min={0} step={100} value={d.existing} onChange={(e) => set('existing', e.target.value)} className={inputCls} {...errAttrs(fid('existing'), errors.existing, 'h')} />
            </Field>
          </div>
        )}

        {step === 1 && (
          <div className="mt-4 space-y-3">
            <p className="text-sm text-ink-500">Joint liability groups ranked by road time from the applicant’s home on a two-wheeler (Mappls World Matrix). A short trip makes weekly meetings easier.</p>
            {travel.status === 'loading' && <p className="flex items-center gap-2 text-sm text-ink-700"><Loader2 className="size-4 animate-spin" aria-hidden /> Working out road times…</p>}
            {travel.status === 'error' && (
              <>
                <ApiErrorNotice compact error={travel.error} onRetry={travel.retry} />
                <p className="text-xs text-ink-500">Until road times are available, groups are listed by straight-line distance.</p>
              </>
            )}
            <fieldset aria-describedby={errors.groupId ? fid('groupId-err') : undefined}>
              <legend className="sr-only">Group to join</legend>
              <div className="space-y-2">
                {ranked.map((r, i) => (
                  <label key={r.group.id} className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 ${groupId === r.group.id ? 'border-brand-500 bg-brand-50/50' : 'border-line hover:bg-canvas'}`}>
                    <input id={i === 0 ? fid('groupId') : undefined} type="radio" name={fid('group')} checked={groupId === r.group.id} onChange={() => set('groupId', r.group.id)} className="mt-1 size-4 accent-brand-600" />
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-2 font-medium">
                        {r.group.name}
                        {r.group.id === recommended && <span className="rounded-full bg-green-50 px-2 py-0.5 text-[11px] font-medium text-green-800 ring-1 ring-inset ring-green-200">Closest by road</span>}
                      </span>
                      <span className="block text-xs text-ink-500">Meets {r.group.meetingDay}s at {r.group.meetingTime} · {r.group.address.split(',').slice(0, 2).join(',')} · {officerName(r.group.officerId)}</span>
                    </span>
                    <span className="shrink-0 text-right text-xs tabular-nums">
                      {r.durationS != null && r.distanceM != null ? (
                        <><span className="block font-semibold text-ink-900">{formatDuration(r.durationS)}</span><span className="text-ink-500">{formatKm(r.distanceM)} by road</span></>
                      ) : (
                        <span className="text-ink-500">≈ {formatKm(r.straightM)} straight line</span>
                      )}
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
            {errors.groupId && <p id={fid('groupId-err')} className="text-sm text-red-700">{errors.groupId}</p>}
          </div>
        )}

        {step === 2 && (
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <Field id={fid('product')} label="Product">
              <select id={fid('product')} value={d.product} onChange={(e) => set('product', e.target.value)} className={inputCls}>
                {LOAN_PRODUCTS.map((p) => <option key={p}>{p}</option>)}
              </select>
            </Field>
            <Field id={fid('amount')} label="Amount requested (₹)" error={errors.amount} hint="₹5,000 to ₹1,00,000 (demo product range).">
              <input id={fid('amount')} type="number" inputMode="numeric" min={5000} max={100000} step={1000} value={d.amount} onChange={(e) => set('amount', e.target.value)} className={inputCls} {...errAttrs(fid('amount'), errors.amount, 'h')} />
            </Field>
            <Field id={fid('tenure')} label="Tenure">
              <select id={fid('tenure')} value={d.tenure} onChange={(e) => set('tenure', Number(e.target.value))} className={inputCls}>
                {TENURES.map((t) => <option key={t} value={t}>{t} months</option>)}
              </select>
            </Field>
            <Field id={fid('frequency')} label="Repayment">
              <select id={fid('frequency')} value={d.frequency} onChange={(e) => set('frequency', e.target.value as LoanDetails['frequency'])} className={inputCls}>
                {FREQUENCIES.map((f) => <option key={f}>{f}</option>)}
              </select>
            </Field>
            <Field id={fid('purpose')} label="Purpose" error={errors.purpose} wide>
              <input id={fid('purpose')} value={d.purpose} onChange={(e) => set('purpose', e.target.value)} placeholder="e.g. Buy a second sewing machine" className={inputCls} {...errAttrs(fid('purpose'), errors.purpose)} />
            </Field>
            {amount > 0 && (
              <p className="rounded-lg bg-canvas p-3 text-sm sm:col-span-2">
                Indicative instalment: about <span className="font-semibold">{formatINR(emi)} a month</span> over {d.tenure} months.{' '}
                <span className="text-ink-500">Estimate at {DEMO_ANNUAL_RATE * 100}% a year on a reducing balance (demo rate, not an offer); the branch sets the actual terms.</span>
              </p>
            )}
          </div>
        )}

        {step === 3 && (
          <div className="mt-4 space-y-4">
            <p className="flex items-start gap-2 rounded-lg bg-canvas p-3 text-sm text-ink-700">
              <ShieldCheck className="mt-0.5 size-4 shrink-0 text-brand-600" aria-hidden />
              Record only which documents you saw. Do not type Aadhaar or other document numbers here: they are collected through the branch’s KYC process.
            </p>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id={fid('idProof')} label="Proof of identity seen" error={errors.idProof}>
                <select id={fid('idProof')} value={d.idProof} onChange={(e) => set('idProof', e.target.value as IdDocument)} className={inputCls} {...errAttrs(fid('idProof'), errors.idProof)}>
                  <option value="">Choose…</option>
                  {ID_DOCUMENTS.map((x) => <option key={x}>{x}</option>)}
                </select>
              </Field>
              <Field id={fid('addressProof')} label="Proof of address seen" error={errors.addressProof}>
                <select id={fid('addressProof')} value={d.addressProof} onChange={(e) => set('addressProof', e.target.value as IdDocument)} className={inputCls} {...errAttrs(fid('addressProof'), errors.addressProof)}>
                  <option value="">Choose…</option>
                  {ID_DOCUMENTS.filter((x) => x !== 'PAN').map((x) => <option key={x}>{x}</option>)}
                </select>
              </Field>
            </div>
            {(
              [
                ['originalsSeen', 'I have seen the original documents.'],
                ['creditBureau', 'The applicant agrees to a credit bureau check.'],
                ['dataUse', 'The applicant agrees that MITHRA stores these details and the home location for this application.'],
              ] as const
            ).map(([k, text]) => (
              <div key={k}>
                <label className="flex items-start gap-2 text-sm">
                  <input id={fid(k)} type="checkbox" checked={d[k]} onChange={(e) => set(k, e.target.checked)} className="mt-0.5 size-4 accent-brand-600" {...errAttrs(fid(k), errors[k])} />
                  {text}
                </label>
                {errors[k] && <p id={`${fid(k)}-err`} className="mt-1 pl-6 text-sm text-red-700">{errors[k]}</p>}
              </div>
            ))}
          </div>
        )}

        {step === 4 && (
          <div className="mt-4 space-y-4">
            <div>
              <h3 className="text-sm font-semibold">Eligibility checks</h3>
              <ul className="mt-2 space-y-2">
                {checks.map((c) => (
                  <li key={c.id} className="flex items-start gap-2 text-sm">
                    {c.ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-status-completed" aria-label="Passed" /> : c.level === 'block' ? <XCircle className="mt-0.5 size-4 shrink-0 text-status-overdue" aria-label="Fails" /> : <AlertTriangle className="mt-0.5 size-4 shrink-0 text-status-pending" aria-label="Warning" />}
                    <span>
                      <span className="font-medium">{c.title}</span>
                      <span className="block text-ink-500">{c.detail}</span>
                    </span>
                  </li>
                ))}
              </ul>
              {blocked.length > 0 && <p role="alert" className="mt-2 rounded-lg bg-red-50 p-3 text-sm text-red-900">The repayments would exceed half of the household’s income. Lower the amount or lengthen the tenure in <button type="button" className="font-medium underline" onClick={() => go(2)}>Loan need</button>.</p>}
            </div>

            {toAck.length > 0 && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
                <p className="text-sm font-semibold text-amber-900">Confirm before submitting</p>
                {toAck.map((t) => (
                  <label key={t} className="mt-2 flex items-start gap-2 text-sm text-amber-900">
                    <input type="checkbox" checked={!!acks[t]} onChange={(e) => setAcks((a) => ({ ...a, [t]: e.target.checked }))} className="mt-0.5 size-4 accent-brand-600" />
                    I have checked: {t}
                  </label>
                ))}
              </div>
            )}

            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 rounded-xl bg-canvas p-3 text-sm">
              <dt className="text-ink-500">Applicant</dt><dd>{lead.name} · born {d.dateOfBirth || '—'} · {d.occupation}</dd>
              <dt className="text-ink-500">Household</dt><dd>{formatINR(income)}/month income · {formatINR(existing)}/month existing repayments</dd>
              <dt className="text-ink-500">Group</dt><dd>{groups.find((g) => g.id === groupId)?.name ?? '—'}</dd>
              <dt className="text-ink-500">Loan</dt><dd>{formatINR(amount)} · {d.product} · {d.tenure} months, {d.frequency.toLowerCase()} · {d.purpose || '—'}</dd>
              <dt className="text-ink-500">KYC seen</dt><dd>{d.idProof || '—'} / {d.addressProof || '—'}</dd>
            </dl>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field id={fid('verifyDate')} label="Home verification visit" error={errors.verifyDate} hint="Added to your tasks.">
                <input id={fid('verifyDate')} type="date" min={today()} value={d.verifyDate} onChange={(e) => set('verifyDate', e.target.value)} className={inputCls} {...errAttrs(fid('verifyDate'), errors.verifyDate, 'h')} />
              </Field>
              <Field id={fid('verifyTime')} label="Time">
                <input id={fid('verifyTime')} type="time" value={d.verifyTime} onChange={(e) => set('verifyTime', e.target.value)} className={inputCls} />
              </Field>
            </div>
          </div>
        )}

        <div className="mt-6 flex flex-wrap items-center gap-2 border-t border-line pt-4">
          {step > 0 && (
            <Button variant="secondary" onClick={() => go(step - 1)}>
              <ArrowLeft className="size-4" aria-hidden /> Back
            </Button>
          )}
          {step < STEPS.length - 1 ? (
            <Button onClick={() => go(step + 1)} className="ml-auto">
              Next: {STEPS[step + 1]} <ArrowRight className="size-4" aria-hidden />
            </Button>
          ) : (
            <Button onClick={submit} disabled={blocked.length > 0 || !allAcked} className="ml-auto">
              <ClipboardList className="size-4" aria-hidden /> Submit application
            </Button>
          )}
        </div>
        {step === STEPS.length - 1 && (blocked.length > 0 || !allAcked) && (
          <p className="mt-2 text-right text-xs text-ink-500">{blocked.length > 0 ? 'Fix the failing check to submit.' : 'Tick each point above to submit.'}</p>
        )}
      </Card>
      <p className="text-xs text-ink-500">Prototype: the application is saved on this device. Branch approval and disbursement are outside MITHRA.</p>
    </div>
  )
}
