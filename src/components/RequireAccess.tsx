import { Lock } from 'lucide-react'
import type { ReactNode } from 'react'
import { allowed, type Access } from '../layouts/nav'
import { useAuth } from '../services/auth/authContext'
import { ButtonLink } from './ui/Button'
import { Card } from './ui/Card'
import { EmptyState } from './ui/EmptyState'

const WHO: Record<Access, string> = {
  manage: 'branch managers and org admins',
  configure: 'org admins',
  platform: 'signed-in users',
}

/**
 * Hides a page from people whose role cannot use it. The server enforces the same rules; this only spares
 * them a page full of "not allowed" errors.
 */
export function RequireAccess({ allow, children }: { allow: Access; children: ReactNode }) {
  const auth = useAuth()
  if (allowed({ allow }, auth)) return children
  return (
    <div className="mx-auto max-w-5xl p-4 lg:p-8">
      <Card>
        <EmptyState icon={Lock} title="You can’t open this page" as="h1">
          <p>This page is for {WHO[allow]}.{auth.mode === 'demo' ? ' Sign in to use it.' : ' Ask your org admin if you need it.'}</p>
          <ButtonLink to="/today" variant="secondary" className="mt-4">Go to the dashboard</ButtonLink>
        </EmptyState>
      </Card>
    </div>
  )
}
