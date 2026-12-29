import { useState } from 'react'
import { BREAKDOWN_KEYS, BREAKDOWN_META, type OfficerRow } from './teamStats'

type Hover = { officer: string; label: string; value: number; total: number; x: number; y: number }

/**
 * Today's work per officer as horizontal stacked bars on one shared scale (the largest workload).
 * Status colours always appear with the legend; exact numbers are in the table below the chart.
 */
export function TeamChart({ rows, onSelect, selected }: { rows: OfficerRow[]; onSelect?: (officerId: string) => void; selected?: string | null }) {
  const [hover, setHover] = useState<Hover | null>(null)
  const max = Math.max(1, ...rows.map((r) => r.assigned))

  return (
    <div className="relative" onMouseLeave={() => setHover(null)}>
      <ul className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-700" aria-label="Legend">
        {BREAKDOWN_KEYS.map((k) => (
          <li key={k} className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-sm" style={{ background: BREAKDOWN_META[k].colour }} aria-hidden />
            {BREAKDOWN_META[k].label}
          </li>
        ))}
      </ul>

      <div className="space-y-2.5">
        {rows.map((r) => {
          const segs = BREAKDOWN_KEYS.map((k) => ({ k, v: r.breakdown[k] })).filter((s) => s.v > 0)
          const active = selected === r.officer.id
          return (
            <button
              key={r.officer.id}
              type="button"
              onClick={() => onSelect?.(r.officer.id)}
              aria-pressed={active}
              aria-label={`${r.officer.name}: ${r.assigned} tasks today, ${BREAKDOWN_KEYS.map((k) => `${r.breakdown[k]} ${BREAKDOWN_META[k].label.toLowerCase()}`).join(', ')}. Show on map.`}
              className={`grid w-full grid-cols-[7.5rem_1fr_4.5rem] items-center gap-3 rounded-lg px-1.5 py-1 text-left hover:bg-canvas sm:grid-cols-[9rem_1fr_5rem] ${active ? 'bg-brand-50' : ''}`}
            >
              <span className="truncate text-sm font-medium text-ink-900">{r.officer.name}</span>
              <span className="flex h-4 items-stretch gap-[2px]" style={{ width: `${(r.assigned / max) * 100}%` }} aria-hidden>
                {segs.length === 0 && <span className="text-xs text-ink-500">No tasks</span>}
                {segs.map((s, i) => (
                  <span
                    key={s.k}
                    className={i === segs.length - 1 ? 'rounded-r-[4px]' : ''}
                    style={{ flexGrow: s.v, flexBasis: 0, background: BREAKDOWN_META[s.k].colour, minWidth: 4 }}
                    onMouseMove={(e) => {
                      const box = (e.currentTarget.closest('.relative') as HTMLElement).getBoundingClientRect()
                      setHover({ officer: r.officer.name, label: BREAKDOWN_META[s.k].label, value: s.v, total: r.assigned, x: e.clientX - box.left, y: e.clientY - box.top })
                    }}
                  />
                ))}
              </span>
              <span className="text-right text-xs tabular-nums text-ink-500">
                {r.breakdown.completed}/{r.assigned} done
              </span>
            </button>
          )
        })}
      </div>

      {hover && (
        <div
          role="tooltip"
          className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-[calc(100%+10px)] whitespace-nowrap rounded-lg bg-ink-950 px-2.5 py-1.5 text-xs text-white shadow-card"
          style={{ left: hover.x, top: hover.y }}
        >
          <span className="font-medium">{hover.officer}</span> · {hover.label}: {hover.value} of {hover.total}
        </div>
      )}
    </div>
  )
}
