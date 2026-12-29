import { PoweredBy } from './PoweredBy'

export function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <img src="/favicon.svg" alt="" className="size-9 rounded-xl" />
      <div className="leading-tight">
        <p className="font-display text-lg font-bold tracking-tight text-ink-900">MITHRA</p>
        <p className={`whitespace-nowrap text-[11px] text-ink-500 ${compact ? 'hidden min-[420px]:block' : ''}`} title="மித்ரா · मित्रा"><PoweredBy /></p>
      </div>
    </div>
  )
}
