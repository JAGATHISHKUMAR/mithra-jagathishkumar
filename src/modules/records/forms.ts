import { fieldsOf, type FormDef, type Snapshot } from '../../../shared/metadata.ts'

/** A form generated from the object's fields when an admin has not built one yet. */
export function defaultForm(snap: Snapshot, object: string): FormDef {
  const fields = fieldsOf(snap, object)
  return {
    type: 'form',
    object,
    api_name: 'c__default',
    label: 'Default form',
    sections: [{ id: 'main', label: 'Details', columns: 2, fields: fields.map((f) => ({ field: f.api_name })) }],
  }
}

/** The form to use: by name when given, else the object's first form, else a generated one. */
export function pickForm(snap: Snapshot, object: string, name?: string | null): FormDef {
  const forms = snap.forms[object] ?? []
  return (name ? forms.find((f) => f.api_name === name) : undefined) ?? forms[0] ?? defaultForm(snap, object)
}
