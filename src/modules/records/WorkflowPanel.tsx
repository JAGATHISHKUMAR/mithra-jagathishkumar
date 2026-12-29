import { ArrowRight, Check, GitBranch, Loader2, Lock, Smartphone, X } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { fieldOf, type Snapshot } from '../../../shared/metadata.ts'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { Dialog } from '../../components/ui/Dialog'
import { SectionHeader } from '../../components/ui/SectionHeader'
import { useToast } from '../../components/ui/useToast'
import { PlatformApiError, papi, type Approval, type RecordWorkflow, type StoredRecord, type TransitionOption } from '../../services/platform/api'
import { ApprovalStatus, ApprovalTimeline, DecideDialog, DueBadge } from '../approvals/ApprovalParts'
import { inputCls } from '../sourcing/formStyles'
import { FieldInput } from './FieldInput'
import { PlatformErrorNotice } from './PlatformNotice'

const CATEGORY_CLS: Record<string, string> = {
  open: 'bg-brand-50 text-brand-700',
  in_progress: 'bg-blue-50 text-blue-800',
  closed: 'bg-green-50 text-green-700',
}

/**
 * The record's workflow (Bible Ch.11): its state, the actions the signed-in person can take, and any approval
 * request with its steps and decisions. `onChanged` reloads the record after an action.
 */
export function WorkflowPanel({ snap, object, record, onChanged, onLoaded }: { snap: Snapshot; object: string; record: StoredRecord; onChanged: () => void; onLoaded?: (w: RecordWorkflow) => void }) {
  const [wf, setWf] = useState<RecordWorkflow | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [attempt, setAttempt] = useState(0)
  const [open, setOpen] = useState<TransitionOption | null>(null)
  const [decide, setDecide] = useState<'approve' | 'reject' | null>(null)
  const toast = useToast()

  useEffect(() => {
    if (wf) onLoaded?.(wf)
  }, [wf, onLoaded])

  useEffect(() => {
    const ctrl = new AbortController()
    papi<RecordWorkflow>(`/data/${object}/${record.id}/workflow`, { signal: ctrl.signal }).then(
      (w) => {
        setWf(w)
        setError(null)
      },
      (e) => !ctrl.signal.aborted && setError(e),
    )
    return () => ctrl.abort()
  }, [object, record.id, record.system_version, attempt, snap.seq])

  if (error) return <Card className="p-4"><SectionHeader title="Workflow" /><PlatformErrorNotice error={error} onRetry={() => setAttempt((a) => a + 1)} /></Card>
  if (!wf) return <Card className="p-4"><SectionHeader title="Workflow" /><p className="text-sm text-ink-500">Loading…</p></Card>

  const pending = wf.pending
  const available = wf.transitions.filter((t) => t.available)
  const blocked = wf.transitions.filter((t) => !t.available)
  const past = wf.approvals.filter((a) => a.status !== 'pending')

  const decided = (a: Approval) => {
    setDecide(null)
    toast.show(a.status === 'approved' ? 'Approved. The record has moved on.' : a.status === 'rejected' ? 'Rejected. The submitter will see your reason.' : 'Approved. It now waits for the next step.')
    onChanged()
  }

  return (
    <Card className="p-4">
      <SectionHeader title={wf.workflow.label} subtitle="Workflow" />
      <p className="mb-3 flex flex-wrap items-center gap-2 text-sm">
        <span className="text-ink-500">Status</span>
        <span className={`rounded-full px-2.5 py-0.5 text-sm font-medium ${CATEGORY_CLS[wf.state.category ?? 'open']}`}>{wf.state.label}</span>
      </p>
      {!wf.state.known && (
        <p role="status" className="mb-3 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-sm text-amber-900">
          “{wf.state.value}” is not a state of this workflow, so no action is offered. An org admin can edit the record to set a state.
        </p>
      )}

      {pending && (
        <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50/40 p-3">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <Lock className="size-4 text-amber-700" aria-hidden />
            <p className="text-sm font-semibold">Waiting for approval</p>
            <DueBadge approval={pending} />
          </div>
          <p className="mb-3 text-sm text-ink-700">The record is locked until the request is decided or withdrawn.</p>
          <ApprovalTimeline approval={pending} />
          {pending.can_decide ? (
            <div className="mt-3 flex flex-wrap gap-2">
              <Button onClick={() => setDecide('approve')}><Check className="size-4" aria-hidden /> Approve</Button>
              <Button variant="secondary" onClick={() => setDecide('reject')}><X className="size-4" aria-hidden /> Reject</Button>
            </div>
          ) : (
            pending.cannot_decide_reason && <p className="mt-3 text-xs text-ink-500">{pending.cannot_decide_reason}</p>
          )}
          <DecideDialog approval={pending} decision={decide} onClose={() => setDecide(null)} onDone={decided} />
        </div>
      )}

      {record.deleted_at ? (
        <p className="text-sm text-ink-500">Restore the record to use its actions.</p>
      ) : (
        <>
          {available.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {available.map((t, i) => (
                <Button key={t.api_name} variant={i === 0 && !pending ? 'primary' : 'secondary'} onClick={() => setOpen(t)}>
                  {t.label} <ArrowRight className="size-4" aria-hidden />
                </Button>
              ))}
            </div>
          )}
          {blocked.length > 0 && (
            <ul className="mt-2 space-y-1 text-xs text-ink-500">
              {blocked.map((t) => <li key={t.api_name}><span className="font-medium text-ink-700">{t.label}:</span> {t.reason}</li>)}
            </ul>
          )}
          {!available.length && !blocked.length && wf.state.known && !pending && <p className="text-sm text-ink-500">No further actions: this record is {wf.state.label.toLowerCase()}.</p>}
        </>
      )}

      {past.length > 0 && (
        <details className="mt-4 border-t border-line pt-3">
          <summary className="cursor-pointer text-sm font-medium text-brand-700">Earlier requests ({past.length})</summary>
          <ul className="mt-3 space-y-4">
            {past.map((a) => (
              <li key={a.id}>
                <p className="mb-1.5 flex items-center gap-2 text-sm"><GitBranch className="size-4 text-ink-300" aria-hidden /> <span className="font-medium">{a.transition_label}</span> <ApprovalStatus status={a.status} /></p>
                <ApprovalTimeline approval={a} />
              </li>
            ))}
          </ul>
        </details>
      )}

      {open && (
        <TransitionDialog
          snap={snap}
          object={object}
          record={record}
          wf={wf}
          transition={open}
          onClose={() => setOpen(null)}
          onDone={(w) => {
            setOpen(null)
            setWf(w)
            toast.show(w.pending && !pending ? `Submitted. It now waits for ${w.pending.steps[0].label.toLowerCase()}.` : `Done. The record is now ${w.state.label.toLowerCase()}.`)
            onChanged()
          }}
        />
      )}
    </Card>
  )
}

export function TransitionDialog({ snap, object, record, wf, transition: t, onClose, onDone }: {
  snap: Snapshot
  object: string
  record: StoredRecord
  wf: RecordWorkflow
  transition: TransitionOption
  onClose: () => void
  onDone: (w: RecordWorkflow) => void
}) {
  const [values, setValues] = useState<Record<string, unknown>>(() => Object.fromEntries(t.required_fields.map((f) => [f.api_name, record.data[f.api_name] ?? ''])))
  const [comment, setComment] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const id = useId()
  const check = t.code_check ?? null
  const [code, setCode] = useState('')
  const [codeSent, setCodeSent] = useState(false)
  // No code can be sent: whoever may go on without one starts there.
  const [without, setWithout] = useState(!!check?.problem)
  const commentNeeded = t.comment_required || (!!check && without)

  const submit = async () => {
    const errs: Record<string, string> = {}
    for (const f of t.required_fields) if (String(values[f.api_name] ?? '').trim() === '') errs[f.api_name] = `${f.label} is needed for this step.`
    if (commentNeeded && !comment.trim()) errs._comment = check && without ? 'Say why there is no code from the customer.' : 'Add a comment.'
    if (check && !without && !/^\d{6}$/.test(code)) errs._code = codeSent ? 'Enter the 6 digits the customer received.' : 'Send the code first, then ask the customer to read it out.'
    setFieldErrors(errs)
    if (Object.keys(errs).length) return
    setBusy(true)
    setError(null)
    try {
      const r = await papi<{ workflow: RecordWorkflow }>(`/data/${object}/${record.id}/transitions/${t.api_name}`, {
        body: { values: t.required_fields.length ? values : undefined, comment: comment.trim() || undefined, expected_version: wf.record_version, ...(check ? (without ? { without_code: true } : { code }) : {}) },
      })
      onDone(r.workflow)
    } catch (e) {
      const at = e instanceof PlatformApiError ? Object.fromEntries(e.issues.filter((i) => i.path).map((i) => [i.path!, i.message])) : {}
      setFieldErrors(at)
      // A wrong code is said once, next to the code.
      setError(at._code ? null : e)
    } finally {
      setBusy(false)
    }
  }

  const description = t.approval
    ? `It goes to “${t.to.label}” once approved. Until then it waits, locked.`
    : t.withdraws
      ? `The waiting approval request is withdrawn, and the record becomes “${t.to.label}”.`
      : `The record becomes “${t.to.label}”.`

  return (
    <Dialog
      open
      onClose={onClose}
      title={`${t.label}?`}
      description={description}
      footer={
        <>
          {/* Never two buttons called "Cancel" when the action itself is a cancel. */}
          <Button variant="secondary" onClick={onClose}>{/^cancel/i.test(t.label) ? 'Keep it' : 'Cancel'}</Button>
          <Button onClick={() => void submit()} disabled={busy}>
            {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <ArrowRight className="size-4" aria-hidden />} {t.label}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {t.approval && (
          <div>
            <p className="mb-1.5 text-sm font-medium">Who approves</p>
            <ol className="space-y-1 text-sm">
              {t.approval.steps.map((s, i) => (
                <li key={i} className="flex gap-2">
                  <span className="grid size-5 shrink-0 place-items-center rounded-full bg-brand-50 text-xs font-semibold text-brand-700">{i + 1}</span>
                  <span>{s.label} <span className="text-ink-500">· {s.role_labels.join(' or ')}{s.sla_hours ? ` · within ${s.sla_hours} h` : ''}</span></span>
                </li>
              ))}
            </ol>
          </div>
        )}
        {t.required_fields.map((rf) => {
          const f = fieldOf(snap, object, rf.api_name)
          if (!f) return null
          const fid = `${id}-${rf.api_name}`
          const err = fieldErrors[rf.api_name]
          return (
            <div key={rf.api_name}>
              <label htmlFor={fid} className="text-sm font-medium">{f.label} <span className="text-status-overdue">(required)</span></label>
              {f.help_text && <p className="text-xs text-ink-500">{f.help_text}</p>}
              <FieldInput
                field={f}
                id={fid}
                value={values[rf.api_name]}
                onChange={(v) => {
                  setValues((x) => ({ ...x, [rf.api_name]: v }))
                  setFieldErrors(({ [rf.api_name]: _drop, ...rest }) => rest)
                }}
                invalid={!!err}
                describedBy={err ? `${fid}-err` : undefined}
                required
              />
              {err && <p id={`${fid}-err`} className="mt-1 text-sm text-status-overdue">{err}</p>}
            </div>
          )
        })}
        {check && (
          <CustomerCode
            path={`/data/${object}/${record.id}/transitions/${t.api_name}/code`}
            check={check}
            action={t.label}
            id={`${id}-code`}
            code={code}
            onCode={(v) => {
              setCode(v)
              setFieldErrors(({ _code: _drop, ...rest }) => rest)
            }}
            onSent={() => setCodeSent(true)}
            without={without}
            onWithout={(v) => {
              setWithout(v)
              setFieldErrors(({ _code: _a, _comment: _b, ...rest }) => rest)
            }}
            error={fieldErrors._code}
          />
        )}
        <div>
          <label htmlFor={`${id}-c`} className="text-sm font-medium">
            {check && without ? 'Why there is no code' : 'Comment'} {commentNeeded ? <span className="text-status-overdue">(required)</span> : <span className="font-normal text-ink-500">(optional)</span>}
          </label>
          <textarea
            id={`${id}-c`}
            rows={2}
            maxLength={1000}
            value={comment}
            onChange={(e) => {
              setComment(e.target.value)
              setFieldErrors(({ _comment: _drop, ...rest }) => rest)
            }}
            aria-invalid={!!fieldErrors._comment || undefined}
            className={inputCls}
          />
          {fieldErrors._comment && <p className="mt-1 text-sm text-status-overdue">{fieldErrors._comment}</p>}
        </div>
        {error ? <PlatformErrorNotice error={error} /> : null}
      </div>
    </Dialog>
  )
}

type SentCode = { phone: string; resend_after_s: number; test_delivery: boolean }

/** The customer confirms the step: a code goes to the mobile number on their record, and they read it out. */
function CustomerCode({ path, check, action, id, code, onCode, onSent, without, onWithout, error }: {
  path: string
  check: NonNullable<TransitionOption['code_check']>
  action: string
  id: string
  code: string
  onCode: (v: string) => void
  onSent: () => void
  without: boolean
  onWithout: (v: boolean) => void
  error?: string
}) {
  const [sent, setSent] = useState<SentCode | null>(null)
  const [wait, setWait] = useState(0)
  const [sending, setSending] = useState(false)
  const [failed, setFailed] = useState<unknown>(null)

  useEffect(() => {
    if (wait <= 0) return
    const timer = window.setTimeout(() => setWait(wait - 1), 1000)
    return () => window.clearTimeout(timer)
  }, [wait])

  const send = async () => {
    setSending(true)
    setFailed(null)
    try {
      const r = await papi<SentCode>(path, { method: 'POST' })
      setSent(r)
      setWait(r.resend_after_s)
      onCode('')
      onSent()
    } catch (e) {
      setFailed(e)
    } finally {
      setSending(false)
    }
  }

  return (
    <fieldset className="rounded-xl border border-line p-3">
      <legend className="flex items-center gap-1.5 px-1 text-sm font-medium"><Smartphone className="size-4 text-brand-700" aria-hidden /> Customer’s code</legend>
      {check.problem && <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-sm text-amber-900">{check.problem}</p>}
      {without ? (
        <p className="mt-1 text-sm text-ink-700">
          You can go on without the customer’s code. Say why below: it is kept in the history.
          {!check.problem && <button type="button" onClick={() => onWithout(false)} className="ml-1.5 font-medium text-brand-700 hover:underline">Use a code instead</button>}
        </p>
      ) : (
        <>
          <p className="text-sm text-ink-700">
            {sent ? <>A code was sent to <span className="font-medium">{sent.phone}</span>. Ask the customer to read it out. It works for 10 minutes.</> : <>We send a 6-digit code to the customer’s mobile, <span className="font-medium">{check.phone}</span>. They read it out if they agree the work is done.</>}
          </p>
          {sent?.test_delivery && <p className="mt-1 text-xs text-amber-800">Test delivery: no SMS was sent. The code is in the server window.</p>}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {sent && (
              <>
                <label htmlFor={id} className="sr-only">6-digit code from the customer</label>
                <input
                  id={id}
                  value={code}
                  onChange={(e) => onCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="6 digits"
                  aria-invalid={!!error || undefined}
                  aria-describedby={error ? `${id}-err` : undefined}
                  className={`${inputCls} !w-32 text-center text-lg tracking-[0.2em]`}
                />
              </>
            )}
            <Button type="button" variant="secondary" onClick={() => void send()} disabled={sending || wait > 0}>
              {sending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              {!sent ? 'Send code' : wait > 0 ? `Send again in ${wait} s` : 'Send again'}
            </Button>
          </div>
          {error && <p id={`${id}-err`} role="alert" className="mt-1 text-sm text-status-overdue">{error}</p>}
          {failed ? <div className="mt-2"><PlatformErrorNotice error={failed} /></div> : null}
          {check.can_waive && <button type="button" onClick={() => onWithout(true)} className="mt-2 text-sm font-medium text-brand-700 hover:underline">{action} without a code</button>}
        </>
      )}
    </fieldset>
  )
}
