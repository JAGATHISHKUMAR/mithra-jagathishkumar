/** Connector settings: what can be configured, how it is checked, and how a saved connector is read back. */
import { createHash } from 'node:crypto'
import { z } from 'zod/v4'
import { fieldsOf, TEAM_OBJECT, type Snapshot } from '../../../shared/metadata.ts'
import { FORMATS } from '../connectorFormats.ts'
import { type SftpSettings } from '../connectorSftp.ts'
import { platformDb, tenantId } from '../db.ts'
import { latestSnapshot, PlatformError } from '../registry.ts'
import { workObjects } from '../work.ts'
import { addressProblem, isPublicAddress, testHosts } from '../webhooks.ts'

export const CONNECTOR_KEY_PREFIX = 'mck_'
/** Records in one push, one page or one file; saved 500 at a time. */
export const MAX_ROWS = 5000
export const CHUNK = 500
export const RATE_PER_MINUTE = 120
export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')

export const KINDS = ['loan', 'hrms', 'crm', 'erp', 'other'] as const
export const ApiName = z.string().regex(/^(mw|c)__[a-z][a-z0-9_]{0,60}$/)
export const Path = z.string().trim().max(200).regex(/^[A-Za-z0-9_$@\-. [\]]*$/, 'Use a field name, or a path like customer.mobile.')
export const Mapping = z.array(z.object({ from: Path.min(1, 'Enter the other system’s field.'), to: ApiName })).max(80)
/** `{instance_url}` (Salesforce) and `{api_domain}` (Zoho) come from the token answer. */
export const ORIGIN_PLACEHOLDER = /\{(instance_url|api_domain)\}/g
/** Filled per call: {since} (last pull), {page}, {cursor}, and {id} (the record's ID there, for write-back). */
export const VALUE_PLACEHOLDER = /\{(since|page|cursor|offset|id)\}/g
export const Url = z
  .string()
  .trim()
  .max(2000)
  .refine((u) => !/[<>]/.test(u), 'Replace the parts in <angle brackets> with your own (your domain, org or ID).')
  .refine((u) => {
    try {
      const x = new URL(u.replace(ORIGIN_PLACEHOLDER, 'https://placeholder.example').replace(VALUE_PLACEHOLDER, 'x'))
      return x.protocol === 'https:' || x.protocol === 'http:'
    } catch {
      return false
    }
  }, 'Enter the full https:// address (replace anything in <angle brackets> with your own).')
export const HeaderName = z.string().trim().min(1).max(60).regex(/^[A-Za-z0-9-]+$/, 'A header name has letters, digits and dashes.')
export const Param = z.string().trim().min(1).max(60).regex(/^[A-Za-z0-9_.$-]+$/, 'A parameter name has letters, digits, _ . $ and -.')
export const Auth = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('none') }),
  /** A fixed key or token in a header (HubSpot private app token, Freshsales API key). */
  z.object({ kind: z.literal('header'), header_name: HeaderName.default('Authorization') }),
  /** A key in the address (?api_key=…), for systems that take it only there. */
  z.object({ kind: z.literal('query'), param: Param }),
  /** A user name and password (SAP communication users, many loan systems). */
  z.object({ kind: z.literal('basic'), username: z.string().trim().min(1, 'Enter the user name.').max(200) }),
  /**
   * OAuth 2: a short-lived token from the token address, renewed when it runs out (Zoho, Salesforce, Dynamics 365).
   * authorization_code: an admin signs in once with "Sign in with …"; the refresh token it gives is kept.
   */
  z.object({
    kind: z.literal('oauth2'),
    token_url: Url,
    grant: z.enum(['client_credentials', 'refresh_token', 'authorization_code']),
    authorize_url: Url.optional(),
    client_id: z.string().trim().min(1, 'Enter the client ID.').max(300),
    scope: z.string().trim().max(500).default(''),
    token_prefix: z.string().trim().min(1).max(40).default('Bearer'),
    /** How the client ID and secret go to the token address: in the form (most) or as Basic (some SAP BTP set-ups). */
    client_auth: z.enum(['body', 'basic']).default('body'),
  }),
])
export const Paging = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('none') }),
  /** The answer carries the address of the next page (Dynamics @odata.nextLink, Salesforce nextRecordsUrl). */
  z.object({ kind: z.literal('next_link'), path: Path.min(1) }),
  /** The answer carries a cursor sent back as a parameter (HubSpot paging.next.after → after; Zoho info.next_page_token → page_token). */
  z.object({ kind: z.literal('cursor'), path: Path.min(1), param: Param }),
  /** Numbered pages (Freshsales ?page=2). */
  z.object({ kind: z.literal('page'), param: Param, start: z.number().int().min(0).max(1).default(1) }),
  /** Skip so many records (SAP OData $skip, offset=…): the next page starts after the records read so far. */
  z.object({ kind: z.literal('offset'), param: Param, size: z.number().int().min(1).max(MAX_ROWS) }),
])
export const Every = z.union([z.literal(15), z.literal(60), z.literal(360), z.literal(1440)]).nullable().default(null)
export const SINCE_FORMATS = ['iso', 'iso_no_zone', 'date', 'epoch_s', 'epoch_ms'] as const
export const CONTENT_TYPES = ['application/json', 'application/xml', 'text/xml', 'application/soap+xml', 'application/x-www-form-urlencoded'] as const
export const PullBody = z.object({
  url: Url,
  method: z.enum(['GET', 'POST']).default('GET'),
  /** For POST: what to send (JSON, XML/SOAP or a form), with {since}, {page}, {cursor} or {offset} filled in. */
  body: z.string().max(20_000).default(''),
  content_type: z.enum(CONTENT_TYPES).default('application/json'),
  soap_action: z.string().trim().max(300).default(''),
  /** What the answer is; auto reads the content type. */
  format: z.enum(FORMATS).default('auto'),
  auth: Auth.default({ kind: 'none' }),
  paging: Paging.default({ kind: 'none' }),
  max_pages: z.number().int().min(1).max(100).default(20),
  /** How {since} is written: the start of the last pull that worked, less 5 minutes. */
  since_format: z.enum(SINCE_FORMATS).default('iso'),
  /** Pull on its own every so many minutes; null: only when someone presses Pull now. */
  every_min: Every,
})
export type Pull = z.infer<typeof PullBody>

export const SftpBody = z.object({
  host: z.string().trim().min(1).max(253).regex(/^[A-Za-z0-9.-]+$/, 'A host name like sftp.example.com.'),
  port: z.number().int().min(1).max(65_535).default(22),
  username: z.string().trim().min(1, 'Enter the SFTP user name.').max(100),
  auth: z.enum(['password', 'key']).default('password'),
  dir: z.string().trim().max(300).regex(/^[^\0]*$/).default('.'),
  pattern: z.string().trim().min(1).max(100).regex(/^[^/\\]+$/, 'A file name pattern like *.csv (no folders).').default('*.csv'),
  format: z.enum(FORMATS).default('auto'),
  after: z.enum(['keep', 'move', 'delete']).default('keep'),
  move_to: z.string().trim().max(300).default(''),
  /** The server's host key (SHA256:…), saved after "Check the connection"; a server with another key is refused. */
  fingerprint: z.string().trim().regex(/^SHA256:[A-Za-z0-9+/]{43}$/, 'A fingerprint looks like SHA256: and 43 characters.').nullable().default(null),
  every_min: Every,
})
export type Sftp = z.infer<typeof SftpBody> & SftpSettings

/** The other system's own signature on what it pushes: an HMAC of the body (or "<timestamp>.<body>"). */
export const VerifyBody = z.object({
  header: HeaderName,
  algorithm: z.enum(['sha256', 'sha1', 'sha512']).default('sha256'),
  encoding: z.enum(['hex', 'base64']).default('hex'),
  /** Text before the signature in the header, e.g. sha256= */
  prefix: z.string().max(20).default(''),
  timestamp_header: z.string().trim().max(60).regex(/^[A-Za-z0-9-]*$/).default(''),
})
export type Verify = z.infer<typeof VerifyBody>

export const WritebackBody = z.object({
  /** created: records made in MITHRA are added there; updated: changes to records it knows are sent. */
  on: z.array(z.enum(['created', 'updated'])).min(1, 'Choose when to send.'),
  update: z.object({ method: z.enum(['PATCH', 'PUT', 'POST']).default('PATCH'), url: Url }),
  create: z.object({ method: z.enum(['POST', 'PUT']).default('POST'), url: Url, id_path: Path.min(1, 'Where their answer gives the new ID, e.g. id.') }).nullable().default(null),
  format: z.enum(['json', 'xml']).default('json'),
  xml_root: z.string().regex(/^[A-Za-z_][\w.-]{0,60}$/).default('record'),
  /** MITHRA field → their field (a path like properties.phone or data[0].Phone). */
  fields: z.array(z.object({ from: ApiName, to: Path.min(1) })).min(1, 'Choose at least one field to send.').max(80),
})
export type Writeback = z.infer<typeof WritebackBody>

/** Kept on the server only; never returned. */
export const Secrets = z.object({
  header_value: z.string().max(4000).nullish(),
  client_secret: z.string().max(2000).nullish(),
  refresh_token: z.string().max(4000).nullish(),
  password: z.string().max(500).nullish(),
  private_key: z.string().max(20_000).nullish(),
  passphrase: z.string().max(500).nullish(),
  signing_secret: z.string().max(500).nullish(),
})
export const SECRET_KEYS = ['header_value', 'client_secret', 'refresh_token', 'password', 'private_key', 'passphrase', 'signing_secret'] as const
export type SecretSet = Partial<Record<(typeof SECRET_KEYS)[number], string>>

export const ConnectorBody = z.object({
  name: z.string().trim().min(2, 'Name the system, e.g. TrueCell loans.').max(80),
  kind: z.enum(KINDS),
  object: ApiName,
  match_field: ApiName,
  list_path: Path.default(''),
  mapping: Mapping.min(1, 'Map at least one field.'),
  active: z.boolean().default(true),
  pull: PullBody.nullish(),
  sftp: SftpBody.nullish(),
  verify: VerifyBody.nullish(),
  writeback: WritebackBody.nullish(),
  /** Field work (tasks, service jobs…) that arrives without a person: given to this team member; null leaves it for Assign work. */
  assign_to: z.string().max(80).nullish(),
  /** Secrets; a key left out keeps the one saved, null or '' clears it. */
  pull_secrets: Secrets.optional(),
})

export type Row = {
  tenant_id: string
  connector_id: string
  name: string
  kind: (typeof KINDS)[number]
  object: string
  match_field: string
  list_path: string
  mapping: string
  token_hash: string
  token_hint: string
  pull: string | null
  pull_secret: string | null
  sftp: string | null
  verify: string | null
  writeback: string | null
  assign_to: string | null
  active: number
  created_by: string
  created_at: string
  updated_at: string
  last_received_at: string | null
  last_pull_at: string | null
  last_pull_ok_at: string | null
  last_sftp_at: string | null
}

/** A saved pull, also from before the later options existed (e.g. { url, header_name }): Zod fills the defaults. */
export function pullOf(r: Row): Pull | null {
  if (!r.pull) return null
  const raw = JSON.parse(r.pull) as Record<string, unknown> & { header_name?: string }
  if (!raw.auth && raw.header_name) raw.auth = { kind: 'header', header_name: raw.header_name }
  const p = PullBody.safeParse(raw)
  return p.success ? p.data : { ...PullBody.parse({ url: 'https://placeholder.example' }), ...(raw as object), url: String(raw.url ?? '') } as Pull
}
export function secretsOf(r: Row): SecretSet {
  if (!r.pull_secret) return {}
  try {
    const v = JSON.parse(r.pull_secret) as unknown
    if (v && typeof v === 'object') return v as SecretSet
  } catch {
    // An older connector kept only the header value.
  }
  return { header_value: r.pull_secret }
}
export const sftpOf = (r: Row): Sftp | null => (r.sftp ? (JSON.parse(r.sftp) as Sftp) : null)
export const verifyOf = (r: Row): Verify | null => (r.verify ? (JSON.parse(r.verify) as Verify) : null)
export const writebackOf = (r: Row): Writeback | null => (r.writeback ? (JSON.parse(r.writeback) as Writeback) : null)
export const setSecrets = (id: string, s: SecretSet) => platformDb().prepare('UPDATE connector SET pull_secret = ? WHERE connector_id = ?').run(Object.keys(s).length ? JSON.stringify(s) : null, id)

export const view = (r: Row) => {
  const secrets = secretsOf(r)
  return {
    id: r.connector_id,
    name: r.name,
    kind: r.kind,
    object: r.object,
    match_field: r.match_field,
    list_path: r.list_path,
    mapping: JSON.parse(r.mapping) as z.infer<typeof Mapping>,
    key_hint: r.token_hint,
    pull: pullOf(r),
    sftp: sftpOf(r),
    verify: verifyOf(r),
    writeback: writebackOf(r),
    assign_to: r.assign_to,
    /** Which secrets are saved (never their values). */
    secrets_set: Object.fromEntries(SECRET_KEYS.map((k) => [k, !!secrets[k]])) as Record<(typeof SECRET_KEYS)[number], boolean>,
    last_pull_at: r.last_pull_at,
    last_pull_ok_at: r.last_pull_ok_at,
    last_sftp_at: r.last_sftp_at,
    active: !!r.active,
    created_at: r.created_at,
    updated_at: r.updated_at,
    last_received_at: r.last_received_at,
  }
}

export const byId = (id: string) => {
  const r = platformDb().prepare('SELECT * FROM connector WHERE tenant_id = ? AND connector_id = ?').get(tenantId(), id) as Row | undefined
  if (!r) throw new PlatformError(404, 'CONNECTOR_NOT_FOUND', 'No such connector.')
  return r
}

/** The record types a connector can fill, with their fields (the team comes from an HR system). */
export function targets(snap: Snapshot) {
  return Object.values(snap.objects)
    .map((o) => ({
      api_name: o.api_name,
      label: o.label,
      fields: fieldsOf(snap, o.api_name)
        .filter((f) => f.datatype !== 'photo' && f.datatype !== 'signature')
        .map((f) => ({ api_name: f.api_name, label: f.label, datatype: f.datatype, unique: !!f.unique, required: !!f.required })),
    }))
    .sort((a, b) => a.label.localeCompare(b.label))
}

export const invalid = (message: string, path: string) => new PlatformError(422, 'VALIDATION_FAILED', message, { issues: [{ code: 'INVALID', message, path }] })

/** An address another system gives: public https (test hosts aside); origin placeholders only with OAuth. */
export function checkAddress(u: string, path: string, oauth: boolean) {
  if (/\{(instance_url|api_domain)\}/.test(u)) {
    if (!oauth) throw invalid('{instance_url} and {api_domain} come from an OAuth token: choose OAuth sign-in, or use the full address.', path)
    return
  }
  const p = addressProblem(u.replace(VALUE_PLACEHOLDER, 'x'))
  if (p) throw invalid(p, path)
}

export function checkBody(body: z.infer<typeof ConnectorBody>) {
  const { snap } = latestSnapshot()
  const t = targets(snap).find((o) => o.api_name === body.object)
  if (!t) throw invalid('Choose a record type to fill.', 'object')
  const fields = new Map(t.fields.map((f) => [f.api_name, f]))
  const match = fields.get(body.match_field)
  if (!match?.unique) throw invalid('Match on a field that is unique, like Loan ID: it tells a new record from one already here.', 'match_field')
  const bad = body.mapping.filter((m) => !fields.has(m.to))
  if (bad.length) throw invalid(`${bad.map((m) => m.to).join(', ')} ${bad.length === 1 ? 'is' : 'are'} not fields of ${t.label}.`, 'mapping')
  const twice = body.mapping.map((m) => m.to).filter((to, i, a) => a.indexOf(to) !== i)
  if (twice.length) throw new PlatformError(422, 'VALIDATION_FAILED', `${fields.get(twice[0])?.label} is filled from two fields: keep one.`, { issues: [{ code: 'DUPLICATE', message: 'Each field once.', path: 'mapping' }] })
  if (!body.mapping.some((m) => m.to === body.match_field)) throw invalid(`Map a field to ${match.label}: it is how records are matched.`, 'mapping')
  const oauth = body.pull?.auth.kind === 'oauth2'
  if (body.pull) {
    checkAddress(body.pull.url, 'pull.url', oauth)
    if (body.pull.auth.kind === 'oauth2') {
      if (/\{/.test(body.pull.auth.token_url)) throw invalid('Use the full token address.', 'pull.auth.token_url')
      checkAddress(body.pull.auth.token_url, 'pull.auth.token_url', false)
      if (body.pull.auth.grant === 'authorization_code') {
        if (!body.pull.auth.authorize_url) throw invalid('Enter the sign-in address (where an admin approves MITHRA).', 'pull.auth.authorize_url')
        checkAddress(body.pull.auth.authorize_url, 'pull.auth.authorize_url', false)
      }
    }
    if (body.pull.method === 'GET' && body.pull.body.trim()) throw invalid('A body is sent only with POST.', 'pull.body')
  }
  if (body.sftp) {
    const s = body.sftp
    const local = testHosts().includes(`${s.host}:${s.port}`)
    if (!local && (/^(localhost|.*\.local|.*\.internal|.*\.localhost)$/i.test(s.host) || (/^[\d.]+$/.test(s.host) && !isPublicAddress(s.host)))) throw invalid('That SFTP server is on a private or internal network.', 'sftp.host')
    if (s.after === 'move' && !s.move_to) throw invalid('Enter the folder to move read files to.', 'sftp.move_to')
  }
  if (body.assign_to) {
    if (!workObjects(snap).some((w) => w.object === body.object)) throw invalid('Only field work (tasks, jobs, visits) is given to a person.', 'assign_to')
    const who = platformDb().prepare('SELECT 1 FROM rec WHERE tenant_id = ? AND object = ? AND id = ? AND deleted_at IS NULL').get(tenantId(), TEAM_OBJECT, body.assign_to)
    if (!who) throw invalid('Choose someone from the team.', 'assign_to')
  }
  if (body.writeback) {
    const w = body.writeback
    if (!body.pull) throw invalid('Write-back signs in like the pull: set the address and sign-in under "Pull from their API" first.', 'writeback')
    checkAddress(w.update.url, 'writeback.update.url', oauth)
    if (!w.update.url.includes('{id}')) throw invalid(`Put {id} in the address where their ID goes (it is the ${match.label}).`, 'writeback.update.url')
    if (w.create) checkAddress(w.create.url, 'writeback.create.url', oauth)
    if (w.on.includes('created') && !w.create) throw invalid('To add new records there, enter the address to create them.', 'writeback.create')
    const unknown = w.fields.filter((f) => !fields.has(f.from))
    if (unknown.length) throw invalid(`${unknown.map((f) => f.from).join(', ')} not fields of ${t.label}.`, 'writeback.fields')
  }
  return t
}
