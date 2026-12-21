/** Shared form styling for the sourcing screens. */
export const inputCls = 'mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2 text-base aria-invalid:border-status-overdue aria-invalid:ring-1 aria-invalid:ring-status-overdue sm:text-sm'

/** aria wiring for a control inside <Field>: invalid state and the id of its error or hint. */
export const errAttrs = (id: string, error?: string, hint?: string) => ({
  'aria-invalid': !!error || undefined,
  'aria-describedby': error ? `${id}-err` : hint ? `${id}-hint` : undefined,
})
