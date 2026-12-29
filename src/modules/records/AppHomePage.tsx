import { LayoutGrid, MapPin, Plus, Sparkles } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router'
import type { ObjectDef, Snapshot } from '../../../shared/metadata.ts'
import { ButtonLink } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { EmptyState } from '../../components/ui/EmptyState'
import { useAuth } from '../../services/auth/authContext'
import { useMyAccess } from '../../services/platform/useMyAccess'
import { accessFor } from '../../../shared/access.ts'
import { papi } from '../../services/platform/api'
import { ObjectIcon } from './ObjectIcon'
import { Page, PageTitle, WithSnapshot } from './PlatformNotice'

type Stats = { records_by_object: Record<string, number> }

function useCounts(seq: number) {
  const [counts, setCounts] = useState<Record<string, number> | null>(null)
  useEffect(() => {
    const ctrl = new AbortController()
    papi<Stats>('/records/counts', { signal: ctrl.signal }).then((s) => setCounts(s.records_by_object), () => {})
    return () => ctrl.abort()
  }, [seq])
  return counts
}

function ObjectTile({ o, count }: { o: ObjectDef; count: number | undefined }) {
  const access = useMyAccess()
  const canAdd = !access || accessFor(access, o.api_name).add
  return (
    <Card className="flex flex-col p-4">
      <Link to={`/o/${o.api_name}`} className="flex items-center gap-3 rounded-lg hover:text-brand-700">
        <ObjectIcon icon={o.icon} color={o.color} />
        <div className="min-w-0">
          <p className="truncate font-semibold">{o.plural_label}</p>
          <p className="text-xs text-ink-500">
            {count === undefined ? '…' : `${count} ${count === 1 ? 'record' : 'records'}`}
            {o.behaviors.location_aware && <span className="ml-1.5 inline-flex items-center gap-0.5"><MapPin className="size-3" aria-hidden /> on map</span>}
          </p>
        </div>
      </Link>
      {o.description && <p className="mt-2 line-clamp-2 text-sm text-ink-500">{o.description}</p>}
      <div className="mt-auto flex gap-2 pt-3">
        <ButtonLink variant="secondary" className="!px-3 !py-1.5" to={`/o/${o.api_name}`}>Open</ButtonLink>
        {canAdd && <ButtonLink variant="ghost" className="!px-3 !py-1.5" to={`/o/${o.api_name}/new`}><Plus className="size-4" aria-hidden /> New</ButtonLink>}
      </div>
    </Card>
  )
}

export function AppHomePage() {
  const { app = '' } = useParams()
  return <WithSnapshot>{(snap) => <AppHome snap={snap} app={app} />}</WithSnapshot>
}

function AppHome({ snap, app }: { snap: Snapshot; app: string }) {
  const a = snap.apps.find((x) => x.api_name === app)
  const counts = useCounts(snap.seq)
  const { canConfigure } = useAuth()
  const access = useMyAccess()
  if (!a)
    return (
      <Page>
        <EmptyState icon={LayoutGrid} title="This app is not published" as="h1">
          There is no app called “{app}”.{' '}
          {canConfigure ? <><Link to="/studio/templates" className="font-medium text-brand-700 hover:underline">Install a template</Link> or build one in the Studio.</> : 'Ask your org admin to publish it.'}
        </EmptyState>
      </Page>
    )
  const objects = a.objects.map((n) => snap.objects[n]).filter((o): o is ObjectDef => !!o && (!access || accessFor(access, o.api_name).see !== 'none'))
  return (
    <Page>
      <PageTitle icon={<ObjectIcon icon={a.icon ?? 'box'} color={a.color} size="lg" />} title={a.label} subtitle={a.description} />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {objects.map((o) => <ObjectTile key={o.api_name} o={o} count={counts?.[o.api_name]} />)}
      </div>
    </Page>
  )
}

/** /o: every published object. */
export function ObjectsIndexPage() {
  return <WithSnapshot>{(snap) => <ObjectsIndex snap={snap} />}</WithSnapshot>
}

function ObjectsIndex({ snap }: { snap: Snapshot }) {
  const counts = useCounts(snap.seq)
  const { canConfigure } = useAuth()
  const access = useMyAccess()
  // Record types the person's role cannot see are left out (Roles & access).
  const objects = Object.values(snap.objects).filter((o) => !access || accessFor(access, o.api_name).see !== 'none').sort((a, b) => a.plural_label.localeCompare(b.plural_label))
  return (
    <Page>
      <PageTitle title="All records" subtitle="Everything your team keeps, by kind" />
      {objects.length === 0 ? (
        <Card>
          <EmptyState icon={Sparkles} title="Nothing published yet">
            {canConfigure ? 'Start from a template (BFSI field collection, inspections) or create your own record type in Admin.' : 'Your org admin has not published anything yet.'}
            {canConfigure && (
              <div className="mt-3 flex justify-center gap-2">
                <ButtonLink to="/studio/templates">Browse templates</ButtonLink>
                <ButtonLink variant="secondary" to="/studio/objects">Create an object</ButtonLink>
              </div>
            )}
          </EmptyState>
        </Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {objects.map((o) => <ObjectTile key={o.api_name} o={o} count={counts?.[o.api_name]} />)}
        </div>
      )}
    </Page>
  )
}
