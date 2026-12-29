// Field evidence, calculated fields, conditional sections, impact explorer and configuration export, end to end.
import { connect, customerSession, sleep } from '../lib.mjs'
const OUT = process.argv[2] ?? '.'
const B = 'http://localhost:5176'
const API = 'http://localhost:8788/api/v1'
const c = await connect(9334)
const { js, waitFor, shot, viewport, go, clickText, body, check, summary, logs, http } = c
const short = (s) => String(s ?? '').replace(/\s+/g, ' ').slice(0, 220)
const admin = await customerSession(API, 'field-service', 'evid')
const api = async (path, init = {}) => {
  const r = await fetch(API + path, { method: init.method ?? (init.body ? 'POST' : 'GET'), headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin.token}` }, body: init.body ? JSON.stringify(init.body) : undefined })
  return r.json()
}
const setValue = (sel, v) => js(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false
  const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return true })()`)
const byLabel = (label, v, scope = 'document') => js(`(() => { const l = [...${scope}.querySelectorAll('label')].find(l => l.textContent.trim() === ${JSON.stringify(label)} || l.firstChild?.textContent?.trim() === ${JSON.stringify(label)} || l.textContent.trim().startsWith(${JSON.stringify(label + ' ')})); const el = l && (document.getElementById(l.htmlFor) ?? l.querySelector('input,select,textarea')); if (!el) return false
  const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return true })()`)
const draftItems = async () => {
  const id = await js(`localStorage.getItem('mithra.studio.changeset')`)
  return id ? (await api(`/metadata/changesets/${id}`)).items ?? [] : []
}

await viewport(1440, 900)
await go(`${B}/admin`, 800)
await js(`localStorage.clear(); sessionStorage.clear(); localStorage.setItem('mithra.session.v1', ${JSON.stringify(JSON.stringify(admin))})`)
http.length = 0
// Entries from before this suite (the previous page, replayed when the log is enabled) are not ours.
logs.length = 0
const inst = await api('/templates/field-service/install', { method: 'POST' })
const ap = await api(`/metadata/changesets/${inst.changeset_id}/apply`, { body: { plan_hash: inst.plan.plan_hash, acknowledge_warnings: inst.plan.warnings.map((w) => w.id) } })
check('Field service installed', !!ap.snapshot_seq, short(JSON.stringify(ap)))

// 1. A custom form with photo and signature questions.
await go(`${B}/studio/forms`, 2500)
await waitFor(`document.body.innerText.includes('Create a custom form')`, 8000)
await clickText('Create a custom form')
await waitFor(`!!document.querySelector('dialog[open]')`, 4000)
await byLabel('Form name', 'Site check')
const kinds = await js(`[...document.querySelectorAll('dialog[open] select[aria-label="Question 1 answer type"] option')].map(o => o.textContent)`)
check('Custom forms offer photos and a signature', kinds.includes('Photos') && kinds.includes('Signature'), kinds.join(', '))
const qs = [['Count', 'number'], ['Rate', 'number'], ['Site photos', 'photo'], ['Sign off', 'signature']]
for (let i = 0; i < qs.length; i++) {
  if (i) { await clickText('Add question', 'dialog[open] button'); await sleep(150) }
  await setValue(`dialog[open] input[aria-label="Question ${i + 1}"]`, qs[i][0])
  await setValue(`dialog[open] select[aria-label="Question ${i + 1} answer type"]`, qs[i][1])
}
// Not field work: anyone fills it in.
await js(`(() => { const l = [...document.querySelectorAll('dialog[open] label')].find(l => l.textContent.includes('Field teams are sent to do it')); const i = l && document.getElementById(l.htmlFor); if (i && i.checked) i.click() })()`)
await shot(OUT, 'e01-custom-form')
await clickText('Save form', 'dialog[open] button')
check('Custom form staged', await waitFor(`location.pathname === '/studio/forms/c__site_check'`, 8000), await js('location.pathname'))

// 2. A calculated field, made in the field editor.
await go(`${B}/studio/objects/c__site_check?tab=fields`, 2500)
await waitFor(`[...document.querySelectorAll('main button')].some(b => b.textContent.includes('New field'))`, 8000)
await clickText('New field')
await waitFor(`!!document.querySelector('dialog[open]')`, 4000)
await byLabel('Label', 'Total')
await byLabel('Type', 'formula')
await sleep(200)
const typeOpts = await js(`[...document.querySelectorAll('dialog[open] select')].flatMap(s => [...s.options].map(o => o.textContent))`)
check('Field types include photos, signature and calculated', ['Photos', 'Signature', 'Calculated'].every((t) => typeOpts.includes(t)), typeOpts.join(', '))
await byLabel('It produces', 'number')
await setValue('dialog[open] textarea', 'c__count * c__rate')
check('The formula reads in plain words', await waitFor(`document.querySelector('dialog[open]')?.innerText.includes('Reads as:')`, 4000), short(await js(`document.querySelector('dialog[open]')?.innerText`)))
await shot(OUT, 'e02-formula')
await clickText('Save field', 'dialog[open] button')
await sleep(1200)
let items = await draftItems()
const tot = items.find((i) => i.key === 'c__site_check.c__total')?.definition
check('Calculated field staged with its formula', tot?.datatype === 'formula' && tot.formula === 'c__count * c__rate' && tot.formula_type === 'number', short(JSON.stringify(tot)))
const photoDef = items.find((i) => i.key === 'c__site_check.c__site_photos')?.definition
check('Photo question staged with a capture policy', photoDef?.datatype === 'photo' && photoDef.capture?.max === 5, short(JSON.stringify(photoDef)))

// 3. Photo evidence rules in the field editor.
await go(`${B}/studio/objects/c__site_check?tab=fields`, 2000)
await js(`[...document.querySelectorAll('main button[aria-label="Edit Site photos"]')][0]?.click()`)
await waitFor(`document.querySelector('dialog[open]')?.innerText.includes('Evidence rules')`, 4000)
await byLabel('At least (photos)', '1')
check('Photo fields have evidence rules', (await js(`document.querySelector('dialog[open]').innerText`)).includes('Location on every photo'))
await clickText('Save field', 'dialog[open] button')
await sleep(1000)

// 4. Form builder: whole sections can be conditional and folded.
// The designer: a palette of questions, the form itself, and settings for what is selected.
await go(`${B}/studio/forms/c__site_check`, 2500)
check('Form designer opens with a question palette', await waitFor(`document.body.innerText.includes('Add a question') && document.body.innerText.includes('Location on the map')`, 8000))
await js(`[...document.querySelectorAll('button[aria-label^="Section settings"]')][0]?.click()`)
check('Sections can be conditional and folded', await waitFor(`document.body.innerText.includes('Only show this section when') && document.body.innerText.includes('Starts folded')`, 4000))
await js(`[...document.querySelectorAll('aside[aria-label="Add questions"] button')].find(b => b.textContent.trim() === 'Yes / no')?.click()`)
check('A question added from the palette is selected for editing', await waitFor(`document.body.innerText.includes('Yes / no question') && !!document.querySelector('aside[aria-label="Settings and preview"] input')`, 4000))
await byLabel('Question', 'Shop was open')
await js(`[...document.querySelectorAll('aside[aria-label="Settings and preview"] label')].find(l => l.textContent.startsWith('Show only when'))?.click()`)
check('Show-when rules are built from dropdowns, not formulas', await waitFor(`document.body.innerText.includes('Add condition')`, 4000))
await js(`[...document.querySelectorAll('aside[aria-label="Settings and preview"] label')].find(l => l.textContent.startsWith('Show only when'))?.click()`)
await clickText('Phone preview', 'button[role=tab]')
check('Phone preview shows the new question', await waitFor(`document.body.innerText.includes('Live preview') && document.body.innerText.includes('Shop was open')`, 4000))
await clickText('Save form')
check('Saving names the new question and stages it with the form', await waitFor(`document.body.innerText.includes('Saved to your draft with 1 new or changed question')`, 6000))
await shot(OUT, '04b-form-designer')

// 5. Publish.
const csId = await js(`localStorage.getItem('mithra.studio.changeset')`)
const plan = await api(`/metadata/changesets/${csId}/plan`, { method: 'POST' })
check('Everything plans as valid', plan.status !== 'invalid', short(JSON.stringify(plan.errors)))
const pub = await api(`/metadata/changesets/${csId}/apply`, { body: { plan_hash: plan.plan_hash, acknowledge_warnings: plan.warnings.map((w) => w.id) } })
check('Published', !!pub.snapshot_seq, short(JSON.stringify(pub)))
await go(`${B}/admin`, 1500)

// 6. Fill it in: the total works itself out, a photo from the camera, a signature on the screen.
await go(`${B}/o/c__site_check/new`, 3000)
await waitFor(`!!document.querySelector('input[type=file]')`, 10000)
await byLabel('Title', 'Tower 14')
await byLabel('Count', '3')
await byLabel('Rate', '12.5')
check('Total is worked out as you type', await waitFor(`[...document.querySelectorAll('main output')].some(o => o.textContent.trim() === '37.5')`, 4000), short(await js(`[...document.querySelectorAll('main output')].map(o => o.textContent).join('|')`)))
await js(`(async () => {
  const cv = document.createElement('canvas'); cv.width = 64; cv.height = 48; const g = cv.getContext('2d'); g.fillStyle = '#0d9488'; g.fillRect(0, 0, 64, 48)
  const blob = await new Promise(r => cv.toBlob(r, 'image/png'))
  const dt = new DataTransfer(); dt.items.add(new File([blob], 'site.png', { type: 'image/png', lastModified: Date.now() }))
  const input = document.querySelector('input[type=file]'); input.files = dt.files; input.dispatchEvent(new Event('change', { bubbles: true }))
})()`)
check('Photo uploaded and shown', await waitFor(`[...document.querySelectorAll('main img')].some(i => i.alt === 'Site photos 1' && i.src.startsWith('blob:'))`, 20000), short(await body()))
const pad = 'canvas[aria-label^="Sign off"]'
await js(`(() => { const c = document.querySelector(${JSON.stringify(pad)}); const r = c.getBoundingClientRect()
  const ev = (t, x, y) => c.dispatchEvent(new PointerEvent(t, { bubbles: true, pointerId: 1, clientX: r.left + x, clientY: r.top + y }))
  ev('pointerdown', 10, 40); for (let i = 1; i < 20; i++) ev('pointermove', 10 + i * 12, 40 + Math.sin(i) * 20); ev('pointerup', 250, 40) })()`)
await clickText('Use this signature')
check('Signature saved and shown', await waitFor(`[...document.querySelectorAll('main img')].some(i => i.alt === 'Sign off: signed' && i.src.startsWith('blob:'))`, 10000), short(await body()))
await shot(OUT, 'e03-fill-in')
await clickText('Create site check')
check('Record created', await waitFor(`/^\\/o\\/c__site_check\\/[A-Z]{3}-/.test(location.pathname)`, 10000), await js('location.pathname'))
check('Detail page shows the photo, the signature and the total', await waitFor(`[...document.querySelectorAll('main img')].filter(i => i.src.startsWith('blob:')).length >= 2 && document.body.innerText.includes('37.5')`, 12000), short(await body()))
check('Photo shows when it was taken', await waitFor(`/(Device location|No location)/.test(document.body.innerText)`, 6000))
await shot(OUT, 'e04-detail')
const rid = (await js('location.pathname')).split('/').pop()
const rec = (await api(`/data/c__site_check/${rid}`)).record
check('Server stored the total and the file ids', rec?.data.c__total === 37.5 && rec.data.c__site_photos?.length === 1 && /^FIL-/.test(rec.data.c__sign_off ?? ''), short(JSON.stringify(rec?.data)))
const info = (await api(`/files/${rec.data.c__site_photos[0]}/info`)).file
check('The photo is a real image with its time', info?.kind === 'photo' && info.mime === 'image/jpeg' && !!info.captured_at, short(JSON.stringify(info)))
const typed = await api(`/data/c__site_check`, { body: { c__name: 'Typed total', c__total: 5 } })
check('Typing a calculated value is refused', typed.code === 'VALIDATION_FAILED', short(JSON.stringify(typed)))
http.length = 0

// 7. Where it is used.
await go(`${B}/studio/objects/c__site_check?tab=fields`, 2500)
await js(`[...document.querySelectorAll('main button[aria-label="Edit Count"]')][0]?.click()`)
check('Editing a field shows where it is used', await waitFor(`document.querySelector('dialog[open]')?.innerText.includes('Where it is used') && document.querySelector('dialog[open]').innerText.includes('Calculated field:') && document.querySelector('dialog[open]').innerText.includes('Total')`, 6000), short(await js(`document.querySelector('dialog[open]')?.innerText`)))
await shot(OUT, 'e05-where-used')
await js(`document.querySelector('dialog[open]')?.close()`)
await sleep(300)
await js(`[...document.querySelectorAll('main button[aria-label="Delete Rate"]')][0]?.click()`)
check('Deleting a field shows what uses it first', await waitFor(`document.querySelector('dialog[open]')?.innerText.includes('Calculated field:')`, 6000), short(await js(`document.querySelector('dialog[open]')?.innerText`)))
await js(`document.querySelector('dialog[open]')?.close()`)

// 8. Configuration export.
await go(`${B}/studio/changesets`, 2500)
check('Changesets offers the configuration download', await waitFor(`[...document.querySelectorAll('main button')].some(b => b.textContent.includes('Download configuration'))`, 8000))

// 9. Phone.
await viewport(390, 844)
await go(`${B}/o/c__site_check/new`, 3000)
await waitFor(`!!document.querySelector('canvas')`, 8000)
check('Form with evidence fits a phone', (await js(`document.documentElement.scrollWidth <= window.innerWidth + 1`)) === true)
await shot(OUT, 'e06-phone')

const errs = logs.filter((l) => !/GL Driver|favicon|GSI_LOGGER|status of 40[13]|Geolocation|geolocation/.test(l))
check('No console errors', errs.length === 0, errs.slice(0, 8).join(' || '))
const bad = http.filter((h) => !/ 40[13] .*\/(templates\/.*\/install|auth\/(me|logout))/.test(h))
check('No failed requests', bad.length === 0, bad.slice(0, 5).join(' | '))
summary()
process.exit(0)
