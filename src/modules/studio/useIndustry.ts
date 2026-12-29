import { useEffect, useState } from 'react'
import { papi } from '../../services/platform/api'

let once: Promise<string | null> | null = null
let known: { id: string | null } | null = null
/** The account's industry module id (installed first, else the one its subscription names), or null. Asked once. */
export const loadIndustry = () => {
  once ??= papi<{ industry?: { installed: string[]; account: string | null } }>('/templates')
    .then((r) => (known = { id: r.industry?.installed[0] ?? r.industry?.account ?? null }).id)
    .catch(() => { once = null; return null })
  return once
}

export function useIndustry(): string | null {
  const [id, setId] = useState<string | null>(known?.id ?? null)
  useEffect(() => {
    let live = true
    void loadIndustry().then((x) => live && setId(x))
    return () => { live = false }
  }, [])
  return id
}
