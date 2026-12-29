import { CheckCircle2, Clock, Loader2, Lock, MessageSquare, ShieldCheck, Undo2, XCircle } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { SectionHeader } from '../../components/ui/SectionHeader'
import { useToast } from '../../components/ui/useToast'
import { papi } from '../../services/platform/api'
import { formatDateTime } from '../records/formatText'
import { PlatformErrorNotice } from '../records/PlatformNotice'
import { inputCls } from '../sourcing/formStyles'
import { Toggle } from './StudioShell'

import type { Policy, ReviewView } from './governance'



const KIND: Record<string, string> = { requested: 'asked for a review', approved: 'approved it', changes_requested: 'asked for changes', withdrawn: 'withdrew the review request', comment: 'commented' }

/** Review before publish (Bible §37.5): ask another admin, approve or ask for changes, and talk about it. */
export function ReviewPanel({ id, view, onChange, rollback }: { id: string; view: ReviewView; onChange: (v: ReviewView) => void; rollback: boolean }) {
  const uid = useId()
  const toast = useToast()
  const [text, setText] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<unknown>(null)
  const { review, can } = view

  const run = async (what: string, path: string, body: unknown, done: string) => {
    setBusy(what)
    setError(null)
    try {
      const v = await papi<ReviewView>(path, { method: 'POST', body })
      onChange(v)
      setText('')
      toast.show(done)
    } catch (e) {
      setError(e)
    } finally {
      setBusy(null)
    }
  }
  const note = text.trim() || null

  const state =
    review.status === 'approved' ? (review.current ? { cls: 'border-green-200 bg-green-50 text-green-900', icon: CheckCircle2, text: `Approved by ${review.reviewed_by} on ${formatDateTime(review.reviewed_at!)}.` } : { cls: 'border-amber-200 bg-amber-50 text-amber-900', icon: XCircle, text: `Approved by ${review.reviewed_by}, but the changes were edited since. It needs a new review.` })
    : review.status === 'changes_requested' ? { cls: 'border-amber-200 bg-amber-50 text-amber-900', icon: XCircle, text: `${review.reviewed_by} asked for changes on ${formatDateTime(review.reviewed_at!)}.` }
    : review.status === 'requested' ? { cls: 'border-brand-100 bg-brand-50 text-brand-900', icon: Clock, text: `${review.requested_by} asked for a review on ${formatDateTime(review.requested_at!)}.` }
    : null

  return (
    <Card className="p-5" role="region" aria-labelledby={`${uid}-h`}>
      <div id={`${uid}-h`}><SectionHeader title="Review" subtitle={view.policy.require_review ? 'Required before publishing in your organisation.' : 'Optional: ask another admin to check it.'} /></div>
      {rollback ? <p className="text-sm text-ink-500">Rollbacks can be published without a review, so a bad change can always be undone quickly.</p> : (
        <>
          {state && <p className={`mb-3 flex items-start gap-2 rounded-xl border p-3 text-sm ${state.cls}`}><state.icon className="mt-0.5 size-4 shrink-0" aria-hidden /> {state.text}</p>}
          {view.own_change && review.status === 'requested' && <p className="mb-3 text-xs text-ink-500">Someone else must review it: you cannot approve your own changes.</p>}
          {error ? <div className="mb-3"><PlatformErrorNotice error={error} /></div> : null}
          <label htmlFor={`${uid}-t`} className="mb-1 block text-sm font-medium">{can.decide ? 'Your comment' : 'Note or comment'}</label>
          <textarea id={`${uid}-t`} value={text} onChange={(e) => setText(e.target.value)} rows={3} maxLength={2000} className={inputCls} placeholder={can.decide ? 'Required when you ask for changes' : 'Optional'} />
          <div className="mt-2 flex flex-wrap gap-2">
            {can.decide && (
              <>
                <Button type="button" className="!py-1.5" disabled={!!busy} onClick={() => void run('approve', `/metadata/changesets/${id}/review/decide`, { decision: 'approve', comment: note }, 'Approved.')}>
                  {busy === 'approve' ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <CheckCircle2 className="size-4" aria-hidden />} Approve
                </Button>
                <Button type="button" variant="secondary" className="!py-1.5" disabled={!!busy || !note} title={note ? undefined : 'Say what needs to change'} onClick={() => void run('changes', `/metadata/changesets/${id}/review/decide`, { decision: 'changes', comment: note }, 'Asked for changes.')}>
                  <XCircle className="size-4" aria-hidden /> Ask for changes
                </Button>
              </>
            )}
            {can.request && (
              <Button type="button" variant={can.decide ? 'secondary' : 'primary'} className="!py-1.5" disabled={!!busy} onClick={() => void run('request', `/metadata/changesets/${id}/review`, { comment: note }, 'Review requested. The other admins have a message in their inbox.')}>
                {busy === 'request' ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <ShieldCheck className="size-4" aria-hidden />} {review.status ? 'Ask for a review again' : 'Ask for a review'}
              </Button>
            )}
            {can.withdraw && (
              <Button type="button" variant="secondary" className="!py-1.5" disabled={!!busy} onClick={() => void run('withdraw', `/metadata/changesets/${id}/review/withdraw`, undefined, 'Review request withdrawn.')}>
                <Undo2 className="size-4" aria-hidden /> Withdraw request
              </Button>
            )}
            <Button type="button" variant="ghost" className="!py-1.5" disabled={!!busy || !note} onClick={() => void run('comment', `/metadata/changesets/${id}/comments`, { body: note }, 'Comment added.')}>
              <MessageSquare className="size-4" aria-hidden /> Comment
            </Button>
          </div>
        </>
      )}
      {view.comments.length > 0 && (
        <ol className="mt-4 space-y-3 border-t border-line pt-3" aria-label="Review history">
          {view.comments.map((c) => (
            <li key={c.comment_id} className="text-sm">
              <p><span className="font-medium">{c.mine ? 'You' : c.author_name}</span> <span className="text-ink-500">{KIND[c.kind] ?? c.kind} · {formatDateTime(c.at)}</span></p>
              {c.body && <p className="mt-0.5 whitespace-pre-line text-ink-700">{c.body}</p>}
            </li>
          ))}
        </ol>
      )}
    </Card>
  )
}

/** A datetime-local value (local time) from an ISO time, and back. */
const toLocal = (iso: string) => {
  const d = new Date(iso)
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}

/** Publishing rules for the whole organisation: review before publish, and a change freeze. */
export function PublishingRulesCard() {
  const uid = useId()
  const toast = useToast()
  const [policy, setPolicyState] = useState<(Policy & { frozen: boolean }) | null>(null)
  const setPolicy = (p: Policy) => setPolicyState({ ...p, frozen: !!p.freeze_until && Date.parse(p.freeze_until) > Date.now() })
  const [form, setForm] = useState<{ require_review: boolean; freeze: boolean; until: string; reason: string } | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    const ctrl = new AbortController()
    papi<{ policy: Policy }>('/metadata/policy', { signal: ctrl.signal }).then((r) => setPolicy(r.policy), (e) => !ctrl.signal.aborted && setError(e))
    return () => ctrl.abort()
  }, [])

  const frozen = !!policy?.frozen
  const start = () => policy && setForm({ require_review: policy.require_review, freeze: frozen, until: frozen ? toLocal(policy.freeze_until!) : toLocal(new Date(Date.now() + 86_400_000).toISOString()), reason: frozen ? (policy.freeze_reason ?? '') : '' })

  const save = async () => {
    if (!form) return
    setSaving(true)
    setError(null)
    try {
      const r = await papi<{ policy: Policy }>('/metadata/policy', { method: 'PUT', body: { require_review: form.require_review, freeze_until: form.freeze ? new Date(form.until).toISOString() : null, freeze_reason: form.freeze ? form.reason.trim() : null } })
      setPolicy(r.policy)
      setForm(null)
      toast.show('Publishing rules saved.')
    } catch (e) {
      setError(e)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card className="mb-5 p-5" role="region" aria-labelledby={`${uid}-h`}>
      <div id={`${uid}-h`}>
        <SectionHeader
          title="Publishing rules"
          subtitle="Who must look at a change before it goes live, and when nothing may go live."
          action={policy && !form ? <Button type="button" variant="secondary" className="!py-1.5" onClick={start}>Change</Button> : undefined}
        />
      </div>
      {error ? <div className="mb-3"><PlatformErrorNotice error={error} /></div> : null}
      {!policy && !error && <p className="flex items-center gap-2 text-sm text-ink-500"><Loader2 className="size-4 animate-spin" aria-hidden /> Loading…</p>}
      {policy && !form && (
        <ul className="space-y-1.5 text-sm">
          <li className="flex items-center gap-2"><ShieldCheck className="size-4 text-ink-500" aria-hidden /> {policy.require_review ? 'Another admin must approve changes before they are published.' : 'Admins publish their own changes. Reviews are optional.'}</li>
          <li className="flex items-center gap-2"><Lock className={`size-4 ${frozen ? 'text-status-overdue' : 'text-ink-500'}`} aria-hidden /> {frozen ? <span><strong>Frozen</strong> until {formatDateTime(policy.freeze_until!)}: {policy.freeze_reason}. Rollbacks still work.</span> : 'No change freeze.'}</li>
          {policy.changed_at && <li className="text-xs text-ink-500">Last changed by {policy.changed_by} on {formatDateTime(policy.changed_at)}.</li>}
        </ul>
      )}
      {form && (
        <div className="space-y-3">
          <Toggle id={`${uid}-rr`} checked={form.require_review} onChange={(v) => setForm({ ...form, require_review: v })} label="Require a review by another admin before publishing" />
          <Toggle id={`${uid}-fz`} checked={form.freeze} onChange={(v) => setForm({ ...form, freeze: v })} label="Freeze publishing (for example during month-end or an audit)" />
          {form.freeze && (
            <div className="grid gap-3 sm:grid-cols-[220px_minmax(0,1fr)]">
              <label className="text-sm font-medium">Until<input type="datetime-local" value={form.until} onChange={(e) => setForm({ ...form, until: e.target.value })} className={inputCls} /></label>
              <label className="text-sm font-medium">Reason<input value={form.reason} maxLength={200} onChange={(e) => setForm({ ...form, reason: e.target.value })} className={inputCls} placeholder="Month-end close" /></label>
              <p className="text-xs text-ink-500 sm:col-span-2">At most 31 days. Rollbacks can still be published during a freeze.</p>
            </div>
          )}
          <div className="flex gap-2">
            <Button type="button" className="!py-1.5" disabled={saving || (form.freeze && (!form.until || !form.reason.trim()))} onClick={() => void save()}>{saving && <Loader2 className="size-4 animate-spin" aria-hidden />} Save rules</Button>
            <Button type="button" variant="secondary" className="!py-1.5" onClick={() => { setForm(null); setError(null) }}>Cancel</Button>
          </div>
        </div>
      )}
    </Card>
  )
}
