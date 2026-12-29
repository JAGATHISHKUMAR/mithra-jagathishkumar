// Checklist scoring, notifications + inbox, reports + dashboard, review-before-publish and change freeze, storage, end to end.
import { connect, customerSession, sleep } from '../lib.mjs'
const OUT = process.argv[2] ?? '.'
const B = 'http://localhost:5176'
const API = 'http://localhost:8788/api/v1'
const c = await connect(9334)
const { js, waitFor, shot, viewport, go, clickText, body, check, summary, logs, http } = c
const short = (s) => String(s ?? '').replace(/\s+/g, ' ').slice(0, 260)
const admin = await customerSession(API, 'field-service', 'gaps')
const call = async (path, init = {}, who = admin) => {
  const r = await fetch(API + path, { method: init.method ?? (init.body ? 'POST' : 'GET'), headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${who.token}` }, body: init.body ? JSON.stringify(init.body) : undefined })
  return r.status === 204 ? {} : r.json()
}
const api = (path, init) => call(path, init)
const byLabel = (label, v) => js(`(() => { const l = [...document.querySelectorAll('dialog[open] label, main label')].find(l => l.textContent.trim() === ${JSON.stringify(label)} || l.firstChild?.textContent?.trim() === ${JSON.stringify(label)} || l.textContent.trim().startsWith(${JSON.stringify(label + ' ')})); const el = l && (document.getElementById(l.htmlFor) ?? l.querySelector('input,select,textarea')); if (!el) return false
  const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return true })()`)
const tick = (text, on = true) => js(`(() => { const l = [...document.querySelectorAll('dialog[open] label, main label')].find(l => l.textContent.includes(${JSON.stringify(text)})); const i = l && (document.getElementById(l.htmlFor) ?? l.querySelector('input')); if (!i) return false; if (i.checked !== ${on}) i.click(); return true })()`)
const dlg = () => js(`document.querySelector('dialog[open]')?.innerText ?? ''`)
const signIn = async (who) => {
  await js(`localStorage.setItem('mithra.session.v1', ${JSON.stringify(JSON.stringify(who))}); localStorage.removeItem('mithra.studio.changeset')`)
}
const publishVia = async (title, defs) => {
  const cs = await api('/metadata/changesets', { body: { title } })
  for (const d of defs) await api(`/metadata/changesets/${cs.changeset_id}/components`, { method: 'PUT', body: { definition: d } })
  const plan = await api(`/metadata/changesets/${cs.changeset_id}/plan`, { method: 'POST' })
  const ap = await api(`/metadata/changesets/${cs.changeset_id}/apply`, { body: { plan_hash: plan.plan_hash, acknowledge_warnings: plan.warnings.map((w) => w.id) } })
  return { id: cs.changeset_id, plan, ap }
}

await viewport(1440, 900)
await go(`${B}/admin`, 800)
await js(`localStorage.clear(); sessionStorage.clear()`)
await signIn(admin)
http.length = 0
logs.length = 0
const inst = await api('/templates/field-service/install', { method: 'POST' })
const ap0 = await api(`/metadata/changesets/${inst.changeset_id}/apply`, { body: { plan_hash: inst.plan.plan_hash, acknowledge_warnings: inst.plan.warnings.map((w) => w.id) } })
check('Field service installed', !!ap0.snapshot_seq, short(JSON.stringify(ap0)))

const o = 'c__site_audit'
const f = (api_name, label, datatype, extra = {}) => ({ type: 'field', object: o, api_name, label, datatype, required: false, unique: false, constraints: {}, pii_class: 'none', hot: false, ...extra })
const base = await publishVia('Site audits', [
  { type: 'object', api_name: o, label: 'Site audit', plural_label: 'Site audits', key_prefix: 'AUD', name_field: 'c__name', behaviors: { location_aware: false, trackable_history: true } },
  f('c__name', 'Site', 'text', { required: true }),
  f('c__harness', 'Harness worn', 'checkbox'),
  f('c__fenced', 'Area fenced', 'checkbox'),
])
check('Audit object published', !!base.ap.snapshot_seq, short(JSON.stringify(base.ap)))
await go(`${B}/admin`, 1200)

// 1. Checklist scoring in the field editor.
await go(`${B}/studio/objects/${o}?tab=fields`, 2500)
await waitFor(`!!document.querySelector('main button[aria-label="Edit Harness worn"]')`, 8000)
await js(`document.querySelector('main button[aria-label="Edit Harness worn"]').click()`)
await waitFor(`document.querySelector('dialog[open]')?.innerText.includes('Scored question')`, 4000)
await tick('Scored question')
await sleep(150)
await byLabel('Weight (1–100)', '3')
await tick('Critical')
await shot(OUT, 'g01-scored-question')
await clickText('Save field', 'dialog[open] button')
await sleep(900)
await js(`document.querySelector('main button[aria-label="Edit Area fenced"]').click()`)
await waitFor(`document.querySelector('dialog[open]')?.innerText.includes('Scored question')`, 4000)
await tick('Scored question')
await clickText('Save field', 'dialog[open] button')
await sleep(900)
await clickText('New field')
await waitFor(`!!document.querySelector('dialog[open]')`, 4000)
await byLabel('Label', 'Safety score')
await byLabel('Type', 'score')
await sleep(200)
check('Score fields offer a percent or pass/fail', /It shows/.test(await dlg()) && !/Pass mark/.test(await dlg()), short(await dlg()))
await clickText('Save field', 'dialog[open] button')
await sleep(900)
await clickText('New field')
await waitFor(`!!document.querySelector('dialog[open]')`, 4000)
await byLabel('Label', 'Result')
await byLabel('Type', 'score')
await sleep(200)
await byLabel('It shows', 'result')
await sleep(150)
check('A pass/fail score has a pass mark', /Pass mark/.test(await dlg()))
await byLabel('Pass mark (%)', '75')
await clickText('Save field', 'dialog[open] button')
await sleep(900)
check('Fields list shows the scoring', await waitFor(`/scored/i.test(document.querySelector('main').innerText) && document.querySelector('main').innerText.includes('critical')`, 5000), short(await body()))

// 2. A notification, made in its tab.
await go(`${B}/studio/objects/${o}?tab=notifications`, 2500)
await waitFor(`[...document.querySelectorAll('main button')].some(b => b.textContent.includes('New notification'))`, 8000)
await clickText('New notification')
await waitFor(`!!document.querySelector('dialog[open]')`, 4000)
await byLabel('Name', 'Audit failed')
await byLabel('Urgency', 'urgent')
await byLabel('Title', 'Audit failed at {c__name}')
await byLabel('Message', 'Score {c__safety_score}. Open {id} to see why.')
await tick('Whoever created it')
check('Notification preview fills in example values', /Preview/.test(await dlg()), short(await dlg()))
await shot(OUT, 'g02-notification')
await clickText('Save notification', 'dialog[open] button')
check('Notification staged', await waitFor(`!document.querySelector('dialog[open]') && document.querySelector('main').innerText.includes('Audit failed')`, 6000), short(await dlg()))

// 3. A report, made and previewed in its tab.
await go(`${B}/studio/objects/${o}?tab=reports`, 2500)
await waitFor(`[...document.querySelectorAll('main button')].some(b => b.textContent.includes('New report'))`, 8000)
await clickText('New report')
await waitFor(`!!document.querySelector('dialog[open]')`, 4000)
await byLabel('Name', 'Audits by harness')
await byLabel('Grouped by (optional)', 'c__harness')
await sleep(200)
await clickText('Preview', 'dialog[open] button')
check('Report preview runs before publishing', await waitFor(`/No records|Nothing to show|0/.test(document.querySelector('dialog[open]')?.innerText ?? '')`, 6000), short(await dlg()))
await shot(OUT, 'g03-report')
await clickText('Save report', 'dialog[open] button')
check('Report staged', await waitFor(`!document.querySelector('dialog[open]') && document.querySelector('main').innerText.includes('Audits by harness')`, 6000), short(await dlg()))

// 4. An automation that sends it (staged through the API into the same draft), then publish from the changeset page.
const draftId = await js(`localStorage.getItem('mithra.studio.changeset')`)
const staged = await api(`/metadata/changesets/${draftId}/components`, { method: 'PUT', body: { definition: { type: 'automation', object: o, api_name: 'c__tell_failed', label: 'Tell about failed audits', trigger: { kind: 'record_created' }, condition: "c__result = 'fail'", actions: [{ type: 'notify', notification: 'c__audit_failed' }], on_error: 'stop', recursive_allowed: false } } })
check('Automation with a notify step staged', staged.staged === `${o}.c__tell_failed`, short(JSON.stringify(staged)))
await go(`${B}/studio/changesets/${draftId}`, 3000)
await waitFor(`document.body.innerText.includes('Review')`, 8000)
check('Changeset page shows an optional review', (await body()).includes('Optional: ask another admin'), short(await body()))
const pubOn = await waitFor(`(() => { const b = [...document.querySelectorAll('main button')].find(b => b.textContent.trim() === 'Publish'); return b && !b.disabled })()`, 8000)
if (!pubOn) for (const w of (await api(`/metadata/changesets/${draftId}/plan`, { method: 'POST' })).warnings ?? []) console.log('  warning', w.code)
await js(`document.querySelectorAll('main input[type=checkbox]').forEach(i => { if (!i.checked && !i.disabled) i.click() })`)
await sleep(300)
await clickText('Publish', 'main button')
check('Scoring, notification, report and automation published', await waitFor(`document.body.innerText.includes('Published')`, 10000), short(await body()))
await go(`${B}/admin`, 1500)

// 5. Fill it in: the score works itself out (fenced 10 of 13 points); a failed critical question fails the result anyway.
await go(`${B}/o/${o}/new`, 3000)
await waitFor(`!!document.querySelector('main form')`, 8000)
await byLabel('Site', 'Tower 9')
await tick('Area fenced')
check('Score worked out as you answer', await waitFor(`[...document.querySelectorAll('main output')].some(x => x.textContent.includes('76.9'))`, 4000), short(await js(`[...document.querySelectorAll('main output')].map(o => o.textContent).join('|')`)))
await shot(OUT, 'g04-scoring-form')
await clickText('Create site audit')
check('Audit created', await waitFor(`/^\\/o\\/${o}\\/AUD-/.test(location.pathname)`, 10000), await js('location.pathname'))
const rid = (await js('location.pathname')).split('/').pop()
const rec = (await api(`/data/${o}/${rid}`)).record
check('Server scored it: 76.9%, failed on the critical question', rec?.data.c__safety_score === 76.9 && rec.data.c__result === 'fail', short(JSON.stringify(rec?.data)))
check('Detail shows a Fail pill', await waitFor(`document.querySelector('main').innerText.includes('Fail')`, 6000), short(await body()))
const passing = await api(`/data/${o}`, { body: { c__name: 'Tower 10', c__harness: true, c__fenced: true } })
check('A full pass scores 100 and passes', passing.record?.data.c__safety_score === 100 && passing.record.data.c__result === 'pass', short(JSON.stringify(passing)))

// 6. The inbox.
await go(`${B}/team`, 3000)
check('The bell shows one unread urgent message', await waitFor(`!!document.querySelector('a[aria-label="Inbox, 1 unread, 1 urgent"]')`, 8000), short(await js(`[...document.querySelectorAll('a[href="/inbox"]')].map(a => a.getAttribute('aria-label')).join('|')`)))
await go(`${B}/inbox`, 2500)
check('Inbox lists the message, filled in', await waitFor(`document.querySelector('main').innerText.includes('Audit failed at Tower 9') && document.querySelector('main').innerText.includes('Score 76.9%') && document.querySelector('main').innerText.includes('Urgent')`, 8000), short(await body()))
await shot(OUT, 'g05-inbox')
await clickText('Audit failed at Tower 9', 'main a')
check('A message opens its record', await waitFor(`location.pathname === '/o/${o}/${rid}'`, 6000), await js('location.pathname'))
check('Opening it marks it read', await waitFor(`!!document.querySelector('a[aria-label="Inbox, nothing unread"]')`, 6000), short(await js(`[...document.querySelectorAll('a[href="/inbox"]')].map(a => a.getAttribute('aria-label')).join('|')`)))
const runs = await api(`/automations/runs?automation=${o}.c__tell_failed`)
check('The run says who it reached', (runs.runs ?? []).some((r) => /^Sent "Audit failed" to 1 of 1 person/.test(r.steps?.[0]?.detail ?? '')), short(JSON.stringify(runs.runs?.map((r) => r.steps))))

// 7. The reports dashboard.
await go(`${B}/reports`, 3000)
check('Reports dashboard shows the report', await waitFor(`!!document.querySelector('main [role=region][aria-label="Audits by harness"]') && /Yes/.test(document.querySelector('main [role=region]').innerText) && [...document.querySelectorAll('main [role=region] *')].some(e => !e.childElementCount && e.textContent.trim() === 'No') && !/Blank/.test(document.querySelector('main [role=region]').innerText)`, 10000), short(await js(`document.querySelector('main [role=region]')?.innerText`)))
await js(`(() => { const s = document.querySelector('main select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, '7'); s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
check('The date range applies', await waitFor(`location.search === '?range=7' && /Created from \\d{4}-/.test(document.querySelector('main').innerText)`, 8000), short(await body()))
await shot(OUT, 'g06-reports')

// 8. Review before publish.
const second = await call('/auth/users', { body: { username: 'gaps-admin2', name: 'Second Admin', role: 'org_admin', password: 'tenant-pass-2' } })
check('A second admin exists', !!second.user, short(JSON.stringify(second)))
const admin2 = await (await fetch(API + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'gaps-admin2', password: 'tenant-pass-2' }) })).json()
await go(`${B}/studio/changesets`, 2500)
await waitFor(`document.body.innerText.includes('Publishing rules')`, 8000)
await clickText('Change', 'main button')
await tick('Require a review by another admin')
await clickText('Save rules', 'main button')
check('Review rule saved', await waitFor(`document.body.innerText.includes('Another admin must approve changes')`, 6000), short(await body()))
const cs2 = await api('/metadata/changesets', { body: { title: 'Rename site' } })
const csId = cs2.changeset_id
await api(`/metadata/changesets/${csId}/components`, { method: 'PUT', body: { definition: f('c__name', 'Site name', 'text', { required: true }) } })
await go(`${B}/studio/changesets/${csId}`, 3000)
check('Publish is held for a review, and says why', await waitFor(`(() => { const b = [...document.querySelectorAll('main button')].find(b => b.textContent.trim() === 'Publish'); return b?.disabled && document.body.innerText.includes('asks for another admin to review') })()`, 8000), short(await body()))
await byLabel('Note or comment', 'Clearer name for the site question')
await clickText('Ask for a review', 'main button')
check('Review requested', await waitFor(`document.body.innerText.includes('Waiting for another admin') && document.body.innerText.includes('asked for a review')`, 6000), short(await body()))
check('You cannot approve your own change', !(await js(`[...document.querySelectorAll('main button')].some(b => b.textContent.trim() === 'Approve')`)))
await signIn(admin2)
await go(`${B}/inbox`, 2500)
check('The reviewer is told in their inbox', await waitFor(`document.querySelector('main').innerText.includes('Review: Rename site') || document.querySelector('main').innerText.includes('Rename site')`, 8000), short(await body()))
await go(`${B}/studio/changesets/${csId}`, 3000)
await waitFor(`[...document.querySelectorAll('main button')].some(b => b.textContent.trim() === 'Approve')`, 8000)
check('Asking for changes needs a comment', await js(`[...document.querySelectorAll('main button')].find(b => b.textContent.trim() === 'Ask for changes')?.disabled === true`))
await clickText('Approve', 'main button')
check('Approved', await waitFor(`document.body.innerText.includes('Approved by Second Admin')`, 6000), short(await body()))
await shot(OUT, 'g07-approved')
check('Nothing new to review after approving', !(await js(`[...document.querySelectorAll('main button')].some(b => /Ask for a review/.test(b.textContent))`)))
await signIn(admin)
await go(`${B}/studio/changesets/${csId}`, 3000)
check('After approval the author can publish', await waitFor(`(() => { const b = [...document.querySelectorAll('main button')].find(b => b.textContent.trim() === 'Publish'); return b && !b.disabled })()`, 8000), short(await body()))
await js(`document.querySelectorAll('main input[type=checkbox]').forEach(i => { if (!i.checked && !i.disabled) i.click() })`)
await clickText('Publish', 'main button')
check('Reviewed change published', await waitFor(`document.body.innerText.includes('Published')`, 10000), short(await body()))

// 9. A change freeze.
const until = new Date(Date.now() + 2 * 3600_000).toISOString()
const fr = await api('/metadata/policy', { method: 'PUT', body: { require_review: false, freeze_until: until, freeze_reason: 'Month-end close' } })
check('Freeze set', fr.policy?.freeze_reason === 'Month-end close', short(JSON.stringify(fr)))
const cs3 = await api('/metadata/changesets', { body: { title: 'During the freeze' } })
await api(`/metadata/changesets/${cs3.changeset_id}/components`, { method: 'PUT', body: { definition: f('c__name', 'Site', 'text', { required: true }) } })
await go(`${B}/studio/changesets/${cs3.changeset_id}`, 3000)
check('A freeze holds publishing and says until when', await waitFor(`document.body.innerText.includes('Publishing is frozen until') && document.body.innerText.includes('Month-end close')`, 8000), short(await body()))
const forced = await api(`/metadata/changesets/${cs3.changeset_id}/apply`, { body: { plan_hash: (await api(`/metadata/changesets/${cs3.changeset_id}/plan`, { method: 'POST' })).plan_hash, acknowledge_warnings: [] } })
check('The server refuses it too', forced.code === 'CHANGE_FREEZE', short(JSON.stringify(forced)))
await shot(OUT, 'g08-freeze')
await api('/metadata/policy', { method: 'PUT', body: { require_review: false, freeze_until: null, freeze_reason: null } })
await api(`/metadata/changesets/${cs3.changeset_id}`, { method: 'DELETE' })

// 10. Photo storage on the plan page.
await go(`${B}/studio/plan`, 3000)
check('Plan page shows photo storage', await waitFor(`!!document.querySelector('[role=meter][aria-label="Photo storage"]') && document.body.innerText.includes('Photo storage')`, 8000), short(await body()))

// 11. Phone.
await viewport(390, 844)
await go(`${B}/inbox`, 2500)
check('Mobile header has the inbox bell', await waitFor(`[...document.querySelectorAll('header a[href="/inbox"]')].some(a => a.offsetParent)`, 6000))
check('Inbox fits a phone', (await js(`document.documentElement.scrollWidth <= window.innerWidth + 1`)) === true)
await go(`${B}/reports`, 3000)
await waitFor(`!!document.querySelector('main [role=region]')`, 8000)
check('Reports fit a phone', (await js(`document.documentElement.scrollWidth <= window.innerWidth + 1`)) === true)
await shot(OUT, 'g09-phone-reports')

const errs = logs.filter((l) => !/GL Driver|favicon|GSI_LOGGER|status of 40[13]|status of 409|status of 423|Geolocation|geolocation/.test(l))
check('No console errors', errs.length === 0, errs.slice(0, 8).join(' || '))
const bad = http.filter((h) => !/ 40[13] .*\/(templates\/.*\/install|auth\/(me|logout))/.test(h))
check('No failed requests', bad.length === 0, bad.slice(0, 5).join(' | '))
summary()
process.exit(0)
