import { CalendarOff, Loader2, Send, UserRoundCheck, X } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { Dialog } from '../../components/ui/Dialog'
import { useToast } from '../../components/ui/useToast'
import { papi, type Approval, type Delegation, type LateSummary, type Person } from '../../services/platform/api'
import { formatDate, formatDateTime } from '../records/formatText'
import { PlatformErrorNotice } from '../records/PlatformNotice'
import { inputCls } from '../sourcing/formStyles'

/**
 * Hand an open step to a named person (Kissflow's "reassign"). Only people who can see the record and did not
 * submit it are offered; they are told in their inbox.
 */
export function ReassignDialog({ approval, onClose, onDone }: { approval: Approval; onClose: () => void; onDone: (a: Approval) => void }) {
  const [people, setPeople] = useState<Person[] | null>(null)
  const [to, setTo] = useState('')
  const [step, setStep] = useState(approval.open_steps[0] ?? approval.step_index)
  const [comment, setComment] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [missing, setMissing] = useState(false)
  const id = useId()
  useEffect(() => {
    const ctrl = new AbortController()
    papi<{ people: Person[] }>(`/approvals/people?approval=${approval.id}`, { signal: ctrl.signal }).then((r) => setPeople(r.people), (e) => !ctrl.signal.aborted && setError(e))
    return () => ctrl.abort()
  }, [approval.id])
  const submit = async () => {
    if (!to) return setMissing(true)
    setBusy(true)
    setError(null)
    try {
      const r = await papi<{ approval: Approval }>(`/approvals/${approval.id}/reassign`, { body: { user_id: to, step, comment: comment.trim() || undefined } })
      onDone(r.approval)
    } catch (e) {
      setError(e)
    } finally {
      setBusy(false)
    }
  }
  const current = approval.steps[step]
  return (
    <Dialog
      open
      onClose={onClose}
      title="Hand this step to someone"
      description={`${approval.transition_label} · ${approval.record_name ?? approval.record_id}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={() => void submit()} disabled={busy}>{busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Send className="size-4" aria-hidden />} Hand it on</Button>
        </>
      }
    >
      <div className="space-y-3">
        {approval.open_steps.length > 1 && (
          <div>
            <label htmlFor={`${id}-step`} className="text-sm font-medium">Step</label>
            <select id={`${id}-step`} value={step} onChange={(e) => setStep(Number(e.target.value))} className={inputCls}>
              {approval.open_steps.map((i) => <option key={i} value={i}>{approval.steps[i].label}</option>)}
            </select>
          </div>
        )}
        <p className="text-sm text-ink-700">
          “{current?.label}” now waits for {current?.assignee ? current.assignee.name : current?.role_labels.join(' or ')}. Only the person you choose will decide it.
        </p>
        <div>
          <label htmlFor={`${id}-to`} className="text-sm font-medium">Person</label>
          {!people && !error ? (
            <p role="status" className="flex items-center gap-2 py-2 text-sm text-ink-500"><Loader2 className="size-4 animate-spin" aria-hidden /> Loading people…</p>
          ) : (
            <select id={`${id}-to`} value={to} onChange={(e) => { setTo(e.target.value); setMissing(false) }} aria-invalid={missing || undefined} aria-describedby={missing ? `${id}-err` : `${id}-hint`} className={inputCls}>
              <option value="">Choose…</option>
              {(people ?? []).filter((p) => p.id !== current?.assignee?.id).map((p) => <option key={p.id} value={p.id}>{p.name} · {p.role_label}</option>)}
            </select>
          )}
          {missing ? <p id={`${id}-err`} className="mt-1 text-sm text-status-overdue">Choose who decides it.</p> : <p id={`${id}-hint`} className="mt-1 text-xs text-ink-500">Only people who can see this record, other than the person who submitted it.</p>}
        </div>
        <div>
          <label htmlFor={`${id}-c`} className="text-sm font-medium">Note for them <span className="font-normal text-ink-500">(optional)</span></label>
          <textarea id={`${id}-c`} rows={2} maxLength={1000} value={comment} onChange={(e) => setComment(e.target.value)} className={inputCls} />
        </div>
        {error ? <PlatformErrorNotice error={error} /> : null}
      </div>
    </Dialog>
  )
}

const today = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10)
const STATUS: Record<Delegation['status'], string> = { active: 'Now', planned: 'Planned', ended: 'Ended', cancelled: 'Cancelled' }

/** Out of office: while I am away, someone else decides the approvals I could decide. */
export function AwayCard() {
  const [state, setState] = useState<{ mine: Delegation[]; for_others: Delegation[] } | null>(null)
  const [people, setPeople] = useState<Person[] | null>(null)
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState({ to_user: '', starts_on: today(), ends_on: today(), note: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [attempt, setAttempt] = useState(0)
  const toast = useToast()
  const id = useId()
  useEffect(() => {
    const ctrl = new AbortController()
    papi<{ mine: Delegation[]; for_others: Delegation[] }>('/approvals/away', { signal: ctrl.signal }).then(setState, () => {})
    return () => ctrl.abort()
  }, [attempt])
  useEffect(() => {
    if (!open || people) return
    papi<{ people: Person[] }>('/approvals/people').then((r) => setPeople(r.people), setError)
  }, [open, people])
  const save = async () => {
    setBusy(true)
    setError(null)
    try {
      await papi('/approvals/away', { body: { ...form, note: form.note.trim() || undefined } })
      toast.show('Saved. They are told in their inbox.')
      setOpen(false)
      setAttempt((n) => n + 1)
    } catch (e) {
      setError(e)
    } finally {
      setBusy(false)
    }
  }
  const cancel = async (d: Delegation) => {
    try {
      await papi(`/approvals/away/${d.id}`, { method: 'DELETE' })
      toast.show(`${d.to.name} no longer decides for you.`)
      setAttempt((n) => n + 1)
    } catch (e) {
      setError(e)
    }
  }
  if (!state) return null
  return (
    <Card className="mb-4 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 font-semibold"><CalendarOff className="size-4 text-brand-700" aria-hidden /> While you are away</h2>
          <p className="mt-0.5 text-sm text-ink-500">Someone you choose decides the approvals you could decide, for the days you name. Each decision says it was made for you.</p>
        </div>
        {!open && <Button variant="secondary" onClick={() => setOpen(true)}>Choose someone</Button>}
      </div>
      {(state.mine.length > 0 || state.for_others.length > 0) && (
        <ul className="mt-3 space-y-1.5 text-sm" aria-label="Arrangements">
          {state.mine.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-800">{STATUS[d.status]}</span>
              <span><span className="font-medium">{d.to.name}</span> decides for you, {formatDate(d.starts_on)} to {formatDate(d.ends_on)}{d.note ? ` · “${d.note}”` : ''}</span>
              <Button variant="ghost" onClick={() => void cancel(d)} aria-label={`Cancel: ${d.to.name} decides for you`}><X className="size-4" aria-hidden /> Cancel</Button>
            </li>
          ))}
          {state.for_others.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800">{STATUS[d.status]}</span>
              <span className="flex items-center gap-1"><UserRoundCheck className="size-4 text-ink-500" aria-hidden /> You decide for <span className="font-medium">{d.from.name}</span>, {formatDate(d.starts_on)} to {formatDate(d.ends_on)}</span>
            </li>
          ))}
        </ul>
      )}
      {open && (
        <form className="mt-3 grid gap-3 border-t border-line pt-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void save() }}>
          <div className="sm:col-span-2">
            <label htmlFor={`${id}-to`} className="text-sm font-medium">Who decides for you</label>
            <select id={`${id}-to`} required value={form.to_user} onChange={(e) => setForm({ ...form, to_user: e.target.value })} className={inputCls}>
              <option value="">Choose…</option>
              {(people ?? []).map((p) => <option key={p.id} value={p.id}>{p.name} · {p.role_label}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor={`${id}-from`} className="text-sm font-medium">First day</label>
            <input id={`${id}-from`} type="date" required min={today()} value={form.starts_on} onChange={(e) => setForm({ ...form, starts_on: e.target.value })} className={inputCls} />
          </div>
          <div>
            <label htmlFor={`${id}-until`} className="text-sm font-medium">Last day</label>
            <input id={`${id}-until`} type="date" required min={form.starts_on} value={form.ends_on} onChange={(e) => setForm({ ...form, ends_on: e.target.value })} className={inputCls} />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor={`${id}-note`} className="text-sm font-medium">Note for them <span className="font-normal text-ink-500">(optional)</span></label>
            <input id={`${id}-note`} maxLength={200} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} className={inputCls} />
          </div>
          {error ? <div className="sm:col-span-2"><PlatformErrorNotice error={error} /></div> : null}
          <div className="flex gap-2 sm:col-span-2">
            <Button type="submit" disabled={busy}>{busy && <Loader2 className="size-4 animate-spin" aria-hidden />} Save</Button>
            <Button type="button" variant="secondary" onClick={() => { setOpen(false); setError(null) }}>Cancel</Button>
          </div>
        </form>
      )}
    </Card>
  )
}

/** The late-approvals report's headline: which steps run late most, and by how much. */
export function LateSummaryCard({ late }: { late: LateSummary }) {
  if (!late.requests) return null
  return (
    <Card className="mb-4 p-4">
      <h2 className="font-semibold">Steps that passed their deadline</h2>
      <p className="mt-0.5 text-sm text-ink-500">{late.requests} request{late.requests === 1 ? '' : 's'} with a late step; {late.still_waiting} still waiting. Steps without a deadline never count.</p>
      <table className="mt-3 w-full text-sm">
        <thead className="text-left text-xs text-ink-500">
          <tr><th scope="col" className="py-1 font-medium">Step</th><th scope="col" className="py-1 text-right font-medium">Late</th><th scope="col" className="py-1 text-right font-medium">Still waiting</th><th scope="col" className="py-1 text-right font-medium">Average delay</th></tr>
        </thead>
        <tbody>
          {late.by_step.map((s) => (
            <tr key={s.label} className="border-t border-line">
              <th scope="row" className="py-1.5 text-left font-medium">{s.label}</th>
              <td className="py-1.5 text-right tabular-nums">{s.late}</td>
              <td className="py-1.5 text-right tabular-nums">{s.still_waiting}</td>
              <td className="py-1.5 text-right tabular-nums">{s.average_hours_late} h</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  )
}

/** What was late on one request. */
export function LateLine({ approval }: { approval: Approval }) {
  if (!approval.late_steps.length) return null
  return (
    <ul className="mt-1 space-y-0.5 text-sm text-status-overdue">
      {approval.late_steps.map((s) => (
        <li key={s.label}>{s.label}: due {formatDateTime(s.due_at)}, {s.done_at ? `decided ${s.hours_late} h late` : `${s.hours_late} h overdue, still waiting`}</li>
      ))}
    </ul>
  )
}
