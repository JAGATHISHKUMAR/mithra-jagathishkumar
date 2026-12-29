import { LogOut, MonitorSmartphone } from 'lucide-react'
import { Logo } from '../../components/Logo'
import { Button } from '../../components/ui/Button'
import { portalLink } from '../../services/auth/portal'
import type { SessionUser } from '../../services/auth/session'
import { isStaff } from '../../../shared/portals.ts'

/**
 * The phone app is for the field and for managers, head office and HR. Setting up the organisation (Admin) and
 * MITHRA's own console are web apps: an org admin who signs in on the phone is shown where to go instead.
 */
export function WebOnly({ user, onSignOut }: { user: SessionUser; onSignOut: () => void }) {
  const link = portalLink(isStaff(user.role) ? 'console' : 'admin')
  return (
    <div className="grid min-h-dvh place-items-center bg-canvas px-4 py-10">
      <div className="w-full max-w-sm text-center">
        <div className="mb-6 flex justify-center"><Logo /></div>
        <MonitorSmartphone className="mx-auto size-10 text-brand-600" aria-hidden />
        <h1 className="mt-3 text-xl font-semibold">{isStaff(user.role) ? 'The MITHRA Console' : 'MITHRA Admin'} is a web app</h1>
        <p className="mt-2 text-sm text-ink-700">
          Hello {user.name.split(/\s+/)[0]}. Setting up your organisation, its people and its plan is done on a computer, in a browser{link.startsWith('http') ? ':' : '.'}
        </p>
        {link.startsWith('http') && <p className="mt-2 break-all rounded-lg bg-surface px-3 py-2 font-mono text-sm ring-1 ring-line">{link}</p>}
        <p className="mt-3 text-sm text-ink-500">This app is for field teams, managers, head office and HR.</p>
        <Button variant="secondary" className="mt-5" onClick={onSignOut}><LogOut className="size-4" aria-hidden /> Sign out and use another account</Button>
      </div>
    </div>
  )
}
