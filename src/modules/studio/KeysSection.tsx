import { Copy, KeyRound, Loader2 } from 'lucide-react'
import { useCallback, useEffect, useId, useState } from 'react'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { Dialog } from '../../components/ui/Dialog'
import { EmptyState } from '../../components/ui/EmptyState'
import { Menu } from '../../components/ui/Menu'
import { useToast } from '../../components/ui/useToast'
import { API_BASE } from '../../services/apiBase'
import { papi, PlatformApiError } from '../../services/platform/api'
import { useMetadata } from '../../services/platform/metadataContext'
import { formatDateTime } from '../records/formatText'
import { PlatformErrorNotice } from '../records/PlatformNotice'
import { inputCls } from '../sourcing/formStyles'
import { Labelled } from './StudioShell'

type Key = { id: string; label: string; hint: string; objects: string[]; access: 'read' | 'write'; limit: { field: string; value: string } | null; created_at: string; last_used_at: string | null; revoked_at: string | null }

/**
 * Keys other systems use to read records, or create and change them, through the records API. A key is shown
 * once; it is limited to the record types chosen and never deletes, configures or sees users.
 */
export function KeysSection({ adding, setAdding }: { adding: boolean; setAdding: (v: boolean) => void }) {
  const uid = useId()
  const toast = useToast()
  const { snap } = useMetadata()
  const objects = Object.values(snap?.objects ?? {}).sort((a, b) => a.label.localeCompare(b.label))
  const [keys, setKeys] = useState<Key[] | null>(null)
  const [error, setError] = useState<unknown>(null)
  const blank = { label: '', objects: [] as string[], access: 'read' as 'read' | 'write', limitField: '', limitValue: '' }
  const [form, setForm] = useState(blank)
  const [formError, setFormError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [token, setToken] = useState<string | null>(null)
  const [revoking, setRevoking] = useState<Key | null>(null)

  const load = useCallback(async () => {
    try {
      setKeys((await papi<{ keys: Key[] }>('/api-keys')).keys)
      setError(null)
    } catch (e) {
      setError(e)
    }
  }, [])
  useEffect(() => {
    const t = setTimeout(() => void load(), 0)
    return () => clearTimeout(t)
  }, [load])

  const add = async () => {
    if (form.label.trim().length < 2) return setFormError('Name the key after the system that will use it.')
    if (!form.objects.length) return setFormError('Choose at least one record type.')
    if (form.limitField && !form.limitValue.trim()) return setFormError('Say which value the key is kept to, e.g. the branch name.')
    setBusy('add')
    setFormError(null)
    try {
      const body = { label: form.label, objects: form.objects, access: form.access, ...(form.limitField ? { limit: { field: form.limitField, value: form.limitValue.trim() } } : {}) }
      const r = await papi<{ token: string }>('/api-keys', { body })
      setAdding(false)
      setForm(blank)
      setToken(r.token)
      await load()
    } catch (e) {
      setFormError(e instanceof PlatformApiError ? e.message : 'The key could not be made.')
    } finally {
      setBusy(null)
    }
  }
  const revoke = async (k: Key) => {
    setBusy(`rv:${k.id}`)
    try {
      await papi(`/api-keys/${k.id}`, { method: 'DELETE' })
      toast.show(`${k.label} revoked. It stops working at once.`)
      setRevoking(null)
      await load()
    } catch (e) {
      setError(e)
    } finally {
      setBusy(null)
    }
  }
  const label = (o: string) => snap?.objects[o]?.plural_label ?? o
  // Fields every chosen record type has (a key limited by a field must find it on each of them).
  const fieldsOfObj = (o: string) => snap?.fields[o] ?? []
  const shared = form.objects.length
    ? fieldsOfObj(form.objects[0]).filter((f) => ['text', 'picklist', 'lookup'].includes(f.datatype) && form.objects.every((o) => fieldsOfObj(o).some((g) => g.api_name === f.api_name)))
    : []
  const limitDef = shared.find((f) => f.api_name === form.limitField)
  const fieldLabel = (k: Key) => (k.limit ? (fieldsOfObj(k.objects[0]).find((f) => f.api_name === k.limit!.field)?.label ?? k.limit.field) : '')
  const base = `${API_BASE || window.location.origin}/api/v1/data/`

  return (
    <>
      {error ? <PlatformErrorNotice error={error} onRetry={() => void load()} /> : !keys ? <p role="status" className="text-sm text-ink-500">Loading…</p> : !keys.length ? (
        <Card><EmptyState icon={KeyRound} title="No keys yet">A key lets another system read records, or add and change them, for the record types you choose. It can never delete, change the setup or see users.</EmptyState></Card>
      ) : (
        <Card className="overflow-hidden">
          <ul className="divide-y divide-line">
            {keys.map((k) => (
              <li key={k.id} className="flex items-center gap-3 px-4 py-3 text-sm">
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2 font-medium" title={`Starts ${k.hint}`}>{k.label} {k.revoked_at && <span className="rounded-full bg-canvas px-2 py-0.5 text-xs font-normal text-ink-500 ring-1 ring-line">Revoked</span>}</span>
                  <span className="block text-xs text-ink-500">{k.access === 'write' ? 'Read and write' : 'Read only'} · {k.objects.map(label).join(', ')}{k.limit ? ` · only ${fieldLabel(k)} = ${k.limit.value}` : ''}</span>
                  <span className="block text-xs text-ink-500">{k.last_used_at ? `Last used ${formatDateTime(k.last_used_at)}` : 'Not used yet'}</span>
                </span>
                {!k.revoked_at && <Menu label={`More for ${k.label}`} disabled={!!busy} items={[{ label: 'Revoke…', icon: <KeyRound className="size-4" aria-hidden />, danger: true, onSelect: () => setRevoking(k) }]} />}
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Dialog open={adding} onClose={() => setAdding(false)} title="New key" description="For one other system. You see the key once."
        footer={<><Button type="button" variant="secondary" onClick={() => setAdding(false)}>Cancel</Button><Button type="button" disabled={busy === 'add'} onClick={() => void add()}>{busy === 'add' && <Loader2 className="size-4 animate-spin" aria-hidden />} Create key</Button></>}>
        <div className="space-y-3">
          <Labelled label="Name" htmlFor={`${uid}-n`}><input id={`${uid}-n`} value={form.label} maxLength={80} onChange={(e) => setForm({ ...form, label: e.target.value })} className={inputCls} placeholder="Loan system" /></Labelled>
          <Labelled label="It may" htmlFor={`${uid}-a`}>
            <select id={`${uid}-a`} value={form.access} onChange={(e) => setForm({ ...form, access: e.target.value as 'read' | 'write' })} className={inputCls}>
              <option value="read">Read records</option>
              <option value="write">Read, create and change records</option>
            </select>
          </Labelled>
          <fieldset>
            <legend className="text-sm font-medium">Record types</legend>
            <div className="mt-1 grid gap-1.5 sm:grid-cols-2">
              {objects.map((o) => (
                <label key={o.api_name} className="flex items-center gap-1.5 text-sm">
                  <input type="checkbox" checked={form.objects.includes(o.api_name)} onChange={(e) => setForm({ ...form, objects: e.target.checked ? [...form.objects, o.api_name] : form.objects.filter((x) => x !== o.api_name) })} />
                  {o.plural_label}
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset className="rounded-xl border border-line p-3">
            <legend className="px-1 text-sm font-medium">Only one branch (optional)</legend>
            {!form.objects.length ? <p className="text-xs text-ink-500">Choose the record types first.</p> : !shared.length ? <p className="text-xs text-ink-500">The chosen record types share no field to limit by, such as Branch.</p> : (
              <div className="grid gap-3 sm:grid-cols-2">
                <Labelled label="Keep it to records where" htmlFor={`${uid}-lf`}>
                  <select id={`${uid}-lf`} value={form.limitField} onChange={(e) => setForm({ ...form, limitField: e.target.value, limitValue: '' })} className={inputCls}>
                    <option value="">All records (no limit)</option>
                    {shared.map((f) => <option key={f.api_name} value={f.api_name}>{f.label}</option>)}
                  </select>
                </Labelled>
                {form.limitField && (
                  <Labelled label="is" htmlFor={`${uid}-lv`}>
                    {limitDef?.datatype === 'picklist' ? (
                      <select id={`${uid}-lv`} value={form.limitValue} onChange={(e) => setForm({ ...form, limitValue: e.target.value })} className={inputCls}>
                        <option value="">Choose…</option>
                        {(limitDef.picklist_values ?? []).map((v) => <option key={v.value} value={v.value}>{v.label}</option>)}
                      </select>
                    ) : (
                      <input id={`${uid}-lv`} value={form.limitValue} maxLength={200} onChange={(e) => setForm({ ...form, limitValue: e.target.value })} className={inputCls} placeholder={limitDef?.datatype === 'lookup' ? 'The linked record’s ID, e.g. BRN-…' : 'Jayanagar'} />
                    )}
                  </Labelled>
                )}
              </div>
            )}
            {form.limitField && <p className="mt-2 text-xs text-ink-500">The key reads only these records, what it creates gets this value, and it cannot move a record to another value.</p>}
          </fieldset>
          {formError && <p role="alert" className="text-sm font-medium text-status-overdue">{formError}</p>}
        </div>
      </Dialog>

      <Dialog open={!!token} onClose={() => setToken(null)} title="Copy the key now" description="It is shown only this once. Keep it in the other system's secret store, never in a web page or an app." footer={<Button type="button" onClick={() => setToken(null)}>I have copied it</Button>}>
        <div className="flex items-center gap-2">
          <code className="min-w-0 flex-1 break-all rounded-lg bg-canvas px-3 py-2 text-sm">{token}</code>
          <Button type="button" variant="secondary" aria-label="Copy the key" onClick={() => void navigator.clipboard?.writeText(token ?? '').then(() => toast.show('Copied.'), () => toast.show('Copying is blocked here: select the text instead.'))}><Copy className="size-4" aria-hidden /></Button>
        </div>
        <p className="mt-3 text-xs text-ink-500">
          Send it as <code>Authorization: Bearer &lt;key&gt;</code> to <code>{base}&lt;record type&gt;</code>: GET lists or reads, POST creates, PATCH changes. On a create, an <code>Idempotency-Key</code> header makes a retry return the same record instead of a second one. At most 600 requests a minute.
        </p>
      </Dialog>

      <Dialog open={!!revoking} onClose={() => setRevoking(null)} title={`Revoke ${revoking?.label ?? ''}?`} description="The other system can no longer use it. This cannot be undone; make a new key if it needs access again."
        footer={<><Button type="button" variant="secondary" onClick={() => setRevoking(null)}>Keep it</Button><Button type="button" onClick={() => revoking && void revoke(revoking)}><KeyRound className="size-4" aria-hidden /> Revoke</Button></>}>
        <p className="text-sm text-ink-700">Records it made keep its name in their history.</p>
      </Dialog>
    </>
  )
}
