// `npm run qa`: the QA stress suites against private servers (never your own API on 8787 or your database).
//
//   npm run qa                    every suite
//   npm run qa -- claims workday  only these (file names in tests/qa, without .test.mjs)
//   npm run qa -- --list          list them
//
// Each suite starts its own API on a free port with a copy of a seeded fixture (two demo organisations), in a
// temporary folder that is deleted afterwards. The fixture is built once per code version.
import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { fixtureDb } from './harness.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '../..')
const all = readdirSync(HERE).filter((f) => f.endsWith('.test.mjs')).map((f) => f.slice(0, -'.test.mjs'.length)).sort()
const args = process.argv.slice(2)
if (args.includes('--list')) {
  console.log(all.join('\n'))
  process.exit(0)
}
const asked = args.filter((a) => !a.startsWith('--'))
const unknown = asked.filter((a) => !all.includes(a))
if (unknown.length) {
  console.error(`No such suite: ${unknown.join(', ')}. Run with --list to see them.`)
  process.exit(2)
}
const suites = asked.length ? asked : all

console.log('Preparing the fixture (once per code version)…')
fixtureDb()

let failed = 0
const rows = []
for (const suite of suites) {
  const t0 = Date.now()
  const r = spawnSync(process.execPath, ['--test', '--test-concurrency=1', join(HERE, `${suite}.test.mjs`)], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 15 * 60_000, stdio: ['ignore', 'pipe', 'pipe'] })
  const out = `${r.stdout}\n${r.stderr}`
  const n = (k) => Number(new RegExp(`^ℹ ${k} (\\d+)`, 'm').exec(out)?.[1] ?? 0)
  const row = { suite, pass: n('pass'), fail: n('fail'), seconds: Math.round((Date.now() - t0) / 1000), ok: r.status === 0 }
  rows.push(row)
  if (!row.ok) {
    failed++
    console.log(`\n===== ${suite}: FAILED\n${out.split('\n').filter((l) => /^✖|AssertionError|→|•|\s{4,}\S/.test(l) && !/^\s+at /.test(l)).slice(0, 60).join('\n')}`)
  }
}
console.log('\n===== QA summary')
for (const r of rows) console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${r.suite.padEnd(14)} ${String(r.pass).padStart(3)} passed, ${r.fail} failed  ${r.seconds}s`)
console.log(`\n${rows.length - failed} of ${rows.length} suites passed.`)
process.exit(failed ? 1 : 0)
