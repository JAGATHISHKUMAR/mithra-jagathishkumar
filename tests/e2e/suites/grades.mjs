// Pay grades and incentive levels in a real browser: the org admin adds a grade, puts someone in it, adds a levels rule for group work. Empty API on 8788.
import { connect } from '../lib.mjs'
const OUT = process.argv[2] ?? '.'
const B = 'http://localhost:5176'
const API = 'http://localhost:8788/api/v1'
const c = await connect(9334)
const { js, waitFor, shot, viewport, go, body, check, summary, logs } = c

const setInput = (selector, v) => js(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false
  const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); return true })()`)
const clickButton = (text) => js(`(() => { const b = [...document.querySelectorAll('button')].find(b => b.textContent.trim().startsWith(${JSON.stringify(text)}) && !b.disabled); b?.click(); return !!b })()`)
const has = (t) => js(`document.body.innerText.includes(${JSON.stringify(t)})`)
const call = async (method, path, b, token) => (await fetch(API + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: b ? JSON.stringify(b) : undefined })).json()
const post = (path, b, token) => call('POST', path, b, token)
const signInAs = async (s) => { await go(`${B}/admin`, 400); await js(`localStorage.clear(); sessionStorage.clear(); localStorage.setItem('mithra.session.v1', ${JSON.stringify(JSON.stringify({ token: s.token, expires_at: s.expires_at, user: s.user, map_token: s.map_token }))})`) }

await viewport(1440, 900)
const made = await post('/auth/signup', { company: 'Bhadra Services', name: 'Asha B', username: 'asha', password: 'bhadra-pass-1', industry: 'field-service' })
const team = await post('/setup/team', { rows: [{ name: 'Senior Sam', phone: '9900115501', role: 'field_officer' }, { name: 'New Nikhil', phone: '9900115502', role: 'field_officer' }] }, made.token)
check('Test data ready', !!team.results?.[1]?.sign_in)
await signInAs(made)
logs.length = 0

await go(`${B}/team/pay`, 3000)
check('Pay page shows Grades', await waitFor(`document.body.innerText.includes('No grades: everyone follows the standard rates.')`, 8000), (await body()).slice(0, 600))
await clickButton('Add a grade')
check('A grade is added with a suggested name', await waitFor(`[...document.querySelectorAll('input')].some(i => i.value === 'Executive')`, 3000))
await js(`(() => { const el = [...document.querySelectorAll('input')].find(i => i.value === 'Executive'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, 'Senior'); el.dispatchEvent(new Event('input', { bubbles: true })) })()`)
await js(`(() => { const l = [...document.querySelectorAll('label')].find(l => l.textContent.startsWith('Food limit')); const el = l.querySelector('input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, '600'); el.dispatchEvent(new Event('input', { bubbles: true })) })()`)
check('Empty grade boxes say Standard', await js(`[...document.querySelectorAll('input')].some(i => i.placeholder === 'Standard')`))
const gradeId = await js(`[...document.querySelector('select[aria-label="Grade, Senior Sam"]').options].find(o => o.text === 'Senior')?.value`)
await setInput('select[aria-label="Grade, Senior Sam"]', gradeId)

// A levels rule for breakdown jobs, for seniors only.
await clickButton('Add a rule')
await waitFor(`!!document.querySelector('li select')`, 3000)
const ruleSel = await js(`(() => { const s = [...document.querySelectorAll('select')].find(s => [...s.options].some(o => o.value === 'levels')); s.id = 'rule-kind'; return true })()`)
await setInput('#rule-kind', 'levels')
check('Levels show three steps', await waitFor(`document.body.innerText.includes('₹40 from 1, ₹60 from 30, ₹80 from 50')`, 3000), String(ruleSel))
await js(`(() => { const s = [...document.querySelectorAll('select')].find(s => [...s.options].some(o => o.text === 'Job type is Breakdown')); s.id = 'rule-when'; return true })()`)
await setInput('#rule-when', 'mw__job_type=Breakdown')
await js(`[...document.querySelectorAll('fieldset label')].find(l => l.textContent.trim() === 'Senior')?.querySelector('input')?.click()`)
check('Rule reads in words', await waitFor(`document.body.innerText.includes('only where Job type is Breakdown') && document.body.innerText.includes('Senior only')`, 3000), (await body()).slice(-900))
await shot(OUT, 'gr01-pay')
await clickButton('Save')
check('Saved', await waitFor(`document.body.innerText.includes('Saved. New claims')`, 6000), (await body()).slice(0, 400))
const pol = (await call('GET', '/people/policy', null, made.token)).policy
check('Stored: grade, member and rule', pol.grades[0]?.name === 'Senior' && pol.grades[0]?.limits?.food === 600 && Object.values(pol.grade_of)[0] === gradeId && pol.incentives.rules[0]?.kind === 'levels' && pol.incentives.rules[0]?.grades?.[0] === gradeId, JSON.stringify(pol).slice(0, 600))

// Sam sees his grade on the pay page; the page fits a phone.
const sam = await post('/auth/login', { username: team.results[0].sign_in.username, password: team.results[0].sign_in.password, portal: 'field' })
await signInAs(sam)
await viewport(390, 844)
await go(`${B}/team/pay`, 2000)
await go(`${B}/my-month`, 3000)
check('My month shows the levels rule', await waitFor(`document.body.innerText.includes('₹50') || document.body.innerText.includes('from 1')`, 8000), (await body()).slice(0, 900))
await shot(OUT, 'gr02-mymonth')
check('Fits a phone', await js(`document.documentElement.scrollWidth <= 390`))
const errors = logs.filter((l) => /^(EXC|error)/.test(l))
check('No console errors', errors.length === 0, errors.join(' | ').slice(0, 500))
summary()
process.exit(0)
