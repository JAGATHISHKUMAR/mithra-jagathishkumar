// Google and mobile-number sign-in in a real browser. API on 8788 with SMS_PROVIDER=log and a dummy Google client id.
import { readFileSync } from 'node:fs'
import { adminSession, connect, sleep } from '../lib.mjs'
const OUT = process.argv[2] ?? '.'
const B = 'http://localhost:5176'
const API = 'http://localhost:8788/api/v1'
const LOG = process.env.E2E_API_LOG ?? `${OUT}/../api.log`
const c = await connect(9334)
const { js, waitFor, shot, viewport, go, clickText, body, check, summary, logs, http } = c

const byLabel = (label, v) => js(`(() => { const l = [...document.querySelectorAll('label')].find(l => l.textContent.trim() === ${JSON.stringify(label)}); if (!l) return 'nolabel'; const el = document.getElementById(l.htmlFor); if (!el) return 'noel'
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event('input', { bubbles: true })); return true })()`)
const submit = (text) => js(`(() => { const b = [...document.querySelectorAll('button[type=submit]')].find(b => b.textContent.trim().startsWith(${JSON.stringify(text)})); b?.click(); return !!b })()`)
const lastCode = () => {
  const m = [...readFileSync(LOG, 'utf8').matchAll(/\[sign-in code, test delivery\] (\S+ \S+): (\d{6})/g)]
  return m.length ? { phone: m.at(-1)[1], code: m.at(-1)[2] } : null
}

await viewport(1440, 900)
await go(`${B}/signin`, 500)
await js('localStorage.clear(); sessionStorage.clear()')
const session = await adminSession(API)
// Chrome replays earlier log entries when the suite connects; only this suite's count.
logs.length = 0
http.length = 0

// 1. The admin adds a person with only a Google email and a mobile number.
await js(`localStorage.setItem('mithra.session.v1', ${JSON.stringify(JSON.stringify(session))}); localStorage.setItem('mithra.lastUser', ${JSON.stringify(session.user.id)})`)
await go(`${B}/studio/users`, 2500)
check('Users page loads', await waitFor(`document.body.innerText.toLowerCase().includes('signs in with')`, 8000))
await clickText('Add person')
check('Add person dialog offers Google email and mobile number', await waitFor(`document.body.innerText.includes('Google account email') && document.body.innerText.includes('Mobile number')`, 4000))
await byLabel('Name', 'Kiran Rao')
await byLabel('Username', 'kiran')
await js(`[...document.querySelectorAll('label')].find(l => l.textContent.includes('Branch manager'))?.click()`)
await submit('Add person')
check('No way in at all is refused with a message', await waitFor(`document.body.innerText.includes('Give them a password, a Google email or a mobile number')`, 3000))
await byLabel('Mobile number', '12')
await submit('Add person')
check('A bad number is refused by the server', await waitFor(`document.body.innerText.includes('Enter a 10-digit mobile number')`, 4000))
await byLabel('Google account email', 'kiran.e2e@gmail.com')
await byLabel('Mobile number', '98765 00011')
await shot(OUT, 's01-add-person')
await submit('Add person')
check('Person added without a password', await waitFor(`document.body.innerText.includes('Tell them to sign in with Google or their mobile number')`, 5000), (await body()).slice(-300))
check('The list shows how they sign in', await waitFor(`document.body.innerText.includes('SMS: +919876500011') && document.body.innerText.includes('Google: kiran.e2e@gmail.com (not used yet)')`, 3000))
await shot(OUT, 's02-users')

// 2. Signed out: the sign-in screen offers Google, the mobile number and the username.
await clickText('Sign out')
await sleep(1000)
await go(`${B}/signin`, 2500)
check('Signed out to the sign-in screen', await waitFor(`document.body.innerText.includes('Sign in with mobile number')`, 8000))
check('Username sign-in is still offered below', (await body()).includes('or with your username') && (await body()).includes('Username'))
check('Google button area is shown (Google’s button, or a clear note if it cannot load)', await waitFor(`!!document.querySelector('iframe[src*="accounts.google.com"], div[aria-labelledby], [role=button][aria-labelledby]') || document.body.innerText.includes('Google sign-in could not load') || !!document.querySelector('[aria-busy=true]')`, 8000))
await sleep(1500)
await shot(OUT, 's03-sign-in')

// 3. Mobile number sign-in.
await clickText('Sign in with mobile number')
check('Phone form opens with a test-mode note', await waitFor(`document.body.innerText.includes('Send code') && document.body.innerText.includes('Test mode: no SMS is sent')`, 3000))
await submit('Send code')
check('Empty number is explained', await waitFor(`document.body.innerText.includes('Enter your mobile number.')`, 2000))
await byLabel('Mobile number', '98765 00011')
await submit('Send code')
check('Code step shows the masked number', await waitFor(`document.body.innerText.includes('Enter the code') && document.body.innerText.includes('+91 98•••••011')`, 5000), (await body()).slice(0, 300))
check('Resend waits', (await body()).includes('Send again in'))
await sleep(500)
const sent = lastCode()
check('A code was "sent" (server window, test mode)', !!sent && sent.phone === '+91 98•••••011', JSON.stringify(sent))
await byLabel('6-digit code', sent.code === '000000' ? '111111' : '000000')
await submit('Sign in')
check('A wrong code is refused', await waitFor(`document.body.innerText.includes('That code is not right.')`, 4000))
await shot(OUT, 's04-code')
await byLabel('6-digit code', sent.code)
await submit('Sign in')
check('The right code signs Kiran in', await waitFor(`!!localStorage.getItem('mithra.session.v1') && document.body.innerText.includes('Kiran Rao')`, 10000), (await body()).slice(0, 200))
check('Kiran lands as a branch manager', (await body()).includes('Branch manager'))

// 4. An unknown number gets the same answer (nobody can test which numbers are on MITHRA), and no code.
await clickText('Sign out')
await waitFor(`document.body.innerText.includes('Sign in with mobile number')`, 8000)
await viewport(390, 844)
await go(`${B}/signin`, 2000)
await clickText('Sign in with mobile number')
await byLabel('Mobile number', '9000000077')
await submit('Send code')
check('Unknown number: same "Enter the code" step', await waitFor(`document.body.innerText.includes('Enter the code')`, 5000))
await sleep(500)
check('No code was sent to the unknown number', lastCode()?.phone !== '+91 90•••••077')
await shot(OUT, 's05-mobile')
const overflow = await js('document.documentElement.scrollWidth > window.innerWidth')
check('No sideways scrolling on a phone', !overflow)
await clickText('Other ways to sign in')
check('Back to the other ways', await waitFor(`document.body.innerText.includes('Sign in with mobile number')`, 3000))

// Google's script logs its own complaints about the dummy client id; anything else is ours.
const ours = logs.filter((l) => /called multiple times/.test(l) || !/accounts\.google\.com|gsi|GSI_LOGGER|client ID|origin|status of (401|404|422)/i.test(l))
check('No console errors from MITHRA', ours.length === 0, ours.join(' | '))
const badHttp = http.filter((h) => !h.includes('accounts.google.com') && !/\/auth\/(phone\/verify|users)/.test(h) && !h.includes('mw__officer') && !/^401 /.test(h))
check('No unexpected HTTP errors', badHttp.length === 0, badHttp.join(' | '))
summary()
process.exit(0)
