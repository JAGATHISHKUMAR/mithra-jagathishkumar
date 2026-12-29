// The website may only describe what the industry modules really contain, and its addresses must not take over app pages.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { TEMPLATES } from '../server/platform/templates.ts'
import { pageKind } from '../src/pageKind.ts'
import { USE_CASES } from '../src/website/content.ts'

test('every industry module has exactly one use case, and each use case a module', () => {
  assert.deepEqual(USE_CASES.map((u) => u.module).sort(), TEMPLATES.map((t) => t.id).sort())
  assert.equal(new Set(USE_CASES.map((u) => u.slug)).size, USE_CASES.length)
})

test('the steps shown for an industry are steps of its own workflow, in order', () => {
  for (const u of USE_CASES) {
    const flows = TEMPLATES.find((t) => t.id === u.module).components.filter((c) => c.type === 'workflow').map((w) => w.states.map((s) => s.label))
    const inOrder = (labels) => {
      let from = -1
      return u.flow.every((step) => (from = labels.indexOf(step, from + 1)) >= 0)
    }
    assert.ok(flows.some(inOrder), `${u.slug}: ${u.flow.join(' > ')} is not in ${JSON.stringify(flows)}`)
  }
})

test('every rupee limit and percentage named is in the module', () => {
  for (const u of USE_CASES) {
    const module = JSON.stringify(TEMPLATES.find((t) => t.id === u.module))
    const said = JSON.stringify([u.flowNote, u.rules]).match(/₹\d[\d,]*\d|\d+%/g) ?? []
    for (const n of said) assert.ok(module.includes(n), `${u.slug} says ${n}, the module does not`)
  }
})

test('website addresses open the website; everything else stays the app', () => {
  for (const p of ['/', '/welcome', '/use-cases', '/use-cases/', '/use-cases/field-service', '/signup']) assert.equal(pageKind(p).name, 'website', p)
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8')
  const routes = [...app.matchAll(/path="([^"*]+)"/g)].map((m) => '/' + m[1])
  assert.ok(routes.length > 50)
  for (const p of ['/signin', '/today', '/admin', '/console', '/manage', '/field', ...routes]) assert.equal(pageKind(p).name, 'app', p)
  assert.deepEqual(pageKind('/f/pf_abc-1'), { name: 'public-form', id: 'pf_abc-1' })
  assert.deepEqual(pageKind('/optout/a%20b'), { name: 'optout', token: 'a b' })
})
