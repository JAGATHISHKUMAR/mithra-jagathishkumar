import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

// The MITHRA API (server/index.ts, `npm run api`) holds provider keys; the browser reaches it through /api.
// That includes /api/mappls: the server forwards Mappls World calls with its key and counts them per customer.
const api = {
  // xfwd passes the real client address on, so the API can tell this computer from a phone on the network.
  '/api': { target: `http://127.0.0.1:${process.env.API_PORT ?? 8787}`, changeOrigin: true, xfwd: true },
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  if (env.VITE_MAPPLS_PUBLIC_KEY?.trim()) {
    throw new Error('VITE_MAPPLS_PUBLIC_KEY is no longer supported. Store the Mappls key in the server-only MAPPLS_SERVER_KEY environment variable.')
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
