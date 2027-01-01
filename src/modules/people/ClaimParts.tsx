import { Camera, Loader2, TriangleAlert, X } from 'lucide-react'
import { useId, useRef, useState, type ReactNode } from 'react'
import { Button } from '../../components/ui/Button'
import { Dialog } from '../../components/ui/Dialog'
import { inputCls } from '../sourcing/formStyles'
import { Labelled } from '../studio/StudioShell'
import { FileImage } from '../records/Evidence'
import { devicePosition, shrink, upload } from '../records/evidenceUpload'
import { papi, PlatformApiError } from '../../services/platform/api'
import { FLAG_WORDS, type Claim } from '../../services/people/peopleApi'
import { CLAIM_KIND_LABEL, CLAIM_KINDS, CLAIM_STATUS_LABEL, claimProblems, rupees, VEHICLE_LABEL, VEHICLES, type ClaimKind, type ClaimStatus, type PayPolicy, type Vehicle } from '../../../shared/people'

const STATUS_CLS: Record<ClaimStatus, string> = {
  draft: 'bg-canvas text-ink-700 ring-line',
  submitted: 'bg-amber-50 text-amber-800 ring-amber-200',
  manager_approved: 'bg-amber-50 text-amber-800 ring-amber-200',
  approved: 'bg-brand-50 text-brand-700 ring-brand-200',
  rejected: 'bg-red-50 text-red-700 ring-red-200',
  paid: 'bg-green-50 text-green-800 ring-green-200',
}
export function ClaimStatusBadge({ status }: { status: ClaimStatus }) {
  return <span className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${STATUS_CLS[status]}`}>{CLAIM_STATUS_LABEL[status]}</span>
}

export function ClaimFlags({ claim }: { claim: Claim }) {
  if (!claim.flags.length) return null
  return (
    <ul className="mt-1 space-y-0.5">
      {claim.flags.map((f) => (
        <li key={f} className="flex items-start gap-1 text-xs text-amber-800"><TriangleAlert className="mt-0.5 size-3 shrink-0" aria-hidden /> {FLAG_WORDS[f] ?? f}</li>
      ))}
    </ul>
  )
}

/** The amount that counts, with the claimed one struck through when an approver changed it. */
export function ClaimAmount({ claim }: { claim: Claim }) {
  return (
    <span className="tabular-nums">
      <span className="font-semibold">{rupees(claim.amount)}</span>
      {claim.adjusted && <span className="block text-xs font-normal text-ink-500"><span className="sr-only">Claimed </span><s>{rupees(claim.adjusted.claimed)}</s></span>}
    </span>
  )
}

export function ClaimAdjusted({ claim }: { claim: Claim }) {
  const a = claim.adjusted
  if (!a) return null
  return <p className="text-xs font-medium text-amber-800">{rupees(claim.amount)} approved of {rupees(a.claimed)} claimed, by {a.by}: {a.note}</p>
}

/** Approve one claim for another amount: part of it, or a corrected one. The server holds it to the pay rules. */
export function AmountDialog({ claim, onClose, onDone }: { claim: Claim; onClose: () => void; onDone: (r: { sent_to_finance?: number }, amount: number) => void }) {
  const uid = useId()
  const [amount, setAmount] = useState(String(claim.amount))
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<{ text: string; field?: string } | null>(null)
  const claimed = claim.adjusted?.claimed ?? claim.amount
  const n = /^\d+(\.\d{1,2})?$/.test(amount) ? Number(amount) : NaN
  const changed = n !== claim.amount

  const approve = async () => {
    setErr(null)
    if (!(n > 0)) return setErr({ text: 'Enter an amount above zero, with at most 2 decimals. To pay nothing, reject the claim.', field: 'amount' })
    if (changed && !note.trim()) return setErr({ text: 'Say why the amount is changed.', field: 'note' })
    setBusy(true)
    try {
      onDone(await papi<{ sent_to_finance?: number }>('/people/claims/decide', { body: { ids: [claim.id], decision: 'approve', amount: n, note: note.trim() || null } }), n)
    } catch (e) {
      setErr({ text: e instanceof Error ? e.message : 'The claim was not approved.', field: e instanceof PlatformApiError ? e.issues[0]?.path : undefined })
      setBusy(false)
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title="Approve another amount"
      description={`${claim.user.name} · ${CLAIM_KIND_LABEL[claim.kind]} · claimed ${rupees(claimed)}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={() => void approve()} disabled={busy}>{busy && <Loader2 className="size-4 animate-spin" aria-hidden />} Approve {n > 0 ? rupees(n) : ''}</Button>
        </>
      }
    >
      <div className="grid gap-3">
        {(claim.note || claim.receipt) && (
          <div className="flex items-start gap-3">
            {claim.receipt && <Receipt id={claim.receipt} />}
            {claim.note && <p className="text-sm text-ink-700">{claim.note}</p>}
          </div>
        )}
        <ClaimAdjusted claim={claim} />
        <Labelled label="Amount to approve (₹)" htmlFor={`${uid}-a`} error={err?.field === 'amount' ? err.text : undefined} hint={n < claimed ? `${rupees(Math.round((claimed - n) * 100) / 100)} less than claimed.` : n > claimed ? `${rupees(Math.round((n - claimed) * 100) / 100)} more than claimed. It must stay within the pay rules.` : 'Lower it to approve part of the claim, or correct it.'}>
          <input id={`${uid}-a`} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))} aria-invalid={err?.field === 'amount' || undefined} className={inputCls} autoFocus />
        </Labelled>
        <Labelled label="Reason" htmlFor={`${uid}-n`} error={err?.field === 'note' ? err.text : undefined} hint={`${claim.user.name} sees this. Needed when the amount changes.`}>
          <textarea id={`${uid}-n`} value={note} maxLength={500} rows={2} onChange={(e) => setNote(e.target.value)} aria-invalid={err?.field === 'note' || undefined} className={inputCls} />
        </Labelled>
      </div>
      {err && err.field !== 'amount' && err.field !== 'note' && <p role="alert" className="mt-3 text-sm font-medium text-status-overdue">{err.text}</p>}
    </Dialog>
  )
}

export function Receipt({ id }: { id: string }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="shrink-0 overflow-hidden rounded-lg border border-line" aria-label="Open the receipt photo">
        <FileImage id={id} alt="Receipt" className="size-12" />
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} title="Receipt" wide>
        <FileImage id={id} alt="Receipt" className="max-h-[70vh] w-full object-contain" />
      </Dialog>
    </>
  )
}

const todayIso = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10)

/** Add or change a claim. A tracked day's travel keeps its distance; only the vehicle and the note change. */
export function ClaimDialog({ open, onClose, claim, policy, onSaved }: { open: boolean; onClose: () => void; claim: Claim | null; policy: PayPolicy; onSaved: (c: Claim) => void }) {
  const uid = useId()
  const tracked = !!claim?.day_id
  const [date, setDate] = useState(claim?.date ?? todayIso())
  const [kind, setKind] = useState<ClaimKind>(claim?.kind ?? 'food')
  const [amount, setAmount] = useState(claim ? String(claim.amount) : '')
  const [note, setNote] = useState(claim?.note ?? '')
  const [km, setKm] = useState(claim?.km != null ? String(claim.km) : '')
  const [vehicle, setVehicle] = useState<Vehicle>(claim?.vehicle ?? 'two_wheeler')
  const [receipt, setReceipt] = useState<string | null>(claim?.receipt ?? null)
  const [uploading, setUploading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<{ text: string; field?: string } | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const n = Number(amount)
  const problems = claimProblems({ kind, amount: Number.isFinite(n) ? n : 0, receipt, km: tracked ? claim?.km : km ? Number(km) : null }, policy)
  const limit = kind in policy.limits ? policy.limits[kind as keyof PayPolicy['limits']] : undefined

  const pick = async (f: File | undefined) => {
    if (!f) return
    setUploading(true)
    setErr(null)
    try {
      const [blob, pos] = await Promise.all([shrink(f), devicePosition()])
      setReceipt((await upload(blob, 'photo', pos, new Date().toISOString())).file_id)
    } catch (e) {
      setErr({ text: e instanceof Error ? e.message : 'The photo could not be sent.' })
    } finally {
      setUploading(false)
    }
  }

  const save = async () => {
    setBusy(true)
    setErr(null)
    try {
      const body = tracked
        ? { note: note.trim() || null, vehicle, receipt }
        : { date, kind, amount: n, note: note.trim() || null, receipt, km: kind === 'travel' && km ? Number(km) : null, vehicle: kind === 'travel' ? vehicle : null }
      const r = claim ? await papi<{ claim: Claim }>(`/people/claims/${claim.id}`, { method: 'PATCH', body }) : await papi<{ claim: Claim }>('/people/claims', { body })
      onSaved(r.claim)
      onClose()
    } catch (e) {
      setErr({ text: e instanceof Error ? e.message : 'The claim was not saved.', field: e instanceof PlatformApiError ? e.issues[0]?.path : undefined })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={claim ? `${CLAIM_KIND_LABEL[claim.kind]} claim` : 'New claim'}
      description={tracked ? 'The distance comes from your work day. Choose how you travelled; the amount follows the rate for it.' : 'Save it as a draft; send it when you are ready.'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={() => void save()} disabled={busy || uploading || (!tracked && !(n > 0))}>{busy && <Loader2 className="size-4 animate-spin" aria-hidden />} Save draft</Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        {!tracked && (
          <>
            <Labelled label="What for" htmlFor={`${uid}-k`}>
              <select id={`${uid}-k`} value={kind} onChange={(e) => setKind(e.target.value as ClaimKind)} className={inputCls}>
                {CLAIM_KINDS.filter((k) => k !== 'daily_allowance').map((k) => <option key={k} value={k}>{CLAIM_KIND_LABEL[k]}</option>)}
              </select>
            </Labelled>
            <Labelled label="Day" htmlFor={`${uid}-d`} error={err?.field === 'date' ? err.text : undefined}>
              <input id={`${uid}-d`} type="date" value={date} max={todayIso()} onChange={(e) => setDate(e.target.value)} className={inputCls} />
            </Labelled>
            <Labelled label="Amount (₹)" htmlFor={`${uid}-a`} hint={limit !== undefined ? `At most ${rupees(limit)}.` : undefined}>
              <input id={`${uid}-a`} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))} className={inputCls} />
            </Labelled>
            {kind === 'travel' && (
              <Labelled label="Distance (km)" htmlFor={`${uid}-km`} hint="Typed-in distances are marked for your approver. Start your day to have it worked out.">
                <input id={`${uid}-km`} inputMode="decimal" value={km} onChange={(e) => setKm(e.target.value.replace(/[^\d.]/g, ''))} className={inputCls} />
              </Labelled>
            )}
          </>
        )}
        {(tracked || kind === 'travel') && (
          <Labelled label="Travelled by" htmlFor={`${uid}-v`}>
            <select id={`${uid}-v`} value={vehicle} onChange={(e) => setVehicle(e.target.value as Vehicle)} className={inputCls}>
              {VEHICLES.map((v) => <option key={v} value={v}>{VEHICLE_LABEL[v]}{policy.travel.rate_per_km[v] > 0 ? ` · ${rupees(policy.travel.rate_per_km[v])} a km` : ' · on tickets'}</option>)}
            </select>
          </Labelled>
        )}
        <div className="sm:col-span-2">
          <Labelled label="Note" htmlFor={`${uid}-n`} hint="Optional. What it was for, for your approver.">
            <textarea id={`${uid}-n`} value={note} maxLength={500} rows={2} onChange={(e) => setNote(e.target.value)} className={inputCls} />
          </Labelled>
        </div>
        <div className="sm:col-span-2">
          <p className="text-sm font-medium">Receipt photo</p>
          <div className="mt-1 flex items-center gap-3">
            {receipt && <Receipt id={receipt} />}
            <input ref={fileRef} type="file" accept="image/*" capture="environment" className="sr-only" onChange={(e) => void pick(e.target.files?.[0])} aria-label="Take or choose a receipt photo" />
            <Button variant="secondary" onClick={() => fileRef.current?.click()} disabled={uploading}>{uploading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Camera className="size-4" aria-hidden />} {receipt ? 'Replace' : 'Add photo'}</Button>
            {receipt && <Button variant="ghost" onClick={() => setReceipt(null)}><X className="size-4" aria-hidden /> Remove</Button>}
          </div>
          <p className="mt-1 text-xs text-ink-500">Needed above {rupees(policy.receipt_above)}, except for tracked travel and the daily allowance.</p>
        </div>
      </div>
      {problems.length > 0 && !tracked && n > 0 && <Note>{problems[0]} You can save it now and send it once fixed.</Note>}
      {err && !err.field && <p role="alert" className="mt-3 text-sm font-medium text-status-overdue">{err.text}</p>}
    </Dialog>
  )
}

function Note({ children }: { children: ReactNode }) {
  return <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">{children}</p>
}
