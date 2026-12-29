import { AlertTriangle, Bell, CheckCheck, ChevronRight, Loader2, Settings } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Button, ButtonLink } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { EmptyState } from '../../components/ui/EmptyState'
import { papi } from '../../services/platform/api'
import { formatDateTime } from '../records/formatText'
import { Page, PageTitle, PlatformErrorNotice } from '../records/PlatformNotice'
import { announceInbox, type InboxCount } from './useInboxCount'

type Message = { message_id: string; source: string; object: string | null; record_id: string | null; link: string | null; title: string; body: string; urgency: 'urgent' | 'normal'; created_at: string; read_at: string | null }

/** Where a message leads: its record, or the page the system message names (only paths inside MITHRA). */
const targetOf = (m: Message) => (m.object && m.record_id ? `/o/${m.object}/${m.record_id}` : m.link?.startsWith('/') && !m.link.startsWith('//') ? m.link : null)

/** The in-app inbox (Bible Ch.19): messages sent to this person by automations and by MITHRA itself. */
export function InboxPage() {
  const [params, setParams] = useSearchParams()
  const unreadOnly = params.get('show') === 'unread'
  const [data, setData] = useState<{ key: string; messages: Message[] } | null>(null)
  const [count, setCount] = useState<InboxCount | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [attempt, setAttempt] = useState(0)
  const [busy, setBusy] = useState(false)
  const key = `${unreadOnly}:${attempt}`

  useEffect(() => {
    const ctrl = new AbortController()
    papi<{ messages: Message[] } & InboxCount>(`/notifications?limit=100${unreadOnly ? '&unread=true' : ''}`, { signal: ctrl.signal }).then(
      (r) => {
        setData({ key: `${unreadOnly}:${attempt}`, messages: r.messages })
        setCount({ unread: r.unread, urgent: r.urgent })
        announceInbox({ unread: r.unread, urgent: r.urgent })
        setError(null)
      },
      (e) => !ctrl.signal.aborted && setError(e),
    )
    return () => ctrl.abort()
  }, [unreadOnly, attempt])

  const update = (c: InboxCount, read: (m: Message) => boolean) => {
    setCount(c)
    announceInbox(c)
    const at = new Date().toISOString()
    setData((d) => d && { ...d, messages: d.messages.map((m) => (!m.read_at && read(m) ? { ...m, read_at: at } : m)) })
  }
  const markOne = (m: Message) => {
    if (m.read_at) return
    papi<InboxCount>(`/notifications/${m.message_id}/read`, { method: 'POST' }).then((c) => update(c, (x) => x.message_id === m.message_id), setError)
  }
  const markAll = () => {
    setBusy(true)
    papi<InboxCount>('/notifications/read-all', { method: 'POST' }).then((c) => update(c, () => true), setError).finally(() => setBusy(false))
  }

  const messages = data?.key === key ? data.messages : null
  return (
    <Page>
      <PageTitle
        title="Inbox"
        subtitle={count ? (count.unread ? `${count.unread} unread${count.urgent ? `, ${count.urgent} urgent` : ''}` : 'All read') : 'Messages from your organisation’s automations'}
        actions={<><ButtonLink to="/inbox/settings" variant="secondary"><Settings className="size-4" aria-hidden /> Settings</ButtonLink><Button type="button" variant="secondary" disabled={busy || !count?.unread} onClick={markAll}><CheckCheck className="size-4" aria-hidden /> Mark all read</Button></>}
      />
      <div role="tablist" aria-label="Which messages" className="mb-4 inline-flex gap-1 rounded-xl border border-line bg-surface p-1">
        {[{ id: 'all', label: 'All' }, { id: 'unread', label: 'Unread' }].map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={(t.id === 'unread') === unreadOnly} onClick={() => setParams(t.id === 'unread' ? { show: 'unread' } : {}, { replace: true })} className={`rounded-lg px-3 py-1.5 text-sm font-medium ${(t.id === 'unread') === unreadOnly ? 'bg-brand-tint text-brand-700 ring-1 ring-inset ring-brand-600/40' : 'text-ink-700 hover:bg-canvas'}`}>
            {t.label}
          </button>
        ))}
      </div>
      {error ? <PlatformErrorNotice error={error} onRetry={() => setAttempt((a) => a + 1)} /> : !messages ? (
        <p className="flex items-center gap-2 text-sm text-ink-500"><Loader2 className="size-4 animate-spin" aria-hidden /> Loading messages…</p>
      ) : messages.length === 0 ? (
        <Card><EmptyState icon={Bell} title={unreadOnly ? 'Nothing unread' : 'No messages yet'}>Messages arrive here when an automation sends a notification to you, or when someone asks you to review a change.</EmptyState></Card>
      ) : (
        <Card className="overflow-hidden">
          <ul className="divide-y divide-line">
            {messages.map((m) => {
              const to = targetOf(m)
              const body = (
                <>
                  <span className={`mt-1.5 size-2 shrink-0 rounded-full ${m.read_at ? 'bg-transparent' : m.urgency === 'urgent' ? 'bg-status-overdue' : 'bg-brand-600'}`} aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className={`text-sm ${m.read_at ? 'text-ink-700' : 'font-semibold'}`}>{m.title}</span>
                      {m.urgency === 'urgent' && <span className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-status-overdue"><AlertTriangle className="size-3" aria-hidden /> Urgent</span>}
                      {!m.read_at && <span className="sr-only">(unread)</span>}
                    </span>
                    {m.body && <span className="mt-0.5 block whitespace-pre-line text-sm text-ink-500">{m.body}</span>}
                    <span className="mt-1 block text-xs text-ink-500">{formatDateTime(m.created_at)}</span>
                  </span>
                </>
              )
              return (
                <li key={m.message_id} className="flex items-start gap-2 px-4 py-3">
                  {to ? (
                    <Link to={to} onClick={() => markOne(m)} className="flex min-w-0 flex-1 items-start gap-3 rounded-lg hover:text-brand-700">
                      {body}
                      <ChevronRight className="mt-1 size-4 shrink-0 text-ink-300" aria-hidden />
                    </Link>
                  ) : <div className="flex min-w-0 flex-1 items-start gap-3">{body}</div>}
                  {!m.read_at && (
                    <button type="button" onClick={() => markOne(m)} className="shrink-0 rounded-lg px-2 py-1 text-xs font-medium text-brand-700 hover:bg-brand-50" aria-label={`Mark “${m.title}” as read`}>
                      Mark read
                    </button>
                  )}
                </li>
              )
            })}
          </ul>
        </Card>
      )}
      <p className="mt-4 text-xs text-ink-500">Every message is here. Some can also reach you by phone notification, e-mail, SMS or WhatsApp: choose in <Link to="/inbox/settings" className="font-medium text-brand-700 hover:underline">Settings</Link>.</p>
    </Page>
  )
}
