/**
 * Download a file from the platform API with the signed-in session (a plain link cannot send the session header).
 * The server names the file in Content-Disposition; `fallback` is used when it does not.
 */
import { API_BASE } from '../apiBase'
import { authHeaders } from '../auth/session'
import { PlatformApiError } from './api'

export async function downloadFile(path: string, fallback: string): Promise<string> {
  let res: Response
  try {
    res = await fetch(`${API_BASE}/api/v1${path}`, { headers: authHeaders(), signal: AbortSignal.timeout(30_000) })
  } catch {
    throw new PlatformApiError(0, { code: 'UNREACHABLE', message: 'The MITHRA platform server is not reachable.' })
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as object
    throw new PlatformApiError(res.status, body)
  }
  const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? fallback
  const url = URL.createObjectURL(await res.blob())
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
  return name
}
