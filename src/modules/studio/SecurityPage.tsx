import { Save } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { SectionHeader } from '../../components/ui/SectionHeader'
import { useToast } from '../../components/ui/useToast'
import { papi, PlatformApiError } from '../../services/platform/api'
import { useRoleLabels } from '../../services/platform/roleLabels'
import { Page, PageTitle, PlatformErrorNotice } from '../records/PlatformNotice'
import { inputCls } from '../sourcing/formStyles'
import { Labelled, Toggle } from './StudioShell'

const ROLES = ['org_admin', 'branch_manager', 'head_office', 'hr', 'field_officer'] as const
type SecRole = (typeof ROLES)[number]
type Policy = { idle_minutes: number | null; max_sessions: number | null; ip_ranges: string[]; ip_roles: SecRole[]; updated_by: string | null; updated_at: string | null }
type View = { policy: Policy; your_ip: string }

const IDLE = [null, 15, 30, 60, 120, 480] as const
const idleWords = (m: number | null) => (m === null ? 'Never (until the session ends after 30 days)' : m < 60 ? `${m} minutes` : `${m / 60} hour${m === 60 ? '' : 's'}`)

/** Admin → Security: sign-in rules for the whole organisation. */
export function SecurityPage() {
  const uid = useId()
  const toast = useToast()
  const ROLE_LABEL = useRoleLabels()
  const [view, setView] = useState<View | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [p, setP] = useState<Policy | null>(null)
  const [ranges, setRanges] = useState('')
  const [busy, setBusy] = useState(false)
  const [issues, setIssues] = useState<Record<string, string>>({})

  useEffect(() => {
    const ctrl = new AbortController()
    papi<View>('/security', { signal: ctrl.signal }).then(
      (v) => {
        setView(v)
        setP(v.policy)
        setRanges(v.policy.ip_ranges.join('\n'))
      },
      (e) => !ctrl.signal.aborted && setError(e),
    )
    return () => ctrl.abort()
  }, [])

  async function save() {
    if (!p) return
    setBusy(true)
    setIssues({})
    setError(null)
    try {
      const v = await papi<View>('/security', {
        method: 'PUT',
        body: { idle_minutes: p.idle_minutes, max_sessions: p.max_sessions, ip_ranges: ranges.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean), ip_roles: p.ip_roles },
      })
      setView(v)
      setP(v.policy)
      setRanges(v.policy.ip_ranges.join('\n'))
      toast.show('Saved. The rules apply from the next request each person makes.')
    } catch (e) {
      if (e instanceof PlatformApiError && e.issues.length) setIssues(Object.fromEntries(e.issues.map((i) => [i.path ?? '_', i.message])))
      setError(e)
    } finally {
      setBusy(false)
    }
  }

  const toggleRole = (r: SecRole, on: boolean) => p && setP({ ...p, ip_roles: on ? [...p.ip_roles, r] : p.ip_roles.filter((x) => x !== r) })

  return (
    <Page>
      <PageTitle
        title="Security"
        subtitle="How long people stay signed in, on how many devices, and from which networks"
        actions={p && <Button disabled={busy} onClick={() => void save()}><Save className="size-4" aria-hidden /> Save</Button>}
      />
      {error ? <div className="mb-4"><PlatformErrorNotice error={error} /></div> : null}
      {!p || !view ? (!error && <p role="status" className="text-sm text-ink-500">Loading…</p>) : (
        <div className="space-y-4">
          <Card className="p-4">
            <SectionHeader title="Sessions" subtitle="Applies to everyone in the organisation" />
            <div className="grid gap-4 sm:grid-cols-2">
              <Labelled label="Sign out after no use for" htmlFor={`${uid}-idle`} hint="Checked on the server, so a phone or browser left open stops working too." error={issues.idle_minutes}>
                <select id={`${uid}-idle`} value={p.idle_minutes ?? ''} onChange={(e) => setP({ ...p, idle_minutes: e.target.value ? Number(e.target.value) : null })} className={inputCls}>
                  {IDLE.map((m) => <option key={m ?? 'never'} value={m ?? ''}>{idleWords(m)}</option>)}
                </select>
              </Labelled>
              <Labelled label="Devices signed in at once, per person" htmlFor={`${uid}-dev`} hint="Signing in on one more device ends the oldest session." error={issues.max_sessions}>
                <select id={`${uid}-dev`} value={p.max_sessions ?? ''} onChange={(e) => setP({ ...p, max_sessions: e.target.value ? Number(e.target.value) : null })} className={inputCls}>
                  <option value="">No limit</option>
                  {[1, 2, 3, 5].map((n) => <option key={n} value={n}>{n} device{n === 1 ? '' : 's'}</option>)}
                </select>
              </Labelled>
            </div>
            <p className="mt-3 text-xs text-ink-500">When a session ends this way (or you sign someone out everywhere in Users), MITHRA clears what it kept on that device when it next connects.</p>
          </Card>

          <Card className="p-4">
            <SectionHeader title="Office networks" subtitle="Only allow some roles from your office or VPN" />
            <Labelled label="Allowed addresses and ranges" htmlFor={`${uid}-ip`} hint={`One per line: an address (203.0.113.7, 2001:db8::7) or a range (10.20.0.0/16, 2001:db8::/48). Empty: any network. Your address now: ${view.your_ip || 'unknown'}.`} error={issues.ip_ranges}>
              <textarea id={`${uid}-ip`} rows={4} value={ranges} onChange={(e) => setRanges(e.target.value)} className={`${inputCls} font-mono`} placeholder={'203.0.113.0/24\n2001:db8:10::/48'} aria-invalid={!!issues.ip_ranges} />
            </Labelled>
            <fieldset className="mt-4">
              <legend className="text-sm font-medium">Applies to</legend>
              <p className="text-xs text-ink-500">Field roles usually work on mobile data, so they are left out unless they only ever work from the office.</p>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                {ROLES.map((r) => <Toggle key={r} id={`${uid}-r-${r}`} checked={p.ip_roles.includes(r)} onChange={(v) => toggleRole(r, v)} label={ROLE_LABEL[r]} />)}
              </div>
              {issues.ip_roles && <p className="mt-1 text-xs font-medium text-status-overdue">{issues.ip_roles}</p>}
            </fieldset>
            <p className="mt-3 text-xs text-ink-500">You cannot save a list that leaves out your own address while it applies to your role, so you cannot lock yourself out.</p>
          </Card>

          <Card className="p-4">
            <SectionHeader title="Always on" subtitle="Built in, for every organisation" />
            <ul className="list-disc space-y-1 pl-5 text-sm text-ink-700">
              <li>Passwords are stored as salted scrypt hashes; sessions and keys only as SHA-256 hashes.</li>
              <li>Repeated wrong passwords are slowed down; sign-in by Google or an SMS code needs no password at all.</li>
              <li>Each portal lets in only its own roles; roles and access decide every record and screen on the server.</li>
              <li>Every change to setup, users, roles and security is in the audit log.</li>
              <li>Keys for other systems are shown once, limited to their record types, and can be revoked.</li>
            </ul>
          </Card>
          {p.updated_at && <p className="text-xs text-ink-500">Last changed {new Date(p.updated_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}.</p>}
        </div>
      )}
    </Page>
  )
}
