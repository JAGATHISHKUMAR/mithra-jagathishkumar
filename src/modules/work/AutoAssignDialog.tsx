import { useEffect, useId, useState } from 'react'
import { Button } from '../../components/ui/Button'
import { Dialog } from '../../components/ui/Dialog'
import { useToast } from '../../components/ui/useToast'
import { papi } from '../../services/platform/api'
import { PlatformErrorNotice } from '../records/PlatformNotice'
import { inputCls } from '../sourcing/formStyles'

type Mode = 'least_loaded' | 'nearest' | 'round_robin'
type Rule = { mode: Mode; active: boolean; signed_in_only: boolean; same_zone_field: string | null; updated_at?: string }
type Kind = { object: string; label: string; noun: string; has_location: boolean; zone_fields: { api_name: string; label: string }[]; rule: Rule | null }
type View = { modes: Record<Mode, string>; objects: Kind[] }
type Ran = { given: { id: string; title: string; person: string; reason: string }[]; left: number }

const HINT: Record<Mode, string> = {
  least_loaded: 'The person with the least open work gets it. Ties go in name order.',
  nearest: 'The person nearest the work (today’s phone position, else their last known place), in a straight line. Without places, least open work.',
  round_robin: 'Everyone in turn, in name order.',
}

/** Auto-assign rules: how new work that arrives with nobody on it is given out, per kind of work. */
export function AutoAssignDialog({ open, onClose, onChanged }: { open: boolean; onClose: () => void; onChanged: () => void }) {
  const [view, setView] = useState<View | null>(null)
  const [error, setError] = useState<unknown>(null)

  useEffect(() => {
    if (!open) return
    const ctrl = new AbortController()
    papi<View>('/work/allocation', { signal: ctrl.signal }).then(setView, (e) => !ctrl.signal.aborted && setError(e))
    return () => ctrl.abort()
  }, [open])

  return (
    <Dialog
      open={open}
      onClose={onClose}
      wide
      title="Auto-assign new work"
      description="Work that arrives with nobody on it (a web form, another system, an import) is given to someone at once. Each choice is noted in the record’s history with the reason."
      footer={<Button variant="secondary" onClick={onClose}>Done</Button>}
    >
      {error ? <PlatformErrorNotice error={error} /> : !view ? <p role="status" className="text-sm text-ink-500">Loading…</p> : view.objects.length === 0 ? (
        <p className="text-sm text-ink-500">No kind of field work is set up yet.</p>
      ) : (
        <ul className="space-y-3">
          {view.objects.map((k) => (
            <KindRow key={k.object} kind={k} modes={view.modes} onSaved={(v) => { setView(v); onChanged() }} onRan={onChanged} />
          ))}
        </ul>
      )}
    </Dialog>
  )
}

function KindRow({ kind, modes, onSaved, onRan }: { kind: Kind; modes: Record<Mode, string>; onSaved: (v: View) => void; onRan: () => void }) {
  const uid = useId()
  const toast = useToast()
  const [rule, setRule] = useState<Rule>(kind.rule ?? { mode: 'least_loaded', active: false, signed_in_only: true, same_zone_field: null })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const saved = kind.rule
  const dirty = JSON.stringify({ ...rule, updated_at: undefined }) !== JSON.stringify({ ...(saved ?? { mode: 'least_loaded', active: false, signed_in_only: true, same_zone_field: null }), updated_at: undefined })

  async function save() {
    setBusy(true)
    setError(null)
    try {
      const v = await papi<View>(`/work/allocation/${kind.object}`, { method: 'PUT', body: { mode: rule.mode, active: rule.active, signed_in_only: rule.signed_in_only, same_zone_field: rule.same_zone_field } })
      toast.show(rule.active ? `New ${kind.label.toLowerCase()} are now given out automatically.` : `Auto-assign is off for ${kind.label.toLowerCase()}.`)
      onSaved(v)
    } catch (e) {
      setError(e)
    } finally {
      setBusy(false)
    }
  }

  async function runNow() {
    setBusy(true)
    setError(null)
    try {
      const r = await papi<Ran>(`/work/allocation/${kind.object}/run`, { method: 'POST' })
      toast.show(r.given.length ? `${r.given.length} given out${r.left ? ` · ${r.left} could not be placed` : ''}.` : 'Nothing was waiting.')
      onRan()
    } catch (e) {
      setError(e)
    } finally {
      setBusy(false)
    }
  }

  return (
    <li className="rounded-xl border border-line p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="flex items-center gap-2 text-sm font-semibold">
          <input type="checkbox" checked={rule.active} onChange={(e) => setRule({ ...rule, active: e.target.checked })} className="size-4 accent-brand-600" />
          {kind.label}
        </label>
        <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${saved?.active ? 'bg-green-50 text-green-800' : 'bg-canvas text-ink-500'}`}>{saved?.active ? `On: ${modes[saved.mode].toLowerCase()}` : 'Off'}</span>
      </div>
      {rule.active && (
        <div className="mt-2 grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor={`${uid}-m`} className="text-xs font-medium text-ink-700">Who gets it</label>
            <select id={`${uid}-m`} value={rule.mode} onChange={(e) => setRule({ ...rule, mode: e.target.value as Mode })} className={inputCls}>
              {(Object.keys(modes) as Mode[]).map((m) => (
                <option key={m} value={m} disabled={m === 'nearest' && !kind.has_location}>{modes[m]}{m === 'nearest' && !kind.has_location ? ' (this work has no place)' : ''}</option>
              ))}
            </select>
            <p className="mt-1 text-xs text-ink-500">{HINT[rule.mode]}</p>
          </div>
          <div>
            <label htmlFor={`${uid}-z`} className="text-xs font-medium text-ink-700">Same zone as</label>
            <select id={`${uid}-z`} value={rule.same_zone_field ?? ''} onChange={(e) => setRule({ ...rule, same_zone_field: e.target.value || null })} className={inputCls}>
              <option value="">Anyone on the team</option>
              {kind.zone_fields.map((f) => <option key={f.api_name} value={f.api_name}>The {kind.noun}’s {f.label}</option>)}
            </select>
            <p className="mt-1 text-xs text-ink-500">Matched against each person’s Zone. When nobody is in that zone, everyone is considered (and the note says so).</p>
          </div>
          <label className="flex items-center gap-2 text-sm sm:col-span-2">
            <input type="checkbox" checked={rule.signed_in_only} onChange={(e) => setRule({ ...rule, signed_in_only: e.target.checked })} className="size-4 accent-brand-600" />
            Only people who can sign in to the app
          </label>
        </div>
      )}
      {error ? <div className="mt-2"><PlatformErrorNotice error={error} /></div> : null}
      <div className="mt-3 flex flex-wrap justify-end gap-2">
        {saved?.active && !dirty && <Button variant="secondary" disabled={busy} onClick={runNow}>Give out waiting {kind.label.toLowerCase()} now</Button>}
        <Button disabled={busy || !dirty} onClick={save}>Save</Button>
      </div>
    </li>
  )
}
