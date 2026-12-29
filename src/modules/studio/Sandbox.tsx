import { AlertTriangle, ArrowLeftRight, FlaskConical, Loader2, RotateCcw, Upload } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { COMPONENT_TYPES, type ComponentType } from '../../../shared/metadata.ts'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { Dialog } from '../../components/ui/Dialog'
import { SectionHeader } from '../../components/ui/SectionHeader'
import { useAuth } from '../../services/auth/authContext'
import type { Session } from '../../services/auth/session'
import { papi } from '../../services/platform/api'
import { formatDateTime } from '../records/formatText'
import { PlatformErrorNotice } from '../records/PlatformNotice'
import { backToLive, hasLiveSession, switchToSandbox, type SandboxChange, type SandboxConflict, type SandboxStatus } from './sandboxSession'

const typeLabel = (t: string) => COMPONENT_TYPES[t as ComponentType]?.label ?? t

function ChangeList({ changes, conflicts }: { changes: SandboxChange[]; conflicts: SandboxConflict[] }) {
  return (
    <div className="space-y-3 text-sm">
      {changes.length > 0 ? (
        <ul className="max-h-60 space-y-1 overflow-y-auto" aria-label="Changes made in the sandbox">
          {changes.map((c) => (
            <li key={`${c.type}:${c.key}`}>
              <span className="font-medium">{c.op === 'delete' ? 'Delete' : 'Add or change'}</span> {typeLabel(c.type).toLowerCase()} <span className="font-medium">{c.label}</span> <span className="text-xs text-ink-500">({c.key})</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-ink-500">Nothing in the sandbox differs from live.</p>
      )}
      {conflicts.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-900">
          <p className="flex items-center gap-1.5 font-medium"><AlertTriangle className="size-4" aria-hidden /> Changed in both places, so left out ({conflicts.length})</p>
          <ul className="mt-1 space-y-0.5">
            {conflicts.map((c) => <li key={`${c.type}:${c.key}`}>{typeLabel(c.type)} <span className="font-medium">{c.label}</span>: {c.reason}</li>)}
          </ul>
          <p className="mt-1 text-xs">To bring these over, reset the sandbox from live and make the change again there, or change it in live directly.</p>
        </div>
      )}
    </div>
  )
}

/** On the Changesets page in live: make, reset and open the sandbox. */
export function SandboxCard() {
  const uid = useId()
  const [status, setStatus] = useState<SandboxStatus | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [busy, setBusy] = useState<'make' | 'enter' | null>(null)
  const [confirmReset, setConfirmReset] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const ctrl = new AbortController()
    papi<SandboxStatus>('/sandbox', { signal: ctrl.signal }).then(setStatus, (e) => !ctrl.signal.aborted && setError(e))
    return () => ctrl.abort()
  }, [attempt])

  const make = async () => {
    setBusy('make')
    setError(null)
    setConfirmReset(false)
    try {
      await papi('/sandbox', { body: {} })
      setAttempt((a) => a + 1)
    } catch (e) {
      setError(e)
    } finally {
      setBusy(null)
    }
  }
  const enter = async () => {
    setBusy('enter')
    setError(null)
    try {
      switchToSandbox(await papi<Session>('/sandbox/enter', { body: {} }))
    } catch (e) {
      setError(e)
      setBusy(null)
    }
  }

  if (status?.is_sandbox) return null
  const sbx = status?.sandbox
  return (
    <Card className="mb-5 p-5" role="region" aria-labelledby={`${uid}-h`}>
      <div id={`${uid}-h`}>
        <SectionHeader title="Sandbox" subtitle="A copy of your published setup to try changes in. Nothing there reaches your people until you promote it and publish it here." />
      </div>
      {error ? <div className="mb-3"><PlatformErrorNotice error={error} /></div> : null}
      {!status && !error && <p className="flex items-center gap-2 text-sm text-ink-500"><Loader2 className="size-4 animate-spin" aria-hidden /> Loading…</p>}
      {status && !sbx && (
        <div className="space-y-2 text-sm">
          <p className="text-ink-700">No sandbox yet. It copies your published forms, workflows, rules, messages and reports. Records are not copied: it starts empty.</p>
          <Button type="button" className="!py-1.5" disabled={!!busy} onClick={() => void make()}>{busy === 'make' ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <FlaskConical className="size-4" aria-hidden />} Make a sandbox</Button>
        </div>
      )}
      {sbx && (
        <div className="space-y-3 text-sm">
          <p className="text-ink-700">
            Copied from live {formatDateTime(sbx.refreshed_at)}. {sbx.changes ? `${sbx.changes} change${sbx.changes === 1 ? '' : 's'} there not in live yet` : 'No changes there yet'}
            {sbx.conflicts ? `; ${sbx.conflicts} also changed in live` : ''}.
          </p>
          <p className="text-xs text-ink-500">It starts with no records. To try your setup on something, open the sandbox, then use "Add … sample records" under Industry (synthetic, and kept in the sandbox).</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" className="!py-1.5" disabled={!!busy} onClick={() => void enter()}>{busy === 'enter' ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <ArrowLeftRight className="size-4" aria-hidden />} Open the sandbox</Button>
            <Button type="button" variant="secondary" className="!py-1.5" disabled={!!busy} onClick={() => setConfirmReset(true)}><RotateCcw className="size-4" aria-hidden /> Reset from live</Button>
          </div>
        </div>
      )}
      <Dialog
        open={confirmReset}
        onClose={() => setConfirmReset(false)}
        title="Reset the sandbox from live?"
        description={sbx?.changes ? `The sandbox's ${sbx.changes} change${sbx.changes === 1 ? '' : 's'} not promoted yet will be replaced by the live setup. Promote them first to keep them.` : 'The sandbox gets the live setup as it is now.'}
        footer={
          <>
            <Button type="button" variant="secondary" onClick={() => setConfirmReset(false)}>Keep the sandbox</Button>
            <Button type="button" onClick={() => void make()}>{busy === 'make' && <Loader2 className="size-4 animate-spin" aria-hidden />} Reset from live</Button>
          </>
        }
      >
        <p className="text-sm text-ink-700">Records made in the sandbox stay there.</p>
      </Dialog>
    </Card>
  )
}

/** Across the top of every screen while an admin works in the sandbox. */
export function SandboxBanner() {
  const { user } = useAuth()
  const live = user?.org?.sandbox_of
  const [open, setOpen] = useState(false)
  const [list, setList] = useState<{ changes: SandboxChange[]; conflicts: SandboxConflict[] } | null>(null)
  const [result, setResult] = useState<{ changeset_id: string | null; staged: number; conflicts: SandboxConflict[] } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [ended, setEnded] = useState(false)
  if (!live) return null

  const show = async () => {
    setOpen(true)
    setResult(null)
    setError(null)
    setList(null)
    try {
      setList(await papi('/sandbox/changes'))
    } catch (e) {
      setError(e)
    }
  }
  const promote = async () => {
    setBusy(true)
    setError(null)
    try {
      setResult(await papi('/sandbox/promote', { body: {} }))
    } catch (e) {
      setError(e)
    } finally {
      setBusy(false)
    }
  }
  const leave = (to?: string) => {
    if (!backToLive(to)) setEnded(true)
  }

  return (
    <div role="region" aria-label="Sandbox" className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-violet-200 bg-violet-50 px-4 py-2 text-sm text-violet-950 lg:px-6">
      <FlaskConical className="size-4 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1"><strong>Sandbox of {live.name}.</strong> Changes here do not reach your people. Records here are test records.</span>
      <Button type="button" variant="secondary" className="!px-3 !py-1" onClick={() => void show()}><Upload className="size-4" aria-hidden /> Promote to live</Button>
      {hasLiveSession() && <Button type="button" variant="ghost" className="!px-3 !py-1" onClick={() => leave()}>Back to live</Button>}
      {ended && <span role="alert" className="w-full text-xs font-medium text-status-overdue">Your live session has ended. Sign out and sign in again.</span>}
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={result ? 'Ready for review in live' : 'Promote to live'}
        wide
        description={result ? undefined : 'Changes made only in the sandbox go into a draft in live. Nothing is published yet: it is reviewed and published there under your publishing rules.'}
        footer={
          result ? (
            <>
              <Button type="button" variant="secondary" onClick={() => setOpen(false)}>Stay in the sandbox</Button>
              {result.changeset_id && hasLiveSession() && <Button type="button" onClick={() => leave(`/studio/changesets/${result.changeset_id}`)}>Open it in live</Button>}
            </>
          ) : (
            <>
              <Button type="button" variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
              <Button type="button" disabled={busy || !list?.changes.length} onClick={() => void promote()}>{busy && <Loader2 className="size-4 animate-spin" aria-hidden />} Promote {list?.changes.length ?? ''} change{list?.changes.length === 1 ? '' : 's'}</Button>
            </>
          )
        }
      >
        {error ? <PlatformErrorNotice error={error} /> : null}
        {!list && !error && <p className="flex items-center gap-2 text-sm text-ink-500"><Loader2 className="size-4 animate-spin" aria-hidden /> Comparing with live…</p>}
        {list && !result && <ChangeList changes={list.changes} conflicts={list.conflicts} />}
        {result && (
          <div className="space-y-3 text-sm">
            <p role="status">{result.staged ? `${result.staged} change${result.staged === 1 ? ' is' : 's are'} in a draft in live.` : 'Nothing to promote.'} {result.changeset_id && !hasLiveSession() ? 'Sign in to live to review and publish it.' : ''}</p>
            {result.conflicts.length > 0 && <ChangeList changes={[]} conflicts={result.conflicts} />}
          </div>
        )}
      </Dialog>
    </div>
  )
}
