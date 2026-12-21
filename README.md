# MITHRA · மித்ரா · मित्रा

**Intelligence on the Ground.** An AI-powered field operations copilot for microfinance institutions (prototype, PWA).

> All people, loans and tasks in this app are **synthetic demo data**. Localities and coordinates are real Bengaluru neighbourhoods.

## Setup

```bash
npm install
cp .env.example .env
npm run dev            # http://localhost:5173
npm run api            # optional, second terminal: MITHRA API on 127.0.0.1:8787 (Vite proxies /api)
```

- The browser sends Mappls requests through the Vercel server-side proxy; no Mappls credential is bundled into the site or APK. The production proxy is the default for local development and Android builds.
- In Vercel, configure `MAPPLS_SERVER_KEY` as a server-only environment variable (never prefix it with `VITE_`). Prefer a Mappls server-only `msk_…` key. The proxy also accepts a publishable `mpk_…` key, but that key remains publishable by nature.
- `VITE_MAPPLS_PUBLIC_KEY` is rejected at build time. For a custom proxy URL, set the non-secret `VITE_MAPPLS_PROXY_BASE`. For a custom site origin, add its exact origin to `MAPPLS_PROXY_ALLOWED_ORIGINS` in Vercel.
- The proxy allows only the app's map/search/routing endpoints and applies an in-memory per-client rate limit. It is not user authentication; use Vercel Firewall rate limits and provider quotas for stronger abuse protection.

## Search, 3D and immersive route view

Each map (Customer Map, Visit Planner, Branch dashboard) has:

- **Search**: Mappls World Autosuggest while typing, full Text Search on Enter (numbered results on the map). Results are biased to the officer's position and limited to places within 100 km when there are any. On the Customer Map, matching customers and group meetings (synthetic data) are listed first, and a found place can be routed to by road.
- **Map / Satellite** base map, and **3D**: a tilted camera with Mappls World 3D buildings. If satellite imagery is missing for an area, the map says so and stays on the street map.
- **Immersive 3D route view** (when a route is shown): a simulated drive along the Mappls route with the SDK's heading-up follow camera (`MapplsNavigation`, `simulate: true`), so the route stays in view between the buildings. It has play, pause, scrub, 4/8/16× speed and turn instructions from the route's steps, and circles the destination on arrival. This is a preview, not live navigation.

## AI and voice (Phase 5)

- **Voice report** (`/voice`): Web Speech API (Chrome/Edge; English, Tamil, Hindi) with typing as the fallback. The report is turned into editable fields (customer, outcome, payment status, amount collected, promise to pay, feedback, follow-up date, remarks). The officer reviews, fixes and confirms; incomplete reports are blocked with field-level messages. Saving adds the visit to Customer 360, can complete or move today's task, and can add a follow-up task (Undo available).
- **Extraction**: with an AI provider configured on the MITHRA API, `POST /api/ai/visit-report` (Claude, structured output validated against a schema). Otherwise, or if that call fails, a deterministic rule-based parser in the browser (`src/services/ai/visitParser.ts`, English only). The page always says which one produced the fields.
- **Briefing**: next-best-visit ranking stays rule-based with its reasons shown. With a provider, `POST /api/ai/briefing` only rephrases those same facts; the facts stay one click away.
- **Keys**: the AI key lives only in the server environment (`.env`, no `VITE_` prefix). Configure with `AI_PROVIDER`, `ANTHROPIC_API_KEY`, `AI_MODEL` (default `claude-opus-5-5`), `AI_EFFORT`. `GET /api/health` reports whether AI is configured.

## Branch manager dashboard (Phase 6)

`/manager`, desktop-first and responsive. All figures are counted from the task store and visit records (synthetic seed data plus changes made on this device), for today's work: tasks due today plus open overdue ones.

- **Operational overview**: officers, visits assigned, completed, pending (with overdue), group meetings, follow-ups.
- **Team activity**: per-officer stacked bars (completed, not started, in progress, overdue; colours checked for colour-blind separation) with a full numbers table; branch-wise table; today's visit reports.
- **Operational insights**: rule-based, each with the rule that produced it (overdue load, open promises to pay, workload gaps, past-due customers with nothing scheduled, open verifications and meetings).
- **Field map** (Mappls World): customers by visit status, officers' last reported positions (simulated demo data, always labelled "not live GPS"), the branch. Filters for branch, officer, status and officer positions live in the URL.

## New customer sourcing and onboarding

`/sourcing` (Sourcing & Onboarding in the menu). The demo has 11 synthetic leads; leads captured here are saved on this device for the day.

- **Pipeline**: New lead, Contacted, Interested, Application submitted, Dropped (with a reason). Funnel tiles filter the list. A map shows leads by stage next to existing customers and group meeting points. "Next steps" are rules, each with its reason.
- **New lead** (`/sourcing/new`; also "New customer" on Customers and "Add a referral" on Customer 360): name, mobile, source (customer or group referral, canvassing, walk-in, camp), referrer and notes. The home location comes from a map tap, a draggable pin, Mappls search or the officer's position. Mappls reverse geocoding fills in the address and DIGIPIN. Matching mobile numbers, or a similar name within 150 m, are flagged as possible duplicates. An optional follow-up task is added.
- **Onboarding** (`/sourcing/:id/onboard`), in five steps: applicant and household finances; group to join, ranked by two-wheeler road time from the home (Mappls Matrix); loan need with an indicative instalment; KYC documents seen and consents (no document numbers are stored); review. Submitting moves the lead to "Application submitted" and adds a home-verification task.
- **Eligibility checks on review**:
  - Household income up to ₹3,00,000 a year, and total loan repayments at most 50% of monthly household income. Both follow the RBI's 2022 Master Direction on microfinance loans; going over the 50% cap blocks submission.
  - Age 18–59, labelled as a demo branch policy.
  - The instalment estimate uses a stated demo rate (24% a year), not an offer.
- **Branch dashboard**: a "New customer sourcing" table shows leads per officer and stage.

## Mobile app: Android APK and installable PWA

The same app ships two ways. Both call the Vercel Mappls proxy; the Mappls key stays server-side.

### Android APK (Capacitor)

The app runs inside an Android WebView. In the app:

- Voice reports use the phone's speech recogniser.
- Location comes from the phone's GPS. When the phone is outside Bengaluru, the app falls back to a simulated demo location and labels it as such.
- The hardware back button goes back through pages; from the first page, it closes the app.

1. The phone and the PC must be on the same Wi-Fi. Run the API on the network with `npm run api:lan`. It listens on `0.0.0.0:8787`, has **no authentication**, and is meant for a trusted network only.
2. In `.env.android` (git-ignored), set `VITE_API_BASE=http://<PC's LAN IP>:8787`. Without it, the app still works and uses the rule-based fallbacks.
3. Build the APK. The build needs the Android SDK, and `JAVA_HOME` must point to a JDK 21, such as Android Studio's bundled one:
   ```
   set JAVA_HOME=C:\Program Files\Android\Android Studio\jbr
   npm run android:apk
   ```
   The APK is written to `android/app/build/outputs/apk/debug/app-debug.apk`.
4. To install it, either run `adb install -r android/app/build/outputs/apk/debug/app-debug.apk` (with USB debugging on), or copy the file to the phone and allow "install unknown apps". Allow the location and microphone permissions when the app asks.

After changing web code, `npm run build:android` refreshes the app's files, and `npm run android:apk` rebuilds the APK. The app identifier is `app.mithra.field`. The app loads from `https://localhost`; the proxy's default origin allowlist includes that WebView origin.

### PWA

The production build (`npm run build`) includes:

- a web manifest with icons and three shortcuts: Add new customer, Record visit and Today's tasks;
- a service worker (`public/sw.js`) that keeps the app shell available offline.

Requests to the API and to Mappls always go to the network.

Browsers allow service workers only on `https://` or on `localhost`. To install the PWA on a phone, serve the app over HTTPS; a plain `http://<LAN IP>` address works as a website but cannot be installed. When a browser offers installation, an "Install MITHRA app" button appears in the menu.

## Stack

React 19 · TypeScript · Vite · Tailwind CSS v4 · react-router · lucide-react · Express + `@anthropic-ai/sdk` (server) · Mappls World: `@mapplsworld/maps-gl` (map) and `@mapplsworld/sdk` (REST client, `https://api.mappls.world`). Not the legacy Mappls/MapmyIndia SDKs.

## Structure

```
src/
  components/ui/      design-system primitives (Card, StatCard, StatusPill…)
  components/map/     map search, Map/Satellite/3D controls, immersive route view
  layouts/            app shell: sidebar (desktop), top bar + bottom tabs (mobile)
  modules/            feature screens (dashboard, customers, customers/map)
  services/mappls/    Mappls World: config, map hook, REST client + cache, routing
                      (routes, optimize, matrix, isochrone), geocoding, error messages
  services/location/  browser geolocation
  services/ai/        rule-based briefing, visit-report parser, /api client with fallback
  services/voice/     speech hook: Web Speech in browsers, native recogniser in the app
  platform/           Android app (back button, status bar) and PWA (service worker, install)
  modules/manager/    branch dashboard: stats + insight rules, team chart, map
  modules/sourcing/   leads store, sourcing list + map, new lead, lead detail, onboarding wizard, rules
server/               MITHRA API (Express, Node 24 runs the .ts directly): health, AI endpoints
  data/               synthetic demo data + selectors
  types/ utils/ styles/
```

## Status

| Phase | Scope | State |
|---|---|---|
| 1 | Shell, design system, routing, responsive nav | Done |
| 2 | Mappls World map, synthetic markers, selection panel | Done |
| 3 | Task management, visit status updates (local, per day) | Done |
| 4 | Mappls geocoding, reverse geocoding, routing, matrix, optimisation, isochrone | Done (browser, publishable key) |
| 5 | Voice reporting, structured extraction, AI provider via backend | Done (AI path needs a provider key) |
| 6 | Branch manager dashboard: overview, team activity, insights, filterable map | Done |
| 7 | Validation: all pages at 1440/960/390, API failures (429, 401, 500, offline), loading and empty states, missing or secret key, map search, 3D and immersive view | Done |
| 8 | New customer sourcing (lead pipeline, capture, map) and onboarding application | Done |
| 9 | Mobile: Android APK (Capacitor; native speech, GPS, back button) and installable PWA (manifest, offline shell) | Done (debug APK, tested on an Android 14 emulator) |

## Mappls World APIs in use

| Feature | API | Where |
|---|---|---|
| Map, markers, routes, overlays | Maps SDK (`@mapplsworld/maps-gl`) | Customer Map, Visit Planner |
| Road time/distance to each stop | `POST /v1/matrix` | Visit Planner stop list |
| Best visit order | `POST /v1/routes/optimize` | Visit Planner |
| Road route, legs, manual order, list-order comparison | `POST /v1/routes` | Visit Planner, map "Route by road" |
| Reachable in 10/20 min | `POST /v1/isochrone` | Customer Map |
| Address of your position | `GET /v1/reverse` | Customer Map, Visit Planner |
| Verify customer location | `GET /v1/geocode` + `GET /v1/reverse` | Customer 360 |
| Lead location: address and DIGIPIN | `GET /v1/reverse` | New lead |
| Group ranking by road time | `POST /v1/matrix` | Onboarding |
| Place search | `GET /v1/search/autosuggest`, `GET /v1/search/text` | All maps |
| 3D buildings, satellite, immersive drive | Maps SDK layers, styles, `MapplsNavigation` (simulated) | All maps; immersive view on Customer Map and Visit Planner |

Identical requests are cached for 5 minutes (free plan: 60 requests/minute per key).
