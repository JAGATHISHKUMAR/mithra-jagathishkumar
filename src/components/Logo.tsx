export function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <img src="/favicon.svg" alt="" className="size-9 rounded-xl" />
      <div className="leading-tight">
        <p className="text-lg font-bold tracking-tight text-ink-900">MITHRA</p>
        {!compact && <p className="text-[11px] text-ink-500">மித்ரா · मित्रा</p>}
      </div>
    </div>
  )
}
