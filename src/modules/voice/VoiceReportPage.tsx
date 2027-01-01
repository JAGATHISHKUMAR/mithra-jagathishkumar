import { Bot, FileText, Keyboard, Loader2, MessagesSquare, Mic, Sparkles, Square } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { SyntheticBadge } from '../../components/ui/SyntheticBadge'
import { CURRENT_OFFICER_ID } from '../../data/demo'
import { customersForOfficer, getCustomer, todaysTasks } from '../../data/selectors'
import { extractVisitReport, getAiStatus, type AiStatus } from '../../services/ai/api'
import { EMPTY_DRAFT, type CustomerOption, type Extraction } from '../../services/ai/visitReport'
import { SPEECH_LANGUAGES, useSpeechRecognition } from '../../services/voice/useSpeechRecognition'
import { useTasks } from '../tasks/useTasks'
import type { GuidedLang } from '../../services/voice/lexicon'
import { GuidedReport } from './GuidedReport'
import { ReportReview } from './ReportReview'

const EXAMPLES: Record<string, string> = {
  default: 'Visited Lakshmi Devi. She paid 1000 rupees and will pay the balance of 500 on Friday. She said tailoring orders are slow this month.',
  'Saraswathi N.': 'Met Saraswathi at her house. She could not pay today, she promised to pay 1250 rupees on the 28th. Her husband is unwell.',
  'Manjula K.': 'Manjula was not at home, the house was locked. Neighbour said she has gone to her village. Visit again tomorrow.',
}

export function VoiceReportPage() {
  const { tasks } = useTasks()
  const [params, setParams] = useSearchParams()
  const [ai, setAi] = useState<AiStatus | null>(null)
  const [lang, setLang] = useState<string>('en-IN')
  const [transcript, setTranscript] = useState('')
  const [extracting, setExtracting] = useState(false)
  const [result, setResult] = useState<{ extraction: Extraction; transcript: string; manual: boolean } | null>(null)
  const [guided, setGuided] = useState(false)
  const reviewRef = useRef<HTMLHeadingElement>(null)

  const officerCustomers = useMemo(() => customersForOfficer(CURRENT_OFFICER_ID), [])
  const options: CustomerOption[] = useMemo(() => officerCustomers.map((c) => ({ id: c.id, name: c.name, locality: c.locality })), [officerCustomers])
  const dueToday = useMemo(() => new Set(todaysTasks(CURRENT_OFFICER_ID, tasks).map((t) => t.customerId).filter(Boolean)), [tasks])
  const selected = params.get('customer')
  const selectedId = selected && options.some((o) => o.id === selected) ? selected : null

  useEffect(() => {
    let live = true
    getAiStatus().then((s) => live && setAi(s))
    return () => {
      live = false
    }
  }, [])

  const appendFinal = useCallback((text: string) => setTranscript((t) => (t ? `${t.trimEnd()} ${text}` : text)), [])
  const speech = useSpeechRecognition(lang, appendFinal)

  const setSelected = (id: string) => {
    const next = new URLSearchParams(params)
    if (id) next.set('customer', id)
    else next.delete('customer')
    setParams(next, { replace: true })
  }

  const extract = async () => {
    if (speech.listening) speech.stop()
    const text = transcript.trim()
    if (!text) return
    setExtracting(true)
    try {
      const r = await extractVisitReport(text, options, selectedId)
      setResult({ extraction: r, transcript: text, manual: false })
    } finally {
      setExtracting(false)
    }
  }

  const manual = () => {
    if (speech.listening) speech.stop()
    setResult({ extraction: { draft: { ...EMPTY_DRAFT, customerId: selectedId }, source: 'rules' }, transcript: transcript.trim(), manual: true })
  }

  useEffect(() => {
    if (result) reviewRef.current?.focus()
  }, [result])

  const done = () => {
    setResult(null)
    setTranscript('')
  }

  const nonEnglish = lang !== 'en-IN' && ai?.state !== 'ready' && !ai?.speech
  const canAsk = !!selectedId

  return (
    <div className="page-left max-w-3xl space-y-4 p-4 lg:p-8">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Voice visit report</h1>
          <p className="text-sm text-ink-500">Speak or type what happened. MITHRA fills in the report; you check it before saving.</p>
        </div>
        {officerCustomers.some((c) => c.synthetic) && <SyntheticBadge />}
      </div>

      <AiBadge status={ai} />

      <Card className="space-y-4 p-4 sm:p-5">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-sm">
            <span className="font-medium text-ink-900">Customer visited</span>
            <select
              value={selectedId ?? ''}
              onChange={(e) => setSelected(e.target.value)}
              disabled={!!result || guided}
              className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2"
            >
              <option value="">Say the name in the report</option>
              {options.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name} · {o.locality}{dueToday.has(o.id) ? ' · due today' : ''}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm">
            <span className="font-medium text-ink-900">Speech language</span>
            <select value={lang} onChange={(e) => setLang(e.target.value)} disabled={speech.listening || !!result || guided} className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2">
              {SPEECH_LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}
            </select>
          </label>
        </div>

        {!result && !guided && (
          <div className="flex flex-wrap items-center gap-3 rounded-lg bg-brand-50 p-3">
            <Button
              onClick={() => {
                if (speech.listening) speech.stop()
                setGuided(true)
              }}
              disabled={!canAsk}
            >
              <MessagesSquare className="size-4" aria-hidden /> Ask me the questions
            </Button>
            <p className="min-w-0 flex-1 text-sm text-ink-700">
              {canAsk ? 'MITHRA asks one question at a time, in the speech language, and listens.' : 'Choose the customer above first.'}
            </p>
          </div>
        )}

        {guided ? null : speech.supported ? (
          <div className="flex flex-wrap items-center gap-3">
            {speech.listening ? (
              <Button onClick={speech.stop} className="bg-status-overdue hover:bg-status-overdue-hover" disabled={!!result}>
                <Square className="size-4" aria-hidden /> Stop recording
              </Button>
            ) : (
              <Button onClick={speech.start} disabled={!!result}>
                <Mic className="size-4" aria-hidden /> {transcript ? 'Continue recording' : 'Start recording'}
              </Button>
            )}
            <p className="text-sm text-ink-500" aria-live="polite">
              {speech.listening ? (
                <span className="inline-flex items-center gap-2 text-status-overdue"><span className="size-2 animate-pulse rounded-full bg-status-overdue" aria-hidden /> Listening… speak naturally, then press Stop.</span>
              ) : (
                ai?.speech ? 'Your recording is sent to Sarvam AI to be written down and read.' : 'Speech is transcribed by your browser’s speech service.'
              )}
            </p>
          </div>
        ) : (
          <p className="flex items-start gap-2 rounded-lg bg-canvas p-3 text-sm text-ink-700">
            <Keyboard className="mt-0.5 size-4 shrink-0" aria-hidden />
            Voice input is not available in this browser (it works in Chrome and Edge). Type the report below instead.
          </p>
        )}
        {speech.error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{speech.error}</p>}
        {nonEnglish && !guided && (
          <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
            Free speech is read in English only. For other languages, use “Ask me the questions”: those answers fill in the fields.
          </p>
        )}

        {!guided && <label className="block text-sm">
          <span className="font-medium text-ink-900">Report</span>
          <textarea
            value={speech.interim ? `${transcript}${transcript ? ' ' : ''}${speech.interim}` : transcript}
            onChange={(e) => setTranscript(e.target.value)}
            readOnly={speech.listening || !!result}
            rows={5}
            placeholder="For example: Visited Lakshmi Devi. She paid 1000 rupees and will pay the balance on Friday."
            className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2 text-base leading-relaxed read-only:bg-canvas"
          />
        </label>}

        {!result && !guided && (
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={extract} disabled={!transcript.trim() || extracting || speech.listening}>
              {extracting ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Sparkles className="size-4" aria-hidden />}
              {extracting ? 'Reading the report…' : 'Fill in the report'}
            </Button>
            <Button variant="secondary" onClick={manual} disabled={extracting || speech.listening}>
              <FileText className="size-4" aria-hidden /> Fill in by hand
            </Button>
            <Button variant="ghost" onClick={() => setTranscript(EXAMPLES[selectedId ? (getCustomer(selectedId)?.name ?? '') : ''] ?? EXAMPLES.default)} disabled={extracting || speech.listening} title="Insert a sample report for this demo">
              Use example
            </Button>
          </div>
        )}
      </Card>

      {guided && selectedId && (
        <GuidedReport
          lang={lang as GuidedLang}
          customerId={selectedId}
          onCancel={() => setGuided(false)}
          onDone={(extraction, said) => {
            setGuided(false)
            setTranscript(said)
            setResult({ extraction, transcript: said, manual: false })
          }}
        />
      )}

      {result && (
        <ReportReview
          extraction={result.extraction}
          transcript={result.transcript}
          manual={result.manual}
          customers={options}
          headingRef={reviewRef}
          onCancel={() => setResult(null)}
          onSaved={done}
        />
      )}
    </div>
  )
}

function AiBadge({ status }: { status: AiStatus | null }) {
  if (!status) return <p className="text-xs text-ink-500">Checking the AI service…</p>
  if (status.speech)
    return (
      <p className="inline-flex items-center gap-1.5 rounded-full bg-brand-50 px-2.5 py-1 text-xs font-medium text-brand-700">
        <Bot className="size-3.5" aria-hidden /> Indian languages by {status.speech.provider} ({status.speech.model})
      </p>
    )
  if (status.state === 'ready')
    return (
      <p className="inline-flex items-center gap-1.5 rounded-full bg-brand-50 px-2.5 py-1 text-xs font-medium text-brand-700">
        <Bot className="size-3.5" aria-hidden /> AI extraction via MITHRA API ({status.model})
      </p>
    )
  return (
    <p className="inline-flex items-center gap-1.5 rounded-full bg-canvas px-2.5 py-1 text-xs font-medium text-ink-700 ring-1 ring-inset ring-line">
      <Bot className="size-3.5" aria-hidden />
      {status.state === 'offline' ? 'Rule-based extraction (MITHRA API not running)' : 'Rule-based extraction (AI provider not configured)'}
    </p>
  )
}
