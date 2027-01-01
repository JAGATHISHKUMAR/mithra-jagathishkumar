/**
 * Browser side of the AI layer. Talks only to the MITHRA backend (/api), never to an AI provider
 * directly, so no provider key is ever shipped to the browser. Every call has a deterministic
 * fallback; the result says which path produced it.
 */
import { today } from '../../utils/date'
import { API_BASE } from '../apiBase'
import { authHeaders } from '../auth/session'
import { parseVisitReport } from './visitParser'
import { setSarvamReady } from '../voice/sarvamSpeech'
import { sanitizeDraft, type CustomerOption, type Extraction } from './visitReport'


export type AiStatus = (
  | { state: 'ready'; provider: string; model: string }
  | { state: 'not-configured' }
  | { state: 'offline' }
) & { /** Set when Sarvam writes down and understands Indian languages. */ speech?: { provider: string; model: string } }

let statusRequest: Promise<AiStatus> | null = null

/** Whether the backend is running and has an AI provider. Cached for the session; failures retry next time. */
export function getAiStatus(): Promise<AiStatus> {
  statusRequest ??= fetch(`${API_BASE}/api/health`, { signal: AbortSignal.timeout(4000) })
    .then(async (r) => {
      if (!r.ok) return { state: 'offline' } as const
      const body = (await r.json()) as { ai?: { configured?: boolean; provider?: string; model?: string }; speech?: { provider: string; model: string } | null }
      const speech = body.speech ?? undefined
      setSarvamReady(!!speech)
      return body.ai?.configured && body.ai.model ? ({ state: 'ready', provider: body.ai.provider ?? 'AI', model: body.ai.model, speech } as const) : ({ state: 'not-configured', speech } as const)
    })
    .catch(() => ({ state: 'offline' }) as const)
    .then((s) => {
      if (s.state === 'offline') statusRequest = null
      return s
    })
  return statusRequest
}

async function postJson<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const r = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...authHeaders() },
    body: JSON.stringify(body),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(90_000)]) : AbortSignal.timeout(90_000),
  })
  const data = (await r.json().catch(() => null)) as (T & { message?: string }) | null
  if (!r.ok || !data) throw new Error(data?.message ?? `The MITHRA API answered ${r.status}.`)
  return data
}

const WEEKDAY = () => new Date().toLocaleDateString('en-IN', { weekday: 'long' })

export const STATUS_NOTICE: Record<Exclude<AiStatus['state'], 'ready'>, string> = {
  'not-configured': 'No AI provider is configured on the MITHRA API, so fields were extracted by rules.',
  offline: 'The MITHRA API is not running, so fields were extracted by rules in the browser.',
}

/** Structured fields from a transcript: AI when available, otherwise (or on failure) the rule-based parser. */
export async function extractVisitReport(
  transcript: string,
  customers: CustomerOption[],
  selectedCustomerId: string | null,
  signal?: AbortSignal,
): Promise<Extraction> {
  const rules = (notice?: string): Extraction => ({ draft: parseVisitReport(transcript, customers, { customerId: selectedCustomerId }), source: 'rules', notice })
  const status = await getAiStatus()
  if (status.state !== 'ready' && !status.speech) return rules(STATUS_NOTICE[status.state])
  try {
    const res = await postJson<{ report: unknown; model: string }>(
      `${API_BASE}/api/ai/visit-report`,
      { transcript, today: today(), weekday: WEEKDAY(), customers, selectedCustomerId },
      signal,
    )
    const draft = sanitizeDraft(res.report, customers)
    if (!draft.customerId && selectedCustomerId) draft.customerId = selectedCustomerId
    // The remarks keep the officer's own words in full, whatever the model summarised.
    draft.remarks = transcript.trim() || draft.remarks
    return { draft, source: 'ai', model: res.model }
  } catch (e) {
    if (signal?.aborted) throw e
    return rules(`AI extraction failed (${e instanceof Error ? e.message : 'unknown error'}), so fields were extracted by rules.`)
  }
}

export type PhrasedBriefing = { lines: string[]; model: string }

/** AI phrasing of rule-based briefing facts. Returns null when no provider is available or the call fails. */
export async function phraseBriefing(
  input: { officerName: string; facts: string[]; nextVisit: { subject: string; reasons: string[] } | null },
  signal?: AbortSignal,
): Promise<PhrasedBriefing | null> {
  const status = await getAiStatus()
  if (status.state !== 'ready') return null
  const key = `mithra.briefing.${today()}.${JSON.stringify(input)}`
  try {
    const cached = sessionStorage.getItem(key)
    if (cached) return JSON.parse(cached) as PhrasedBriefing
  } catch {
    // sessionStorage unavailable: just ask again.
  }
  try {
    const res = await postJson<PhrasedBriefing>(`${API_BASE}/api/ai/briefing`, { ...input, today: today() }, signal)
    try {
      sessionStorage.setItem(key, JSON.stringify(res))
    } catch {
      // ignore
    }
    return res
  } catch {
    return null
  }
}
