/**
 * Android app (Capacitor): the WebView has no Web Speech API, so speech goes through the device's own
 * recogniser (@capacitor-community/speech-recognition), wrapped to look like the browser API the hook uses.
 * The recogniser stops by itself after a pause; the officer taps the microphone again to go on.
 */
import { Capacitor, type PluginListenerHandle } from '@capacitor/core'
import { SpeechRecognition } from '@capacitor-community/speech-recognition'

type Result = { isFinal: boolean; 0: { transcript: string } }

export const isNativeApp = () => Capacitor.isNativePlatform()

export class NativeRecognition {
  lang = 'en-IN'
  continuous = true
  interimResults = true
  onresult: ((e: { resultIndex: number; results: ArrayLike<Result> }) => void) | null = null
  onerror: ((e: { error: string }) => void) | null = null
  onend: (() => void) | null = null
  private handles: PluginListenerHandle[] = []
  private last = ''
  private ended = false

  start(): void {
    void this.run()
  }

  private async run() {
    try {
      const { available } = await SpeechRecognition.available()
      if (!available) return this.fail('service-not-allowed')
      let perm = await SpeechRecognition.checkPermissions()
      if (perm.speechRecognition !== 'granted') perm = await SpeechRecognition.requestPermissions()
      if (perm.speechRecognition !== 'granted') return this.fail('not-allowed')
      this.handles.push(
        await SpeechRecognition.addListener('partialResults', ({ matches }) => {
          this.last = matches?.[0] ?? this.last
          this.emit(this.last, false)
        }),
        await SpeechRecognition.addListener('listeningState', ({ status }) => {
          if (status === 'stopped') this.finish()
        }),
      )
      await SpeechRecognition.start({ language: this.lang, partialResults: true, popup: false, maxResults: 1 })
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      // "No match" / silence ends a session; anything else is reported.
      if (/no match|didn't understand|speech timeout/i.test(msg)) this.finish()
      else this.fail(msg)
    }
  }

  private emit(text: string, isFinal: boolean) {
    this.onresult?.({ resultIndex: 0, results: [{ isFinal, 0: { transcript: text } }] })
  }

  private fail(error: string) {
    this.onerror?.({ error })
    this.finish()
  }

  private finish() {
    if (this.ended) return
    this.ended = true
    if (this.last.trim()) this.emit(this.last, true)
    for (const h of this.handles) void h.remove()
    this.handles = []
    this.onend?.()
  }

  stop(): void {
    void SpeechRecognition.stop().finally(() => this.finish())
  }

  abort(): void {
    this.last = ''
    this.stop()
  }
}
