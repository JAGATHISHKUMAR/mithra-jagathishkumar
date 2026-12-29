import { useState } from 'react'
import { PlatformApiError } from '../../services/platform/api'

/** A form's own message; for "wrong portal", with a link to the person's own sign-in page. */
export type FormMessage = { text: string; link?: { path: string; title: string } }

export function messageOf(e: PlatformApiError): FormMessage {
  const c = e.current as { path?: string; title?: string } | undefined
  if (e.code === 'WRONG_PORTAL' && c?.path && c.title) return { text: e.message, link: { path: c.path, title: c.title } }
  return { text: [e.message, e.remediation].filter(Boolean).join(' ') }
}

/** Field errors from the server's envelope, by field path; anything else becomes the form's own message. */
export function useServerErrors() {
  const [fields, setFields] = useState<Record<string, string>>({})
  const [form, setForm] = useState<FormMessage | null>(null)
  const take = (e: unknown) => {
    if (e instanceof PlatformApiError) {
      const byPath = Object.fromEntries(e.issues.filter((i) => i.path).map((i) => [String(i.path), i.message]))
      setFields(byPath)
      setForm(Object.keys(byPath).length ? null : messageOf(e))
    } else setForm({ text: 'Something went wrong. Try again.' })
  }
  const clear = () => {
    setFields({})
    setForm(null)
  }
  /** A field the person is correcting stops showing its old error. */
  const drop = (key: string) => setFields((f) => (key in f ? Object.fromEntries(Object.entries(f).filter(([k]) => k !== key)) : f))
  return { fields, form, take, clear, setFields, drop }
}
