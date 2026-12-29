/** Connectors in Admin → Integrations → Bring in records: what the server sends, and the editor's draft of one. */

export type Kind = 'loan' | 'hrms' | 'crm' | 'erp' | 'other'
export type Format = 'auto' | 'json' | 'xml' | 'csv' | 'xlsx'
export type Field = { api_name: string; label: string; datatype: string; unique: boolean; required: boolean }
export type Target = { api_name: string; label: string; fields: Field[] }
export type MapRow = { from: string; to: string; why?: string }
export type Auth =
  | { kind: 'none' }
  | { kind: 'header'; header_name: string }
  | { kind: 'query'; param: string }
  | { kind: 'basic'; username: string }
  | { kind: 'oauth2'; token_url: string; grant: 'client_credentials' | 'refresh_token' | 'authorization_code'; authorize_url?: string; client_id: string; scope: string; token_prefix: string; client_auth?: 'body' | 'basic' }
export type Paging =
  | { kind: 'none' }
  | { kind: 'next_link'; path: string }
  | { kind: 'cursor'; path: string; param: string }
  | { kind: 'page'; param: string; start: number }
  | { kind: 'offset'; param: string; size: number }
export type Every = 15 | 60 | 360 | 1440 | null
export type Pull = { url: string; method?: 'GET' | 'POST'; body?: string; content_type?: string; soap_action?: string; format?: Format; auth: Auth; paging: Paging; max_pages?: number; since_format?: string; every_min: Every }
export type Sftp = { host: string; port: number; username: string; auth: 'password' | 'key'; dir: string; pattern: string; format: Format; after: 'keep' | 'move' | 'delete'; move_to: string; fingerprint: string | null; every_min: Every }
export type Verify = { header: string; algorithm: 'sha256' | 'sha1' | 'sha512'; encoding: 'hex' | 'base64'; prefix: string; timestamp_header: string }
export type Writeback = {
  on: ('created' | 'updated')[]
  update: { method: 'PATCH' | 'PUT' | 'POST'; url: string }
  create: { method: 'POST' | 'PUT'; url: string; id_path: string } | null
  format: 'json' | 'xml'
  xml_root: string
  fields: { from: string; to: string }[]
}
export const SECRET_KEYS = ['header_value', 'client_secret', 'refresh_token', 'password', 'private_key', 'passphrase', 'signing_secret'] as const
export type SecretKey = (typeof SECRET_KEYS)[number]
export type Connector = {
  id: string
  name: string
  kind: Kind
  object: string
  match_field: string
  list_path: string
  mapping: MapRow[]
  key_hint: string
  pull: Pull | null
  sftp: Sftp | null
  verify: Verify | null
  writeback: Writeback | null
  assign_to: string | null
  secrets_set: Partial<Record<SecretKey, boolean>>
  last_pull_at: string | null
  last_sftp_at: string | null
  active: boolean
  last_received_at: string | null
}
export type Source = 'push' | 'pull' | 'test' | 'file' | 'upload'
export type LogRow = { log_id: string; connector_id: string; source: Source; test: boolean; received: number; created: number; updated: number; failed: number; problems: { row: number; key: string | null; errors: string[] }[]; at: string }
export type Preset = { id: string; label: string; kind: Kind; object: string; match_field: string; why: string }
export type ReadySystem = { id: string; label: string; list_path: string; pull: Pull | null; secret_help: string; mapping: MapRow[]; writeback?: Writeback }
export type Feature = { id: string; group: 'customers' | 'team' | 'work'; object: string; label: string; noun: string; match_field: string | null; match_label: string | null; assignee_field: string | null; assignee_label: string | null; state_field: string | null; why: string }
export type Data = {
  connectors: Connector[]
  log: LogRow[]
  objects: Target[]
  presets: Preset[]
  features: Feature[]
  team: { id: string; name: string }[]
  crm_systems: ReadySystem[]
  erp_systems: ReadySystem[]
  push_path: string
  oauth_redirect: string
  egress: { via_proxy: boolean; ip: string | null }
}
export type RunResult = { received: number; created: number; updated: number; failed: number; test: boolean; pages?: number; file?: string; results: { row: number; key: string | null; action: string; errors?: string[] }[] }

export const KIND_LABEL: Record<Kind, string> = { loan: 'Loan management system', hrms: 'HR system (HRMS)', crm: 'CRM', erp: 'ERP (e.g. SAP)', other: 'Other system' }
export const SOURCE_LABEL: Record<Source, string> = { push: 'Sent by them', pull: 'Pulled by MITHRA', test: 'Test', file: 'File from SFTP', upload: 'File uploaded' }
export const EVERY_LABEL: Record<string, string> = { none: 'Only when I press it', '15': 'Every 15 minutes', '60': 'Every hour', '360': 'Every 6 hours', '1440': 'Once a day' }

/** Pull settings as the editor holds them: every box a string, whatever the sign-in or paging kind. */
export type PullDraft = {
  url: string
  method: 'GET' | 'POST'
  body: string
  content_type: string
  soap_action: string
  format: Format
  auth: Auth['kind']
  header_name: string
  query_param: string
  username: string
  token_url: string
  grant: 'client_credentials' | 'refresh_token' | 'authorization_code'
  authorize_url: string
  client_id: string
  scope: string
  token_prefix: string
  client_auth: 'body' | 'basic'
  paging: Paging['kind']
  paging_path: string
  paging_param: string
  paging_start: number
  paging_size: number
  max_pages: number
  since_format: string
  every: string
}
export const emptyPull: PullDraft = {
  url: '', method: 'GET', body: '', content_type: 'application/json', soap_action: '', format: 'auto',
  auth: 'header', header_name: 'Authorization', query_param: 'api_key', username: '', token_url: '', grant: 'client_credentials', authorize_url: '', client_id: '', scope: '', token_prefix: 'Bearer', client_auth: 'body',
  paging: 'none', paging_path: '', paging_param: '', paging_start: 1, paging_size: 500, max_pages: 20, since_format: 'iso', every: 'none',
}
export function pullDraft(p: Pull | null): PullDraft {
  if (!p) return emptyPull
  const a = p.auth
  const g = p.paging
  return {
    ...emptyPull,
    url: p.url,
    method: p.method ?? 'GET',
    body: p.body ?? '',
    content_type: p.content_type ?? 'application/json',
    soap_action: p.soap_action ?? '',
    format: p.format ?? 'auto',
    auth: a.kind,
    header_name: a.kind === 'header' ? a.header_name : 'Authorization',
    query_param: a.kind === 'query' ? a.param : 'api_key',
    username: a.kind === 'basic' ? a.username : '',
    ...(a.kind === 'oauth2' ? { token_url: a.token_url, grant: a.grant, authorize_url: a.authorize_url ?? '', client_id: a.client_id, scope: a.scope, token_prefix: a.token_prefix, client_auth: a.client_auth ?? 'body' } : {}),
    paging: g.kind,
    paging_path: g.kind === 'next_link' || g.kind === 'cursor' ? g.path : '',
    paging_param: g.kind === 'cursor' || g.kind === 'page' || g.kind === 'offset' ? g.param : '',
    paging_start: g.kind === 'page' ? g.start : 1,
    paging_size: g.kind === 'offset' ? g.size : 500,
    max_pages: p.max_pages ?? 20,
    since_format: p.since_format ?? 'iso',
    every: p.every_min == null ? 'none' : String(p.every_min),
  }
}
export function pullBody(p: PullDraft): Pull | null {
  if (!p.url.trim()) return null
  const auth: Auth =
    p.auth === 'header' ? { kind: 'header', header_name: p.header_name.trim() || 'Authorization' }
    : p.auth === 'query' ? { kind: 'query', param: p.query_param.trim() || 'api_key' }
    : p.auth === 'basic' ? { kind: 'basic', username: p.username.trim() }
    : p.auth === 'oauth2' ? { kind: 'oauth2', token_url: p.token_url.trim(), grant: p.grant, ...(p.grant === 'authorization_code' ? { authorize_url: p.authorize_url.trim() } : {}), client_id: p.client_id.trim(), scope: p.scope.trim(), token_prefix: p.token_prefix.trim() || 'Bearer', client_auth: p.client_auth }
    : { kind: 'none' }
  const paging: Paging =
    p.paging === 'next_link' ? { kind: 'next_link', path: p.paging_path.trim() }
    : p.paging === 'cursor' ? { kind: 'cursor', path: p.paging_path.trim(), param: p.paging_param.trim() }
    : p.paging === 'page' ? { kind: 'page', param: p.paging_param.trim() || 'page', start: p.paging_start }
    : p.paging === 'offset' ? { kind: 'offset', param: p.paging_param.trim() || 'offset', size: p.paging_size }
    : { kind: 'none' }
  return {
    url: p.url.trim(), method: p.method, body: p.method === 'POST' ? p.body : '', content_type: p.content_type, soap_action: p.soap_action.trim(), format: p.format,
    auth, paging, max_pages: p.max_pages, since_format: p.since_format, every_min: p.every === 'none' ? null : (Number(p.every) as Every),
  }
}

export const emptySftp: Sftp = { host: '', port: 22, username: '', auth: 'password', dir: '.', pattern: '*.csv', format: 'auto', after: 'keep', move_to: '', fingerprint: null, every_min: 60 }
export const emptyVerify: Verify = { header: 'X-Signature', algorithm: 'sha256', encoding: 'hex', prefix: '', timestamp_header: '' }
export const emptyWriteback: Writeback = { on: ['updated'], update: { method: 'PATCH', url: '' }, create: null, format: 'json', xml_root: 'record', fields: [] }

export type Draft = {
  id: string | null
  name: string
  kind: Kind
  object: string
  match_field: string
  list_path: string
  mapping: MapRow[]
  pull: PullDraft
  sftpOn: boolean
  sftp: Sftp
  verifyOn: boolean
  verify: Verify
  wbOn: boolean
  writeback: Writeback
  assign_to: string
  secrets: Record<SecretKey, string>
  secrets_set: Connector['secrets_set']
  ready: string
  active: boolean
  sample: string
}
const noSecrets = Object.fromEntries(SECRET_KEYS.map((k) => [k, ''])) as Record<SecretKey, string>
export const emptyDraft = (p?: { kind?: Kind; object?: string; match_field?: string }): Draft => ({
  id: null, name: '', kind: p?.kind ?? 'other', object: p?.object ?? '', match_field: p?.match_field ?? '', list_path: '', mapping: [],
  pull: emptyPull, sftpOn: false, sftp: emptySftp, verifyOn: false, verify: emptyVerify, wbOn: false, writeback: emptyWriteback, assign_to: '',
  secrets: noSecrets, secrets_set: {}, ready: '', active: true, sample: '',
})
export const draftOf = (c: Connector): Draft => ({
  ...emptyDraft(),
  id: c.id, name: c.name, kind: c.kind, object: c.object, match_field: c.match_field, list_path: c.list_path, mapping: c.mapping,
  pull: pullDraft(c.pull), sftpOn: !!c.sftp, sftp: c.sftp ?? emptySftp, verifyOn: !!c.verify, verify: c.verify ?? emptyVerify, wbOn: !!c.writeback, writeback: c.writeback ?? emptyWriteback,
  assign_to: c.assign_to ?? '', secrets_set: c.secrets_set, active: c.active,
})
export function saveBody(d: Draft) {
  return {
    name: d.name,
    kind: d.kind,
    object: d.object,
    match_field: d.match_field,
    list_path: d.list_path,
    mapping: d.mapping.filter((m) => m.from.trim() && m.to).map(({ from, to }) => ({ from: from.trim(), to })),
    active: d.active,
    pull: pullBody(d.pull),
    sftp: d.sftpOn ? { ...d.sftp, move_to: d.sftp.after === 'move' ? d.sftp.move_to : '' } : null,
    verify: d.verifyOn ? d.verify : null,
    writeback: d.wbOn ? { ...d.writeback, fields: d.writeback.fields.filter((f) => f.from && f.to.trim()) } : null,
    assign_to: d.assign_to || null,
    // Only what was typed: a box left empty keeps the secret already saved.
    pull_secrets: Object.fromEntries(SECRET_KEYS.filter((k) => d.secrets[k]).map((k) => [k, d.secrets[k]])),
  }
}

/** The host to show for an address; one that starts with {instance_url} or {api_domain} comes from the sign-in. */
export function hostOf(url: string) {
  if (/^\{(instance_url|api_domain)\}/.test(url)) return 'the address their sign-in gives'
  try {
    return new URL(url).host
  } catch {
    return url
  }
}
export const hasAngle = (...v: string[]) => v.some((x) => /<[^>]*>/.test(x))
