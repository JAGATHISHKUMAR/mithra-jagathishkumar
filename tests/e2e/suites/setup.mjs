// Admin → Setup in a real browser: a self-signed-up admin goes from a new account to a team at work. Empty API on 8788.
import { connect } from '../lib.mjs'
const OUT = process.argv[2] ?? '.'
const B = 'http://localhost:5176'
const API = 'http://localhost:8788/api/v1'
const c = await connect(9334)
const { js, waitFor, shot, viewport, go, body, check, summary, logs } = c

const setInput = (selector, v) => js(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false
  const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); return true })()`)
const clickButton = (text, exact = false) => js(`(() => { const b = [...document.querySelectorAll('button')].find(b => ${exact ? `b.textContent.trim() === ${JSON.stringify(text)}` : `b.textContent.trim().startsWith(${JSON.stringify(text)})`} && !b.disabled); b?.click(); return !!b })()`)
const has = (t) => js(`document.body.innerText.includes(${JSON.stringify(t)})`)

await viewport(1440, 900)
const made = await (await fetch(API + '/auth/signup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ company: 'Cauvery Microfinance', name: 'Lakshmi N', username: 'lakshmi', password: 'cauvery-pass-1', industry: 'bfsi-field-collection' }) })).json()
check('Account created for the test', !!made.token, JSON.stringify(made).slice(0, 200))
await go(`${B}/admin`, 500)
await js(`localStorage.clear(); sessionStorage.clear(); localStorage.setItem('mithra.session.v1', ${JSON.stringify(JSON.stringify({ token: made.token, expires_at: made.expires_at, user: made.user, map_token: made.map_token }))})`)
logs.length = 0

// 1. Overview points to Setup.
await go(`${B}/studio`, 3000)
check('Overview shows Continue setup with the next step', await waitFor(`document.body.innerText.includes('Continue setup') && document.body.innerText.includes('Next: Work is assigned')`, 8000), (await body()).slice(0, 500))
check('Admin navigation has Setup', await js(`[...document.querySelectorAll('nav a')].some(a => a.textContent.trim() === 'Setup')`))
await js(`[...document.querySelectorAll('a')].find(a => a.textContent.trim().startsWith('Continue setup'))?.click()`)
check('Setup opens with progress', await waitFor(`location.pathname === '/studio/setup' && document.body.innerText.includes('Set up Cauvery Microfinance') && document.body.innerText.includes('1 of 5 steps done')`, 8000), (await body()).slice(0, 400))
check('The next step (team) is open', await has('Field user (with sign-in)'))
await shot(OUT, 'st01-setup')

// 2. The assistant explains the next step and answers a how-to.
await clickButton('What should I do next?')
check('Assistant answers what to do next, from the setup', await waitFor(`[...document.querySelectorAll('aside li')].some(li => li.innerText.includes('Work is assigned to members') && li.innerText.includes('From your setup'))`, 3000))
await clickButton('How do I import from Excel?')
check('Assistant explains importing', await waitFor(`[...document.querySelectorAll('aside li')].some(li => li.innerText.includes('Save your sheet as CSV'))`, 3000))

// 3. The team: two rows, one field user and one manager.
await setInput('input[aria-label="Name, row 1"]', 'Priya Sharma')
await setInput('input[aria-label="Mobile, row 1"]', '98450 12345')
await setInput('input[aria-label="Zone, row 1"]', 'Jayanagar')
await setInput('input[aria-label="Name, row 2"]', 'Arjun Rao')
await setInput('select[aria-label="Access, row 2"]', 'branch_manager')
await clickButton('Add 2 people')
check('Team added with usernames and first passwords', await waitFor(`document.body.innerText.includes('Added 2 of 2') && document.body.innerText.includes('priya.sharma') && document.body.innerText.includes('arjun.rao')`, 8000), (await body()).slice(0, 800))
check('Sign-ins can be downloaded', await has('Download sign-ins (CSV)'))
await shot(OUT, 'st02-team')

// 4. Clients: groups pasted from a sheet, matched by column name, checked, then imported.
await waitFor(`document.body.innerText.includes('2 of 5 steps done')`, 6000)
await js(`[...document.querySelectorAll('button[aria-controls="step-clients"]')][0]?.click()`)
await waitFor(`document.body.innerText.includes('Import groups') || document.body.innerText.includes('Import jlg')`, 4000)
const importLabel = await js(`[...document.querySelectorAll('button')].map(b => b.textContent.trim()).find(t => t.startsWith('Import ') && !t.includes('borrower'))`)
await clickButton(importLabel, true)
await clickButton('Paste from a spreadsheet')
await setInput('textarea', 'Group name,Meeting day,Latitude,Longitude,Field officer\nLotus SHG,tuesday,12.9301,77.5834,Priya Sharma\nJasmine JLG,Friday,12.92,77.59,T-01\nBad Day,Sunday,,,')
await clickButton('Read the rows')
check('Columns matched by name', await waitFor(`document.body.innerText.includes('3 rows found')`, 3000) && await js(`[...document.querySelectorAll('select[aria-label^="Field for column"]')].map(s => s.value).join('|')`) === 'mw__name|mw__meeting_day|mw__meeting_place#lat|mw__meeting_place#lng|mw__officer', await js(`[...document.querySelectorAll('select[aria-label^="Field for column"]')].map(s => s.value).join('|')`))
check('Import waits for a check', await js(`[...document.querySelectorAll('button')].find(b => b.textContent.trim().startsWith('Import') && b.textContent.includes('group'))?.disabled === true`))
await clickButton('Check the rows')
check('Check finds 2 ready and the bad row with its reason', await waitFor(`document.body.innerText.includes('2 rows ready to import, 1 needs fixing first') && document.body.innerText.includes('Row 4:')`, 6000), (await body()).slice(-900))
await shot(OUT, 'st03-import-check')
await js(`[...document.querySelectorAll('button')].find(b => /^Import 2 /.test(b.textContent.trim()))?.click()`)
check('2 groups imported', await waitFor(`/2 .*groups imported/i.test(document.body.innerText)`, 6000), (await body()).slice(-600))
check('Clients step done', await waitFor(`document.body.innerText.includes('3 of 5 steps done')`, 6000))

// 5. Automations: suggestions, then marked as reviewed.
await js(`document.querySelector('button[aria-controls="step-automations"]')?.click()`)
check('Automations step explains what came with the industry', await waitFor(`document.body.innerText.includes('came with BFSI Field Collection')`, 4000))
await clickButton('I’ve reviewed the automations')
check('Automations step done', await waitFor(`document.body.innerText.includes('4 of 5 steps done')`, 6000))

// 6. Go live: first task and sign-in links; the assistant sends a change to the AI Builder.
check('Go live offers the first task and sign-in links', await waitFor(`document.body.innerText.includes('Plan the first task') && document.body.innerText.includes('Sign-in links')`, 4000))
await clickButton('Notify the manager when a visit is missed')
check('A change goes to the AI Builder for review', await waitFor(`[...document.querySelectorAll('aside a')].some(a => a.textContent.includes('Draft it in the AI Builder') && a.href.includes('/studio/builder?prompt='))`, 3000))
await shot(OUT, 'st04-golive')
await js(`[...document.querySelectorAll('aside a')].find(a => a.textContent.includes('Draft it in the AI Builder'))?.click()`)
check('The AI Builder opens with the request filled in', await waitFor(`location.pathname === '/studio/builder' && [...document.querySelectorAll('textarea')].some(t => t.value.includes('Notify the manager'))`, 6000))

// 7. A phone.
await viewport(390, 844)
await go(`${B}/studio/setup`, 3000)
check('Setup fits a phone', await waitFor(`document.body.innerText.includes('steps done')`, 6000) && (await js('document.documentElement.scrollWidth <= 390')), await js('document.documentElement.scrollWidth'))
await shot(OUT, 'st05-phone')
await viewport(1440, 900)
check('No console errors', logs.length === 0, logs.join(' | '))
summary()
process.exit(0)
