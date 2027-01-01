import { Loader2, Plus, ReceiptIndianRupee, Send } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { EmptyState } from '../../components/ui/EmptyState'
import { Menu } from '../../components/ui/Menu'
import { SummaryLine } from '../../components/ui/SectionHeader'
import { Tabs } from '../../components/ui/Tabs'
import { useToast } from '../../components/ui/useToast'
import { Page, PageTitle, PlatformErrorNotice } from '../records/PlatformNotice'
import { papi } from '../../services/platform/api'
import type { Claim, ClaimList } from '../../services/people/peopleApi'
import { CLAIM_KIND_LABEL, rupees } from '../../../shared/people'
import { ClaimAdjusted, ClaimAmount, ClaimDialog, ClaimFlags, ClaimStatusBadge, Receipt } from './ClaimParts'
import { claimDetail, shortDate, whenAt } from './format'

type Tab = 'draft' | 'sent' | 'paid'
const IN_TAB: Record<Tab, Claim['status'][]> = { draft: ['draft', 'rejected'], sent: ['submitted', 'manager_approved', 'approved'], paid: ['paid'] }
const sum = (cs: Claim[]) => cs.reduce((s, c) => s + c.amount, 0)

/** A person's own claims: drafts from their work days and their own spends, sent for approval, then paid. */
export function ClaimsPage() {
  const [data, setData] = useState<ClaimList | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [params, setParams] = useSearchParams()
  const tab = (['draft', 'sent', 'paid'] as const).find((t) => t === params.get('tab')) ?? 'draft'
  const [editing, setEditing] = useState<Claim | 'new' | null>(null)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const toast = useToast()

  const load = useCallback(async () => {
    try {
      setData(await papi<ClaimList>('/people/claims'))
      setError(null)
    } catch (e) {
      setError(e)
    }
  }, [])
  useEffect(() => {
    const t = window.setTimeout(() => void load(), 0)
    return () => window.clearTimeout(t)
  }, [load])

  const claims = data?.claims ?? []
  const shown = claims.filter((c) => IN_TAB[tab].includes(c.status))
  const ready = shown.filter((c) => (c.status === 'draft' || c.status === 'rejected') && c.problems.length === 0)
  const chosen = ready.filter((c) => picked.has(c.id))

  const send = async (ids: string[]) => {
    setBusy(true)
    try {
      await papi('/people/claims/submit', { body: { ids } })
      toast.show(`${ids.length === 1 ? 'Claim' : `${ids.length} claims`} sent for approval.`)
      setPicked(new Set())
      await load()
    } catch (e) {
      setError(e)
    } finally {
      setBusy(false)
    }
  }
  const remove = async (c: Claim) => {
    try {
      await papi(`/people/claims/${c.id}`, { method: 'DELETE' })
      toast.show('Claim deleted.')
      await load()
    } catch (e) {
      setError(e)
    }
  }

  return (
    <Page>
      <PageTitle
        title="Claims"
        subtitle="Travel, allowances and other spends. Your manager approves them; HR pays them."
        actions={<Button onClick={() => setEditing('new')} disabled={!data}><Plus className="size-4" aria-hidden /> New claim</Button>}
      />
      {error ? <div className="mb-4"><PlatformErrorNotice error={error} onRetry={() => void load()} /></div> : null}
      {!data && !error && <p role="status" className="flex items-center gap-2 text-sm text-ink-500"><Loader2 className="size-4 animate-spin" aria-hidden /> Loading claims…</p>}
      {data && (
        <>
          <Tabs
            label="Claims"
            value={tab}
            onChange={(t) => setParams(t === 'draft' ? {} : { tab: t }, { replace: true })}
            tabs={[
              { id: 'draft', label: 'To send', count: claims.filter((c) => IN_TAB.draft.includes(c.status)).length },
              { id: 'sent', label: 'Sent', count: claims.filter((c) => IN_TAB.sent.includes(c.status)).length },
              { id: 'paid', label: 'Paid' },
            ]}
          />
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <SummaryLine parts={[`${shown.length} ${shown.length === 1 ? 'claim' : 'claims'}`, shown.length > 0 && rupees(sum(shown))]} />
            {tab === 'draft' && ready.length > 0 && (
              <Button onClick={() => void send((chosen.length ? chosen : ready).map((c) => c.id))} disabled={busy}>
                {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Send className="size-4" aria-hidden />}
                {chosen.length ? `Send ${chosen.length} chosen` : `Send all ${ready.length} ready`} · {rupees(sum(chosen.length ? chosen : ready))}
              </Button>
            )}
          </div>
          {shown.length === 0 ? (
            <Card className="mt-3">
              <EmptyState icon={ReceiptIndianRupee} title={tab === 'draft' ? 'Nothing to send' : tab === 'sent' ? 'Nothing waiting' : 'Nothing paid yet'}>
                <p>{tab === 'draft' ? 'When you end a work day, its travel and allowance appear here as drafts. Add other spends with New claim.' : tab === 'sent' ? 'Claims you send wait here for approval and payment.' : 'Paid claims are listed here with their payment reference.'}</p>
              </EmptyState>
            </Card>
          ) : (
            <ul className="mt-3 divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
              {shown.map((c) => {
                const editable = c.status === 'draft' || c.status === 'rejected'
                return (
                  <li key={c.id} className="flex items-start gap-3 px-4 py-3">
                    {editable && (
                      <input
                        type="checkbox"
                        aria-label={`Choose the ${CLAIM_KIND_LABEL[c.kind]} claim of ${shortDate(c.date)}`}
                        disabled={c.problems.length > 0}
                        checked={picked.has(c.id)}
                        onChange={(e) => setPicked((p) => { const n = new Set(p); if (e.target.checked) n.add(c.id); else n.delete(c.id); return n })}
                        className="mt-1 size-4 accent-brand-600"
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{CLAIM_KIND_LABEL[c.kind]}</span>
                        <span className="text-sm text-ink-500">{shortDate(c.date)}</span>
                        <ClaimStatusBadge status={c.status} />
                      </p>
                      {claimDetail(c) && <p className="text-sm text-ink-700">{claimDetail(c)}</p>}
                      {c.note && <p className="text-sm text-ink-500">{c.note}</p>}
                      {c.status === 'rejected' && c.decided && <p className="mt-1 text-sm text-red-700">Rejected by {c.decided.by}: {c.decided.note}</p>}
                      <ClaimAdjusted claim={c} />
                      {c.status === 'approved' && c.decided && <p className="mt-1 text-xs text-ink-500">Approved by {c.decided.by} · {whenAt(c.decided.at)}</p>}
                      {c.paid && <p className="mt-1 text-xs text-ink-500">Paid {whenAt(c.paid.at)}{c.paid.ref ? ` · ref. ${c.paid.ref}` : ''}</p>}
                      {editable && c.problems.map((p) => <p key={p} className="mt-1 text-sm font-medium text-amber-800">{p}</p>)}
                      <ClaimFlags claim={c} />
                    </div>
                    {c.receipt && <Receipt id={c.receipt} />}
                    <p className="shrink-0 text-right"><ClaimAmount claim={c} /></p>
                    {editable && (
                      <Menu
                        label={`More for the ${CLAIM_KIND_LABEL[c.kind]} claim of ${shortDate(c.date)}`}
                        items={[{ label: 'Edit', onSelect: () => setEditing(c) }, ...(c.problems.length === 0 ? [{ label: 'Send now', onSelect: () => void send([c.id]) }] : []), { label: 'Delete', danger: true, onSelect: () => void remove(c) }]}
                      />
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </>
      )}
      {editing && data && <ClaimDialog open onClose={() => setEditing(null)} claim={editing === 'new' ? null : editing} policy={data.policy} onSaved={() => void load()} />}
    </Page>
  )
}
