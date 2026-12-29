import { MapPinned } from 'lucide-react'
import { useState } from 'react'
import { AreaSheet } from './AreaSheet'
import { useLenses } from './locationApi'

/** "Is the area around this record good?": the area check from a record's own page, with or without a map. */
export function CheckAreaButton({ at, name }: { at: { lat: number; lng: number }; name: string }) {
  const lenses = useLenses()
  const [open, setOpen] = useState(false)
  if (!lenses?.lenses.length) return null
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-2 text-sm font-medium text-brand-700 hover:bg-canvas">
        <MapPinned className="size-4" aria-hidden /> Check the area around {name}
      </button>
      <AreaSheet at={open ? at : null} lenses={lenses} onClose={() => setOpen(false)} title={`The area around ${name}`} />
    </>
  )
}
