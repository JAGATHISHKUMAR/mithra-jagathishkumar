/** Admin API for connectors: add, change, test, run, and the ready settings for leading systems. */
import { randomBytes } from 'node:crypto'
import { Router, type Request } from 'express'
import { z } from 'zod/v4'
import { fieldsOf, TEAM_OBJECT, workflowOf, type Snapshot } from '../../../shared/metadata.ts'
import type { RecordData } from '../../../shared/records.ts'
import { parse } from '../auth.ts'
import { FORMATS, type Format } from '../connectorFormats.ts'
import { currentActor, newId, nowIso, platformDb, tenantId, tx } from '../db.ts'
import { applyChangeset, computePlan, latestSnapshot, openChangeset, PlatformError, recordAudit, stageComponent } from '../registry.ts'
import { CUSTOMER_OBJECT, field } from '../templateKit.ts'
import { workObjects } from '../work.ts'
import { egress } from '../webhooks.ts'
import { ApiName, byId, checkBody, CONNECTOR_KEY_PREFIX, ConnectorBody, Path, type Row, SECRET_KEYS, Secrets, type SecretSet, secretsOf, SftpBody, sftpOf, sha256, targets, view } from './model.ts'
import { apply, decode } from './ingest.ts'
import { tokens } from './signin.ts'
import { pullNow } from './pull.ts'
import { filesNow } from './sftp.ts'
import { suggestMapping } from './mapping.ts'

// ---------- Admin API ----------

export const connectorsRouter = Router()

/** Ready settings with every option filled (they keep their <angle brackets> for the admin to replace). */
export const ready = (x: Record<string, unknown>) => {
  const auth = x.auth as Record<string, unknown> | undefined
  return {
    method: 'GET', body: '', content_type: 'application/json', soap_action: '', format: 'auto', paging: { kind: 'none' }, max_pages: 20, since_format: 'iso', every_min: null,
    ...x,
    auth: auth?.kind === 'oauth2' ? { scope: '', token_prefix: 'Bearer', client_auth: 'body', ...auth } : (auth ?? { kind: 'none' }),
  }
}

/**
 * Ready pull settings for leading CRMs, from their published API documentation. Anything in <angle brackets> is
 * the customer's own (their domain, org or view); records fill Customers and match on "ID in your CRM".
 * Write-back addresses use {id}: the record's ID in that CRM.
 */
export const CRM_SYSTEMS = [
  {
    id: 'hubspot', label: 'HubSpot', list_path: 'results',
    pull: ready({ url: 'https://api.hubapi.com/crm/v3/objects/companies?limit=100&properties=name,phone,address,city,domain', auth: { kind: 'header', header_name: 'Authorization' }, paging: { kind: 'cursor', path: 'paging.next.after', param: 'after' }, every_min: 60 }),
    secret_help: 'A private app token with the crm.objects.companies.read scope (and .write to send changes back), written as: Bearer <token>.',
    mapping: [{ from: 'id', to: 'mw__external_id' }, { from: 'properties.name', to: 'mw__name' }, { from: 'properties.phone', to: 'mw__phone' }, { from: 'properties.address', to: 'mw__address' }],
    writeback: { on: ['updated'], update: { method: 'PATCH', url: 'https://api.hubapi.com/crm/v3/objects/companies/{id}' }, create: { method: 'POST', url: 'https://api.hubapi.com/crm/v3/objects/companies', id_path: 'id' }, format: 'json', xml_root: 'record', fields: [{ from: 'mw__phone', to: 'properties.phone' }, { from: 'mw__address', to: 'properties.address' }] },
  },
  {
    id: 'zoho', label: 'Zoho CRM', list_path: 'data',
    pull: ready({ url: '{api_domain}/crm/v8/Accounts?fields=Account_Name,Phone,Billing_Street,Billing_City&per_page=200', auth: { kind: 'oauth2', token_url: 'https://accounts.zoho.in/oauth/v2/token', grant: 'authorization_code', authorize_url: 'https://accounts.zoho.in/oauth/v2/auth?access_type=offline&prompt=consent', client_id: '', scope: 'ZohoCRM.modules.accounts.ALL', token_prefix: 'Zoho-oauthtoken' }, paging: { kind: 'cursor', path: 'info.next_page_token', param: 'page_token' }, every_min: 60 }),
    secret_help: 'A server-based client in the Zoho API console (India: api-console.zoho.in) with the address below as its redirect URI: its client ID and secret. Then press Sign in with Zoho CRM.',
    mapping: [{ from: 'id', to: 'mw__external_id' }, { from: 'Account_Name', to: 'mw__name' }, { from: 'Phone', to: 'mw__phone' }, { from: 'Billing_Street', to: 'mw__address' }],
    writeback: { on: ['updated'], update: { method: 'PUT', url: '{api_domain}/crm/v8/Accounts/{id}' }, create: { method: 'POST', url: '{api_domain}/crm/v8/Accounts', id_path: 'data[0].details.id' }, format: 'json', xml_root: 'record', fields: [{ from: 'mw__phone', to: 'data[0].Phone' }, { from: 'mw__address', to: 'data[0].Billing_Street' }] },
  },
  {
    id: 'salesforce', label: 'Salesforce', list_path: 'records',
    pull: ready({ url: '{instance_url}/services/data/v62.0/query?q=SELECT+Id,Name,Phone,BillingStreet,BillingCity+FROM+Account', auth: { kind: 'oauth2', token_url: 'https://<your-domain>.my.salesforce.com/services/oauth2/token', grant: 'client_credentials', client_id: '', scope: '', token_prefix: 'Bearer' }, paging: { kind: 'next_link', path: 'nextRecordsUrl' }, every_min: 60 }),
    secret_help: 'An external client app with the client credentials flow on (and a Run As user): its consumer key and secret.',
    mapping: [{ from: 'Id', to: 'mw__external_id' }, { from: 'Name', to: 'mw__name' }, { from: 'Phone', to: 'mw__phone' }, { from: 'BillingStreet', to: 'mw__address' }],
    writeback: { on: ['updated'], update: { method: 'PATCH', url: '{instance_url}/services/data/v62.0/sobjects/Account/{id}' }, create: { method: 'POST', url: '{instance_url}/services/data/v62.0/sobjects/Account', id_path: 'id' }, format: 'json', xml_root: 'record', fields: [{ from: 'mw__phone', to: 'Phone' }, { from: 'mw__address', to: 'BillingStreet' }] },
  },
  {
    id: 'dynamics', label: 'Microsoft Dynamics 365', list_path: 'value',
    pull: ready({ url: 'https://<your-org>.crm8.dynamics.com/api/data/v9.2/accounts?$select=accountid,name,telephone1,address1_line1,address1_city', auth: { kind: 'oauth2', token_url: 'https://login.microsoftonline.com/<tenant-id>/oauth2/v2.0/token', grant: 'client_credentials', client_id: '', scope: 'https://<your-org>.crm8.dynamics.com/.default', token_prefix: 'Bearer' }, paging: { kind: 'next_link', path: '@odata.nextLink' }, every_min: 60 }),
    secret_help: 'An app registration in Microsoft Entra ID added as an application user in Dynamics: its client ID and a client secret. crm8 is the India region.',
    mapping: [{ from: 'accountid', to: 'mw__external_id' }, { from: 'name', to: 'mw__name' }, { from: 'telephone1', to: 'mw__phone' }, { from: 'address1_line1', to: 'mw__address' }],
    writeback: { on: ['updated'], update: { method: 'PATCH', url: 'https://<your-org>.crm8.dynamics.com/api/data/v9.2/accounts({id})' }, create: null, format: 'json', xml_root: 'record', fields: [{ from: 'mw__phone', to: 'telephone1' }, { from: 'mw__address', to: 'address1_line1' }] },
  },
  {
    id: 'freshsales', label: 'Freshsales', list_path: 'sales_accounts',
    pull: ready({ url: 'https://<your-bundle>.myfreshworks.com/crm/sales/api/sales_accounts/view/<view-id>', auth: { kind: 'header', header_name: 'Authorization' }, paging: { kind: 'page', param: 'page', start: 1 }, every_min: 60 }),
    secret_help: 'Your API key from Freshsales settings, written as: Token token=<key>.',
    mapping: [{ from: 'id', to: 'mw__external_id' }, { from: 'name', to: 'mw__name' }, { from: 'phone', to: 'mw__phone' }, { from: 'address', to: 'mw__address' }],
    writeback: { on: ['updated'], update: { method: 'PUT', url: 'https://<your-bundle>.myfreshworks.com/crm/sales/api/sales_accounts/{id}' }, create: null, format: 'json', xml_root: 'record', fields: [{ from: 'mw__phone', to: 'sales_account.phone' }, { from: 'mw__address', to: 'sales_account.address' }] },
  },
]
export const CRM_PRESET = { kind: 'crm' as const, object: 'mw__customer', match_field: 'mw__external_id', why: 'Customers keyed by their ID in your CRM: new accounts are added and changes (phone, address) are kept up to date.' }

/**
 * SAP over OData (S/4HANA and ECC with SAP Gateway), signed in as a communication user. The service and its field
 * names differ per installation: open <service>/$metadata to see them. Records fill Customers by default.
 */
export const ERP_SYSTEMS = [
  {
    id: 'sap_odata_v2', label: 'SAP S/4HANA – Business Partner (OData v2)', list_path: 'd.results',
    pull: ready({ url: 'https://<your-host>/sap/opu/odata/sap/API_BUSINESS_PARTNER/A_BusinessPartner?$format=json&$select=BusinessPartner,BusinessPartnerFullName&$top=500', auth: { kind: 'basic', username: '<communication-user>' }, paging: { kind: 'offset', param: '$skip', size: 500 }, every_min: 360 }),
    secret_help: 'A communication user from a communication arrangement for the Business Partner API (SAP_COM_0008): its password. Add fields with $select; <service>/$metadata lists them.',
    mapping: [{ from: 'BusinessPartner', to: 'mw__external_id' }, { from: 'BusinessPartnerFullName', to: 'mw__name' }],
  },
  {
    id: 'sap_odata_v4', label: 'SAP OData v4 service', list_path: 'value',
    pull: ready({ url: 'https://<your-host>/sap/opu/odata4/<service-path>/<entity-set>?$top=500', auth: { kind: 'basic', username: '<communication-user>' }, paging: { kind: 'next_link', path: '@odata.nextLink' }, every_min: 360 }),
    secret_help: 'A communication (or technical) user allowed to read the service: its password.',
    mapping: [],
  },
  {
    id: 'sftp_files', label: 'Files on an SFTP server (CSV, Excel or XML)', list_path: '',
    pull: null,
    secret_help: 'The SFTP user name and its password or private key. Check the connection to see the server’s fingerprint, then save it.',
    mapping: [],
  },
]

export const HR_PRESET = { kind: 'hrms' as const, object: TEAM_OBJECT, match_field: 'mw__code', why: 'The field team keyed by employee code: joiners are added and changes (mobile, branch) are kept up to date. Sign-ins are still given in Admin → Users.' }
export const LOAN_PRESET = { kind: 'loan' as const, object: 'mw__borrower', match_field: 'mw__loan_id', why: 'Borrowers keyed by Loan ID: a loan sent again updates its borrower (outstanding, overdue, days past due).' }

/**
 * What another system can bring in, by feature: customers, the team, and each kind of field work (tasks, service
 * jobs, deliveries…), with the field each is matched on. Work without a unique field needs one first
 * ("ID in your system", added in one step).
 */
export const EXTERNAL_ID = 'mw__external_id'
export function featuresOf(snap: Snapshot) {
  const uniqueOf = (object: string) => {
    const f = fieldsOf(snap, object).filter((x) => x.unique)
    return (f.find((x) => x.api_name === EXTERNAL_ID) ?? f[0])?.api_name ?? null
  }
  const label = (object: string, f?: string) => (f ? fieldsOf(snap, object).find((x) => x.api_name === f)?.label ?? f : null)
  const out: { id: string; group: 'customers' | 'team' | 'work'; object: string; label: string; noun: string; match_field: string | null; match_label: string | null; assignee_field: string | null; assignee_label: string | null; state_field: string | null; why: string }[] = []
  const cust = snap.objects[CUSTOMER_OBJECT]
  if (cust) {
    const m = uniqueOf(CUSTOMER_OBJECT)
    out.push({ id: 'customers', group: 'customers', object: CUSTOMER_OBJECT, label: cust.plural_label, noun: cust.label.toLowerCase(), match_field: m, match_label: label(CUSTOMER_OBJECT, m ?? undefined), assignee_field: null, assignee_label: null, state_field: null, why: `${cust.plural_label} kept in step with your CRM or ERP: new ones are added, changes (phone, address) kept up to date, and changes made here can go back.` })
  }
  for (const { object, work } of workObjects(snap)) {
    const o = snap.objects[object]
    const m = uniqueOf(object)
    out.push({ id: `work:${object}`, group: 'work', object, label: o.plural_label, noun: work.noun, match_field: m, match_label: label(object, m ?? undefined), assignee_field: work.assignee_field, assignee_label: label(object, work.assignee_field), state_field: workflowOf(snap, object)?.state_field ?? null, why: `${o.plural_label} raised in another system (a ticket, a loan system's task list, an ERP order) become ${work.noun}s here, given to the person it names by employee code, mobile or e-mail. Their progress can go back.` })
  }
  if (snap.objects[TEAM_OBJECT]) out.push({ id: 'team', group: 'team', object: TEAM_OBJECT, label: snap.objects[TEAM_OBJECT].plural_label, noun: 'person', match_field: uniqueOf(TEAM_OBJECT), match_label: label(TEAM_OBJECT, uniqueOf(TEAM_OBJECT) ?? undefined), assignee_field: null, assignee_label: null, state_field: null, why: 'The field team from your HR system, keyed by employee code: joiners are added and changes kept up to date.' })
  return out
}

/** Give a record type an "ID in your system" field (text, unique), so another system's records can be matched. */
connectorsRouter.post('/features/id-field', (req, res) => {
  const { object } = parse(z.object({ object: ApiName }), req.body)
  const { snap } = latestSnapshot()
  const o = snap.objects[object]
  if (!o) throw new PlatformError(404, 'OBJECT_NOT_FOUND', 'No such record type.')
  if (fieldsOf(snap, object).some((f) => f.api_name === EXTERNAL_ID)) return void res.json({ added: false, field: EXTERNAL_ID })
  const cs = openChangeset(`Connect another system: ID field for ${o.plural_label}`, 'api')
  stageComponent(cs, field(object, EXTERNAL_ID, 'ID in your system', 'text', { unique: true, help_text: 'The record’s ID in the system it came from, so updates from it find this record.', constraints: { max_length: 80 } }))
  const plan = computePlan(cs)
  const applied = applyChangeset(cs, plan.plan_hash, plan.warnings.map((w) => w.id))
  recordAudit('connector.id_field_added', { object, changeset: cs })
  res.json({ added: true, field: EXTERNAL_ID, snapshot_seq: applied.snapshot_seq })
})

/** The address OAuth sends an admin back to: PUBLIC_API_URL when set, else the one this request came in on. */
export const oauthRedirect = (req: Request) => `${(process.env.PUBLIC_API_URL ?? '').trim().replace(/\/$/, '') || `${req.protocol}://${req.get('host')}`}/api/v1/connect/oauth/callback`

connectorsRouter.get('/', (req, res) => {
  const { snap } = latestSnapshot()
  const rows = platformDb().prepare('SELECT * FROM connector WHERE tenant_id = ? ORDER BY created_at').all(tenantId()) as Row[]
  const log = platformDb().prepare('SELECT * FROM connector_log WHERE tenant_id = ? ORDER BY at DESC LIMIT 50').all(tenantId()) as (Record<string, unknown> & { problems: string; test: number })[]
  res.json({
    connectors: rows.map(view),
    log: log.map((l) => ({ ...l, problems: JSON.parse(l.problems) as unknown[], test: !!l.test })),
    objects: targets(snap),
    presets: [
      ...(snap.objects[LOAN_PRESET.object] ? [{ id: 'loan', label: 'Loan management system', ...LOAN_PRESET }] : []),
      ...(snap.objects[TEAM_OBJECT] ? [{ id: 'hrms', label: 'HR system (HRMS)', ...HR_PRESET }] : []),
      ...(fieldsOf(snap, CRM_PRESET.object).some((f) => f.api_name === CRM_PRESET.match_field) ? [{ id: 'crm', label: 'CRM', ...CRM_PRESET }] : []),
    ],
    features: featuresOf(snap),
    team: (platformDb().prepare('SELECT id, data FROM rec WHERE tenant_id = ? AND object = ? AND deleted_at IS NULL').all(tenantId(), TEAM_OBJECT) as { id: string; data: string }[]).map((r) => ({ id: r.id, name: String((JSON.parse(r.data) as RecordData).mw__name ?? r.id) })).sort((a, b) => a.name.localeCompare(b.name)),
    crm_systems: CRM_SYSTEMS,
    erp_systems: ERP_SYSTEMS,
    push_path: '/api/v1/connect/in',
    oauth_redirect: oauthRedirect(req),
    egress: egress(),
  })
})

connectorsRouter.post('/suggest', (req, res) => {
  const b = parse(z.object({ object: ApiName, sample: z.unknown(), list_path: Path.default(''), format: z.enum(FORMATS).default('auto') }), req.body)
  // A pasted CSV or XML sample is read like the real thing.
  const sample = typeof b.sample === 'string' ? decode(Buffer.from(b.sample), '', '', b.format) : b.sample
  res.json(suggestMapping(latestSnapshot().snap, b.object, sample, b.list_path))
})

/** Saved secrets with the changes sent: a key left out stays, null or '' clears it. Nothing that uses them: none kept. */
export function mergeSecrets(before: SecretSet, change: z.infer<typeof Secrets> | undefined, body: z.infer<typeof ConnectorBody>): string | null {
  if (!body.pull && !body.sftp && !body.verify) return null
  const out: SecretSet = { ...before }
  for (const k of SECRET_KEYS) {
    const v = change?.[k]
    if (v === undefined) continue
    if (v === null || v === '') delete out[k]
    else out[k] = v
  }
  return Object.keys(out).length ? JSON.stringify(out) : null
}
export const json = (v: unknown) => (v ? JSON.stringify(v) : null)

connectorsRouter.post('/', (req, res) => {
  const body = parse(ConnectorBody, req.body)
  checkBody(body)
  const token = `${CONNECTOR_KEY_PREFIX}${randomBytes(24).toString('base64url')}`
  const id = newId('con')
  const at = nowIso()
  platformDb()
    .prepare('INSERT INTO connector (tenant_id, connector_id, name, kind, object, match_field, list_path, mapping, token_hash, token_hint, pull, pull_secret, sftp, verify, writeback, assign_to, active, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(tenantId(), id, body.name, body.kind, body.object, body.match_field, body.list_path, JSON.stringify(body.mapping), sha256(token), `${token.slice(0, 8)}…`, json(body.pull), mergeSecrets({}, body.pull_secrets, body), json(body.sftp), json(body.verify), json(body.writeback), body.assign_to ?? null, body.active ? 1 : 0, currentActor().id, at, at)
  recordAudit('connector.created', { id, name: body.name, kind: body.kind, object: body.object, match_field: body.match_field, fields: body.mapping.length, pull: !!body.pull, sftp: !!body.sftp, writeback: !!body.writeback })
  res.status(201).json({ connector: view(byId(id)), key: token })
})

connectorsRouter.put('/:id', (req, res) => {
  const c = byId(String(req.params.id))
  const body = parse(ConnectorBody, req.body)
  checkBody(body)
  const before = sftpOf(c)
  // A changed SFTP server is not trusted on the old fingerprint.
  if (body.sftp && before && (before.host !== body.sftp.host || before.port !== body.sftp.port) && body.sftp.fingerprint === before.fingerprint) body.sftp.fingerprint = null
  const secret = mergeSecrets(secretsOf(c), body.pull_secrets, body)
  // A new sign-in or address needs a new token.
  tokens.delete(c.connector_id)
  platformDb()
    .prepare('UPDATE connector SET name = ?, kind = ?, object = ?, match_field = ?, list_path = ?, mapping = ?, pull = ?, pull_secret = ?, sftp = ?, verify = ?, writeback = ?, assign_to = ?, active = ?, updated_at = ? WHERE connector_id = ?')
    .run(body.name, body.kind, body.object, body.match_field, body.list_path, JSON.stringify(body.mapping), json(body.pull), secret, json(body.sftp), json(body.verify), json(body.writeback), body.assign_to ?? null, body.active ? 1 : 0, nowIso(), c.connector_id)
  recordAudit('connector.changed', { id: c.connector_id, name: body.name, active: body.active, secrets_changed: Object.keys(body.pull_secrets ?? {}) })
  res.json({ connector: view(byId(c.connector_id)) })
})

connectorsRouter.post('/:id/key', (req, res) => {
  const c = byId(String(req.params.id))
  const token = `${CONNECTOR_KEY_PREFIX}${randomBytes(24).toString('base64url')}`
  platformDb().prepare('UPDATE connector SET token_hash = ?, token_hint = ?, updated_at = ? WHERE connector_id = ?').run(sha256(token), `${token.slice(0, 8)}…`, nowIso(), c.connector_id)
  recordAudit('connector.key_changed', { id: c.connector_id })
  res.json({ connector: view(byId(c.connector_id)), key: token })
})

connectorsRouter.delete('/:id', (req, res) => {
  const c = byId(String(req.params.id))
  tx(() => {
    platformDb().prepare('DELETE FROM connector WHERE connector_id = ?').run(c.connector_id)
    platformDb().prepare('DELETE FROM connector_file WHERE connector_id = ?').run(c.connector_id)
    platformDb().prepare("UPDATE connector_outbox SET status = 'cancelled' WHERE connector_id = ? AND status = 'queued'").run(c.connector_id)
  })
  tokens.delete(c.connector_id)
  recordAudit('connector.deleted', { id: c.connector_id, name: c.name })
  res.json({ deleted: c.connector_id })
})

/** Check a pasted sample (JSON, or CSV/XML text) against the mapping: what would be created, updated or refused. Nothing is saved. */
connectorsRouter.post('/:id/test', (req, res) => {
  const c = byId(String(req.params.id))
  const b = parse(z.object({ payload: z.unknown(), format: z.enum(FORMATS).default('auto') }), req.body)
  if (b.payload === undefined || b.payload === null || b.payload === '') throw new PlatformError(422, 'VALIDATION_FAILED', 'Paste a sample from the other system.')
  const payload = typeof b.payload === 'string' ? decode(Buffer.from(b.payload), '', '', b.format) : b.payload
  res.json(apply(c, payload, 'test', true))
})

/** Fetch from the other system's API now; `check` only tests it. */
connectorsRouter.post('/:id/pull', async (req, res) => {
  const c = byId(String(req.params.id))
  const { check } = parse(z.object({ check: z.boolean().default(false) }), req.body ?? {})
  res.json(await pullNow(c, check))
})

/** Read the files waiting in their SFTP folder now; `check` connects and lists them (and shows the fingerprint). */
connectorsRouter.post('/:id/files', async (req, res) => {
  const c = byId(String(req.params.id))
  const { check } = parse(z.object({ check: z.boolean().default(false) }), req.body ?? {})
  res.json(await filesNow(c, check))
})

/** Save the fingerprint "Check the connection" showed: from now on only that server is trusted. */
connectorsRouter.post('/:id/fingerprint', (req, res) => {
  const c = byId(String(req.params.id))
  const s = sftpOf(c)
  if (!s) throw new PlatformError(422, 'NO_SFTP', 'This connector has no SFTP folder.')
  const { fingerprint } = parse(z.object({ fingerprint: SftpBody.shape.fingerprint.unwrap().unwrap() }), req.body)
  platformDb().prepare('UPDATE connector SET sftp = ?, updated_at = ? WHERE connector_id = ?').run(JSON.stringify({ ...s, fingerprint }), nowIso(), c.connector_id)
  recordAudit('connector.sftp_trusted', { id: c.connector_id, host: s.host, fingerprint })
  res.json({ connector: view(byId(c.connector_id)) })
})

/** An admin uploads a file the other system exported (CSV, Excel or XML); `?check=true` tests it. */
connectorsRouter.post('/:id/upload', async (req, res) => {
  const c = byId(String(req.params.id))
  if (!Buffer.isBuffer(req.body) || !req.body.length) throw new PlatformError(422, 'VALIDATION_FAILED', 'Choose a file to upload.')
  const name = String(req.query.name ?? 'upload')
  const check = req.query.check === 'true'
  const format = (FORMATS as readonly string[]).includes(String(req.query.format)) ? (String(req.query.format) as Format) : 'auto'
  res.json(apply(c, decode(req.body, String(req.headers['content-type'] ?? ''), name, format), check ? 'test' : 'upload', check, name))
})
