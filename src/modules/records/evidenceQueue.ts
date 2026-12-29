/**
 * Photos and signatures taken without a connection, kept on the device (IndexedDB) until they are sent, so closing
 * the page or the app does not lose them.
 *
 * - While the form is open, an entry belongs to that form (`form`); the form sends it as soon as it can and puts
 *   the file in its answer.
 * - When the form is saved before an entry could be sent, the entry is bound to the saved record (`record`); the
 *   app then sends it in the background and attaches it to the record (POST /data/:object/:id/attach).
 * - A form closed without saving leaves its entries behind; the next new form for the same question takes them up.
 * Entries belong to the person who took them: another person signed in on the same device never sends them.
 */
import { createContext } from 'react'
import { isUnreachable, papi } from '../../services/platform/api'
import { upload, type Position } from './evidenceUpload'

export type Waiting = {
  key: string
  user: string
  object: string
  field: string
  kind: 'photo' | 'signature'
  form: string
  record: string | null
  blob: Blob
  pos: Position | null
  capturedAt: string
  createdAt: string
  error?: string
}

/** The form a photo question sits in: its object and a per-visit id (RecordEditPage provides it). */
export const EvidenceForm = createContext<{ formId: string; object: string; recordId: string | null } | null>(null)

const DB = 'mithra-evidence'
const STORE = 'waiting'
const EVENT = 'mithra:evidence'

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'key' })
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

async function withStore<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await open()
  return new Promise<T | undefined>((resolve, reject) => {
    const tx = db.transaction(STORE, mode)
    const req = fn(tx.objectStore(STORE))
    tx.oncomplete = () => {
      db.close()
      resolve(req ? req.result : undefined)
    }
    tx.onerror = () => {
      db.close()
      reject(tx.error)
    }
  })
}

const changed = () => window.dispatchEvent(new Event(EVENT))
export const onQueueChange = (fn: () => void) => {
  window.addEventListener(EVENT, fn)
  return () => window.removeEventListener(EVENT, fn)
}

export async function allWaiting(): Promise<Waiting[]> {
  const rows = (await withStore<Waiting[]>('readonly', (s) => s.getAll() as IDBRequest<Waiting[]>)) ?? []
  return rows.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}

export async function putWaiting(w: Waiting) {
  await withStore('readwrite', (s) => void s.put(w))
  changed()
}

export async function removeWaiting(key: string) {
  await withStore('readwrite', (s) => void s.delete(key))
  changed()
}

/**
 * The entries of one question in this form visit. Unsaved entries of the same question on the same record (or of
 * new records) from an earlier visit are taken over, so a photo is not lost when a form was closed.
 */
export async function adoptForForm(user: string, object: string, field: string, formId: string, recordId: string | null): Promise<Waiting[]> {
  const mine = (await allWaiting()).filter((w) => w.user === user && w.object === object && w.field === field && w.record === null)
  const out: Waiting[] = []
  for (const w of mine) {
    if (w.form === formId) out.push(w)
    else if (recordId === null ? w.form.startsWith('new:') : w.form.startsWith(`edit:${recordId}:`)) {
      const moved = { ...w, form: formId }
      await withStore('readwrite', (s) => void s.put(moved))
      out.push(moved)
    }
  }
  return out
}

/** After the form is saved: whatever it could not send yet belongs to the saved record from now on. */
export async function bindForm(formId: string, recordId: string) {
  const rows = (await allWaiting()).filter((w) => w.form === formId && w.record === null)
  for (const w of rows) await withStore('readwrite', (s) => void s.put({ ...w, record: recordId }))
  if (rows.length) changed()
  return rows.length
}

let syncing = false
/** Send the entries bound to saved records (the signed-in person's own). Stops at the first missing connection. */
export async function syncBound(user: string): Promise<{ sent: number; left: number }> {
  if (syncing) return { sent: 0, left: -1 }
  syncing = true
  let sent = 0
  try {
    for (const w of (await allWaiting()).filter((x) => x.user === user && x.record && !x.error)) {
      try {
        const info = await upload(w.blob, w.kind, w.pos, w.capturedAt)
        await papi(`/data/${w.object}/${w.record}/attach`, { body: { field: w.field, file_id: info.file_id } })
        await removeWaiting(w.key)
        sent++
      } catch (e) {
        if (isUnreachable(e)) break
        // Refused for good (record deleted, no longer allowed, limit reached): kept so the person can decide.
        await putWaiting({ ...w, error: e instanceof Error ? e.message : 'It could not be attached.' })
      }
    }
  } finally {
    syncing = false
  }
  const left = (await allWaiting()).filter((x) => x.user === user && x.record).length
  return { sent, left }
}
