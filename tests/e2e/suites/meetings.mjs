// Meetings in a real browser: schedule with a client (WhatsApp invite + reminder), see it as the team member, change it, cancel it. Empty API on 8788.
import { connect } from '../lib.mjs'
const OUT = process.argv[2] ?? '.'
const B = 'http://localhost:5176'
const API = 'http://localhost:8788/api/v1'
const c = await connect(9334)
const { js, waitFor, shot, viewport, go, body, check, summary, logs } = c

const setInput = (selector, v) => js(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false
  const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); return true })()`)
const byLabel = (text) => `[...document.querySelectorAll('label')].find(l => l.textContent.trim() === ${JSON.stringify(text)})?.htmlFor`
const setLabelled = async (text, v) => { const id = await js(byLabel(text)); return id ? setInput(`[id="${id}"]`, v) : false }
const clickButton = (text) => js(`(() => { const b = [...document.querySelectorAll('button')].find(b => b.textContent.trim().startsWith(${JSON.stringify(text)}) && !b.disabled); b?.click(); return !!b })()`)
const has = (t) => js(`document.body.innerText.includes(${JSON.stringify(t)})`)
const post = async (path, b, token) => (await fetch(API + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(b) })).json()
const signInAs = async (s) => { await go(`${B}/admin`, 400); await js(`localStorage.clear(); sessionStorage.clear(); localStorage.setItem('mithra.session.v1', ${JSON.stringify(JSON.stringify({ token: s.token, expires_at: s.expires_at, user: s.user, map_token: s.map_token }))})`) }

await viewport(1440, 900)
const made = await post('/auth/signup', { company: 'Cauvery Microfinance', name: 'Lakshmi N', username: 'lakshmi', password: 'cauvery-pass-1', industry: 'bfsi-field-collection' })
check('Account created for the test', !!made.token, JSON.stringify(made).slice(0, 200))
const team = await post('/setup/team', { rows: [{ name: 'Priya Sharma', phone: '9845012345', role: 'field_officer' }] }, made.token)
const priyaSignIn = team.results?.[0]?.sign_in
await post('/setup/import/mw__jlg_group', { rows: [{ mw__name: 'Lotus SHG', mw__meeting_day: 'Tuesday', mw__meeting_place: '12.9301, 77.5834', mw__officer: 'T-01' }] }, made.token)
const bor = await post('/setup/import/mw__borrower', { rows: [{ mw__name: 'Sita Devi', mw__phone: '9845011111', mw__group: 'Lotus SHG', mw__home: '12.931, 77.584', mw__officer: 'T-01' }] }, made.token)
check('Test data: a field user and a borrower', !!priyaSignIn && bor.ok === 1, JSON.stringify(bor).slice(0, 300))

await signInAs(made)
logs.length = 0

// 1. The list, empty, from the Team navigation.
await go(`${B}/team`, 2500)
check('Team navigation has Meetings', await waitFor(`[...document.querySelectorAll('nav a')].some(a => a.textContent.trim() === 'Meetings')`, 6000))
await js(`[...document.querySelectorAll('nav a')].find(a => a.textContent.trim() === 'Meetings')?.click()`)
check('No meetings yet, with a way to schedule one', await waitFor(`location.pathname === '/meetings' && document.body.innerText.includes('No meetings coming up')`, 6000), (await body()).slice(0, 400))
await js(`[...document.querySelectorAll('a')].find(a => a.textContent.trim() === 'Schedule a meeting')?.click()`)
check('Schedule form opens', await waitFor(`location.pathname === '/meetings/new' && document.body.innerText.includes('Send')`, 6000) || await has('Schedule a meeting'))

// 2. Checked before sending: a title and a link are needed.
await clickButton('Schedule')
check('Missing title and link are explained', await waitFor(`document.body.innerText.includes('Give the meeting a title.') && document.body.innerText.includes('Paste the meeting link, or make a free video link.')`, 3000))
check('The error is tied to its field', await js(`(() => { const el = document.getElementById(${byLabel('Title')}); return el?.getAttribute('aria-invalid') === 'true' && !!document.getElementById(el.getAttribute('aria-describedby')) })()`))

// 3. Fill it in: a Google Meet link, the borrower as client (her mobile comes with her), Priya from the team.
await setLabelled('Title', 'Loan renewal talk')
await setLabelled('Meeting link', 'https://meet.google.com/abc-defg-hij')
check('The link is recognised as Google Meet', await waitFor(`document.body.innerText.includes('Google Meet link.')`, 2000))
await setInput('input[placeholder="Find a client, or type a new name"]', 'Sita')
check('The borrower is found by name', await waitFor(`[...document.querySelectorAll('ul[aria-label="Clients"] button')].some(b => b.textContent.includes('Sita Devi'))`, 5000))
await js(`[...document.querySelectorAll('ul[aria-label="Clients"] button')].find(b => b.textContent.includes('Sita Devi'))?.click()`)
check('Her mobile is filled in and e-mail unticked (none on record)', await waitFor(`document.getElementById(${byLabel('Client’s mobile')})?.value === '+919845011111'`, 3000) && await js(`[...document.querySelectorAll('label')].find(l => l.textContent.includes('E-mail (calendar invite)'))?.querySelector('input')?.checked === false`))
check('Channels not set up are marked', await js(`[...document.querySelectorAll('label')].find(l => l.textContent.includes('SMS'))?.textContent.includes('not set up')`))
await js(`[...document.querySelectorAll('label')].find(l => l.textContent.trim() === 'Priya Sharma')?.querySelector('input')?.click()`)
await shot(OUT, 'mt01-form')
await clickButton('Schedule and send invites')
check('Scheduled: the WhatsApp invite went and the team was told', await waitFor(`/^\\/meetings\\/mtg_/.test(location.pathname) && document.body.innerText.includes('Meeting scheduled') && document.body.innerText.includes('WhatsApp to')`, 8000), (await body()).slice(0, 600))
check('Meeting page: Join, calendar file, change and cancel', await js(`!!document.querySelector('a[href="https://meet.google.com/abc-defg-hij"]')`) && await has('Add to my calendar') && await has('Cancel meeting'))
check('Sent to the client: the invite and the reminder to come', await waitFor(`document.body.innerText.includes('WhatsApp reminder') && /Goes /.test(document.body.innerText)`, 4000), (await body()).slice(-600))
await shot(OUT, 'mt02-meeting')
const meetingPath = await js('location.pathname')

// 4. Change it: the form comes back filled in.
await js(`[...document.querySelectorAll('a')].find(a => a.textContent.trim() === 'Change')?.click()`)
check('Change form is filled in', await waitFor(`document.getElementById(${byLabel('Title')})?.value === 'Loan renewal talk'`, 6000))
await setLabelled('Time (IST)', '16:30')
await clickButton('Save and send the update')
check('A time already past is refused', await waitFor(`document.body.innerText.includes('That time has passed.')`, 3000) || new Date(Date.now() + 5.5 * 3600_000).getUTCHours() < 16)
const tomorrow = new Date(Date.now() + 5.5 * 3600_000 + 86_400_000).toISOString().slice(0, 10)
await setLabelled('Date', tomorrow)
await clickButton('Save and send the update')
check('Changed: everyone gets the update', await waitFor(`document.body.innerText.includes('Meeting changed') && document.body.innerText.includes('4:30')`, 8000), (await body()).slice(0, 500))

// 5. In the list.
await go(`${B}/meetings`, 2500)
check('Listed with how and who', await waitFor(`document.body.innerText.includes('Loan renewal talk') && document.body.innerText.includes('Google Meet · Sita Devi')`, 6000), (await body()).slice(0, 500))

// 6. Priya, in the field app, sees it (and cannot change it).
const priya = await post('/auth/login', { username: priyaSignIn.username, password: priyaSignIn.password, portal: 'field' })
await signInAs(priya)
await go(`${B}/signin`, 2500)
check('Field navigation has Meetings', await waitFor(`[...document.querySelectorAll('a')].some(a => a.textContent.trim() === 'Meetings')`, 6000))
await go(`${B}${meetingPath}`, 2500)
check('Priya sees the meeting, without change or cancel', await waitFor(`document.body.innerText.includes('Loan renewal talk')`, 6000) && !(await has('Cancel meeting')) && await has('Add to my calendar'))

// 7. Back as the admin: cancel with a reason.
await signInAs(made)
await go(`${B}${meetingPath}`, 2500)
await clickButton('Cancel meeting')
await setInput('#cancel-reason', 'Sita is travelling.')
await clickButton('Cancel and tell everyone')
check('Cancelled, with the reason, and nothing left to send', await waitFor(`document.body.innerText.includes('Meeting cancelled') && document.body.innerText.includes('Cancelled. Sita is travelling.')`, 8000) && !(await has('Join')), (await body()).slice(0, 600))
check('The unsent reminder is shown as not sent', await waitFor(`document.body.innerText.includes('Not sent: the meeting changed')`, 3000))

// 8. A phone.
await viewport(390, 844)
await go(`${B}/meetings/new`, 2500)
check('Form fits a phone', await js(`document.documentElement.scrollWidth <= 390`))
await shot(OUT, 'mt03-phone')
check('No console errors', logs.filter((l) => /^(EXC|error)/.test(l)).length === 0, JSON.stringify(logs.filter((l) => /^(EXC|error)/.test(l))).slice(0, 400))
summary()
process.exit(0)
