import { AlertTriangle, CheckCircle2, ChevronDown, Info } from 'lucide-react'
import { useId, useState, type ReactNode, type RefObject } from 'react'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { useToast } from '../../components/ui/useToast'
import { CURRENT_OFFICER_ID, dataSource } from '../../data/demo'
import { getCustomer, isOpen, todaysTasks } from '../../data/selectors'
import { OUTCOMES, PAYMENT_STATUSES, reviewIssues, summarise, type CustomerOption, type Extraction, type VisitReportDraft } from '../../services/ai/visitReport'
import type { PaymentMode, PaymentStatus, Task, VisitOutcome, VisitRecord } from '../../types'
import { formatDay, isoDay, today } from '../../utils/date'
import { formatINR } from '../../utils/format'
import { useAuth } from '../../services/auth/authContext'
import { useTasks } from '../tasks/useTasks'

type TaskChoice = 'complete' | 'reschedule' | 'none'
type Field = keyof VisitReportDraft

const input = 'mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2 text-base aria-invalid:border-status-overdue aria-invalid:ring-1 aria-invalid:ring-status-overdue'

export function ReportReview({
  extraction,
  transcript,
  manual,
  customers,
  headingRef,
  onCancel,
  onSaved,
}: {
  extraction: Extraction
  transcript: string
  manual: boolean
  customers: CustomerOption[]
  headingRef: RefObject<HTMLHeadingElement | null>
  onCancel: () => void
  onSaved: () => void
}) {
  const { tasks, addVisit, removeVisit, addTask, removeTask, setStatus, reschedule, restore } = useTasks()
  const { role } = useAuth()
  const toast = useToast()
  const uid = useId()
  const day = today()
  const [draft, setDraft] = useState<VisitReportDraft>(extraction.draft)
  const [showErrors, setShowErrors] = useState(false)
  const [taskChoice, setTaskChoice] = useState<TaskChoice | null>(null)
  const [followUpChoice, setFollowUpChoice] = useState<boolean | null>(null)
  const [mode, setMode] = useState<PaymentMode | null>(() => (manual ? null : (extraction.paymentMode ?? spokenMode(transcript))))

  const set = <K extends Field>(k: K, v: VisitReportDraft[K]) => setDraft((d) => ({ ...d, [k]: v }))
  const fieldId = (f: Field) => `${uid}-${f}`
  const extracted = (f: Field) => !manual && extraction.draft[f] != null

  const issues = reviewIssues(draft, day)
  const errorFor = (f: Field) => (showErrors ? issues.find((i) => i.field === f && i.blocking)?.message : undefined)
  // How the money was paid: the visit record needs it for every collection.
  const collecting = (draft.outcome === 'Paid' || draft.outcome === 'Partially paid') && (draft.amountCollected ?? 0) > 0
  const modeMissing = collecting && !mode
  const modeError = showErrors && modeMissing ? 'Choose how the customer paid.' : undefined
  const warnings = issues.filter((i) => !i.blocking)
  const blocking = issues.filter((i) => i.blocking)

  // Today's open task for this customer, if any: the visit usually closes it.
  const task: Task | undefined = draft.customerId
    ? todaysTasks(CURRENT_OFFICER_ID, tasks, day).find((t) => t.customerId === draft.customerId && isOpen(t))
    : undefined
  const autoChoice: TaskChoice = draft.outcome === 'Not available' && draft.followUpDate ? 'reschedule' : 'complete'
  const chosen = taskChoice === 'reschedule' && !draft.followUpDate ? null : taskChoice
  const effectiveTask: TaskChoice = task ? (chosen ?? autoChoice) : 'none'
  const canFollowUp = Boolean(draft.followUpDate) && effectiveTask !== 'reschedule'
  const createFollowUp = canFollowUp && (followUpChoice ?? true)

  const save = () => {
    if (blocking.length || modeMissing) {
      setShowErrors(true)
      document.getElementById(blocking.length ? fieldId(blocking[0].field) : `${uid}-mode`)?.focus()
      return
    }
    const customer = getCustomer(draft.customerId!)!
    const stamp = Date.now().toString(36)
    const visit: VisitRecord = {
      id: `VIS-L-${stamp}`,
      customerId: customer.id,
      officerId: CURRENT_OFFICER_ID,
      date: day,
      outcome: draft.outcome as VisitOutcome,
      amountCollected: draft.amountCollected ?? 0,
      remarks: draft.remarks ?? '',
      synthetic: false,
      paymentStatus: draft.paymentStatus ?? undefined,
      paymentMode: collecting ? (mode ?? undefined) : undefined,
      promiseToPay: draft.promiseToPay?.date ? { date: draft.promiseToPay.date, amount: draft.promiseToPay.amount } : undefined,
      customerFeedback: draft.customerFeedback ?? undefined,
      followUpDate: draft.followUpDate ?? undefined,
      extractedBy: manual ? 'manual' : extraction.source,
    }
    addVisit(visit)
    const done: string[] = []

    const before = task
    if (task && effectiveTask === 'complete') {
      setStatus(task.id, 'completed')
      done.push('task completed')
    } else if (task && effectiveTask === 'reschedule' && draft.followUpDate) {
      reschedule(task.id, { dueDate: draft.followUpDate, dueTime: task.dueTime, reason: 'customer not available' })
      done.push(`task moved to ${formatDay(draft.followUpDate)}`)
    }

    let followUp: Task | undefined
    if (createFollowUp && draft.followUpDate) {
      const ptp = draft.promiseToPay?.date === draft.followUpDate
      followUp = {
        id: `T-L-${stamp}`,
        type: ptp ? 'ptp-follow-up' : 'follow-up',
        status: 'pending',
        officerId: CURRENT_OFFICER_ID,
        customerId: customer.id,
        dueDate: draft.followUpDate,
        dueTime: task?.dueTime ?? '10:00',
        title: `${ptp ? 'Promise-to-pay follow-up' : 'Follow-up visit'} – ${customer.name}`,
        notes: ptp && draft.promiseToPay?.amount != null ? `Promised ${formatINR(draft.promiseToPay.amount)}` : undefined,
        synthetic: true,
      }
      addTask(followUp)
      done.push(`follow-up added for ${formatDay(draft.followUpDate)}`)
    }

    // A field officer cannot take back a saved cash record (the server keeps it), so no Undo is offered for one.
    const keptAsCash = role === 'field_officer' && dataSource === 'platform' && visit.amountCollected > 0 && !!visit.paymentMode
    const undo = () => {
      removeVisit(visit.id)
      if (before) restore(before)
      if (followUp) removeTask(followUp.id)
    }
    toast.show(`Visit report saved for ${customer.name}${done.length ? `; ${done.join(', ')}` : ''}.`, keptAsCash ? undefined : undo)
    onSaved()
  }

  return (
    <Card className="space-y-5 p-4 sm:p-5">
      <div>
        <h2 ref={headingRef} tabIndex={-1} className="text-lg font-semibold outline-none">Check the report</h2>
        <p className="text-sm text-ink-500">
          {manual
            ? 'Fill in the fields. Nothing is saved until you confirm.'
            : extraction.source === 'ai'
              ? `Fields suggested by AI (${extraction.model}). Check each one: nothing is saved until you confirm.`
              : 'Fields suggested by rule-based extraction. Check each one: nothing is saved until you confirm.'}
        </p>
        {extraction.notice && !manual && (
          <p className="mt-2 flex items-start gap-2 rounded-lg bg-canvas p-2.5 text-xs text-ink-700">
            <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden /> {extraction.notice}
          </p>
        )}
      </div>

      {transcript && (
        <details className="group rounded-lg bg-canvas p-3 text-sm">
          <summary className="flex cursor-pointer list-none items-center gap-1 font-medium text-ink-700">
            <ChevronDown className="size-4 transition-transform group-open:rotate-180" aria-hidden /> Original report
          </summary>
          <p className="mt-2 whitespace-pre-wrap text-ink-700">{transcript}</p>
        </details>
      )}

      {showErrors && (blocking.length > 0 || modeError) && (
        <div role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">
          <p className="font-medium">The report is incomplete:</p>
          <ul className="mt-1 list-disc pl-5">
            {blocking.map((i) => <li key={i.field + i.message}>{i.message}</li>)}
            {modeError && <li>{modeError}</li>}
          </ul>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <FieldBox label="Customer" id={fieldId('customerId')} error={errorFor('customerId')} tag={tag(extracted('customerId'), manual)}>
          <select id={fieldId('customerId')} value={draft.customerId ?? ''} onChange={(e) => set('customerId', e.target.value || null)} aria-invalid={!!errorFor('customerId')} aria-describedby={describe(fieldId('customerId'), errorFor('customerId'))} className={input}>
            <option value="">Choose…</option>
            {customers.map((c) => <option key={c.id} value={c.id}>{c.name} · {c.locality}</option>)}
          </select>
        </FieldBox>

        <FieldBox label="Visit outcome" id={fieldId('outcome')} error={errorFor('outcome')} tag={tag(extracted('outcome'), manual)}>
          <select id={fieldId('outcome')} value={draft.outcome ?? ''} onChange={(e) => set('outcome', (e.target.value || null) as VisitOutcome | null)} aria-invalid={!!errorFor('outcome')} aria-describedby={describe(fieldId('outcome'), errorFor('outcome'))} className={input}>
            <option value="">Choose…</option>
            {OUTCOMES.map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
        </FieldBox>

        <FieldBox label="Payment status" id={fieldId('paymentStatus')} tag={tag(extracted('paymentStatus'), manual)}>
          <select id={fieldId('paymentStatus')} value={draft.paymentStatus ?? ''} onChange={(e) => set('paymentStatus', (e.target.value || null) as PaymentStatus | null)} className={input}>
            <option value="">Choose…</option>
            {PAYMENT_STATUSES.map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
        </FieldBox>

        <FieldBox label="Amount collected (₹)" id={fieldId('amountCollected')} error={errorFor('amountCollected')} tag={tag(extracted('amountCollected'), manual)}>
          <input id={fieldId('amountCollected')} type="number" inputMode="numeric" min={0} step={1} value={draft.amountCollected ?? ''} onChange={(e) => set('amountCollected', numberOrNull(e.target.value))} aria-invalid={!!errorFor('amountCollected')} aria-describedby={describe(fieldId('amountCollected'), errorFor('amountCollected'))} className={input} />
        </FieldBox>

        {collecting && (
          <div>
            <label htmlFor={`${uid}-mode`} className="text-sm font-medium text-ink-900">Paid by</label>
            <select id={`${uid}-mode`} value={mode ?? ''} onChange={(e) => setMode((e.target.value || null) as PaymentMode | null)} aria-invalid={!!modeError} aria-describedby={modeError ? `${uid}-mode-err` : undefined} className={input}>
              <option value="">Choose…</option>
              <option value="Cash">Cash</option>
              <option value="UPI">UPI</option>
            </select>
            {modeError && <p id={`${uid}-mode-err`} className="mt-1 text-sm text-red-700">{modeError}</p>}
          </div>
        )}

        <fieldset className="sm:col-span-2">
          <legend className="flex items-center gap-2 text-sm font-medium text-ink-900">Promise to pay {tag(extracted('promiseToPay'), manual)}</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm text-ink-700">
              Date
              <input id={fieldId('promiseToPay')} type="date" min={isoDay(1)} value={draft.promiseToPay?.date ?? ''} onChange={(e) => set('promiseToPay', ptp(draft, { date: e.target.value || null }))} aria-invalid={!!errorFor('promiseToPay')} aria-describedby={describe(fieldId('promiseToPay'), errorFor('promiseToPay'))} className={input} />
            </label>
            <label className="block text-sm text-ink-700">
              Amount (₹)
              <input type="number" inputMode="numeric" min={0} step={1} value={draft.promiseToPay?.amount ?? ''} onChange={(e) => set('promiseToPay', ptp(draft, { amount: numberOrNull(e.target.value) }))} className={input} />
            </label>
          </div>
          {errorFor('promiseToPay') && <p id={`${fieldId('promiseToPay')}-err`} className="mt-1 text-sm text-red-700">{errorFor('promiseToPay')}</p>}
        </fieldset>

        <FieldBox label="Follow-up date" id={fieldId('followUpDate')} error={errorFor('followUpDate')} tag={tag(extracted('followUpDate'), manual)}>
          <input id={fieldId('followUpDate')} type="date" min={day} value={draft.followUpDate ?? ''} onChange={(e) => set('followUpDate', e.target.value || null)} aria-invalid={!!errorFor('followUpDate')} aria-describedby={describe(fieldId('followUpDate'), errorFor('followUpDate'))} className={input} />
        </FieldBox>

        <div className="hidden sm:block" />

        <FieldBox label="Customer feedback" id={fieldId('customerFeedback')} tag={tag(extracted('customerFeedback'), manual)} wide>
          <textarea id={fieldId('customerFeedback')} rows={2} value={draft.customerFeedback ?? ''} onChange={(e) => set('customerFeedback', e.target.value || null)} className={input} />
        </FieldBox>

        <FieldBox label="Remarks" id={fieldId('remarks')} tag={tag(extracted('remarks'), manual)} wide>
          <textarea id={fieldId('remarks')} rows={5} value={draft.remarks ?? ''} onChange={(e) => set('remarks', e.target.value || null)} className={input} />
        </FieldBox>
      </div>

      {warnings.length > 0 && (
        <div className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
          <p className="flex items-center gap-1.5 font-medium"><AlertTriangle className="size-4" aria-hidden /> Check before saving</p>
          <ul className="mt-1 list-disc pl-5">{warnings.map((w) => <li key={w.field + w.message}>{w.message}</li>)}</ul>
        </div>
      )}

      <section aria-label="Summary" className="rounded-lg border border-line p-3">
        <p className="text-xs font-medium uppercase tracking-wide text-ink-500">Summary · generated from the fields above</p>
        <p className="mt-1 text-sm text-ink-900">{summarise(draft)}</p>
      </section>

      {(task || canFollowUp) && (
        <fieldset className="space-y-2 rounded-lg bg-canvas p-3 text-sm">
          <legend className="sr-only">Task updates</legend>
          {task && (
            <div className="space-y-1">
              <p className="font-medium text-ink-900">Today’s task: {task.title}</p>
              <TaskRadio name={`${uid}-task`} value="complete" current={effectiveTask} onPick={setTaskChoice}>Mark it completed</TaskRadio>
              <TaskRadio name={`${uid}-task`} value="reschedule" current={effectiveTask} onPick={setTaskChoice} disabled={!draft.followUpDate}>
                Move it to the follow-up date{draft.followUpDate ? ` (${formatDay(draft.followUpDate)})` : ' (set a follow-up date first)'}
              </TaskRadio>
              <TaskRadio name={`${uid}-task`} value="none" current={effectiveTask} onPick={setTaskChoice}>Leave it as it is</TaskRadio>
            </div>
          )}
          {canFollowUp && (
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={createFollowUp} onChange={(e) => setFollowUpChoice(e.target.checked)} className="size-4 accent-brand-600" />
              Add a follow-up task on {formatDay(draft.followUpDate!)}
            </label>
          )}
        </fieldset>
      )}

      <div className="flex flex-wrap gap-2">
        <Button onClick={save}><CheckCircle2 className="size-4" aria-hidden /> Confirm and save</Button>
        <Button variant="secondary" onClick={onCancel}>Back to the report</Button>
      </div>
      <p className="text-xs text-ink-500">
        {dataSource === 'platform' ? 'Saved to MITHRA as a collection visit record, with any task changes.' : 'Saved on this device for today only, like task changes, because the platform server is not in use.'}
      </p>
    </Card>
  )
}

/** How the customer paid, when the report says so and names only one way. */
function spokenMode(text: string): PaymentMode | null {
  const upi = /\bupi\b|\bg(?:oogle)? ?pay\b|\bphone ?pe\b|\bpaytm\b|\bonline\b/i.test(text)
  const cash = /\bcash\b/i.test(text)
  return upi === cash ? null : upi ? 'UPI' : 'Cash'
}

const numberOrNull = (v: string) => (v === '' ? null : Math.max(0, Math.round(Number(v))) || 0)

function ptp(d: VisitReportDraft, patch: Partial<NonNullable<VisitReportDraft['promiseToPay']>>): VisitReportDraft['promiseToPay'] {
  const next = { date: d.promiseToPay?.date ?? null, amount: d.promiseToPay?.amount ?? null, ...patch }
  return next.date || next.amount != null ? next : null
}

const describe = (id: string, error?: string) => (error ? `${id}-err` : undefined)

function tag(fromReport: boolean, manual: boolean) {
  if (manual) return null
  return fromReport ? (
    <span className="rounded bg-brand-50 px-1.5 py-0.5 text-[11px] font-medium text-brand-700">From report</span>
  ) : (
    <span className="rounded bg-canvas px-1.5 py-0.5 text-[11px] font-medium text-ink-500">Not mentioned</span>
  )
}

function FieldBox({ label, id, error, tag, wide, children }: { label: string; id: string; error?: string; tag: ReactNode; wide?: boolean; children: ReactNode }) {
  return (
    <div className={wide ? 'sm:col-span-2' : ''}>
      <label htmlFor={id} className="flex items-center gap-2 text-sm font-medium text-ink-900">{label} {tag}</label>
      {children}
      {error && <p id={`${id}-err`} className="mt-1 text-sm text-red-700">{error}</p>}
    </div>
  )
}

function TaskRadio({ name, value, current, onPick, disabled, children }: { name: string; value: TaskChoice; current: TaskChoice; onPick: (v: TaskChoice) => void; disabled?: boolean; children: ReactNode }) {
  return (
    <label className={`flex items-center gap-2 ${disabled ? 'text-ink-300' : ''}`}>
      <input type="radio" name={name} value={value} checked={current === value} disabled={disabled} onChange={() => onPick(value)} className="size-4 accent-brand-600" />
      {children}
    </label>
  )
}
