import { ArrowRight, Bot, CheckCircle2, Circle, Loader2, Send, Sparkles } from 'lucide-react'
import { useId, useState, type FormEvent, type ReactNode } from 'react'
import { stepOf, useSetupStatus, type SetupStatus } from './setupStatus'
import { Link } from 'react-router'
import { Button, ButtonLink } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { papi, PlatformApiError } from '../../services/platform/api'
import { useMetadata } from '../../services/platform/metadataContext'
import { SignInLinks } from '../auth/SignInLinks'
import { Page, PageTitle, PlatformErrorNotice } from '../records/PlatformNotice'
import { inputCls } from '../sourcing/formStyles'
import { ImportClients, TeamForm } from './SetupTools'
import { SuggestionsPanel } from './SuggestionsPanel'

/** The steps as the admin sees them: the team and their sign-ins are one step. */
const STEPS: { id: 'industry' | 'team' | 'clients' | 'automations' | 'go_live'; title: string }[] = [
  { id: 'industry', title: 'Your industry' },
  { id: 'team', title: 'Your team and their sign-ins' },
  { id: 'clients', title: 'Your clients' },
  { id: 'automations', title: 'Automations' },
  { id: 'go_live', title: 'Go live' },
]
const stepDone = (st: SetupStatus, id: (typeof STEPS)[number]['id']) => (id === 'team' ? st.done.team && st.done.people : st.done[id])

/**
 * Admin → Setup: one guided path from a new account to a working field team. Each step says what it is for, shows
 * what is already there, and does the work in place: the team (in bulk, with sign-ins), clients (from a
 * spreadsheet), automations (suggested for the industry), and going live. The assistant says what to do next and
 * why, and answers questions or drafts changes through the AI Builder.
 */
export function SetupPage() {
  const { snap } = useMetadata()
  const { status, error, reload, setStatus } = useSetupStatus()
  // The step open when the page loads is the next one; after that it stays where the admin is (a finished step must
  // not close under them while they copy their team's first passwords).
  const [open, setOpen] = useState<string | null>(null)
  const [first, setFirst] = useState<string | null>(null)
  if (status && first === null) setFirst(status.next ? stepOf(status.next.step) : '')
  const current = open ?? first
  const doneCount = status ? STEPS.filter((s) => stepDone(status, s.id)).length : 0

  return (
    <Page wide>
      <PageTitle title={status ? `Set up ${status.company}` : 'Setup'} subtitle="From a new account to a field team at work. Each step is done here; you can come back at any time." />
      {error ? <PlatformErrorNotice error={error} onRetry={reload} /> : null}
      {!status && !error && <p className="flex items-center gap-2 text-sm text-ink-500"><Loader2 className="size-4 animate-spin" aria-hidden /> Loading…</p>}
      {status && (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <div className="flex flex-col gap-3">
            <div>
              <p className="text-sm font-medium text-ink-900">{doneCount} of {STEPS.length} steps done</p>
              <div className="mt-1 h-2 rounded-full bg-line" role="progressbar" aria-label="Setup progress" aria-valuemin={0} aria-valuemax={STEPS.length} aria-valuenow={doneCount}>
                <div className="h-2 rounded-full bg-status-completed" style={{ width: `${(doneCount / STEPS.length) * 100}%` }} />
              </div>
            </div>
            <ol className="flex flex-col gap-3">
              {STEPS.map((s, i) => {
                const done = stepDone(status, s.id)
                const isOpen = current === s.id
                return (
                  <li key={s.id}>
                    <Card className={`p-0 ${isOpen ? 'ring-2 ring-brand-200' : ''}`}>
                      <h2>
                        <button type="button" aria-expanded={isOpen} aria-controls={`step-${s.id}`} onClick={() => setOpen(isOpen ? '' : s.id)} className="flex w-full items-center gap-3 px-4 py-3 text-left">
                          {done ? <CheckCircle2 className="size-5 shrink-0 text-status-completed" aria-label="Done" /> : <Circle className="size-5 shrink-0 text-ink-300" aria-label="Not done yet" />}
                          <span className="flex-1 font-semibold text-ink-900">{i + 1}. {s.title}</span>
                          <span className="text-xs text-ink-500">{summaryOf(status, s.id)}</span>
                        </button>
                      </h2>
                      {isOpen && (
                        <div id={`step-${s.id}`} className="border-t border-line px-4 py-4">
                          <StepBody id={s.id} status={status} reload={reload} onMarked={(st) => { setStatus(st); setOpen(st.next ? stepOf(st.next.step) : '') }} objectLabel={(api) => snap?.objects[api]?.label ?? api} />
                        </div>
                      )}
                    </Card>
                  </li>
                )
              })}
            </ol>
          </div>
          <SetupAssistant status={status} onOpenStep={(id) => setOpen(id)} />
        </div>
      )}
    </Page>
  )
}

function summaryOf(st: SetupStatus, id: (typeof STEPS)[number]['id']): string {
  switch (id) {
    case 'industry': return st.industry ? `${st.industry.label}${st.industry.installed ? '' : ' · not live yet'}` : 'Not chosen'
    case 'team': {
      const n = st.people.by_role.field_officer ?? 0
      return `${st.team.members} in the team · ${n} field sign-in${n === 1 ? '' : 's'}`
    }
    case 'clients': return st.clients.length ? st.clients.map((c) => `${c.count} ${c.plural_label.toLowerCase()}`).join(' · ') : '–'
    case 'automations': return `${st.automations.active} on · ${st.automations.suggested} suggested`
    case 'go_live': return `${st.work.count} ${st.work.objects[0]?.noun ?? 'work'}${st.work.count === 1 ? '' : 's'} planned`
  }
}

function seatsText(st: SetupStatus) {
  const left = (k: 'full' | 'field') => (st.licences.limits[k] === null ? 'no limit' : `${Math.max(0, st.licences.limits[k]! - st.licences.used[k])} left`)
  return `${st.licences.plan} plan: field sign-ins ${left('field')}, admin and manager sign-ins ${left('full')}. Team members without a sign-in are free.`
}

function StepBody({ id, status, reload, onMarked, objectLabel }: { id: (typeof STEPS)[number]['id']; status: SetupStatus; reload: () => void; onMarked: (s: SetupStatus) => void; objectLabel: (api: string) => string }) {
  const [busy, setBusy] = useState(false)
  const [importing, setImporting] = useState<string | null>(null)
  switch (id) {
    case 'industry':
      return status.industry?.installed ? (
        <Body text={`${status.industry.label} is live: its forms, workflow, rules and field app are published. Rename anything to your own words, or change the forms.`}>
          <ButtonLink to="/studio/terms" variant="secondary">Names & terms</ButtonLink>
          <ButtonLink to="/studio/forms" variant="secondary">Forms</ButtonLink>
        </Body>
      ) : (
        <Body text={status.industry ? `Your account is set up for ${status.industry.label}. Review and publish it to bring its forms, workflow and app.` : 'Choose the industry that fits your field work. It brings the forms, workflow and app; you change them after.'}>
          <ButtonLink to="/studio/templates">Open Industry <ArrowRight className="size-4" aria-hidden /></ButtonLink>
        </Body>
      )
    case 'team':
      if (!status.industry?.installed) return <NeedsIndustry />
      return (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-ink-700">Everyone who does field work, so work can be assigned to them. Field users get a sign-in to the field app; managers get the Manager portal.</p>
          <TeamForm onDone={reload} seats={seatsText(status)} />
          <p className="text-xs text-ink-500">Already added? See them in <Link className="font-medium text-brand-700 hover:underline" to={`/o/${status.team.object}`}>Field team</Link> and <Link className="font-medium text-brand-700 hover:underline" to="/studio/users">Users</Link>.</p>
        </div>
      )
    case 'clients':
      if (!status.industry?.installed) return <NeedsIndustry />
      if (!status.clients.length) return <Body text={`${status.industry.label} has no separate client list: each ${status.work.objects[0]?.noun ?? 'piece of work'} carries the customer's details. Nothing to import.`} />
      return (
        <div className="flex flex-col gap-4">
          <p className="text-sm text-ink-700">The places and people your team visits. Import them from a spreadsheet (save it as CSV from Excel or Google Sheets), or paste the rows.{status.clients.length > 1 ? ` Import ${status.clients[0].plural_label.toLowerCase()} first: ${status.clients.slice(1).map((c) => c.plural_label.toLowerCase()).join(' and ')} link to them by name.` : ''}</p>
          {status.clients.map((c) => (
            <section key={c.object} aria-label={c.plural_label} className="rounded-xl border border-line p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-semibold text-ink-900">{c.plural_label} <span className="font-normal text-ink-500">· {c.count} now</span></h3>
                {importing !== c.object && <Button variant="secondary" onClick={() => setImporting(c.object)}>Import {c.plural_label.toLowerCase()}</Button>}
              </div>
              {importing === c.object && <ClientImport object={c.object} onDone={reload} />}
            </section>
          ))}
        </div>
      )
    case 'automations':
      if (!status.industry?.installed) return <NeedsIndustry />
      return (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-ink-700">{status.automations.active} automation{status.automations.active === 1 ? '' : 's'} came with {status.industry.label} and {status.automations.active === 1 ? 'is' : 'are'} on. Below are more suggested for your industry, each with why it helps. Adding one puts it in your draft; publish the draft to switch it on.</p>
          <SuggestionsPanel objectLabel={objectLabel} />
          <div className="flex flex-wrap gap-2">
            <ButtonLink to="/studio/logic" variant="secondary">See all workflows & rules</ButtonLink>
            {!status.done.automations && (
              <Button disabled={busy} onClick={async () => { setBusy(true); try { onMarked(await papi<SetupStatus>('/setup/steps/automations/done', { method: 'POST' })) } finally { setBusy(false) } }}>
                <CheckCircle2 className="size-4" aria-hidden /> I’ve reviewed the automations
              </Button>
            )}
          </div>
        </div>
      )
    case 'go_live': {
      const w = status.work.objects[0]
      return (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-ink-700">{w ? `Plan the first ${w.noun}: it appears on the assignee’s Today screen and map. Then send your team their sign-in link.` : 'Send your team their sign-in link.'}</p>
          {w && <div><ButtonLink to={`/o/${w.object}/new`}>Plan the first {w.noun} <ArrowRight className="size-4" aria-hidden /></ButtonLink></div>}
          <SignInLinks portals={['field', 'manager']} intro="Send each person the link for their portal, with the username and first password from step 2. Field users can also install the Android app." />
        </div>
      )
    }
  }
}

function ClientImport({ object, onDone }: { object: string; onDone: () => void }) {
  const { snap } = useMetadata()
  const o = snap?.objects[object]
  return o ? <div className="mt-3"><ImportClients object={o} onDone={onDone} /></div> : null
}

function Body({ text, children }: { text: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-ink-700">{text}</p>
      {children && <div className="flex flex-wrap gap-2">{children}</div>}
    </div>
  )
}

function NeedsIndustry() {
  return <Body text="This step needs your industry to be live first (step 1)."><ButtonLink to="/studio/templates" variant="secondary">Open Industry</ButtonLink></Body>
}

// ---------- The setup assistant ----------

type Answer = { text: string; lines?: string[]; source: string; link?: { to: string; label: string }; step?: string }

/** Setup questions the assistant answers itself, from this organisation's setup (so it works without an AI provider). */
const HOW_TO: { re: RegExp; answer: (st: SetupStatus) => Answer }[] = [
  { re: /\b(import|excel|csv|spreadsheet|sheet|upload|bulk)\b/i, answer: (st) => ({ text: st.clients.length ? `Open step 3 and choose “Import ${st.clients[0].plural_label.toLowerCase()}”. Save your sheet as CSV (or paste the rows), check which column goes to which field, check the rows, then import. Rows that cannot be read are listed with the reason.` : 'Your industry has no separate client list to import.', source: 'From your setup', step: 'clients' }) },
  { re: /\b(user|sign[- ]?in|login|log in|password|invite|access|team|officer|staff|employee)s?\b/i, answer: (st) => ({ text: `Open step 2 and add people in rows (or paste them from a sheet). “Field user” gives a field-app sign-in; “Manager” gives the Manager portal. Each gets a username and a first password, shown once to hand out. ${seatsText(st)}`, source: 'From your setup', step: 'team' }) },
  { re: /\b(automat\w*|remind\w*|notif\w*|alert\w*|follow[- ]?up)\b/i, answer: (st) => ({ text: `${st.automations.active} automations are on and ${st.automations.suggested} more are suggested for ${st.industry?.label ?? 'your industry'} in step 4. To make your own, describe it here, e.g. “when a visit is missed, notify the manager”, and the AI Builder drafts it for you to review.`, source: 'From your setup', step: 'automations' }) },
  { re: /\b(app|apk|android|phone|mobile app|link)\b/i, answer: () => ({ text: 'Field users sign in at the Field link in step 5, in a browser or the Android app. Managers use the Manager link. Admin is on the web only.', source: 'From your setup', step: 'go_live' }) },
  { re: /\b(rename|terms?|words?|label|call)\b/i, answer: () => ({ text: 'Names & terms changes what things are called everywhere (for example “Team member” to “Agent”). Forms changes the fields people fill in.', source: 'From your setup', link: { to: '/studio/terms', label: 'Names & terms' } }) },
  { re: /\b(trial|plan|price|pay|bill|invoice)\w*\b/i, answer: (st) => ({ text: `You are on the ${st.licences.plan} plan. Plan & usage shows your users, limits and invoices.`, source: 'From your setup', link: { to: '/studio/plan', label: 'Plan & usage' } }) },
]

/** Asking for a change rather than about one: it goes to the AI Builder, which drafts it for review. */
const CHANGE = /^(please\s+)?(add|make|create|change|rename|remove|delete|require|send|notify|when|if|every|track|capture|record|set|allow|stop|show|hide)\b/i

function SetupAssistant({ status, onOpenStep }: { status: SetupStatus; onOpenStep: (id: string) => void }) {
  const uid = useId()
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const [answers, setAnswers] = useState<{ q: string; a: Answer }[]>([])
  const next = status.next

  async function ask(e?: FormEvent, text = q) {
    e?.preventDefault()
    const question = text.trim()
    if (question.length < 3) return
    setQ('')
    const own = /\b(next|what now|what should|where do i start|start)\b/i.test(question)
      ? { text: next ? next.reason : 'Every step is done. Your team can start work.', source: 'From your setup', step: next ? stepOf(next.step) : undefined }
      : HOW_TO.find((h) => h.re.test(question))?.answer(status)
    if (own && !CHANGE.test(question)) return setAnswers((a) => [{ q: question, a: own }, ...a])
    if (CHANGE.test(question)) {
      return setAnswers((a) => [{ q: question, a: { text: 'That is a change to your setup. The AI Builder drafts it as forms, fields or automations for you to review; nothing goes live until you publish.', source: 'Change request', link: { to: `/studio/builder?prompt=${encodeURIComponent(question)}`, label: 'Draft it in the AI Builder' } } }, ...a])
    }
    setBusy(true)
    try {
      const r = await papi<{ run: { source: 'ai' | 'rules'; model: string | null; result: { answer: string; lines: string[]; declined?: boolean } }; fallback?: string | null }>('/builder/explain', { body: { question } })
      const res = r.run.result
      setAnswers((a) => [{ q: question, a: { text: res.answer, lines: res.lines, source: r.run.source === 'ai' ? `Answered by AI (${r.run.model}) from your configuration` : 'Answered from your configuration (rules, no AI)' } }, ...a])
    } catch (x) {
      setAnswers((a) => [{ q: question, a: { text: x instanceof PlatformApiError ? x.message : 'The assistant could not answer. Try again.', source: 'Error' } }, ...a])
    } finally {
      setBusy(false)
    }
  }

  return (
    <aside aria-label="Setup assistant" className="lg:sticky lg:top-4 lg:self-start">
      <Card className="flex flex-col gap-3 p-4">
        <h2 className="flex items-center gap-2 font-semibold text-ink-900"><Bot className="size-5 text-brand-700" aria-hidden /> Setup assistant</h2>
        <div className="rounded-xl bg-brand-50 p-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-brand-700">{next ? 'Next' : 'All set'}</p>
          <p className="mt-1 text-sm text-ink-900">{next ? next.reason : 'Every step is done. Your team can start work; come back here to add people or import more clients.'}</p>
          {next && <Button variant="ghost" className="mt-1 -ml-2" onClick={() => onOpenStep(stepOf(next.step))}>Go to step <ArrowRight className="size-4" aria-hidden /></Button>}
          <p className="mt-1 text-[11px] text-ink-500">Worked out from your setup: the first step not yet done, in the order the field app needs them.</p>
        </div>
        <form onSubmit={ask} className="flex flex-col gap-2">
          <label htmlFor={`${uid}-q`} className="text-sm font-medium text-ink-900">Ask, or describe a change</label>
          <div className="flex gap-2">
            <input id={`${uid}-q`} value={q} onChange={(e) => setQ(e.target.value)} className={inputCls} placeholder="How do I import my outlets?" autoComplete="off" />
            <Button type="submit" disabled={busy || q.trim().length < 3} aria-label="Ask">{busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Send className="size-4" aria-hidden />}</Button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {['What should I do next?', 'How do I give my team sign-ins?', 'How do I import from Excel?', 'Notify the manager when a visit is missed'].map((s) => (
              <button key={s} type="button" onClick={() => void ask(undefined, s)} className="rounded-full border border-line px-2.5 py-1 text-xs text-ink-700 hover:bg-canvas">{s}</button>
            ))}
          </div>
        </form>
        {answers.length > 0 && (
          <ul className="flex flex-col gap-3" aria-live="polite">
            {answers.map(({ q: question, a }, i) => (
              <li key={answers.length - i} className="rounded-xl border border-line p-3">
                <p className="text-xs font-medium text-ink-500">{question}</p>
                <p className="mt-1 text-sm text-ink-900">{a.text}</p>
                {a.lines && a.lines.length > 0 && <ul className="mt-1 list-disc pl-5 text-xs text-ink-700">{a.lines.slice(0, 6).map((l) => <li key={l}>{l}</li>)}</ul>}
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  {a.step && <Button variant="ghost" className="-ml-2" onClick={() => onOpenStep(a.step!)}>Open the step <ArrowRight className="size-4" aria-hidden /></Button>}
                  {a.link && <Link to={a.link.to} className="inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline"><Sparkles className="size-4" aria-hidden /> {a.link.label}</Link>}
                </div>
                <p className="mt-1 text-[11px] text-ink-500">{a.source}</p>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </aside>
  )
}
