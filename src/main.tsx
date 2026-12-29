import { Capacitor } from '@capacitor/core'
import { StrictMode, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/inter'
import '@fontsource-variable/noto-sans-devanagari'
import '@fontsource-variable/space-grotesk'
import './styles/index.css'
import { pageKind } from './pageKind'
import { initNativeApp } from './platform/native'
import { registerServiceWorker } from './platform/pwa'

// The Android app is the product only: it starts on Today (or the sign-in), never on the website at /.
if (Capacitor.isNativePlatform() && window.location.pathname === '/') window.history.replaceState(null, '', '/today')

initNativeApp()
registerServiceWorker()

/** Each kind of page is its own download, so a visitor to the website does not fetch the whole app. */
async function page(): Promise<ReactNode> {
  const kind = pageKind(window.location.pathname)
  if (kind.name === 'optout') {
    const { OptOutPage } = await import('./modules/optout/OptOutPage')
    return <OptOutPage token={kind.token} />
  }
  if (kind.name === 'public-form') {
    const { PublicFormPage } = await import('./modules/publicform/PublicFormPage')
    return <PublicFormPage id={kind.id} />
  }
  if (kind.name === 'website') {
    const { default: Website } = await import('./website/Website')
    return <Website />
  }
  const { default: AppRoot } = await import('./AppRoot')
  return <AppRoot />
}

const root = createRoot(document.getElementById('root')!)
page().then(
  (node) => root.render(<StrictMode>{node}</StrictMode>),
  () =>
    // A part of the page could not be downloaded (offline before it was kept, or a new version was just published).
    root.render(
      <div role="alert" className="grid min-h-dvh place-items-center p-6 text-center">
        <div>
          <p>MITHRA could not be loaded. Check your connection.</p>
          <button type="button" className="mt-3 rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-medium text-white" onClick={() => window.location.reload()}>Try again</button>
        </div>
      </div>,
    ),
)
