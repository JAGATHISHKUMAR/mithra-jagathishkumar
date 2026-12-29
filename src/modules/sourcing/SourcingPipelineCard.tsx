import { Link } from 'react-router'
import { Card } from '../../components/ui/Card'
import { SectionHeader } from '../../components/ui/SectionHeader'
import { officers } from '../../data/demo'
import { funnel, STAGE_META, STAGES } from './leadRules'
import { useLeads } from './useLeads'

/** Branch manager view of new-customer sourcing: leads per officer and stage, counted from the lead store. */
export function SourcingPipelineCard({ officerId }: { officerId?: string | null }) {
  const { leads } = useLeads()
  const rows = officers.filter((o) => !officerId || o.id === officerId).map((o) => ({ officer: o, counts: funnel(leads.filter((l) => l.officerId === o.id)) }))
  const total = funnel(leads.filter((l) => !officerId || l.officerId === officerId))
  const all = STAGES.reduce((a, s) => a + total[s], 0)
  const closed = total.applied + total.dropped
  return (
    <Card className="min-w-0 p-5">
      <SectionHeader
        title="New customer sourcing"
        subtitle={`${all} leads · ${total.applied} onboarding applications submitted${closed ? ` (${Math.round((total.applied / closed) * 100)}% of closed leads)` : ''}`}
        action={<Link to="/sourcing?scope=branch&stage=all" className="text-sm font-medium text-brand-700 hover:underline">Open sourcing</Link>}
      />
      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] text-sm">
          <caption className="sr-only">Leads per officer by stage</caption>
          <thead>
            <tr className="border-b border-line text-left text-xs text-ink-500">
              <th scope="col" className="py-2 pr-3 font-medium">Officer</th>
              {STAGES.map((s) => (
                <th key={s} scope="col" className="px-2 py-2 text-right font-medium">
                  <span className="inline-flex items-center gap-1"><span className="size-2 rounded-full" style={{ background: STAGE_META[s].colour }} aria-hidden />{STAGE_META[s].label.replace('Application submitted', 'Applied')}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {rows.map(({ officer, counts }) => (
              <tr key={officer.id} className="border-b border-line last:border-0">
                <th scope="row" className="py-2 pr-3 text-left font-medium">{officer.name}</th>
                {STAGES.map((s) => <td key={s} className={`px-2 text-right ${counts[s] ? '' : 'text-ink-500'}`}>{counts[s]}</td>)}
              </tr>
            ))}
          </tbody>
          {rows.length > 1 && (
            <tfoot className="tabular-nums">
              <tr className="border-t border-line font-semibold">
                <th scope="row" className="py-2 pr-3 text-left">Branch</th>
                {STAGES.map((s) => <td key={s} className="px-2 text-right">{total[s]}</td>)}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </Card>
  )
}
