/**
 * Razorpay Standard Checkout in the browser. The server creates the order and gives the browser only the
 * publishable key id; the key secret never leaves the server. Checkout's result is sent back to the server,
 * which checks Razorpay's signature before the invoice counts as paid.
 */
const SCRIPT = 'https://checkout.razorpay.com/v1/checkout.js'

export type CheckoutOrder = {
  key_id: string
  mode: 'test' | 'live'
  order_id: string
  amount: number
  currency: string
  name: string
  description: string
  prefill: { name: string; email: string; contact: string }
  notes: Record<string, string>
}

export type CheckoutSuccess = { razorpay_payment_id: string; razorpay_order_id: string; razorpay_signature: string }

type RazorpayInstance = { open: () => void; on: (event: 'payment.failed', fn: (r: { error?: { description?: string; reason?: string } }) => void) => void }
type RazorpayCtor = new (options: Record<string, unknown>) => RazorpayInstance

let loading: Promise<RazorpayCtor> | null = null

function loadCheckout(): Promise<RazorpayCtor> {
  const w = window as unknown as { Razorpay?: RazorpayCtor }
  if (w.Razorpay) return Promise.resolve(w.Razorpay)
  loading ??= new Promise<RazorpayCtor>((resolve, reject) => {
    const s = document.createElement('script')
    s.src = SCRIPT
    s.async = true
    s.onload = () => (w.Razorpay ? resolve(w.Razorpay) : reject(new Error('Razorpay Checkout did not load.')))
    s.onerror = () => {
      loading = null
      s.remove()
      reject(new Error('Razorpay Checkout could not be loaded. Check the internet connection and try again.'))
    }
    document.head.appendChild(s)
  })
  return loading
}

export type CheckoutOutcome = { kind: 'paid'; result: CheckoutSuccess } | { kind: 'closed' } | { kind: 'failed'; message: string }

/** Open Checkout for an order; resolves when the customer pays, closes it, or a payment attempt fails. */
export async function openCheckout(order: CheckoutOrder): Promise<CheckoutOutcome> {
  const Razorpay = await loadCheckout()
  return new Promise<CheckoutOutcome>((resolve) => {
    let failed: string | null = null
    const rzp = new Razorpay({
      key: order.key_id,
      amount: order.amount,
      currency: order.currency,
      order_id: order.order_id,
      name: order.name,
      description: order.description,
      prefill: order.prefill,
      notes: order.notes,
      theme: { color: '#2f3fe0' },
      handler: (r: CheckoutSuccess) => resolve({ kind: 'paid', result: r }),
      modal: { ondismiss: () => resolve(failed ? { kind: 'failed', message: failed } : { kind: 'closed' }) },
    })
    // Checkout stays open after a failed attempt so the customer can retry; remember why for when they close it.
    rzp.on('payment.failed', (r) => {
      failed = r.error?.description ?? r.error?.reason ?? 'The payment did not go through.'
    })
    rzp.open()
  })
}
