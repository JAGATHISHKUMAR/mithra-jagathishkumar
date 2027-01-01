/**
 * Thin wrapper over the browser Web Speech API (SpeechRecognition / webkitSpeechRecognition).
 * Availability varies: Chrome and Edge support it (audio is sent to the browser vendor's speech
 * service); Firefox does not. Callers must always offer typing as the fallback.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { isNativeApp, NativeRecognition } from './nativeSpeech'
import { SarvamRecognition, sarvamSpeechReady } from './sarvamSpeech'

type RecognitionResult = { isFinal: boolean; 0: { transcript: string } }
type RecognitionEvent = { resultIndex: number; results: ArrayLike<RecognitionResult> }
type RecognitionErrorEvent = { error: string }
type Recognition = {
  lang: string
  continuous: boolean
  interimResults: boolean
  start(): void
  stop(): void
  abort(): void
  onresult: ((e: RecognitionEvent) => void) | null
  onerror: ((e: RecognitionErrorEvent) => void) | null
  onend: (() => void) | null
}
type RecognitionCtor = new () => Recognition

function getCtor(): RecognitionCtor | null {
  if (typeof window === 'undefined') return null
  // Sarvam, when the server has it, hears Indian languages better than the device does.
  if (sarvamSpeechReady()) return SarvamRecognition as unknown as RecognitionCtor
  // In the Android app the device's own recogniser stands in for the Web Speech API.
  if (isNativeApp()) return NativeRecognition as unknown as RecognitionCtor
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null
}

export const SPEECH_LANGUAGES = [
  { code: 'en-IN', label: 'English (India)' },
  { code: 'ta-IN', label: 'தமிழ் (Tamil)' },
  { code: 'hi-IN', label: 'हिन्दी (Hindi)' },
  // The guided questions work in all of these; free speech beyond English needs Sarvam to be understood.
  { code: 'kn-IN', label: 'ಕನ್ನಡ (Kannada)' },
  { code: 'te-IN', label: 'తెలుగు (Telugu)' },
  { code: 'ml-IN', label: 'മലയാളം (Malayalam)' },
  { code: 'mr-IN', label: 'मराठी (Marathi)' },
  { code: 'bn-IN', label: 'বাংলা (Bengali)' },
  { code: 'gu-IN', label: 'ગુજરાતી (Gujarati)' },
  { code: 'pa-IN', label: 'ਪੰਜਾਬੀ (Punjabi)' },
] as const

const ERROR_TEXT: Record<string, string> = {
  'not-allowed': 'Microphone permission was denied. Allow the microphone for this site, or type the report.',
  'service-not-allowed': 'Speech recognition is blocked in this browser. Type the report instead.',
  'audio-capture': 'No microphone was found. Type the report instead.',
  network: 'The speech service could not be reached (it needs an internet connection). Type the report instead.',
  'no-speech': 'No speech was heard. Try again closer to the microphone.',
  'language-not-supported': 'This language is not supported by the browser speech service.',
}

/**
 * `onFinal` receives each finished phrase; `interim` holds the phrase still being heard.
 */
export function useSpeechRecognition(lang: string, onFinal: (text: string) => void) {
  // Asked on every render: Sarvam becomes available only once the server has answered.
  const supported = getCtor() !== null
  const [listening, setListening] = useState(false)
  const [interim, setInterim] = useState('')
  const [error, setError] = useState<string | null>(null)
  const rec = useRef<Recognition | null>(null)
  const onFinalRef = useRef(onFinal)
  useEffect(() => {
    onFinalRef.current = onFinal
  }, [onFinal])

  const stop = useCallback(() => rec.current?.stop(), [])

  /** Stops listening and throws away what was being heard, so it cannot answer something else. */
  const cancel = useCallback(() => {
    const r = rec.current
    if (!r) return
    r.onresult = r.onerror = r.onend = null
    r.abort()
    rec.current = null
    setListening(false)
    setInterim('')
  }, [])

  const start = useCallback(() => {
    const Ctor = getCtor()
    if (!Ctor || rec.current) return
    const r = new Ctor()
    r.lang = lang
    r.continuous = true
    r.interimResults = true
    r.onresult = (e) => {
      let pending = ''
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i]
        if (res.isFinal) onFinalRef.current(res[0].transcript.trim())
        else pending += res[0].transcript
      }
      setInterim(pending)
    }
    r.onerror = (e) => {
      if (e.error !== 'aborted') setError(ERROR_TEXT[e.error] ?? `Speech recognition stopped (${e.error}).`)
    }
    r.onend = () => {
      rec.current = null
      setListening(false)
      setInterim('')
    }
    setError(null)
    try {
      r.start()
      rec.current = r
      setListening(true)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not start speech recognition.')
    }
  }, [lang])

  // Stop listening when the page is left.
  useEffect(() => () => rec.current?.abort(), [])

  return { supported, listening, interim, error, start, stop, cancel }
}
