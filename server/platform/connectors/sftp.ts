/** Files on the other system's SFTP server (host key pinned). */
import { decodePayload, FormatError } from '../connectorFormats.ts'
import { fetchFiles, probe, SftpError } from '../connectorSftp.ts'
import { asTenant, nowIso, platformDb } from '../db.ts'
import { PlatformError } from '../registry.ts'
import { pullOf, type Row, secretsOf, sftpOf } from './model.ts'
import { apply, logRun } from './ingest.ts'
import { pullNow } from './pull.ts'

// ---------- Files on their SFTP server ----------

export const fileSeen = (c: Row) => {
  const q = platformDb().prepare('SELECT 1 FROM connector_file WHERE connector_id = ? AND name = ? AND mtime = ? AND size = ?')
  return (f: { name: string; mtime: number; size: number }) => !q.get(c.connector_id, f.name, f.mtime, f.size)
}

/** Read the files waiting (or, with `check`, connect and list them, showing the server's fingerprint). */
export async function filesNow(c: Row, check: boolean) {
  const s = sftpOf(c)
  if (!s) throw new PlatformError(422, 'NO_SFTP', 'This connector has no SFTP folder.')
  const secrets = secretsOf(c)
  try {
    if (check) {
      const r = await probe(s, secrets)
      const isNew = fileSeen(c)
      return { ...r, files: r.files.map((f) => ({ ...f, read_before: !isNew(f) })) }
    }
    const runs: ReturnType<typeof logRun>[] = []
    await fetchFiles(s, secrets, fileSeen(c), (f, buf) => {
      let ok = true
      try {
        runs.push(apply(c, decodePayload(buf, '', f.name, s.format), 'file', false, f.name))
      } catch (e) {
        const msg = e instanceof FormatError || e instanceof PlatformError ? e.message : null
        if (!msg) throw e
        runs.push(logRun(c, 'file', false, [], { file: f.name, error: `${f.name}: ${msg}` }))
        ok = false
      }
      platformDb().prepare('INSERT OR REPLACE INTO connector_file (tenant_id, connector_id, name, mtime, size, done_at, ok) VALUES (?, ?, ?, ?, ?, ?, ?)').run(c.tenant_id, c.connector_id, f.name, f.mtime, f.size, nowIso(), ok ? 1 : 0)
      return ok
    })
    return { files: runs.length, received: runs.reduce((n, r) => n + r.received, 0), created: runs.reduce((n, r) => n + r.created, 0), updated: runs.reduce((n, r) => n + r.updated, 0), failed: runs.reduce((n, r) => n + r.failed, 0), test: false, runs: runs.map((r) => ({ file: r.file, received: r.received, created: r.created, updated: r.updated, failed: r.failed })) }
  } catch (e) {
    if (!(e instanceof SftpError)) throw e
    if (!check) logRun(c, 'file', false, [], { error: e.message })
    throw new PlatformError(502, 'SFTP_FAILED', e.message)
  } finally {
    if (!check) platformDb().prepare('UPDATE connector SET last_sftp_at = ? WHERE connector_id = ?').run(nowIso(), c.connector_id)
  }
}

export let pulling = false
/** Scheduled pulls and file reads that are due, across organisations (run every minute by the server). */
export async function runDuePulls(now = Date.now()) {
  if (pulling) return 0
  pulling = true
  let n = 0
  try {
    const rows = platformDb().prepare("SELECT c.* FROM connector c JOIN tenant t ON t.tenant_id = c.tenant_id WHERE c.active = 1 AND (c.pull IS NOT NULL OR c.sftp IS NOT NULL) AND t.status IN ('active', 'trial')").all() as Row[]
    for (const c of rows) {
      const due = (every: number | null | undefined, last: string | null) => !!every && (!last || Date.parse(last) + every * 60_000 <= now)
      const jobs: (() => Promise<unknown>)[] = []
      if (due(pullOf(c)?.every_min, c.last_pull_at)) jobs.push(() => pullNow(c, false))
      if (due(sftpOf(c)?.every_min, c.last_sftp_at)) jobs.push(() => filesNow(c, false))
      for (const job of jobs) {
        n++
        try {
          await asTenant(c.tenant_id, job)
        } catch (e) {
          if (!(e instanceof PlatformError)) console.error('scheduled connector run failed', c.connector_id, e instanceof Error ? e.message : e)
        }
      }
    }
  } finally {
    pulling = false
  }
  return n
}
