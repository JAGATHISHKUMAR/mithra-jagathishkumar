import { ArrowRight, LogOut, ShieldAlert } from 'lucide-react'
import { useNavigate } from 'react-router'
import { Logo } from '../../components/Logo'
import { Button } from '../../components/ui/Button'
import { homePortalOf, PORTALS, type PortalId } from '../../services/auth/portal'
import type { SessionUser } from '../../services/auth/session'

const ROLE: Record<SessionUser['role'], string> = { super_admin: 'MITHRA staff', billing: 'MITHRA finance staff', org_admin: 'organisation admin', branch_manager: 'manager', head_office: 'head office', hr: 'HR', field_officer: 'field user' }

/**
 * Someone signed in opened another portal's link: an operator opened a customer's link, or a field user the
 * admin's. Say whose page it is and offer their own portal, or signing out to use another account here.
 */
export function WrongPortal({ portal, user, onSignOut }: { portal: PortalId; user: SessionUser; onSignOut: () => void }) {
  const navigate = useNavigate()
  const own = PORTALS[homePortalOf(user.role)]
  return (
    <div className="grid min-h-dvh place-items-center bg-canvas px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex justify-center">
          <Logo />
        </div>
        <div className="rounded-2xl border border-line bg-surface p-6 shadow-card">
          <ShieldAlert className="size-6 text-amber-600" aria-hidden />
          <h1 className="mt-3 text-lg font-semibold text-ink-900">This is {PORTALS[portal].title}</h1>
          <p className="mt-1 text-sm text-ink-500">
            It is for {PORTALS[portal].audience}. You are signed in as {user.name} ({ROLE[user.role]}), so yours is {own.title}.
          </p>
          <div className="mt-5 flex flex-col gap-2">
            <Button onClick={() => navigate(own.home, { replace: true })}>
              Go to {own.title} <ArrowRight className="size-4" aria-hidden />
            </Button>
            <Button variant="secondary" onClick={onSignOut}>
              <LogOut className="size-4" aria-hidden /> Sign out to use another account
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}
