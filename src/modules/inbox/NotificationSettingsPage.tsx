import { Capacitor } from '@capacitor/core'
import { ArrowLeft, Loader2, Send } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { Link } from 'react-router'
import { CHANNELS, type Channel } from '../../../shared/metadata.ts'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { SectionHeader } from '../../components/ui/SectionHeader'
import { useToast } from '../../components/ui/useToast'
import { useAuth } from '../../services/auth/authContext'
import { papi } from '../../services/platform/api'
import { appPushBuiltIn, appPushToken, disableAppPush, enableAppPush } from '../../services/push/appPush'
import { formatDateTime } from '../records/formatText'
import { Page, PageTitle, PlatformErrorNotice } from '../records/PlatformNotice'
import { inputCls } from '../sourcing/formStyles'

type Mode = 'off' | 'urgent' | 'all'
type Prefs = { channels: Record<Channel, Mode>; quiet: { from: string; to: string } | null; digest_hour: number | null }
type Settings = {
  prefs: Prefs
  channels: Record<Channel, { label: string; ready: boolean; provider: string | null }>
  contact: { email: string | null; phone: string | null }
  push: { public_key: string | null; devices: number; app: boolean; app_devices: number }
}
const ORDER: Channel[] = ['push', 'email', 'sms', 'whatsapp']
const MODES: Record<Mode, string> = { off: 'Off', urgent: 'Urgent only', all: 'Everything' }
const hourLabel = (h: number) => `${((h + 11) % 12) + 1}:00 ${h < 12 ? 'am' : 'pm'}`

/** Push in a browser needs the installed web app's service worker; the Android app uses Firebase (appPush.ts). */
function pushSupport(): string | null {
  if (Capacitor.isNativePlatform()) return null
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'This browser cannot show notifications from MITHRA.'
  if (!window.isSecureContext) return 'Notifications need MITHRA to be opened over https.'
  return null
}

async function deviceSubscription(): Promise<PushSubscription | null> {
  if (pushSupport() || Capacitor.isNativePlatform()) return null
  const reg = await navigator.serviceWorker.getRegistration()
  return (await reg?.pushManager.getSubscription()) ?? null
}

/** Each person's own channels (Bible Ch.19): which messages reach them where, quiet hours, a daily summary. */
export function NotificationSettingsPage() {
  const uid = useId()
  const auth = useAuth()
  const toast = useToast()
  const [s, setS] = useState<Settings | null>(null)
  const [form, setForm] = useState<Prefs | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [thisDevice, setThisDevice] = useState<boolean | null>(null)
  const [appBuilt, setAppBuilt] = useState<boolean | null>(null)
  const native = Capacitor.isNativePlatform()

  useEffect(() => {
    const ctrl = new AbortController()
    papi<Settings>('/notifications/preferences', { signal: ctrl.signal }).then(
      (r) => {
        setS(r)
        setForm(r.prefs)
      },
      (e) => !ctrl.signal.aborted && setError(e),
    )
    if (Capacitor.isNativePlatform()) void appPushBuiltIn().then((ok) => { setAppBuilt(ok); setThisDevice(!!appPushToken()) })
    else void deviceSubscription().then((sub) => setThisDevice(!!sub))
    return () => ctrl.abort()
  }, [])

  const run = async (what: string, fn: () => Promise<void>) => {
    setBusy(what)
    setError(null)
    try {
      await fn()
    } catch (e) {
      setError(e)
    } finally {
      setBusy(null)
    }
  }
  const save = () =>
    run('save', async () => {
      const r = await papi<Settings>('/notifications/preferences', { method: 'PUT', body: form })
      setS(r)
      setForm(r.prefs)
      toast.show('Saved.')
    })
  const test = () =>
    run('test', async () => {
      const r = await papi<{ sent: number; queued: number }>('/notifications/test', { method: 'POST' })
      toast.show(r.queued ? `Test sent to your inbox and queued for ${r.queued} other ${r.queued === 1 ? 'channel' : 'channels'}.` : 'Test sent to your inbox. No other channel is on for urgent messages.')
    })
  const turnOnPush = () =>
    run('push', async () => {
      if (native) {
        await enableAppPush()
        setS(await papi<Settings>('/notifications/preferences'))
        setThisDevice(true)
        toast.show('This phone will get notifications.')
        return
      }
      if (!s?.push.public_key) return
      const permission = await Notification.requestPermission()
      if (permission !== 'granted') throw new Error('Notifications are blocked for MITHRA in this browser. Allow them in the site settings, then try again.')
      const reg = await navigator.serviceWorker.ready
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(atob(s.push.public_key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)) })
      setS(await papi<Settings>('/notifications/push', { body: sub.toJSON() }))
      setThisDevice(true)
      toast.show('This device will get notifications.')
    })
  const turnOffPush = () =>
    run('push', async () => {
      if (native) {
        await disableAppPush()
        setS(await papi<Settings>('/notifications/preferences'))
        setThisDevice(false)
        return
      }
      const sub = await deviceSubscription()
      if (sub) {
        setS(await papi<Settings>('/notifications/push', { method: 'DELETE', body: { endpoint: sub.endpoint } }))
        await sub.unsubscribe()
      }
      setThisDevice(false)
    })

  const reasonOff = (c: Channel): string | null => {
    if (!s) return null
    if (!s.channels[c].ready) return 'Not set up on this server.'
    if (c === 'email' && !s.contact.email) return 'You have no e-mail address in MITHRA. Ask your administrator to add it.'
    if ((c === 'sms' || c === 'whatsapp') && !s.contact.phone) return 'You have no mobile number in MITHRA. Ask your administrator to add it.'
    return null
  }
  const dirty = !!s && !!form && JSON.stringify(s.prefs) !== JSON.stringify(form)

  return (
    <Page>
      <Link to="/inbox" className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline"><ArrowLeft className="size-4" aria-hidden /> Inbox</Link>
      <PageTitle
        title="Notification settings"
        subtitle="Every message is in your inbox. Choose where else it reaches you."
        actions={<Button type="button" variant="secondary" disabled={!!busy} onClick={() => void test()}>{busy === 'test' ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Send className="size-4" aria-hidden />} Send me a test</Button>}
      />
      {error ? <div className="mb-4"><PlatformErrorNotice error={error} /></div> : null}
      {!s || !form ? (!error && <p className="flex items-center gap-2 text-sm text-ink-500"><Loader2 className="size-4 animate-spin" aria-hidden /> Loading…</p>) : (
        <div className="space-y-5">
          <Card className="p-5">
            <SectionHeader title="Where messages reach you" subtitle="Urgent messages always come through; normal ones respect your quiet hours and daily summary." />
            <ul className="divide-y divide-line">
              {ORDER.map((c) => {
                const off = reasonOff(c)
                return (
                  <li key={c} className="flex flex-wrap items-center gap-3 py-3">
                    <div className="min-w-0 flex-1">
                      <label htmlFor={`${uid}-${c}`} className="text-sm font-medium">{CHANNELS[c]}</label>
                      <p className="text-xs text-ink-500">
                        {off ?? (c === 'email' ? s.contact.email : c === 'push' ? `${s.push.devices + s.push.app_devices} ${s.push.devices + s.push.app_devices === 1 ? 'device' : 'devices'} turned on` : s.contact.phone)}
                        {c === 'whatsapp' && !off && ' · Messages outside a conversation need templates approved by WhatsApp.'}
                      </p>
                    </div>
                    <select id={`${uid}-${c}`} disabled={!!off} value={off ? 'off' : form.channels[c]} onChange={(e) => setForm({ ...form, channels: { ...form.channels, [c]: e.target.value as Mode } })} className="rounded-lg border border-line bg-surface px-2.5 py-1.5 text-sm disabled:opacity-60">
                      {Object.entries(MODES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                    </select>
                  </li>
                )
              })}
            </ul>
            {s.channels.push.ready && (
              <div className="mt-2 rounded-xl bg-canvas p-3 text-sm">
                {native && !s.push.app ? <p className="text-ink-500">Notifications in the app are not set up on this server (Firebase). Your other channels still work.</p>
                  : native && appBuilt === false ? <p className="text-ink-500">This copy of the app was built without Firebase, so it cannot get notifications. Ask for the current app.</p>
                  : !native && !s.push.public_key ? <p className="text-ink-500">Browser notifications are not set up on this server; the Android app can get them.</p>
                  : pushSupport() ? <p className="text-ink-500">{pushSupport()}</p> : thisDevice ? (
                  <p className="flex flex-wrap items-center gap-2">This device gets notifications. <Button type="button" variant="ghost" className="!px-2 !py-1" disabled={!!busy} onClick={() => void turnOffPush()}>Turn off on this device</Button></p>
                ) : (
                  <p className="flex flex-wrap items-center gap-2">This device does not get notifications yet. <Button type="button" variant="secondary" className="!px-3 !py-1.5" disabled={!!busy} onClick={() => void turnOnPush()}>{busy === 'push' && <Loader2 className="size-4 animate-spin" aria-hidden />} Turn on for this device</Button></p>
                )}
              </div>
            )}
          </Card>

          <Card className="p-5">
            <SectionHeader title="Quiet hours and daily summary" subtitle="India time." />
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={!!form.quiet} onChange={(e) => setForm({ ...form, quiet: e.target.checked ? { from: '21:00', to: '07:00' } : null })} />
              Hold normal messages during quiet hours
            </label>
            {form.quiet && (
              <div className="mt-2 flex flex-wrap items-end gap-3 pl-6">
                <label className="text-sm">From<input type="time" value={form.quiet.from} onChange={(e) => setForm({ ...form, quiet: { ...form.quiet!, from: e.target.value } })} className={`${inputCls} !w-32`} /></label>
                <label className="text-sm">To<input type="time" value={form.quiet.to} onChange={(e) => setForm({ ...form, quiet: { ...form.quiet!, to: e.target.value } })} className={`${inputCls} !w-32`} /></label>
              </div>
            )}
            <label className="mt-4 flex items-center gap-2 text-sm">
              <input type="checkbox" checked={form.digest_hour !== null} onChange={(e) => setForm({ ...form, digest_hour: e.target.checked ? 18 : null })} />
              Send normal messages as one daily summary (e-mail, SMS and WhatsApp)
            </label>
            {form.digest_hour !== null && (
              <label className="mt-2 block pl-6 text-sm">At
                <select value={form.digest_hour} onChange={(e) => setForm({ ...form, digest_hour: Number(e.target.value) })} className={`${inputCls} !w-36`}>
                  {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{hourLabel(h)}</option>)}
                </select>
              </label>
            )}
          </Card>

          <div className="flex gap-2">
            <Button type="button" disabled={!dirty || !!busy} onClick={() => void save()}>{busy === 'save' && <Loader2 className="size-4 animate-spin" aria-hidden />} Save settings</Button>
            {dirty && <Button type="button" variant="secondary" onClick={() => setForm(s.prefs)}>Undo changes</Button>}
          </div>
          {auth.canConfigure && <DeliveryLog />}
          {auth.canConfigure && <CustomerStops />}
        </div>
      )}
    </Page>
  )
}

type Delivery = { out_id: string; source: string; channel: Channel; to_addr: string; subject: string; status: string; provider: string | null; attempts: number; error: string | null; created_at: string; sent_at: string | null; display_name: string | null; customer_of?: string }
const STATUS: Record<string, string> = { queued: 'Waiting', digest: 'In the next summary', bundled: 'Sent in a summary', sent: 'Sent', failed: 'Failed' }

/** For admins: what went out by e-mail, SMS, WhatsApp and push in the organisation. */
function DeliveryLog() {
  const [rows, setRows] = useState<Delivery[] | null>(null)
  const [error, setError] = useState<unknown>(null)
  useEffect(() => {
    const ctrl = new AbortController()
    papi<{ deliveries: Delivery[] }>('/notifications/deliveries?limit=50', { signal: ctrl.signal }).then((r) => setRows(r.deliveries), (e) => !ctrl.signal.aborted && setError(e))
    return () => ctrl.abort()
  }, [])
  return (
    <Card className="overflow-hidden" role="region" aria-label="Delivery log">
      <div className="px-5 pt-5"><SectionHeader title="Delivery log" subtitle="Your organisation's messages sent outside the inbox, newest first. Addresses are partly hidden." /></div>
      {error ? <div className="px-5 pb-5"><PlatformErrorNotice error={error} /></div> : !rows ? <p className="px-5 pb-5 text-sm text-ink-500">Loading…</p> : rows.length === 0 ? <p className="px-5 pb-5 text-sm text-ink-500">Nothing sent outside the inbox yet.</p> : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-canvas text-xs text-ink-500"><tr><th className="px-5 py-2 font-medium">When</th><th className="px-3 py-2 font-medium">To</th><th className="px-3 py-2 font-medium">By</th><th className="px-3 py-2 font-medium">Message</th><th className="px-3 py-2 font-medium">Status</th></tr></thead>
            <tbody className="divide-y divide-line">
              {rows.map((r) => (
                <tr key={r.out_id}>
                  <td className="whitespace-nowrap px-5 py-2 text-ink-500">{formatDateTime(r.created_at)}</td>
                  <td className="px-3 py-2">{r.display_name ?? '—'}{r.customer_of ? ` of ${r.customer_of}` : ''} <span className="text-ink-500">{r.to_addr}</span></td>
                  <td className="px-3 py-2">{CHANNELS[r.channel]}</td>
                  <td className="max-w-64 truncate px-3 py-2">{r.subject}</td>
                  <td className={`px-3 py-2 ${r.status === 'failed' ? 'text-status-overdue' : ''}`}>{STATUS[r.status] ?? r.status}{r.provider === 'log' ? ' (test provider)' : ''}{r.error ? `: ${r.error}` : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  )
}

/** For admins: customers who used the link in a message to stop them, and a way to start again when one asks. */
function CustomerStops() {
  const uid = useId()
  const toast = useToast()
  const [rows, setRows] = useState<{ address: string; created_at: string }[] | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [address, setAddress] = useState('')
  const [busy, setBusy] = useState(false)
  const [restartError, setRestartError] = useState<string | null>(null)
  const load = (signal?: AbortSignal) => papi<{ optouts: { address: string; created_at: string }[] }>('/customer-optouts', { signal }).then((r) => setRows(r.optouts), (e) => !signal?.aborted && setError(e))
  useEffect(() => {
    const ctrl = new AbortController()
    void load(ctrl.signal)
    return () => ctrl.abort()
  }, [])
  const restart = async () => {
    setBusy(true)
    setRestartError(null)
    try {
      await papi('/customer-optouts/restart', { body: { address } })
      toast.show('Messages to that customer can go again.')
      setAddress('')
      await load()
    } catch (e) {
      setRestartError(e instanceof Error ? e.message : 'That did not work.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Card className="p-5" role="region" aria-label="Customers who stopped messages">
      <SectionHeader title="Customers who stopped messages" subtitle="Every message to a customer ends with a link to stop. Nothing more goes to these addresses." />
      {error ? <PlatformErrorNotice error={error} /> : !rows ? <p className="text-sm text-ink-500">Loading…</p> : rows.length === 0 ? <p className="text-sm text-ink-500">No customer has stopped messages.</p> : (
        <ul className="divide-y divide-line text-sm">
          {rows.map((r) => <li key={`${r.address}-${r.created_at}`} className="flex justify-between py-1.5"><span>{r.address}</span><span className="text-ink-500">{formatDateTime(r.created_at)}</span></li>)}
        </ul>
      )}
      <form className="mt-4 flex flex-wrap items-end gap-2" onSubmit={(ev) => { ev.preventDefault(); if (address.trim()) void restart() }}>
        <label htmlFor={`${uid}-a`} className="w-full text-sm font-medium">Start again for a customer who asks you to</label>
        <input id={`${uid}-a`} value={address} onChange={(ev) => setAddress(ev.target.value)} className={`${inputCls} max-w-xs`} placeholder="Their phone number or e-mail" aria-describedby={restartError ? `${uid}-e` : undefined} />
        <Button type="submit" variant="secondary" disabled={busy || !address.trim()}>Start again</Button>
        {restartError && <p id={`${uid}-e`} role="alert" className="w-full text-xs font-medium text-status-overdue">{restartError}</p>}
      </form>
    </Card>
  )
}
