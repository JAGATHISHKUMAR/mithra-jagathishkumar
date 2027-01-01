import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

let vite, g
before(async () => {
  vite = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false, ws: false }, optimizeDeps: { noDiscovery: true }, logLevel: 'silent' })
  g = await vite.ssrLoadModule('/src/services/voice/guided.ts')
})
after(() => vite.close())

const now = new Date(2027, 0, 1) // a Friday
// The language follows the script of what was said.
const SCRIPTS = [['hi-IN', 0x0900], ['bn-IN', 0x0980], ['pa-IN', 0x0a00], ['gu-IN', 0x0a80], ['ta-IN', 0x0b80], ['te-IN', 0x0c00], ['kn-IN', 0x0c80], ['ml-IN', 0x0d00]]
const langOf = (said) => SCRIPTS.find(([, from]) => [...said].some((c) => c.codePointAt(0) >= from && c.codePointAt(0) < from + 0x80))?.[0] ?? 'en-IN'
const read = (step, said, lang = langOf(said)) => g.readAnswer(step, said, lang, now)

test('outcomes are understood in English, Hindi and Tamil', () => {
  const cases = {
    'she paid in full': 'Paid', 'पूरा भुगतान': 'Paid', 'முழுப் பணம்': 'Paid',
    'paid only part': 'Partially paid', 'आधा दिया': 'Partially paid', 'பாதி பணம்': 'Partially paid',
    'will pay later': 'Promise to pay', 'बाद में देंगे': 'Promise to pay', 'பிறகு தருவார்': 'Promise to pay',
    'not at home': 'Not available', 'घर पर नहीं': 'Not available', 'வீட்டில் இல்லை': 'Not available',
  }
  for (const [said, outcome] of Object.entries(cases)) assert.equal(read('outcome', said)?.outcome, outcome, said)
  assert.equal(read('outcome', 'hello'), null)
})

test('amounts and payment modes', () => {
  for (const [said, n] of Object.entries({ '2,000': 2000, 'two thousand five hundred': 2500, '2 हज़ार': 2000, 'पाँच सौ': 500, 'ஆயிரம்': 1000, '५००': 500 })) assert.equal(read('amount', said)?.amount, n, said)
  assert.equal(read('mode', 'नकद').mode, 'Cash')
  assert.equal(read('mode', 'யூபிஐ').mode, 'UPI')
})

test('dates', () => {
  const cases = { tomorrow: '2027-01-02', 'कल': '2027-01-02', 'நாளை': '2027-01-02', 'परसों': '2027-01-03', 'सोमवार': '2027-01-04', 'திங்கள்': '2027-01-04', '15 तारीख': '2027-01-15', '15 தேதி': '2027-01-15', '3 दिन बाद': '2027-01-04', 'अगले हफ्ते': '2027-01-08', '12': '2027-01-12', 'month end': '2027-01-31' }
  for (const [said, day] of Object.entries(cases)) assert.equal(g.readDate(said, langOf(said), now), day, said)
  assert.equal(read('payDate', 'today'), null)
})

test('the questions follow the outcome and fill the report', () => {
  let a = {}
  const asked = []
  for (const said of ['Partially paid', '1000', 'cash', 'सोमवार', '500', 'shop is shifting']) {
    const step = g.nextStep(a)
    asked.push(step)
    a = { ...a, ...read(step, said) }
  }
  assert.deepEqual(asked, ['outcome', 'amount', 'mode', 'payDate', 'payAmount', 'notes'])
  assert.equal(g.nextStep(a), null)
  const d = g.draftFrom(a, 'C1', ['x'])
  assert.equal(d.paymentStatus, 'Partly paid')
  assert.deepEqual(d.promiseToPay, { date: '2027-01-04', amount: 500 })
  assert.equal(d.followUpDate, '2027-01-04')
  assert.equal(g.nextStep({ outcome: 'Not available' }), 'visitDate')
})

// For each language: its outcomes as tapped labels, "tomorrow", "Monday", "15th", "2 thousand", "no" and cash.
const LANGS = {
  'te-IN': ['రేపు', 'సోమవారం', '15 తేదీ', '2 వేలు', 'లేదు', 'నగదు'],
  'kn-IN': ['ನಾಳೆ', 'ಸೋಮವಾರ', '15 ತಾರೀಖು', '2 ಸಾವಿರ', 'ಇಲ್ಲ', 'ನಗದು'],
  'ml-IN': ['നാളെ', 'തിങ്കളാഴ്ച', '15 തീയതി', '2 ആയിരം', 'ഇല്ല', 'പണം'],
  'mr-IN': ['उद्या', 'सोमवार', '15 तारीख', '2 हजार', 'नाही', 'रोख'],
  'bn-IN': ['কাল', 'সোমবার', '15 তারিখ', '2 হাজার', 'না', 'নগদ'],
  'gu-IN': ['આવતીકાલે', 'સોમવાર', '15 તારીખ', '2 હજાર', 'ના', 'રોકડા'],
  'pa-IN': ['ਕੱਲ੍ਹ', 'ਸੋਮਵਾਰ', '15 ਤਾਰੀਖ', '2 ਹਜ਼ਾਰ', 'ਨਹੀਂ', 'ਨਕਦ'],
  'hi-IN': ['कल', 'सोमवार', '15 तारीख', '2 हज़ार', 'नहीं', 'नकद'],
  'ta-IN': ['நாளை', 'திங்கள்', '15 தேதி', '2 ஆயிரம்', 'இல்லை', 'ரொக்கம்'],
}

test('every language reads its own button labels and short answers', () => {
  for (const [lang, [tomorrow, monday, fifteenth, thousands, no, cash]] of Object.entries(LANGS)) {
    for (const c of g.choicesFor('outcome', lang)) assert.equal(read('outcome', c.label, lang)?.outcome, c.value, lang + ' ' + c.label)
    for (const c of g.choicesFor('mode', lang)) assert.equal(read('mode', c.label, lang)?.mode, c.value, lang + ' ' + c.label)
    assert.equal(g.readDate(tomorrow, lang, now), '2027-01-02', lang + ' tomorrow')
    assert.equal(g.readDate(monday, lang, now), '2027-01-04', lang + ' Monday')
    assert.equal(g.readDate(fifteenth, lang, now), '2027-01-15', lang + ' 15th')
    assert.equal(g.readAmount(thousands, lang), 2000, lang + ' 2 thousand')
    assert.equal(read('notes', no, lang).notes, '', lang + ' no')
    assert.equal(read('mode', cash, lang)?.mode, 'Cash', lang + ' cash')
  }
})

// Hostile answers: a wrong value in a money record is worse than asking again.
test('an answer turned round is never read as money paid', () => {
  for (const said of ['not paid', 'did not pay in full', 'paid nothing', 'not a full payment', 'no dispute, she paid', 'पूरा नहीं दिया', 'முழு பணம் கொடுக்கவில்லை', 'చెల్లించలేదు', 'ಕೊಟ್ಟಿಲ್ಲ', 'पैसे दिले नाहीत', 'काही नाही दिले', 'পুরো টাকা দেয়নি', 'धन्यवाद'])
    assert.equal(read('outcome', said, said === 'धन्यवाद' || said.includes('दिले') ? 'mr-IN' : undefined), null, said)
  assert.equal(read('outcome', 'has not paid, will pay later').outcome, 'Promise to pay')
  assert.equal(read('outcome', 'nobody at home').outcome, 'Not available')
})

test('amounts are read whole or asked again', () => {
  for (const [said, n] of [['2 thousand 500', 2500], ['2 हज़ार 500', 2500], ['2 ஆயிரத்து 500', 2500], ['1 lakh', 100000], ['1.5 lakh', 150000], ['500 on the 15th', 500]]) assert.equal(read('amount', said)?.amount, n, said)
  for (const said of ['तीन सौ', 'पाँच हज़ार', 'साढ़े तीन हज़ार', 'one and a half thousand', '9876543210', 'no idea']) assert.equal(read('amount', said), null, said)
})

test('unclear dates are asked again', () => {
  for (const said of ['not tomorrow, Monday', 'last Monday', 'कल नहीं, सोमवार को']) assert.equal(read('payDate', said), null, said)
  for (const said of ['next week Monday', 'निकलने के बाद सोमवार', 'সকালে সোমবার']) assert.equal(read('payDate', said)?.payDate, '2027-01-04', said)
})

test('free speech does not record a payment that was denied', async () => {
  const { parseVisitReport } = await vite.ssrLoadModule('/src/services/ai/visitParser.ts')
  const parse = (said) => parseVisitReport(said, [], { now })
  for (const said of ['Not paid.', 'She has not paid.', 'She paid last week, nothing today.', 'Did not collect the 2000.']) {
    assert.equal(parse(said).outcome, null, said)
    assert.equal(parse(said).amountCollected, null, said)
  }
  assert.equal(parse('Paid 1.5 lakh by cheque.').amountCollected, 150000)
  assert.equal(parse('Paid 2 thousand 500 in cash.').amountCollected, 2500)
})
