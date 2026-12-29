import { API_BASE } from '../../services/apiBase'
import { authHeaders } from '../../services/auth/session'
import { PlatformApiError } from '../../services/platform/api'

export type FileInfo = { file_id: string; kind: 'photo' | 'signature'; size: number; lat: number | null; lng: number | null; accuracy_m: number | null; captured_at: string | null; uploaded_at: string }
export type Position = { lat: number; lng: number; accuracy: number }

export async function upload(blob: Blob, kind: 'photo' | 'signature', pos: Position | null, capturedAt: string): Promise<FileInfo> {
  const q = new URLSearchParams({ kind, captured_at: capturedAt })
  if (pos) {
    q.set('lat', String(pos.lat))
    q.set('lng', String(pos.lng))
    q.set('accuracy', String(Math.round(pos.accuracy)))
  }
  let res: Response
  try {
    res = await fetch(`${API_BASE}/api/v1/files?${q}`, { method: 'POST', headers: { 'Content-Type': blob.type, ...authHeaders() }, body: blob, signal: AbortSignal.timeout(60_000) })
  } catch {
    throw new PlatformApiError(0, { code: 'UNREACHABLE', message: 'The file could not be sent: no connection to MITHRA.', remediation: 'Try again when you have signal.' })
  }
  const body = (await res.json().catch(() => ({}))) as { file?: FileInfo; code?: string; message?: string }
  if (!res.ok || !body.file) throw new PlatformApiError(res.status, body)
  return body.file
}

/** Shrink a camera photo to at most 1600 px on its long side, as JPEG. */
export async function shrink(file: File): Promise<Blob> {
  const bmp = await createImageBitmap(file)
  const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bmp.width * scale)
  canvas.height = Math.round(bmp.height * scale)
  canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height)
  bmp.close()
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('The photo could not be read.'))), 'image/jpeg', 0.82))
}

export function devicePosition(): Promise<Position | null> {
  if (!('geolocation' in navigator)) return Promise.resolve(null)
  return new Promise((resolve) =>
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 30_000 },
    ),
  )
}
