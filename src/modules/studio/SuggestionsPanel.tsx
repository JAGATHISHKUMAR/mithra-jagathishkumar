import { Bot, Check, Lightbulb, Loader2, Plus, ShieldCheck, Zap } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import type { ComponentDef } from '../../../shared/metadata.ts'
import { Card } from '../../components/ui/Card'
import { papi } from '../../services/platform/api'
import { useMetadata } from '../../services/platform/metadataContext'
import { useDraft } from './draft'

type Suggestion = { id: string; kind: 'rule' | 'automation'; title: string; why: string; object: string; components: ComponentDef[] }
type Result = { industry: { id: string; label: string; source: 'installed' | 'account' } | null; suggestions: Suggestion[]; ai_ideas: string[]; ai: boolean }

/**
 * Logic suggested for the organisation's industry, or before one is installed, for the module its account was
 * set up with. Each says why it helps; "Add" stages it for review like any change. AI Builder ideas go further.
 */
export function SuggestionsPanel({ objectLabel }: { objectLabel: (api: string) => string }) {
  const { snap } = useMetadata()
  const draft = useDraft()
  const [data, setData] = useState<Result | null>(null)
  const [adding, setAdding] = useState<string | null>(null)
  const staged = new Set(draft.items.map((i) => i.key))

  useEffect(() => {
    const ctrl = new AbortController()
    papi<Result>('/builder/suggestions', { signal: ctrl.signal }).then(setData, () => undefined)
    return () => ctrl.abort()
  }, [snap?.seq])

  if (!data?.industry || (!data.suggestions.length && !data.ai_ideas.length)) return null
  const add = async (sg: Suggestion) => {
    setAdding(sg.id)
    await draft.stage(sg.components)
    setAdding(null)
  }

  return (
    <Card className="mb-4 border-brand-100 bg-brand-50/40 p-5">
      <h2 className="flex items-center gap-2 font-semibold"><Lightbulb className="size-5 text-brand-700" aria-hidden /> Suggested for {data.industry.label}</h2>
      <p className="mt-0.5 text-sm text-ink-700">
        {data.industry.source === 'account' ? 'Your account was set up for this module. ' : ''}Common logic for this kind of field work, each with the reason. Adding one puts it in your draft; nothing changes until you publish.
      </p>
      {data.suggestions.length > 0 && (
        <ul className="mt-3 grid gap-2 md:grid-cols-2">
          {data.suggestions.map((sg) => {
            const done = sg.components.every((c) => staged.has(`${(c as { object: string }).object}.${c.api_name}`))
            const Icon = sg.kind === 'rule' ? ShieldCheck : Zap
            return (
              <li key={sg.id} className="flex items-start gap-3 rounded-xl bg-surface p-3 ring-1 ring-line">
                <Icon className={`mt-0.5 size-4 shrink-0 ${sg.kind === 'rule' ? 'text-brand-700' : 'text-amber-600'}`} aria-hidden />
                <span className="min-w-0 flex-1 text-sm">
                  <span className="block font-medium">{sg.title}</span>
                  <span className="block text-ink-700">{sg.why}</span>
                  <span className="block text-xs text-ink-500">{sg.kind === 'rule' ? 'Check' : 'Automation'} on {objectLabel(sg.object)}</span>
                </span>
                {done ? (
                  <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-green-800"><Check className="size-3.5" aria-hidden /> Added</span>
                ) : (
                  <button type="button" onClick={() => void add(sg)} disabled={!!adding || draft.busy} className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs font-semibold text-brand-700 hover:bg-brand-50 disabled:opacity-60">
                    {adding === sg.id ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Plus className="size-3.5" aria-hidden />} Add
                  </button>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {data.ai_ideas.length > 0 && (
        <div className="mt-4">
          <p className="flex items-center gap-1.5 text-sm font-medium"><Bot className="size-4 text-violet-700" aria-hidden /> Ask the AI Builder{data.ai ? '' : ' (works without AI too, from rules)'}</p>
          <ul className="mt-1.5 flex flex-wrap gap-1.5">
            {data.ai_ideas.map((idea) => (
              <li key={idea}>
                <Link to={`/studio/builder?prompt=${encodeURIComponent(idea)}`} className="inline-block rounded-full bg-surface px-3 py-1 text-xs text-ink-900 ring-1 ring-line hover:ring-violet-400">{idea}</Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  )
}
