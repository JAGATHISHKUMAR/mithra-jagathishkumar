// QA harness: a private MITHRA API on its own port and its own copy of a seeded database.
//
// The real database (server/data/mithra.db), the real .env and the API on 8787 are never touched:
//   - the API is started WITHOUT --env-file, with a minimal environment, so no real provider key can reach it;
//   - the database is a copy of a fixture (two seeded demo organisations) made once per code version.
//
// Every test file calls startServer() and stopServer(); `npm run qa` runs them all (tests/qa/run.mjs).
import { spawn, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
/** The password of every seeded demo login in the fixture. Not a real credential: the database is thrown away. */
export const PASSWORD = 'Qa-Stress-9xPw'
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/**
 * How much slower this machine is right now than the one the time limits were set on (never below 1): the time to parse
 * 20,000 documents and scan them with SQLite's JSON functions, against the 200 ms that took there. A limit that only means
 * "the server was not blocked for long" is multiplied by it, so a laptop on battery or a busy machine does not fail a test.
 */
export function machineFactor() {
  const doc = JSON.stringify({ name: 'Kumar Bhat', phone: '5550001111', status: 'Active', notes: 'x'.repeat(500), loan: 25000, outstanding: 12000, dpd: 14, home: { lat: 12.9, lng: 77.6, label: 'Jayanagar' }, tags: ['a', 'b', 'c'], history: Array.from({ length: 6 }, (_, i) => ({ at: `2026-01-0${i + 1}`, v: i })) })
  const db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, data TEXT)')
  const ins = db.prepare('INSERT INTO t (data) VALUES (?)')
  db.exec('BEGIN')
  for (let i = 0; i < 20_000; i++) ins.run(doc)
  db.exec('COMMIT')
  let best = Infinity
  for (let k = 0; k < 2; k++) {
    const t = performance.now()
    for (const r of db.prepare('SELECT data FROM t').all()) JSON.parse(r.data)
    db.prepare("SELECT COUNT(*) AS n FROM t WHERE instr(lower(json_extract(data, '$.name')), 'kum') > 0").get()
    best = Math.min(best, performance.now() - t)
  }
  db.close()
  return Math.max(1, best / 200)
}

/** A minimal environment: no .env, no provider keys, nothing from the developer's shell that could reach a real service. */
function cleanEnv(extra = {}) {
  const keep = ['PATH', 'Path', 'SystemRoot', 'SYSTEMROOT', 'TEMP', 'TMP', 'TMPDIR', 'HOME', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'COMSPEC', 'PATHEXT', 'WINDIR']
  const env = {}
  for (const k of keep) if (process.env[k] !== undefined) env[k] = process.env[k]
  return { ...env, NODE_ENV: 'test', ...extra }
}

function newestMtime(paths) {
  let newest = 0
  const walk = (p) => {
    let st
    try {
      st = statSync(p)
    } catch {
      return
    }
    if (st.isDirectory()) for (const f of readdirSync(p)) walk(join(p, f))
    else newest = Math.max(newest, st.mtimeMs)
  }
  paths.forEach(walk)
  return newest
}

/** Leftovers of earlier runs (a test process that was killed, fixtures of older code) are cleared when a new fixture is made. */
function sweepOldQaFolders(keep) {
  try {
    const now = Date.now()
    for (const name of readdirSync(tmpdir())) {
      if (!name.startsWith('mithra-qa-') || name === keep || name === `${keep}.lock`) continue
      const full = join(tmpdir(), name)
      if (now - statSync(full).mtimeMs > 2 * 3_600_000) rmSync(full, { recursive: true, force: true })
    }
  } catch {
    /* a folder in use: leave it */
  }
}

/** Folder of the seeded fixture for the current code; built on first use (microfinance and FMCG; `all`: the seven industries). */
export function fixtureDb(all = false) {
  const stamp = newestMtime([join(ROOT, 'server/seed'), join(ROOT, 'server/platform/schema.ts'), join(ROOT, 'server/platform/migrations.ts'), join(ROOT, 'server/platform/templates.ts'), join(ROOT, 'server/platform/fieldTemplates.ts'), join(ROOT, 'server/platform/templateKit.ts'), join(ROOT, 'server/platform/templateLogic.ts'), join(ROOT, 'shared')])
  const dir = join(tmpdir(), `mithra-qa-fixture-${Math.floor(stamp)}${all ? '-all' : ''}`)
  const db = join(dir, 'qa.db')
  const ready = join(dir, 'READY')
  if (existsSync(ready)) return db
  mkdirSync(dirname(dir), { recursive: true })
  // Only one process builds it; the others wait.
  const lock = `${dir}.lock`
  let mine = false
  try {
    mkdirSync(lock)
    mine = true
  } catch {
    /* someone else is building */
  }
  if (!mine) {
    const t = Date.now()
    while (!existsSync(ready) && Date.now() - t < 240_000) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500)
    if (!existsSync(ready)) throw new Error('The QA fixture was not built in time.')
    return db
  }
  try {
    sweepOldQaFolders(`mithra-qa-fixture-${Math.floor(stamp)}`)
    rmSync(dir, { recursive: true, force: true })
    mkdirSync(dir, { recursive: true })
    const r = spawnSync(process.execPath, ['server/seed/cli.ts', '--only', all ? 'mfi,ins,fmcg,svc,pha,sec,dlv' : 'mfi,fmcg'], { cwd: ROOT, env: cleanEnv({ PLATFORM_DB: db, MITHRA_DEMO_PASSWORD: PASSWORD }), encoding: 'utf8', timeout: 240_000 })
    if (r.status !== 0) throw new Error(`The QA fixture could not be seeded:\n${r.stdout}\n${r.stderr}`)
    writeFileSync(ready, new Date().toISOString())
  } finally {
    rmSync(lock, { recursive: true, force: true })
  }
  return db
}

const freePort = () =>
  new Promise((res, rej) => {
    const s = net.createServer()
    s.once('error', rej)
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address()
      s.close(() => res(port))
    })
  })

/**
 * Start a private API. Options: { seed: true (default) copies the fixture; 'all' the one with seven industries; false starts empty }, { env } extra settings.
 * Returns { url, api, port, dir, db, log(), alive(), stop() }.
 */
export async function startServer({ seed = true, env = {}, clock = false, prepare } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'mithra-qa-'))
  const db = join(dir, 'qa.db')
  if (seed) {
    const src = fixtureDb(seed === 'all')
    copyFileSync(src, db)
    // The fixture was left in WAL mode; take its log files too if the seeding process did not fold them in.
    for (const ext of ['-wal', '-shm']) if (existsSync(src + ext)) copyFileSync(src + ext, db + ext)
  }
  if (prepare) await prepare(db)
  const port = await freePort()
  const logFile = join(dir, 'api.log')
  const fd = openSync(logFile, 'w')
  // clock: true loads tests/qa/fake-clock.mjs and opens a message channel, so a test can call server.setNow(iso).
  const child = spawn(process.execPath, [...(clock ? ['--import', pathToFileURL(join(ROOT, 'tests/qa/fake-clock.mjs')).href] : []), 'server/index.ts'], {
    cwd: ROOT,
    // QA_TZ=America/Los_Angeles (or UTC…) runs the server in another time zone: dates must not depend on where it is hosted.
    env: cleanEnv({ PLATFORM_DB: db, API_PORT: String(port), API_HOST: '127.0.0.1', MAPPLS_PROXY_RATE_LIMIT: '100000', ...(process.env.QA_TZ ? { TZ: process.env.QA_TZ } : {}), ...env }),
    stdio: clock ? ['ignore', fd, fd, 'ipc'] : ['ignore', fd, fd],
  })
  // A server that ends by itself is a finding: say how, since a hard crash leaves nothing in its log.
  let stopping = false
  child.on('exit', (code, signal) => {
    if (!stopping) console.error(`→ The QA API ended by itself: exit code ${code}${code ? ` (0x${(code >>> 0).toString(16)})` : ''}, signal ${signal}, after ${Math.round((Date.now() - t0) / 1000)} s\n${readFileSync(logFile, 'utf8').slice(-2000)}`)
  })
  const url = `http://127.0.0.1:${port}`
  const api = `${url}/api/v1`
  const t0 = Date.now()
  for (;;) {
    if (child.exitCode !== null) throw new Error(`The QA API exited (${child.exitCode}):\n${readFileSync(logFile, 'utf8')}`)
    try {
      if ((await fetch(`${api}/auth/status`, { signal: AbortSignal.timeout(1500) })).ok) break
    } catch {
      /* not up yet */
    }
    if (Date.now() - t0 > 40_000) {
      stopping = true
      child.kill()
      throw new Error(`The QA API did not start:\n${readFileSync(logFile, 'utf8')}`)
    }
    await sleep(200)
  }
  const server = {
    url,
    api,
    port,
    dir,
    db,
    pid: child.pid,
    /** Move the server's clock (needs { clock: true }). setNow('2026-12-26T18:25:00Z'); setNow(null) goes back to real time. */
    setNow(iso) {
      if (!clock) throw new Error('startServer({ clock: true }) is needed to move the clock.')
      return new Promise((res, rej) => {
        const t = setTimeout(() => rej(new Error('the clock did not answer')), 5000)
        const on = (m) => {
          if (m?.type === 'clock-ok') {
            clearTimeout(t)
            child.off('message', on)
            res(m.now)
          }
        }
        child.on('message', on)
        child.send({ type: 'clock', at: iso })
      })
    },
    log: () => readFileSync(logFile, 'utf8'),
    alive: () => child.exitCode === null,
    async stop() {
      if (child.exitCode === null) {
        stopping = true
        child.kill()
        await new Promise((r) => (child.exitCode !== null ? r() : child.once('close', r)))
      }
      // Windows may hold the file for a moment.
      for (let i = 0; i < 10; i++) {
        try {
          rmSync(dir, { recursive: true, force: true })
          break
        } catch {
          await sleep(200)
        }
      }
    },
  }
  return server
}

/**
 * A small JSON client. call(method, path, { token, body, headers, raw }) never throws on a bad status;
 * it returns { status, json, text, ms, headers }. `raw` sends the string as the body untouched.
 */
export function client(api) {
  async function call(method, path, { token, body, headers = {}, raw, contentType, timeout = 60_000 } = {}) {
    const h = { ...headers }
    if (token) h.Authorization = `Bearer ${token}`
    let payload
    if (raw !== undefined) {
      payload = raw
      if (contentType !== null) h['Content-Type'] = contentType ?? 'application/json'
    } else if (body !== undefined) {
      payload = JSON.stringify(body)
      h['Content-Type'] = contentType ?? 'application/json'
    }
    const t = performance.now()
    const res = await fetch(path.startsWith('http') ? path : api + path, { method, headers: h, body: payload, signal: AbortSignal.timeout(timeout), redirect: 'manual' })
    const text = await res.text()
    let json = null
    try {
      json = text ? JSON.parse(text) : null
    } catch {
      /* not JSON */
    }
    return { status: res.status, json, text, ms: performance.now() - t, headers: res.headers }
  }
  return {
    call,
    get: (p, o) => call('GET', p, o),
    post: (p, body, o) => call('POST', p, { body, ...o }),
    put: (p, body, o) => call('PUT', p, { body, ...o }),
    patch: (p, body, o) => call('PATCH', p, { body, ...o }),
    del: (p, o) => call('DELETE', p, o),
  }
}

/** Send exact bytes to the server's socket and return what it answers (status line, headers, body) — for requests fetch refuses to make. */
export function rawHttp(port, bytes, { timeout = 8000, readBody = true } = {}) {
  return new Promise((resolveP) => {
    const s = net.connect(port, '127.0.0.1')
    let data = ''
    let done = false
    const finish = (extra = {}) => {
      if (done) return
      done = true
      s.destroy()
      const [head, ...rest] = data.split('\r\n\r\n')
      const status = Number(/^HTTP\/1\.[01] (\d{3})/.exec(head)?.[1] ?? 0)
      resolveP({ status, head, body: rest.join('\r\n\r\n'), data, ...extra })
    }
    s.setTimeout(timeout, () => finish({ timedOut: true }))
    s.on('data', (d) => {
      data += d.toString('latin1')
      if (!readBody && data.includes('\r\n\r\n')) finish()
    })
    s.on('end', () => finish())
    s.on('error', (e) => finish({ error: e.code ?? String(e) }))
    s.on('close', () => finish())
    s.write(bytes)
  })
}

/** Sign in as a seeded demo user (the fixture's shared password). */
export async function login(c, username, password = PASSWORD) {
  const r = await c.post('/auth/login', { username, password })
  if (r.status !== 200) throw new Error(`login ${username}: ${r.status} ${r.text.slice(0, 200)}`)
  return { token: r.json.token, user: r.json.user }
}

/** Make the operator on a server that has none (allowed from this computer) and return its token. */
export async function operator(c) {
  let r = await c.post('/auth/operator-setup', { name: 'QA Operator', username: 'qa-operator', password: 'Operator-Pass-77' })
  if (r.status === 409) r = await c.post('/auth/login', { username: 'qa-operator', password: 'Operator-Pass-77' })
  if (r.status !== 201 && r.status !== 200) throw new Error(`operator: ${r.status} ${r.text.slice(0, 200)}`)
  return r.json.token
}

/** Run `fn` on every item with at most `n` in flight; returns the results in order. */
export async function pool(items, n, fn) {
  const out = new Array(items.length)
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      for (;;) {
        const i = next++
        if (i >= items.length) return
        out[i] = await fn(items[i], i)
      }
    }),
  )
  return out
}

export const percentile = (xs, p) => {
  const a = [...xs].sort((x, y) => x - y)
  return a.length ? a[Math.min(a.length - 1, Math.floor((p / 100) * a.length))] : 0
}

/** Every route of the platform API: [{ method, path }] with :params left in (tests/qa/routes-dump.mjs). */
export function routeTable() {
  const r = spawnSync(process.execPath, ['tests/qa/routes-dump.mjs'], { cwd: ROOT, env: cleanEnv(), encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
  if (r.status !== 0) throw new Error(`routes-dump failed:\n${r.stderr}`)
  return JSON.parse(r.stdout)
}

/** Resident memory of a process in MB (Windows: tasklist; elsewhere: ps). null when it cannot be read. */
export function rssMb(pid) {
  try {
    if (process.platform === 'win32') {
      const r = spawnSync('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8' })
      const m = /"([\d.,]+) K"\s*$/m.exec(r.stdout.trim())
      return m ? Math.round(Number(m[1].replace(/[.,]/g, '')) / 1024) : null
    }
    const r = spawnSync('ps', ['-o', 'rss=', '-p', String(pid)], { encoding: 'utf8' })
    return Math.round(Number(r.stdout.trim()) / 1024)
  } catch {
    return null
  }
}

/** Groups problems by a signature so one bug seen on forty routes reads as one line. */
export function findings() {
  const m = new Map()
  return {
    add(sig, example) {
      const e = m.get(sig) ?? { n: 0, examples: [] }
      e.n++
      if (e.examples.length < 4) e.examples.push(example)
      m.set(sig, e)
    },
    get size() {
      return m.size
    },
    report() {
      return [...m.entries()].map(([sig, e]) => `  • ${sig}  ×${e.n}\n      ${e.examples.join('\n      ')}`).join('\n')
    },
  }
}

/**
 * Make a seeded database much bigger, offline (before the API starts): each listed record type of the
 * microfinance organisation is copied, with new ids, until it holds about `perObject` records.
 */
export function inflate(dbPath, { perObject = 30_000, objects = ['mw__borrower', 'mw__collection_visit', 'mw__field_task'], tenant = 'tnt_demo_mfi' } = {}) {
  const d = new DatabaseSync(dbPath)
  d.exec('PRAGMA journal_mode = WAL')
  const cols = d.prepare('PRAGMA table_info(rec)').all().map((c) => c.name)
  const insertCols = cols.join(', ')
  const select = cols.map((c) => (c === 'id' ? "substr(id, 1, instr(id, '-')) || upper(hex(randomblob(13)))" : c)).join(', ')
  const made = {}
  for (const object of objects) {
    const n = d.prepare('SELECT COUNT(*) AS n FROM rec WHERE tenant_id = ? AND object = ? AND deleted_at IS NULL').get(tenant, object).n
    if (!n) continue
    // Always the seeded rows, never copies of copies: those drift, and a locality or status can all but vanish by chance.
    d.exec(`CREATE TEMP TABLE seeded AS SELECT rowid AS rid FROM rec WHERE tenant_id = '${tenant}' AND object = '${object}' AND deleted_at IS NULL`)
    d.exec('BEGIN')
    for (let i = 0; i < Math.ceil(perObject / n) - 1; i++)
      d.exec(`INSERT INTO rec (${insertCols}) SELECT ${select} FROM rec WHERE rowid IN (SELECT rid FROM seeded)`)
    d.exec('COMMIT')
    d.exec('DROP TABLE seeded')
    made[object] = d.prepare('SELECT COUNT(*) AS n FROM rec WHERE tenant_id = ? AND object = ?').get(tenant, object).n
  }
  d.exec('PRAGMA wal_checkpoint(TRUNCATE)')
  d.close()
  return made
}
