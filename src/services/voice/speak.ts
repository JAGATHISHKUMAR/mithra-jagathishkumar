/**
 * Reads a line aloud in the given language with the device's own voice: Android's text-to-speech in the app, the
 * browser's speech synthesis on the web. Resolves when it has finished (or cannot be spoken), so listening starts after.
 */
import { registerPlugin } from '@capacitor/core'
import { isNativeApp } from './nativeSpeech'

const Speaker = registerPlugin<{ speak(o: { text: string; lang: string }): Promise<{ spoken: boolean }>; stop(): Promise<void> }>('MithraSpeaker')

/** False when the device has no voice for the language: the question is still on screen. */
export async function speak(text: string, lang: string): Promise<boolean> {
  if (isNativeApp()) return Speaker.speak({ text, lang }).then((r) => r.spoken, () => false)
  const synth = typeof window === 'undefined' ? undefined : window.speechSynthesis
  if (!synth) return false
  synth.cancel()
  const voices = synth.getVoices()
  const voice = voices.find((v) => v.lang.replace('_', '-') === lang) ?? voices.find((v) => v.lang.startsWith(lang.slice(0, 2)))
  if (voices.length && !voice) return false
  return new Promise((resolve) => {
    const u = new SpeechSynthesisUtterance(text)
    u.lang = lang
    if (voice) u.voice = voice
    const done = (ok: boolean) => {
      clearTimeout(timer)
      resolve(ok)
    }
    // Some browsers never report the end; do not leave the officer waiting.
    const timer = setTimeout(() => done(true), 2000 + text.length * 120)
    u.onend = () => done(true)
    u.onerror = () => done(false)
    synth.speak(u)
  })
}

export function stopSpeaking(): void {
  if (isNativeApp()) void Speaker.stop().catch(() => undefined)
  else window.speechSynthesis?.cancel()
}
