/** Calendar days written YYYY-MM-DD, checked as real days (not just the shape of a date), as a schema for request bodies. */
import { z } from 'zod/v4'
import { isRealDay } from './calendar.ts'

export { isRealDay }

/** A real day as YYYY-MM-DD, for request bodies and queries. */
export const isoDay = (message = 'Use a real date as YYYY-MM-DD.') => z.string().regex(/^\d{4}-\d{2}-\d{2}$/, message).refine(isRealDay, message)
