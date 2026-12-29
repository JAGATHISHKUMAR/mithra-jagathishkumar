import { compileWel } from '../../../shared/wel.ts'

/** True when the expression is blank or compiles against these fields. */
export const welValid = (src: string, fields: string[]) => !src.trim() || compileWel(src, new Set([...fields, 'id', 'created_at', 'updated_at'])).ok
