import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { extractVisitReport } from '../server/ai.ts'
import { sarvamReady, transcribe } from '../server/sarvam.ts'

// Sarvam itself is not called: fetch is replaced, and the request is checked against the documented shape.
const realFetch = globalThis.fetch
const sent = []
const answer = (body, status = 200) => {
  globalThis.fetch = async (url, init) => {
    sent.push({ url: String(url), init })
    return new Response(JSON.stringify(body), { status })
  }
}
after(() => {
  globalThis.fetch = realFetch
  delete process.env.SARVAM_API_KEY
})

test('without a key Sarvam is off', () => {
  assert.equal(sarvamReady({}), false)
})

test('speech is sent as a file with the model and language', async () => {
  process.env.SARVAM_API_KEY = 'test-key'
  answer({ request_id: 'r', transcript: ' நாளை வருகிறேன் ', language_code: 'ta-IN' })
  const heard = await transcribe(Buffer.from('abc'), 'audio/webm', 'ta-IN')
  assert.deepEqual(heard, { text: 'நாளை வருகிறேன்', language: 'ta-IN' })
  const { url, init } = sent.at(-1)
  assert.equal(url, 'https://api.sarvam.ai/speech-to-text')
  assert.equal(init.headers['api-subscription-key'], 'test-key')
  assert.equal(init.body.get('model'), 'saaras:v4')
  assert.equal(init.body.get('language_code'), 'ta-IN')
})

test('a report is read into fields by the Sarvam model', async () => {
  process.env.SARVAM_API_KEY = 'test-key'
  const report = { customerId: 'C1', outcome: 'Promise to pay', paymentStatus: 'Not paid', amountCollected: null, promiseToPay: { date: '2027-01-04', amount: 500 }, customerFeedback: null, followUpDate: '2027-01-04', remarks: null }
  answer({ model: 'sarvam-105b', choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(report) } }] })
  const out = await extractVisitReport({ transcript: 'x', today: '2027-01-01', weekday: 'Friday', customers: [{ id: 'C1', name: 'A', locality: 'B' }], selectedCustomerId: 'C1' })
  assert.deepEqual(out.report, report)
  const body = JSON.parse(sent.at(-1).init.body)
  assert.equal(sent.at(-1).url, 'https://api.sarvam.ai/v2/chat/completions')
  assert.equal(body.model, 'sarvam-105b')
  assert.equal(body.response_format.type, 'json_schema')
})

test('a refused key is reported plainly', async () => {
  process.env.SARVAM_API_KEY = 'test-key'
  answer({ error: {} }, 403)
  await assert.rejects(() => transcribe(Buffer.from('abc'), 'audio/webm', 'hi-IN'), /rejected the server key/)
})
