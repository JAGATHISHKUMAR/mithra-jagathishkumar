// Bring in records in a real browser: the org admin connects a loan management system from a sample, gets a key,
// the system pushes loans, the log shows them. Empty API on 8788.
import { connect } from '../lib.mjs'
const OUT = process.argv[2] ?? '.'
const B = 'http://localhost:5176'
const API = 'http://localhost:8788/api/v1'
const c = await connect(9334)
const { js, waitFor, shot, viewport, go, body, check, summary, logs } = c

const setVal = (selector, v) => js(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false
  const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); return true })()`)
const byLabel = (text) => `(() => { const l = [...document.querySelectorAll('label')].find(l => l.textContent.trim().startsWith(${JSON.stringify(text)})); return l && document.getElementById(l.htmlFor) })()`
const setLabelled = (text, v) => js(`(() => { const el = ${byLabel(text)}; if (!el) return false; el.id = el.id || 'x' + Math.random().toString(36).slice(2); return el.id })()`).then((id) => id && setVal(`#${CSS_ESCAPE(id)}`, v))
const setByIncludes = (text, v) => js(`(() => { const l = [...document.querySelectorAll('label')].find(l => l.textContent.includes(${JSON.stringify(text)})); const el = l && document.getElementById(l.htmlFor); if (!el) return false; el.id = el.id || 'x' + Math.random().toString(36).slice(2); return el.id })()`).then((id) => id && setVal(`#${CSS_ESCAPE(id)}`, v))
const CSS_ESCAPE = (s) => s.replace(/:/g, '\\:')
const clickButton = (text) => js(`(() => { const b = [...document.querySelectorAll('button')].find(b => b.textContent.trim().startsWith(${JSON.stringify(text)}) && !b.disabled); b?.click(); return !!b })()`)
const has = (t) => js(`document.body.innerText.includes(${JSON.stringify(t)})`)
const post = async (path, b, token) => { const r = await fetch(API + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(b) }); return { status: r.status, body: await r.json() } }
const signInAs = async (s) => { await go(`${B}/admin`, 400); await js(`localStorage.clear(); sessionStorage.clear(); localStorage.setItem('mithra.session.v1', ${JSON.stringify(JSON.stringify({ token: s.token, expires_at: s.expires_at, user: s.user, map_token: s.map_token }))})`) }

await viewport(1440, 900)
const made = (await post('/auth/signup', { company: 'Kaveri Finance', name: 'Uma K', username: 'uma', password: 'kaveri-pass-1', industry: 'bfsi-field-collection' })).body
const team = (await post('/setup/team', { rows: [{ name: 'Leela Field', phone: '9900117701', role: 'field_officer' }] }, made.token)).body
check('Test data ready', !!team.results?.[0]?.code)
await signInAs(made)
logs.length = 0

const sample = { status: 'ok', data: { loans: [{ loan_account_no: 'LN-1001', customer: { name: 'Sita Devi', mobile: '9845011111' }, emi: 1250, pos: 42000, overdue_amount: 0, dpd: 0, sanction_amount: 50000, geo: { lat: 12.931, lng: 77.584 }, officer_code: team.results[0].code }] } }

await go(`${B}/studio/connections?tab=systems`, 3000)
check('Start by feature: empty, loan system offered', await waitFor(`document.body.innerText.includes('What do you want to bring in?') && document.body.innerText.includes('No systems connected yet') && [...document.querySelectorAll('button')].some(b => b.textContent.includes('Connect a loan system'))`, 8000), (await body()).slice(0, 800))
check('Team offered; no customers without Customers', await has('Bring in the team') && !(await has('Bring in customers')))
await clickButton('Connect a loan system')
check('Preset: fills Borrowers matched on Loan ID', await waitFor(`${byLabel('What it brings in')}?.value === 'mw__borrower' && ${byLabel('Matched on')}?.value === 'mw__loan_id'`, 3000))
await setLabelled('Name', 'TrueCell loans')
await setLabelled('A sample of what they send', JSON.stringify(sample, null, 2))
await setLabelled('Where the list is', 'data.loans')
await clickButton('Suggest the mapping')
check('Mapping suggested with reasons', await waitFor(`document.body.innerText.includes('fields matched by name') && document.body.innerText.includes('“emi” usually means Instalment')`, 5000), (await body()).slice(-1200))
await shot(OUT, 'cn01-editor')
await clickButton('Save and make a key')
check('Key shown once', await waitFor(`!!document.querySelector('dialog[open] code') && document.querySelector('dialog[open]').innerText.includes('/api/v1/connect/in')`, 6000), (await body()).slice(-600))
const key = await js(`document.querySelector('dialog[open] code').textContent`)
await shot(OUT, 'cn02-key')
await clickButton('I have copied it')

// The loan system pushes with the key.
const pushed = await post('/connect/in', sample, key)
check('Pushed: one borrower created', pushed.status === 200 && pushed.body.created === 1, JSON.stringify(pushed.body).slice(0, 300))
await go(`${B}/studio/connections?tab=systems`, 3000)
check('Connector listed with its match', await waitFor(`document.body.innerText.includes('TrueCell loans') && document.body.innerText.includes('fills Borrower, matched on Loan ID')`, 6000), (await body()).slice(0, 800))
check('Sync log shows the push', await has('Sent by them') && await has('1 received · 1 new'))

// Test a sample with a bad record: nothing saved, the problem shown.
await clickButton('Test')
await waitFor(`!!document.querySelector('dialog[open] textarea')`, 3000)
await setVal('dialog[open] textarea', JSON.stringify({ data: { loans: [{ loan_account_no: 'LN-2', customer: { name: 'No Place' } }] } }))
await clickButton('Test sample')
check('Test explains the refusal', await waitFor(`document.querySelector('dialog[open]')?.innerText.includes('would be refused') && document.querySelector('dialog[open]')?.innerText.includes('Home location')`, 6000), await js(`document.querySelector('dialog[open]')?.innerText`))
await shot(OUT, 'cn03-test')
await clickButton('Close')
const borrowers = await (await fetch(`${API}/data/mw__borrower`, { headers: { Authorization: `Bearer ${made.token}` } })).json()
check('Still one borrower', borrowers.records.length === 1 && borrowers.records[0].data.mw__officer === team.results[0].member_id)

// A CRM from the ready settings, in a field service company (it has Customers): Dynamics 365 fills address, OAuth
// and paging; <angle brackets> must be replaced.
const svc = (await post('/auth/signup', { company: 'Cool Air Services', name: 'Ravi S', username: 'ravi', password: 'coolair-pass-1', industry: 'field-service' })).body
check('Second company ready', !!svc.token, JSON.stringify(svc).slice(0, 200))
const mainToken = made.token
Object.assign(made, svc)
await signInAs(svc)
await go(`${B}/studio/connections?tab=systems`, 3000)
check('Customers and work orders offered', await waitFor(`[...document.querySelectorAll('button')].some(b => b.textContent.includes('Bring in customers')) && [...document.querySelectorAll('button')].some(b => b.textContent.includes('Bring in work orders'))`, 8000), (await body()).slice(0, 800))
await clickButton('Bring in customers')
await waitFor(`!!${byLabel('Which CRM')}`, 3000)
check('CRM fills Customers matched on ID in your CRM', await waitFor(`${byLabel('What it brings in')}?.value === 'mw__customer' && ${byLabel('Matched on')}?.value === 'mw__external_id'`, 3000))
await setLabelled('Which CRM', 'dynamics')
check('Dynamics settings filled', await waitFor(`${byLabel('Address')}?.value.includes('/api/data/v9.2/accounts') && ${byLabel('Sign-in')}?.value === 'oauth2' && ${byLabel('Pages')}?.value === 'next_link' && ${byLabel("Where the next page")}?.value === '@odata.nextLink'`, 3000), (await body()).slice(-1500))
check('Angle brackets flagged, save off', await has('Replace the parts in <angle brackets>') && await js(`[...document.querySelectorAll('button')].find(b => b.textContent.includes('Save and make a key'))?.disabled === true`))
await setLabelled('Address', 'https://contoso.crm8.dynamics.com/api/data/v9.2/accounts?$select=accountid,name,telephone1')
await setLabelled('Token address', 'https://login.microsoftonline.com/0000-tenant/oauth2/v2.0/token')
await setLabelled('Scope', 'https://contoso.crm8.dynamics.com/.default')
await setLabelled('Client ID', 'client-123')
await setLabelled('Client secret', 'not-a-real-secret')
await setLabelled('Pull on its own', 'none')
await shot(OUT, 'cn05-crm')
await clickButton('Save and make a key')
check('CRM saved, key shown', await waitFor(`!!document.querySelector('dialog[open] code')`, 6000), (await body()).slice(-800))
await clickButton('I have copied it')
check('CRM card: OAuth, schedule', await waitFor(`document.body.innerText.includes('Microsoft Dynamics 365') && document.body.innerText.includes('Pulls from contoso.crm8.dynamics.com (OAuth) · when pressed')`, 6000), (await body()).slice(0, 1200))
const list = await (await fetch(`${API}/connectors`, { headers: { Authorization: `Bearer ${made.token}` } })).json()
const dyn = list.connectors.find((x) => x.kind === 'crm')
check('Secret kept on the server only', dyn?.secrets_set?.client_secret === true && !JSON.stringify(list).includes('not-a-real-secret'))

// Field work by feature: work orders from a helpdesk get an ID field in one step and a default person.
const svcTeam = (await post('/setup/team', { rows: [{ name: 'Arun Engineer', phone: '9900117702', role: 'field_officer' }] }, svc.token)).body
check('Engineer added', !!svcTeam.results?.[0]?.member_id, JSON.stringify(svcTeam).slice(0, 300))
await go(`${B}/studio/connections?tab=systems`, 3000)
await waitFor(`[...document.querySelectorAll('button')].some(b => b.textContent.includes('Bring in work orders'))`, 8000)
await clickButton('Bring in work orders')
check('Work orders chosen', await waitFor(`${byLabel('What it brings in')}?.value === 'mw__work_order'`, 3000))
if (await has('Add “ID in your system”')) {
  await clickButton('Add “ID in your system”')
  check('ID field added in one step', await waitFor(`${byLabel('Matched on')}?.value === 'mw__external_id' && [...${byLabel('Matched on')}.options].some(o => o.textContent === 'ID in your system')`, 8000), (await body()).slice(0, 1500))
} else check('Work orders already have an ID to match on', !!(await js(`${byLabel('Matched on')}?.value`)))
check('Default person offered', await waitFor(`[...((() => { const l = [...document.querySelectorAll('label')].find(l => l.textContent.includes('that names no one')); return l && document.getElementById(l.htmlFor) })()?.options ?? [])].some(o => o.textContent === 'Arun Engineer')`, 3000), (await body()).slice(-1500))
await setByIncludes('that names no one', svcTeam.results[0].member_id)
await setLabelled('Name', 'Helpdesk tickets')
check('Save waits for a mapped field', await has('Map at least one of their fields first.') && await js(`[...document.querySelectorAll('button')].find(b => b.textContent.includes('Save and make a key'))?.disabled === true`))
await clickButton('Add a field')
await setVal('[aria-label="Their field 1"]', 'ticket_id')
await setVal('[aria-label="MITHRA field 1"]', 'mw__external_id')
await js(`document.querySelectorAll('details').forEach(d => d.open = true)`)
const toggle = (t) => js(`[...document.querySelectorAll('label')].find(l => l.textContent.includes(${JSON.stringify(t)}))?.querySelector('input')?.click()`)
await toggle('Read files from SFTP')
check('SFTP section opens with its fields', await waitFor(`!!${byLabel('Server')} && !!${byLabel('Files named')} && document.body.innerText.includes('trust the server’s key')`, 3000))
await toggle('Read files from SFTP')
await toggle('Check their signature')
check('Signature fields shown', await waitFor(`!!${byLabel('Signature header')} && !!${byLabel('Signing secret')}`, 3000))
await toggle('Check their signature')
await shot(OUT, 'cn06-work')
await clickButton('Save and make a key')
check('Work connector saved', await waitFor(`!!document.querySelector('dialog[open] code')`, 6000), await js(`[...document.querySelectorAll('[role=alert], .text-red-900, .bg-red-50')].map(e => e.innerText).join(' / ')`))
await clickButton('I have copied it')
check('Card names the default person', await waitFor(`document.body.innerText.includes('unnamed work goes to Arun Engineer')`, 6000), (await body()).slice(0, 1500))
const wk = (await (await fetch(`${API}/connectors`, { headers: { Authorization: `Bearer ${svc.token}` } })).json()).connectors.find((x) => x.object === 'mw__work_order')
check('Saved with the default person', wk?.assign_to === svcTeam.results[0].member_id && wk?.match_field === 'mw__external_id', JSON.stringify(wk).slice(0, 400))

// Back from a refused sign-in: said plainly, and the answer leaves the address.
await go(`${B}/studio/connections?tab=systems&oauth=refused&message=Zoho%20said%20no`, 2500)
check('Refused sign-in shown, address cleaned', await waitFor(`document.body.innerText.includes('The sign-in did not finish') && document.body.innerText.includes('Zoho said no') && !location.search.includes('oauth')`, 6000), (await body()).slice(0, 600) + ' ' + await js('location.search'))

await viewport(390, 844)
await go(`${B}/studio/connections?tab=systems`, 3000)
check('Fits a phone', await waitFor(`document.body.innerText.includes('Microsoft Dynamics 365')`, 6000) && await js(`document.documentElement.scrollWidth <= 390`), String(await js('document.documentElement.scrollWidth')))
await shot(OUT, 'cn04-phone')
const errors = logs.filter((l) => /^(EXC|error)/.test(l))
check('No console errors', errors.length === 0, errors.join(' | ').slice(0, 500))
summary()
process.exit(0)
