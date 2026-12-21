import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

// The MITHRA API (server/index.ts, `npm run api`) holds provider keys; the browser reaches it through /api.
const api = { '/api': { target: `http://127.0.0.1:${process.env.API_PORT ?? 8787}`, changeOrigin: true } }

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  // VITE_ variables are copied into the JavaScript sent to browsers. A Mappls secret key there
  // would be published, so refuse to run or build with one.
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  if (env.VITE_MAPPLS_PUBLIC_KEY?.trim().startsWith('msk_')) {
    throw new Error('VITE_MAPPLS_PUBLIC_KEY holds a Mappls secret key (msk_). Use a publishable mpk_ key; secret keys must never be in VITE_ variables.')
  }
  return {
    // Vite DevTools (experimental) is off: its in-page panel and authorisation prompt cover the app.
    // To turn it back on for the dev server: devtools: { apply: 'serve' }
    devtools: false,
    plugins: [react(), tailwindcss()],
    server: { proxy: api },
    preview: { proxy: api },
  }
})
