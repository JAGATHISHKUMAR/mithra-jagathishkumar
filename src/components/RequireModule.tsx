import { PackageOpen } from 'lucide-react'
import type { ReactNode } from 'react'
import { useAuth } from '../services/auth/authContext'
import { useModules } from '../services/platform/useModules'
import { ButtonLink } from './ui/Button'
import { Card } from './ui/Card'
import { EmptyState } from './ui/EmptyState'

const MODULE_LABEL = { bfsi: 'BFSI Field Collection (microfinance)' } as const

/**
 * Pages that belong to one industry module, such as the microfinance customer screens. An organisation that does
 * not run that module never sees them: it gets this note instead of another industry's records.
 */
export function RequireModule({ module, children }: { module: keyof typeof MODULE_LABEL; children: ReactNode }) {
  const modules = useModules()
  const { canConfigure } = useAuth()
  if (modules[module]) return children
  return (
    <div className="mx-auto max-w-5xl p-4 lg:p-8">
      <Card>
        <EmptyState icon={PackageOpen} title="Not part of your organisation’s modules" as="h1">
          <p>This page belongs to the {MODULE_LABEL[module]} module, which your organisation does not use. Your work from every module you do use is on Today and My work.</p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <ButtonLink to="/today">Go to Today</ButtonLink>
            {canConfigure && <ButtonLink to="/studio/templates" variant="secondary">See modules</ButtonLink>}
          </div>
        </EmptyState>
      </Card>
    </div>
  )
}
