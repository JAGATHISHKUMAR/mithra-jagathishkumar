import { useEffect, useState } from 'react'
import { accessFor, type AccessMap, type RecordAccess } from '../../../shared/access.ts'
import { useAuth } from '../auth/authContext'
import { papi } from './api'

/** What the signed-in person's role may do (Roles & access), fetched once per person. The server enforces it; screens use it to hide what would be refused. */
let cache: { user: string; promise: Promise<AccessMap | null>; value?: AccessMap | null } | null = null

function load(user: string) {
  if (cache?.user === user) return cache
  const entry: NonNullable<typeof cache> = { user, promise: papi<{ access: AccessMap }>('/access/me').then((r) => r.access, () => null) }
  entry.promise.then((v) => { entry.value = v })
  cache = entry
  return entry
}

export function useMyAccess(): AccessMap | null {
  const { user, canUsePlatform } = useAuth()
  const id = canUsePlatform && user ? user.id : ''
  const [, setTick] = useState(0)
  const entry = id ? load(id) : null
  useEffect(() => {
    if (!entry || entry.value !== undefined) return
    let live = true
    entry.promise.then(() => live && setTick((t) => t + 1))
    return () => { live = false }
  }, [entry])
  return entry?.value ?? null
}

/** One record type's access; while unknown, everything (the server still decides). */
export function useRecordAccess(object: string): RecordAccess {
  const m = useMyAccess()
  return m ? accessFor(m, object) : { see: 'all', add: true, edit: 'all', remove: 'all' }
}
