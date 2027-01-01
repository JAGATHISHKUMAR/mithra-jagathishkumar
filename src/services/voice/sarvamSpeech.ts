/**
 * Speech through Sarvam: the microphone is recorded here and the MITHRA server has it written down. It looks like the
 * browser's recogniser to the rest of the app. A pause of a few seconds ends it, and long reports are sent in pieces
 * because Sarvam takes 30 seconds at a time.
 */
import { API_BASE } from '../apiBase'
import { authHeaders } from '../auth/session'

type Result = { isFinal: boolean; 0: { transcript: string } }

const PIECE_MS = 28_000
const PAUSE_MS = 2_500
// A microphone left open in silence, or in a noisy street, closes by itself.
const SILENCE_MS = 8_000
const MOST_MS = 90_000
const LOUD = 0.02

export class SarvamRecognition {
  lang = 'en-IN'
  continuous = true
  interimResults = true
  onresult: ((e: { resultIndex: number; results: ArrayLike<Result> }) => void) | null = null
  onerror: ((e: { error: string }) => void) | null = null
  onend: (() => void) | null = null
  private stream: MediaStream | null = null
  private recorder: MediaRecorder | null = null
  private audio: AudioContext | null = null
  private timer = 0
  private stopping = false
  private cancelled = false
  private spoke = false
  private sending: Promise<void> = Promise.resolve()

  start(): void {
    void this.run()
  }

  private async run() {
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
    } catch {
      this.onerror?.({ error: 'not-allowed' })
      return this.onend?.()
    }
    if (this.cancelled || this.stopping) return this.close()
    this.audio = new AudioContext()
    void this.audio.resume()
    const meter = this.audio.createAnalyser()
    this.audio.createMediaStreamSource(this.stream).connect(meter)
    const wave = new Float32Array(meter.fftSize)
    let quietSince = Date.now()
    let pieceSince = Date.now()
    const began = Date.now()
    this.record()
    this.timer = window.setInterval(() => {
      meter.getFloatTimeDomainData(wave)
      const level = Math.sqrt(wave.reduce((sum, v) => sum + v * v, 0) / wave.length)
      const now = Date.now()
      if (level > LOUD) {
        this.spoke = true
        quietSince = now
      }
      // A meter the browser holds back reads silence: then nothing is judged by it, and the clip is sent.
      if (this.audio?.state !== 'running') this.spoke = true
      const measured = this.audio?.state === 'running'
      if (measured && !this.spoke && now - began > SILENCE_MS) {
        this.onerror?.({ error: 'no-speech' })
        this.stop()
      } else if ((measured && this.spoke && now - quietSince > PAUSE_MS) || now - began > MOST_MS) this.stop()
      else if (now - pieceSince > PIECE_MS) {
        pieceSince = now
        this.recorder?.stop()
        this.record()
      }
    }, 200)
  }

  private record() {
    const recorder = new MediaRecorder(this.stream!)
    const parts: Blob[] = []
    recorder.ondataavailable = (e) => parts.push(e.data)
    recorder.onstop = () => {
      const clip = new Blob(parts, { type: recorder.mimeType.split(';')[0] || 'audio/webm' })
      // Pieces are written down in the order they were spoken.
      this.sending = this.sending.then(() => this.send(clip))
      if (this.stopping) void this.sending.then(() => this.close())
    }
    recorder.start()
    this.recorder = recorder
  }

  private async send(clip: Blob) {
    // Nothing was said at all: the recording stays on the device.
    if (this.cancelled || !this.spoke || !clip.size) return
    this.emit('…', false)
    try {
      const r = await fetch(`${API_BASE}/api/ai/transcribe?lang=${this.lang}`, { method: 'POST', headers: { 'content-type': clip.type, ...authHeaders() }, body: clip, signal: AbortSignal.timeout(70_000) })
      const body = (await r.json().catch(() => null)) as { text?: string; message?: string } | null
      if (!r.ok) throw new Error(body?.message ?? `The MITHRA API answered ${r.status}.`)
      if (body?.text && !this.cancelled) this.emit(body.text, true)
    } catch {
      this.onerror?.({ error: 'network' })
    }
  }

  private emit(text: string, isFinal: boolean) {
    this.onresult?.({ resultIndex: 0, results: [{ isFinal, 0: { transcript: text } }] })
  }

  private close() {
    window.clearInterval(this.timer)
    this.stream?.getTracks().forEach((t) => t.stop())
    void this.audio?.close()
    this.stream = null
    this.audio = null
    this.onend?.()
  }

  stop(): void {
    if (this.stopping) return
    this.stopping = true
    window.clearInterval(this.timer)
    if (this.recorder?.state === 'recording') this.recorder.stop()
  }

  abort(): void {
    this.cancelled = true
    this.stop()
  }
}

/** Set once the server says Sarvam is ready. */
let ready = false
export const setSarvamReady = (on: boolean) => {
  ready = on && typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia
}
export const sarvamSpeechReady = () => ready
