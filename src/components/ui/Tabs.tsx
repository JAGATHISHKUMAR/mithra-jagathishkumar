/** Page tabs. The caller keeps the chosen tab (usually in the address, so a link opens the same tab). */
export function Tabs<T extends string>({ label, tabs, value, onChange }: { label: string; tabs: { id: T; label: string; count?: number }[]; value: T; onChange: (id: T) => void }) {
  return (
    <div role="tablist" aria-label={label} className="mb-4 flex gap-1 overflow-x-auto [scrollbar-width:none] border-b border-line">
      {tabs.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          id={`tab-${t.id}`}
          aria-selected={value === t.id}
          aria-controls={`panel-${t.id}`}
          onClick={() => onChange(t.id)}
          className={`flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2 text-sm font-medium ${value === t.id ? 'border-brand-600 text-brand-700' : 'border-transparent text-ink-500 hover:text-ink-900'}`}
        >
          {t.label}
          {t.count !== undefined && <span className="rounded-full bg-canvas px-1.5 text-xs tabular-nums text-ink-500">{t.count}</span>}
        </button>
      ))}
    </div>
  )
}
