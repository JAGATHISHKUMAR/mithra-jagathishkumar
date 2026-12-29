// Test-only: loaded into the private QA API with `node --import`. Replaces Date so a test can move the server's clock
// (sign-in expiry, midnight rollover, month ends) without waiting. The harness sends { type: 'clock', at: ISO | null }.
const RealDate = Date
let offset = 0
class FakeDate extends RealDate {
  constructor(...args) {
    if (args.length === 0) super(RealDate.now() + offset)
    else super(...args)
  }
  static now() {
    return RealDate.now() + offset
  }
}
globalThis.Date = FakeDate
process.on('message', (m) => {
  if (m && m.type === 'clock') {
    offset = m.at === null ? 0 : RealDate.parse(m.at) - RealDate.now()
    process.send?.({ type: 'clock-ok', now: new Date().toISOString() })
  }
})
