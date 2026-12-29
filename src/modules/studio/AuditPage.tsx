import { Loader2, ScrollText } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { Card } from '../../components/ui/Card'
import { EmptyState } from '../../components/ui/EmptyState'
import { papi } from '../../services/platform/api'
import { useMetadata } from '../../services/platform/metadataContext'
import { formatDateTime } from '../records/formatText'
import { Page, PageTitle, PlatformErrorNotice } from '../records/PlatformNotice'

type Entry = { audit_id: number; actor: string; actor_name: string | null; action: string; component_type: string | null; component_key: string | null; from_version: number | null; to_version: number | null; changeset_id: string | null; changeset_title: string | null; detail: Record<string, unknown> | null; at: string }

const ACTION: Record<string, string> = {
  'component.create': 'Created',
  'component.update': 'Changed',
  'component.delete': 'Deleted',
  'changeset.applied': 'Published changes',
  'template.sample_data': 'Added synthetic sample records',
  'auth.setup': 'Created the first org admin',
  'auth.user_created': 'Added a user',
  'auth.user_updated': 'Changed a user',
  'auth.password_reset': 'Set a new password for a user',
  'automation.switched_off': 'Switched an automation off',
  'automation.switched_on': 'Switched an automation on',
  'automation.replayed': 'Replayed an automation run',
  'auth.signed_out_everywhere': 'Signed a user out everywhere',
  'access.role_created': 'Added a role',
  'access.role_changed': 'Changed a role',
  'access.role_deleted': 'Deleted a role',
  'access.person_role_set': 'Gave a person a role',
  'org.place_added': 'Added a place',
  'org.place_changed': 'Changed a place',
  'org.person_placed': 'Placed a person in the organisation',
  'org.vertical_added': 'Added a business line',
  'org.vertical_changed': 'Changed a business line',
  'org.settings_changed': 'Changed the organisation settings',
  'org.config_applied': 'Applied an organisation setup',
  'org.preset_applied': 'Set up the organisation for its industry',
  'org.uploaded': 'Uploaded a file of places or people',
  'security.updated': 'Changed the security settings',
  'api_key.created': 'Created an API key',
  'api_key.revoked': 'Revoked an API key',
  'people.policy_changed': 'Changed the pay rules',
}

/** Events without their own sentence still read as words: "library.added" → "Library: added". */
const words = (action: string) => {
  const [area, ...rest] = action.split('.')
  const text = `${area}: ${rest.join(' ')}`.replaceAll('_', ' ')
  return text[0].toUpperCase() + text.slice(1)
}

/** Append-only record of every configuration change (Bible §7.13). */
export function AuditPage() {
  const { snap } = useMetadata()
  const [entries, setEntries] = useState<Entry[] | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const ctrl = new AbortController()
    papi<{ entries: Entry[] }>('/metadata/audit?limit=300', { signal: ctrl.signal }).then((r) => { setEntries(r.entries); setError(null) }, (e) => !ctrl.signal.aborted && setError(e))
    return () => ctrl.abort()
  }, [attempt, snap?.seq])

  return (
    <Page wide>
      <PageTitle title="Audit log" subtitle="Every published change and user change, and who made it. Entries cannot be edited." />
      {error ? <PlatformErrorNotice error={error} onRetry={() => setAttempt((a) => a + 1)} /> : null}
      {!entries && !error && <p role="status" className="flex items-center gap-2 text-sm text-ink-500"><Loader2 className="size-4 animate-spin" aria-hidden /> Loading…</p>}
      {entries && entries.length === 0 && <Card><EmptyState icon={ScrollText} title="Nothing recorded yet">Entries appear when changes are published.</EmptyState></Card>}
      {entries && entries.length > 0 && (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-canvas text-left text-xs font-semibold uppercase tracking-wide text-ink-500">
                <tr>
                  <th scope="col" className="px-4 py-2.5">When</th>
                  <th scope="col" className="px-4 py-2.5">Who</th>
                  <th scope="col" className="px-4 py-2.5">What</th>
                  <th scope="col" className="px-4 py-2.5">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {entries.map((e) => (
                  <tr key={e.audit_id}>
                    <td className="whitespace-nowrap px-4 py-2 align-top text-ink-500">{formatDateTime(e.at)}</td>
                    <td className="whitespace-nowrap px-4 py-2 align-top">{e.actor_name ?? (e.actor === 'system' ? 'System' : e.actor)}</td>
                    <td className="px-4 py-2 align-top font-medium">{ACTION[e.action] ?? words(e.action)}{e.detail?.cascade ? ' (with its record type)' : ''}</td>
                    <td className="max-w-96 px-4 py-2 align-top text-ink-700">
                      {typeof e.detail?.name === 'string' && <p>{e.detail.name}</p>}
                      {e.component_type && <p className="truncate">{e.component_type.replaceAll('_', ' ')} · <span className="font-mono text-xs">{e.component_key}</span>{e.from_version || e.to_version ? <span className="tabular-nums text-ink-500"> · version {e.from_version ?? '–'} → {e.to_version ?? '–'}</span> : null}</p>}
                      {e.changeset_id && <p className="truncate">Published in <Link className="text-brand-700 hover:underline" to={`/studio/changesets/${e.changeset_id}`}>{e.changeset_title ?? e.changeset_id}</Link></p>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </Page>
  )
}
