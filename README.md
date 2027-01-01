# MITHRA · மித்ரா · मित्रा

**Intelligence on the Ground.** A field workforce platform for every industry, powered by Mappls World (prototype, PWA and Android).

One product for any team that works in the field: sales and distribution, field service, last-mile delivery, inspection and audit, pharma detailing, security patrols and microfinance collections. Each industry is a **module** (a template of objects, rules, workflows and screens). Whatever modules an organisation runs, its people get one field app: **Today**, **My work** and a **work map** list every task, order, job, delivery or inspection assigned to them. Managers get one **Team** view. Microfinance is one module among seven; its extra screens (customers, visit planner, sourcing, voice report, branch dashboard) appear only where it is installed.

> All people, loans, orders and tasks in this app are **synthetic demo data**. Localities and coordinates are real Bengaluru neighbourhoods. Without signing in you can explore the built-in **microfinance demo**; signed-in organisations only ever see their own records.

## Setup

```bash
npm install
cp .env.example .env
npm run dev            # http://localhost:5173
npm run api            # optional, second terminal: MITHRA API on 127.0.0.1:8787 (Vite proxies /api)
```

To run it as a hosted service (one process for the web app and the API), see **Hosting**.

- The browser sends Mappls requests through the Vercel server-side proxy; no Mappls credential is bundled into the site or APK. The production proxy is the default for local development and Android builds.
- In Vercel, configure `MAPPLS_SERVER_KEY` as a server-only environment variable (never prefix it with `VITE_`). Prefer a Mappls server-only `msk_…` key. The proxy also accepts a publishable `mpk_…` key, but that key remains publishable by nature. An optional second key, `MAPPLS_SERVER_KEY_BACKUP`, takes over while the first is out of quota or refused, and the first takes over again once it works (`withMapplsKey` in `api/mappls.ts`; the server's own calls use it too).
- `VITE_MAPPLS_PUBLIC_KEY` is rejected at build time. For a custom proxy URL, set the non-secret `VITE_MAPPLS_PROXY_BASE`. For a custom site origin, add its exact origin to `MAPPLS_PROXY_ALLOWED_ORIGINS` in Vercel.
- The proxy allows only the app's map/search/routing endpoints and applies an in-memory per-client rate limit. It is not user authentication; use Vercel Firewall rate limits and provider quotas for stronger abuse protection.

## Search, 3D and immersive route view

Each map (Customer Map, Visit Planner, Branch dashboard) has:

- **Search**: Mappls World Autosuggest while typing, full Text Search on Enter (numbered results on the map). Results are biased to the officer's position and limited to places within 100 km when there are any. On the Customer Map, matching customers and group meetings (synthetic data) are listed first, and a found place can be routed to by road.
- **Map / Satellite** base map, and **3D**: the Mappls World 3D World (`@mapplsworld/immersive`: terrain, satellite imagery, buildings, roads, trees, landmarks), opened over the same map with the same markers, routes and taps (`src/services/mappls/worldMap.ts`). The engine is loaded only when 3D is opened. The first time on a device takes up to a minute while its shaders compile. Built-in graphics chips start on the engine's light quality tier. Heatmaps and reachable areas are drawn on the flat map only. If the 3D World cannot open (quota used up, not reachable, no WebGL 2), the map tilts and raises its buildings instead, and says why. If satellite imagery is missing for an area, the map says so and stays on the street map.
- **Immersive 3D route view** (when a route is shown): a simulated drive through the 3D World, with the engine's chase camera behind the vehicle and the route laid on the road. `MapplsNavigation` (`simulate: true`) gives the position and turns. It sets off once the first street is drawn, has play, pause, scrub, 4/8/16× speed and turn instructions, and circles the destination on arrival. This is a preview, not live navigation.
- **Quota**: one 3D view asks for a few hundred tiles. The proxy sends them packed, and the browser keeps versioned tiles for a week, so a second look at the same place costs little. The proxy's limit is 1,500 requests a minute per address (`MAPPLS_PROXY_RATE_LIMIT`).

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

The same app ships two ways. Both reach Mappls World through a server-side proxy (the MITHRA API's `/api/mappls`, or the Vercel one); the Mappls key stays on the server.

### Android APK (Capacitor)

The app runs inside an Android WebView. In the app:

- Voice reports use the phone's speech recogniser.
- Location comes from the phone's GPS. When the phone is outside Bengaluru, the app falls back to a simulated demo location and labels it as such.
- The hardware back button goes back through pages; from the first page, it closes the app.
- **Work day tracking**: between Start day and End day, a native foreground service records the position, also with the screen off (see **Work day, travel claims and incentives**). An "On duty" notification shows the whole time.
- The app is for field users and managers (including HR and head office). Org admins and the Console are web only: in the app they are told to use a browser.

1. The phone and the PC must be on the same Wi-Fi. Run the API on the network with `npm run api:lan`. It listens on `0.0.0.0:8787` over plain HTTP, so use it on a trusted network only. Every request still needs a signed-in user (see Sign-in and roles).
2. In `.env.android` (git-ignored), set `VITE_API_BASE=http://<PC's LAN IP>:8787`. Without it, the app still works and uses the rule-based fallbacks.
3. Build the APK. The build needs the Android SDK and a JDK 21. `npm run android:apk` runs the Gradle wrapper from any shell (cmd, PowerShell or Git Bash) through `scripts/gradle.mjs`. If `JAVA_HOME` is not set, it uses Android Studio's bundled JDK when it finds it:
   ```
   npm run android:apk
   ```
   The APK is written to `android/app/build/outputs/apk/debug/app-debug.apk`.
4. To install it, either run `adb install -r android/app/build/outputs/apk/debug/app-debug.apk` (with USB debugging on), or copy the file to the phone and allow "install unknown apps". Allow the location, microphone and notification permissions when the app asks. For work-day tracking, choose location **While using the app**; the foreground service keeps that access with the screen off, so "Allow all the time" is not needed.

After changing web code, `npm run build:android` refreshes the app's files, and `npm run android:apk` rebuilds the APK. The app identifier is `app.mithra.field`. The app loads from `https://localhost`; the proxy's default origin allowlist includes that WebView origin.

**Release APK (to hand out).** The debug APK above is for testing. For people outside the team, build a signed release:

1. Create a signing key once, and keep it and its passwords safe and backed up: every later update must be signed with the same key, or phones refuse to install it.
   ```
   keytool -genkeypair -v -keystore android/mithra-release.jks -alias mithra -keyalg RSA -keysize 2048 -validity 10000
   ```
2. Copy `android/keystore.properties.example` to `android/keystore.properties` and fill in the passwords. Both files with secrets are git-ignored. On a build server, set `MITHRA_KEYSTORE`, `MITHRA_KEYSTORE_PASSWORD`, `MITHRA_KEY_ALIAS` and `MITHRA_KEY_PASSWORD` instead.
3. Point the app at the hosted server: in `.env.android`, set `VITE_API_BASE=https://<your MITHRA address>`. Add `https://localhost` to that server's `MAPPLS_PROXY_ALLOWED_ORIGINS` only if you changed the default list.
4. Build: `set MITHRA_VERSION_CODE=2` (raise it for every release), then `npm run android:release`. The APK is `android/app/build/outputs/apk/release/app-release.apk`.

Without a key, the release build still runs but produces an unsigned APK that cannot be installed.

**Icons and splash screen.** The launcher icons (normal, round, and the adaptive icon on a `#1F57F5` background), the splash screens and the PWA icons are all drawn from the MITHRA logo in `public/favicon.svg`: the blue tile with the white M and the map pin.

### PWA

The production build (`npm run build`) includes:

- a web manifest with icons and three shortcuts: Add new customer, Record visit and Today's tasks;
- a service worker (`public/sw.js`) that keeps the app shell available offline.

Requests to the API and to Mappls always go to the network.

Browsers allow service workers only on `https://` or on `localhost`. To install the PWA on a phone, serve the app over HTTPS; a plain `http://<LAN IP>` address works as a website but cannot be installed. When a browser offers installation, an "Install MITHRA app" button appears in the menu.

## Hosting

One Node process serves the whole site: the built web app, the API, and the Mappls proxy.

```bash
npm ci
npm run build
npm start                      # web app and API on API_HOST:API_PORT (default 127.0.0.1:8787)
npm run operator -- --name "Full name" --username login.name     # first operator (Super Admin)
```

Or with Docker (the image holds no secrets; the database lives in the `/data` volume):

```bash
docker build -t mithra .
docker run -d --name mithra -p 8787:8787 -v mithra-data:/data --env-file .env mithra
docker exec -it mithra npm run operator -- --name "Full name" --username login.name
```

**Hosting on Render.** `render.yaml` describes the service: this Dockerfile, a 1 GB disk for the database, and one instance. It needs a paid plan, because free Render services have no disk.

1. In Render, choose **New > Blueprint**, connect this repository and pick the `workmate-platform` branch.
2. Enter `MAPPLS_SERVER_KEY` and `MAPPLS_SERVER_KEY_BACKUP` when asked, then choose **Deploy Blueprint**.
3. When the service is live, open its **Shell** and create the operator: `cd /app && npm run operator -- --name "Full name" --username login.name`.
4. Sign in at the service's address. For your own domain, also set `PUBLIC_URL` and `MAPPLS_PROXY_ALLOWED_ORIGINS`.

Anyone who finds the site can create an account until an operator switches self sign-up off (Console > Plans), or the service runs with `SELF_SIGNUP=off`.

**The first operator.** On a hosted server, nobody can open the app on the server's own computer, so create the operator with `npm run operator` on the server (inside the container with Docker). It asks for a password without showing it. With `--email` or `--phone`, the password can be left empty and the operator signs in with Google or an SMS code. Then continue in the Super Admin console as in **Sign-in and roles**.

**What the site needs**

- **HTTPS.** Put a proxy that terminates HTTPS in front (Caddy, nginx, or a cloud load balancer) and forward to the server. Google sign-in, location, the microphone, the service worker and installing the PWA all need HTTPS. Set `TRUST_PROXY` to the proxy's hop count or address range, so sign-in throttles and SMS limits see real client addresses.
- **Mappls.** `MAPPLS_SERVER_KEY` on the server, and the site's address in `MAPPLS_PROXY_ALLOWED_ORIGINS` (for example `https://mithra.example.com`).
- **Sign-in.** If you use Google, add the site's address to the Google client's *Authorised JavaScript origins*. For SMS, set `SMS_PROVIDER=twilio` and its credentials. `NODE_ENV=production` (set by the Docker image) refuses the test-only `SMS_PROVIDER=log`.
- **The Android app.** Its default CORS origins (`API_CORS_ORIGINS`) already allow the app. Build it with `VITE_API_BASE` set to the site's address (see the release APK steps).
- **Backups.** Everything is in one SQLite file (`PLATFORM_DB`, `/data/mithra.db` in Docker). Back it up with the server stopped, or with `sqlite3 mithra.db ".backup copy.db"`.

The server sends `X-Content-Type-Options`, `X-Frame-Options: DENY` and `Referrer-Policy` headers, and HSTS on HTTPS. Hashed files under `/assets` are cached for a year; `index.html`, the service worker and the manifest are checked on every load, so a new release reaches people at their next visit.

**Limits.** One server process with one database file: it does not run as several copies behind a load balancer. Sessions, sign-in throttles and SMS limits are per process. The Vercel deployment still hosts only the Mappls proxy.

Code: `server/index.ts` (`--serve-web`, `TRUST_PROXY`), `server/cli.ts`, `Dockerfile`, `.dockerignore`.

## Platform core: objects, forms, maps, changesets

MITHRA is now a configurable field platform (following the Workmate AI Platform Product Bible, chapters 7, 8, 13 and 16). The microfinance screens above are one use of it. The **BFSI Field Collection** template installs field officers, groups, borrowers, field tasks and collection visits as platform objects, and the field screens run on those records.

Run the API (`npm run api`) next to the app, then open **Studio**:

1. **Templates → Install** shows the plan for the template's changes. Tick the warnings, then **Publish**.
2. **Add sample records** loads clearly labelled synthetic borrowers and visits.
3. Records live under **All records** (`/o`) and in each app (`/apps/:app`). Every object gets:
   - a generated list with views, search and a table/map toggle (Mappls World map for location-aware objects);
   - a detail page with related lists, field history, delete with Undo, and restore;
   - a generated form with "Show when" rules, validation rules (WEL expressions), a Mappls location picker, and lookups.
4. **Studio → Objects** creates objects and fields and edits forms (with live preview), list views, validation rules and settings. Changes are staged in a draft changeset; nothing goes live until **Review & publish**. Each published changeset can be **rolled back**, and rollback is itself a changeset. Every change is in the **Audit log**.

Rules the server enforces:

- `mw__` (Mappls World) names are reserved for the components a module ships. New components get `c__`. Deleted names are never reused.
- Older databases used `wm__`. On first start the server renames every `wm__` name to `mw__` once, inside one transaction, and records it in `server_setting` (`namespace_mw`). It then gives each saved setup version a new fingerprint (`namespace_mw_hash`), so devices download the renamed setup instead of keeping their cached copy. The app's cache key is now `mithra.snapshot.v2`. Rebuild the Android APK to pick this up.
- Published datatypes can only widen.
- Edits use version checks: `If-Match` returns `409 STALE_RECORD` with the current record.
- Errors come back as `{code, message, issues[], remediation}`.

| What | Where |
|---|---|
| Shared metadata, WEL language, record validation | `shared/` (used by both browser and server) |
| SQLite store (`node:sqlite`), registry, changesets, data API, templates | `server/platform/`, mounted at `/api/v1` |
| Database file | `server/data/mithra.db` (git-ignored). Override with `PLATFORM_DB=/path/to.db` |
| Studio UI / generated record UI | `src/modules/studio/`, `src/modules/records/` |
| Field screens ⇄ platform records | `src/data/platformFieldData.ts` (read and map, write back), `src/data/FieldDataProvider.tsx` (load, device copy, fallback) |
| Synthetic dataset (template sample records and the built-in fallback) | `shared/demoData.ts` |

**Field screens on platform records.** Dashboard, Customer Map, Visit Planner, Customers, Tasks, Voice Report and the Branch dashboard read the template's records:

- Completing or rescheduling a task updates its field task record.
- A confirmed voice report creates a collection visit, with the payment mode, the officer and the promise-to-pay date.
- A follow-up becomes a new field task.
- Records changed in Studio or on the record pages are re-read when you come back to the field screens.
- A save the server refuses is shown in a red banner, and the screens re-read the saved records.

Where the data comes from, as the banner at the top of the field screens shows:

| Situation | Data shown | Where changes go |
|---|---|---|
| Template installed, server reachable | Platform records | Saved to MITHRA |
| Server not reachable | The copy of the records this device saved last | Kept on the device for today, not sent |
| Template not installed | Built-in synthetic data | Kept on the device for today |

## Sign-in and roles

Every platform and AI request needs a signed-in user. Only `/api/health` and the sign-in endpoints are open.

**Four portals, four links.** Each kind of person has their own address and sign-in page. Each page lets in only the people it is for. The server checks this too, so an operator's account works only in the Console.

| Link | Portal | For | Who can sign in | Starts on |
|---|---|---|---|---|
| `/console` | MITHRA Console | MITHRA staff at Mappls World: customer accounts, plans, billing and usage | Operators and finance | Dashboard |
| `/admin` | MITHRA Admin | The customer's own admin, who sets up the organisation: modules, people, plan | Org admins | Admin overview with the Get started checklist |
| `/manage` | MITHRA Manager | Managers who run the field team: work, approvals, records, live map, attendance, claims and incentives | Branch managers, head office, HR, org admins | Team |
| `/field` | MITHRA Field | The people in the field: today's work, the work day, visits, the map, claims | Field users, managers, head office, HR, org admins | Today |

**Roles.** Org admin (sets up the organisation; web only), branch manager, head office, HR, and field officer. Head office and HR are manager roles with a full licence; they use the web app and the phone app. HR (and the org admin) also pay claims and incentives and change the pay settings. Admins can rename every role under Names & terms. The Console and Admin portals are web only: the phone app tells an org admin or operator to use a browser.

- The Android app is MITHRA Field, and the installed PWA opens at `/field`.
- `/signin` is a general sign-in for any customer role, with links to the three customer portals. It does not advertise the Console.
- **Wrong page:** someone who signs in on the wrong page is told which portal is theirs and given a link to it. Someone already signed in who opens another portal's link sees whose page it is, with a button to their own portal or to sign out.
- **Signing out:** on a portal's pages it returns to that portal's link. When a session ends, the sign-in of the page you were on is shown.
- **Handing out links:** the Console's Customers page lists the links. The operator gives a new customer's admin the Admin link, and the toast after creating a customer or adding an admin includes it. The admin's **Users** page lists the Field, Manager and Admin links, and the toast after adding a person names their link.
- The API takes an optional `portal` (`console`, `admin`, `manager` or `field`) on `/auth/login`, `/auth/google` and `/auth/phone/verify`. A person whose role does not fit gets 403 `WRONG_PORTAL`, with their own portal in `current`.

Code: `shared/portals.ts`, `src/services/auth/portal.ts`, `src/modules/auth/WrongPortal.tsx`, `src/modules/auth/SignInLinks.tsx`.

**First start: one path.** MITHRA is run as a service: MITHRA's operator creates each customer organisation, and the customer's admin sets it up.

1. **Operator.** On a server with no users, open the app in a browser on the computer that runs the server (http://localhost:5174/signin). It shows **Set up MITHRA**: enter a name, username and password to create the MITHRA operator, and you land in the Super Admin console. This works once. On a hosted server, run `npm run operator` there instead (see **Hosting**).
2. **Customer and admin.** In the console, **New customer** asks for the company name, its contact person (who becomes the first org admin: name, mobile, email, username, password) and its one industry, then the plan. **Set up the industry now** (ticked by default) publishes that industry's forms, workflow, rules and app as the account is created, so the admin starts with them ready; untick it to let the admin review the module first. To give an existing customer (including the built-in demo organisation) an admin, open the customer and use **Add an org admin**. Both need a reason, which the customer can read in their audit log.
3. **Or the company signs itself up.** The MITHRA Admin sign-in page (`/admin`) has **Create an account**: company name, the person signing up (who becomes the org admin), an optional mobile number and work email, the one industry, and a username and password. The server creates the customer on the **Trial** plan (its days and licences), sets the industry up, and signs the person in to Admin at once. The customer appears under Customers, and the operator log records it as a self sign-up. Operators switch this off or on under **Console → Plans → Self sign-up** (with a reason), or for good with `SELF_SIGNUP=off` on the server. At most 5 new accounts an hour come from one network address. There is no email or mobile verification yet.
4. **Admin → Setup.** The admin signs in and Admin → Overview shows **Continue setup** with the next step. Setup has five steps: the industry (done when it was set up), the team in bulk with their sign-ins and first passwords (typed or pasted from a sheet, downloadable as CSV), clients imported from a CSV or pasted rows (columns matched by name, checked before anything is saved), the automations that came with the industry, and go live (plan the first piece of work, share the sign-in links). The setup assistant beside it gives the next step and why, answers how-to questions, and sends change requests to the AI Builder for review.

Setup works only from the server's computer, so a phone or another computer on the network cannot claim the server first. Other devices show "MITHRA is not set up yet". The dev and preview servers pass the real client address to the API (`xfwd` in `vite.config.ts`). If you put another proxy in front of the API, it must append the client address to `X-Forwarded-For` too. A server set up before this change, with an org admin but no operator, keeps working; its sign-in screen offers **Create the operator (Super Admin) account** on that computer until an operator exists.

**Adding people.** Go to **Admin → Users → Add person**. Give each person a username, a role, and at least one way to sign in: a first password (hand it over privately), the email of their Google account, or their mobile number. A field officer must be linked to their field-team member, so install a module and add the team first. Operators give a customer's admin the same choices.

**Meetings with clients.** Anyone signed in opens **Meetings** (Team and Field navigation) and schedules one: a title, the date and time (IST), how long, and how: a video call (paste a Google Meet, Microsoft Teams, Zoom, Webex or WhatsApp link, which is recognised from the address, or make a free Jitsi Meet link), in person (the client's map location is used when they have one) or a phone call. The client is found by name among the organisation's client records (borrowers, outlets, sites…), or typed in as a new one, and gets the invite by the ways ticked:

- **E-mail**: a real calendar invite (RFC 5545 `.ics`, `METHOD:REQUEST`) that Gmail, Outlook and phone calendars add with Accept / Decline. A change sends the same event with the next sequence number, so their calendar moves it; a cancellation sends `METHOD:CANCEL`. Needs `EMAIL_PROVIDER=sendgrid` (with `SENDGRID_API_KEY` and `EMAIL_FROM`).
- **WhatsApp / SMS**: the time, the link or place, and an **add to calendar** link (signed, no sign-in needed, only when `PUBLIC_URL` is set), plus a reminder before it starts (15 min, 1 hour or 1 day). A new time replaces a reminder not yet sent. Needs `WHATSAPP_PROVIDER` / `SMS_PROVIDER`.

The team members invited get it in their MITHRA inbox (and push or e-mail by their own preferences) and can add it to their own calendar. Client messages follow the customer-message rules: never from the sandbox, not to anyone who asked to stop, each with a stop link. Field users see only meetings they organise or are in; managers, head office, HR and admins see all; only the organiser or a manager can change or cancel one. MITHRA does not create Google Meet or Teams rooms itself (that needs a Google Workspace or Microsoft 365 connection); it carries the link you paste.

**Roles & access.** Only the org admin maps what each role may do, under **Admin → Users → Roles & access** (also linked from Users). For every record type (customers, borrowers, outlets, sites, tasks, work orders, visits, the team list and the rest) a role gets **see**, **add**, **edit** and **remove**, each at *no*, *their own* or *all*. *Their own* means assigned to them (through their team record, or the work item's assignee) or added by them; for removing, only records they added. A role also gets team screens: team tracking (work days, attendance, live map), approving claims, team incentives, pay, reports and every meeting. One row covers record types added later.

- The five sign-in roles start as MITHRA has always worked (field users: their own; everyone else: all), and the admin can change any of them except **Org admin**, which always has full access so the organisation cannot lock itself out.
- **Custom roles** (for example *Auditor* or *Collections supervisor*) are built on a sign-in role, which still decides the app they use, their licence and their workflow approval steps; the admin gives people a custom role on the same page.
- The server enforces it on every read and write: record lists, record pages, counts, maps, reports and their drill-downs, lookups (nobody can link to what they cannot see; links they did not change still save), the approvals inbox, the work list, meetings, imports, and team screens. Workflow actions follow the workflow's own roles. Screens hide what would be refused (navigation entries, New / Edit / Delete buttons, record types with no access). Every change is in the audit log.
- Not yet: limits by branch or region (there is no branch hierarchy yet), per-field access, and access for keys of other systems beyond their own record types.

**Ways to sign in.** Nobody signs themselves up: an admin or operator adds each person first, and they then sign in with what was set for them.

| Way | How it works | Set up on the server |
|---|---|---|
| Username and password | As before. | Always on, unless `AUTH_METHODS` leaves it out. |
| Google | **Continue with Google** on the sign-in screen. The server checks Google's signed token (RS256, against Google's published keys) and that Google has verified the email. The person's Google email must match the one on their account; the first sign-in links that Google account. | `GOOGLE_CLIENT_ID` (an OAuth client of type *Web application*). Add every address the app is opened from to its *Authorised JavaScript origins*. |
| Mobile number | **Sign in with mobile number**: a 6-digit code is sent by SMS. Ten-digit Indian numbers get +91. | `SMS_PROVIDER=twilio` with `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` and `TWILIO_FROM` or `TWILIO_MESSAGING_SERVICE_SID`. To send SMS in India, the sender and message template must be registered on DLT. For testing, `SMS_PROVIDER=log` prints the code in the server window (refused when `NODE_ENV=production`). |

`AUTH_METHODS` (for example `password,google,phone`) turns ways on or off; by default every configured way is on. **Users** shows each person's ways in a *Signs in with* column. Emails and mobile numbers are unique across all organisations, because the sign-in screen does not ask which organisation you belong to.

Codes expire after 5 minutes and allow 5 tries. A number can ask for a new code after 30 seconds, at most 3 times in 15 minutes, and one address at most 10 times. The screen answers the same whether or not the number belongs to someone, so it cannot be used to find out who has an account. Changing someone's email or mobile number ends their sessions; changing the email also unlinks their Google account. Nobody can be left without a way in.

The Android app shows only the mobile number and password, because Google does not allow its sign-in inside an app's web view.

**Mappls World sign-in comes later.** It is planned as the one sign-in for MITHRA, and is waiting for Mappls World to offer it. Google and SMS are stand-ins: each is a row in `app_identity` linked to the user, so a Mappls World identity can be added the same way and the others switched off with `AUTH_METHODS`.

| Role | Can see and do |
|---|---|
| Org admin | Everything: Studio, templates, changesets, audit log, users, all records |
| Branch manager | Every officer's records and the branch dashboard. No configuration. Chooses whose day the field screens show. |
| Field officer | Only records whose *Field officer* lookup is their own officer record (borrowers, groups, tasks, visits). New records are assigned to them. They cannot reassign records, change officer records, or delete records someone else created. |

The server enforces all of this on every request. Records outside a field officer's scope answer 404, so their existence is not disclosed. The app hides pages and links a role cannot use.

**Workspaces.** The app has three workspaces, each with its own menu. People who can use more than one switch between them at the top of the sidebar, or under **More** on a phone.

| Workspace | For | Menu |
|---|---|---|
| Field | Field officers (only this one), and managers or admins checking someone's day | Today, My work, Map, My approvals; with the BFSI module also a Microfinance section (Collection briefing, Customers, Customer Map, Visit Planner, Sourcing, Voice) |
| Team | Branch managers and org admins; they start here after signing in | Team, Approvals, All records; Branch Dashboard with BFSI |
| Admin | Org admins | Overview (with the Get started checklist), Industry, Forms, Record types, Apps, Workflows & rules, Integrations, Users, Publish history, Audit log |

In the field app, a manager or admin sees "*Officer*'s day" and chooses the officer, instead of being greeted by an officer's name.

Code: `src/layouts/nav.ts` (workspaces and menus), `src/layouts/useWorkspace.ts`.

How it works:

- Passwords are stored as scrypt hashes with a per-user salt.
- A session is a random bearer token, valid for 30 days. Only its SHA-256 is stored.
- Sign out, switching an account off, a password reset, or a change of role or officer link ends that person's sessions.
- Five wrong passwords lock a username for 15 minutes.
- Sign-in codes are stored only as hashes, and are used once.
- Every write records who made it: `created_by`, `updated_by`, record history, and the audit log, which shows names.
- Signing out removes this device's copy of that person's field data.

**No server?** If the server can't be reached (it isn't running, or you are on the Vercel site, which has no platform API), the sign-in screen offers **Explore with built-in demo data**. This uses synthetic data only, keeps changes on the device, and shows no platform pages.

Code: `server/platform/auth.ts` (users, sessions, middleware), `server/platform/identity.ts` (Google token check, SMS codes, phone numbers), the row scope in `server/platform/data.ts` (`scopeOf`), and `src/services/auth/` with `src/modules/auth/SignInScreen.tsx` and `src/modules/studio/UsersPage.tsx`.

**Limits of this slice**

- No Mappls World sign-in yet (see above), and no self-service password reset. An org admin sets new passwords, and there is no screen yet for changing your own (the API has `POST /api/v1/auth/password`).
- SMS goes through Twilio only. Other SMS gateways need a small adapter in `server/platform/identity.ts`.
- Run the API behind HTTPS whenever it is reachable beyond your own machine (see **Hosting**). `npm run api:lan` serves plain HTTP on your LAN.
- The Vercel deployment hosts only the Mappls proxy (`api/mappls.ts`). There, platform pages show "server not reachable" unless the API runs somewhere the site can reach.
- **Changes made offline are not synced.** They stay on the device and are not sent when the server is back. An offline outbox is still to build.
- **Field writes don't check for conflicts.** Task and visit writes from the field screens are last-write-wins. The record pages do check, with If-Match.
- **Sourcing leads stay on the device.** Leads and their verification tasks are not platform records yet.
- **There is one branch.** It is fixed in `shared/demoData.ts`. Branch managers see every officer; there is no per-branch scoping yet.

## Workflows and approvals

A workflow is a metadata component (`type: "workflow"`) that turns one picklist field of an object into a state machine. It lists the states (each **open**, **in progress** or **closed**) and the named actions between them. An action can:

- ask for fields (they are filled in its dialog),
- need a WEL condition (`guard`) with a message for when it fails,
- be limited to roles,
- need a comment,
- start an **approval** with up to five steps. Each step names the roles that may decide it, an optional WEL condition (checked when the request is submitted) and an SLA in hours.

The BFSI template ships one: **Waiver request → Waiver approval**. Submitting needs a reason. The branch manager (or an org admin) reviews every request within 24 h. Head office (org admin) also approves above ₹10,000, within 48 h. A request can be withdrawn while it waits, and a rejected or withdrawn request can be reopened as a draft.

**Rules the server enforces**

- The state field changes only through actions. New records start in the first state. Forms show it read-only.
- While a request waits, the record is locked: no edits or deletion until it is decided or withdrawn.
- Every step is decided by a different person: whoever approved one step cannot take another, not by standing in and not by being handed it. If nobody else can take the next step (an account with one org admin), the request stays on the approver's list marked to be handed on. Expense claims follow the same rule: whoever approved as the manager does not approve for finance, unless the account has nobody else in finance.
- After approval or closing, what was decided stays decided (`server/platform/settled.ts`): a closed or approved record's filled fields cannot change (blank ones can still be filled, and it can be handed to someone else), and past a guarded step the fields that step checked are locked. So an order confirmed because it was small cannot be raised afterwards. Such a record cannot be deleted either. An org admin can still correct it, and sending it back to draft opens it again.
- A field can be marked **Only managers can change it** (Admin → Record types → Fields): shop credit limits, cash on delivery and borrower balances are.
- Nobody decides a request they submitted. A rejection needs a reason. Two people cannot decide the same step: the second gets "someone else decided this step first".
- A request keeps the steps it started with. Changing or deleting the workflow later shows a plan warning about waiting requests (deleting withdraws them).
- Every move is in the record history with its comment; every decision is in an append-only log.

**Plan checks.** The state field must be a picklist that holds every state. Actions may only name known states. Every state must be reachable from the first one, and every open state must be able to reach a closed one. Guards and step conditions must be valid WEL, and each object has at most one workflow.

**Where to see it**

- The record page shows the status, the actions you may take (and why others are unavailable), the waiting request with its steps, deadline and decisions, and earlier requests.
- **Approvals** (in the nav for every signed-in user) has *Waiting for me*, *Submitted by me* and *All requests*. Overdue requests come first.
- **Studio → Objects → (object) → Workflow** shows the workflow read-only.

API: `GET /api/v1/data/{object}/{id}/workflow`, `POST /api/v1/data/{object}/{id}/transitions/{name}` with `{ values?, comment?, expected_version? }`, `GET /api/v1/approvals?box=mine|submitted|all`, `POST /api/v1/approvals/{id}/decide` with `{ decision: "approve" | "reject", comment? }`.

Code: `shared/metadata.ts` (`WorkflowDef`), the plan checks in `server/platform/registry.ts` (`checkWorkflow`), `server/platform/workflow.ts`, and `src/modules/records/WorkflowPanel.tsx` with `src/modules/approvals/`.

**Limits of this slice**

- Workflows cannot be edited in the Studio yet. They come with templates or through the Metadata API (stage a `workflow` component in a changeset).
- A missed SLA does nothing by itself. To act on one, add an automation with the "An approval misses its deadline" trigger (see Automations).
- There are no notifications: approvers see requests in their Approvals inbox.
- Branch managers approve for the whole (single) branch.

## Automations

An automation is a metadata component (`type: "automation"`) on one object: **when** something happens, **only if** a WEL condition holds, **then** run steps in order. It is staged, planned and published like any other change.

**Triggers:** a record is created, changed or deleted; a record enters a workflow state; an approval misses its deadline; a daily schedule (India time, at most 500 records a run); or a button on the record page (optionally limited to roles).

**Steps:** update the record, create a related record, run a workflow action, or add a note to the record history. Each value is either fixed or a WEL formula. The state field can only move through a workflow action.

**Safety rails**

- *If a step fails* is either **stop and undo everything** (the record change that started it is kept, the automation's own changes are rolled back) or **carry on**.
- One automation cannot start itself again unless "may start itself" is ticked (plan warning). Chains of automations stop after 5 steps.
- Budgets: 500 runs per automation and 5,000 per organisation per day. Runs over budget wait in the run log and can be replayed.
- Sample data and template installs do not start automations.
- Automations run as "Automation: <name>" and show up under that name in record history and the audit log.

**Plan checks.** Fields and states must exist, WEL must compile, required fields of a created record must be set, deadline triggers need an approval step with an SLA. The plan also does a **dry run** on the records stored now ("the condition holds for 12 of 40") and warns when one automation's changes can start another.

**Where to see it**

- **Studio → Objects → (object) → Automations** to create, change or delete them.
- **Automations** in the admin nav: every automation with today's runs, skipped and failed counts, budget use, and a switch to turn it off (needs a reason, goes in the audit log).
- **Automations → Run log**: what started each run, whether the condition held, what each step did, and why it failed. Failed, deferred or halted runs can be replayed once with the original event.
- Record pages show the automation buttons for that record.

API: `GET /api/v1/automations`, `POST /api/v1/automations/{key}/switch` with `{ on, reason? }`, `GET /api/v1/automations/runs?automation=&status=attention|acted|…&record_id=`, `GET /api/v1/automations/runs/{id}`, `POST /api/v1/automations/runs/{id}/replay`, `GET /api/v1/data/{object}/{id}/buttons`, `POST /api/v1/data/{object}/{id}/buttons/{name}`.

Code: `shared/metadata.ts` (`AutomationDef`), `checkAutomation` and the dry run in `server/platform/registry.ts`, `server/platform/automation.ts` (queue, runner, sweeper, run log), and `src/modules/studio/AutomationsTab.tsx` and `AutomationsPage.tsx`.

**Limits of this slice**

- Location (geofence) triggers came later (progress row 47); they use only positions from a tracked work day.
- No outgoing webhooks, emails, SMS or push notifications, and no AI steps.
- Schedules and deadlines are checked every 30 seconds while the API runs; a schedule missed while the server was down runs once when it is back, the same day only.

## AI Builder

**Admin → AI Builder** turns a request in plain words into a staged change, and answers questions about the setup. It works at autonomy level L1: it only stages changes, and a person reviews and publishes them as usual.

**Build or change**

1. Type what you want, for example "Add a priority field to tasks" or "We are a solar installer with site surveys". Example chips show what it understands.
2. **Here's what I understood** shows the reading before anything is staged: what kind of change it is, the facts it picked up, the words it will use, and what is **not possible yet** (geofences, webhooks, pivots, messages to customers, deleting things). **Not right, change it** goes back to the text.
3. **Stage this change**. The result says what will happen after you publish, which assumptions to check, and what was left out. **Review and publish** opens the changeset.

There are three modes:

- **Start from a template.** For an organisation with nothing installed, it proposes the closest industry template and stages it (**Stage the X template**). It does not invent a new data model when a template fits.
- **Change.** It writes the components, validates them like any staged change, and corrects itself up to 3 times. Attempts that fail are thrown away. If the last one still fails, the draft is kept and marked **needs your attention**, with the problems listed.
- **Ask about your setup** (second tab). Answers cite the objects, fields and workflows they are based on; each one links to its page. It declines questions it cannot answer from the setup.

**AI or rules.** With an AI provider on the server (`ANTHROPIC_API_KEY`), the AI reads the request, writes the components against the metadata schema, and answers questions. Without one, or when the AI fails, rules take over: keyword matching for templates, a small grammar for changes (add a field to an object, make a field required, create an object with fields), and search for questions. The page says which one is working. Each AI call is recorded for the organisation (not billed or limited).

**Traceability.** Changes are staged by "AI Builder for <name>", and show under that name in changesets and the audit log. Studio names (`c__`) stay reserved for people. **Recent requests** lists each request and what happened to it: published as staged, published after you changed it, waiting for review, or rolled back. A quality line counts these.

API: `GET /api/v1/builder/status`, `POST /api/v1/builder/understand` with `{ prompt }`, `POST /api/v1/builder/runs/{id}/stage`, `POST /api/v1/builder/explain` with `{ question }`, `GET /api/v1/builder/runs`, `GET /api/v1/builder/runs/{id}`. Org admins only.

Code: `server/platform/builder.ts`, `structured()` in `server/ai.ts`, `src/modules/studio/BuilderPage.tsx`.

**Limits of this slice**

- It stages, but never publishes or rolls back by itself (higher autonomy levels are not built).
- Without an AI provider, it understands only the patterns shown in the examples.
- It does not delete anything; deletions are made in the Studio, where the plan shows what goes with them.
- With rules only, it cannot write workflows or automations; the AI path can.

## Industry templates

There is one template (module) for each kind of field work (Product Bible ch. 35). Each one has its own objects, rules, forms, list views, an app, a workflow, ready-made automations and synthetic Bengaluru sample records. **An organisation works in one industry**: it installs one module, and builds anything else as its own forms and logic (see below).

| Template | Field pattern | Objects | Workflow and approvals |
|---|---|---|---|
| BFSI Field Collection | Visit and collect | Borrowers, groups, officers, field tasks, collection visits, waiver requests | Waiver: branch manager within 24 h; head office as well above ₹10,000 (48 h) |
| Inspection & Audit | Inspect and certify | Sites, inspections | A passed inspection goes to quality review (24 h). A failed one opens a corrective action (CAPA) that needs findings and a due date; the fix then needs a manager's verification (48 h) |
| FMCG Distribution | Sell and merchandise | Outlets, sales orders | Orders up to ₹50,000 with at most 5% discount are confirmed at once. Others go to the sales manager (4 h), and to head office as well above ₹2,00,000 (24 h). Then dispatch and delivery |
| Field Service & Maintenance | Install and maintain | Assets, work orders | Assign (managers), start, hold, resolve. Parts above ₹10,000 need the service manager's approval (8 h). Closing needs the customer's name and signature, and a code sent to the customer's mobile |
| Pharma Field Force | Detail and sample | Doctors and chemists, sample requests | Area manager (24 h); compliance as well above ₹5,000 (48 h). Then dispatch and acknowledgement of receipt |
| Security & Facility Services | Patrol and respond | Guard posts, incidents | Acknowledge (managers), investigate, resolve. Low and medium incidents close directly. High and critical ones need the client informed and a closure sign-off: operations manager (12 h), and operations head as well for critical (24 h) |
| Last-mile Delivery | Deliver and track | Hubs, deliveries | Out for delivery (needs a rider), delivered (needs the receiver), failed attempt (needs a reason). A return to origin needs the hub manager's approval (6 h) |

A customer works in one industry: the Console's new-customer form picks exactly one, every plan includes one module, and the server refuses two (`422 ONE_INDUSTRY`) even if an operator widens a plan. Choose the industry in **Admin → Industry**. The module MITHRA set the account up with (in the Console) is shown first, as recommended. The server refuses a second industry (`409 ONE_INDUSTRY`), including while the first one waits in a changeset; updating the organisation's own module is always allowed. Organisations that installed several modules before this rule keep them, and can update them, but cannot add more.

Code: `server/platform/templates.ts` (BFSI, Inspection), `server/platform/fieldTemplates.ts` (the other five) and `server/platform/templateKit.ts` (shared helpers).

**Limits**

- The templates are starting points built from the Bible, not yet checked with a customer in each industry. Sample records are synthetic.
- Only the BFSI template links records to an officer. In the other templates a field officer sees every record of those objects.

## Your industry, your forms, your logic (no-code)

Choosing the module brings all of its logic, and every piece of it can be renamed, changed, switched off or extended without code. Everything is staged in a changeset and goes live only when published.

| Admin page | What it does |
|---|---|
| **Industry** | Choose the one module; the account's module is recommended. Shows what each module brings, including its automations. |
| **Forms** | Every form, by kind of record. **Create a custom form** asks for questions (short and long answer, number, amount, yes/no, date, choice, phone, location). It can be field work (adds *Assigned to*, *Due date* and *Location*, so it appears in Today, My work, the Map and the Team view), and it can follow a ready-made activity (field visit, request with approval, job, order, to-do). Form, questions, list, workflow, its own tile in the field app and API are staged together. |
| **Logic** | For each kind of record, in plain words: the steps of the work, what happens automatically (with an on/off switch that acts at once), what is checked before saving (on/off), and which questions appear only sometimes. Links to change each, and **Suggested for your industry** (below). |
| **Names & terms** | Rename record types (one and many), the work noun in the field app, questions, choices, stages and buttons. **Swap a word everywhere** (for example Work order → Job card) renames it in every label at once, keeping capitals. Only labels change: API names and stored values stay, so records, rules and integrations keep working. **Roles** renames Org admin, Branch manager and Field officer for this organisation (for example Area lead); permissions stay the same, the new names show on every screen at once without publishing (`GET`/`PUT /api/v1/terms`), and the change is in the audit log. |

**Workflows from the steps of the work.** The Workflow tab of a record type starts from the activity: pick a ready-made one, then list the steps in order, and for each step the button that moves the work on, who may press it, what it asks for, and whether someone approves it (with a deadline). Add other ways it can end (Cancelled, Missed). MITHRA builds the stages, buttons and approval chains, previews what field teams will see, and keeps the stage picklist in step. **Every action in detail** edits everything else: stages and their kind, where each action is offered, who may press it, required fields, a comment, a condition, and approval chains with several steps, conditions and deadlines. A workflow whose branches the steps cannot show (most module workflows) opens in the detailed view, so saving never flattens it.

**Conditions without formulas.** Every condition box (form visibility, validation rules, list filters, automations, workflow conditions and approval steps) offers **Conditions**: rows of *field · test · value*, matched on all or any, with choices offered for picklists and *today* for dates. Rows write the WEL formula, and simple formulas read back as rows; anything rows cannot say stays a **Formula**, checked live either way.

**Ready-made automations.** Every module ships two or three (`server/platform/templateLogic.ts`), for example: a promise to pay creates the follow-up task on the promised date (BFSI); a critical failure marks an inspection Fail; a delivered order gets its delivery date; a P1 breakdown is flagged and managers get an *Escalate to P1* button; COD deliveries remind the rider to deposit the cash.

**Suggested for your industry, and the AI Builder.** `GET /api/v1/builder/suggestions` returns logic for the organisation's industry, or, before one is installed, for the module its account was set up with. Each suggestion is a ready validation rule or automation with the reason it helps; it is offered only if it fits the published setup and is not there yet, and **Add** stages it. The same answer carries ideas for the AI Builder in the industry's words; a click opens the builder with the request filled in. Suggestions are a deterministic catalogue (`server/platform/suggestions.ts`): they work without an AI provider, and the AI Builder still falls back to rules. Describing another industry's work to the AI Builder does not add a second module: it says why and offers to build the forms instead.

**Field evidence, calculated fields and conditional sections.** Chosen from a comparison of the Product Bible (§3.6 gap audit, §13.2 forms, §30.2 checklists, §37.4–37.5 Studio) with field-forms products, where photo, signature and GPS capture are standard and MITHRA had none.

- **Photos** (`photo` fields): taken with the camera, shrunk on the device to at most 1600 px, stamped with the time and the device's own position when it gives one, and uploaded to `POST /api/v1/files`. The record keeps the file ids. A field can ask for *at least* and *at most* so many photos, a **location on every photo** (refused without one), and **camera only**. The server checks that the bytes really are JPEG, PNG or WebP (at most 3 MB), and serves them only to the same organisation (`GET /api/v1/files/:id`, `/files/:id/info`). A photo without a position is shown as *No location*; a position is never simulated.
- **Signatures** (`signature` fields): drawn on the screen, or typed as a name by anyone who cannot draw one.
- **A code from the customer** (`code_check` on a workflow action; `server/platform/stepCodes.ts`): the action runs only with a 6-digit code sent by SMS to the mobile number on the customer's record, which the customer reads out. Field Service uses it on **Close job**. An admin switches it on or off for any action in **Record types → Workflow → Every action in detail**.
  - The person closing the job sees the number masked and never sees the code. The number cannot be one of the organisation's own people, or one that the same person typed in. A signature drawn for another record is refused.
  - A code works once, for one record and one action, for 10 minutes, with 5 tries; at most 4 codes per record in 15 minutes. Only its hash is stored. The history says which (masked) number confirmed it.
  - When no code can be sent (no SMS on the server, no mobile number, the customer opted out, a sandbox), the screen says so. The roles chosen for the action (branch manager and org admin in Field Service) can go on without it, with a reason that is kept in the history. The signature is still needed.
  - It needs `SMS_PROVIDER=twilio` and its credentials. With `SMS_DLT_ENTITY_ID` set, also set `SMS_JOB_CODE_TEXT` to the DLT-registered text, with `{code}`, `{org}` and `{job}` where the values go. `SMS_PROVIDER=log` sends nothing and prints the code in the server window (for trying it out).
  - Accounts that already use Field Service keep the old "Customer signed off" tick box until their admin publishes the update in **Admin → Industry**. The old field and its values stay.
- **Calculated fields** (`formula` fields): a WEL formula over the record's other fields, producing a number, text, yes/no or a date. Worked out on every save by every writer (forms, API, automations, imports), shown live on the form, refused as input, and recalculated on existing records when the formula is published. A formula cannot use another calculated field, so there are no chains or loops.
- **Conditional, folded sections**: a whole form section can show only when a condition holds (for example a cold-chain section when there is a fridge), and can start folded; a hidden section asks nothing.
- **Where it is used**: editing or deleting a field lists everything that uses it (forms, lists, checks, workflow, automations, calculated fields, field work), with links (Bible §37.4).
- **Download configuration** on **Publish history** saves the whole published setup as one JSON file for the organisation's own change records (Bible §37.5).

**Limits**

- Signatures need a connection when they are signed. Photos taken without one wait on the form (see below).
- Role names are renamed, not added: every organisation has the same three roles and permissions.
- Suggestions are a fixed list per industry, written from the Bible, not learned from an organisation's data.

**Checklist scoring, notifications, reports and publishing rules.** The rest of the gaps from the same comparison (Bible Ch.19, Ch.21, §30.2, §37.5).

- **Checklist scoring** (§30.2): any yes/no, choice, number or percent question can be **scored**, with a weight (1–100, default 10), which choices pass and which are *not applicable* (left out of the score), or a passing band for numbers, and **critical** (a failed critical question fails the whole inspection). A **Score** field adds it up, as a percent or as Pass/Fail against a pass mark. It is worked out on every save like a calculated field, shown live on the form, usable in conditions, automations and reports, and recalculated on existing records when the scoring is published.
- **Notifications** (Ch.19): each record type has a **Notifications** tab of message templates (title and message with `{field}` placeholders filled from the record, urgent or normal) and who receives them: every person with a role, the person the work is assigned to, whoever created the record. Field officers only hear about their own records. An automation step **Send a notification** sends one; the run log says how many people it reached. The same message to the same person about the same record within 10 minutes is dropped, and normal messages are limited to 30 per person per hour (urgent ones always go). People read them in the **Inbox** (bell with the unread count in the header; `GET /api/v1/notifications`, `/count`, `POST /notifications/:id/read`, `/read-all`).
- **Reports** (Ch.21): each record type has a **Reports** tab: number of records, total, average, lowest or highest of a number field, grouped by a choice, yes/no, lookup, score or date (by day, week or month, gaps filled), with an optional condition, shown as bars, a table or one number, and a **Preview** before publishing. The **Reports** page (Team and Field) shows every report on the dashboard over the last 7, 30 or 90 days or all time. Reports run as the viewer, so a field officer's figures count only their own records (`GET /api/v1/reports`, `/reports/:object/:name?from&to`).
- **Publishing rules** (§37.5) on **Publish history**: **require a review by another admin** before a changeset is published (ask for a review with a note, the other admins get an inbox message, they approve or ask for changes with a comment, the thread is kept, and any change after approval needs a new review), and a **change freeze** until a date with a reason (at most 31 days). The server enforces both when publishing (`REVIEW_REQUIRED`, `REVIEW_STALE`, `CHANGE_FREEZE`); rollbacks are always allowed so a bad change can be undone. Rule changes are in the audit log.
- **Photo storage**: each plan has a storage allowance (trial 500 MB, Starter 10 GB, Growth 100 GB, Enterprise unlimited; set per plan in the Console). Uploads stop with `STORAGE_FULL` when it is full; nothing is deleted. **Plan & usage** and the Console show what is used. Uploads never attached to a record are removed after a day (hourly sweep); photos on deleted records stay while the record is in the recycle bin.
- **Photos without a connection**: see *Channels, the device queue, report export and the sandbox* below; they are now kept on the device.

**Limits of these**

- Reports read the live records (up to 20,000 per report): there is no separate analytics store, and a report covers one record type (grouping may use one field of a linked record).

**Channels, the device queue, report export and the sandbox.** The gaps left after the round above (Bible Ch.19, Ch.21, §13.2, §37.6).

- **E-mail, SMS, WhatsApp and phone or browser push** (Ch.19): a message template can also go out by any of these (**Also send by** on the template). Each person decides in **Inbox → Settings** (`/inbox/settings`) which channels get nothing, urgent messages only, or everything; their **quiet hours** (India time: normal messages wait until they end, urgent ones do not); and a **daily summary** hour that bundles normal e-mail, SMS and WhatsApp into one message. **Send me a test** checks it. Sends go through an outbox the server works through every 10 seconds, retried after 1 and 5 minutes and then marked failed; admins see a **Delivery log** with addresses partly hidden. Push is standard Web Push (RFC 8291 encryption and a VAPID signature, written with Node's own crypto, no extra package), sent only to the browsers' push services, so a subscription cannot make the server call other addresses; a device that unsubscribed is removed.
- **Providers**, all set on the server, never in the app: `EMAIL_PROVIDER=sendgrid` with `SENDGRID_API_KEY` and `EMAIL_FROM`; `SMS_PROVIDER=twilio` with `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` and `TWILIO_FROM` (or `TWILIO_MESSAGING_SERVICE_SID`); `WHATSAPP_PROVIDER=twilio` with `TWILIO_WHATSAPP_FROM`; push with `VAPID_SUBJECT` (a `mailto:` address; the keys are made once and kept in the database, or given as `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY`). `PUBLIC_URL` puts a link to the record in e-mail and WhatsApp text. `log` as any provider writes a masked line to the server log instead of sending (for testing). A channel without a provider is shown as not set up and skipped.
- **Photos and signatures kept on the device** (§13.2): one that cannot be sent is stored in the browser's IndexedDB, so closing the page or the app does not lose it; the form shows it and sends it when the connection is back. The form can be saved before that: the photo then belongs to the saved record, a banner says it is waiting, and the app sends it in the background (`POST /api/v1/data/:object/:id/attach`, which accepts only a file the same person uploaded, of the field's kind, within the field's limits). A photo from a form closed without saving is offered again the next time that form is opened. Another person signed in on the same device never sends them.
- **Reports**: a **CSV** download (every cell quoted, cells that start like a spreadsheet formula made harmless, opens in Excel with the right characters); grouping by a field of a linked record (for example visits by the officer's branch), through the viewer's own access to those records; and **Send it by itself**: every day or every Monday, at an hour India time, a summary of the last N days to admins or branch managers (in the inbox, and by e-mail and push where they have those on). Each is sent once per day.
- **Sandbox** (§37.6) on **Publish history**: **Make a sandbox** copies the organisation's published setup (every object, form, rule, workflow, automation, message and report) into a separate sandbox organisation. Records are not copied. **Open the sandbox** switches this device into it as the same admin (a sandbox user of their own, with no usable password; the live session is kept to come back to), with a banner on every screen. **Promote to live** compares the sandbox, the setup it was copied from, and live now: what only the sandbox changed goes into a new live changeset, which is reviewed and published there under the organisation's publishing rules; what live changed too is listed as a conflict and left out. **Reset from live** starts again. A sandbox's usage counts against the organisation's plan, it closes when the organisation is suspended, and operators do not see it as a separate customer.
- **AI Builder** now builds photo and signature fields, checklist scores (from yes/no and choice questions with a clear passing answer), messages together with the automation that sends them, and reports with schedules, by AI or with the rules (for example *Score Inspection with a pass mark of 80*, *Notify branch managers by e-mail when a Visit is created*, *Report the number of Visits by Outcome every Monday to managers*).

**Limits of these**

- WhatsApp outside a 24-hour conversation needs templates approved by Meta, and SMS to Indian numbers needs DLT registration of the sender and the text. MITHRA sends free text, so both work only where the provider account allows it.
- Push works in browsers and the installed PWA, not in the Android app (that would need Firebase Cloud Messaging). It was tested against a push service on this computer, not against Google, Mozilla, Microsoft or Apple.
- The sandbox starts with no records: add test records there. Only the admins who open it have users there.
- Photos kept on the device stay until sent or discarded; a phone that clears the browser's storage loses them.
- Messages to customers came in the round below.

**Connections, messages to customers and split reports.** The gaps left after the round above (Bible Ch.12, Ch.19, Ch.21).

- **Connections to other systems** (Ch.12): **Admin → Integrations** (`/studio/connections`) adds an https address. Its signing secret (`whsec_…`) is shown once and never again. An automation step **Send to another system** posts a JSON event (`record.created`, `record.updated` with the previous values, `record.deleted`, `approval.sla_breached`, `schedule`, `button`) with only the fields chosen in the step. Every post carries `X-Mithra-Delivery` (an id, the same on a resend) and `X-Mithra-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<body>")>`. Only https, never to a private, loopback, link-local or reserved address (checked when saved and again at the moment of connecting, so a DNS answer cannot be swapped in between), no user name or password in the address, no redirects followed, 10-second timeout. Sends go through an outbox worked every 10 seconds, retried after 1, 5 and 30 minutes and 2 hours, then marked failed; the *Delivery log* tab lists deliveries with **Send again** for failed ones; each connection has **Send a test**, and **Switch off**, **New signing secret** and delete in its ⋯ menu. Secrets never enter the configuration, a changeset, an export or the sandbox. Publishing warns when a step names a connection the organisation does not have, and when it sends personal fields.
- **Messages to customers** (Ch.19): a message template's **The customer** section sends to a phone or e-mail field of the record itself (by SMS, WhatsApp or e-mail, whichever fits), and only when the record's consent tick box is ticked; publishing refuses a template without a tick box or a matching channel. Every message ends with the organisation's name and a link to stop (`/optout/<signed token>`, no sign-in; a changed link is refused). Stopping also drops what is still waiting; admins see who stopped under **Inbox → Settings** and can start a customer again when asked. Normal messages that would arrive between 21:00 and 09:00 India time wait until 09:00; at most 5 normal messages a day go to one address; the same message about the same record is not repeated within ten minutes; a sandbox never messages customers. The delivery log names these "Customer of <record>".
- **Reports split into columns** (Ch.21): **Split into columns by** on a grouped report makes a table with one column per value of a choice, yes/no, lookup or text field (up to 8, the rest folded into "Everything else") and totals both ways; the CSV has the same grid.
- The **sandbox** card says how to add synthetic sample records there (Industry → Add … sample records).
- New server settings: `PUBLIC_URL` (required for customer messages with a real provider: without it nothing is sent to customers, because the message could not carry its stop link), `OPTOUT_SECRET` (optional; otherwise a key is made once and kept in the database), `WEBHOOK_ALLOWED_HOSTS` (tests only: `host:port` list allowed over plain http on this computer; leave unset in production).
- Push to the Android app (optional): `FCM_SERVICE_ACCOUNT`, the path of a Firebase service-account JSON file kept on the server (never committed; `*firebase-adminsdk*.json` is git-ignored). The APK must be built with `android/app/google-services.json` from the same Firebase project (git-ignored); without it the app does not offer push. SMS in India (optional): `SMS_DLT_ENTITY_ID`; when set, SMS to +91 numbers goes only from a notification's DLT-registered text.
- Connector settings (all optional): `CONNECTOR_PROXY` (an `http://` forward proxy, e.g. `http://user:pass@proxy:3128`, that every connector pull, SFTP connection, write-back and webhook goes through, so other systems see one fixed address), `CONNECTOR_EGRESS_IP` (that address, shown to admins for the other side's firewall), `PUBLIC_API_URL` (the API's public address, used for the OAuth redirect URI; otherwise taken from the request).

**Limits of these**

- The AI Builder does not make connections, customer messages or split reports: it says so and points to the Studio.
- Connections send events out; MITHRA does not take events in from other systems.
- SMS sender registration (DLT) and WhatsApp template approval are arranged with the provider; since row 47 a notification can carry the registered DLT text and the approved WhatsApp template.
- A split report has one grouping and one split, one measure; no drill-down or multi-measure dashboards.
- Geofence triggers: see progress row 47.

**Keys for other systems, drill-down and more measures.** The gaps left after the round above (Bible Ch.12, Ch.21, Ch.38).

- **Keys for other systems** (inbound, Ch.12) on **Admin → Integrations → Keys**: **New key** for one system, limited to the record types ticked, to read, or to read, create and change records. The key (`mik_…`) is shown once and only its SHA-256 is kept. The system sends `Authorization: Bearer <key>` to `/api/v1/data/<record type>` (GET to list or read, POST to create, PATCH to change); anything else (deleting, the setup, users, billing, other record types) is refused. It sees records as a manager does, and rules, workflows and automations run as for a person; record history names it "Key: <name>". A create may carry `Idempotency-Key`: the same one again within a day returns the first record (`Idempotent-Replayed: true`) instead of making a second. At most 600 requests a minute per key; **Revoke** (in the key's ⋯ menu) stops it at once; a suspended organisation's keys stop with it.
- **Drill-down** (Ch.21): on the Reports dashboard, a row's name, or a number in a split report, opens the records behind it (up to 200 listed), each a link to the record, counted with the viewer's own access.
- **More measures**: a grouped table can show up to three more measures (for example total bill and average units), in the table and the CSV.
- **AI Builder** (Ch.38), with rules or AI: *Text the customer when a Delivery is created* (adds an "Agrees to messages" tick box when there is none, and the message and automation); *Send Orders to Order system when created* (a step to a connection the admin added, leaving personal fields out); *Report the number of Visits by Branch split by Outcome*.

**Limits of these**

- A key acts for the whole organisation's records of its types, unless it is kept to one branch (row 47).
- Built later (row 47): push in the Android app, location triggers, registered SMS/WhatsApp templates, combined charts, keys for one branch.

## Admin design pass

A senior-designer review of Admin found too much text, developer words, technical values and mixed jobs on one page. What changed:

- **Menu in five groups**, named for the admin's job: Overview and AI Builder; **Set up** (Industry, Forms, Record types, Names & terms, Apps); **Rules** (Workflows & rules, Automation activity); **Connect** (Integrations); **Account** (Users, Plan & usage, Publish history, Audit log). The phone's *More* menu shows the same groups. Page titles match the menu.
- **Draft and publish, not stage and changeset**: buttons say *Save field*, *Save form*, *Save as a draft*; the bar says *3 unpublished changes · Review & publish*; badges say *New · draft*, *Changed · draft*, *Deleted at publish*; *Changesets* is now **Publish history** ("Each publish is one version you can roll back"). The API keeps its names.
- **No API names on screen by default**: messages and automation notes are written with field names (`{Customer name}`, inserted from a list) and stored as `{c__name}` as before; typing the API name still works. Conditions built from rows show *Valid* instead of the formula; report filters and plan backfills read in words; a condition too complex for words shows *a custom formula holds* with the formula one click away. Publish history shows the keys and setting paths only under *Details*, and no error codes or plan hash. The fields table hides the API name column (it stays in the field dialog and the **For developers** tab). Integrations no longer shows keys, secret hints or HTTP codes (the code is in the status tooltip).
- **One line per page**: every Admin page description is one short sentence; the extra explanation moved to the empty state or a tooltip (for example the automation run limits).
- **Integrations** (was Connections) in three tabs kept in the address (`?tab=log`, `?tab=keys`): *Connections* (each row: its address, the last delivery, **Send a test** and a ⋯ menu with switch off, new signing secret and delete), *Delivery log* (events in words: *Record created*; the tab shows how many failed) and *Keys* (each row: access, record types, last use and a ⋯ menu with revoke). The page's main button follows the tab (*Add a connection*, *New key*).
- **Row actions**: one visible action per row and the rest in a keyboard-operable ⋯ menu (Users: *Edit*, then *Set a new password* in the menu). Buttons no longer wrap onto two lines.
- **Summary lines** above lists: *8 record types*, *2 people · 2 admins · 0 in the field*, *2 published · 5 unpublished drafts*.
- **Long dialogs in sections**: a message is *Message* (with the preview under it), *Who gets it* (your team, the customer) and *How it is sent*; a report is *What to count*, *Which records* and *Where it shows*, then the preview.
- **Quieter frame**: the "Org Admin Studio" bar on every page is gone (the menu already says where you are); the sidebar brand is two lines; the phone header no longer cuts the name (the synthetic-data label reads *Synthetic* there, with the full label for screen readers); the object tabs read *Fields, Form, Lists, Checks, Workflow, Automations, Messages, Reports, Settings, For developers*; the Users table hides secondary columns on phones.

Checked by a walkthrough as a new admin at 1440 and 390 pixels wide, then by every browser suite.

## One field app for every module

MITHRA is one product whatever the industry. Every module (template) ships the same **field team** object (`mw__officer`, “Team member”), so a person is one record across modules, and declares its **work item** in the object's `work` block: who it is assigned to, when it is due, where it happens (a location field, directly or through a lookup), what it is about, and when it is done (a WEL expression, or else a workflow state in a *closed* category). The Studio checks these declarations when a changeset is planned.

`GET /api/v1/work?scope=me|team` turns every declared work item into one list: open work plus work finished today, overdue first, with its location, state and module. Row access still applies, so a field officer's “team” is only their own work.

| Who | Screens |
|---|---|
| Field (everyone) | **Today** (overdue, due today, done today and the next item, with the reason it was picked), **My work** (tabs by due date, filter by kind), **Map** (Mappls World markers coloured by due date) and approvals |
| Team (managers, admins) | **Team**: work per person, overdue and unassigned work, as a table or on the map; approvals; all records |
| Admin (org admins) | Overview and AI Builder; **Set up**: Industry (with *Update available* when the module changes), Forms, Record types, Names & terms, Apps; **Rules**: Workflows & rules, Automation activity; **Connect**: Integrations; **Account**: Users, Plan & usage, Publish history, Audit log |

The microfinance screens (collection briefing, customers, customer map, visit planner, sourcing, voice report, branch dashboard) are part of the BFSI module: they appear only where it is installed. A signed-in organisation never sees the built-in demo data; the demo (no sign-in) is the microfinance demo. Sample data from a second module reuses the team members already there (matched by team code).

**Upgrading a database from before this change:** open Admin → Industry and choose **Update (review changes)** on each installed module. The plan adds the work declarations and the “Assigned to” fields; existing records are kept.

## Customer accounts, billing and usage (MITHRA Console)

MITHRA can serve several customer organisations from one server (Product Bible ch. 36). Each organisation has its own users, configuration and records. MITHRA's own staff run the accounts in the **MITHRA Console** (`/console`), which has two roles:

| Console role | Can |
|---|---|
| **Operator** (`super_admin`) | Everything below, plus new customers, plans, modules (industry), customer admins and MITHRA staff |
| **Finance** (`billing`) | Dashboard, customers (read-only), Billing (issue invoices, record payments, void), suspend and restore customers, operator log |

The first operator is created once, on the server's own computer (see [Sign-in and roles](#sign-in-and-roles)). Operators add more operators and the finance team under **Staff**, and switch them off when they leave. The Console pages:

- **Dashboard** (home): revenue this month, customers by status, users, unpaid and overdue invoices, trials, the biggest customers, recorded usage, **Needs attention**, and the **Assistant**.
- **Customers** and each **customer page**: the per-user bill, invoices, usage by day, **Payment and access** (suspend or restore), and for operators the plan, industry, status, trial and **Add an org admin**.
- **Company & tax**: MITHRA's GST details for tax invoices (operators change them; finance reads them).
- **Billing**: **Issue invoices for <month>**, **PDF** for each invoice, then **Record payment** (date and UTR/cheque/receipt reference) or **Void**; filters for overdue, unpaid, paid and void.
- **Plans** and **Staff** (operators only), **Operator log**.

Every change needs a reason. The reason goes in the operator log and in the customer's own audit log. The server refuses MITHRA staff every customer record and the Studio.

**Per-user monthly subscription.** Customers pay per active user per month: admins, managers, head office and HR at the full price, field officers at the field price. Maps, routes, search, AI and automations are included: they are recorded (below) but never billed and never limited. Plans are data: an operator changes them without a release. **The prices are placeholders.**

| Plan | ₹ per user / month (admin & manager · field) | Most users (full · field) | Modules | Photo storage |
|---|---|---|---|---|
| Trial | Free, 30 days | 2 · 5 | 1 | 500 MB |
| Starter | ₹1,200 · ₹500 | No cap | 1 | 10 GB |
| Growth | ₹1,500 · ₹650 | No cap | 1 | 100 GB |
| Enterprise | Quoted | No cap | 1 | Unlimited |

- This month's bill is active users × price per user, shown to the customer in **Admin → Plan & usage** and to staff on the customer page.
- **Invoices**: one per customer and month, from that bill, due 15 days after issue. Trials, suspended or closed accounts, free bills and quoted plans are skipped, with the reason. Issuing twice is safe. Customers see their invoices in **Plan & usage**.
- **Non-payment**: an unpaid invoice past its due date is overdue. After 15 days the dashboard suggests suspension. Finance (or an operator) suspends from the customer page: everyone there is signed out and sign-in shows the reason; data is kept. After the payment is recorded, the dashboard suggests restoring, and **Restore access** lets them back in.
- **Online payment (Razorpay)**: see below.
- A trial's user caps are hard: a person cannot be added past them. Paid plans have no cap; each user added is billed.
- Plans saved before per-user pricing are upgraded when the server starts: per-user prices instead of the flat price, and no call allowances.

**GST tax invoices (PDF).** Plan prices are before GST.

- **MITHRA's details** (Console → **Company & tax**, operators): legal name, GSTIN (checked: shape, state code and check character), registered address, SAC, GST rate (default 18%), invoice number prefix, and optionally the bank account for transfers. Until they are saved, invoices carry no GST and their PDF says it is not a tax invoice.
- **The customer's details** (**Billing details**, in Admin → Plan & usage for the org admin, or on the Console customer page for staff): legal name, GSTIN if registered (the state then comes from it), billing address, state and PIN. The dashboard asks for them when a paying customer has none. Without them the invoice goes to the account name and the place of supply is MITHRA's own state.
- **Tax**: CGST + SGST at half the rate each when the customer's state is MITHRA's; IGST at the full rate otherwise. Each tax amount is rounded to the nearest rupee. The invoice total, which online payment collects, includes the GST.
- **Numbers**: `PREFIX/26-27/0001`, running on within the financial year (April–March), at most 16 characters. Invoices from before GST was set keep their old `MITHRA-YYYY-MM-NNNN` numbers.
- **Frozen when issued**: both parties' details and the tax are stored with the invoice, so later changes do not alter an issued invoice.
- **PDF** (A4, made on the server): supplier and recipient with GSTIN, PAN, state and place of supply, invoice and due dates, service month, reverse charge (No), one line per user type with SAC, users, rate and amount, taxable value, CGST/SGST or IGST, total in figures and words, payment status, the open payment link and bank details, and a space for the authorised signatory. Staff download it from Billing or the customer page; the customer's admin from Plan & usage. Billing details must be in English letters, because the PDF uses the standard PDF fonts (amounts show as INR).

**Online payment of invoices (Razorpay).** Optional; without keys, customers pay by bank transfer and finance records the payment by hand.

| Way to pay | How |
|---|---|
| **Pay ₹… in Admin → Plan & usage** | The customer's org admin pays an unpaid invoice by card, UPI or net banking in Razorpay Checkout. The server creates the order, and marks the invoice paid only after it checks Razorpay's signature. |
| **Send payment link in Console → Billing** | Finance sends a Razorpay payment link; Razorpay e-mails or texts it to the customer's first org admin (or **Copy** it). It works while the account is suspended. A paid link reaches MITHRA through the webhook. |

- A paid invoice shows the reference `Razorpay pay_…`, closed by "Razorpay (online payment)", and the payment goes in the operator log and the customer's audit log.
- Each webhook delivery is applied once (`x-razorpay-event-id`), and only with a valid `X-Razorpay-Signature`. A payment for less than the invoice leaves it unpaid.
- Voiding an invoice cancels its open link. A payment that still arrives for an invoice that was already paid or voided is listed under **Payments to refund or credit** in Billing and on the dashboard, until finance marks it done.
- Restoring a suspended customer stays a person's decision: once the invoice is paid, the dashboard suggests it.
- Set up, on the server only (`.env`): `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET`. In the Razorpay Dashboard, add the webhook `https://<your site>/api/v1/webhooks/razorpay` with the events `order.paid` and `payment_link.paid`. The webhook needs a public HTTPS address, so on `localhost` only in-app payments are recorded. Test keys (`rzp_test_…`) take no real money; Billing and Plan & usage say when test mode is on.

**Dashboard suggestions and the Assistant.** **Needs attention** lists suggestions from fixed rules, each with the facts behind it (invoice numbers, amounts, days past due, trial dates, users, activity) and a link to the screen where a person decides: overdue payments, suspension after 15 days, restoring a paid-up customer, trials ending within 7 days or ended, paying customers not invoiced this month, quoted plans, and customers with no activity this month. The **Assistant** answers questions such as "Who has not paid?", "Whom should we suspend?" or "How is Acme Logistics doing?". With an AI provider on the server (`ANTHROPIC_API_KEY`) the AI phrases the answer from account-level facts (status, plan, users, bills, invoices, trials, usage counts; never customer records). Without one, or if the AI fails, the same rules answer. Each answer says which one answered and what it was based on. The Assistant never changes anything.

The server enforces:

- **User caps** (trials) when a person is added or switched back on.
- **Modules** decide which industry templates can be installed.
- **Photo storage** per plan.
- **Suspended, closed or ended trial**: everyone in the organisation is signed out, and sign-in shows the reason. Their data is kept.

**How usage is counted.**

- The web app now calls Mappls World through the MITHRA server (`/api/mappls`), not the hosted Vercel proxy.
- At sign-in, each person gets a signed **map token** that names their organisation. The app gives this token to the Mappls SDK as its key.
- The server counts the call against that organisation, then forwards it with the real Mappls key, which stays on the server. The map token is not a Mappls key and opens nothing else.
- Counts are kept per organisation, per metric and per day (India time):

  | Metric | Calls counted (recorded, not billed) |
  |---|---|
  | Mappls API calls | Search, geocoding, routes, matrix, isochrones |
  | Map loads | Style loads |
  | Map tiles, fonts and icons | Tiles, fonts and icons |
  | AI requests | Successful calls only |

- The demo organisation that existed before accounts keeps everything it had: Enterprise plan, every module.

Code: `shared/billing.ts`, `server/platform/billing.ts`, `server/platform/operator.ts`, `server/platform/finance.ts`, `server/platform/payments.ts`, `server/platform/gst.ts`, `shared/gst.ts`, `src/services/payments/`, `src/modules/operator/`, `src/modules/studio/PlanPage.tsx`.

**Limits**

- The Android APK and the Vercel deployment still use the hosted proxy. Their map use is not counted per customer.
- Map calls without a valid token are counted as **not attributed**, and the console shows them. These come from the built-in demo or an ended session.
- The usage here is MITHRA's own count. To match it to the Mappls World bill, we need a usage report from Mappls World, or one Mappls key per customer. Mappls World has to say which it offers.
- GST: no e-invoicing (IRN and QR code from the Invoice Registration Portal, needed above ₹5 crore turnover), no digital signature on the PDF, no credit notes (void an invoice only before it is reported in GSTR-1), no TDS, and no GSTR-1 export. The SAC and rate are what an operator enters; MITHRA does not choose them. Have an accountant check the first invoice.
- Online payment is Razorpay only, in rupees, for the full amount. There is no refund from inside MITHRA (refund in the Razorpay Dashboard), and MITHRA does not send its own reminder emails (Razorpay's link reminders are on).
- The setup screen creates only the first operator; add the rest under **Staff**.
- Usernames are unique across all organisations.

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
  platform/
    routes.ts         the order requests go through: open endpoints, sign-in, who may reach what, then each area
    http/             one file per area of the API (records, changesets, templates, reports, approvals, …)
    db.ts             connection, transactions, ids; schema.ts is the base schema of a new database
    migrations.ts     numbered changes to databases that already hold data (run once each, recorded)
    people.ts         public face of the people area; people/ holds its parts and people/store.ts its SQL
    registry.ts       public face of the metadata registry; registry/ holds changesets, plan, checks, apply, snapshots
    connectors.ts     public face of connectors; connectors/ holds settings, pull, push, SFTP, OAuth, mapping
  data/               synthetic demo data + selectors
  types/ utils/ styles/
tests/                platform.test.mjs and migrations.test.mjs (npm test); e2e/ browser suites, helpers and runner (npm run e2e)
.github/workflows/    CI: server types, lint, unit tests and the production build on every push and pull request
```

### Engineering rules

- **Routes**: a new area gets its own file in `server/platform/http/` (or a folder like `people/`), mounted in `routes.ts`. Express tries routes in the order they are mounted, so add it in the right place and keep paths from shadowing each other.
- **Schema changes**: never edit `schema.ts` alone for a database that holds data. Add the next numbered migration to `migrations.ts`. Never change or reorder one that has shipped. The server refuses a database migrated by a newer version.
- **Data access**: new SQL goes in the area's store (as in `people/store.ts`). Each statement is a named function scoped to the signed-in organisation, including updates by id, and business rules stay out of it. Older areas still call `platformDb()` directly; move each one when it is next changed.
- **Lists**: anything that adds up records (pay, counts, the leaderboard) reads every record (`listAllRecords`), never an API page.
- **Files**: split a file by job once it nears 600 lines; keep the old file as the public entry point so imports do not change.

### Scaling beyond one server

MITHRA runs on SQLite (WAL mode) in one Node process. This is right for one server, and it is fast enough for thousands of field staff, because reads are local and writes are short. Running several API servers behind a load balancer needs these steps, in order:
1. Move the stores to PostgreSQL behind the same named functions. The store pattern exists so this changes one file per area, not every route.
2. Move in-process state to the database: the automation queue, outboxes and rate limits.
3. Run the timed jobs (outboxes, pulls, stale-day closing) on one worker with a lock.

## Tests

```
npm test                    # server and shared logic (node --test tests/*.test.mjs, in-memory database)
npm run e2e                 # browser tests: builds the app, then runs every suite in headless Chrome
npm run e2e -- lb vymo      # only these suites
npm run e2e -- --no-build   # reuse dist/ from the last build
npm run e2e -- --list       # the suites (tests/e2e/suites)
```

The browser tests start everything they need: the built app on port 5176, headless Chrome on 9334 (set `CHROME_PATH` if Chrome is not in its usual place) and, for each suite, a fresh API on 8788 with an empty database. Your own API on 8787 and `server/data/` are never touched; port 8788 must be free. Each suite signs a new company up, adds its own people and data, and checks what a person would see. Test providers (`log`) and local stand-ins replace SMS, e-mail, WhatsApp and the payment gateway, so no real messages are sent and no credentials are needed. The Mappls key in `.env`, if there, is used by the API only, as in normal running.

Results go to `test-results/e2e/<suite>/` (git-ignored): `output.txt` with every check, `api.log`, `shots/` with screenshots, and `summary.json` for the run. The command exits with 1 when any check fails. Map tiles come from Mappls World: when it limits requests (429), the map checks in the `work` suite can fail without a fault in MITHRA.

### QA stress suite

```
npm run qa                        # every suite, about 90 seconds
npm run qa -- claims workday      # only these (file names in tests/qa, without .test.mjs)
npm run qa -- --list
```

These are written to **fail**: they send the server the things that really arrive (broken, oversized, hostile, simultaneous, out-of-order, late, from the wrong person) and check it answers with a clean 4xx, keeps the data right and stays up. Each suite starts its **own API on a free port with a throw-away copy of a seeded database** (two demo organisations), in a temporary folder that is deleted afterwards, without your `.env`, so your API on 8787, `server/data/` and every provider key are out of reach. `tests/qa/harness.mjs` is the shared part: it starts the server, offers a JSON client and a raw-socket client (for requests `fetch` will not send), reads the route table from the live router (`routes-dump.mjs`, so a new route is covered without anyone listing it), and can move the server's clock (`startServer({ clock: true })` and `setNow(iso)`, via `fake-clock.mjs`) for midnight, month-end and 30-day cases.

| Suite | What it attacks |
|---|---|
| `http-abuse` | Oversized, non-JSON, wrong-charset and nested bodies; broken `%` sequences; header floods; request smuggling; odd methods; CORS and security headers; odd `Authorization` headers |
| `route-fuzz` | Every route (read from the router): needs sign-in; admin-only areas refuse other roles; operators and customers cannot cross; then about 24,000 requests of bad bodies, bad queries and hostile path parameters as three roles: no 500, no stack trace, no hang |
| `authz` | A second organisation with the **same record types**, attacked with 224 ids taken from the first on every route that takes an id; officers and managers reaching for each other's records; forged system fields; sessions ending on sign-out, switch-off, role change, password reset and suspension; sign-in hints and flooding |
| `claims` | Money from draft to paid: impossible dates, paise, forged travel and allowance amounts, the approval chain and who may do each step, the same id repeated, 30 people paying one claim at once, all-or-nothing batches, nonsense pay policies, incentive approval and payment |
| `workday` | On a movable clock: a normal day, jitter, teleports, late and early fixes, **a night shift across midnight**, a forgotten day, who may see whose day, 30-day sessions |
| `security` | Webhook addresses (IPv4, IPv6, mapped, encoded, internal names), secrets shown once, API-key scope and revocation, uploads that are not images or too big, quotes and markup in names, extra fields in a request |
| `load` | 90 sign-ins at once, simultaneous wrong guesses against the lock-out, a 100-person import, a dry-run of a 300-row upload, one username created 25 times at once, 20 edits of one record, 15 presses of one workflow step, a 4,000-request soak, and the server **killed in the middle of a write storm** |
| `import-abuse` | Damaged, bombed and oddly shaped .xlsx and CSV files, each on its own fresh server |
| `finance` | MITHRA's own billing: invoices issued once and numbered without gaps when many ask at once, paid or voided once, the payment gateway's webhook (forged, unsigned, malformed, oversize, repeated, and one whose event failed and must be retried), and customers kept to their own invoices |
| `meetings` | Calendar invites: a line break in a title, a place or a name must not start a new line in the .ics; impossible dates; look-alike meeting links |
| `lists` | A database inflated to 30,000 records per type: first, deep and filtered pages stay quick, paging walks every record once, odd paging values, memory over hundreds of calls, and the calls the screens really make (views, sorts, searches, customers, work, heatmap, leaderboard, a later page of an open list) each within a time limit the old way missed by 2 to 7 times. The limits scale with how fast the machine is at that moment (reading and parsing every record, measured just before each call), so a laptop on battery does not fail them but a list that reads every record again still does |
| `lists-parity` | Every list query answered as it always was: searches (28 awkward texts), sorts of every field type both ways, views, formula filters, distance, the recycle bin, three roles; each worked out again independently from the plain list and compared |
| `wel-sql` | The simple formulas on list views run in SQL: thousands of random formulas and records checked against the real evaluator (a fully translated formula must match exactly; a partly translated one may never lose a record) |
| `customers` | The Customers list, filtered, ordered and paged in the database: 25 search, branch, status, person and map combinations, three roles, a customer's own page, and totals changing the moment a task is finished |
| `freshness` | Remembered answers are never stale: an edit, delete, restore, move to another branch, bulk upload, workflow step or rename of a person the list points to shows in the very next read, and one person's remembered list is never shown to another |
| `logic` | Things that make no sense in the business are refused in all seven industries: raising a confirmed order, changing cash on delivery, deleting a shared shop or hub, visits or deliveries on days that have not happened, corrective action before the inspection, people seeing records their manager cannot |
| `readers` | My work and Team work, the heatmap, the meeting client search, the leaderboard and the incentive totals against the answer worked out again from the plain lists; the leaderboard and pay data put work on both sides of midnight on the 1st (India time) and give it late, missing, empty and impossible due dates |
| `wel-fuzz` | 20,000 random formulas and 5,000 well-formed ones, extreme nesting and size, odd values; part of `npm test` |

#### What these suites found and what was changed

| Where | The fault | The change |
|---|---|---|
| Any request | A body over 256 KB, an unsupported charset or encoding, or a broken `%` sequence in the address answered **500 "Unexpected server error"** | Answered with their own 413, 415 or 400 and a `{ code, message }` |
| Organisation and publishing routes | Places, levels, verticals, people placement and changeset review parsed their body with `.parse()`: any bad input was a **500** | One handler turns a schema error into the usual 422 with the list of problems |
| Record types named `constructor`, `__proto__` or `toString` | The published configuration was a plain object, so those names found `Object`'s own members and crashed (**500**) | The configuration maps have no prototype; `isType` checks own properties |
| Audit log | `?limit=abc` was a 500 | A number is checked before it reaches the query |
| Sign-in | Sixty wrong passwords for sixty different usernames from one address were never slowed; the table of failures grew without limit; the *change password* check could be guessed without limit | Fifty failures from one address in 15 minutes, a bounded table, the same lock-out on *change password* |
| Availability | Hashing a password runs for about 50 ms **on the thread that serves everyone**: 60 simultaneous sign-ins froze every request for 3 s, a 100-person import for 5 s, and checking a 5,000-row upload hashed thousands of passwords only to throw them away | Hashing on the worker threads (a trivial request now waits at most about 100 ms during 120 sign-ins); attempts are counted before the check so a burst of guesses cannot slip past the lock-out; imports add accounts with a placeholder and hash after the commit, never for a dry run |
| Dates | `2026-02-31`, `2026-00-10`, `0000-00-00` were accepted for claims, day lists, attendance, delegations, finance and meetings; the formula `DAYS_BETWEEN` moved 31 February to 3 March | One real-calendar check (`shared/calendar.ts`) used everywhere |
| Money | A claim of 10.005 was stored as is; a claim worth a fraction of a paisa could be sent; the audited payment total carried float noise (0.1 + 0.2); the same claim named three times was paid, counted and audited three times; paying statements nobody had approved answered 200 and wrote the names into the audit log | Whole paise, one count per claim, totals to the paise, the audit lists only who was really paid, and *nothing to pay* is a clear 409 |
| Claim policy | A 1 km trip could be sent for ₹90,000 with no receipt (distance claims need none), and a daily allowance of ₹5,000 | A distance claim cannot ask for more than distance × the policy rate (or needs a receipt), and the allowance is the policy's amount |
| Work day | A shift that began before midnight (guards, night riders) lost its day at 00:00 India time: no open day, no positions, no way to end it | A day stays open up to 16 hours after it began, dated by the day it began; the forgotten day is still closed automatically at its last position |
| Webhook addresses | `https://[::ffff:127.0.0.1]/` and `[::ffff:169.254.169.254]` (loopback and the cloud metadata address, written as IPv4-mapped IPv6) were accepted | `net.BlockList` for every private, reserved and tunnelling range; no single-word hosts, no spaces or line breaks, `localhost.` handled |
| Spreadsheets | A damaged .xlsx or an oversize part was a 500; a 50 KB file that unpacks to 45 MB froze the server for 10 s while parsed; a cell address like `ZZZZZZ1` built a 300-million-slot row; a 19 MB CSV of one-letter lines was read whole before the row limit was checked | Every container fault is a readable 422; rows are counted before parsing (200,000 in general, 6,000 for people and place uploads); columns stop at Excel's own last column |
| Formulas | `ROUND(x, 400)` gave NaN; `ROUND(1.005, 2)` gave 1 not 1.01; an overflow gave Infinity; `ISBLANK` said a field holding only spaces was filled while "required" said empty | Rounds as money is rounded, anything out of range is blank, blank means the same everywhere |
| Payments | The payment gateway's message was remembered as handled **before** it was applied: if applying it failed, the gateway's retry was answered "duplicate" and the payment was never recorded | Remembering and applying are one transaction; a failed message is not remembered |
| Calendar invites | A lone line feed or a Unicode line separator in a title, and any line break in a person's display name, could add lines (an extra attendee, an alarm) to the .ics file sent to a client | Every kind of line end and other control character is removed or escaped before it goes into the file |
| Lists | Every list screen (a view's sort, a search, a view's formula, near me, the Customers list, My work, the heatmap, the leaderboard, the meeting client search) read and parsed **every** record of the type before showing a page: 220 to 270 ms at 30,000 records, 742 ms and a **17.7 MB answer** for Customers, and the server's memory grew by hundreds of megabytes | The database does what it can exactly: the search, the order of numbers and dates, the simple formulas of a view, the page, the count, and a box around "near me". For the rest only the few fields a query looks at are read (not whole documents) and whole records are loaded for the page alone, straight by their primary key (written the obvious way, `id IN (…)` next to the record type made SQLite test every record of the type: 46 ms for one page at 30,000 records, under 1 ms now). Customers are paged 100 at a time by the server (the map gets its first 2,000 with a location), and their work totals are worked out from five fields per task. Answers that need every record (sorted order, customer totals, the heatmap, the leaderboard) are remembered until a record of that type changes: a counter per record type, moved by database triggers on every insert, update and delete, so no way of writing a record can leave a stale answer |

What held up: no id of one organisation opened, changed or deleted anything of another (15,000 requests, 67 routes); every route but the public ones demands a sign-in; admin-only areas refuse other roles; uploads, secrets, API-key limits and the audit trail behaved; after the server was killed in the middle of 2,400 writes the database was whole.

**Measured on 30,000 records of a type** (the screens' own calls, as admin, on one laptop: before the rework → the first look, after the server starts or a record of the type changes → looked at again): a view sorted by name 269 → 195 → 6 ms; a view with a formula 250 → 74 → 7; tasks by due date 222 → 89 → 7; a search 258 → 57 → 8; a numeric sort 258 → 114 → 6; near me 254 → 42 (not remembered); Customers 742 → 255 → 7 (and 61 KB instead of 17.7 MB); the Customers map 742 → 333 → 150; Customers' overview 240 → 6; Team work 275 → 67 (not remembered); the heatmap 263 → 225 → 7; the meeting client search 258 → 58 (not remembered); the leaderboard 284 → 360 → 5; the next page of a list that is already open 46 → under 1 (loading its records); the server's memory grows by about 280 MB over the whole run instead of 510 MB. The Customers and leaderboard first looks come from a profile, and some repeat figures are estimates, not one single run: treat them as a guide. On battery, with the processor held at 1.4 GHz, every figure is 2 to 4 times larger, which is why the QA suite's time limits are scaled by a speed measured at the moment of each call.

**Known limits, not changed:** a sort by text (and a formula the database cannot run, such as one using functions) still reads one or a few fields of every record the first time a list is opened after a change: about 100 to 200 ms at 30,000 records, growing in proportion. A sort of numbers or dates is the database's own and takes about 110 ms the first time, then is remembered. Customers, the leaderboard and the heatmap take 0.2 to 0.35 s the first time after a record of their type changes (every look after that 5 to 10 ms); near me, Team work, the meeting client search and the Customers map are not remembered and take 40 to 160 ms each look. Reports read at most 20,000 records (as before) and a report grouped by a field of a linked record reads the whole linked type. Team incentive statements for a month read that month's finished work in one pass (about half a second when 30,000 pieces of work finished in the same two months). Team work returns every open piece of work by design, so its size follows the open work. The next step, if one organisation grows past a few hundred thousand records of a type, is an index of search text and of sort keys rather than reading fields. A voided invoice also blocks issuing that customer's invoice again in the same month (a credit note and a new invoice are not built).

## The website

The public website is part of the same build and needs no sign-in:

| Address | Page |
|---|---|
| `/` | The front page. Overview: what MITHRA does for the field, managers and admins |
| `/use-cases`, `/use-cases/<industry>` | One page per industry module: its steps, records, rules and approval limits |
| `/signup` | Create an account (`?industry=<module id>` chooses the industry). The same form and server call as **Create an account** in MITHRA Admin, so the operator's switch in Console → Plans closes both |

- `/` is always the website, signed in or not (its header then says **Open MITHRA**). The app has its own addresses: `/signin` is the general sign-in and `/today` the field home; `/field`, `/manage`, `/admin` and `/console` are unchanged. `/welcome`, the first address of the overview, goes to `/`. The installed app opens at `/field`, and the Android app never shows the website.
- The look follows about.mappls.world: its colour tokens, Inter and Space Grotesk, all inside `.mw-site` in `src/website/site.css`, so the app keeps its own theme. Light only.
- The website, the app, public forms and the stop-messages page are separate downloads (`src/main.tsx`, `src/pageKind.ts`).
- The words about each industry are in `src/website/content.ts`. `tests/website.test.mjs` fails when they name a step or limit the module does not have. Do not add customer names, quotes or figures that are not real.
- Product screens (`src/website/shots/`) show MITHRA's map screens and designers with invented records. `node --env-file=.env scripts/site-shots.mjs` (after `npm run build`) takes the front page maps and each industry's map on a phone from a throw-away demo database; an industry page shows a phone once its picture exists, and nothing is saved while the maps are unavailable. "Powered by Mappls World" is always `src/components/PoweredBy.tsx` with the official mark, `public/mappls-world.svg`; the app and the website share the Mappls World colours. The illustrations (`src/website/art/`) are original: `node scripts/site-art.mjs` draws one invented town with a block for each industry, and the cards, industry pages and steps use pieces of it. Change the script, not the SVG files. `src/website/Town.tsx` puts the town together and moves it: traffic, and an officer's day in which each industry's pin is ticked as it is reached. It can be paused, stops while off screen and stands still under *reduce motion*; keep all three. `src/website/LiveBlock.tsx` does the same for one block: each industry's own short story on its card and page, and `Flow.tsx` plays the workflow steps. Any pause button pauses the whole site.

## Demo organisations for testing

```
npm run seed:demo                     # make the ones that are missing
npm run seed:demo -- --only mfi,dlv   # only these (mfi, ins, fmcg, svc, pha, sec, dlv)
npm run seed:demo -- --reset          # remove them and make them again, dated from today
npm run seed:demo -- --list           # what exists
npm run seed:demo -- --remove         # remove them
npm run seed:demo -- --sheet          # only rewrite the sheet of logins
```

One organisation per industry, built by the same code the app uses (the operator's account set-up, the industry module, places, people, records, workflow approvals, work days and claims), so it behaves like real data:

| Key | Organisation | Industry | Where |
|---|---|---|---|
| `mfi` | Kaveri Samruddhi Microfinance | Microfinance (Zone → Region → Area → Branch) | Bengaluru, Chennai |
| `ins` | Sentinel Quality & Compliance Services | Inspection and audit | Bengaluru, Chennai, Hyderabad |
| `fmcg` | Marigold Foods & Beverages | FMCG distribution (Zone → State → Territory → Beat) | Bengaluru, Hyderabad |
| `svc` | Coolserve Technical Services | Field service | Bengaluru, Chennai |
| `pha` | Veda Lifesciences | Pharma (three divisions) | Bengaluru, Hyderabad |
| `sec` | Rakshak Guarding & Facility Services | Security | Delhi NCR, Mumbai |
| `dlv` | SwiftKart Logistics | Last-mile delivery | Mumbai, Pune |

- **Logins** are in `server/data/demo-logins.md` (git-ignored), with each person's role, place, manager and what is waiting for them. Every demo login uses one password, set by `MITHRA_DEMO_PASSWORD` or made on first run in `server/data/demo-password.txt` (git-ignored). The seed does not run in production.
- **Labelled as sample data.** Organisation names end in “(demo)”; records are created by `system:sample-data` and show the “Sample” tag; work days come from the `sample` source and say so on the day's page; the coordinates are real locality centres but the addresses, businesses and people are made up, and phone numbers are in the 5550 series, which reach no one. Travel is by GPS distance (nothing was snapped to roads), and the claim says so.
- **Plan: Enterprise**, which has no list price, so finance never invoices these organisations.
- **Real accounts are never touched**: only organisations whose id starts with `tnt_demo_` are made or removed. A build is one transaction, so a failure leaves nothing half-made. `--reset` lifts the append-only guards of the registry and audit logs for one transaction (and puts them back) so a demo organisation can be removed completely.
- Records are dated back over weeks, so "overdue", "today", "done today" and last month's claims all have content. Run `--reset` now and then to date them from the current day.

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
| 10 | Platform core: custom objects/fields, generated forms/lists/maps, changesets (plan/apply/rollback), audit, Org Admin Studio, BFSI template, light theme | Done (browser e2e: 43 checks pass) |
| 11 | Field screens on platform records: officers and field tasks in the template, read/write-back, device copy, fallback | Done (browser e2e: 22 checks pass) |
| 12 | Sign-in and roles: first-admin setup on the server's computer, users admin, org admin / branch manager / field officer, row scope by officer, sessions, throttling | Done (browser e2e: 26 checks pass) |
| 13 | Workflows and approvals: state machines as metadata, guarded actions, multi-step approvals with SLAs, approval inbox, waiver-request template | Done (unit tests 17/17; browser e2e: 33 checks pass) |
| 14 | Industry templates: Inspection (CAPA), FMCG, Field Service, Pharma, Security, Last-mile, each with a workflow and approvals | Done (unit tests 18/18; browser e2e: 43 checks pass) |
| 15 | Customer accounts: Super Admin console, plans as data, licences, modules, per-customer Mappls and AI metering at the server, suspension and trials, operator log | Done (unit tests 20/20; browser e2e: 25 new checks pass, all 168 earlier checks still pass) |
| 16 | One product: shared field team, work items declared by every module, Today / My work / Map / Team on any module, microfinance screens only with the BFSI module, no built-in data for signed-in organisations | Done (unit tests 21/21; browser e2e: 42 new checks pass, all 193 earlier checks still pass) |
| 17 | One onboarding path: operator first, the operator creates customers and their admins (or adds an admin to an existing customer), admin getting-started checklist; the old self-service org-admin setup is removed | Done (unit tests 21/21; browser e2e all 7 suites pass: auth 33, operator 25, work 42, workflow 33, platform 44, field 22, templates 43) |
| 18 | Automations: triggers on records, workflow states, missed approval deadlines, daily schedules and buttons; WEL conditions; ordered steps with stop-and-undo; plan dry run; budgets, chain limit, kill switch, run log and replay | Done (unit tests 22/22; browser e2e: 31 new checks pass, all 242 earlier checks still pass) |
| 19 | Sign-in with Google and with a mobile number (SMS code), as stand-ins until Mappls World sign-in is offered; admins and operators set each person's ways in; AUTH_METHODS switch | Done (unit tests 24/24; browser e2e: 23 new checks pass). Needs a Google client ID and an SMS provider (Twilio; DLT registration in India) to go live |
| 20 | AI Builder (autonomy L1): start from a template, change with validate-and-correct, ask about the setup with citations; rules when no AI provider; request history and rework counts | Done (unit tests 24/24; browser e2e: 20 new checks pass). The AI path is tested with a stand-in model; it needs ANTHROPIC_API_KEY to run for real |
| 21 | Hosting (npm start serves web and API; Dockerfile; npm run operator for hosted setup; security and cache headers; TRUST_PROXY), release APK signing, icons and splash screens from the MITHRA logo | Done (Docker image built and run healthy; signed release APK verified with a throwaway key; all 10 browser suites pass: 316 checks) |
| 22 | Four portals with their own links and sign-in pages: MITHRA Console (/console, MITHRA staff), Admin (/admin, the customer's admin), Manager (/manage), Field (/field and the Android app); server refuses a sign-in at the wrong portal; sign-in links to hand out in the Console and on Users | Done (unit tests 24/24; browser e2e: 28 new checks pass, and all 10 earlier suites pass: auth 34, operator 25, work 42, workflow 33, platform 44, field 22, templates 43, automation 31, signin 23, builder 20) |
| 23 | One industry per organisation (account's module recommended); ready-made automations in every module; Forms with a custom form builder; Logic in plain words with on/off switches; workflows built from the steps of the work plus a full action editor; conditions as rows; Names & terms with a word swap and role names; custom forms get their own app tile; the Console picks one industry per customer; logic suggested for the industry and AI Builder ideas | Done (unit tests 28/28; browser e2e: no-code 42 checks pass, and all 11 earlier suites pass: templates 59, work 44, platform 44, workflow 33, automation 31, builder 19, portals 28, auth 34, operator 25, signin 23, field 22) |
| 24 | Field evidence and calculated fields: photos with time and device location and a capture policy (at least / at most, location required, camera only), signatures drawn or typed, calculated (formula) fields worked out on every save and recalculated on publish, conditional and folded form sections, "where it is used" for every field, configuration download | Done (unit tests 31/31; browser e2e: new evidence suite 26 checks, and all 12 earlier suites pass: nocode 42, templates 59, work 44, platform 44, workflow 33, automation 31, builder 19, portals 28, auth 34, operator 25, signin 23, field 22) |
| 25 | Checklist scoring (weights, pass/not-applicable answers, number bands, critical questions, percent or Pass/Fail score fields), notification templates sent by automations to an in-app inbox (dedupe, hourly limit, row-scoped recipients), report builder and Reports dashboard, review-before-publish and change freeze, photo storage allowance per plan with abandoned-upload cleanup, photo retry when back online | Done (unit tests 36/36; browser e2e: new gaps suite 44 checks, and all 13 earlier suites pass: evidence 26, nocode 42, templates 59, workflow 33, automation 31, builder 19, platform 44, work 44, portals 28, auth 34, operator 25, signin 23, field 22) |
| 26 | E-mail, SMS, WhatsApp and Web Push with per-person settings (off / urgent only / everything), quiet hours, a daily summary, an outbox with retries and a delivery log; photos and signatures kept on the device (IndexedDB) and attached after saving; report CSV download, grouping by a linked record's field, scheduled reports; sandbox organisation with promote-to-live through the normal review; AI Builder for photos, scores, messages and reports | Done (unit tests 41/41; browser e2e: new gaps2 suite 34 checks, and all 14 earlier suites pass: gaps 44, evidence 26, nocode 42, templates 59, workflow 33, automation 31, builder 19, platform 44, work 44, portals 28, auth 34, operator 25, signin 23, field 22) |
| 27 | Connections to other systems (signed webhooks from an automation step, outbox with retries, private addresses refused, delivery log, resend); messages to customers with consent, a signed stop link, night hold and daily limit; reports split into columns with totals and CSV; sandbox sample-data hint | Done (unit tests 44/44; browser e2e: new gaps3 suite 38 checks, and all 15 earlier suites pass: gaps2 34, gaps 44, evidence 26, nocode 42, templates 59, workflow 33, automation 31, builder 19, platform 44, work 44, portals 28, auth 34, operator 25, signin 23, field 22) |
| 28 | Keys for other systems (inbound records API: scoped, hashed, idempotent creates, rate limit, revoke); report drill-down to the records behind a row or cell; up to three more measures per table; AI Builder rules for customer messages, sending to a connection and split reports | Done (unit tests 47/47; browser e2e: new gaps4 suite 32 checks, and all 16 earlier suites pass: gaps3 38, gaps2 34, gaps 44, evidence 26, nocode 42, templates 59, workflow 33, automation 31, builder 19, platform 44, work 44, portals 28, auth 34, operator 25, signin 23, field 22) |
| 29 | Design pass for Admin: menu in five groups in admins' words, draft-and-publish wording instead of staging and changesets, field names instead of API names in messages, notes, filters and plans, one-line page descriptions, Integrations in tabs with one action per row and a ⋯ menu, summary lines on lists, long dialogs in sections, compact brand and phone header | Done (unit tests 47/47; browser e2e: all 17 suites pass with their labels updated: gaps4 32, gaps3 38, gaps2 34, gaps 44, evidence 26, nocode 42, templates 59, workflow 33, automation 31, builder 19, platform 44, work 44, portals 28, auth 34, operator 25, signin 23, field 22) |
| 30 | Module names renamed from `wm__` to `mw__` (Mappls World), with a one-time database migration that keeps the immutability guards and gives saved setup versions new fingerprints | Done (unit tests 47/47; migration checked on a copy: no `wm__` left, 9 of 9 guards restored unchanged and still refusing edits; browser e2e: all 17 suites pass with `mw__` names: gaps4 32, gaps3 38, gaps2 34, gaps 44, evidence 26, nocode 42, templates 59, workflow 33, automation 31, builder 19, platform 44 (26 failed in the full run after a server start, as before, then 44/44 alone), work 44, portals 28, auth 34, operator 25, signin 23, field 22) |
| 31 | Work day from start to end: native Android tracking service, road distance from Mappls World snap-to-road, drafted travel and allowance claims, approvals and payment, incentives, live map, attendance and My month; new roles HR and head office; Console and Admin web only | Done (unit tests 53/53; APK rebuilt with the `MithraTracker` plugin; browser e2e: all 18 suites pass, including the new people suite 36 (start day, a 2 km trip matched to the road by Mappls World, end day, claim sent, approved by head office, paid by HR, live map, attendance, phone width): gaps4 32, gaps3 38, gaps2 34, gaps 44, evidence 26, nocode 42, templates 59, workflow 33, automation 31, builder 19, platform 44, work 44, portals 28, auth 34, operator 25, signin 23, field 22) |
| 32 | Onboarding by company, contact person and industry (set up live on creation); plain-word question types with dropdowns in the app; per-user monthly subscription (no call limits); MITHRA finance role with invoices, payments, suspend and restore; Console dashboard with rule-based suggestions and an Assistant (AI when configured, rules otherwise) | Done (unit tests 54/54; browser e2e: onboard 17, operator 37 (incl. finance, billing, assistant, phone width), auth 34, portals 28, signin 23, platform 44, people 36) |
| 33 | Online payment of invoices through Razorpay: Pay in Admin → Plan & usage (Checkout, signature checked on the server), payment links from Console → Billing (work while suspended), signed and de-duplicated webhooks, refund list for late payments | Done (unit tests 55/55, against a local stand-in for Razorpay; not yet run against Razorpay test keys) |
| 34 | GST tax invoices: MITHRA's GST details (Console → Company & tax), customers' billing details, CGST+SGST or IGST by place of supply, financial-year numbering, details frozen at issue, A4 PDF for staff and the customer | Done (unit tests 56/56; browser e2e: gst 18, payments 16, operator 37, auth 34, portals 28). Not checked by an accountant; no e-invoicing (IRN) |
| 35 | Self sign-up from the Admin sign-in: a company creates its own trial account with its industry set up and is signed in as its admin; operators can switch it off | Done (unit tests 57/57; browser e2e: signup 19, auth 34, portals 28, operator 37). No email or mobile verification |
| 36 | Admin → Setup: guided steps (industry, team and sign-ins in bulk with first passwords, clients imported from CSV or pasted rows with column matching and a check before saving, automations, go live) and a setup assistant (next step with its reason, how-to answers, questions and changes through the AI Builder) | Done (unit tests 58/58; browser e2e: setup 21, onboard 17, signup 19, auth 34, portals 28, operator 37, templates 59, builder 19, platform 44). Imports start no automations; no geocoding of addresses on import |
| 37 | Meetings with clients: schedule by video (Meet, Teams, Zoom, Webex, WhatsApp links recognised, or a free Jitsi link), in person or by phone; the client gets a calendar invite by e-mail and WhatsApp/SMS with an add-to-calendar link and a reminder; changes and cancellations update their calendar; the team gets it in MITHRA | Done (unit tests 59/59; browser e2e: meetings 24). No Google/Microsoft calendar sync or room creation; no replies (Accept/Decline) read back |
| 38 | Roles & access: the org admin maps see / add / edit / remove (no, their own, all) per record type and team screens per role; custom roles on a sign-in role; enforced by the server everywhere (records, reports, lookups, approvals, work, meetings, team screens) and reflected in navigation and buttons | Done (unit tests 60/60; browser e2e: access 19, meetings 24). No branch/region scoping or per-field access yet |
| 39 | Customers in every industry template that lacked one (field service, security, delivery, inspection): one shared Customer record type with onboarding (Prospect → Active needs a contact and phone), linked from assets, posts, deliveries and sites; found as clients by Setup and Meetings | Done (unit tests 61/61; browser e2e: templates 59, setup 21, meetings 24) |
| 40 | Assign work (Team → Assign work, screen "Assign work" in Roles & access): open work from every module on one board, filter not assigned / overdue / type, choose many and give them to one person; the workflow's "assign" step runs too. A rule-based suggestion (straight-line distance from the person's phone or recorded place, plus 2 km per open item) is shown with its reason | Done (unit tests 61/61; browser e2e: assign 21). Distances in the suggestion are straight-line, labelled so |
| 41 | Planner (Field → Planner for one's own week; Team → Planner for anyone's): the week day by day, work that needs a day, move work between days (changes its due date), order the day by hand or "Best order" from Mappls World route optimisation, road distance and time from Mappls World, save the day's plan | Done (unit tests 61/61; browser e2e: assign 21). No time windows or shift lengths in the optimisation |
| 42 | Pay grades and incentive levels (Team → Pay & incentives): grades (e.g. Executive, Senior, Manager) with their own travel rates, daily allowance and claim limits, and who is in which; incentive rules narrowed to work with a field value (e.g. only group meetings, only breakdown jobs) and to some grades; a "levels" rule that pays every item at the level reached in the month | Done (unit tests 62/62; browser e2e: grades 11, people 36) |
| 43 | Bring in records from other systems (Admin → Integrations → Bring in records): a loan management system (TrueCell or any other), an HR system (Darwinbox, HROne or any other), a CRM or an ERP. Records map onto one record type and match on a unique field (Loan ID, employee code), so a record sent again updates it. Field mapping is suggested from a pasted sample (rule-based, with reasons). The other system pushes JSON with a key (`POST /api/v1/connect/in`, Bearer or Basic), or MITHRA pulls from its API (https, public addresses only, auth header kept on the server). Test mode saves nothing; every run is logged | Done (unit tests 63/63; browser e2e: connectors 13, gaps3 38, gaps4 32). Records go back to these systems through Connections (signed webhooks) |
| 44 | CRM connectors: ready settings for HubSpot, Zoho CRM, Salesforce, Microsoft Dynamics 365 and Freshsales (address, sign-in, paging and mapping filled; the admin replaces the parts in `<angle brackets>` and adds secrets). Customers gain "ID in your CRM" (unique) to match on. Pulls can sign in with a header key or OAuth 2 (client credentials or refresh token; the token is cached until it runs out, and `{instance_url}` / `{api_domain}` come from the token answer), read up to 20 pages (next-page address, cursor or page number; every page must be on the same address), and run on their own every 15 min, hourly, every 6 h or daily. Secrets stay on the server; the API says only which are saved | Done (unit tests 64/64; browser e2e: connectors 21, templates 59, platform 44, gaps3 38, gaps4 32, setup 21, onboard 17). LeadSquared and CRMs whose lists need a POST: push only. Writing records back in a CRM's own format: not built (signed webhooks exist). SAP: generic connector only |
| 45 | Connector protocols, so a company's own APIs plug in without code: **files** (CSV with any common separator, Excel `.xlsx`, XML) sent to the key, uploaded on the screen, or read from an **SFTP** folder on a schedule (password or private key; the server's host key is shown and must be trusted first; files are then left, moved or deleted, and each is read once). **XML/SOAP**: pulls can POST a JSON query, a SOAP envelope (with SOAPAction) or a form, and read XML answers. **SAP**: ready settings for S/4HANA Business Partner over OData v2 (`d.results`, `$skip`/`$top`) and v4 (`value`, `@odata.nextLink`), with `/Date(…)/` values read as dates; field names vary by system, so check its `$metadata`. **Their signature** (HMAC SHA-256/1/512, hex or base64, optional prefix and time header, 5 minutes' tolerance) checked on everything they send. **Only what changed**: `{since}` (the start of the last pull that worked, less 5 minutes) in the address or body, in ISO, date or epoch form; offset paging. **Busy systems**: on 429/502/503/504 it waits as told (`Retry-After`) or backs off, up to 5 tries, and stops rather than waiting more than 30 seconds. **Sign in with …**: OAuth where an admin signs in once (redirect URI shown to register; the refresh token is kept on the server, renewed when they rotate it); Zoho CRM now uses it. **Write-back** in their format: changes made in MITHRA (and optionally new records) go back as JSON or XML (`PATCH`/`PUT`/`POST`, `{id}` from the match field; the new ID read back), queued and retried after 1, 5, 30 and 120 minutes; ready for the five CRMs. **A fixed outgoing address**: all connector and webhook calls can go through an http proxy (`CONNECTOR_PROXY`), and the address their firewall should allow is shown (`CONNECTOR_EGRESS_IP`). Old `.xls` files are not read; SAP IDoc/RFC is not offered (OData only). |
| 46 | Integration by feature, not only by app: Bring in records starts from "What do you want to bring in?": **customers**, each kind of **field work** (work orders, visits, collection cases: whatever the industry's work types are) or **the team**. A record type with nothing unique to match on gets an "ID in your system" field in one step. Work brought in is **assigned as it arrives**: the person it names is found by employee code, mobile number or e-mail, the workflow's assign step is taken, and work that names no one goes to a chosen default person (or waits on Assign work). Changes to who does it, sent later, move the work. |
| 47 | The remaining gaps. **Location (geofence) triggers**: an automation starts when someone *arrives at* or *leaves* a record's map point (radius 30–2000 m, a minimum stay, optionally only the person the record names), from the positions the phone app sends during a tracked work day, never demo positions; accuracy worse than the radius is ignored, a margin stops edge jitter, a 10-minute step outside is the same visit, a phone that stops moving is confirmed by the sweep, and notes can use `{person}`. **Push in the Android app** through Firebase Cloud Messaging (HTTP v1, service-account sign-in on the server; tokens Firebase reports as unregistered are dropped; tapping opens the page; forgotten on sign-out). **Registered templates**: a notification can carry its DLT-registered SMS text (MITHRA shows the text to register, with `{#var#}`) and Template ID, and an approved WhatsApp template (Twilio Content SID, `{{1}}`… values); with `SMS_DLT_ENTITY_ID` set, free-text SMS to +91 is not sent. **Combined charts**: admins put 2–4 grouped reports side by side in one chart on the Reports dashboard (one scale: counts with counts, money with money), each still run with the viewer's access, with a legend and a table view. **Keys for one branch**: a key can be kept to one value of a field (e.g. Branch = Jayanagar): it reads only those records, creates in that branch and cannot move records out. | Done (unit tests 71/71; browser e2e: new suite 19/19; platform, templates, gaps3, gaps4, connectors, setup, onboard pass, apart from one map check when the Mappls map style did not load) |
| 48 | No-code process features benchmarked against Kissflow (a competitor, not an integration). **Line items** (a table inside a record: columns of text, number, currency, date, choice; row formulas; `SUM_OF`/`COUNT_OF` totals in WEL). **Filled from a link** (choose a customer and its phone and address are copied in). **Board and calendar views** for any record type (board columns from the workflow's stages or a choice field; moving a card takes the workflow step or asks which; calendar by any date). **Approvals**: several people sign off together (all, or any one), a step handed to someone else with a reason, out of office with a delegate who decides on their behalf (shown as such), and a late-approvals report | Done (unit tests 73/73; browser e2e: kiss 43, workflow 33, nocode 42) |
| 49 | **Public forms with spam protection** (Admin → Integrations → Public forms): a link anyone can open without signing in (an enquiry, a service request) that creates a record of one type. The admin chooses which questions are asked and values every answer gets (e.g. Source = Website); nothing else of the record type is shown. Spam is stopped by a hidden trap field, a signed single-use token that must be older than a few seconds, a small proof of work the browser solves, limits per network (keyed hash, addresses never stored) and per day, a link limit, and duplicate detection within a day. Answers notify chosen roles; every refusal is logged with its reason | Done (unit tests 74/74; browser e2e: pforms 27). Set `PUBLIC_URL` so links use the company's address |
| 50 | Field-sales and collections practices benchmarked against Vymo (a competitor, not an integration; see "Competitor benchmark" below). **Auto-assign** (Team → Assign work → Auto-assign): new work that arrives with nobody on it (public forms, other systems, imports) goes at once to the person with the least open work, the nearest person (straight line), or everyone in turn, optionally only within the same zone and only people who sign in; each choice is noted in the record's history with its reason, and waiting work can be given out in one go. **Next best actions** on the field home and **coaching nudges** on Team: rule-based, each with its reason (overdue work, other work near the next stop, work with no update for 5 days, the nearest incentive step, tomorrow's work; for managers: work nobody has, people with 3+ overdue, people with nothing today, days not started by 10:30, incentive questions waiting). **Incentive what-if and questions** (My month): try "N more finished" and see the estimate; ask HR about a month, answered in the app and the inbox. **Security** (Admin → Security): sign out after a time without use (checked on the server), devices per person, office network ranges (IPv4/IPv6) for chosen roles that cannot lock the admin out, and "sign out everywhere" in Users; ended sessions clear the device's data on its next contact. Collections suggestions: a follow-up task on the promised-to-pay day, and disputes flagged to the branch | Done (unit tests 75/75; browser e2e: vymo 35) |
| 51 | **Leaderboard** (Field → Pay → Leaderboard; Team → People → Leaderboard): the month's ranking by work finished, then the share finished by its due date; the same numbers share a rank. Recognition only, separate from pay. Badges are fixed rules with their reason (10/25/50 finished, on time 90%+ of at least 5, started the day on 10+ days, 5+ more than last month). Managers always see the whole board; the org admin or HR choose what field staff see (the whole board, only their own rank, or nothing). **Library** (Field and Team): PDFs, images (checked by their content, up to 10 MB, counted in the plan's storage) and https links, for everyone or chosen roles, pinned and searchable; opening is recorded, and managers see "seen by N of M" and who opened each item | Done (unit tests 76/76; browser e2e: lb 32) |
| 52 | Simplicity pass (product review: "it looks complicated"). **Menus grouped by the job**: Field: Today, My work (list, map and week plan as tabs), Meetings, Approvals · My pay (My month, Claims, Leaderboard) · More (Library, Reports). Team: Team, Assign work (with a Plan the week tab), Approvals, Meetings · People (Live map, Attendance, Leaderboard) · Money (Claims to approve, Incentives, Pay rules) · More (All records, Reports, Library). Admin shows 9 everyday items; Integrations, Roles & access, Security, Record types, Names & terms, Apps, Automation activity, Publish history and Audit log are folded under **Advanced settings** (it opens by itself on those pages). One name per page ("Pay rules", "Claims to approve", "Approvals"). **Admin Overview leads with the business**: who started their day, open, overdue and unassigned work, work done this month; unpublished changes only when there are some; configuration counts in one quiet line; the setup card goes away once setup is done. **Today** no longer repeats overdue work as a nudge (Next up and the Overdue list already show it), and nudge cards lose their long explanation line | Done (unit tests 76/76; browser e2e re-run on the affected suites) |
| 53 | Engineering pass (CTO / architect review). **One home per person**: the Field workspace shows only for people who do field work (a field officer, or anyone linked to a team record), so a manager lands on Team and an admin sees Team and Admin. **Plain words in the setup screens**: stages are Not started / In progress / Finished, "Stage question", "dropdown" and "choices", conditions read "is ticked" / "is not ticked", and the AI Builder accepts "Add a dropdown question Risk with choices …". **Correctness**: pay, the leaderboard, team work and assignment counted only the first 500 records of a type; they now read every record (`listAllRecords`), with a regression test of 520 records. **Speed**: the leaderboard reads each record type once for the whole team and both months (it was two full scans per person); equality lookups (assigned to, customer, branch) get a SQLite expression index the first time they are used, so My work, Team and pay seek instead of scanning (checked with `EXPLAIN QUERY PLAN`). **Look**: key figures are label, number and context, with colour only when a number needs attention (3 overdue is red, 0 is not); rank badges replace the emoji medals; the sample-data notice is one quiet line. **CI**: `.github/workflows/ci.yml` runs server types, lint, unit tests and the production build on every push and pull request | Done (unit tests 77/77; browser e2e re-run on the affected suites) |
| 54 | Structural pass. **Routes**: `routes.ts` held 120 routes; it now only sets the order (open endpoints, sign-in, access, areas), and each area has its own file in `server/platform/http/` (account, files, notifications, integrations, sandbox, reports, metadata, changesets, templates, records, builder, approvals, operator). They are mounted in the original order, so requests match exactly as before. **Migrations**: the ad hoc `ADDED_COLUMNS` and one-off renames are now numbered migrations (`migrations.ts`). Each runs once in its own transaction and is recorded in `schema_migration` and `PRAGMA user_version`, and the server refuses a database a newer version migrated. Checked on a copy of a live database, then on it. **Data access**: the people area (work days, points, claims, incentives, questions, pay policy, leaderboard) has every statement in `people/store.ts`, named and scoped to the organisation. Several updates by id used to rely on an earlier check and are now scoped too. **Large files split by job, old file kept as the entry point**: `people.ts` 1,040 lines → 8 files; `connectors.ts` 1,256 → 9; `registry.ts` 1,287 → 8; `db.ts` 1,106 → 136 plus `schema.ts`. Engineering rules and a plan for scaling beyond one server are in the README | Done (unit tests 81/81, server start smoke test, browser e2e full run) |
| 55 | Organisation structure, configured per account. **Admin → Organisation**: levels (the industry suggests them, e.g. Zone → Region → Area → Branch; the admin renames, adds, reorders or removes them), the places in a tree with code, address, map location (Mappls World geocoding), phone and manager, verticals under the account's own name (Vertical, Channel, Division…), and where each person sits, who they report to, their employee code and verticals. **What each role covers** (Roles & access → Covers): the whole organisation, their place and everything under it, their verticals, or both; any role name works, and each industry brings suggested roles (Business Head, Vertical Head, Zonal/Regional/Area/Branch Manager…) that are only a starting point. Records sit at a place (chosen, else the assignee's, else the creator's) and optionally a vertical; record lists, counts, reports, approvals, the team list, live map, attendance, claims and the leaderboard follow what the role covers. Accounts without places are not limited. **Claims**: the reporting manager approves, then finance approves and pays (or the manager's approval is final, per account). **Bulk upload** for places, people (with sign-in, role, place, reporting manager, verticals; first passwords shown once) and every record type: template with required columns marked *, Excel or CSV, every row checked with its problems before anything is saved, re-uploads update by code. **Configuration file** (`mithra.org-config/1`): export an account's setup, check a prepared file against an account, apply it all or nothing. Server: `server/platform/org/` (store, scope, placing, structure, upload, config), migration 5. Tests: `tests/org.test.mjs`. |
| 56 | Customers, for every industry. **Customers** (Team) and **My customers** (Field) at `/clients`: one tab per kind of customer the account's industry has (customers, borrowers, outlets, doctors, sites, posts…), worked out from its own setup, so a new or renamed type needs no code. Each row shows branch, who looks after it, status, open and overdue work, next due and last done (counted exactly as My work counts it); search, filter by branch (a city includes its hubs), status and account manager; list or Mappls World map (red overdue, amber work planned, blue nothing planned); Add, and Upload (admins) with the bulk-upload checks. The customer page brings together contact, call/email, branch, business line, account manager, the work at them (overdue first, with *Plan a visit* prefilled) and every other linked record. Managers move a customer to another branch only within the places they cover; the move is audited. Coverage applies everywhere: a hub manager sees their hub's customers, a field officer the ones they look after. The list is paged by the server, 100 customers at a time with a *Show more* button (the totals above it count every match, not just the loaded ones), and the map shows the first 2,000 customers that have a location, with a notice when there are more. API: `GET /customers`, `GET /customers/:type?q&place&status&owner&limit&cursor&view=map`, `GET /customers/:type/:id`, `PUT /customers/:type/:id/place`. The signed-in menu no longer shows the microfinance demo's Customers page (the no-sign-in demo keeps it). Claims to approve now says when an approval went on to finance. Tests: `tests/customers.test.mjs`; the people browser suite follows manager → finance → paid. |
| 57 | Map quota used up, said plainly. When a map fails, the app asks the proxy why; if the Mappls World project's monthly (or daily) quota is used up, every map shows *Maps are paused: this month's map quota is used up*, with the date it renews and how to bring maps back sooner, instead of a generic error. The browser tests check for this message; map-drawing checks are reported as **skipped (map quota)**, not failed, and refused map requests are listed apart from console errors (any other map failure still fails). The proxy's per-address limit is now a setting, `MAPPLS_PROXY_RATE_LIMIT` (default 240 a minute; the tests use 5000). Test fixes: the run log and workflow tests click inside the page, not the menu's folded group; the Studio overview check uses the current heading. |
| 58 | Form designer. Admin → Forms → *Edit form* opens one designer at `/studio/forms/<form>`: a palette of question types in plain words (write or count, choose, when and who, proof from the field) on the left; the form itself in the middle, with section cards and question cards you drag to reorder (or move with the arrow buttons from the keyboard); and settings for what you select on the right. You can edit a question's text, help text, answer type (questions already in use only widen), choices (one row each, not comma-separated), number limits, photo rules, *Required*, *Read-only* and *Show only when…* (conditions picked from dropdowns), all on the form. Sections have a title, one or two columns, *Starts folded* and *Only show this section when…*. A *Phone preview* tab shows the live form. One *Save form* puts the form and every new or changed question in the draft together, and new questions get their real names when saved. Saving is blocked, with a link to each problem, for blank names, dropdowns without choices, and incomplete rules; required questions missing from the form get a warning. The quick *Create a custom form* dialog now opens the designer. Browser tests: evidence (palette, section rules, add, condition rows, preview, save), platform, nocode and onboard all pass. |
| 59 | Location insight in every module, on the web and the phone. Every map (records of any type, Customers, My work) carries a **Heatmap** picker, **Check an area** (tap the map) and **Around me** (where you stand); a customer's or record's own page has *Check the area around…*. The heatmap's choices come from the industry module (for example overdue borrowers or overdue amount in microfinance, red outlets in FMCG, failed deliveries in logistics, failed inspections in audit, P1 breakdowns in field service), and any record type with a location and no preset still gets one from its own fields. *Check an area* gives a **good, mixed or risky verdict with its reasons**, the nearby records nearest first with an **A to E rank and why** (for a bank: each nearby borrower, ranked by status, days past due and overdue amount), totals inside the circle, and places nearby counted from Mappls World search (markets and schools help, other banks compete). A number ranks by where it stands among the others, so no limits are guessed. **Admin → Maps & areas** sets, per account, the heatmaps, what makes a record worse, the starting radius and which places count; *Back to industry settings* resets it. Mappls World has no population, income or footfall data, so the verdict is called an estimate; with the quota used up it says so and judges from your own records. Server `/api/v1/location`, row access and branch coverage apply. 86 unit tests pass; browser test `location`. |
| 60 | Industry-specific form steps and examples. *Create a custom form* and a record type's *Workflow* tab now offer the account's own industry first (for example Collection visit, Waiver request and Customer verification for microfinance; Breakdown call and Parts request for field service; Delivery and Return to hub for logistics; Incident and Patrol round for security; Sample request for pharma; Inspection and Corrective action for audit; Outlet visit and Sales order for FMCG), then the general ones. The example text in each question box matches the industry (*Amount collected*, *Shelf stock level*, *Proof of delivery*…). Who moves the work on is a role, shown under the account's own name for it. A new custom form's steps are still changed afterwards under Workflows & rules. Unit test `recipes` checks that every module has steps and each builds a valid workflow; browser test `location` checks the dialog. |
| 61 | Demo organisations for testing: `npm run seed:demo` makes one organisation per industry (microfinance, inspection and audit, FMCG, field service, pharma, security, delivery), each on the Enterprise plan with the industry's forms, workflows and incentives set up, a real-locality place tree (Bengaluru, Chennai, Hyderabad, Mumbai, Pune, Delhi NCR), 14 to 29 logins (org admin, business head, HR and finance, vertical heads, zonal, regional, area and branch managers, field officers), several hundred records each with a month of history, approvals waiting at the right people, sample work days with GPS trails, travel claims in every state, and live sample days for the Live map. About 140 logins, one shared password, a sheet of who is who (`server/data/demo-logins.md`). Everything is labelled as sample data (records by `system:sample-data`, work days from the `sample` source, organisation names ending “(demo)”); real accounts are never touched. `--reset` rebuilds them dated from today. Unit test `demoSeed` builds all seven and checks logins, coverage, claims through the real endpoints, removal and rebuild. |
| 62 | QA stress suite and the faults it found. `npm run qa` runs nine suites against private servers with throw-away databases (never your API or data): HTTP abuse, a fuzz of all 267 routes under three roles, cross-organisation and cross-role attacks, claims and money, the work day on a movable clock, webhook and upload security, simultaneous load and a kill in the middle of writes, hostile spreadsheets, and the formula language. They found and fixed: server errors for oversized, mis-encoded and malformed requests and for bad organisation input; record types named `constructor` crashing; the sign-in lock-out missing across usernames; **password hashing freezing the server for seconds during bursts of sign-ins and bulk imports**; impossible dates, fractions of a paisa, repeated ids and forged travel and allowance amounts in claims; **night shifts losing their day at midnight**; an **SSRF bypass through IPv4-mapped IPv6 webhook addresses**; damaged and bombed spreadsheets; and `ROUND` and blank handling in formulas. The same run also fixed a lost payment event and calendar-invite line injection. See *Tests → QA stress suite* for the full list. |
| 63 | The slow lists. Every list screen used to read every record of a type to show one page: 220 to 750 ms at 30,000 records, a 17.7 MB Customers answer, and memory growth of hundreds of megabytes. Now the database filters, searches, orders and pages (including the simple formulas of a view, written as SQL with the same meaning, checked against the evaluator on thousands of random cases); the rest reads only the few fields a query needs and loads whole records for the page alone, by primary key; the Customers screen asks the server for 100 at a time (and the map for its first 2,000 with a location); and answers that need every record are remembered until a record of that type changes (a per-type counter moved by database triggers; customers' names are kept in order apart from their work, so finishing a task does not read and sort every name again). 30,000 records per type: a screen's first look takes 40 to 360 ms (from 220 to 750, every time) and a look after that 5 to 15 ms for most (near me, Team work, the meeting client search and the Customers map are not remembered: 40 to 160 ms); a page of records loads in under a millisecond instead of 46. 104 unit tests and 120 QA checks (17 suites) passed; for the browser suites run since, see row 64 | Done |
| 64 | Public website: overview, a page for each of the seven industries and sign-up, in the Mappls World look; the app is now a separate download from the website. The browser test runner now refuses to run when the app it opens would call another server than the test API, and says so when the app preview stops during a suite. The front page is an animated isometric town, and the sign-in moved to `/signin`. All 35 browser suites pass after that move; 107 of 108 unit tests pass (the live map and area check in `demoSeed.test.mjs` depends on the day it is run) | Done |
| 65 | Closing a service job needs the customer: their name and signature, and a one-time code sent to their mobile, instead of a tick box that the engineer ticked. Any workflow action can ask for such a code. |

## Work day, travel claims and incentives

From the start of the work day to its end, MITHRA records where a field person is, works out how far they travelled, drafts their travel claim, and shows managers who is on duty.

**Tracking: built into MITHRA.** Mappls World has no live-tracking SDK. Its docs (`llms.txt`) offer snap-to-road, matrix, routes and transit, and say positions are never simulated. So MITHRA records positions itself (Mappls InTouch can be added on top, see below) and uses Mappls World to match them to the road:

1. **Start day** (Today page): MITHRA asks for the device's location (the org can turn this off under Pay & incentives) and opens the day.
2. **While on duty**: in the Android app, a native foreground service (`TrackerService`, plugin `MithraTracker`) takes a GPS or network fix every 30 s (when the person moved 15 m), keeps them in a file on the phone while there is no signal, and sends them to `POST /api/v1/people/day/points` with the battery level. It keeps going with the screen off, and an "On duty" notification shows the whole time. In a browser, positions are recorded only while the page is open, and the card says so. A day started on one device is not recorded again by another.
3. **End day**: the person says how they travelled (two-wheeler, car, or bus, train or auto). The server measures the GPS trail (dropping fixes less accurate than 75 m, faster than 45 m/s, or less than 15 m apart), then matches it to the road with **Mappls World `POST /v1/snap`** in batches of 100 points and measures the road line. If the road distance cannot be worked out, the GPS distance is used, and both the person and the approver see which one was used.
4. **Claims are drafted**: travel (km × the rate for the vehicle) and the daily allowance (after enough hours on duty). Each draft carries flags for the approver: GPS distance used, over the daily km limit, day ended automatically, started without a location. The person checks and sends them; **Resume day** reopens the day if nothing was sent yet. Days left open are closed at their last position the next day.

**Mappls InTouch (optional).** In organisations listed in `INTOUCH_ORGS`, the Android app also runs the Mappls InTouch SDK (`com.mappls.sdk:intouch-sdk`) from Start day to End day, so the phone shows on the InTouch dashboard. Distance, claims and the Live map still use MITHRA's own positions, and do not depend on it. The Today card says that location is shared before anyone starts, and a second notification shows while it is. Set `INTOUCH_CLIENT_ID`, `INTOUCH_CLIENT_SECRET` and `INTOUCH_ORGS` on the server (see `.env.example`); InTouch must be enabled for the client ID. The credentials are not in the APK: the native service gets them from `GET /api/v1/people/day/intouch`, which answers only for a listed organisation, while a day recorded by a phone is open. A user of such an organisation who controls their own phone could still read them there, so list only organisations you trust. The phone is known to InTouch by its MITHRA user id, not a name. The SDK's phone-state, background-location and activity-recognition permissions are removed. Code: `server/platform/people/intouch.ts`, `Intouch.java`; test: `tests/intouch.test.mjs`.

**Claims.** Field people add other claims (food, stay, fuel, phone, other) with a receipt photo; amounts over the receipt limit need one, and amounts over a kind's limit are flagged. A manager (branch manager, head office, HR or org admin) approves or rejects them with a reason; nobody decides their own. With **Change amount**, an approver approves part of a claim or corrects its amount: always with a reason, which the person sees next to what they claimed, and never above the pay rules (limits, receipts, travel rates). The approved amount is what finance sees and pays; a rejected claim goes back as it was claimed. HR or the org admin marks approved claims as paid with a payment reference.

**Incentives.** HR sets up to 12 rules under Pay & incentives: an amount per finished item (for example per visit or per loan disbursed), a share of a field's value, or a bonus for reaching a monthly target. Field people see the estimate on **My month**. HR approves the month's amounts, which fixes them, then marks them as paid.

**Dashboards.** For managers: **Live map** (who is on duty, quiet for 15 min, or ended, with their last position; refreshes every 30 s), **Attendance** (who started, when, hours and km for a day; CSV download), **Team claims**, **Incentives**, and today at a glance on the Team page. For field people: the work-day card on Today, **Claims**, **My month** and the route of each day (the road line and the GPS trail on the Mappls World map).

| Pages | Who |
|---|---|
| Today (work-day card), Claims, My month, a day's route | Everyone who works in the field |
| Live map, Attendance, Claims to approve, Incentives | Branch managers, head office, HR, org admins |
| Pay rules (Team → Money, Admin → People) | Change: HR and org admins; read: other managers |

Code: `shared/people.ts` (distance, policy, incentives), `server/platform/people.ts` (parts in `server/platform/people/`), `server/platform/roadDistance.ts`, `src/modules/people/`, `src/services/people/tracker.ts`, `android/app/src/main/java/app/mithra/field/TrackerPlugin.java` and `TrackerService.java`. Tests: `tests/people.test.mjs`.

To have the phone app send positions, set `VITE_API_BASE` in `.env.android` (see the Android APK section) and run the API where the phone can reach it.

## Competitor benchmark

Kissflow (no-code workflows) and Vymo (field sales and collections for banks and insurers) are competitors MITHRA is measured against. MITHRA does not connect to either. What they do well is rebuilt as MITHRA's own features, rule-based and explained, with no hidden learning on customer data. Source pages read on 2026-12-25: vymo.com (home, product overview, SalesIQ, CollectIQ, EarnIQ, OnboardIQ, PartnerIQ, CRM Plus, integrations, security, FAQ, and the agency, branch-banking, bancassurance, collections and unified-sales pages).

| Vymo | MITHRA |
|---|---|
| Leaderboards and badges | Leaderboard with rule-based badges and a visibility choice (row 51) |
| Content library with view tracking | Library by role, with "seen by N of M" (row 51) |
| Next-best-action nudges | Next best actions (field) and coaching nudges (managers), each with its reason (row 50) |
| Smart lead / auto case allocation | Auto-assign by least open work, nearest, or in turn, by zone, noted in history (row 50) |
| Lead inflow from many sources | Public forms, connectors (CRM, LMS, HRMS, SAP, files, SFTP), keys, imports, sourcing |
| Customer 360 | Customer 360 and record pages with history, related work and meetings |
| Accelerator playbooks | Workflows, automations, industry modules and suggested logic per industry |
| Goals, incentive tiers, payout visibility and lifecycle | Incentive rules (per item, share, target, levels, grades), approve and pay; what-if and questions to HR (row 50) |
| Collections: field and group visits, promise to pay, disputes, waivers | BFSI module; follow-up on the promised day suggested (row 50). Settlement, legal and repossession are built as workflow stages in the Studio, not shipped |
| Automated multi-channel reminders | Messages to customers by SMS (DLT), WhatsApp and e-mail, with consent |
| Approval workflows, reporting and dashboards | Approvals (row 48), reports, combined charts, team and manager pages |
| Security: IP allow-list, session timeout, simultaneous-session limit, remote wipe, activity log | Admin → Security and Users (row 50), audit log |
| Integrations: ready connectors by category | Connections at the protocol level (REST, OAuth, SOAP, OData, SFTP, files, signed webhooks, keys) with ready settings for CRMs, SAP and loan systems, mapped by feature |

**Not built, and why:**
- **Automatic call and e-mail capture:** needs telephony and mailbox providers, and Android limits apps reading call logs.
- **ML lead scoring and learned playbooks:** MITHRA keeps logic explainable. A score can be a formula field.
- **Short courses and quizzes:** the library holds documents and links; courses with tests are not built.
- **eKYC, credit bureau and e-sign presets:** possible today through the generic connector.
- **SSO beyond Google and phone:** Mappls World SSO is planned.
- **Device controls:** IMEI binding, rooted-device checks and certificate pinning.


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
| Road distance travelled in a work day | `POST /v1/snap` (snap to road; server side) | End of the work day, a day's route |
| 3D buildings, satellite, immersive drive | Maps SDK layers, styles, `MapplsNavigation` (simulated) | All maps; immersive view on Customer Map and Visit Planner |

Identical requests are cached for 5 minutes (free plan: 60 requests/minute per key).
