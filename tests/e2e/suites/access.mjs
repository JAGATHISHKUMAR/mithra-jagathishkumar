// Roles & access in a real browser: the org admin maps access; field users and a custom-role manager get exactly that. Empty API on 8788.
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
const post = async (path, b, token) => (await fetch(API + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(b) })).json()
const signInAs = async (s) => { await go(`${B}/admin`, 400); await js(`localStorage.clear(); sessionStorage.clear(); localStorage.setItem('mithra.session.v1', ${JSON.stringify(JSON.stringify({ token: s.token, expires_at: s.expires_at, user: s.user, map_token: s.map_token }))})`) }
const sel = (label) => `select[aria-label="${label}"]`

await viewport(1440, 900)
const made = await post('/auth/signup', { company: 'Godavari Credit', name: 'Kavya R', username: 'kavya', password: 'godavari-pass-1', industry: 'bfsi-field-collection' })
const team = await post('/setup/team', { rows: [{ name: 'Latha Field', phone: '9900113301', role: 'field_officer' }, { name: 'Mohan Manager', role: 'branch_manager' }, { name: 'Nisha Officer', phone: '9900113302', role: 'none' }] }, made.token)
await post('/setup/import/mw__jlg_group', { rows: [{ mw__name: 'Lotus SHG', mw__meeting_day: 'Tuesday', mw__meeting_place: '12.93, 77.58', mw__officer: 'T-01' }] }, made.token)
const imp = await post('/setup/import/mw__borrower', { rows: [
  { mw__name: 'Sita Devi', mw__phone: '9845011111', mw__group: 'Lotus SHG', mw__home: '12.931, 77.584', mw__officer: 'T-01' },
  { mw__name: 'Gowri', mw__phone: '9845011112', mw__group: 'Lotus SHG', mw__home: '12.932, 77.585', mw__officer: 'T-02' },
] }, made.token)
check('Test data ready', imp.ok === 2 && team.results?.[1]?.sign_in, JSON.stringify(imp).slice(0, 200))
const [sitaId, gowriId] = imp.results.map((r) => r.id)
const login = (s, portal) => post('/auth/login', { username: s.sign_in.username, password: s.sign_in.password, portal })

await signInAs(made)
logs.length = 0

// 1. From Users to Roles & access.
await go(`${B}/studio/users`, 2500)
check('Users links to Roles & access', await waitFor(`[...document.querySelectorAll('a')].some(a => a.textContent.trim() === 'Roles & access' && a.getAttribute('href') === '/studio/access')`, 6000))
check('Admin navigation has Roles & access', await js(`[...document.querySelectorAll('nav a')].some(a => a.textContent.trim() === 'Roles & access')`))
await js(`[...document.querySelectorAll('a')].find(a => a.getAttribute('href') === '/studio/access')?.click()`)
check('Field officer access shows: their own borrowers', await waitFor(`location.pathname === '/studio/access' && document.querySelector('${sel('See, Borrowers')}')?.value === 'own'`, 8000), (await body()).slice(0, 600))
check('Five sign-in roles are listed, none custom yet', await js(`document.querySelectorAll('nav[aria-label="Roles"] li').length === 5`) && await has('None yet.'))
await shot(OUT, 'ac01-field')

// 2. The org admin role is fixed.
await js(`[...document.querySelectorAll('nav[aria-label="Roles"] button')].find(b => b.textContent.includes('Org admin'))?.click()`)
check('Org admin is fixed at full access', await waitFor(`document.body.innerText.includes('never be locked out') && document.querySelector('${sel('See, Borrowers')}')?.disabled === true && !document.body.innerText.includes('Save access')`, 4000))

// 3. Field officers: see every borrower, change only their own, add none.
await js(`[...document.querySelectorAll('nav[aria-label="Roles"] button')].find(b => b.textContent.includes('Field officer'))?.click()`)
await waitFor(`document.querySelector('${sel('See, Borrowers')}')?.disabled === false`, 4000)
await setInput(sel('See, Borrowers'), 'all')
await js(`document.querySelector('input[aria-label="Add, Borrowers"]')?.click()`)
check('Unsaved changes are shown', await waitFor(`document.body.innerText.includes('Unsaved changes.')`, 2000))
await clickButton('Save access')
check('Saved', await waitFor(`document.body.innerText.includes('access saved') && document.body.innerText.includes('No changes.')`, 6000), (await body()).slice(-500))

// 4. A custom role: an auditor on the branch-manager base, read only, no team tracking; Mohan gets it.
await clickButton('New role')
await waitFor(`!!document.querySelector('dialog[open]')`, 2000)
await setInput('dialog[open] input', 'Auditor')
await clickButton('Create role')
check('The new role opens', await waitFor(`document.querySelector('h2')?.textContent.includes('Auditor') || [...document.querySelectorAll('h2')].some(h => h.textContent.includes('Auditor'))`, 6000) && await has('Built on Branch manager'))
await clickButton('Read only')
await js(`[...document.querySelectorAll('label')].find(l => l.textContent.startsWith('Team tracking'))?.querySelector('input')?.click()`)
await clickButton('Save access')
check('Auditor saved', await waitFor(`document.body.innerText.includes('Auditor: access saved')`, 6000))
await setInput(sel('Access, Mohan Manager'), await js(`[...document.querySelector('${sel('Access, Mohan Manager')}').options].find(o => o.text === 'Auditor')?.value`))
check('Mohan is given the Auditor role', await waitFor(`document.body.innerText.includes('Mohan Manager now has Auditor access')`, 6000))
await shot(OUT, 'ac02-auditor')

// 5. Latha in the field app: both borrowers, cannot add, edits only her own.
const latha = await login(team.results[0], 'field')
await signInAs(latha)
await go(`${B}/o/mw__borrower`, 3000)
check('Latha sees both borrowers, with no New button', await waitFor(`document.body.innerText.includes('Sita Devi') && document.body.innerText.includes('Gowri')`, 8000) && !(await js(`[...document.querySelectorAll('a')].some(a => a.textContent.includes('New borrower'))`)), (await body()).slice(0, 500))
await go(`${B}/o/mw__borrower/${gowriId}`, 3000)
check('Not her borrower: no Edit or Delete', await waitFor(`document.body.innerText.includes('Gowri')`, 6000) && !(await js(`[...document.querySelectorAll('a,button')].some(a => ['Edit', 'Delete'].includes(a.textContent.trim()))`)))
await go(`${B}/o/mw__borrower/${sitaId}`, 3000)
check('Her borrower: Edit, no Delete', await waitFor(`[...document.querySelectorAll('a')].some(a => a.textContent.trim() === 'Edit')`, 6000) && !(await js(`[...document.querySelectorAll('button')].some(a => a.textContent.trim() === 'Delete')`)))

// 6. Mohan in the team view: no team tracking screens, read only.
const mohan = await login(team.results[1], 'manager')
await signInAs(mohan)
await go(`${B}/team`, 3000)
check('Mohan’s navigation has no Live map or Attendance', await waitFor(`[...document.querySelectorAll('nav a')].some(a => a.textContent.trim() === 'Approvals')`, 6000) && !(await js(`[...document.querySelectorAll('nav a')].some(a => ['Live map', 'Attendance'].includes(a.textContent.trim()))`)))
check('…and still has Claims to approve and Reports', await js(`['Claims to approve', 'Reports'].every(t => [...document.querySelectorAll('nav a')].some(a => a.textContent.trim() === t))`))
await go(`${B}/o/mw__borrower/${gowriId}`, 3000)
check('Read only: no Edit for Mohan', await waitFor(`document.body.innerText.includes('Gowri')`, 6000) && !(await js(`[...document.querySelectorAll('a')].some(a => a.textContent.trim() === 'Edit')`)))

// 7. A phone.
await signInAs(made)
await viewport(390, 844)
await go(`${B}/studio/access`, 3000)
check('Roles & access fits a phone', await waitFor(`!!document.querySelector('${sel('See, Borrowers')}')`, 6000) && await js(`document.documentElement.scrollWidth <= 390`))
await shot(OUT, 'ac03-phone')
const errors = logs.filter((l) => /^(EXC|error)/.test(l))
check('No console errors', errors.length === 0, errors.join(' | ').slice(0, 500))
summary()
process.exit(0)
