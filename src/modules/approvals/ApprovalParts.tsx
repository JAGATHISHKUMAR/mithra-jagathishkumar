import { Check, CircleDashed, Clock, Loader2, Undo2, X } from 'lucide-react'
import { useId, useState } from 'react'
import { Button } from '../../components/ui/Button'
import { Dialog } from '../../components/ui/Dialog'
import { papi, type Approval } from '../../services/platform/api'
import { formatDateTime } from '../records/formatText'
import { PlatformErrorNotice } from '../records/PlatformNotice'
import { inputCls } from '../sourcing/formStyles'

/** "in 5 h", "2 h overdue": the time left on the current approval step. */
function dueText(a: Pick<Approval, 'due_at' | 'overdue'>): string | null {
  if (!a.due_at) return null
  const ms = Date.parse(a.due_at) - Date.now()
  const h = Math.abs(ms) / 3_600_000
  const span = h < 1 ? `${Math.max(1, Math.round(h * 60))} min` : h < 48 ? `${Math.round(h)} h` : `${Math.round(h / 24)} days`
  return ms < 0 ? `${span} overdue` : `due in ${span}`
}

export function DueBadge({ approval }: { approval: Approval }) {
  const t = dueText(approval)
  if (!t || approval.status !== 'pending') return null
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${approval.overdue ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-800'}`}>
      <Clock className="size-3" aria-hidden /> {t}
    </span>
  )
}

const STATUS: Record<Approval['status'], { label: string; cls: string }> = {
  pending: { label: 'Waiting', cls: 'bg-amber-50 text-amber-800' },
  approved: { label: 'Approved', cls: 'bg-green-50 text-green-700' },
  rejected: { label: 'Rejected', cls: 'bg-red-50 text-red-700' },
  withdrawn: { label: 'Withdrawn', cls: 'border border-line bg-canvas text-ink-700' },
}

export function ApprovalStatus({ status }: { status: Approval['status'] }) {
  return <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS[status].cls}`}>{STATUS[status].label}</span>
}

/** The steps of a request and what each person did, oldest first. */
export function ApprovalTimeline({ approval: a }: { approval: Approval }) {
  const icon = (s: Approval['steps'][number]['state']) =>
    s === 'approved' ? <Check className="size-3.5 text-green-700" aria-hidden /> : s === 'rejected' ? <X className="size-3.5 text-red-700" aria-hidden /> : s === 'current' ? <Clock className="size-3.5 text-amber-700" aria-hidden /> : s === 'withdrawn' ? <Undo2 className="size-3.5 text-ink-500" aria-hidden /> : <CircleDashed className="size-3.5 text-ink-300" aria-hidden />
  const stateText: Record<string, string> = { approved: 'approved', rejected: 'rejected', current: 'waiting', waiting: 'not started', withdrawn: 'withdrawn' }
  const verb: Record<string, string> = { submitted: 'Submitted', approved: 'Approved', rejected: 'Rejected', withdrawn: 'Withdrew', reassigned: 'Handed on' }
  return (
    <div className="space-y-3">
      {a.mode === 'together' && <p className="text-sm text-ink-500">All steps run at once: everyone must approve, and one rejection rejects.</p>}
      <ol className="space-y-1.5" aria-label="Approval steps">
        {a.steps.map((s, i) => (
          <li key={i} className="flex items-start gap-2 text-sm">
            <span className="mt-px grid size-5 shrink-0 place-items-center rounded-full bg-canvas">{icon(s.state)}</span>
            <span className="min-w-0">
              <span className="font-medium">{s.label}</span>{' '}
              <span className="text-ink-500">· {s.assignee ? s.assignee.name : s.role_labels.join(' or ')}{s.sla_hours ? ` · ${s.sla_hours} h` : ''} · {stateText[s.state]}</span>
            </span>
          </li>
        ))}
      </ol>
      <ol className="space-y-2 border-l border-line pl-3" aria-label="Decisions">
        {a.decisions.map((d, i) => (
          <li key={i} className="text-sm">
            <p>
              <span className="font-medium">{verb[d.action] ?? d.action}</span>{' '}
              <span className="text-ink-500">
                {d.action === 'reassigned' ? `to ${d.on_behalf_of_name ?? 'someone'} by ${d.actor_name}` : `by ${d.actor_name}${d.on_behalf_of_name ? ` for ${d.on_behalf_of_name} (away)` : ''}`}
                {a.steps.length > 1 && d.action !== 'submitted' && d.action !== 'withdrawn' && a.steps[d.step_index] ? ` · ${a.steps[d.step_index].label}` : ''} · {formatDateTime(d.at)}
              </span>
            </p>
            {d.comment && <p className="mt-0.5 whitespace-pre-wrap rounded-lg bg-canvas px-2.5 py-1.5 text-ink-700">“{d.comment}”</p>}
          </li>
        ))}
      </ol>
    </div>
  )
}

/** Approve or reject the current step. Rejecting needs a reason. */
export function DecideDialog({ approval, decision, onClose, onDone }: { approval: Approval; decision: 'approve' | 'reject' | null; onClose: () => void; onDone: (a: Approval) => void }) {
  const [comment, setComment] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [missing, setMissing] = useState(false)
  const id = useId()
  const index = approval.my_step ?? approval.step_index
  const step = approval.steps[index]
  const together = approval.mode === 'together'
  const othersOpen = approval.open_steps.filter((i) => i !== index)
  const last = together ? othersOpen.length === 0 : index >= approval.steps.length - 1
  const close = () => {
    setComment('')
    setError(null)
    setMissing(false)
    onClose()
  }
  const submit = async () => {
    if (decision === 'reject' && !comment.trim()) return setMissing(true)
    setBusy(true)
    setError(null)
    try {
      const r = await papi<{ approval: Approval }>(`/approvals/${approval.id}/decide`, { body: { decision, comment: comment.trim() || undefined } })
      setComment('')
      onDone(r.approval)
    } catch (e) {
      setError(e)
    } finally {
      setBusy(false)
    }
  }
  const outcome =
    decision === 'reject'
      ? `The record goes to “${approval.reject_state.label}”, and ${approval.submitted_by.name} sees your reason.`
      : last
        ? `This is the last step: the record becomes “${approval.to_state.label}”.`
        : together
          ? `It still waits for ${othersOpen.map((i) => `“${approval.steps[i].label}”`).join(' and ')}.`
          : `The request moves on to “${approval.steps[index + 1].label}”.`
  return (
    <Dialog
      open={decision !== null}
      onClose={close}
      title={decision === 'reject' ? 'Reject this request?' : 'Approve this step?'}
      description={`${approval.transition_label} · ${step?.label ?? ''}`}
      footer={
        <>
          <Button variant="secondary" onClick={close}>Cancel</Button>
          <Button onClick={() => void submit()} disabled={busy} className={decision === 'reject' ? '!bg-status-overdue hover:!bg-red-700' : ''}>
            {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : decision === 'reject' ? <X className="size-4" aria-hidden /> : <Check className="size-4" aria-hidden />}
            {decision === 'reject' ? 'Reject' : 'Approve'}
          </Button>
        </>
      }
    >
      {approval.on_behalf_of && <p className="mb-2 rounded-lg bg-brand-50 px-2.5 py-1.5 text-sm text-brand-800">You decide this for {approval.on_behalf_of.name}, who is away. The history says so.</p>}
      <p className="mb-3 text-sm text-ink-700">{outcome}</p>
      <label htmlFor={id} className="text-sm font-medium">
        {decision === 'reject' ? 'Reason' : 'Comment'} {decision === 'reject' ? <span className="text-status-overdue">(required)</span> : <span className="font-normal text-ink-500">(optional)</span>}
        {step && <span className="sr-only"> for {step.label}</span>}
      </label>
      <textarea
        id={id}
        rows={3}
        maxLength={1000}
        value={comment}
        onChange={(e) => {
          setComment(e.target.value)
          setMissing(false)
        }}
        aria-invalid={missing || undefined}
        aria-describedby={missing ? `${id}-err` : undefined}
        className={inputCls}
      />
      {missing && <p id={`${id}-err`} className="mt-1 text-sm text-status-overdue">Say why, so {approval.submitted_by.name} knows what to fix.</p>}
      {error ? <div className="mt-3"><PlatformErrorNotice error={error} /></div> : null}
    </Dialog>
  )
}
