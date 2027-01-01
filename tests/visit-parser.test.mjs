import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

// The parser imports app modules without file extensions, so it is loaded through Vite.
let vite, parser
before(async () => {
  vite = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false, ws: false }, optimizeDeps: { noDiscovery: true }, logLevel: 'silent' })
  parser = await vite.ssrLoadModule('/src/services/ai/visitParser.ts')
})
after(() => vite.close())

const base = new Date(2027, 0, 1) // a Friday
const date = (p) => parser.findDate(parser.wordsToDigits(p), base)
const report = (t) => parser.parseVisitReport(t, [], { now: base })

test('dates are read the ways people say them', () => {
  const cases = {
    tomorrow: '2027-01-02', 'next friday': '2027-01-08', 'on 5th january': '2027-01-05', 'january 5': '2027-01-05',
    'on the 5th': '2027-01-05', '5th': '2027-01-05', 'by 5th': '2027-01-05', 'date 12': '2027-01-12',
    '10-01-2027': '2027-01-10', '10.01.27': '2027-01-10', 'on fifth january': '2027-01-05', 'on the twenty eighth': '2027-01-28',
    'in a week': '2027-01-08', 'after two days': '2027-01-03', 'month end': '2027-01-31', 'after one month': '2027-01-31',
    'in a fortnight': '2027-01-15',
  }
  for (const [said, day] of Object.entries(cases)) assert.equal(date(said), day, said)
})

test('an address or an amount is not read as a date', () => {
  for (const said of ['lives on 5th cross road', 'paid 1.500', 'house number 10-12', 'first time we met']) assert.equal(date(said), null, said)
})

test('a coming date is never dropped', () => {
  assert.equal(report('She will give 500 on Friday').promiseToPay?.date, '2027-01-08')
  assert.equal(report('She said she will give the money on Monday').promiseToPay?.date, '2027-01-04')
  assert.equal(report('She promised to pay 500, on Friday').promiseToPay?.date, '2027-01-08')
  assert.equal(report('Payment on 5th').promiseToPay?.date, '2027-01-05')
  for (const said of ['I will visit her on Friday', 'Come on Monday', 'Meet again on 10th', 'Call her tomorrow']) assert.ok(report(said).followUpDate, said)
})

test('a past payment date does not create a follow-up', () => {
  const r = report('She paid 500 on Monday.')
  assert.equal(r.followUpDate, null)
  assert.equal(r.amountCollected, 500)
})

test('the remarks keep everything that was said', () => {
  const said = 'Met her at the shop. She could not pay today because her husband is in hospital. She will pay two thousand on Monday.'
  const r = report(said)
  assert.equal(r.remarks, said)
  assert.equal(r.promiseToPay?.amount, 2000)
  assert.equal(r.promiseToPay?.date, '2027-01-04')
})

test('the outcome follows what was said about the money', () => {
  assert.equal(report('She paid two thousand in cash. She will give the balance of 500 on Friday.').outcome, 'Partially paid')
  assert.equal(report('She will pay 500 on Friday.').outcome, 'Promise to pay')
  assert.equal(report('She says the amount is wrong charge and she disputes it.').outcome, 'Dispute')
  assert.equal(report('She paid the full instalment of 1500.').outcome, 'Paid')
})
