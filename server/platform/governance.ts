/**
 * Publishing rules (Product Bible §37.5): an organisation can require a second admin to review a changeset
 * before it is published, and can freeze publishing for a while (month-end close). Both are opt-in policy.
 *
 * - A review is about one plan: the reviewer approves the plan_hash they saw. Any later edit to the changeset
 *   (or to what it changes) gives a new plan_hash, and the approval no longer counts.
 * - Nobody approves their own change: not the person who opened the changeset, nor the one who asked.
 * - Rollbacks are never held up: undoing a change is the emergency exit, so it skips review and freezes, and is
 *   audited as such.
 */
import { z } from 'zod/v4'
import { currentActor, nowIso, platformDb, tenantId } from './db.ts'
import { deliver, usersWithRole } from './notifications.ts'
import { computePlan, getChangeset, PlatformError, recordAudit, type ChangesetRow, type Plan } from './registry.ts'

export type Policy = { require_review: boolean; freeze_until: string | null; freeze_reason: string | null; changed_by: string | null; changed_at: string | null }

export function policy(): Policy {
  const r = platformDb().prepare('SELECT p.*, u.display_name FROM org_policy p LEFT JOIN app_user u ON u.user_id = p.changed_by WHERE p.tenant_id = ?').get(tenantId()) as
    | { require_review: number; freeze_until: string | null; freeze_reason: string | null; changed_by: string; display_name: string | null; changed_at: string }
    | undefined
  if (!r) return { require_review: false, freeze_until: null, freeze_reason: null, changed_by: null, changed_at: null }
  return { require_review: !!r.require_review, freeze_until: r.freeze_until, freeze_reason: r.freeze_reason, changed_by: r.display_name ?? r.changed_by, changed_at: r.changed_at }
}

export const PolicyBody = z.object({
  require_review: z.boolean(),
  freeze_until: z.string().datetime({ offset: true }).nullable().optional(),
  freeze_reason: z.string().trim().max(200).nullable().optional(),
})

export function setPolicy(body: z.infer<typeof PolicyBody>): Policy {
  const until = body.freeze_until ? new Date(body.freeze_until) : null
  if (until && until.getTime() <= Date.now()) throw new PlatformError(422, 'VALIDATION_FAILED', 'A freeze must end in the future.', { issues: [{ code: 'FREEZE_IN_PAST', message: 'Pick a time in the future.', path: 'freeze_until' }] })
  if (until && until.getTime() > Date.now() + 31 * 86_400_000) throw new PlatformError(422, 'VALIDATION_FAILED', 'A freeze can last at most 31 days.', { issues: [{ code: 'FREEZE_TOO_LONG', message: 'At most 31 days.', path: 'freeze_until' }] })
  if (until && !body.freeze_reason?.trim()) throw new PlatformError(422, 'VALIDATION_FAILED', 'Say why publishing is frozen.', { issues: [{ code: 'REASON_REQUIRED', message: 'Say why.', path: 'freeze_reason' }] })
  const before = policy()
  platformDb()
    .prepare(`INSERT INTO org_policy (tenant_id, require_review, freeze_until, freeze_reason, changed_by, changed_at) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (tenant_id) DO UPDATE SET require_review = excluded.require_review, freeze_until = excluded.freeze_until, freeze_reason = excluded.freeze_reason, changed_by = excluded.changed_by, changed_at = excluded.changed_at`)
    .run(tenantId(), body.require_review ? 1 : 0, until?.toISOString() ?? null, until ? body.freeze_reason!.trim() : null, currentActor().id, nowIso())
  recordAudit('governance.policy_changed', {
    require_review: { from: before.require_review, to: body.require_review },
    freeze_until: { from: before.freeze_until, to: until?.toISOString() ?? null },
    freeze_reason: until ? body.freeze_reason!.trim() : null,
  })
  return policy()
}

const frozen = (p: Policy) => !!p.freeze_until && Date.parse(p.freeze_until) > Date.now()

/** Called by applyChangeset just before publishing. Throws when the organisation's rules say no. */
export function assertMayPublish(cs: ChangesetRow & { review_status?: string | null; review_hash?: string | null }, plan: Plan) {
  if (cs.source === 'rollback') return
  const p = policy()
  if (frozen(p))
    throw new PlatformError(423, 'CHANGE_FREEZE', `Publishing is frozen until ${new Date(p.freeze_until!).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })}: ${p.freeze_reason}.`, { remediation: 'Keep the changeset as a draft and publish it after the freeze. Rollbacks still work.' })
  if (!p.require_review) return
  if (cs.review_status !== 'approved')
    throw new PlatformError(409, 'REVIEW_REQUIRED', 'Your organisation asks for another admin to review a changeset before it is published.', { remediation: cs.review_status === 'requested' ? 'Wait for the review.' : 'Ask for a review.' })
  if (cs.review_hash !== plan.plan_hash)
    throw new PlatformError(409, 'REVIEW_STALE', 'The changeset changed after it was approved, so it needs a new review.', { remediation: 'Ask for a review again.' })
}

type Review = { status: 'requested' | 'approved' | 'changes_requested' | null; requested_by: string | null; requested_at: string | null; reviewed_by: string | null; reviewed_at: string | null; current: boolean }
type CsReview = ChangesetRow & { review_status: Review['status']; review_hash: string | null; review_requested_by: string | null; review_requested_at: string | null; reviewed_by: string | null; reviewed_at: string | null }

const names = (ids: (string | null)[]) => {
  const want = [...new Set(ids.filter((x): x is string => !!x))]
  if (!want.length) return {} as Record<string, string>
  return Object.fromEntries((platformDb().prepare(`SELECT user_id, display_name FROM app_user WHERE user_id IN (${want.map(() => '?').join(',')})`).all(...want) as { user_id: string; display_name: string }[]).map((r) => [r.user_id, r.display_name]))
}

/** The review state, comments and what the signed-in admin may do: for the changeset page. */
export function reviewView(id: string) {
  const cs = getChangeset(id) as CsReview
  const p = policy()
  const comments = platformDb().prepare('SELECT comment_id, author, kind, body, at FROM md_changeset_comment WHERE tenant_id = ? AND changeset_id = ? ORDER BY comment_id').all(tenantId(), id) as { comment_id: number; author: string; kind: string; body: string | null; at: string }[]
  const n = names([cs.review_requested_by, cs.reviewed_by, cs.created_by, ...comments.map((c) => c.author)])
  const editable = cs.status === 'open' || cs.status === 'planned'
  const me = currentActor().id
  const own = me === cs.created_by || me === cs.review_requested_by
  const current = !!cs.review_hash && editable && cs.review_hash === safePlanHash(id)
  return {
    policy: { require_review: p.require_review, frozen: frozen(p), freeze_until: p.freeze_until, freeze_reason: p.freeze_reason },
    review: {
      status: cs.review_status,
      requested_by: cs.review_requested_by ? (n[cs.review_requested_by] ?? cs.review_requested_by) : null,
      requested_at: cs.review_requested_at,
      reviewed_by: cs.reviewed_by ? (n[cs.reviewed_by] ?? cs.reviewed_by) : null,
      reviewed_at: cs.reviewed_at,
      /** The review is about the plan as it is now. */
      current,
    } satisfies Review,
    can: {
      // Not while a review is waiting, nor while an approval still matches the plan (nothing new to review).
      request: editable && cs.source !== 'rollback' && cs.review_status !== 'requested' && !(cs.review_status === 'approved' && current),
      decide: editable && cs.review_status === 'requested' && !own,
      withdraw: editable && cs.review_status === 'requested' && me === cs.review_requested_by,
    },
    own_change: own,
    author: n[cs.created_by] ?? cs.created_by,
    comments: comments.map((c) => ({ ...c, author_name: n[c.author] ?? c.author, mine: c.author === me })),
  }
}

function safePlanHash(id: string): string | null {
  try {
    return computePlan(id).plan_hash
  } catch {
    return null
  }
}

function comment(id: string, kind: string, body: string | null) {
  platformDb().prepare('INSERT INTO md_changeset_comment (tenant_id, changeset_id, author, kind, body, at) VALUES (?, ?, ?, ?, ?, ?)').run(tenantId(), id, currentActor().id, kind, body, nowIso())
}

function editableOrThrow(cs: ChangesetRow) {
  if (cs.status !== 'open' && cs.status !== 'planned') throw new PlatformError(409, 'CHANGESET_CLOSED', 'This changeset is already published or discarded.')
}

export function requestReview(id: string, note: string | null) {
  const cs = getChangeset(id) as CsReview
  editableOrThrow(cs)
  if (cs.source === 'rollback') throw new PlatformError(409, 'ROLLBACK_NO_REVIEW', 'Rollbacks are published without a review.')
  if (cs.review_status === 'requested') throw new PlatformError(409, 'REVIEW_PENDING', 'A review has already been asked for.')
  const plan = computePlan(id)
  if (plan.status === 'invalid') throw new PlatformError(422, 'PLAN_INVALID', 'Fix the errors before asking for a review.', { issues: plan.errors })
  if (plan.status === 'empty') throw new PlatformError(422, 'PLAN_EMPTY', 'There is nothing to review.')
  const reviewers = usersWithRole(['org_admin'], currentActor().id).filter((u) => u !== cs.created_by)
  if (!reviewers.length) throw new PlatformError(409, 'NO_REVIEWER', 'There is no other org admin to review it.', { remediation: 'Add a second org admin in People, or switch off "Review before publishing" in Publishing rules.' })
  platformDb().prepare("UPDATE md_changeset SET review_status = 'requested', review_hash = ?, review_requested_by = ?, review_requested_at = ?, reviewed_by = NULL, reviewed_at = NULL, status = 'planned', plan = ?, plan_hash = ? WHERE tenant_id = ? AND changeset_id = ?")
    .run(plan.plan_hash, currentActor().id, nowIso(), JSON.stringify(plan), plan.plan_hash, tenantId(), id)
  comment(id, 'requested', note?.trim() || null)
  recordAudit('changeset.review_requested', { changeset: id, title: cs.title })
  deliver(reviewers, {
    title: `Review asked: ${cs.title}`,
    body: `${currentActor().name} asks you to review ${plan.diff.filter((d) => d.op !== 'unchanged').length} change${plan.diff.filter((d) => d.op !== 'unchanged').length === 1 ? '' : 's'} before they are published.${note?.trim() ? ` "${note.trim()}"` : ''}`,
    urgency: 'normal',
    source: 'system:review',
    link: `/studio/changesets/${id}`,
    channels: ['email', 'push'],
  })
  return reviewView(id)
}

export function decideReview(id: string, decision: 'approve' | 'changes', note: string | null) {
  const cs = getChangeset(id) as CsReview
  editableOrThrow(cs)
  if (cs.review_status !== 'requested') throw new PlatformError(409, 'NO_REVIEW_PENDING', 'Nobody has asked for a review of this changeset.')
  const me = currentActor().id
  if (me === cs.created_by || me === cs.review_requested_by) throw new PlatformError(403, 'REVIEW_OWN_CHANGE', 'You cannot review your own change.', { remediation: 'Another org admin must review it.' })
  if (decision === 'changes' && !note?.trim()) throw new PlatformError(422, 'VALIDATION_FAILED', 'Say what needs to change.', { issues: [{ code: 'REASON_REQUIRED', message: 'Say what needs to change.', path: 'comment' }] })
  const plan = computePlan(id)
  if (plan.plan_hash !== cs.review_hash) {
    platformDb().prepare('UPDATE md_changeset SET review_status = NULL WHERE tenant_id = ? AND changeset_id = ?').run(tenantId(), id)
    throw new PlatformError(409, 'REVIEW_STALE', 'The changeset changed after the review was asked for.', { remediation: 'The author must ask again.' })
  }
  platformDb().prepare('UPDATE md_changeset SET review_status = ?, reviewed_by = ?, reviewed_at = ? WHERE tenant_id = ? AND changeset_id = ?')
    .run(decision === 'approve' ? 'approved' : 'changes_requested', me, nowIso(), tenantId(), id)
  comment(id, decision === 'approve' ? 'approved' : 'changes_requested', note?.trim() || null)
  recordAudit(decision === 'approve' ? 'changeset.review_approved' : 'changeset.review_changes_requested', { changeset: id, title: cs.title, comment: note?.trim() || null })
  if (cs.review_requested_by)
    deliver([cs.review_requested_by], {
      title: decision === 'approve' ? `Approved: ${cs.title}` : `Changes asked: ${cs.title}`,
      body: decision === 'approve' ? `${currentActor().name} approved it. You can publish it now.` : `${currentActor().name}: ${note!.trim()}`,
      urgency: 'normal',
      source: 'system:review',
      link: `/studio/changesets/${id}`,
      channels: ['email', 'push'],
    })
  return reviewView(id)
}

export function withdrawReview(id: string) {
  const cs = getChangeset(id) as CsReview
  editableOrThrow(cs)
  if (cs.review_status !== 'requested' || cs.review_requested_by !== currentActor().id) throw new PlatformError(409, 'NO_REVIEW_PENDING', 'You have no review waiting on this changeset.')
  platformDb().prepare('UPDATE md_changeset SET review_status = NULL WHERE tenant_id = ? AND changeset_id = ?').run(tenantId(), id)
  comment(id, 'withdrawn', null)
  return reviewView(id)
}

export function addComment(id: string, body: string) {
  getChangeset(id)
  const text = body.trim()
  if (!text) throw new PlatformError(422, 'VALIDATION_FAILED', 'Write a comment first.', { issues: [{ code: 'REQUIRED', message: 'Write a comment first.', path: 'body' }] })
  comment(id, 'comment', text.slice(0, 2000))
  return reviewView(id)
}
