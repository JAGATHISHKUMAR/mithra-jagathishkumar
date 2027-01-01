import { Check, Loader2, ReceiptIndianRupee, Wallet, X } from 'lucide-react'
import { useCallback, useEffect, useId, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { Dialog } from '../../components/ui/Dialog'
import { EmptyState } from '../../components/ui/EmptyState'
import { SummaryLine } from '../../components/ui/SectionHeader'
import { Tabs } from '../../components/ui/Tabs'
import { useToast } from '../../components/ui/useToast'
import { inputCls } from '../sourcing/formStyles'
import { Labelled } from '../studio/StudioShell'
import { Page, PageTitle, PlatformErrorNotice } from '../records/PlatformNotice'
import { papi } from '../../services/platform/api'
import type { Claim, ClaimList, Incentives } from '../../services/people/peopleApi'
import { CLAIM_KIND_LABEL, rupees } from '../../../shared/people'
import { AmountDialog, ClaimAdjusted, ClaimAmount, ClaimFlags, ClaimStatusBadge, Receipt } from './ClaimParts'
import { claimDetail, shortDate, whenAt } from './format'
import { MonthPicker, StatementBadge, StatementLines } from './IncentiveParts'
import { QuestionsPanel } from './IncentiveExtras'

const sum = (cs: { amount?: number; total?: number }[]) => Math.round(cs.reduce((s, c) => s + (c.amount ?? c.total ?? 0), 0) * 100) / 100

/**
 * Claims sent by the team. The person's reporting manager approves or rejects first; then, if the account asks for
 * it (Admin → Organisation), finance approves; finance marks approved claims as paid. Each person sees the step that
 * is theirs, and the rest only to follow.
 */
export function TeamClaimsPage() {
  const [params, setParams] = useSearchParams()
  const tab = (['waiting', 'to_pay', 'done'] as const).find((t) => t === params.get('tab')) ?? 'waiting'
  const [data, setData] = useState<ClaimList | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [dialog, setDialog] = useState<'reject' | 'pay' | 'approve' | null>(null)
  const [amountFor, setAmountFor] = useState<Claim | null>(null)
  const [busy, setBusy] = useState(false)
  const toast = useToast()

  const load = useCallback(async () => {
    try {
      setData(await papi<ClaimList>('/people/claims?scope=team'))
      setError(null)
    } catch (e) {
      setError(e)
    }
  }, [])
  useEffect(() => {
    const t = window.setTimeout(() => void load(), 0)
    return () => window.clearTimeout(t)
  }, [load])

  const all = data?.claims ?? []
  const waiting = (c: Claim) => c.status === 'submitted' || c.status === 'manager_approved'
  type Done = string | ((r: { sent_to_finance?: number }) => string)
  // Theirs to decide first, then the ones waiting for someone else.
  const shown = all.filter((c) => (tab === 'waiting' ? waiting(c) : tab === 'to_pay' ? c.status === 'approved' : c.status === 'paid' || c.status === 'rejected')).sort((a, b) => Number(b.can_decide) - Number(a.can_decide))
  const selectable = shown.filter((c) => (tab === 'waiting' ? c.can_decide : tab === 'to_pay' && data?.can_pay))
  const chosen = selectable.filter((c) => picked.has(c.id))
  const target = chosen.length ? chosen : []

  const act = async (path: string, body: object, done: Done) => {
    setBusy(true)
    try {
      const r = await papi<{ sent_to_finance?: number }>(path, { body })
      toast.show(typeof done === 'string' ? done : done(r ?? {}))
      setPicked(new Set())
      setDialog(null)
      await load()
    } catch (e) {
      setError(e)
    } finally {
      setBusy(false)
    }
  }

  const approve = (note?: string) =>
    void act('/people/claims/decide', { ids: target.map((c) => c.id), decision: 'approve', note }, (r) => (r.sent_to_finance ? `${target.length} approved. ${r.sent_to_finance === target.length ? 'Sent' : `${r.sent_to_finance} sent`} to finance for their approval.` : `${target.length} approved.`))

  return (
    <Page wide>
      <PageTitle
        title="Claims to approve"
        subtitle={data?.two_step ? 'The reporting manager approves first, then finance approves and pays.' : data?.can_pay ? 'The reporting manager approves; you mark approved claims as paid.' : 'Approve or reject what your team sends. Finance pays approved claims.'}
      />
      {error ? <div className="mb-4"><PlatformErrorNotice error={error} onRetry={() => void load()} /></div> : null}
      {!data && !error ? <p role="status" className="flex items-center gap-2 text-sm text-ink-500"><Loader2 className="size-4 animate-spin" aria-hidden /> Loading claims…</p> : data && (
        <>
          <Tabs
            label="Claims"
            value={tab}
            onChange={(t) => { setPicked(new Set()); setParams(t === 'waiting' ? {} : { tab: t }, { replace: true }) }}
            tabs={[
              { id: 'waiting', label: 'To approve', count: all.filter((c) => c.can_decide).length },
              { id: 'to_pay', label: 'To pay', count: all.filter((c) => c.status === 'approved').length },
              { id: 'done', label: 'Paid and rejected' },
            ]}
          />
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <SummaryLine parts={[`${shown.length} ${shown.length === 1 ? 'claim' : 'claims'}`, shown.length > 0 && rupees(sum(shown)), tab === 'waiting' && shown.length > selectable.length && `${shown.length - selectable.length} waiting for someone else`, chosen.length > 0 && `${chosen.length} chosen · ${rupees(sum(chosen))}`]} />
            {tab === 'waiting' && (
              <div className="flex gap-2">
                <Button variant="secondary" disabled={!target.length || busy} onClick={() => setDialog('reject')}><X className="size-4" aria-hidden /> Reject</Button>
                <Button disabled={!target.length || busy} onClick={() => (target.some((c) => !c.day_id && c.flags.includes('over_daily_km')) ? setDialog('approve') : approve())}><Check className="size-4" aria-hidden /> Approve {target.length || ''}</Button>
              </div>
            )}
            {tab === 'to_pay' && data.can_pay && <Button disabled={!target.length || busy} onClick={() => setDialog('pay')}><Wallet className="size-4" aria-hidden /> Mark as paid</Button>}
          </div>
          {shown.length === 0 ? (
            <Card className="mt-3"><EmptyState icon={ReceiptIndianRupee} title={tab === 'waiting' ? 'Nothing to approve' : tab === 'to_pay' ? 'Nothing to pay' : 'No history yet'} /></Card>
          ) : (
            <div className="mt-3 overflow-x-auto rounded-2xl border border-line bg-surface">
              <table className="w-full text-sm">
                <caption className="sr-only">Claims</caption>
                <thead className="border-b border-line bg-canvas text-left text-xs text-ink-500">
                  <tr>
                    <th scope="col" className="w-10 px-3 py-2">
                      {selectable.length > 0 && <input type="checkbox" aria-label="Choose all" checked={chosen.length === selectable.length} onChange={(e) => setPicked(e.target.checked ? new Set(selectable.map((c) => c.id)) : new Set())} className="size-4 accent-brand-600" />}
                    </th>
                    <th scope="col" className="hidden px-3 py-2 font-medium sm:table-cell">Person</th>
                    <th scope="col" className="px-3 py-2 font-medium">Claim</th>
                    <th scope="col" className="hidden px-3 py-2 font-medium md:table-cell">Receipt</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {shown.map((c) => <Row key={c.id} c={c} me={data.me} selectable={selectable.includes(c)} onAmount={tab === 'waiting' && c.can_decide ? () => setAmountFor(c) : undefined} picked={picked.has(c.id)} onPick={(v) => setPicked((p) => { const n = new Set(p); if (v) n.add(c.id); else n.delete(c.id); return n })} />)}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      {amountFor && (
        <AmountDialog
          key={amountFor.id}
          claim={amountFor}
          onClose={() => setAmountFor(null)}
          onDone={(r, amount) => {
            setAmountFor(null)
            setPicked(new Set())
            toast.show(`${rupees(amount)} approved.${r.sent_to_finance ? ' Sent to finance for their approval.' : ''}`)
            void load()
          }}
        />
      )}
      <ReasonDialog open={dialog === 'approve'} title="Why approve this distance?" label="Reason" hint="A typed distance above the daily limit needs a reason. It is kept with the claim." busy={busy} action="Approve" onClose={() => setDialog(null)} onDone={(note) => approve(note)} />
      <ReasonDialog open={dialog === 'reject'} title={`Reject ${target.length} ${target.length === 1 ? 'claim' : 'claims'}?`} label="Reason" hint="The person sees this and can fix the claim and send it again." busy={busy} action="Reject" onClose={() => setDialog(null)} onDone={(note) => void act('/people/claims/decide', { ids: target.map((c) => c.id), decision: 'reject', note }, `${target.length} rejected.`)} />
      <ReasonDialog open={dialog === 'pay'} title={`Mark ${rupees(sum(target))} as paid?`} label="Payment reference" hint="The bank or payroll reference, e.g. NEFT UTR. Everyone paid sees it." busy={busy} action="Mark as paid" onClose={() => setDialog(null)} onDone={(ref) => void act('/people/claims/pay', { ids: target.map((c) => c.id), payment_ref: ref }, `${target.length} marked as paid.`)} />
    </Page>
  )
}

function Row({ c, me, selectable, picked, onPick, onAmount }: { c: Claim; me: string; selectable: boolean; picked: boolean; onAmount?: () => void; onPick: (v: boolean) => void }) {
  return (
    <tr className={picked ? 'bg-brand-50' : ''}>
      <td className="px-3 py-2 align-top">{selectable && <input type="checkbox" aria-label={`Choose ${c.user.name}'s ${CLAIM_KIND_LABEL[c.kind]} claim`} checked={picked} onChange={(e) => onPick(e.target.checked)} className="mt-0.5 size-4 accent-brand-600" />}</td>
      <td className="hidden px-3 py-2 align-top sm:table-cell"><span className="font-medium">{c.user.name}</span>{c.user.id === me && <span className="block text-xs text-ink-500">Your own: someone else approves it</span>}</td>
      <td className="px-3 py-2 align-top">
        <p className="font-medium sm:hidden">{c.user.name}{c.user.id === me && <span className="block text-xs font-normal text-ink-500">Your own: someone else approves it</span>}</p>
        <p className="flex flex-wrap items-center gap-2"><span className="font-medium">{CLAIM_KIND_LABEL[c.kind]}</span><span className="text-ink-500">{shortDate(c.date)}</span><ClaimStatusBadge status={c.status} /></p>
        {claimDetail(c) && <p className="text-ink-700">{claimDetail(c)}{c.day_id && <> · <Link to={`/team/days/${c.day_id}`} className="font-medium text-brand-700 hover:underline">Route</Link></>}</p>}
        {c.note && <p className="text-ink-500">{c.note}</p>}
        <ClaimAdjusted claim={c} />
        {c.manager_approved && <p className="text-xs text-ink-500">Manager approved by {c.manager_approved.by} · {whenAt(c.manager_approved.at)}</p>}
        {!c.can_decide && (c.waiting_for === 'manager' || c.waiting_for === 'finance') && c.user.id !== me && <p className="text-xs font-medium text-amber-800">Waiting for {c.waiting_for === 'manager' ? 'their reporting manager' : 'finance'}</p>}
        {c.decided && <p className="text-xs text-ink-500">{c.status === 'rejected' ? 'Rejected' : 'Approved'} by {c.decided.by} · {whenAt(c.decided.at)}{c.decided.note ? `: ${c.decided.note}` : ''}</p>}
        {c.paid && <p className="text-xs text-ink-500">Paid {whenAt(c.paid.at)}{c.paid.ref ? ` · ref. ${c.paid.ref}` : ''}</p>}
        <ClaimFlags claim={c} />
      </td>
      <td className="hidden px-3 py-2 align-top md:table-cell">{c.receipt ? <Receipt id={c.receipt} /> : <span className="text-xs text-ink-500">None</span>}</td>
      <td className="px-3 py-2 text-right align-top">
        <ClaimAmount claim={c} />
        {onAmount && <button type="button" onClick={onAmount} aria-label={`Change the amount of ${c.user.name}'s ${CLAIM_KIND_LABEL[c.kind]} claim`} className="ml-auto mt-1 block min-h-8 text-xs font-medium text-brand-700 hover:underline">Change amount</button>}
      </td>
    </tr>
  )
}

function ReasonDialog({ open, title, label, hint, action, busy, onClose, onDone }: { open: boolean; title: string; label: string; hint: string; action: string; busy: boolean; onClose: () => void; onDone: (text: string) => void }) {
  const uid = useId()
  const [text, setText] = useState('')
  return (
    <Dialog open={open} onClose={onClose} title={title} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={() => onDone(text.trim())} disabled={!text.trim() || busy}>{busy && <Loader2 className="size-4 animate-spin" aria-hidden />} {action}</Button></>}>
      <Labelled label={label} htmlFor={`${uid}-t`} hint={hint}>
        <input id={`${uid}-t`} value={text} maxLength={label === 'Reason' ? 500 : 80} onChange={(e) => setText(e.target.value)} className={inputCls} autoFocus />
      </Labelled>
    </Dialog>
  )
}

/** The team's incentives for a month: estimates while it runs; HR approves the amounts and marks them as paid. */
export function TeamIncentivesPage() {
  const [params, setParams] = useSearchParams()
  const asked = params.get('month')
  const [data, setData] = useState<Incentives | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [paying, setPaying] = useState(false)
  const [busy, setBusy] = useState(false)
  const toast = useToast()

  const load = useCallback(async () => {
    try {
      setData(await papi<Incentives>(`/people/incentives?scope=team${asked && /^\d{4}-\d{2}$/.test(asked) ? `&month=${asked}` : ''}`))
      setError(null)
    } catch (e) {
      setError(e)
    }
  }, [asked])
  useEffect(() => {
    const t = window.setTimeout(() => void load(), 0)
    return () => window.clearTimeout(t)
  }, [load])

  const st = data?.statements ?? []
  const estimates = st.filter((s) => s.status === 'estimate')
  const approved = st.filter((s) => s.status === 'approved')
  const chosen = (list: typeof st) => list.filter((s) => picked.has(s.user.id))
  const act = async (path: string, body: object, done: string) => {
    setBusy(true)
    try {
      await papi(path, { body })
      toast.show(done)
      setPicked(new Set())
      setPaying(false)
      await load()
    } catch (e) {
      setError(e)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Page wide>
      <PageTitle
        title="Incentives"
        subtitle="What each person earned from the work they finished, by your pay rules"
        actions={data && <MonthPicker month={data.month} current={data.current} onChange={(m) => { setPicked(new Set()); setParams({ month: m }, { replace: true }) }} />}
      />
      {error ? <div className="mb-4"><PlatformErrorNotice error={error} onRetry={() => void load()} /></div> : null}
      {!data && !error ? <p role="status" className="flex items-center gap-2 text-sm text-ink-500"><Loader2 className="size-4 animate-spin" aria-hidden /> Working out incentives…</p> : data && (
        <>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <SummaryLine parts={[`${st.length} people`, `${rupees(sum(st))} in all`, approved.length > 0 && `${approved.length} approved, to be paid`]} />
            {data.can_pay && (
              <div className="flex gap-2">
                <Button variant="secondary" disabled={!chosen(estimates).length || busy} onClick={() => void act('/people/incentives/approve', { month: data.month, users: chosen(estimates).map((s) => s.user.id) }, 'Approved. The amounts are fixed as they are now.')}><Check className="size-4" aria-hidden /> Approve {chosen(estimates).length || ''}</Button>
                <Button disabled={!chosen(approved).length || busy} onClick={() => setPaying(true)}><Wallet className="size-4" aria-hidden /> Mark as paid</Button>
              </div>
            )}
          </div>
          {data.can_pay && (
            <details open={params.has('queries')} className="mb-3 rounded-2xl border border-line bg-surface px-4 py-3">
              <summary className="cursor-pointer text-sm font-semibold">Questions from the team</summary>
              <div className="mt-2"><QuestionsPanel /></div>
            </details>
          )}
          {data.rules.length === 0 && <Card className="mb-3 p-4 text-sm text-ink-700">No incentive rules yet. {data.can_pay ? <Link to="/team/pay" className="font-medium text-brand-700 hover:underline">Set them up under Pay &amp; incentives</Link> : 'HR or your org admin sets them up.'}</Card>}
          {st.length === 0 ? <Card><EmptyState icon={Wallet} title="No field-team members yet">Incentives are for people linked to a field-team record.</EmptyState></Card> : (
            <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
              {st.map((s) => {
                const can = data.can_pay && (s.status === 'estimate' || s.status === 'approved')
                return (
                  <li key={s.user.id}>
                    <div className="flex items-center gap-3 px-4 py-3">
                      {data.can_pay && <input type="checkbox" disabled={!can} aria-label={`Choose ${s.user.name}`} checked={picked.has(s.user.id)} onChange={(e) => setPicked((p) => { const n = new Set(p); if (e.target.checked) n.add(s.user.id); else n.delete(s.user.id); return n })} className="size-4 accent-brand-600" />}
                      <button type="button" onClick={() => setOpen(open === s.user.id ? null : s.user.id)} aria-expanded={open === s.user.id} className="min-w-0 flex-1 text-left">
                        <span className="font-medium text-brand-700 hover:underline">{s.user.name}</span>
                        <span className="block text-xs text-ink-500">{s.work_count !== null ? `${s.work_count} finished this month` : 'As approved'}</span>
                      </button>
                      <StatementBadge status={s.status} />
                      <span className="w-24 text-right font-semibold tabular-nums">{rupees(s.total)}</span>
                    </div>
                    {open === s.user.id && <div className="border-t border-line bg-canvas/50 px-4 py-3"><StatementLines s={s} /></div>}
                  </li>
                )
              })}
            </ul>
          )}
          <ReasonDialog open={paying} title={`Mark ${rupees(sum(chosen(approved)))} as paid?`} label="Payment reference" hint="The payroll or bank reference." action="Mark as paid" busy={busy} onClose={() => setPaying(false)} onDone={(ref) => void act('/people/incentives/pay', { month: data.month, users: chosen(approved).map((s) => s.user.id), payment_ref: ref }, 'Marked as paid.')} />
        </>
      )}
    </Page>
  )
}
