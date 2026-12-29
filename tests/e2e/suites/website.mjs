// The public website, in a real browser: its pages, its links, and signing up from it. API on 8788 with an EMPTY database.
import { connect } from '../lib.mjs'
const OUT = process.argv[2] ?? '.'
const B = 'http://localhost:5176'
const API = 'http://localhost:8788/api/v1'
const c = await connect(9334)
const { js, send, waitFor, shot, viewport, go, body, check, summary, logs } = c
const has = (text, ms = 8000) => waitFor(`document.body.innerText.includes(${JSON.stringify(text)})`, ms)
const byLabel = (label, v) => js(`(() => { const l = [...document.querySelectorAll('label')].find(l => l.textContent.trim() === ${JSON.stringify(label)}); const el = l && document.getElementById(l.htmlFor); if (!el) return false
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event('input', { bubbles: true })); return true })()`)
const submit = () => js(`document.querySelector('.signup-card button[type=submit]').click()`)
const post = async (path, b, tok, method = 'POST') => (await fetch(API + path, { method, headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: JSON.stringify(b) })).json()
const ops = await post('/auth/operator-setup', { name: 'Site Ops', username: 'site-ops', password: 'operator-pass-9' })

// 1. The overview and every use case page.
await viewport(1440, 900)
await go(`${B}/`, 500)
await js('localStorage.clear(); sessionStorage.clear()')
logs.length = 0
await go(`${B}/`, 1500)
check('The overview opens without signing in', await has('Ready for your kind of field work.'))
check('It uses the Mappls World fonts', await js(`document.fonts.ready.then(() => getComputedStyle(document.querySelector('h1')).fontFamily.includes('Space Grotesk') && document.fonts.check('600 40px "Space Grotesk Variable"'))`))
check('The app itself is not downloaded', !(await js(`performance.getEntriesByType('resource').some(r => r.name.includes('AppRoot'))`)))
check('Every industry has a pin in the town, all inside the window', await js(`(() => { const p = [...document.querySelectorAll('.town-pin')]; return p.length === 7 && p.every(a => { const r = a.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth }) })()`))
const moving = `document.querySelector('.town').getAnimations({ subtree: true }).filter(a => a.playState === 'running').length`
check('The town moves', (await js(moving)) > 10)
await js(`document.querySelector('.town-pause').click()`)
check('…and can be paused', await waitFor(`${moving} === 0`, 2000))
await js(`document.querySelector('.town-pause').click()`)
check('…and played again', await waitFor(`${moving} > 10`, 2000))
await js('scrollTo(0, 2600)')
check('It stops while off screen', await waitFor(`${moving} === 0`, 2000))
await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
await go(`${B}/`, 1200)
check('Nothing moves for people who ask for less motion', (await js('document.getAnimations().filter(a => a.playState === "running").length')) === 0)
await send('Emulation.setEmulatedMedia', { features: [] })
await go(`${B}/welcome`, 1200)
check('The old address goes to the front page', await waitFor(`location.pathname === '/' && !!document.querySelector('.town')`, 4000))
check('It says powered by Mappls World, with the official mark', await js(`[...document.querySelectorAll('.powered')].length >= 3 && [...document.querySelectorAll('.powered img')].every(i => i.getAttribute('src') === '/mappls-world.svg' && i.naturalWidth > 0)`))
check('The map screens are on the front page', await js(`(async () => { const l = [...document.querySelectorAll('#maps img')]; l.forEach(i => { i.loading = 'eager' }); await Promise.all(l.map(i => i.decode())); return l.length >= 4 })()`))
const links = await js(`[...new Set([...document.querySelectorAll('.uc-grid a.uc-card')].map(a => a.getAttribute('href')))]`)
check('Seven industries are listed', links.length === 7, links.join(' '))
for (const l of links) {
  await go(B + l, 900)
  const r = await js(`({ h1: document.querySelectorAll('h1').length, ok: !document.body.innerText.includes('does not exist'), start: document.querySelector('.uc-head .btn')?.getAttribute('href'), img: [...document.querySelectorAll('.phone')].every(i => i.naturalWidth > 0), overlap: (() => { const a = document.querySelector('.uc-head h1').getBoundingClientRect(), b = document.querySelector('.uc-head .lead').getBoundingClientRect(); return b.top < a.bottom })() })`)
  check(`${l} plays its story, with a pause button`, await js(`document.querySelectorAll('.uc-block svg *').length > 0 && !!document.querySelector('.uc-stage .motion-btn') && document.getAnimations().some(a => a.playState === 'running' && a.effect.target.closest('.uc-block svg'))`))
  check(`${l} is complete`, r.h1 === 1 && r.ok && r.img && !r.overlap && /^\/signup\?industry=/.test(r.start ?? ''), JSON.stringify(r))
}
await go(`${B}/use-cases/nothing`, 1000)
check('An unknown use case says so', await has('This page does not exist.'))

// 2. Sign-up: the chosen industry comes along; mistakes are shown on their fields.
await go(`${B}/use-cases/field-service`, 1000)
await js(`document.querySelector('.uc-head .btn').click()`)
check('The industry is already chosen', await waitFor(`document.querySelector('input[type=radio]:checked')?.closest('label').textContent.includes('Field Service')`, 6000))
check('It says what the trial includes', await has('30-day trial, for up to 2 office and 5 field users'))
await submit()
check('Missing fields are flagged', await has('Enter your company’s name.') && await has('Use at least 8 characters.'))
await byLabel('Company name', 'Vaigai Lift Services')
await byLabel('Your name', 'Meena S')
await byLabel('Username', 'site-ops')
await byLabel('Password', 'vaigai-pass-1')
await submit()
check('A taken username comes back on its field', await has('That username is taken'))
await shot(OUT, 'web01-signup')
await byLabel('Username', 'meena.vaigai')
logs.length = 0
await submit()
check('The account is made and MITHRA Admin opens', await waitFor(`location.pathname.startsWith('/studio')`, 20000), await js('location.pathname'))
check('Admin shows the new company', await has('Vaigai Lift Services'))
const me = await js(`fetch('/api/v1/account', { headers: { Authorization: 'Bearer ' + JSON.parse(localStorage.getItem('mithra.session.v1')).token } }).then(r => r.json())`)
check('It is a trial with field service set up', me.tenant?.status === 'trial' && JSON.stringify(me).includes('field-service'), JSON.stringify(me).slice(0, 200))

// 3. Signed in: the website leads back to the app.
await go(`${B}/`, 1200)
check('Signed in, the header opens MITHRA', await js(`document.querySelector('.site-actions .ghost')?.textContent === 'Open MITHRA'`))
await js('localStorage.clear(); sessionStorage.clear()')
check('No console errors', logs.length === 0, logs.join(' | '))

// 4. Sign-up closed by the operator, and the server not answering.
await post('/operator/settings/signup', { open: false, reason: 'Website test' }, ops.token, 'PUT')
await go(`${B}/signup`, 1000)
check('Closed sign-up is explained', await has('New accounts are by invitation') && !(await js(`!!document.querySelector('.signup-card form')`)))
await post('/operator/settings/signup', { open: true, reason: 'Website test' }, ops.token, 'PUT')
await send('Network.setBlockedURLs', { urls: ['*/api/v1/auth/signup*'] })
await go(`${B}/signup`, 1000)
check('A server that does not answer is explained', await has('Sign-up isn’t available right now'))
await send('Network.setBlockedURLs', { urls: [] })
await js(`document.querySelector('.signup-card button').click()`)
check('Try again brings the form', await waitFor(`!!document.querySelector('.signup-card form')`, 6000))

// 5. On a phone.
await viewport(390, 844)
for (const p of ['/', '/use-cases', '/use-cases/security-services', '/signup']) {
  await go(B + p, 1000)
  check(`${p} fits a phone`, (await js('document.documentElement.scrollWidth')) <= 390)
}
await js(`document.querySelector('.menu-btn').click()`)
check('The phone menu opens', await waitFor(`document.querySelector('.menu-btn').getAttribute('aria-expanded') === 'true' && !!document.getElementById('site-menu')`, 2000))
await js(`[...document.querySelectorAll('#site-menu a')].find(a => a.textContent === 'Use cases').click()`)
check('It goes to the page and closes', await waitFor(`location.pathname === '/use-cases' && !document.getElementById('site-menu')`, 3000))

// 6. The app's own addresses are still the app.
await viewport(1440, 900)
await go(`${B}/signin`, 1500)
check('/signin is the sign-in', (await has('Sign in')) && (await body()).includes('About MITHRA'))
await go(`${B}/today`, 1500)
check('/today asks a visitor to sign in', await has('Sign in'))
summary()
process.exit(0)
