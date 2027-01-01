import { ArrowRight, Mic, Square, Volume2 } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import type { Extraction } from '../../services/ai/visitReport'
import { choicesFor, draftFrom, nextStep, questionFor, readAnswer, retryFor, type Answers, type GuidedLang, type Step } from '../../services/voice/guided'
import { speak, stopSpeaking } from '../../services/voice/speak'
import { useSpeechRecognition } from '../../services/voice/useSpeechRecognition'

type Turn = { question: string; answer: string }

export function GuidedReport({ lang, customerId, onDone, onCancel }: { lang: GuidedLang; customerId: string; onDone: (extraction: Extraction, transcript: string) => void; onCancel: () => void }) {
  const [answers, setAnswers] = useState<Answers>({})
  const [skipped, setSkipped] = useState<ReadonlySet<Step>>(new Set())
  const [turns, setTurns] = useState<Turn[]>([])
  const [typed, setTyped] = useState('')
  const [retry, setRetry] = useState(false)
  const [voiceless, setVoiceless] = useState(false)
  const heard = useRef('')
  // Where each question stood, so a misheard answer can be taken back.
  const history = useRef<{ answers: Answers; skipped: ReadonlySet<Step>; turns: Turn[] }[]>([])
  const step = nextStep(answers, skipped) ?? 'notes'
  const question = questionFor(step, lang)
  const choices = choicesFor(step, lang)

  const speech = useSpeechRecognition(
    lang,
    useCallback((text: string) => {
      heard.current = `${heard.current} ${text}`.trim()
      setTyped(heard.current)
    }, []),
  )

  const finish = (a: Answers, said: Turn[]) => {
    stopSpeaking()
    const lines = said.map((t) => `${t.question} ${t.answer}`)
    const draft = draftFrom(a, customerId, lines)
    onDone({ draft, source: 'rules', paymentMode: a.mode }, lines.join('\n'))
  }

  const answer = (text: string, shown = text) => {
    // A tap or typed answer ends any listening, so late words do not answer the next question.
    speech.cancel()
    heard.current = ''
    const read = readAnswer(step, text, lang)
    if (!read) {
      setRetry(true)
      return
    }
    history.current.push({ answers, skipped, turns })
    const a = { ...answers, ...read }
    const said = [...turns, { question, answer: shown.trim() }]
    setAnswers(a)
    setTurns(said)
    setTyped('')
    heard.current = ''
    setRetry(false)
    if (!nextStep(a, skipped)) finish(a, said)
  }

  const back = () => {
    const last = history.current.pop()
    if (!last) return
    speech.cancel()
    heard.current = ''
    setTyped('')
    setRetry(false)
    setAnswers(last.answers)
    setSkipped(last.skipped)
    setTurns(last.turns)
  }

  const skip = () => {
    speech.cancel()
    history.current.push({ answers, skipped, turns })
    const next = new Set(skipped).add(step)
    setSkipped(next)
    setTyped('')
    heard.current = ''
    setRetry(false)
    if (!nextStep(answers, next)) finish(answers, turns)
  }

  // Each new question is read aloud, then the microphone opens.
  const startListening = useRef(speech.start)
  useEffect(() => {
    startListening.current = speech.start
  }, [speech.start])
  useEffect(() => {
    let live = true
    speak(question, lang).then((spoken) => {
      if (!live) return
      setVoiceless(!spoken)
      startListening.current()
    })
    return () => {
      live = false
      stopSpeaking()
      speech.cancel()
    }
    // Only a new question speaks again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, lang])

  // A spoken answer is taken once the microphone closes.
  const wasListening = useRef(false)
  useEffect(() => {
    if (wasListening.current && !speech.listening && heard.current) {
      const said = heard.current
      heard.current = ''
      answer(said)
    }
    wasListening.current = speech.listening
  })

  const again = () => {
    speech.cancel()
    heard.current = ''
    setTyped('')
    setRetry(false)
    void speak(question, lang).then(() => startListening.current())
  }

  return (
    <Card className="space-y-4 p-4 sm:p-5">
      {turns.length > 0 && (
        <ol className="space-y-2 text-sm">
          {turns.map((t, i) => (
            <li key={i}>
              <p className="text-ink-500" lang={lang}>{t.question}</p>
              <p className="font-medium text-ink-900">{t.answer}</p>
            </li>
          ))}
        </ol>
      )}

      <div aria-live="polite">
        <p className="text-lg font-semibold text-ink-900" lang={lang}>{question}</p>
        {lang !== 'en-IN' && <p className="text-sm text-ink-500">{questionFor(step, 'en-IN')}</p>}
        {retry && <p className="mt-1 text-sm text-red-700" lang={lang}>{retryFor(lang)}</p>}
      </div>

      {choices.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {choices.map((c) => (
            <Button key={c.value} variant="secondary" onClick={() => answer(c.value, c.label)}>
              {c.label}
            </Button>
          ))}
        </div>
      )}

      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          answer(typed)
        }}
      >
        <input
          aria-label="Your answer"
          value={speech.interim || typed}
          onChange={(e) => setTyped(e.target.value)}
          readOnly={speech.listening}
          placeholder={speech.listening ? 'Listening…' : 'Or type the answer'}
          className="min-w-0 flex-1 rounded-lg border border-line bg-surface px-3 py-2 text-base"
        />
        <Button type="submit" disabled={!typed.trim() || speech.listening} aria-label="Next">
          <ArrowRight className="size-4" aria-hidden />
        </Button>
      </form>

      <div className="flex flex-wrap items-center gap-2">
        {speech.supported &&
          (speech.listening ? (
            <Button onClick={speech.stop} className="bg-status-overdue hover:bg-status-overdue-hover">
              <Square className="size-4" aria-hidden /> Done speaking
            </Button>
          ) : (
            <Button
              onClick={() => {
                // The microphone must not hear the question being read out.
                stopSpeaking()
                speech.start()
              }}
            >
              <Mic className="size-4" aria-hidden /> Speak
            </Button>
          ))}
        <Button variant="ghost" onClick={again}>
          <Volume2 className="size-4" aria-hidden /> Ask again
        </Button>
        {turns.length + skipped.size > 0 && <Button variant="ghost" onClick={back}>Back</Button>}
        <Button variant="ghost" onClick={skip}>Skip</Button>
        <Button variant="ghost" onClick={onCancel}>Stop questions</Button>
      </div>
      {speech.error && <p role="alert" className="text-sm text-red-700">{speech.error}</p>}
      {voiceless && <p className="text-xs text-ink-500">This device has no voice for this language, so the question is shown but not read aloud.</p>}
      {!speech.supported && <p className="text-xs text-ink-500">Voice input is not available in this browser. Tap or type the answers.</p>}
    </Card>
  )
}
