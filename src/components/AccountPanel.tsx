import { LogIn, LogOut } from 'lucide-react'
import { useId, useState } from 'react'
import { CURRENT_OFFICER_ID, officers } from '../data/demo'
import { useFieldData } from '../data/fieldDataContext'
import { getBranch, getOfficer } from '../data/selectors'
import { useAuth } from '../services/auth/authContext'
import { useRoleLabels } from '../services/platform/roleLabels'
import { SyntheticBadge } from './ui/SyntheticBadge'

const initialsOf = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join('')

/**
 * Who is signed in, whose day the field screens show, and sign out. Admins, managers and the demo pick the
 * officer; a field officer always sees their own day.
 */
export function AccountPanel({ compact = false, showOfficer = true }: { compact?: boolean; showOfficer?: boolean }) {
  const { mode, user, role, signOut, goToSignIn } = useAuth()
  const { canChooseOfficer, setViewAs } = useFieldData()
  const [busy, setBusy] = useState(false)
  const uid = useId()
  const ROLE_LABEL = useRoleLabels()
  const officer = getOfficer(CURRENT_OFFICER_ID)
  const branch = officer ? getBranch(officer.branchId) : undefined
  const name = user?.name ?? 'Demo'
  const subtitle = mode === 'demo' ? 'Not signed in' : role !== 'demo' ? ROLE_LABEL[role] : ''

  return (
    <div className={compact ? '' : 'rounded-xl border border-line p-3'}>
      <div className="flex items-center gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-ink-950 text-xs font-semibold text-white" aria-hidden>{initialsOf(name)}</span>
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold">{name}</p>
          {/* Signed in: the person's own organisation. The demo: its synthetic branch. */}
          <p className="truncate text-xs text-ink-500">{[subtitle, mode === 'demo' ? branch?.name : (user?.org?.name ?? branch?.name)].filter(Boolean).join(' · ')}</p>
        </div>
      </div>
      {!showOfficer ? null : canChooseOfficer && officers.length > 0 ? (
        <div className="mt-3">
          <label htmlFor={`${uid}-o`} className="text-xs font-medium text-ink-500">Field screens show</label>
          <select id={`${uid}-o`} value={CURRENT_OFFICER_ID} onChange={(e) => setViewAs(e.target.value)} className="mt-1 w-full rounded-lg border border-line bg-surface px-2 py-1.5 text-sm">
            {officers.map((o) => (
              <option key={o.id} value={o.id}>{o.name} ({o.id})</option>
            ))}
          </select>
        </div>
      ) : (
        officer && role === 'field_officer' && <p className="mt-2 text-xs text-ink-500">Signed in as officer {officer.name} ({officer.id})</p>
      )}
      <SyntheticBadge className="mt-3" />
      {mode === 'demo' ? (
        <button onClick={goToSignIn} className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg border border-line px-3 py-1.5 text-sm font-medium text-ink-700 hover:bg-canvas">
          <LogIn className="size-4" aria-hidden /> Sign in
        </button>
      ) : (
        <button
          onClick={() => {
            setBusy(true)
            void signOut()
          }}
          disabled={busy}
          className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg border border-line px-3 py-1.5 text-sm font-medium text-ink-700 hover:bg-canvas disabled:opacity-50"
        >
          <LogOut className="size-4" aria-hidden /> Sign out
        </button>
      )}
    </div>
  )
}
