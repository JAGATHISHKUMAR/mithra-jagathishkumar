import { GitPullRequestArrow, Loader2, Trash2 } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { Button } from '../../components/ui/Button'
import { Dialog } from '../../components/ui/Dialog'
import { PlatformErrorNotice } from '../records/PlatformNotice'
import { useDraft, type WorkingStatus } from './draft'

/** Admin frame (Bible Ch.16): the page, and the bar for staged changes. The menu already says where you are. */
export function StudioShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-full flex-col">
      <div className="flex-1">{children}</div>
      <DraftBar />
    </div>
  )
}

/** Sticky bar while the draft has changes: "N unpublished changes · Review & publish". */
function DraftBar() {
  const { items, changesetId, busy, error, discard } = useDraft()
  const [confirm, setConfirm] = useState(false)
  if (!changesetId || !items.length) return error ? <div className="sticky bottom-[calc(4rem+env(safe-area-inset-bottom))] mx-auto w-full max-w-7xl px-4 pb-3 lg:bottom-0 lg:px-8"><PlatformErrorNotice error={error} /></div> : null
  return (
    <div className="sticky bottom-[calc(4rem+env(safe-area-inset-bottom))] z-20 border-t border-brand-100 bg-brand-50/95 backdrop-blur lg:bottom-0">
      {error && <div className="mx-auto max-w-7xl px-4 pt-3 lg:px-8"><PlatformErrorNotice error={error} /></div>}
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-3 px-4 py-2.5 lg:px-8">
        {busy ? <Loader2 className="size-4 animate-spin text-brand-700" aria-hidden /> : <GitPullRequestArrow className="size-4 text-brand-700" aria-hidden />}
        <p className="min-w-0 flex-1 text-sm text-ink-900">
          <span className="font-semibold">{items.length} unpublished {items.length === 1 ? 'change' : 'changes'}</span>
          <span className="hidden text-ink-500 sm:inline"> · field teams see them after you publish.</span>
        </p>
        <Button variant="ghost" className="!px-3 !py-1.5" onClick={() => setConfirm(true)}><Trash2 className="size-4" aria-hidden /> Discard</Button>
        <Link to={`/studio/changesets/${changesetId}`} className="rounded-xl bg-brand-600 px-4 py-1.5 text-sm font-semibold text-white hover:bg-brand-hover">Review & publish</Link>
      </div>
      <Dialog
        open={confirm}
        onClose={() => setConfirm(false)}
        title="Discard all unpublished changes?"
        description={`${items.length} unpublished ${items.length === 1 ? 'change' : 'changes'} will be thrown away. Nothing published is affected.`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirm(false)}>Keep them</Button>
            <Button className="!bg-status-overdue hover:!bg-red-700" onClick={() => { setConfirm(false); void discard() }}>Discard changes</Button>
          </>
        }
      >
        <p className="text-sm text-ink-700">This cannot be undone.</p>
      </Dialog>
    </div>
  )
}

const STATUS: Record<WorkingStatus, { label: string; cls: string }> = {
  published: { label: 'Published', cls: 'bg-canvas text-ink-500 ring-line' },
  new: { label: 'New · draft', cls: 'bg-green-50 text-green-800 ring-green-200' },
  changed: { label: 'Changed · draft', cls: 'bg-amber-50 text-amber-800 ring-amber-200' },
  deleting: { label: 'Deleted at publish', cls: 'bg-red-50 text-red-800 ring-red-200' },
}

export function WorkingBadge({ status }: { status: WorkingStatus }) {
  if (status === 'published') return null
  const s = STATUS[status]
  return <span className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset ${s.cls}`}>{s.label}</span>
}

/** Labelled control for Studio dialogs. */
export function Labelled({ label, hint, error, children, htmlFor }: { label: string; hint?: ReactNode; error?: string; children: ReactNode; htmlFor: string }) {
  return (
    <div>
      <label htmlFor={htmlFor} className="text-sm font-medium text-ink-900">{label}</label>
      {children}
      {error ? <p id={`${htmlFor}-err`} className="mt-1 text-xs font-medium text-status-overdue">{error}</p> : hint ? <p id={`${htmlFor}-hint`} className="mt-1 text-xs text-ink-500">{hint}</p> : null}
    </div>
  )
}

export function Toggle({ checked, onChange, label, hint, id, disabled }: { disabled?: boolean; checked: boolean; onChange: (v: boolean) => void; label: string; hint?: ReactNode; id: string }) {
  return (
    <label htmlFor={id} className="flex cursor-pointer items-start gap-3">
      <input id={id} type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 size-4 accent-brand-600" />
      <span>
        <span className="block text-sm font-medium text-ink-900">{label}</span>
        {hint && <span className="block text-xs text-ink-500">{hint}</span>}
      </span>
    </label>
  )
}
