import type { FieldDef } from '../../../shared/metadata.ts'

/**
 * Message text keeps fields as {api_name} placeholders. Admins read and write them by label ({Customer name}),
 * so the editors convert on the way in and out. The api_name form is still accepted when typed.
 */
const RECORD_ID = 'Record ID'

export function toLabels(text: string, fields: FieldDef[]): string {
  return text.replace(/\{([a-z0-9_]+)\}/g, (m, k: string) => (k === 'id' ? `{${RECORD_ID}}` : fields.find((f) => f.api_name === k) ? `{${fields.find((f) => f.api_name === k)!.label}}` : m))
}

export function toApiNames(text: string, fields: FieldDef[]): string {
  return text.replace(/\{([^{}]+)\}/g, (m, k: string) => {
    const want = k.trim().toLowerCase()
    if (want === RECORD_ID.toLowerCase() || want === 'id') return '{id}'
    const f = fields.find((x) => x.api_name === k.trim()) ?? fields.find((x) => x.label.trim().toLowerCase() === want)
    return f ? `{${f.api_name}}` : m
  })
}

/** Placeholders that name no field, as typed. */
export function unknownPlaceholders(text: string, fields: FieldDef[]): string[] {
  return [...toApiNames(text, fields).matchAll(/\{([^{}]+)\}/g)].map((m) => m[1]).filter((k) => k !== 'id' && !fields.some((f) => f.api_name === k))
}

export const fieldToken = (f: FieldDef) => `{${f.label}}`
