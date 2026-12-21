import { useEffect, useState } from 'react'
import { Card } from '../../components/ui/Card'
import { SectionHeader } from '../../components/ui/SectionHeader'
import { phraseBriefing, type PhrasedBriefing } from '../../services/ai/api'
import type { Recommendation } from '../../services/ai/briefing'

/**
 * Daily briefing. The facts always come from the rule-based briefing; when the MITHRA API has an
 * AI provider, the same facts are rephrased by it, and the rule-based lines stay one click away.
 */
export function BriefingCard({ officerName, facts, next }: { officerName: string; facts: string[]; next: { subject: string; rec: Recommendation } | null }) {
  const [phrased, setPhrased] = useState<{ key: string; value: PhrasedBriefing } | null>(null)
  const [showFacts, setShowFacts] = useState(false)
  const nextVisit = next ? { subject: next.subject, reasons: next.rec.reasons } : null
  const key = JSON.stringify({ facts, nextVisit })

  useEffect(() => {
    const ctrl = new AbortController()
    // Rebuilt from `key` so the request only repeats when the facts change.
    const input = JSON.parse(key) as Pick<Parameters<typeof phraseBriefing>[0], 'facts' | 'nextVisit'>
    phraseBriefing({ officerName, ...input }, ctrl.signal).then((value) => {
      if (value && !ctrl.signal.aborted) setPhrased({ key, value })
    })
    return () => ctrl.abort()
  }, [key, officerName])

  const ai = phrased?.key === key ? phrased.value : null
  const lines = ai && !showFacts ? ai.lines : facts

  return (
    <Card className="p-5">
      <SectionHeader
        title="Daily briefing"
        subtitle={ai ? (showFacts ? 'Rule-based facts' : `Phrased by AI (${ai.model}) from the rule-based facts`) : 'Rule-based (AI provider not configured)'}
        action={ai && (
          <button onClick={() => setShowFacts((v) => !v)} className="text-xs font-medium text-brand-700 hover:underline">
            {showFacts ? 'Show AI version' : 'Show facts'}
          </button>
        )}
      />
      <ul className="space-y-2">
        {lines.map((line) => (
          <li key={line} className="flex gap-2 text-sm text-ink-700">
            <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-brand-500" aria-hidden />
            {line}
          </li>
        ))}
      </ul>
    </Card>
  )
}
