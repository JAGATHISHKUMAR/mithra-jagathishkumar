// Every industry template in a real browser. Chrome on 9334, app on 5176, API on 8788 with an EMPTY database
// started with MITHRA_SETUP_CODE=E2ESETUP1.
import { adminSession, connect, customerSession, sleep } from '../lib.mjs'
const OUT = process.argv[2] ?? '.'
const B = 'http://localhost:5176'
const API = 'http://localhost:8788/api/v1'
let admin = await adminSession('http://localhost:8788/api/v1')
const c = await connect(9334)
const { js, waitFor, shot, viewport, go, clickText, body, check, summary, logs, http } = c
const api = async (path, init = {}) => {
  const r = await fetch(API + path, { ...init, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin.token}` }, body: init.body ? JSON.stringify(init.body) : undefined })
  return r.status === 204 ? null : r.json()
}
const dialogClick = (text) => js(`(() => { const b = [...document.querySelectorAll('dialog[open] button')].find(b => b.textContent.trim().startsWith(${JSON.stringify(text)}) && !b.disabled); b?.click(); return !!b })()`)
const dialogType = (v) => js(`(() => { const el = [...document.querySelectorAll('dialog[open] textarea, dialog[open] input:not([type=checkbox])')].find(e => !e.value); if (!el) return false; const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event('input', { bubbles: true })); return true })()`)
const short = (s) => String(s ?? '').replace(/\s+/g, ' ').slice(0, 200)

await viewport(1440, 900)
await go(`${B}/signin`, 2000)
await waitFor(`location.origin === ${JSON.stringify(B)}`, 8000)
await js(`localStorage.clear(); sessionStorage.clear(); localStorage.setItem('mithra.session.v1', ${JSON.stringify(JSON.stringify(admin))})`)

// Templates page lists all seven, each with its field pattern.
await go(`${B}/studio/templates`, 3000)
const tpls = (await api('/templates')).templates
check('Seven templates, one per field pattern', tpls.length === 7 && new Set(tpls.map((t) => t.pattern)).size === 7, tpls.map((t) => t.pattern).join(', '))
for (const p of ['Visit and collect', 'Inspect and certify', 'Sell and merchandise', 'Install and maintain', 'Detail and sample', 'Patrol and respond', 'Deliver and track'])
  check(`Templates page shows “${p}”`, (await body()).includes(p))
await shot(OUT, 't01-templates')

// One industry per organisation: the demo organisation takes one; a second is refused.
{
  const first = await api('/templates/fmcg-distribution/install', { method: 'POST' })
  check('An organisation chooses its industry', !!first.changeset_id, short(JSON.stringify(first)))
  const second = await api('/templates/inspection-audit/install', { method: 'POST' })
  check('A second industry is refused (ONE_INDUSTRY) while the first waits', second.code === 'ONE_INDUSTRY' && /waiting to be published/.test(second.message), short(JSON.stringify(second)))
  await api(`/metadata/changesets/${first.changeset_id}`, { method: "DELETE" })
}

// Every industry in its own organisation, set up by MITHRA for that module: install, sample data, one action.
const wfObjects = { 'inspection-audit': 'mw__inspection', 'fmcg-distribution': 'mw__sales_order', 'field-service': 'mw__work_order', 'pharma-field-force': 'mw__sample_request', 'security-services': 'mw__incident', 'last-mile-delivery': 'mw__delivery', 'bfsi-field-collection': null }
const apps = { 'inspection-audit': 'mw__inspection_audit', 'fmcg-distribution': 'mw__fmcg_distribution', 'field-service': 'mw__field_service', 'pharma-field-force': 'mw__pharma_field_force', 'security-services': 'mw__security_services', 'last-mile-delivery': 'mw__last_mile' }
let n = 2, approvalsStarted = 0, blockedSeen = false, approvalAdmin = null
for (const tp of tpls) {
  admin = await customerSession(API, tp.id, tp.id.split('-')[0])
  await js(`localStorage.setItem('mithra.session.v1', ${JSON.stringify(JSON.stringify(admin))})`)
  const inst = await api(`/templates/${tp.id}/install`, { method: 'POST' })
  const ap = await api(`/metadata/changesets/${inst.changeset_id}/apply`, { method: 'POST', body: { plan_hash: inst.plan.plan_hash, acknowledge_warnings: inst.plan.warnings.map((w) => w.id) } })
  const s = await api(`/templates/${tp.id}/sample-data`, { method: 'POST' })
  check(`${tp.label}: installed in its own organisation with ${tp.counts.workflows} workflow, ${tp.counts.automations ?? 'its'} automations and ${s.created} sample records`, !!ap.snapshot_seq && s.created + s.reused === tp.sample_records && tp.counts.workflows >= 1, short(JSON.stringify(ap.code ? ap : s)))
  const other = tpls.find((x) => x.id !== tp.id)
  const refused = await api(`/templates/${other.id}/install`, { method: 'POST' })
  check(`${tp.label}: another module is not offered`, ['ONE_INDUSTRY', 'MODULE_NOT_IN_PLAN'].includes(refused.code), short(JSON.stringify(refused)))
  const sug = await api('/builder/suggestions')
  check(`${tp.label}: logic is suggested for this industry`, sug.industry?.id === tp.id && sug.suggestions.length >= 2 && sug.ai_ideas.length >= 2, short(JSON.stringify(sug).slice(0, 200)))
  const object = wfObjects[tp.id]
  if (!object) continue
  const recs = (await api(`/data/${object}?limit=50`)).records
  let pick = null
  for (const r of recs) {
    const wf = await api(`/data/${object}/${r.id}/workflow`)
    if (!blockedSeen && wf.transitions.some((t) => !t.available && t.reason)) {
      const t = wf.transitions.find((t) => !t.available && t.reason)
      await go(`${B}/o/${object}/${r.id}`, 2500)
      blockedSeen = await waitFor(`document.querySelector('main')?.innerText.includes(${JSON.stringify(t.reason.slice(0, 30))})`, 6000)
      check(`Unavailable action “${t.label}” says why on the page`, blockedSeen, t.reason)
    }
    const ok = wf.transitions.filter((t) => t.available && !t.comment_required && t.required_fields.every((f) => f.filled))
    const t = ok.find((t) => t.approval) ?? ok[0]
    if (t && (!pick || (t.approval && !pick.t.approval))) pick = { r, t, wf }
    if (pick?.t.approval) break
  }
  check(`${object}: a sample record has an action ready`, !!pick)
  if (!pick) continue
  const { r, t } = pick
  await go(`${B}/o/${object}/${r.id}`, 2500)
  const shown = await waitFor(`[...document.querySelectorAll('main button')].some(b => b.textContent.trim().startsWith(${JSON.stringify(t.label)}))`, 8000)
  check(`${object}: “${t.label}” offered on the record page`, shown, short(await body()))
  await clickText(t.label, 'main button')
  await sleep(500)
  await dialogClick(t.label)
  const wantState = t.approval ? t.approval.pending_state : t.to.value
  const expect = pick.wf.workflow.states.find((s) => s.value === wantState)?.label ?? wantState
  const moved = await waitFor(`!document.querySelector('dialog[open]') && document.querySelector('main')?.innerText.includes(${JSON.stringify(expect)})`, 8000)
  const after = await api(`/data/${object}/${r.id}/workflow`)
  check(`${object}: “${t.label}” moves the record to ${t.approval ? t.approval.pending_state + ' (approval)' : t.to.label}`, moved && after.state.value === wantState, short(await js(`document.querySelector('dialog[open]')?.innerText ?? document.querySelector('main')?.innerText`)))
  if (t.approval && moved) { approvalsStarted++; approvalAdmin = admin }
  await shot(OUT, `t${String(n++).padStart(2, '0')}-${object}`)

  if (apps[tp.id]) {
    await go(`${B}/apps/${apps[tp.id]}`, 2000)
    check(`App ${apps[tp.id]} opens`, await waitFor(`!document.body.innerText.includes('not found') && document.querySelectorAll('main a[href^="/o/"]').length >= 2`, 6000), short(await body()))
  }
}
check('Approvals started in at least four industries', approvalsStarted >= 4, String(approvalsStarted))

// An organisation's approvals inbox holds its request.
admin = approvalAdmin ?? admin
await js(`localStorage.setItem('mithra.session.v1', ${JSON.stringify(JSON.stringify(admin))})`)
await go(`${B}/approvals?box=all`, 3000)
const all = (await api('/approvals?box=all')).approvals ?? []
check('Approvals inbox holds the pending request', all.some((a) => a.status === 'pending'), String(all.length))
await shot(OUT, 't09-inbox')

await viewport(390, 844)
await go(`${B}/studio/templates`, 2500)
check('Templates page fits a phone', (await js(`document.documentElement.scrollWidth <= window.innerWidth + 1`)) === true)

console.log('\nconsole:', logs.filter((l) => !l.includes('GL Driver') && !l.includes('favicon')).slice(0, 15))
console.log('http>=400:', http.slice(0, 20))
summary()
process.exit(0)
