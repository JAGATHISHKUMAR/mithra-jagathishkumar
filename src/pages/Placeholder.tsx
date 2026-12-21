import { Construction } from 'lucide-react'
import { Card } from '../components/ui/Card'
import { EmptyState } from '../components/ui/EmptyState'

/** Clearly labelled placeholder for modules scheduled in later phases. */
export function Placeholder({ title, phase, children }: { title: string; phase: string; children: string }) {
  return (
    <div className="mx-auto max-w-5xl p-4 lg:p-8">
      <h1 className="mb-4 text-2xl font-semibold tracking-tight">{title}</h1>
      <Card>
        <EmptyState icon={Construction} title={`Not built yet: planned for ${phase}`}>{children}</EmptyState>
      </Card>
    </div>
  )
}
