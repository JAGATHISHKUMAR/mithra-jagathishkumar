import { AlertTriangle, ArrowLeft, BookOpenText, CheckCircle2, ChevronRight, Loader2, MessageCircleQuestion, Sparkles, Wand2 } from 'lucide-react'
import { useCallback, useEffect, useId, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Button, ButtonLink } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { papi, PlatformApiError } from '../../services/platform/api'
import { formatDateTime } from '../records/formatText'
import { Page, PageTitle, PlatformErrorNotice } from '../records/PlatformNotice'
import { inputCls } from '../sourcing/formStyles'

type Mode = 'genesis' | 'evolution' | 'explain'
type Issue = { component?: string; path?: string; code: string; message: string; remediation?: string }
type Intent = {
  mode: Mode
  summary: string
  entities: string[]
  processes: string[]
  roles: string[]
  evidence: string[]
  vocabulary: { theirs: string; ours: string }[]
  template: { id: string; label: string; why: string } | null
  out_of_scope: string[]
}
type Cited = { ref: string; type: string; label: string; object: string | null; summary: string }
type Run = {
  id: string
  mode: Mode
  prompt: string
  intent: Intent
  source: 'ai' | 'rules'
  model: string | null
  status: 'understood' | 'staged' | 'needs_attention' | 'answered' | 'no_match'
  changeset_id: string | null
  attempts: { n: number; errors: Issue[] }[]
  result: { walkthrough?: string[]; notes?: string[]; unplaced?: string[]; answer?: string; lines?: string[]; cited?: Cited[] } | null
  outcome: { changeset_status: string; rolled_back: boolean; edited_by_person: number; staged_count: number } | null
  user?: { display_name: string }
  created_at: string
  fallback?: string | null
  templates?: { id: string; label: string; score: number; matched: string[] }[]
}
type Status = { ai: boolean; model: string | null; max_attempts: number; autonomy: 'L1' }
type History = { runs: Run[]; quality: { published: number; reworked: number; rolled_back: number } }

const MODE_LABEL: Record<Mode, string> = { genesis: 'Start from a template', evolution: 'Change your setup', explain: 'Question' }

const RULE_EXAMPLES = [
  'Add a date field Next visit date to Field task',
  'Add a dropdown question Risk with choices Low, Medium, High to Borrower',
  'Make Phone required on Borrower',
  'Create an object Vehicle with fields Registration number, Insurance expiry (date), Odometer (number)',
  'Text the customer when a Delivery is created',
  'Report the number of Visits by Branch split by Outcome',
]
const AI_EXAMPLES = [
  'We are a 60-agent NBFC doing two-wheeler loan collection across Karnataka',
  'Collection visits marked Not available need a follow-up task for the next day',
  'Borrowers need their shop’s GST number, and it must be 15 characters',
]

/**
 * The AI Builder (Bible Ch.38): describe it, check what was understood, stage it, review the story, publish
 * it yourself. Nothing here publishes: the changeset page does, after a person reads the plan.
 */
export function BuilderPage() {
  const [status, setStatus] = useState<Status | null>(null)
  const [history, setHistory] = useState<History | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [tab, setTab] = useState<'build' | 'ask'>('build')
  const [attempt, setAttempt] = useState(0)

  const loadHistory = useCallback(() => {
    papi<History>('/builder/runs?limit=20').then(setHistory, () => undefined)
  }, [])

  useEffect(() => {
    const ctrl = new AbortController()
    papi<Status>('/builder/status', { signal: ctrl.signal }).then(
      (s) => {
        setStatus(s)
        setError(null)
      },
      (e) => !ctrl.signal.aborted && setError(e),
    )
    papi<History>('/builder/runs?limit=20', { signal: ctrl.signal }).then(setHistory, () => undefined)
    return () => ctrl.abort()
  }, [attempt])

  return (
    <Page wide>
      <PageTitle
        title="AI Builder"
        subtitle="Describe what should change. You review it before anything goes live."
      />
      {error ? <PlatformErrorNotice error={error} onRetry={() => setAttempt((a) => a + 1)} /> : null}
      {status && (
        <p className={`mb-4 flex items-start gap-2 rounded-xl px-3 py-2 text-sm ${status.ai ? 'bg-brand-50 text-brand-900' : 'bg-amber-50 text-amber-900'}`}>
          <Sparkles className="mt-0.5 size-4 shrink-0" aria-hidden />
          {status.ai ? (
            <span>AI is on ({status.model}). Every change is checked by the same validator as the Studio, corrected up to {status.max_attempts} times, and saved as a draft for you to publish.</span>
          ) : (
            <span>No AI provider is set up on the server, so the Builder works on rules: it matches templates, understands a few kinds of request (examples below) and answers questions from your configuration.</span>
          )}
        </p>
      )}
      <div role="tablist" aria-label="What to do" className="mb-4 inline-flex rounded-xl border border-line bg-surface p-1">
        {([['build', 'Build or change', Wand2], ['ask', 'Ask about your setup', MessageCircleQuestion]] as const).map(([id, label, Icon]) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium ${tab === id ? 'bg-brand-tint text-brand-700 ring-1 ring-inset ring-brand-600/40' : 'text-ink-700 hover:bg-canvas'}`}
          >
            <Icon className="size-4" aria-hidden /> {label}
          </button>
        ))}
      </div>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div role="tabpanel">{status && (tab === 'build' ? <BuildFlow status={status} onDone={loadHistory} /> : <AskFlow onDone={loadHistory} />)}</div>
        <HistoryPanel history={history} />
      </div>
    </Page>
  )
}

function useFormError() {
  const [field, setField] = useState<string | null>(null)
  const [form, setForm] = useState<unknown>(null)
  return {
    field,
    form,
    clear: () => {
      setField(null)
      setForm(null)
    },
    take: (e: unknown) => {
      if (e instanceof PlatformApiError && e.status === 422 && e.issues.some((i) => i.path)) setField(e.issues[0].message)
      else setForm(e)
    },
    setField,
  }
}

function BuildFlow({ status, onDone }: { status: Status; onDone: () => void }) {
  const uid = useId()
  const [params] = useSearchParams()
  // A suggestion from Logic arrives as ?prompt=…, ready to send.
  const [prompt, setPrompt] = useState(() => params.get('prompt') ?? '')
  const [run, setRun] = useState<Run | null>(null)
  const [busy, setBusy] = useState<'understand' | 'stage' | null>(null)
  const err = useFormError()

  async function understand(e?: FormEvent) {
    e?.preventDefault()
    err.clear()
    if (prompt.trim().length < 3) return err.setField('Describe what you want in a few words.')
    setBusy('understand')
    try {
      setRun((await papi<{ run: Run }>('/builder/understand', { body: { prompt: prompt.trim() } })).run)
      onDone()
    } catch (x) {
      err.take(x)
    } finally {
      setBusy(null)
    }
  }

  async function stage() {
    if (!run) return
    err.clear()
    setBusy('stage')
    try {
      setRun((await papi<{ run: Run }>(`/builder/runs/${run.id}/stage`, { method: 'POST' })).run)
      onDone()
    } catch (x) {
      err.take(x)
    } finally {
      setBusy(null)
    }
  }

  const reset = () => {
    setRun(null)
    err.clear()
  }

  // Step 1: describe.
  if (!run)
    return (
      <Card className="p-5">
        <form onSubmit={understand} noValidate className="flex flex-col gap-3">
          <label htmlFor={`${uid}-p`} className="text-sm font-semibold text-ink-900">What do you want?</label>
          <textarea
            id={`${uid}-p`}
            value={prompt}
            onChange={(e) => {
              setPrompt(e.target.value)
              err.setField(null)
            }}
            rows={4}
            className={inputCls}
            placeholder={status.ai ? 'e.g. Our agents need to record the shop’s GST number on every borrower' : 'e.g. Add a date field Next visit date to Field task'}
            aria-invalid={!!err.field || undefined}
            aria-describedby={err.field ? `${uid}-p-err` : `${uid}-p-hint`}
          />
          {err.field ? <p id={`${uid}-p-err`} className="text-xs font-medium text-status-overdue">{err.field}</p> : <p id={`${uid}-p-hint`} className="text-xs text-ink-500">First you check what the Builder understood. Nothing changes until you say so.</p>}
          {err.form ? <PlatformErrorNotice error={err.form} /> : null}
          <div>
            <p className="text-xs font-medium text-ink-500">Try</p>
            <div className="mt-1 flex flex-wrap gap-2">
              {(status.ai ? [...AI_EXAMPLES, RULE_EXAMPLES[0]] : RULE_EXAMPLES).map((ex) => (
                <button key={ex} type="button" onClick={() => setPrompt(ex)} className="rounded-full border border-line bg-canvas px-3 py-1 text-left text-xs text-ink-700 hover:border-brand-600">
                  {ex}
                </button>
              ))}
            </div>
          </div>
          <div className="flex justify-end">
            <Button type="submit" disabled={busy !== null}>{busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Sparkles className="size-4" aria-hidden />} Understand</Button>
          </div>
        </form>
      </Card>
    )

  // Step 2: what was understood, played back before anything is generated.
  if (run.status === 'understood')
    return (
      <Card className="flex flex-col gap-4 p-5">
        <BackLink onClick={reset} label="Change the description" />
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-ink-500">{MODE_LABEL[run.intent.mode]} · understood by {run.source === 'ai' ? 'AI' : 'rules'}</p>
          <h2 className="mt-1 text-lg font-semibold text-ink-900">Here’s what I understood</h2>
          <p className="mt-1 text-sm text-ink-700">{run.intent.summary}</p>
        </div>
        {run.fallback && <Notice tone="amber">{run.fallback}</Notice>}
        {run.intent.template && (
          <div className="rounded-xl border border-brand-200 bg-brand-50 p-3 text-sm">
            <p className="font-semibold text-brand-900">Start from the {run.intent.template.label} template</p>
            <p className="mt-0.5 text-brand-900">{run.intent.template.why} Starting from a tested template is more reliable than building from nothing; you then ask for the differences.</p>
          </div>
        )}
        <Facts intent={run.intent} />
        {run.intent.out_of_scope.length > 0 && (
          <div className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
            <p className="flex items-center gap-1.5 font-semibold"><AlertTriangle className="size-4" aria-hidden /> Not possible yet</p>
            <ul className="mt-1 list-disc pl-5">{run.intent.out_of_scope.map((x) => <li key={x}>{x}</li>)}</ul>
          </div>
        )}
        {err.form ? <PlatformErrorNotice error={err.form} /> : null}
        {run.intent.mode === 'explain' ? (
          <Notice tone="brand">This reads as a question. Ask it under “Ask about your setup”.</Notice>
        ) : (
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="secondary" onClick={reset}>Not right, change it</Button>
            <Button onClick={() => void stage()} disabled={busy !== null}>
              {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Wand2 className="size-4" aria-hidden />} {run.intent.mode === 'genesis' ? `Use the ${run.intent.template?.label ?? ''} template` : 'Save as a draft'}
            </Button>
          </div>
        )}
        {busy === 'stage' && run.source === 'ai' && <p role="status" className="text-xs text-ink-500">Generating and checking. This can take up to a minute.</p>}
      </Card>
    )

  // Step 3: the staged change, told as a story, with the way to review and publish it.
  return <StagedResult run={run} onAgain={() => { reset(); setPrompt('') }} />
}

function StagedResult({ run, onAgain }: { run: Run; onAgain: () => void }) {
  const r = run.result ?? {}
  return (
    <Card className="flex flex-col gap-4 p-5">
      <BackLink onClick={onAgain} label="Ask for another change" />
      {run.status === 'staged' && (
        <div className="flex items-start gap-2">
          <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-green-700" aria-hidden />
          <div>
            <h2 className="text-lg font-semibold text-ink-900">Ready for your review</h2>
            <p className="text-sm text-ink-500">Passed every check{run.attempts.length > 1 ? ` after ${run.attempts.length} attempts` : ''}. Read what will happen, then review the plan and publish it.</p>
          </div>
        </div>
      )}
      {run.status === 'needs_attention' && (
        <div className="flex items-start gap-2">
          <AlertTriangle className="mt-0.5 size-5 shrink-0 text-amber-700" aria-hidden />
          <div>
            <h2 className="text-lg font-semibold text-ink-900">Saved as a draft, but it needs your attention</h2>
            <p className="text-sm text-ink-500">The checks still found problems after {run.attempts.length} attempt{run.attempts.length === 1 ? '' : 's'}. The draft is kept: open it to fix the rest in the Studio.</p>
          </div>
        </div>
      )}
      {run.status === 'no_match' && (
        <div className="flex items-start gap-2">
          <AlertTriangle className="mt-0.5 size-5 shrink-0 text-amber-700" aria-hidden />
          <div>
            <h2 className="text-lg font-semibold text-ink-900">Nothing changed</h2>
            <ul className="mt-1 list-disc pl-5 text-sm text-ink-700">{(r.notes ?? []).map((n) => <li key={n}>{n}</li>)}</ul>
          </div>
        </div>
      )}
      {run.fallback && <Notice tone="amber">{run.fallback}</Notice>}
      {(r.walkthrough?.length ?? 0) > 0 && (
        <section>
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-ink-900"><BookOpenText className="size-4" aria-hidden /> What will happen after you publish</h3>
          <ol className="mt-2 flex flex-col gap-1.5 text-sm text-ink-700">
            {r.walkthrough!.map((l, i) => (
              <li key={i} className="flex gap-2"><ChevronRight className="mt-0.5 size-4 shrink-0 text-ink-500" aria-hidden />{l}</li>
            ))}
          </ol>
        </section>
      )}
      {run.status !== 'no_match' && (r.notes?.length ?? 0) > 0 && (
        <section>
          <h3 className="text-sm font-semibold text-ink-900">Assumptions to check</h3>
          <ul className="mt-1 list-disc pl-5 text-sm text-ink-700">{r.notes!.map((n) => <li key={n}>{n}</li>)}</ul>
        </section>
      )}
      {(r.unplaced?.length ?? 0) > 0 && (
        <div className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
          <p className="font-semibold">Left out (not possible yet)</p>
          <ul className="mt-1 list-disc pl-5">{r.unplaced!.map((x) => <li key={x}>{x}</li>)}</ul>
        </div>
      )}
      {run.attempts.length > 0 && run.status !== 'no_match' && (
        <details className="rounded-xl border border-line p-3 text-sm">
          <summary className="cursor-pointer font-medium text-ink-900">How the Builder checked it ({run.attempts.length} attempt{run.attempts.length === 1 ? '' : 's'}, by {run.source === 'ai' ? 'AI' : 'rules'})</summary>
          <ol className="mt-2 flex flex-col gap-2">
            {run.attempts.map((a) => (
              <li key={a.n}>
                <span className="font-medium">Attempt {a.n}:</span>{' '}
                {a.errors.length === 0 ? 'passed every check.' : `${a.errors.length} problem${a.errors.length === 1 ? '' : 's'}`}
                {a.errors.length > 0 && (
                  <ul className="mt-1 list-disc pl-5 text-xs text-ink-700">
                    {a.errors.slice(0, 8).map((e, i) => <li key={i}>{e.component ? `${e.component}: ` : ''}{e.message}{e.path ? ` (${e.path})` : ''}</li>)}
                  </ul>
                )}
              </li>
            ))}
          </ol>
        </details>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="secondary" onClick={onAgain}>Ask for another change</Button>
        {run.changeset_id && (
          <ButtonLink to={`/studio/changesets/${run.changeset_id}`}>{run.status === 'staged' ? 'Review and publish' : 'Open the draft'}</ButtonLink>
        )}
      </div>
    </Card>
  )
}

function Facts({ intent }: { intent: Intent }) {
  const groups: [string, string[]][] = [
    ['Things you track', intent.entities],
    ['Steps and rules', intent.processes],
    ['People', intent.roles],
    ['Proof', intent.evidence],
  ]
  const shown = groups.filter(([, v]) => v.length)
  if (!shown.length && !intent.vocabulary.length) return null
  return (
    <div className="flex flex-col gap-2 text-sm">
      {shown.map(([label, v]) => (
        <div key={label} className="flex flex-wrap items-baseline gap-1.5">
          <span className="w-32 shrink-0 text-xs font-medium text-ink-500">{label}</span>
          {v.map((x) => <span key={x} className="rounded-full bg-canvas px-2 py-0.5 text-xs ring-1 ring-line">{x}</span>)}
        </div>
      ))}
      {intent.vocabulary.length > 0 && (
        <details className="text-xs text-ink-700">
          <summary className="cursor-pointer text-ink-500">Your words in MITHRA ({intent.vocabulary.length})</summary>
          <ul className="mt-1 pl-4">{intent.vocabulary.map((v) => <li key={v.theirs}>“{v.theirs}” → <code>{v.ours}</code></li>)}</ul>
        </details>
      )}
    </div>
  )
}

function AskFlow({ onDone }: { onDone: () => void }) {
  const uid = useId()
  const [question, setQuestion] = useState('')
  const [run, setRun] = useState<Run | null>(null)
  const [busy, setBusy] = useState(false)
  const err = useFormError()

  async function ask(e: FormEvent) {
    e.preventDefault()
    err.clear()
    if (question.trim().length < 3) return err.setField('Ask a question in a few words.')
    setBusy(true)
    try {
      setRun((await papi<{ run: Run }>('/builder/explain', { body: { question: question.trim() } })).run)
      onDone()
    } catch (x) {
      err.take(x)
    } finally {
      setBusy(false)
    }
  }

  const r = run?.result
  return (
    <div className="flex flex-col gap-4">
      <Card className="p-5">
        <form onSubmit={ask} noValidate className="flex flex-col gap-3">
          <label htmlFor={`${uid}-q`} className="text-sm font-semibold text-ink-900">Ask about your setup</label>
          <input
            id={`${uid}-q`}
            value={question}
            onChange={(e) => {
              setQuestion(e.target.value)
              err.setField(null)
            }}
            className={inputCls}
            placeholder="e.g. What happens when a waiver request is submitted?"
            aria-invalid={!!err.field || undefined}
            aria-describedby={err.field ? `${uid}-q-err` : `${uid}-q-hint`}
          />
          {err.field ? <p id={`${uid}-q-err`} className="text-xs font-medium text-status-overdue">{err.field}</p> : <p id={`${uid}-q-hint`} className="text-xs text-ink-500">Answers come from your published configuration and name the parts they rely on. Nothing is changed.</p>}
          {err.form ? <PlatformErrorNotice error={err.form} /> : null}
          <div className="flex justify-end">
            <Button type="submit" disabled={busy}>{busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <MessageCircleQuestion className="size-4" aria-hidden />} Ask</Button>
          </div>
        </form>
      </Card>
      {run && r && (
        <Card className="flex flex-col gap-3 p-5" aria-live="polite">
          <p className="text-xs font-semibold uppercase tracking-wide text-ink-500">Answer · {run.source === 'ai' ? `AI (${run.model})` : 'from your configuration'}</p>
          {run.fallback && <Notice tone="amber">{run.fallback}</Notice>}
          <p className="text-sm text-ink-900">{r.answer}</p>
          {(r.lines?.length ?? 0) > 0 && <ul className="flex flex-col gap-1.5 text-sm text-ink-700">{r.lines!.map((l) => <li key={l} className="flex gap-2"><ChevronRight className="mt-0.5 size-4 shrink-0 text-ink-500" aria-hidden />{l}</li>)}</ul>}
          {(r.cited?.length ?? 0) > 0 && (
            <div>
              <p className="text-xs font-medium text-ink-500">Based on</p>
              <ul className="mt-1 flex flex-wrap gap-2">
                {r.cited!.map((c) => (
                  <li key={c.ref}>
                    {c.object ? (
                      <Link to={`/studio/objects/${c.object}`} className="rounded-full bg-canvas px-2.5 py-0.5 text-xs text-brand-700 ring-1 ring-line hover:underline">{c.type.replace('_', ' ')}: {c.label}</Link>
                    ) : (
                      <span className="rounded-full bg-canvas px-2.5 py-0.5 text-xs ring-1 ring-line">{c.type.replace('_', ' ')}: {c.label}</span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Card>
      )}
    </div>
  )
}

function outcomeText(r: Run): string {
  if (r.mode === 'explain') return 'Answered'
  if (r.status === 'understood') return 'Not saved'
  if (r.status === 'no_match') return 'Nothing changed'
  const o = r.outcome
  if (!o) return r.status === 'needs_attention' ? 'Needs attention' : 'Draft'
  if (o.changeset_status === 'applied') return o.rolled_back ? 'Published, then rolled back' : o.edited_by_person ? `Published after you changed ${o.edited_by_person}` : 'Published as suggested'
  if (o.changeset_status === 'discarded') return 'Discarded'
  return r.status === 'needs_attention' ? 'Needs attention' : 'Waiting for review'
}

function HistoryPanel({ history }: { history: History | null }) {
  return (
    <aside aria-label="Recent requests">
      <Card className="p-4">
        <h2 className="text-sm font-semibold text-ink-900">Recent requests</h2>
        {history && history.quality.published > 0 && (
          <p className="mt-1 text-xs text-ink-500">
            {history.quality.published} published; {history.quality.reworked} changed by a person first; {history.quality.rolled_back} rolled back.
          </p>
        )}
        {!history && <p className="mt-2 text-xs text-ink-500">Loading…</p>}
        {history && history.runs.length === 0 && <p className="mt-2 text-xs text-ink-500">Nothing yet. Your requests and what became of them appear here.</p>}
        <ul className="mt-2 flex flex-col divide-y divide-line">
          {history?.runs.map((r) => (
            <li key={r.id} className="py-2 text-xs">
              <p className="line-clamp-2 text-ink-900">{r.prompt}</p>
              <p className="mt-0.5 text-ink-500">
                {outcomeText(r)} · {formatDateTime(r.created_at)}
                {r.changeset_id && r.outcome?.changeset_status !== 'discarded' && <> · <Link to={`/studio/changesets/${r.changeset_id}`} className="text-brand-700 hover:underline">changeset</Link></>}
              </p>
            </li>
          ))}
        </ul>
      </Card>
    </aside>
  )
}

function BackLink({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <button type="button" onClick={onClick} className="inline-flex items-center gap-1 self-start text-sm font-medium text-brand-700 hover:underline">
      <ArrowLeft className="size-4" aria-hidden /> {label}
    </button>
  )
}

function Notice({ tone, children }: { tone: 'amber' | 'brand'; children: string }) {
  return <p role="status" className={`rounded-lg px-3 py-2 text-sm ${tone === 'amber' ? 'bg-amber-50 text-amber-900' : 'bg-brand-50 text-brand-900'}`}>{children}</p>
}
