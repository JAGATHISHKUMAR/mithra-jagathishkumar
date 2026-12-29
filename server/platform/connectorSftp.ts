/**
 * Files on another system's SFTP server (how many loan and HR systems hand over data): CSV, Excel or XML files in
 * one folder, read on a schedule. The server's host key is pinned: "Check the connection" shows its fingerprint,
 * the admin saves it, and from then on a server with a different key is refused (so a swapped server never gets
 * the password). Public addresses only, through CONNECTOR_PROXY when it is set.
 */
import { createHash } from 'node:crypto'
import { Client, type SFTPWrapper } from 'ssh2'
import { openTunnel, testHosts } from './webhooks.ts'

export type SftpSettings = {
  host: string
  port: number
  username: string
  auth: 'password' | 'key'
  dir: string
  pattern: string
  after: 'keep' | 'move' | 'delete'
  move_to: string
  fingerprint: string | null
}
export type SftpSecrets = { password?: string; private_key?: string; passphrase?: string }
export type RemoteFile = { name: string; size: number; mtime: number }

export const MAX_FILE_BYTES = 20_000_000
export class SftpError extends Error {}

/** "*.csv" → a case-insensitive match on the whole name. */
export const globMatch = (pattern: string, name: string) =>
  new RegExp(`^${pattern.split('').map((ch) => (ch === '*' ? '.*' : ch === '?' ? '.' : ch.replace(/[.+^${}()|[\]\\]/g, '\\$&'))).join('')}$`, 'i').test(name)

const fingerprintOf = (key: Buffer) => `SHA256:${createHash('sha256').update(key).digest('base64').replace(/=+$/, '')}`
const join = (dir: string, name: string) => `${dir.replace(/\/+$/, '') || '.'}/${name}`

/** Sign in and open SFTP. Without a saved fingerprint only `probe` may connect (to show it). */
async function open(s: SftpSettings, secrets: SftpSecrets, probing: boolean): Promise<{ sftp: SFTPWrapper; end: () => void; fingerprint: string }> {
  if (!probing && !s.fingerprint) throw new SftpError('Check the connection first and save the server’s fingerprint.')
  if (s.auth === 'password' && !secrets.password) throw new SftpError('The SFTP password is not saved: add it in the connector.')
  if (s.auth === 'key' && !secrets.private_key) throw new SftpError('The SFTP private key is not saved: add it in the connector.')
  let sock
  try {
    sock = await openTunnel(s.host, s.port, testHosts().includes(`${s.host}:${s.port}`))
  } catch (e) {
    throw new SftpError(`Could not reach ${s.host}:${s.port}: ${e instanceof Error ? e.message : 'no answer'}.`)
  }
  const conn = new Client()
  let seen = ''
  return new Promise((resolve, reject) => {
    const fail = (msg: string) => {
      conn.end()
      reject(new SftpError(msg))
    }
    conn.on('ready', () => {
      conn.sftp((err, sftp) => (err ? fail(`The server has no SFTP: ${err.message}.`) : resolve({ sftp, end: () => conn.end(), fingerprint: seen })))
    })
    conn.on('error', (e) => {
      const msg = /authentication/i.test(e.message) ? 'The SFTP server refused the user name or password/key.' : /host denied|host key/i.test(e.message) ? `The server's key is not the one saved (${seen}). If the server really changed, check the connection again and save the new fingerprint.` : `SFTP: ${e.message}`
      reject(new SftpError(msg))
    })
    conn.connect({
      sock,
      username: s.username,
      ...(s.auth === 'password' ? { password: secrets.password } : { privateKey: secrets.private_key, passphrase: secrets.passphrase || undefined }),
      readyTimeout: 15_000,
      hostVerifier: (key: Buffer) => {
        seen = fingerprintOf(key)
        return probing ? true : seen === s.fingerprint
      },
    })
  })
}

const list = (sftp: SFTPWrapper, dir: string) =>
  new Promise<RemoteFile[]>((resolve, reject) =>
    sftp.readdir(dir || '.', (err, items) => {
      if (err) return reject(new SftpError(`Cannot read the folder ${dir || '.'}: ${err.message}.`))
      resolve(items.filter((i) => i.longname[0] !== 'd' && (i.attrs.mode === undefined || (i.attrs.mode & 0o170000) !== 0o040000)).map((i) => ({ name: i.filename, size: i.attrs.size, mtime: i.attrs.mtime })))
    }),
  )

const read = (sftp: SFTPWrapper, path: string) =>
  new Promise<Buffer>((resolve, reject) => {
    const parts: Buffer[] = []
    let n = 0
    const st = sftp.createReadStream(path)
    st.on('data', (c: Buffer) => {
      n += c.length
      if (n > MAX_FILE_BYTES) st.destroy(new SftpError(`${path} is larger than ${MAX_FILE_BYTES / 1_000_000} MB.`))
      else parts.push(c)
    })
    st.on('end', () => resolve(Buffer.concat(parts)))
    st.on('error', (e: Error) => reject(e instanceof SftpError ? e : new SftpError(`Cannot read ${path}: ${e.message}.`)))
  })

/** Connect, show the fingerprint and the matching files (nothing is read or moved). */
export async function probe(s: SftpSettings, secrets: SftpSecrets) {
  const { sftp, end, fingerprint } = await open(s, secrets, true)
  try {
    const files = (await list(sftp, s.dir)).filter((f) => globMatch(s.pattern, f.name)).sort((a, b) => a.mtime - b.mtime)
    return { fingerprint, matches_saved: !!s.fingerprint && s.fingerprint === fingerprint, files: files.slice(0, 20), total: files.length }
  } finally {
    end()
  }
}

/**
 * Read the matching files not done before (oldest first, at most `limit`), hand each to `take`, then keep, move or
 * delete it as set. A file `take` cannot read (returns false) is left where it is, for someone to look at.
 */
export async function fetchFiles(s: SftpSettings, secrets: SftpSecrets, isNew: (f: RemoteFile) => boolean, take: (f: RemoteFile, body: Buffer) => boolean, limit = 20) {
  const { sftp, end } = await open(s, secrets, false)
  const done: RemoteFile[] = []
  try {
    const files = (await list(sftp, s.dir)).filter((f) => globMatch(s.pattern, f.name) && isNew(f)).sort((a, b) => a.mtime - b.mtime).slice(0, limit)
    for (const f of files) {
      if (f.size > MAX_FILE_BYTES) throw new SftpError(`${f.name} is larger than ${MAX_FILE_BYTES / 1_000_000} MB.`)
      const body = await read(sftp, join(s.dir, f.name))
      const ok = take(f, body)
      done.push(f)
      if (!ok) continue
      if (s.after === 'delete') await new Promise<void>((resolve, reject) => sftp.unlink(join(s.dir, f.name), (e) => (e ? reject(new SftpError(`Read ${f.name}, but could not delete it: ${e.message}.`)) : resolve())))
      if (s.after === 'move') await new Promise<void>((resolve, reject) => sftp.rename(join(s.dir, f.name), join(s.move_to, f.name), (e) => (e ? reject(new SftpError(`Read ${f.name}, but could not move it to ${s.move_to}: ${e.message}.`)) : resolve())))
    }
    return done
  } finally {
    end()
  }
}
