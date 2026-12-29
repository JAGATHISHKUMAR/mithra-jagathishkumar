// QA 2: every route of the API (read from the live router, not from a list), under every role, with bad input.
//   A. who needs to sign in      B. who may do what      C. malformed input never produces a 500 or a leak
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { client, findings, login, operator, pool, routeTable, startServer } from './harness.mjs'

let s, c, routes
const tok = {}
let realId = 'x'

// Routes that are open on purpose (see routes.ts): sign-in, sign-up, public links, and other systems' keyed endpoints.
const PUBLIC = [/^\/api\/v1\/auth\/(status|operator-setup|login|google|signup|phone\/(start|verify))$/, /^\/api\/v1\/auth\/signup$/, /^\/api\/v1\/optout\/:token$/, /^\/api\/v1\/meetings\/ics\/:token$/, /^\/api\/v1\/public\/forms\/:id$/, /^\/api\/v1\/connect\/in/, /^\/api\/v1\/connect\/oauth\/callback/]
const isPublic = (path) => PUBLIC.some((re) => re.test(path))
// Only org admins (routes.ts adminOnly + requireRole('org_admin') on the org router).
const ADMIN_ONLY = [/^\/api\/v1\/(setup|connectors|connector-writebacks|templates|platform|account|automations|builder)(\/|$)/, /^\/api\/v1\/metadata\/(changesets|audit|components)(\/|$)/, /^\/api\/v1\/access(\/|$)/, /^\/api\/v1\/auth\/users(\/|$)/]
const ADMIN_EXCEPT = [/^\/api\/v1\/access\/me$/]
const isAdminOnly = (r) => ADMIN_ONLY.some((re) => re.test(r.path)) && !ADMIN_EXCEPT.some((re) => re.test(r.path)) && !(r.method === 'GET' && /^\/api\/v1\/auth\/users$/.test(r.path))

before(async () => {
  s = await startServer()
  c = client(s.api)
  routes = routeTable()
  tok.admin = (await login(c, 'mfi.admin')).token
  tok.manager = (await login(c, 'mfi.bm1')).token
  tok.hr = (await login(c, 'mfi.hr')).token
  tok.head = (await login(c, 'mfi.head')).token
  tok.officer = (await login(c, 'mfi.fo1')).token
  tok.other = (await login(c, 'fmcg.admin')).token
  tok.operator = await operator(c)
  const list = await c.get('/data/mw__borrower?limit=1', { token: tok.admin })
  realId = list.json?.records?.[0]?.id ?? realId
})
after(() => s.stop())

/** :param → a plausible value by name, else x. */
const PARAMS = () => ({ object: 'mw__borrower', id: realId, token: 'x', kind: 'places', step: 'team', userId: 'x', field: 'mw__name', module: 'microfinance' })
const fill = (path, value) => path.replace(/:(\w+)/g, (_m, n) => (typeof value === 'function' ? value(n) : value))

test('the route table is complete enough to trust', () => {
  assert.ok(routes.length > 200, `only ${routes.length} routes found`)
  for (const area of ['/auth/login', '/data/:object', '/people/claims', '/org/places', '/location/area', '/metadata/changesets', '/customers/:object/:id'])
    assert.ok(routes.some((r) => r.path.includes(area)), `no route for ${area}`)
})

test('A. every route that is not public refuses a request with no token or a bad token (401)', async () => {
  const f = findings()
  await pool(routes.filter((r) => !isPublic(r.path)), 8, async (r) => {
    for (const headers of [{}, { Authorization: 'Bearer not-a-real-token' }]) {
      const res = await c.call(r.method, fill(fill(r.path, 'x').replace('/api/v1', ''), 'x'), { headers, body: r.method === 'GET' ? undefined : {} })
      if (res.status !== 401) f.add(`${r.method} ${r.path} answered ${res.status} to a request with ${Object.keys(headers).length ? 'a bad token' : 'no token'}`, res.text.slice(0, 100))
    }
  })
  assert.equal(f.size, 0, `\n${f.report()}`)
})

test('B1. admin-only areas answer 403 to every other role', async () => {
  const f = findings()
  const targets = routes.filter(isAdminOnly)
  assert.ok(targets.length > 40, `${targets.length} admin-only routes`)
  await pool(targets, 8, async (r) => {
    for (const role of ['manager', 'hr', 'head', 'officer']) {
      const res = await c.call(r.method, fill(r.path, PARAMS).replace('/api/v1', ''), { token: tok[role], body: r.method === 'GET' ? undefined : {} })
      if (res.status !== 403) f.add(`${r.method} ${r.path} answered ${res.status} (not 403) to ${role}`, res.text.slice(0, 100))
    }
  })
  assert.equal(f.size, 0, `\n${f.report()}`)
})

test('B2. a MITHRA operator cannot open customer data, and a customer admin cannot open operator or finance tools', async () => {
  const f = findings()
  const customerAreas = routes.filter((r) => /^\/api\/v1\/(data|metadata|people|org|customers|location|meetings|library|nudges|work)\b/.test(r.path) && !isPublic(r.path))
  await pool(customerAreas, 8, async (r) => {
    const res = await c.call(r.method, fill(r.path, PARAMS).replace('/api/v1', ''), { token: tok.operator, body: r.method === 'GET' ? undefined : {} })
    if (res.status !== 403) f.add(`operator got ${res.status} on ${r.method} ${r.path}`, res.text.slice(0, 100))
  })
  const operatorAreas = routes.filter((r) => /^\/api\/v1\/(operator|finance)\b/.test(r.path))
  assert.ok(operatorAreas.length > 20)
  await pool(operatorAreas, 8, async (r) => {
    for (const role of ['admin', 'manager', 'officer']) {
      const res = await c.call(r.method, fill(r.path, PARAMS).replace('/api/v1', ''), { token: tok[role], body: r.method === 'GET' ? undefined : {} })
      if (res.status !== 403) f.add(`${role} got ${res.status} on ${r.method} ${r.path}`, res.text.slice(0, 100))
    }
  })
  assert.equal(f.size, 0, `\n${f.report()}`)
})

// ---------- C. input fuzz ----------
const JUNK_PARAM = ['x', '0', '-1', 'null', '%00', '..%2F..%2Fetc%2Fpasswd', "%27%3B%20DROP%20TABLE%20rec%3B--", '%F0%9F%98%80', '__proto__', 'constructor', 'a'.repeat(2500), '%E0%A4%A', '%2e%2e', 'mw__borrower%00']
const QUERIES = [
  '',
  '?limit=-1',
  '?limit=abc',
  '?limit=1e9',
  '?limit=99999999999999999999',
  '?offset=-5&limit=0',
  '?limit=1&limit=2',
  '?q=a&q=b',
  '?q[]=a',
  '?q[x]=a',
  '?sort=%3BDROP%20TABLE%20rec',
  '?sort=-%2Cx&order=sideways',
  '?where=' + encodeURIComponent("' OR 1=1 --"),
  '?where=' + encodeURIComponent('mw__name:'),
  '?from=not-a-date&to=also-not',
  '?day=2026-13-45',
  '?date=0000-00-00',
  '?lat=NaN&lng=Infinity',
  '?lat=999&lng=-999&radius=-1',
  '?object=__proto__',
  '?format=csv&q=%3Dcmd',
  '?q=%00',
  '?q=' + 'a'.repeat(4000),
  '?id=1&id=2&id=3',
  '?check=true&check=false',
  '?include=__proto__,constructor',
]
const huge = 'z'.repeat(70_000)
const SHOTGUN = (v) => Object.fromEntries(['name', 'title', 'username', 'password', 'current', 'reason', 'comment', 'note', 'id', 'object', 'status', 'amount', 'date', 'day', 'from', 'to', 'limit', 'offset', 'q', 'email', 'phone', 'role', 'lat', 'lng', 'radius', 'level', 'parent_id', 'place_id', 'vertical_id', 'manager_id', 'data', 'fields', 'items', 'ids', 'records', 'rows', 'settings', 'config', 'module', 'plan_id', 'url', 'key', 'secret', 'type', 'kind', 'value', 'values', 'decision', 'points', 'steps', 'rules', 'expression', 'filter', 'where', 'sort'].map((k) => [k, v]))
const BODIES = [
  ['none', { noBody: true }],
  ['empty-object', { raw: '{}' }],
  ['array', { raw: '[]' }],
  ['array-of-junk', { raw: '[1,"a",null,{"a":[]}]' }],
  ['string', { raw: '"just a string"' }],
  ['number', { raw: '12345' }],
  ['text/plain', { raw: 'hello', contentType: 'text/plain' }],
  ['form', { raw: 'a=1&b=2', contentType: 'application/x-www-form-urlencoded' }],
  ['proto', { raw: '{"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}}}' }],
  ['numbers', { raw: JSON.stringify(SHOTGUN(123)) }],
  ['negative', { raw: JSON.stringify(SHOTGUN(-1)) }],
  ['float-edge', { raw: JSON.stringify(SHOTGUN(1.7976931348623157e308)) }],
  ['strings', { raw: JSON.stringify(SHOTGUN('QA fuzz')) }],
  ['arrays', { raw: JSON.stringify(SHOTGUN([1, 'a', null])) }],
  ['objects', { raw: JSON.stringify(SHOTGUN({ a: { b: [] } })) }],
  ['nulls', { raw: JSON.stringify(SHOTGUN(null)) }],
  ['booleans', { raw: JSON.stringify(SHOTGUN(true)) }],
  ['control-chars', { raw: JSON.stringify(SHOTGUN('a\u0000b\u202e\ud83d\ude00\u2028\r\n\t')) }],
  ['sql-ish', { raw: JSON.stringify(SHOTGUN("'; DROP TABLE rec; --")) }],
  ['html-ish', { raw: JSON.stringify(SHOTGUN('<script>alert(1)</script><img src=x onerror=alert(1)>')) }],
  ['long-string', { raw: JSON.stringify(SHOTGUN(huge.slice(0, 2000))) }],
  ['dates-nonsense', { raw: JSON.stringify(SHOTGUN('2026-02-31T25:61:61Z')) }],
  ['ids-real', { raw: JSON.stringify({ ...SHOTGUN('QA fuzz'), id: 'IDPLACEHOLDER', object: 'mw__borrower' }) }],
]

const SKIP_FUZZ = (r) => r.path === '/api/v1/auth/logout' // would end the session the fuzzer is using

const SENSITIVE = /\bat [\w.<>$]+ \(|node_modules|[A-Z]:\\|\/server\/platform|\.ts:\d+|SQLITE_|node:sqlite|Error: /

test('C. malformed input to every route never gives a 500, a hang, a stack trace, or a crash', { timeout: 900_000 }, async () => {
  const f = findings()
  const slow = findings()
  let sent = 0
  const uniq = routes.filter((r) => !SKIP_FUZZ(r))
  const roles = ['admin', 'officer', 'operator']
  const one = async (r, role, path, init, label) => {
    const res = await c.call(r.method, path, { token: tok[role], timeout: 30_000, ...init }).catch((e) => ({ status: 0, text: String(e), ms: 0 }))
    sent++
    // A 5xx with its own code is deliberate ("online payment is not set up on this server"); only the generic one is a crash.
    if (res.status === 0 || (res.status >= 500 && (!res.json?.code || res.json.code === 'server_error'))) f.add(`${r.method} ${r.path} → ${res.status || 'no answer'}`, `${role} ${label}: ${String(res.text).slice(0, 90)}`)
    else if (res.status === 401 && role === 'admin' && !isPublic(r.path)) f.add(`session lost on ${r.method} ${r.path}`, label)
    else if (!res.json && res.status !== 204 && res.status !== 302 && !/pdf|csv|calendar|octet|image|html|text|xml/.test(res.headers.get('content-type') ?? '') && res.text)
      f.add(`${r.method} ${r.path} answered non-JSON (${res.headers.get('content-type')})`, `${role} ${label} ${res.status}`)
    else if (res.json && res.status >= 400 && typeof res.json.code !== 'string') f.add(`${r.method} ${r.path} error without a code`, `${role} ${label} ${res.status} ${res.text.slice(0, 80)}`)
    if (res.status < 500 && SENSITIVE.test(res.text) && !/mock|template|SQLITE_|expected/i.test(res.text.slice(0, 0))) f.add(`${r.method} ${r.path} leaks internals`, `${role} ${label} ${res.text.slice(0, 120)}`)
    if (res.ms > 4000) slow.add(`${r.method} ${r.path} took ${(res.ms / 1000).toFixed(1)}s`, `${role} ${label}`)
  }
  await pool(uniq, 6, async (r) => {
    const base = fill(r.path, PARAMS).replace('/api/v1', '')
    for (const role of roles) {
      if (r.method === 'GET' || r.method === 'DELETE') {
        for (const q of QUERIES) await one(r, role, base + q, {}, `query ${q.slice(0, 40)}`)
      } else {
        for (const [name, b] of BODIES) {
          const init = b.noBody ? {} : { raw: b.raw.replace('IDPLACEHOLDER', realId), contentType: b.contentType }
          await one(r, role, base, init, `body ${name}`)
        }
      }
      // Every route again with hostile path parameters (only if it has any).
      if (r.path.includes(':')) for (const v of JUNK_PARAM) await one(r, role, fill(r.path, v).replace('/api/v1', ''), r.method === 'GET' || r.method === 'DELETE' ? {} : { raw: '{}' }, `param ${v.slice(0, 30)}`)
    }
  })
  assert.ok(s.alive(), 'the server died during the fuzz run')
  const errs = [...s.log().matchAll(/^((?:[A-Za-z]*Error)[^\n]{0,160})/gm)].map((m) => m[1])
  const distinct = new Map()
  for (const e of errs) distinct.set(e.slice(0, 110), (distinct.get(e.slice(0, 110)) ?? 0) + 1)
  console.log(`  fuzz: ${sent} requests over ${uniq.length} routes; server errors logged: ${errs.length} (${distinct.size} distinct)`)
  for (const [e, n] of [...distinct].slice(0, 12)) console.log(`    log ×${n}: ${e}`)
  assert.equal(f.size, 0, `\n${f.report()}`)
  assert.equal(slow.size, 0, `slow answers:\n${slow.report()}`)
})
