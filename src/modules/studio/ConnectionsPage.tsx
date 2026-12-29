import { Copy, Loader2, Plug, Plus, Power, RotateCcw, Send, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useId, useState } from 'react'
import { useSearchParams } from 'react-router'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { Dialog } from '../../components/ui/Dialog'
import { EmptyState } from '../../components/ui/EmptyState'
import { Menu } from '../../components/ui/Menu'
import { Tabs } from '../../components/ui/Tabs'
import { useToast } from '../../components/ui/useToast'
import { papi, PlatformApiError } from '../../services/platform/api'
import { formatDateTime } from '../records/formatText'
import { Page, PageTitle, PlatformErrorNotice } from '../records/PlatformNotice'
import { inputCls } from '../sourcing/formStyles'
import { KeysSection } from './KeysSection'
import { PublicFormsSection } from './PublicFormsSection'
import { ConnectorsSection } from './ConnectorsSection'
import { Labelled } from './StudioShell'

type Connection = { key: string; label: string; url: string; active: boolean; created_at: string; updated_at: string; secret_hint: string }
type Delivery = { delivery_id: string; endpoint_key: string; event: string; source: string; status: 'queued' | 'sent' | 'failed'; attempts: number; response_code: number | null; error: string | null; created_at: string; sent_at: string | null }

const STATUS: Record<Delivery['status'], { label: string; cls: string }> = {
  queued: { label: 'Waiting', cls: 'bg-amber-50 text-amber-800 ring-amber-200' },
  sent: { label: 'Delivered', cls: 'bg-green-50 text-green-800 ring-green-200' },
  failed: { label: 'Failed', cls: 'bg-red-50 text-red-800 ring-red-200' },
}

type TabId = 'outgoing' | 'log' | 'keys' | 'systems' | 'forms'
const EVENT: Record<string, string> = { 'record.created': 'Record created', 'record.updated': 'Record changed', 'record.deleted': 'Record deleted', 'approval.sla_breached': 'Approval overdue', schedule: 'Scheduled run', button: 'Button pressed', test: 'Test' }

/** The secret, shown once after it is made, with a copy button. */
function SecretOnce({ secret, onClose }: { secret: string | null; onClose: () => void }) {
  const toast = useToast()
  return (
    <Dialog
      open={!!secret}
      onClose={onClose}
      title="Copy the signing secret now"
      description="It is shown only this once. Give it to the team running the other system: they check every message with it."
      footer={<Button type="button" onClick={onClose}>I have copied it</Button>}
    >
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 break-all rounded-lg bg-canvas px-3 py-2 text-sm">{secret}</code>
        <Button type="button" variant="secondary" aria-label="Copy the secret" onClick={() => void navigator.clipboard?.writeText(secret ?? '').then(() => toast.show('Copied.'), () => toast.show('Copying is blocked here: select the text instead.'))}><Copy className="size-4" aria-hidden /></Button>
      </div>
      <p className="mt-3 text-xs text-ink-500">
        Each message carries <code>X-Mithra-Signature: t=…,v1=…</code>: v1 is the hex HMAC-SHA256 of <code>t.body</code> with this secret. Refuse messages whose t is more than five minutes old, and use <code>X-Mithra-Delivery</code> to ignore repeats.
      </p>
    </Dialog>
  )
}

export function ConnectionsPage() {
  const uid = useId()
  const toast = useToast()
  const [rows, setRows] = useState<Connection[] | null>(null)
  const [log, setLog] = useState<Delivery[] | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [adding, setAdding] = useState(false)
  const [form, setForm] = useState({ label: '', url: '' })
  const [formError, setFormError] = useState<string | null>(null)
  const [secret, setSecret] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [removing, setRemoving] = useState<Connection | null>(null)
  const [addingKey, setAddingKey] = useState(false)
  const [newSystem, setNewSystem] = useState(0)
  const [addingForm, setAddingForm] = useState(false)
  const [params, setParams] = useSearchParams()
  const tab: TabId = params.get('tab') === 'log' ? 'log' : params.get('tab') === 'keys' ? 'keys' : params.get('tab') === 'systems' ? 'systems' : params.get('tab') === 'forms' ? 'forms' : 'outgoing'

  const load = useCallback(async () => {
    try {
      const [c, d] = await Promise.all([papi<{ connections: Connection[] }>('/connections'), papi<{ deliveries: Delivery[] }>('/connections-deliveries?limit=50')])
      setRows(c.connections)
      setLog(d.deliveries)
      setError(null)
    } catch (e) {
      setError(e)
    }
  }, [])
  useEffect(() => {
    const t = window.setTimeout(() => void load(), 0)
    return () => window.clearTimeout(t)
  }, [load])

  const add = async () => {
    setFormError(null)
    if (form.label.trim().length < 2) return setFormError('Name the connection, e.g. Loan system.')
    setBusy('add')
    try {
      const r = await papi<{ secret: string }>('/connections', { body: { label: form.label.trim(), url: form.url.trim() } })
      setAdding(false)
      setForm({ label: '', url: '' })
      setSecret(r.secret)
      await load()
    } catch (e) {
      setFormError(e instanceof PlatformApiError ? e.message : 'The connection could not be added.')
    } finally {
      setBusy(null)
    }
  }
  const act = async (id: string, fn: () => Promise<unknown>, done?: string) => {
    setBusy(id)
    try {
      await fn()
      if (done) toast.show(done)
      await load()
    } catch (e) {
      setError(e)
    } finally {
      setBusy(null)
    }
  }
  const test = (c: Connection) =>
    act(`test:${c.key}`, async () => {
      const r = await papi<{ delivery: Delivery }>(`/connections/${c.key}/test`, { body: {} })
      toast.show(r.delivery.status === 'sent' ? `${c.label} received the test.` : `Not delivered: ${r.delivery.error ?? 'it will be tried again.'}`)
    })
  const rotate = (c: Connection) =>
    act(`rot:${c.key}`, async () => {
      const r = await papi<{ secret: string }>(`/connections/${c.key}`, { method: 'PATCH', body: { rotate_secret: true } })
      setSecret(r.secret)
    })
  const label = (key: string) => rows?.find((r) => r.key === key)?.label ?? key

  const lastFor = (key: string) => log?.find((d) => d.endpoint_key === key)
  const failed = (log ?? []).filter((d) => d.status === 'failed').length

  return (
    <Page wide>
      <PageTitle
        title="Integrations"
        subtitle="Bring in records from your loan, HR, CRM and ERP systems; send events back; let them read or add records."
        actions={tab === 'systems' ? <Button type="button" onClick={() => setNewSystem((n) => n + 1)}><Plus className="size-4" aria-hidden /> Connect a system</Button> : tab === 'outgoing' ? <Button type="button" onClick={() => setAdding(true)}><Plus className="size-4" aria-hidden /> Add a connection</Button> : tab === 'keys' ? <Button type="button" onClick={() => setAddingKey(true)}><Plus className="size-4" aria-hidden /> New key</Button> : tab === 'forms' ? <Button type="button" onClick={() => setAddingForm(true)}><Plus className="size-4" aria-hidden /> New public form</Button> : undefined}
      />
      <Tabs
        label="Integrations"
        value={tab}
        onChange={(t) => setParams(t === 'outgoing' ? {} : { tab: t }, { replace: true })}
        tabs={[
          { id: 'systems', label: 'Bring in records' },
          { id: 'outgoing', label: 'Connections', count: rows?.length },
          { id: 'log', label: failed ? `Delivery log · ${failed} failed` : 'Delivery log' },
          { id: 'keys', label: 'Keys' },
          { id: 'forms', label: 'Public forms' },
        ]}
      />
      {error ? <div className="mb-4"><PlatformErrorNotice error={error} onRetry={() => void load()} /></div> : null}
      {!rows && !error && <p role="status" className="flex items-center gap-2 text-sm text-ink-500"><Loader2 className="size-4 animate-spin" aria-hidden /> Loading…</p>}

      {tab === 'outgoing' && rows && (
        <div role="tabpanel" id="panel-outgoing" aria-labelledby="tab-outgoing">
          {!rows.length ? (
            <Card><EmptyState icon={Plug} title="No connections yet">Add the https address of a system that should hear about records, for example your loan system or ERP. Then use it in an automation’s “Send to another system” step.</EmptyState></Card>
          ) : (
            <Card className="overflow-hidden">
              <ul className="divide-y divide-line">
                {rows.map((c) => {
                  const last = lastFor(c.key)
                  return (
                    <li key={c.key} className="flex items-center gap-3 px-4 py-3">
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-2 font-medium">{c.label} {!c.active && <span className="rounded-full bg-canvas px-2 py-0.5 text-xs font-normal text-ink-500 ring-1 ring-line">Switched off</span>}</span>
                        <span className="block truncate text-xs text-ink-500">{c.url}</span>
                        <span className="block text-xs text-ink-500">{last ? <>Last delivery: <span className={last.status === 'failed' ? 'font-medium text-status-overdue' : ''}>{STATUS[last.status].label}</span> · {formatDateTime(last.created_at)}</> : 'Nothing sent yet'}</span>
                      </span>
                      <Button type="button" variant="secondary" className="!px-3 !py-1.5" disabled={!!busy || !c.active} onClick={() => void test(c)}>{busy === `test:${c.key}` ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Send className="size-4" aria-hidden />} Send a test</Button>
                      <Menu
                        label={`More for ${c.label}`}
                        disabled={!!busy}
                        items={[
                          { label: c.active ? 'Switch off' : 'Switch on', icon: <Power className="size-4" aria-hidden />, onSelect: () => void act(`on:${c.key}`, () => papi(`/connections/${c.key}`, { method: 'PATCH', body: { active: !c.active } }), c.active ? `${c.label} switched off.` : `${c.label} switched on.`) },
                          { label: 'New signing secret', icon: <RotateCcw className="size-4" aria-hidden />, onSelect: () => void rotate(c) },
                          { label: 'Delete', icon: <Trash2 className="size-4" aria-hidden />, danger: true, onSelect: () => setRemoving(c) },
                        ]}
                      />
                    </li>
                  )
                })}
              </ul>
            </Card>
          )}
        </div>
      )}

      {tab === 'log' && log && (
        <Card className="overflow-hidden" role="tabpanel" id="panel-log" aria-labelledby="tab-log">
          {!log.length ? (
            <EmptyState icon={Send} title="Nothing sent yet">Deliveries appear here, newest first. A failed one can be sent again.</EmptyState>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-ink-500">
                  <tr><th className="px-5 py-2 font-medium">When</th><th className="px-3 py-2 font-medium">To</th><th className="px-3 py-2 font-medium">What</th><th className="px-3 py-2 font-medium">Status</th><th className="px-3 py-2"><span className="sr-only">Actions</span></th></tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {log.map((d) => (
                    <tr key={d.delivery_id}>
                      <td className="whitespace-nowrap px-5 py-2">{formatDateTime(d.created_at)}</td>
                      <td className="px-3 py-2">{label(d.endpoint_key)}</td>
                      <td className="px-3 py-2" title={d.event}>{EVENT[d.event] ?? d.event}</td>
                      <td className="px-3 py-2">
                        <span title={d.response_code ? `HTTP ${d.response_code} · ${d.attempts} ${d.attempts === 1 ? 'try' : 'tries'}` : `${d.attempts} ${d.attempts === 1 ? 'try' : 'tries'}`} className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${STATUS[d.status].cls}`}>{STATUS[d.status].label}</span>
                        {d.error && d.status !== 'sent' && <span className="block text-xs text-ink-500">{d.error}</span>}
                      </td>
                      <td className="px-3 py-2 text-right">{d.status === 'failed' && <Button type="button" variant="secondary" className="!px-2.5 !py-1" disabled={!!busy} onClick={() => void act(`re:${d.delivery_id}`, () => papi(`/connections-deliveries/${d.delivery_id}/resend`, { body: {} }), 'It will be sent again within a few seconds.')}>Send again</Button>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {tab === 'systems' && <div role="tabpanel" id="panel-systems" aria-labelledby="tab-systems"><ConnectorsSection key={newSystem} startNew={newSystem > 0} /></div>}
      {tab === 'keys' && <div role="tabpanel" id="panel-keys" aria-labelledby="tab-keys"><KeysSection adding={addingKey} setAdding={setAddingKey} /></div>}
      {tab === 'forms' && <div role="tabpanel" id="panel-forms" aria-labelledby="tab-forms"><PublicFormsSection adding={addingForm} setAdding={setAddingForm} /></div>}
      <Dialog
        open={adding}
        onClose={() => setAdding(false)}
        title="Add a connection"
        description="MITHRA posts JSON to this address. Only https addresses on the public internet are allowed."
        footer={
          <>
            <Button type="button" variant="secondary" onClick={() => setAdding(false)}>Cancel</Button>
            <Button type="button" disabled={busy === 'add'} onClick={() => void add()}>{busy === 'add' && <Loader2 className="size-4 animate-spin" aria-hidden />} Add connection</Button>
          </>
        }
      >
        <div className="space-y-3">
          <Labelled label="Name" htmlFor={`${uid}-l`}><input id={`${uid}-l`} value={form.label} maxLength={80} onChange={(e) => setForm({ ...form, label: e.target.value })} className={inputCls} placeholder="Loan system" /></Labelled>
          <Labelled label="Address" htmlFor={`${uid}-u`} error={formError ?? undefined}><input id={`${uid}-u`} value={form.url} maxLength={500} inputMode="url" onChange={(e) => setForm({ ...form, url: e.target.value })} className={inputCls} placeholder="https://erp.example.com/mithra/events" /></Labelled>
        </div>
      </Dialog>
      <Dialog
        open={!!removing}
        onClose={() => setRemoving(null)}
        title={`Delete ${removing?.label ?? ''}?`}
        description="Automations that send to it will fail at that step until another connection is chosen. Waiting deliveries are dropped."
        footer={
          <>
            <Button type="button" variant="secondary" onClick={() => setRemoving(null)}>Keep it</Button>
            <Button type="button" onClick={() => { const r = removing; setRemoving(null); if (r) void act(`del:${r.key}`, () => papi(`/connections/${r.key}`, { method: 'DELETE' }), `${r.label} deleted.`) }}>Delete</Button>
          </>
        }
      >
        <p className="text-sm text-ink-700">Its delivery history is kept.</p>
      </Dialog>
      <SecretOnce secret={secret} onClose={() => setSecret(null)} />
    </Page>
  )
}
