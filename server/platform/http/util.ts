/** Small helpers shared by the HTTP route files. */
import { z } from 'zod/v4'
import { COMPONENT_TYPES, type ComponentType } from '../../../shared/metadata.ts'
import { requireRole } from '../auth.ts'
import { PlatformError } from '../registry.ts'

/** One route parameter or query value as text. */
export const p = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : (v ?? ''))
export const isType = (t: string): t is ComponentType => Object.hasOwn(COMPONENT_TYPES, t)
/** A request body that failed its schema, as the uniform 422 envelope. */
export const invalid = (msg: string, e: z.ZodError) => new PlatformError(422, 'VALIDATION_FAILED', msg, { issues: e.issues.map((i) => ({ code: 'INVALID', path: i.path.join('.'), message: i.message })) })
export const adminOnly = requireRole('org_admin')
