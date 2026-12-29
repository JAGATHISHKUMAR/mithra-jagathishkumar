import { useEffect, useRef, useState } from 'react'

/** The parts of Google Identity Services (accounts.google.com/gsi/client) this button uses. */
type Gis = {
  accounts: {
    id: {
      initialize: (o: { client_id: string; callback: (r: { credential: string }) => void; ux_mode?: 'popup'; auto_select?: boolean; cancel_on_tap_outside?: boolean }) => void
      renderButton: (el: HTMLElement, o: Record<string, unknown>) => void
    }
  }
}
declare global {
  interface Window {
    google?: Gis
  }
}

const SRC = 'https://accounts.google.com/gsi/client'
let loading: Promise<void> | null = null
/** Google wants initialize() once per page; the button that is on screen receives the answer. */
let initialisedFor: string | null = null
let deliver: (credential: string) => void = () => undefined

function loadGis(): Promise<void> {
  if (window.google?.accounts?.id) return Promise.resolve()
  loading ??= new Promise<void>((resolve, reject) => {
    const s = document.createElement('script')
    s.src = SRC
    s.async = true
    s.onload = () => resolve()
    s.onerror = () => {
      loading = null
      s.remove()
      reject(new Error('Google sign-in did not load'))
    }
    document.head.appendChild(s)
  })
  return loading
}

/** Google's own "Continue with Google" button. It hands back an ID token, which the MITHRA server checks. */
export function GoogleButton({ clientId, onCredential }: { clientId: string; onCredential: (credential: string) => void }) {
  const box = useRef<HTMLDivElement>(null)
  const cb = useRef(onCredential)
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading')

  useEffect(() => {
    cb.current = onCredential
    deliver = (c) => cb.current(c)
  }, [onCredential])

  useEffect(() => {
    let alive = true
    loadGis()
      .then(() => {
        const el = box.current
        if (!alive || !el || !window.google) return
        if (initialisedFor !== clientId) {
          window.google.accounts.id.initialize({ client_id: clientId, callback: (r) => deliver(r.credential), ux_mode: 'popup', auto_select: false })
          initialisedFor = clientId
        }
        deliver = (c) => cb.current(c)
        window.google.accounts.id.renderButton(el, { type: 'standard', theme: 'outline', size: 'large', text: 'continue_with', shape: 'pill', logo_alignment: 'center', width: Math.min(400, Math.max(200, el.offsetWidth)) })
        setState('ready')
      })
      .catch(() => alive && setState('failed'))
    return () => {
      alive = false
    }
  }, [clientId])

  return (
    <div>
      <div ref={box} className="flex min-h-10 justify-center" aria-busy={state === 'loading' || undefined} />
      {state === 'loading' && <p className="text-center text-xs text-ink-500">Loading Google sign-in…</p>}
      {state === 'failed' && (
        <p role="status" className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
          Google sign-in could not load. Check your connection, or sign in another way below.
        </p>
      )}
    </div>
  )
}
