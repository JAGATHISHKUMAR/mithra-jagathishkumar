import type { ReactNode } from 'react'

export function SectionHeader({ title, subtitle, action }: { title: string; subtitle?: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-3 flex items-end justify-between gap-3">
      <div>
        <h2 className="text-base font-semibold text-ink-900">{title}</h2>
        {subtitle && <p className="text-sm text-ink-500">{subtitle}</p>}
      </div>
      {action}
    </div>
  )
}

/** One line above a list that says what is in it ("12 people · 3 admins · 1 switched off"). */
export function SummaryLine({ parts }: { parts: (string | false | null | undefined)[] }) {
  const shown = parts.filter(Boolean)
  if (!shown.length) return null
  return <p className="mb-3 text-sm text-ink-700">{shown.join(' · ')}</p>
}
