/**
 * Browser client for the platform API (/api/v1). Errors arrive in one envelope (Bible §7.8):
 * { code, message, issues?, remediation? }, surfaced here as PlatformApiError.
 */
import type { PlatformIssue, Snapshot } from '../../../shared/metadata.ts'
import type { RecordData } from '../../../shared/records.ts'
import { API_BASE } from '../apiBase'
import { authHeaders, sessionEnded } from '../auth/session'

export class PlatformApiError extends Error {
  status: number
  code: string
  issues: PlatformIssue[]
  remediation?: string
  current?: unknown
  constructor(status: number, body: { code?: string; message?: string; issues?: PlatformIssue[]; remediation?: string; current?: unknown }) {
    super(body.message ?? `Request failed (${status}).`)
    this.status = status
    this.code = body.code ?? 'HTTP_ERROR'
    this.issues = body.issues ?? []
    this.remediation = body.remediation
    this.current = body.current
  }
}

/** The server could not be reached at all (not running, offline, wrong address). */
export const isUnreachable = (e: unknown) => e instanceof PlatformApiError && e.code === 'UNREACHABLE'

export async function papi<T>(path: string, init: { method?: string; body?: unknown; headers?: Record<string, string>; signal?: AbortSignal } = {}): Promise<T> {
  let res: Response
  try {
    res = await fetch(`${API_BASE}/api/v1${path}`, {
      method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
      // A file (Blob) goes as it is, with its own type; anything else as JSON.
      headers: { ...(init.body instanceof Blob ? { 'Content-Type': init.body.type || 'application/octet-stream' } : init.body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...authHeaders(), ...init.headers },
      body: init.body === undefined ? undefined : init.body instanceof Blob ? init.body : JSON.stringify(init.body),
      signal: init.signal ?? AbortSignal.timeout(15_000),
    })
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError' && init.signal?.aborted) throw e
    throw new PlatformApiError(0, { code: 'UNREACHABLE', message: 'The MITHRA platform server is not reachable.', remediation: 'Start it with "npm run api" (or "npm run api:lan" for phones), then try again.' })
  }
  if (res.status === 204) return undefined as T
  const text = await res.text()
  let body: unknown = null
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    // A non-JSON reply (for example an HTML error page from a proxy) is still an error below.
  }
  if (!res.ok) {
    const b = (body ?? {}) as { code?: string; message?: string }
    // The Vite proxy answers 502/504 when the API process is not running.
    if ((res.status === 502 || res.status === 504) && !b.code)
      throw new PlatformApiError(res.status, { code: 'UNREACHABLE', message: 'The MITHRA platform server is not running.', remediation: 'Start it with "npm run api", then try again.' })
    // The session expired or was ended (signed out elsewhere, account switched off): back to the sign-in screen.
    if (res.status === 401 && b.code === 'UNAUTHENTICATED') sessionEnded()
    // Admin → Security changed the office networks and this device is outside them: back to sign-in, data cleared.
    if (res.status === 403 && b.code === 'IP_NOT_ALLOWED') sessionEnded()
    throw new PlatformApiError(res.status, (body ?? {}) as object)
  }
  return body as T
}

// ---------- Typed shapes returned by the server ----------

export type StoredRecord = {
  id: string
  object: string
  data: RecordData
  system_version: number
  created_at: string
  created_by: string
  updated_at: string
  updated_by: string
  deleted_at: string | null
  distance_m?: number
}

export type RecordList = { total: number; records: StoredRecord[]; next_cursor: string | null; names: Record<string, string>; closed_links?: string[]; snapshot_seq: number }

export type DiffEntry = { type: string; key: string; label: string; op: 'create' | 'update' | 'delete' | 'unchanged'; cascade?: boolean; from_version: number | null; changes?: { path: string; before: unknown; after: unknown }[] }
export type Plan = {
  changeset_id: string
  status: 'valid' | 'valid_with_warnings' | 'invalid' | 'empty'
  diff: DiffEntry[]
  errors: PlatformIssue[]
  warnings: (PlatformIssue & { id: string })[]
  backfills: { object: string; field: string; value: unknown; count: number }[]
  plan_hash: string
  computed_at: string
}

export type ChangesetItem = { item_id: string; op: 'upsert' | 'delete'; component_type: string; key: string; definition: Record<string, unknown> | null; base_version: number | null; staged_at: string }
export type Changeset = {
  changeset_id: string
  title: string
  status: 'open' | 'planned' | 'applied' | 'discarded'
  source: 'studio' | 'api' | 'package' | 'rollback' | 'builder' | 'sandbox'
  plan: Plan | null
  rollback_of: string | null
  rolled_back_by: string | null
  created_at: string
  applied_at: string | null
  snapshot_seq: number | null
}
export type ChangesetView = { changeset: Changeset; items: ChangesetItem[] }

export type SnapshotResult = Snapshot

// ---------- Workflows and approvals ----------

export type StateRef = { value: string; label: string }
export type Approval = {
  id: string
  object: string
  record_id: string
  transition: string
  transition_label: string
  from_state: StateRef
  to_state: StateRef
  reject_state: StateRef
  status: 'pending' | 'approved' | 'rejected' | 'withdrawn'
  /** sequence: one step after another; together: every step at once (parallel sign-offs). */
  mode: 'sequence' | 'together'
  step_index: number
  open_steps: number[]
  steps: { label: string; roles: string[]; role_labels: string[]; sla_hours: number | null; assignee: { id: string; name: string } | null; state: 'approved' | 'current' | 'waiting' | 'rejected' | 'withdrawn' }[]
  submitted_by: { id: string; name: string }
  submitted_at: string
  step_started_at: string
  due_at: string | null
  overdue: boolean
  decided_at: string | null
  decisions: { step_index: number; action: 'submitted' | 'approved' | 'rejected' | 'withdrawn' | 'reassigned'; comment: string | null; actor: string; actor_name: string; at: string; on_behalf_of: string | null; on_behalf_of_name: string | null }[]
  can_decide: boolean
  cannot_decide_reason: string | null
  /** The step the signed-in person would decide, and for whom when they stand in for someone away. */
  my_step: number | null
  on_behalf_of: { id: string; name: string } | null
  can_reassign: boolean
  /** Nobody else can take the open step: someone has to hand it on. */
  needs_handing: boolean
  late_steps: { label: string; due_at: string; done_at: string | null; hours_late: number }[]
  record_name?: string
  object_label?: string
}
export type Delegation = { id: string; from: { id: string; name: string }; to: { id: string; name: string }; starts_on: string; ends_on: string; note: string | null; status: 'active' | 'planned' | 'ended' | 'cancelled' }
export type LateSummary = { requests: number; still_waiting: number; by_step: { label: string; late: number; still_waiting: number; average_hours_late: number }[] }
export type Person = { id: string; name: string; role: string; role_label: string }
export type TransitionOption = {
  api_name: string
  label: string
  to: StateRef
  available: boolean
  reason: string | null
  comment_required: boolean
  /** The step needs a code sent to the customer's mobile: the masked number, or why no code can be sent. */
  code_check?: { phone: string | null; problem: string | null; can_waive: boolean } | null
  withdraws: boolean
  required_fields: { api_name: string; label: string; filled: boolean }[]
  approval: { pending_state: string; steps: { label: string; role_labels: string[]; sla_hours: number | null }[] } | null
}
export type RecordWorkflow = {
  workflow: { api_name: string; label: string; state_field: string; states: { value: string; label: string; category: 'open' | 'in_progress' | 'closed' }[] }
  record_version: number
  state: { value: string; label: string; category: 'open' | 'in_progress' | 'closed' | null; known: boolean }
  transitions: TransitionOption[]
  pending: Approval | null
  approvals: Approval[]
}
