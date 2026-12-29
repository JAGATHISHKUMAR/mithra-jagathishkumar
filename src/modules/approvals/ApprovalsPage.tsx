import { Check, ChevronRight, Inbox, Loader2, Send, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { useToast } from '../../components/ui/useToast'
import { useAuth } from '../../services/auth/authContext'
import { papi, type Approval, type LateSummary } from '../../services/platform/api'
import { formatDateTime } from '../records/formatText'
import { Page, PageTitle, PlatformErrorNotice } from '../records/PlatformNotice'
import { ApprovalStatus, ApprovalTimeline, DecideDialog, DueBadge } from './ApprovalParts'
import { AwayCard, LateLine, LateSummaryCard, ReassignDialog } from './ApprovalTools'

type Box = 'mine' | 'submitted' | 'all' | 'late'
const BOXES: { id: Box; label: string; empty: string }[] = [
  { id: 'mine', label: 'Waiting for me', empty: 'Nothing is waiting for your decision.' },
  { id: 'submitted', label: 'Submitted by me', empty: 'You have not submitted anything for approval.' },
  { id: 'all', label: 'All requests', empty: 'No approval requests yet.' },
  { id: 'late', label: 'Late', empty: 'No step has passed its deadline.' },
]

/** What a waiting request needs now: one step, or (all at once) several. */
function waitingText(a: Approval): string {
  const open = a.open_steps.map((i) => a.steps[i])
  const who = (s: Approval['steps'][number]) => (s.assignee ? s.assignee.name : s.role_labels.join(' or '))
  if (a.mode === 'together') return `${open.length} of ${a.steps.length} sign-offs waiting: ${open.map((s) => `${s.label} (${who(s)})`).join(', ')}`
  const s = a.steps[a.step_index]
  return s ? `Step ${a.step_index + 1} of ${a.steps.length}: ${s.label} (${who(s)})` : ''
}

/** Approval inbox (Bible Ch.11): requests waiting for the signed-in person, oldest deadline first. */
export function ApprovalsPage() {
  const auth = useAuth()
  const [params, setParams] = useSearchParams()
  // Field officers rarely approve anything: their default view is what they submitted.
  const fallback: Box = auth.role === 'field_officer' ? 'submitted' : 'mine'
  const box = (BOXES.some((b) => b.id === params.get('box')) ? params.get('box') : fallback) as Box
  const [list, setList] = useState<{ box: Box; approvals: Approval[]; late?: LateSummary } | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [attempt, setAttempt] = useState(0)
  const [deciding, setDeciding] = useState<{ approval: Approval; decision: 'approve' | 'reject' } | null>(null)
  const [handing, setHanding] = useState<Approval | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const toast = useToast()

  useEffect(() => {
    const ctrl = new AbortController()
    papi<{ approvals: Approval[]; late?: LateSummary }>(`/approvals?box=${box}`, { signal: ctrl.signal }).then(
      (r) => {
        setList({ box, approvals: r.approvals, late: r.late })
        setError(null)
      },
      (e) => !ctrl.signal.aborted && setError(e),
    )
    return () => ctrl.abort()
  }, [box, attempt])

  const current = list?.box === box ? list.approvals : null
  const meta = BOXES.find((b) => b.id === box)!

  return (
    <Page>
      <PageTitle title="Approvals" subtitle="Requests that need a decision, with their deadlines" />
      <div role="tablist" aria-label="Which requests" className="mb-4 flex flex-wrap gap-1 rounded-xl border border-line bg-surface p-1">
        {BOXES.map((b) => (
          <button
            key={b.id}
            role="tab"
            type="button"
            aria-selected={b.id === box}
            onClick={() => setParams(b.id === fallback ? {} : { box: b.id }, { replace: true })}
            className={`rounded-lg px-3 py-1.5 text-sm font-medium ${b.id === box ? 'bg-brand-tint text-brand-700 ring-1 ring-inset ring-brand-600/40' : 'text-ink-700 hover:bg-canvas'}`}
          >
            {b.label}
            {b.id === box && current ? ` (${current.length})` : ''}
          </button>
        ))}
      </div>

      {box === 'late' && list?.box === 'late' && list.late && <LateSummaryCard late={list.late} />}

      {error ? (
        <PlatformErrorNotice error={error} onRetry={() => setAttempt((a) => a + 1)} />
      ) : !current ? (
        <p role="status" className="flex items-center gap-2 text-sm text-ink-500"><Loader2 className="size-4 animate-spin" aria-hidden /> Loading…</p>
      ) : current.length === 0 ? (
        <Card className="flex flex-col items-center gap-2 p-10 text-center">
          <Inbox className="size-8 text-ink-300" aria-hidden />
          <p className="font-medium">{meta.empty}</p>
          {box === 'mine' && <p className="text-sm text-ink-500">Requests you can decide appear here as soon as someone submits them.</p>}
          {box === 'late' && <p className="text-sm text-ink-500">Steps get a deadline in the workflow (Admin → Logic → the approval step’s hours).</p>}
        </Card>
      ) : (
        <ul className="space-y-3" aria-label={meta.label}>
          {current.map((a) => {
            const expanded = open === a.id
            return (
              <li key={a.id}>
                <Card className="p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-2">
                        <Link to={`/o/${a.object}/${a.record_id}`} className="font-semibold text-ink-900 hover:text-brand-700 hover:underline">{a.record_name ?? a.record_id}</Link>
                        <ApprovalStatus status={a.status} />
                        <DueBadge approval={a} />
                      </p>
                      <p className="mt-0.5 text-sm text-ink-500">
                        {a.object_label} · {a.transition_label} · by {a.submitted_by.name}, {formatDateTime(a.submitted_at)}
                      </p>
                      {a.status === 'pending' && <p className="mt-1 text-sm">{waitingText(a)}</p>}
                      {a.needs_handing && a.can_reassign && <p className="mt-1 text-sm font-medium text-amber-800">Nobody else can decide this step. Hand it on to another person.</p>}
                      {a.on_behalf_of && a.can_decide && <p className="mt-1 text-sm font-medium text-brand-800">You decide this for {a.on_behalf_of.name} (away).</p>}
                      {box === 'late' && <LateLine approval={a} />}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {a.can_decide && (
                        <>
                          <Button variant="secondary" onClick={() => setDeciding({ approval: a, decision: 'reject' })}><X className="size-4" aria-hidden /> Reject</Button>
                          <Button onClick={() => setDeciding({ approval: a, decision: 'approve' })}><Check className="size-4" aria-hidden /> Approve</Button>
                        </>
                      )}
                      {a.can_reassign && (
                        <Button variant="ghost" onClick={() => setHanding(a)}><Send className="size-4" aria-hidden /> Hand on</Button>
                      )}
                      <Button variant="ghost" aria-expanded={expanded} onClick={() => setOpen(expanded ? null : a.id)}>
                        Details <ChevronRight className={`size-4 transition-transform ${expanded ? 'rotate-90' : ''}`} aria-hidden />
                      </Button>
                    </div>
                  </div>
                  {expanded && <div className="mt-3 border-t border-line pt-3"><ApprovalTimeline approval={a} /></div>}
                </Card>
              </li>
            )
          })}
        </ul>
      )}

      {auth.role !== 'field_officer' && <div className="mt-8"><AwayCard /></div>}

      {deciding && (
        <DecideDialog
          approval={deciding.approval}
          decision={deciding.decision}
          onClose={() => setDeciding(null)}
          onDone={(a) => {
            setDeciding(null)
            toast.show(a.status === 'approved' ? `Approved: ${deciding.approval.record_name ?? 'the request'}.` : a.status === 'rejected' ? 'Rejected. The submitter will see your reason.' : a.mode === 'together' ? 'Approved. It waits for the other sign-offs.' : a.needs_handing ? 'Approved. Nobody else can decide the next step: hand it on to another person.' : 'Approved. It now waits for the next step.')
            setAttempt((n) => n + 1)
          }}
        />
      )}
      {handing && (
        <ReassignDialog
          approval={handing}
          onClose={() => setHanding(null)}
          onDone={(a) => {
            setHanding(null)
            const s = a.steps.find((x, i) => a.open_steps.includes(i) && x.assignee)
            toast.show(s?.assignee ? `Handed to ${s.assignee.name}. They are told in their inbox.` : 'Handed on.')
            setAttempt((n) => n + 1)
          }}
        />
      )}
    </Page>
  )
}
