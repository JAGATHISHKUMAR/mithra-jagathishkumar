// Automations end to end in a real browser (Chrome on 9334, preview on 5176, fresh API on 8788).
import { adminSession, connect, sleep } from '../lib.mjs'
const OUT = process.argv[2] ?? '.'
const B = 'http://localhost:5176'
const API = 'http://localhost:8788/api/v1'
const c = await connect(9334)
const { js, waitFor, shot, viewport, go, clickText, body, check, summary, logs, http } = c

const setVal = (sel, v) => js(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false
  const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); return true })()`)
const byLabel = (label, v, scope = 'dialog[open]') => js(`(() => { const root = document.querySelector(${JSON.stringify(scope)}) ?? document; const l = [...root.querySelectorAll('label')].find(l => l.textContent.trim() === ${JSON.stringify(label)}); if (!l) return 'nolabel'; const el = document.getElementById(l.htmlFor); if (!el) return 'noel'
  const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); return true })()`)
const dialogClick = (text) => clickText(text, 'dialog[open] button')

const session = await adminSession(API)
const tok = session.token
const api = async (path, init = {}) => {
  const r = await fetch(API + path, { ...init, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}` }, body: init.body ? JSON.stringify(init.body) : undefined })
  const j = r.status === 204 ? null : await r.json()
  if (!r.ok) throw new Error(`${path} ${r.status} ${JSON.stringify(j)}`)
  return j
}
const publishDefs = async (title, defs) => {
  const { changeset_id } = await api('/metadata/changesets', { method: 'POST', body: { title } })
  for (const d of defs) await api(`/metadata/changesets/${changeset_id}/components`, { method: 'PUT', body: { definition: d } })
  const plan = await api(`/metadata/changesets/${changeset_id}/plan`, { method: 'POST' })
  if (plan.status === 'invalid') throw new Error(JSON.stringify(plan.errors))
  return api(`/metadata/changesets/${changeset_id}/apply`, { method: 'POST', body: { plan_hash: plan.plan_hash, acknowledge_warnings: plan.warnings.map((w) => w.id) } })
}

// The BFSI module with its synthetic sample data.
const inst = await api('/templates/bfsi-field-collection/install', { method: 'POST' })
await api(`/metadata/changesets/${inst.changeset_id}/apply`, { method: 'POST', body: { plan_hash: inst.plan.plan_hash, acknowledge_warnings: inst.plan.warnings.map((w) => w.id) } })
await api('/templates/bfsi-field-collection/sample-data', { method: 'POST' })
const pending = (await api('/data/mw__field_task?where=mw__status:Pending&limit=50')).records
const [t1, t2, t3, t4] = pending

await viewport(1440, 900)
await go(`${B}/manifest.webmanifest`, 300)
await js(`localStorage.clear(); sessionStorage.clear(); localStorage.setItem('mithra.session.v1', ${JSON.stringify(JSON.stringify(session))})`)

// 1. Admin menu and an empty overview.
await go(`${B}/studio/automations`, 2500)
logs.length = 0
check('Admin menu has Automation activity', (await js(`[...document.querySelectorAll('aside nav a')].map(a => a.textContent.trim())`)).includes('Automation activity'))
check('The module’s ready-made automations are listed', await waitFor(`document.body.innerText.includes('Promise to pay: plan the follow-up') && document.body.innerText.includes('Waiver approved: record the decision')`, 6000))

// 2. Create one in the Studio editor.
await go(`${B}/studio/objects/mw__field_task?tab=automations`, 2500)
check('Object page has an Automations tab', await waitFor(`document.body.innerText.includes('No automations.')`, 6000))
await clickText('New automation')
await sleep(400)
await dialogClick('Save automation')
check('Empty editor explains what is missing', await waitFor(`document.querySelector('dialog[open]')?.innerText.includes('Name the automation.') && document.querySelector('dialog[open]')?.innerText.includes('Choose at least one field to set.')`, 3000))
await byLabel('Name', 'Follow up rescheduled visits')
await dialogClick('Formula')
await sleep(200)
await byLabel('Condition', "ISCHANGED(mw__status) AND mw__status = 'Rescheduled'")
check('Condition is checked as you type', await waitFor(`document.querySelector('dialog[open]')?.innerText.includes('Valid · uses Status')`, 3000))
await clickText('Set a field', 'dialog[open] button')
await sleep(200)
await setVal('dialog[open] select[id$="-v0-f0"]', 'mw__notes')
await sleep(150)
await setVal('dialog[open] [id$="-v0-x0"]', 'Follow-up created')
await clickText('Add a step', 'dialog[open] button')
await sleep(200)
await setVal('dialog[open] [id$="-n1"]', '{mw__title} was rescheduled')
await shot(OUT, 'au01-editor')
await dialogClick('Save automation')
check('Automation staged', await waitFor(`!document.querySelector('dialog[open]') && document.body.innerText.includes('Follow up rescheduled visits') && document.body.innerText.includes('update the record, then add a note')`, 5000), (await body()).slice(0, 200))

// 3. The plan dry-runs it on the stored records; publish.
await clickText('Review & publish')
check('Plan includes a dry run on stored records', await waitFor(`document.body.innerText.includes('What will change') && document.body.innerText.includes('Dry run on the')`, 8000), (await body()).match(/Dry run[^\n]*/)?.[0])
check('Plan warns it can restart itself only once per record', (await body()).includes('It will not start itself again on the same record'))
await shot(OUT, 'au02-plan')
await sleep(500)
await js(`document.querySelectorAll('input[type=checkbox]').forEach(c => !c.checked && c.click())`)
await clickText('Publish', 'main button')
check('Published', await waitFor(`document.body.innerText.includes('as version')`, 8000))

// 4. A change starts it: the record shows what it did, under its name.
await api(`/data/mw__field_task/${t1.id}`, { method: 'PATCH', body: { mw__status: 'Rescheduled' } })
await go(`${B}/o/mw__field_task/${t1.id}`, 2500)
check('The automation set the field', await waitFor(`document.querySelector('main')?.innerText.includes('Follow-up created')`, 6000))
check('History shows its note under its name', await waitFor(`document.body.innerText.includes('was rescheduled') && document.body.innerText.includes('Automation: Follow up rescheduled visits')`, 6000))
await shot(OUT, 'au03-record')

// 5. A button on the record, published through the Metadata API.
await publishDefs('Escalate button', [{ type: 'automation', object: 'mw__field_task', api_name: 'c__escalate', label: 'Escalate to branch', trigger: { kind: 'manual', button_label: 'Escalate', roles: ['org_admin', 'branch_manager'] }, actions: [{ type: 'add_note', text: 'Escalated: {mw__title}' }] }])
await go(`${B}/o/mw__field_task/${t2.id}`, 2500)
check('Record shows the automation button', await waitFor(`[...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'Escalate')`, 6000))
await clickText('Escalate')
check('Pressing it runs it at once', await waitFor(`document.body.innerText.includes('Escalate: done.')`, 6000))
check('…and its note appears in history', await waitFor(`document.body.innerText.includes('Escalated: ')`, 6000))
await shot(OUT, 'au04-button')

// 6. Overview: counts, budget, kill switch with a reason.
await go(`${B}/studio/automations`, 2500)
check('Overview lists both automations', await waitFor(`document.body.innerText.includes('Follow up rescheduled visits') && document.body.innerText.includes('Escalate to branch')`, 6000))
check('Shows today’s runs and budget', (await body()).includes('Ran today') && (await body()).includes('Today’s budget') && (await body()).includes('runs used') && (await js(`[...document.querySelectorAll('main [title]')].some(e => e.title.includes('Chains of automations stop after 5 steps'))`)))
await shot(OUT, 'au05-overview')
await js(`(() => { const card = [...document.querySelectorAll('li')].find(li => li.innerText.includes('Follow up rescheduled visits')); [...card.querySelectorAll('button')].find(b => b.textContent.includes('Switch off')).click() })()`)
await sleep(400)
await dialogClick('Switch off')
check('Switching off needs a reason', await waitFor(`document.querySelector('dialog[open]')?.innerText.includes('Say why')`, 3000))
await byLabel('Why', 'Pausing during the audit')
await dialogClick('Switch off')
check('Switched off at once, with who and why', await waitFor(`document.body.innerText.includes('Switched off by') && document.body.innerText.includes('Pausing during the audit')`, 6000))
await shot(OUT, 'au06-off')
await api(`/data/mw__field_task/${t3.id}`, { method: 'PATCH', body: { mw__status: 'Rescheduled' } })
const t3now = (await api(`/data/mw__field_task/${t3.id}`)).record
check('Nothing runs while it is off', t3now.data.mw__notes !== 'Follow-up created', t3now.data.mw__notes)
await js(`(() => { const card = [...document.querySelectorAll('li')].find(li => li.innerText.includes('Follow up rescheduled visits')); [...card.querySelectorAll('button')].find(b => b.textContent.includes('Switch on')).click() })()`)
check('Switched on again', await waitFor(`document.body.innerText.includes('Follow up rescheduled visits is on.')`, 6000))

// 7. A failing automation lands in "Needs attention"; after a fix it is replayed with its original event.
const boom = (type) => ({ type: 'automation', object: 'mw__field_task', api_name: 'c__check_task', label: 'Create a check task', on_error: 'stop', trigger: { kind: 'record_updated' }, condition: "ISCHANGED(mw__notes) AND mw__notes = 'check'",
  actions: [{ type: 'update_record', values: { mw__due_time: { value: '09:00' } } }, { type: 'create_record', object: 'mw__field_task', values: { mw__title: { value: 'Check' }, mw__type: { value: type }, mw__officer: { wel: 'mw__officer' }, mw__borrower: { wel: 'mw__borrower' }, mw__group: { wel: 'mw__group' }, mw__due_date: { wel: 'TODAY()' } } }] })
await publishDefs('Check task (broken)', [boom('Inspection')])
await api(`/data/mw__field_task/${t4.id}`, { method: 'PATCH', body: { mw__notes: 'check' } })
await go(`${B}/studio/automations/runs?status=attention`, 2500)
check('Failed run needs attention', await waitFor(`document.body.innerText.includes('Create a check task') && document.body.innerText.includes('Failed')`, 6000))
await js(`document.querySelector('main details summary')?.click()`)
check('Run shows each step: the first undone, the second failed with why', await waitFor(`document.body.innerText.includes('Undone') && /Failed · .+/.test(document.body.innerText)`, 4000))
check('Fail-all really undid the first step', (await api(`/data/mw__field_task/${t4.id}`)).record.data.mw__due_time !== '09:00')
await shot(OUT, 'au07-failed')
await publishDefs('Check task (fixed)', [boom('Verification')])
await clickText('Replay with the original event')
check('Replay after the fix runs it', await waitFor(`document.body.innerText.includes('replayed and ran')`, 6000))
check('Nothing left to review', await waitFor(`document.body.innerText.includes('Nothing needs attention')`, 6000))
check('Replay made the change', (await api(`/data/mw__field_task/${t4.id}`)).record.data.mw__due_time === '09:00')
await go(`${B}/studio/automations/runs`, 2500)
check('Run log lists runs of every kind', await waitFor(`document.body.innerText.includes('Ran') && document.body.innerText.includes('Skipped')`, 6000))
await shot(OUT, 'au08-runlog')
await go(`${B}/studio/audit`, 2500)
check('Audit log records the switch and the replay', await waitFor(`document.body.innerText.includes('Switched an automation off') && document.body.innerText.includes('Replayed an automation run')`, 6000))

// 8. Phone width.
await viewport(390, 844, true)
await go(`${B}/studio/automations`, 2500)
check('Overview fits a phone', await waitFor(`document.body.innerText.includes('Follow up rescheduled visits')`, 6000) && (await js('document.documentElement.scrollWidth <= window.innerWidth + 1')))
await shot(OUT, 'au09-mobile')
await viewport(1440, 900)

check('No console errors', logs.filter((l) => !l.includes('favicon')).length === 0, logs.join(' | '))
const bad = http.filter((h) => !h.includes('/auth/me'))
check('No failed requests', bad.length === 0, bad.join(' | '))
summary()
process.exit(0)
