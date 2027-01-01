/**
 * Sarvam AI: writes down speech in Indian languages (Saaras) and reads a field officer's report into fields
 * (sarvam-105b). Server only, so the key never reaches the browser. Docs: https://docs.sarvam.ai
 *
 *   SARVAM_API_KEY   from the Sarvam dashboard; without it the app uses the phone's recogniser and fixed rules.
 */
import { z } from 'zod/v4'
import { AiError } from './ai.ts'

const BASE = 'https://api.sarvam.ai'
const STT_MODEL = 'saaras:v4'
export const SARVAM_LLM = 'sarvam-105b'

export const sarvamReady = (env = process.env): boolean => Boolean(env.SARVAM_API_KEY?.trim())

async function call(path: string, init: RequestInit): Promise<unknown> {
  const key = process.env.SARVAM_API_KEY?.trim()
  if (!key) throw new AiError('ai_not_configured', 503, 'Sarvam is not configured on the server.')
  let r: Response
  try {
    r = await fetch(`${BASE}${path}`, { ...init, headers: { ...(init.headers as Record<string, string>), 'api-subscription-key': key }, signal: AbortSignal.timeout(60_000) })
  } catch {
    throw new AiError('ai_unreachable', 502, 'Sarvam could not be reached from the server.')
  }
  if (r.status === 403) throw new AiError('ai_auth', 502, 'Sarvam rejected the server key.')
  if (r.status === 402) throw new AiError('ai_no_credits', 502, 'The Sarvam credits are used up.')
  if (r.status === 429) throw new AiError('ai_rate_limited', 429, 'Sarvam is rate limiting requests. Try again shortly.')
  if (!r.ok) throw new AiError('ai_unavailable', 502, `Sarvam returned an error (${r.status}).`)
  return r.json()
}

const EXTENSIONS: Record<string, string> = { 'audio/webm': 'webm', 'audio/mp4': 'm4a', 'audio/ogg': 'ogg', 'audio/wav': 'wav', 'audio/mpeg': 'mp3', 'audio/aac': 'aac' }
export const AUDIO_TYPES = Object.keys(EXTENSIONS)

/** Up to 30 seconds of speech, written down in its own script. */
export async function transcribe(audio: Buffer, type: string, language: string): Promise<{ text: string; language: string | null }> {
  const form = new FormData()
  form.append('file', new Blob([new Uint8Array(audio)], { type }), `speech.${EXTENSIONS[type] ?? 'webm'}`)
  form.append('model', STT_MODEL)
  form.append('mode', 'transcribe')
  form.append('language_code', language)
  const body = (await call('/speech-to-text', { method: 'POST', body: form })) as { transcript?: string; language_code?: string | null }
  return { text: String(body.transcript ?? '').trim(), language: body.language_code ?? null }
}

/** One structured-output chat call, checked against the schema. */
export async function sarvamStructured<T>(schema: z.ZodType<T>, name: string, system: string, user: string): Promise<{ data: T; model: string }> {
  const body = (await call('/v2/chat/completions', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      model: SARVAM_LLM,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      reasoning_effort: 'low',
      temperature: 0.1,
      // Reasoning tokens count towards this limit.
      max_tokens: 4096,
      response_format: { type: 'json_schema', json_schema: { name, strict: true, schema: z.toJSONSchema(schema) } },
    }),
  })) as { model?: string; choices?: { finish_reason?: string; message?: { content?: string | null } }[] }
  const choice = body.choices?.[0]
  if (choice?.finish_reason === 'length') throw new AiError('ai_truncated', 502, 'The AI answer was cut off.')
  let parsed: unknown
  try {
    parsed = JSON.parse(choice?.message?.content ?? '')
  } catch {
    throw new AiError('ai_bad_output', 502, 'The AI answer could not be read.')
  }
  const checked = schema.safeParse(parsed)
  if (!checked.success) throw new AiError('ai_bad_output', 502, 'The AI answer did not match the expected structure.')
  return { data: checked.data, model: body.model ?? SARVAM_LLM }
}
