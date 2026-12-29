import { formatDateTime } from '../records/formatText'

export type Policy = { require_review: boolean; freeze_until: string | null; freeze_reason: string | null; changed_by: string | null; changed_at: string | null }

export type ReviewView = {
  policy: { require_review: boolean; frozen: boolean; freeze_until: string | null; freeze_reason: string | null }
  review: { status: 'requested' | 'approved' | 'changes_requested' | null; requested_by: string | null; requested_at: string | null; reviewed_by: string | null; reviewed_at: string | null; current: boolean }
  can: { request: boolean; decide: boolean; withdraw: boolean }
  own_change: boolean
  author: string
  comments: { comment_id: number; author: string; author_name: string; kind: string; body: string | null; at: string; mine: boolean }[]
}

/** Why the Publish button is off, from the organisation's rules (null: the rules allow it). */
export function publishBlock(r: ReviewView | null, rollback: boolean): string | null {
  if (!r || rollback) return null
  if (r.policy.frozen) return `Publishing is frozen until ${formatDateTime(r.policy.freeze_until!)}: ${r.policy.freeze_reason}.`
  if (!r.policy.require_review) return null
  if (r.review.status === 'approved' && r.review.current) return null
  if (r.review.status === 'approved') return 'This changeset changed after it was approved. Ask for a review again.'
  if (r.review.status === 'requested') return 'Waiting for another admin to review it.'
  return 'Your organisation asks for another admin to review a changeset before it is published.'
}

