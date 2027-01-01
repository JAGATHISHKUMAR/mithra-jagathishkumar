/**
 * The base schema: the shape a new database starts with (CREATE … IF NOT EXISTS, so it is safe on every start).
 * Changes to a database that already holds data go in migrations.ts as a numbered migration.
 */
export const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS md_component (
  component_id     TEXT PRIMARY KEY,
  tenant_id        TEXT NOT NULL,
  component_type   TEXT NOT NULL,
  key              TEXT NOT NULL,              -- api_name, or object.api_name for child components
  namespace        TEXT NOT NULL,              -- mw (Mappls World modules) | c (custom)
  parent           TEXT,                       -- owning object for fields, forms, list views, rules
  label            TEXT NOT NULL,
  current_version  INTEGER,                    -- pointer to the published version
  status           TEXT NOT NULL,              -- published | deleted (tombstone: the name stays reserved)
  created_by       TEXT NOT NULL,
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL,
  UNIQUE (tenant_id, component_type, key)
);

CREATE TABLE IF NOT EXISTS md_version (
  version_id       TEXT PRIMARY KEY,
  component_id     TEXT NOT NULL REFERENCES md_component(component_id),
  version_number   INTEGER NOT NULL,
  definition       TEXT NOT NULL,
  definition_hash  TEXT NOT NULL,
  schema_version   TEXT NOT NULL,
  changeset_id     TEXT NOT NULL,
  published_at     TEXT NOT NULL,
  published_by     TEXT NOT NULL,
  UNIQUE (component_id, version_number)
);
-- Published versions are immutable (Bible D-007): no updates, no deletes.
CREATE TRIGGER IF NOT EXISTS md_version_immutable BEFORE UPDATE ON md_version
BEGIN SELECT RAISE(ABORT, 'published metadata versions are immutable'); END;
CREATE TRIGGER IF NOT EXISTS md_version_no_delete BEFORE DELETE ON md_version
BEGIN SELECT RAISE(ABORT, 'published metadata versions are immutable'); END;

CREATE TABLE IF NOT EXISTS md_dependency (
  from_version_id  TEXT NOT NULL REFERENCES md_version(version_id),
  to_type          TEXT NOT NULL,
  to_key           TEXT NOT NULL,
  dependency_kind  TEXT NOT NULL,              -- contains | references
  PRIMARY KEY (from_version_id, to_type, to_key, dependency_kind)
);

CREATE TABLE IF NOT EXISTS md_changeset (
  changeset_id     TEXT PRIMARY KEY,
  tenant_id        TEXT NOT NULL,
  title            TEXT NOT NULL,
  status           TEXT NOT NULL,              -- open | planned | applied | discarded
  source           TEXT NOT NULL,              -- studio | api | package | rollback
  plan             TEXT,
  plan_hash        TEXT,
  rollback_of      TEXT,
  rolled_back_by   TEXT,
  created_by       TEXT NOT NULL,
  created_at       TEXT NOT NULL,
  applied_at       TEXT,
  applied_by       TEXT,
  snapshot_seq     INTEGER
);

CREATE TABLE IF NOT EXISTS md_changeset_item (
  item_id          TEXT PRIMARY KEY,
  changeset_id     TEXT NOT NULL REFERENCES md_changeset(changeset_id),
  op               TEXT NOT NULL,              -- upsert | delete
  component_type   TEXT NOT NULL,
  key              TEXT NOT NULL,
  definition       TEXT,
  base_version     INTEGER,                    -- published version when staged (optimistic concurrency)
  staged_at        TEXT NOT NULL,
  UNIQUE (changeset_id, component_type, key)
);

CREATE TABLE IF NOT EXISTS md_snapshot (
  tenant_id        TEXT NOT NULL,
  seq              INTEGER NOT NULL,
  changeset_id     TEXT NOT NULL,
  content          TEXT NOT NULL,
  content_hash     TEXT NOT NULL,
  created_at       TEXT NOT NULL,
  PRIMARY KEY (tenant_id, seq)
);

CREATE TABLE IF NOT EXISTS md_audit (
  audit_id         INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id        TEXT NOT NULL,
  actor            TEXT NOT NULL,
  action           TEXT NOT NULL,
  component_type   TEXT,
  component_key    TEXT,
  from_version     INTEGER,
  to_version       INTEGER,
  changeset_id     TEXT,
  detail           TEXT,
  at               TEXT NOT NULL
);
-- Append-only.
CREATE TRIGGER IF NOT EXISTS md_audit_no_update BEFORE UPDATE ON md_audit
BEGIN SELECT RAISE(ABORT, 'the audit log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS md_audit_no_delete BEFORE DELETE ON md_audit
BEGIN SELECT RAISE(ABORT, 'the audit log is append-only'); END;

CREATE TABLE IF NOT EXISTS rec (
  tenant_id        TEXT NOT NULL,
  object           TEXT NOT NULL,
  id               TEXT NOT NULL,
  data             TEXT NOT NULL,              -- JSON document
  system_version   INTEGER NOT NULL DEFAULT 1, -- optimistic concurrency (Bible §8.10)
  created_at       TEXT NOT NULL,
  created_by       TEXT NOT NULL,
  updated_at       TEXT NOT NULL,
  updated_by       TEXT NOT NULL,
  deleted_at       TEXT,                       -- soft delete: recycle bin
  PRIMARY KEY (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS rec_by_object ON rec (tenant_id, object, deleted_at, updated_at);

-- A counter per record type that every insert, update and delete of a record moves. Totals worked out from many records
-- (overdue work per customer, the heatmap) are remembered until the counters of the types they read move (recMemo.ts).
-- Triggers, so that no way of writing a record, now or later, can forget to say it changed.
CREATE TABLE IF NOT EXISTS rec_version (
  tenant_id        TEXT NOT NULL,
  object           TEXT NOT NULL,
  v                INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, object)
);
CREATE TRIGGER IF NOT EXISTS rec_version_ins AFTER INSERT ON rec
BEGIN INSERT INTO rec_version (tenant_id, object, v) VALUES (NEW.tenant_id, NEW.object, 1) ON CONFLICT (tenant_id, object) DO UPDATE SET v = v + 1; END;
CREATE TRIGGER IF NOT EXISTS rec_version_upd AFTER UPDATE ON rec
BEGIN INSERT INTO rec_version (tenant_id, object, v) VALUES (NEW.tenant_id, NEW.object, 1) ON CONFLICT (tenant_id, object) DO UPDATE SET v = v + 1; END;
CREATE TRIGGER IF NOT EXISTS rec_version_del AFTER DELETE ON rec
BEGIN INSERT INTO rec_version (tenant_id, object, v) VALUES (OLD.tenant_id, OLD.object, 1) ON CONFLICT (tenant_id, object) DO UPDATE SET v = v + 1; END;

CREATE TABLE IF NOT EXISTS rec_history (
  history_id       INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id        TEXT NOT NULL,
  object           TEXT NOT NULL,
  record_id        TEXT NOT NULL,
  version          INTEGER NOT NULL,
  action           TEXT NOT NULL,              -- create | update | delete | restore
  changes          TEXT,                       -- {"field": [before, after]}
  actor            TEXT NOT NULL,
  at               TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS rec_history_by_record ON rec_history (tenant_id, record_id, history_id);
CREATE TRIGGER IF NOT EXISTS rec_history_no_update BEFORE UPDATE ON rec_history
BEGIN SELECT RAISE(ABORT, 'record history is append-only'); END;

-- Sign-in (Bible Ch.9): people, their role, and opaque session tokens (only the SHA-256 of a token is stored).
CREATE TABLE IF NOT EXISTS app_user (
  user_id          TEXT PRIMARY KEY,
  tenant_id        TEXT NOT NULL,
  username         TEXT NOT NULL,
  display_name     TEXT NOT NULL,
  password_hash    TEXT NOT NULL,              -- scrypt$<salt hex>$<hash hex>
  role             TEXT NOT NULL,              -- org_admin | branch_manager | head_office | hr | field_officer
  person_object    TEXT,
  person_record_id TEXT,
  active           INTEGER NOT NULL DEFAULT 1,
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL,
  UNIQUE (tenant_id, username)
);

CREATE TABLE IF NOT EXISTS app_session (
  token_hash       TEXT PRIMARY KEY,
  user_id          TEXT NOT NULL REFERENCES app_user(user_id),
  created_at       TEXT NOT NULL,
  expires_at       TEXT NOT NULL
);

-- Workflow approvals (Bible Ch.11). The steps are copied in when the request starts, so a later change to
-- the workflow does not move the goalposts for requests already waiting.
CREATE TABLE IF NOT EXISTS wf_approval (
  approval_id      TEXT PRIMARY KEY,
  tenant_id        TEXT NOT NULL,
  object           TEXT NOT NULL,
  record_id        TEXT NOT NULL,
  workflow         TEXT NOT NULL,              -- api_name of the workflow
  snapshot_seq     INTEGER NOT NULL,           -- the configuration the request started under
  transition       TEXT NOT NULL,
  transition_label TEXT NOT NULL,
  from_state       TEXT NOT NULL,
  pending_state    TEXT NOT NULL,
  to_state         TEXT NOT NULL,
  reject_state     TEXT NOT NULL,
  steps            TEXT NOT NULL,              -- JSON [{label, roles[], sla_hours?}], the applicable ones only
  step_index       INTEGER NOT NULL DEFAULT 0,
  status           TEXT NOT NULL,              -- pending | approved | rejected | withdrawn
  submitted_by     TEXT NOT NULL,
  submitted_at     TEXT NOT NULL,
  step_started_at  TEXT NOT NULL,
  decided_at       TEXT
);
CREATE INDEX IF NOT EXISTS wf_approval_by_record ON wf_approval (tenant_id, record_id, submitted_at);
CREATE INDEX IF NOT EXISTS wf_approval_open ON wf_approval (tenant_id, status, step_started_at);

CREATE TABLE IF NOT EXISTS wf_decision (
  decision_id      INTEGER PRIMARY KEY AUTOINCREMENT,
  approval_id      TEXT NOT NULL REFERENCES wf_approval(approval_id),
  step_index       INTEGER NOT NULL,
  action           TEXT NOT NULL,              -- submitted | approved | rejected | withdrawn
  comment          TEXT,
  actor            TEXT NOT NULL,
  at               TEXT NOT NULL
);
-- A step the customer confirms with a code sent to their mobile. Only a hash of the code is kept; used rows stay as proof.
CREATE TABLE IF NOT EXISTS wf_code (
  code_id          TEXT PRIMARY KEY,
  tenant_id        TEXT NOT NULL,
  object           TEXT NOT NULL,
  record_id        TEXT NOT NULL,
  transition       TEXT NOT NULL,
  phone            TEXT NOT NULL,
  code_hash        TEXT NOT NULL,
  sent_by          TEXT NOT NULL,
  created_at       TEXT NOT NULL,
  expires_at       TEXT NOT NULL,
  attempts         INTEGER NOT NULL DEFAULT 0,
  used_at          TEXT,
  closed_at        TEXT                        -- replaced by a newer code, or it could not be sent
);
CREATE INDEX IF NOT EXISTS wf_code_by_record ON wf_code (tenant_id, record_id, created_at);
CREATE INDEX IF NOT EXISTS wf_code_by_time ON wf_code (tenant_id, created_at);

-- Out of office: while someone is away, another person decides the approval steps they could decide.
CREATE TABLE IF NOT EXISTS wf_delegation (
  delegation_id    TEXT PRIMARY KEY,
  tenant_id        TEXT NOT NULL,
  from_user        TEXT NOT NULL,
  to_user          TEXT NOT NULL,
  starts_on        TEXT NOT NULL,              -- YYYY-MM-DD, India time, inclusive
  ends_on          TEXT NOT NULL,
  note             TEXT,
  created_at       TEXT NOT NULL,
  cancelled_at     TEXT
);
CREATE INDEX IF NOT EXISTS wf_delegation_to ON wf_delegation (tenant_id, to_user, ends_on);

CREATE TRIGGER IF NOT EXISTS wf_decision_no_update BEFORE UPDATE ON wf_decision
BEGIN SELECT RAISE(ABORT, 'approval decisions are append-only'); END;
CREATE TRIGGER IF NOT EXISTS wf_decision_no_delete BEFORE DELETE ON wf_decision
BEGIN SELECT RAISE(ABORT, 'approval decisions are append-only'); END;

-- Super Admin (Bible Ch.36): customer organisations, the plans they subscribe to, and what they use.
-- Plans are data: price per user per month, user caps, module count and storage (definition JSON).
CREATE TABLE IF NOT EXISTS plan (
  plan_id          TEXT PRIMARY KEY,
  label            TEXT NOT NULL,
  price_inr_month  INTEGER,                     -- unused since per-user pricing (always NULL)
  definition       TEXT NOT NULL,               -- JSON PlanDefinition (shared/billing.ts)
  sort             INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS tenant (
  tenant_id        TEXT PRIMARY KEY,
  name             TEXT NOT NULL,
  status           TEXT NOT NULL,               -- trial | active | suspended | closed
  plan_id          TEXT NOT NULL REFERENCES plan(plan_id),
  modules          TEXT NOT NULL DEFAULT '[]',  -- JSON template ids the customer may install
  trial_ends_at    TEXT,
  status_reason    TEXT,
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL
);

-- Usage, rolled up per customer, metric and day (IST). Every billable call adds to one row.
CREATE TABLE IF NOT EXISTS usage_daily (
  tenant_id        TEXT NOT NULL,
  metric           TEXT NOT NULL,
  day              TEXT NOT NULL,               -- YYYY-MM-DD
  qty              INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, metric, day)
);

-- What operators (the vendor's staff) did to customer accounts. Append-only; each entry is also written
-- to that customer's own audit log so they can see it.
CREATE TABLE IF NOT EXISTS op_audit (
  op_audit_id      INTEGER PRIMARY KEY AUTOINCREMENT,
  at               TEXT NOT NULL,
  actor            TEXT NOT NULL,
  actor_name       TEXT NOT NULL,
  tenant_id        TEXT,
  action           TEXT NOT NULL,
  detail           TEXT NOT NULL,
  reason           TEXT
);
CREATE TRIGGER IF NOT EXISTS op_audit_no_update BEFORE UPDATE ON op_audit
BEGIN SELECT RAISE(ABORT, 'operator audit is append-only'); END;
CREATE TRIGGER IF NOT EXISTS op_audit_no_delete BEFORE DELETE ON op_audit
BEGIN SELECT RAISE(ABORT, 'operator audit is append-only'); END;

-- Monthly invoices for the per-user subscription (shared/billing.ts monthlyBill), one per customer and month.
-- MITHRA finance issues them, records payments and suspends accounts that do not pay.
CREATE TABLE IF NOT EXISTS invoice (
  invoice_id       TEXT PRIMARY KEY,
  number           TEXT NOT NULL UNIQUE,         -- MITHRA-2026-12-0001
  tenant_id        TEXT NOT NULL,
  month            TEXT NOT NULL,                -- 2026-12 (IST)
  plan_id          TEXT NOT NULL,
  lines            TEXT NOT NULL,                -- JSON BillLine[]: users and price per user at issue
  amount           INTEGER NOT NULL,             -- rupees
  issued_at        TEXT NOT NULL,
  issued_by        TEXT NOT NULL,
  due_on           TEXT NOT NULL,                -- YYYY-MM-DD
  status           TEXT NOT NULL CHECK (status IN ('due', 'paid', 'void')),
  paid_on          TEXT,
  payment_ref      TEXT,
  closed_by        TEXT,
  note             TEXT,
  UNIQUE (tenant_id, month)
);
CREATE INDEX IF NOT EXISTS invoice_by_status ON invoice (status, due_on);

-- Online payments of invoices through the payment gateway (Razorpay): a Checkout order the customer's admin
-- opens in the app, or a payment link MITHRA finance sends (which works while the account is suspended).
CREATE TABLE IF NOT EXISTS payment (
  payment_id       TEXT PRIMARY KEY,             -- ours; also the gateway receipt / reference_id
  invoice_id       TEXT NOT NULL REFERENCES invoice(invoice_id),
  tenant_id        TEXT NOT NULL,
  kind             TEXT NOT NULL CHECK (kind IN ('checkout', 'link')),
  gateway          TEXT NOT NULL DEFAULT 'razorpay',
  gateway_ref      TEXT NOT NULL UNIQUE,         -- order_… or plink_…
  amount_paise     INTEGER NOT NULL,
  status           TEXT NOT NULL CHECK (status IN ('created', 'paid', 'failed', 'cancelled')),
  short_url        TEXT,                         -- payment links only
  gateway_payment  TEXT,                         -- pay_… once paid
  created_at       TEXT NOT NULL,
  created_by       TEXT NOT NULL,
  paid_at          TEXT,
  note             TEXT                          -- e.g. paid after the invoice was voided: refund or credit it
);
CREATE INDEX IF NOT EXISTS payment_by_invoice ON payment (invoice_id, created_at);

-- Gateway webhook deliveries already handled (x-razorpay-event-id), so a retried delivery is not applied twice.
CREATE TABLE IF NOT EXISTS gateway_event (
  event_id         TEXT PRIMARY KEY,
  received_at      TEXT NOT NULL
);

-- Automations (Bible Ch.12): one row per execution, kept for debugging and replay.
CREATE TABLE IF NOT EXISTS auto_run (
  run_id           TEXT PRIMARY KEY,
  tenant_id        TEXT NOT NULL,
  automation       TEXT NOT NULL,              -- component key: object.api_name
  label            TEXT NOT NULL,
  snapshot_seq     INTEGER NOT NULL,
  trigger          TEXT NOT NULL,              -- record_created | record_updated | … | manual
  object           TEXT NOT NULL,
  record_id        TEXT,
  event            TEXT NOT NULL,              -- the original event, JSON, kept exactly for replay
  chain            TEXT NOT NULL,              -- JSON: the automations and records that led here
  depth            INTEGER NOT NULL,
  status           TEXT NOT NULL,              -- succeeded | failed | skipped | halted | deferred
  condition_result INTEGER,                    -- 1, 0, or NULL when not evaluated
  steps            TEXT NOT NULL,              -- JSON: the outcome of each action
  error            TEXT,
  started_by       TEXT NOT NULL,              -- who caused the event
  started_at       TEXT NOT NULL,
  duration_ms      INTEGER NOT NULL,
  replay_of        TEXT,
  replayed_by_run  TEXT
);
CREATE INDEX IF NOT EXISTS ix_auto_run_auto ON auto_run (tenant_id, automation, started_at);
CREATE INDEX IF NOT EXISTS ix_auto_run_status ON auto_run (tenant_id, status, started_at);

-- The kill switch: an automation can be turned off at once, without a changeset.
CREATE TABLE IF NOT EXISTS auto_switch (
  tenant_id        TEXT NOT NULL,
  automation       TEXT NOT NULL,
  disabled         INTEGER NOT NULL,
  reason           TEXT,
  changed_by       TEXT NOT NULL,
  changed_at       TEXT NOT NULL,
  PRIMARY KEY (tenant_id, automation)
);

-- Photos and signatures attached to records (field evidence, Bible §13.2). Records hold the file ids.
CREATE TABLE IF NOT EXISTS rec_file (
  tenant_id        TEXT NOT NULL,
  file_id          TEXT NOT NULL,
  kind             TEXT NOT NULL,               -- photo | signature
  mime             TEXT NOT NULL,
  size             INTEGER NOT NULL,
  sha256           TEXT NOT NULL,
  bytes            BLOB NOT NULL,
  lat              REAL,                        -- where the device was, when it said so
  lng              REAL,
  accuracy_m       REAL,
  captured_at      TEXT,                        -- the device's clock when taken
  uploaded_by      TEXT NOT NULL,
  uploaded_at      TEXT NOT NULL,
  PRIMARY KEY (tenant_id, file_id)
);

-- Connectors: another system (a loan management system, a CRM, an ERP) sends its records, or MITHRA pulls them,
-- mapped onto one record type and matched on one of its unique fields.
CREATE TABLE IF NOT EXISTS connector (
  tenant_id        TEXT NOT NULL,
  connector_id     TEXT PRIMARY KEY,
  name             TEXT NOT NULL,
  kind             TEXT NOT NULL,
  object           TEXT NOT NULL,
  match_field      TEXT NOT NULL,
  list_path        TEXT NOT NULL DEFAULT '',
  mapping          TEXT NOT NULL,
  token_hash       TEXT NOT NULL UNIQUE,
  token_hint       TEXT NOT NULL,
  pull             TEXT,
  pull_secret      TEXT,
  active           INTEGER NOT NULL DEFAULT 1,
  created_by       TEXT NOT NULL,
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL,
  last_received_at TEXT
);
CREATE TABLE IF NOT EXISTS connector_log (
  tenant_id        TEXT NOT NULL,
  log_id           TEXT PRIMARY KEY,
  connector_id     TEXT NOT NULL,
  source           TEXT NOT NULL,
  test             INTEGER NOT NULL DEFAULT 0,
  received         INTEGER NOT NULL,
  created          INTEGER NOT NULL,
  updated          INTEGER NOT NULL,
  failed           INTEGER NOT NULL,
  problems         TEXT NOT NULL,
  at               TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS connector_log_at ON connector_log (tenant_id, connector_id, at);
-- SFTP files a connector has read (name + time + size), so a file is read once.
CREATE TABLE IF NOT EXISTS connector_file (
  tenant_id        TEXT NOT NULL,
  connector_id     TEXT NOT NULL,
  name             TEXT NOT NULL,
  mtime            INTEGER NOT NULL,
  size             INTEGER NOT NULL,
  done_at          TEXT NOT NULL,
  ok               INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (connector_id, name, mtime, size)
);
-- Changes waiting to be written back to the other system (retried like webhooks).
CREATE TABLE IF NOT EXISTS connector_outbox (
  tenant_id        TEXT NOT NULL,
  outbox_id        TEXT PRIMARY KEY,
  connector_id     TEXT NOT NULL,
  record_id        TEXT NOT NULL,
  kind             TEXT NOT NULL,
  status           TEXT NOT NULL,
  attempts         INTEGER NOT NULL DEFAULT 0,
  next_at          TEXT NOT NULL,
  last_status      INTEGER,
  last_error       TEXT,
  created_at       TEXT NOT NULL,
  sent_at          TEXT
);
CREATE INDEX IF NOT EXISTS connector_outbox_due ON connector_outbox (status, next_at);
-- A "Sign in with …" in progress (OAuth state, hashed); used once, within 10 minutes.
CREATE TABLE IF NOT EXISTS oauth_state (
  state_hash       TEXT PRIMARY KEY,
  tenant_id        TEXT NOT NULL,
  connector_id     TEXT NOT NULL,
  user_id          TEXT NOT NULL,
  redirect_uri     TEXT NOT NULL,
  return_to        TEXT NOT NULL,
  created_at       TEXT NOT NULL
);

-- A person's planned order of work for one day (Planner): the record ids in visiting order.
CREATE TABLE IF NOT EXISTS day_plan (
  tenant_id        TEXT NOT NULL,
  person_id        TEXT NOT NULL,
  plan_date        TEXT NOT NULL,
  item_order       TEXT NOT NULL,
  route            TEXT,
  planned_by       TEXT NOT NULL,
  planned_at       TEXT NOT NULL,
  PRIMARY KEY (tenant_id, person_id, plan_date)
);

-- Role-based access (Admin → Users → Roles & access): 'base:<role>' rows change what a sign-in role may do;
-- 'rol_…' rows are custom roles built on a base role. JSON access: { records: {object: {see, add, edit, remove}}, other, screens }.
CREATE TABLE IF NOT EXISTS access_role (
  tenant_id        TEXT NOT NULL,
  role_id          TEXT NOT NULL,
  name             TEXT,
  description      TEXT,
  base             TEXT NOT NULL,
  access           TEXT NOT NULL,
  changed_by       TEXT NOT NULL,
  changed_at       TEXT NOT NULL,
  PRIMARY KEY (tenant_id, role_id)
);

-- An organisation's own names for the sign-in roles (Names & terms). Missing: the default names.
CREATE TABLE IF NOT EXISTS org_terms (
  tenant_id        TEXT PRIMARY KEY,
  roles            TEXT NOT NULL,               -- JSON { org_admin?, branch_manager?, field_officer? }
  changed_by       TEXT NOT NULL,
  changed_at       TEXT NOT NULL
);

-- Once-only events: a missed approval deadline, a day's scheduled run.
CREATE TABLE IF NOT EXISTS auto_mark (
  tenant_id        TEXT NOT NULL,
  automation       TEXT NOT NULL,
  mark             TEXT NOT NULL,
  at               TEXT NOT NULL,
  PRIMARY KEY (tenant_id, automation, mark)
);

CREATE TABLE IF NOT EXISTS server_setting (
  name             TEXT PRIMARY KEY,
  value            TEXT NOT NULL
);

-- Other ways to sign in (Google today, Mappls World sign-in when it is offered): one row per outside account
-- linked to a MITHRA user. The user's email / phone decide who may link; the link then follows the outside id.
CREATE TABLE IF NOT EXISTS app_identity (
  provider         TEXT NOT NULL,              -- google | mappls_world
  subject          TEXT NOT NULL,              -- the provider's stable account id
  user_id          TEXT NOT NULL REFERENCES app_user(user_id),
  email            TEXT,
  created_at       TEXT NOT NULL,
  last_used_at     TEXT NOT NULL,
  PRIMARY KEY (provider, subject)
);
CREATE INDEX IF NOT EXISTS app_identity_by_user ON app_identity (user_id);

-- One-time sign-in codes sent by SMS. Only a hash of the code is kept.
CREATE TABLE IF NOT EXISTS auth_otp (
  otp_id           TEXT PRIMARY KEY,
  phone            TEXT NOT NULL,
  user_id          TEXT,                       -- null: no account has this number (nothing was sent)
  code_hash        TEXT NOT NULL,
  ip               TEXT,
  created_at       TEXT NOT NULL,
  expires_at       TEXT NOT NULL,
  attempts         INTEGER NOT NULL DEFAULT 0,
  used_at          TEXT
);
CREATE INDEX IF NOT EXISTS auth_otp_by_phone ON auth_otp (phone, created_at);

-- AI Builder (Bible Ch.38): every request, what was understood, what was staged and what a person later changed.
CREATE TABLE IF NOT EXISTS builder_run (
  run_id           TEXT PRIMARY KEY,
  tenant_id        TEXT NOT NULL,
  user_id          TEXT NOT NULL,
  mode             TEXT NOT NULL,              -- genesis | evolution | explain
  prompt           TEXT NOT NULL,
  intent           TEXT NOT NULL,              -- JSON: the requirement played back to the person
  source           TEXT NOT NULL,              -- ai | rules
  model            TEXT,
  status           TEXT NOT NULL,              -- understood | staged | needs_attention | answered | no_match
  changeset_id     TEXT,
  staged           TEXT,                       -- JSON {component ref: hash of what the Builder staged}
  attempts         TEXT,                       -- JSON [{ n, errors[] }]
  result           TEXT,                       -- JSON: walkthrough, notes, or the explain answer
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS builder_run_by_tenant ON builder_run (tenant_id, created_at);

-- The in-app inbox (Bible Ch.19): one row per message per person. Sent by notification templates (through
-- automations) and by the platform itself (changeset reviews). Read receipts are the read_at column.
CREATE TABLE IF NOT EXISTS ntf_message (
  message_id       TEXT PRIMARY KEY,
  tenant_id        TEXT NOT NULL,
  user_id          TEXT NOT NULL,
  source           TEXT NOT NULL,              -- notification component key, or system:<what>
  object           TEXT,
  record_id        TEXT,
  link             TEXT,                       -- an app path for messages not about a record
  title            TEXT NOT NULL,
  body             TEXT NOT NULL,
  urgency          TEXT NOT NULL,              -- urgent | normal
  created_at       TEXT NOT NULL,
  read_at          TEXT
);
CREATE INDEX IF NOT EXISTS ntf_message_by_user ON ntf_message (tenant_id, user_id, created_at);

-- Publishing rules an organisation sets for itself (Bible §37.5): review before publishing, change freezes.
CREATE TABLE IF NOT EXISTS org_policy (
  tenant_id        TEXT PRIMARY KEY,
  require_review   INTEGER NOT NULL DEFAULT 0,
  freeze_until     TEXT,                       -- ISO time; nothing but rollbacks is published before it
  freeze_reason    TEXT,
  changed_by       TEXT NOT NULL,
  changed_at       TEXT NOT NULL
);

-- Comments on a changeset, by the people reviewing it. Append-only.
CREATE TABLE IF NOT EXISTS md_changeset_comment (
  comment_id       INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id        TEXT NOT NULL,
  changeset_id     TEXT NOT NULL,
  author           TEXT NOT NULL,
  kind             TEXT NOT NULL,              -- comment | requested | approved | changes_requested | withdrawn
  body             TEXT,
  at               TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS md_changeset_comment_by_cs ON md_changeset_comment (tenant_id, changeset_id, comment_id);

-- Delivery outside the inbox (Bible Ch.19): each person's channel choices, their devices for push, and the queue
-- of sends (one row per message, channel and address), sent by a worker with retries.
CREATE TABLE IF NOT EXISTS ntf_pref (
  tenant_id        TEXT NOT NULL,
  user_id          TEXT NOT NULL,
  prefs            TEXT NOT NULL,               -- JSON Prefs (server/platform/channels.ts)
  updated_at       TEXT NOT NULL,
  PRIMARY KEY (tenant_id, user_id)
);
-- Meetings with clients and the team (meetings.ts): one row per meeting; invites and reminders go through ntf_outbox.
CREATE TABLE IF NOT EXISTS meeting (
  meeting_id     TEXT PRIMARY KEY,
  tenant_id      TEXT NOT NULL,
  title          TEXT NOT NULL,
  starts_at      TEXT NOT NULL,
  ends_at        TEXT NOT NULL,
  mode           TEXT NOT NULL,               -- in_person | video | phone
  provider       TEXT,                        -- google_meet | teams | zoom | jitsi | webex | whatsapp | other
  link           TEXT,
  place          TEXT,                        -- JSON {label, lat?, lng?}
  client         TEXT,                        -- JSON {object?, id?, name, email?, phone?}
  attendees      TEXT NOT NULL,               -- JSON user ids
  notes          TEXT,
  invite         TEXT NOT NULL,               -- JSON {email, whatsapp, sms}
  remind_min     INTEGER,
  status         TEXT NOT NULL,               -- scheduled | cancelled
  sequence       INTEGER NOT NULL DEFAULT 0,  -- iCalendar SEQUENCE: each update to the invite
  organiser      TEXT NOT NULL,
  cancel_reason  TEXT,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS meeting_by_time ON meeting (tenant_id, starts_at);

-- Combined charts on the Reports dashboard: 2–4 published reports (object.api_name keys) side by side.
CREATE TABLE IF NOT EXISTS report_combo (
  combo_id         TEXT PRIMARY KEY,
  tenant_id        TEXT NOT NULL,
  label            TEXT NOT NULL,
  reports          TEXT NOT NULL,
  created_by       TEXT NOT NULL,
  created_at       TEXT NOT NULL
);

-- Android app installs (Firebase Cloud Messaging registration tokens).
CREATE TABLE IF NOT EXISTS ntf_fcm_token (
  fcm_id           TEXT PRIMARY KEY,
  tenant_id        TEXT NOT NULL,
  user_id          TEXT NOT NULL,
  token            TEXT NOT NULL UNIQUE,
  platform         TEXT NOT NULL,
  created_at       TEXT NOT NULL,
  last_ok_at       TEXT
);

CREATE TABLE IF NOT EXISTS ntf_push_sub (
  sub_id           TEXT PRIMARY KEY,
  tenant_id        TEXT NOT NULL,
  user_id          TEXT NOT NULL,
  endpoint         TEXT NOT NULL UNIQUE,
  p256dh           TEXT NOT NULL,
  auth             TEXT NOT NULL,
  user_agent       TEXT,
  created_at       TEXT NOT NULL,
  last_ok_at       TEXT
);
CREATE TABLE IF NOT EXISTS ntf_outbox (
  out_id           TEXT PRIMARY KEY,
  tenant_id        TEXT NOT NULL,
  user_id          TEXT NOT NULL,
  message_id       TEXT,
  source           TEXT NOT NULL,
  channel          TEXT NOT NULL,               -- email | sms | whatsapp | push
  to_addr          TEXT NOT NULL,               -- e-mail, phone, or the push subscription id
  subject          TEXT NOT NULL,
  body             TEXT NOT NULL,
  link             TEXT,
  urgency          TEXT NOT NULL,
  status           TEXT NOT NULL,               -- queued | digest | bundled | sent | failed
  provider         TEXT,
  attempts         INTEGER NOT NULL DEFAULT 0,
  error            TEXT,
  created_at       TEXT NOT NULL,
  due_at           TEXT NOT NULL,
  sent_at          TEXT
);
CREATE INDEX IF NOT EXISTS ntf_outbox_due ON ntf_outbox (status, due_at);
CREATE INDEX IF NOT EXISTS ntf_outbox_by_tenant ON ntf_outbox (tenant_id, created_at);

-- Keys other systems use on the records API (only the hash of the key is kept), and their idempotent creates.
CREATE TABLE IF NOT EXISTS api_key (
  key_id           TEXT PRIMARY KEY,
  tenant_id        TEXT NOT NULL,
  label            TEXT NOT NULL,
  token_hash       TEXT NOT NULL UNIQUE,
  hint             TEXT NOT NULL,
  objects          TEXT NOT NULL,               -- JSON api_names the key may use
  access           TEXT NOT NULL,               -- read | write
  created_by       TEXT NOT NULL,
  created_at       TEXT NOT NULL,
  last_used_at     TEXT,
  revoked_at       TEXT
);
CREATE TABLE IF NOT EXISTS api_idem (
  key_id           TEXT NOT NULL,
  idem             TEXT NOT NULL,
  record_id        TEXT NOT NULL,
  created_at       TEXT NOT NULL,
  PRIMARY KEY (key_id, idem)
);

-- Public forms: a link anyone can open that creates one record (publicForms.ts).
CREATE TABLE IF NOT EXISTS public_form (
  form_id          TEXT PRIMARY KEY,             -- pf_… random: it is the link
  tenant_id        TEXT NOT NULL,
  label            TEXT NOT NULL,
  object           TEXT NOT NULL,
  fields           TEXT NOT NULL,                -- JSON [{field, required?}]
  defaults         TEXT NOT NULL DEFAULT '{}',   -- JSON values every answer gets
  title            TEXT NOT NULL,
  intro            TEXT,
  thank_you        TEXT,
  consent_text     TEXT,
  daily_limit      INTEGER NOT NULL DEFAULT 100,
  notify_roles     TEXT NOT NULL DEFAULT '["org_admin"]',
  status           TEXT NOT NULL DEFAULT 'live', -- live | paused | closed
  created_by       TEXT NOT NULL,
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS public_form_tenant ON public_form (tenant_id, status);
-- Every answer sent to a public form, taken or refused (the spam log and the rate limits).
CREATE TABLE IF NOT EXISTS public_form_answer (
  answer_id        TEXT PRIMARY KEY,
  tenant_id        TEXT NOT NULL,
  form_id          TEXT NOT NULL,
  token_id         TEXT,                         -- the page's single-use token
  outcome          TEXT NOT NULL,                -- accepted | blocked | duplicate
  reason           TEXT,
  record_id        TEXT,
  ip_hash          TEXT NOT NULL,                -- keyed hash, never the address
  content_hash     TEXT,
  created_at       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS public_form_answer_form ON public_form_answer (form_id, created_at);
CREATE INDEX IF NOT EXISTS public_form_answer_ip ON public_form_answer (ip_hash, created_at);

-- Auto-assign (server/platform/allocation.ts): how new, unassigned field work of one record type is given to
-- someone, the moment it is saved. One rule per record type; nothing is assigned while it is off.
CREATE TABLE IF NOT EXISTS allocation_rule (
  tenant_id        TEXT NOT NULL,
  object           TEXT NOT NULL,
  mode             TEXT NOT NULL,                -- least_loaded | nearest | round_robin
  signed_in_only   INTEGER NOT NULL DEFAULT 1,   -- only people who can sign in to the app
  same_zone_field  TEXT,                         -- a text/picklist field on the work matched against the person's zone
  active           INTEGER NOT NULL DEFAULT 1,
  last_person      TEXT,                         -- round robin: who was given the last one
  updated_by       TEXT NOT NULL,
  updated_at       TEXT NOT NULL,
  PRIMARY KEY (tenant_id, object)
);

-- Questions about an incentive statement (server/platform/people.ts): someone thinks a month's pay is wrong,
-- HR answers. The statement itself is never changed by a question.
CREATE TABLE IF NOT EXISTS incentive_query (
  query_id         TEXT PRIMARY KEY,
  tenant_id        TEXT NOT NULL,
  user_id          TEXT NOT NULL,
  month            TEXT NOT NULL,
  text             TEXT NOT NULL,
  status           TEXT NOT NULL DEFAULT 'open', -- open | answered
  answer           TEXT,
  answered_by      TEXT,
  created_at       TEXT NOT NULL,
  answered_at      TEXT
);
CREATE INDEX IF NOT EXISTS incentive_query_tenant ON incentive_query (tenant_id, status, created_at);

-- Who may see the monthly leaderboard (server/platform/people.ts). Managers always see all of it.
CREATE TABLE IF NOT EXISTS leaderboard_setting (
  tenant_id        TEXT PRIMARY KEY,
  visibility       TEXT NOT NULL DEFAULT 'full', -- full | own_rank | off (for field staff)
  updated_by       TEXT NOT NULL,
  updated_at       TEXT NOT NULL
);

-- The content library (server/platform/library.ts): brochures, rate cards, how-to guides and links for the team.
CREATE TABLE IF NOT EXISTS library_item (
  item_id          TEXT PRIMARY KEY,
  tenant_id        TEXT NOT NULL,
  title            TEXT NOT NULL,
  description      TEXT,
  kind             TEXT NOT NULL,                -- file | link
  file_id          TEXT,
  url              TEXT,                         -- https only
  roles            TEXT NOT NULL,                -- JSON array of roles that see it; empty: everyone
  pinned           INTEGER NOT NULL DEFAULT 0,
  created_by       TEXT NOT NULL,
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL,
  deleted_at       TEXT
);
CREATE INDEX IF NOT EXISTS library_item_tenant ON library_item (tenant_id, deleted_at);
-- The library's own files (PDFs and images), kept apart from field photos: they are not swept after a day.
CREATE TABLE IF NOT EXISTS library_file (
  file_id          TEXT PRIMARY KEY,
  tenant_id        TEXT NOT NULL,
  name             TEXT NOT NULL,
  mime             TEXT NOT NULL,
  size             INTEGER NOT NULL,
  sha256           TEXT NOT NULL,
  bytes            BLOB NOT NULL,
  created_by       TEXT NOT NULL,
  created_at       TEXT NOT NULL
);
-- Who opened what, so managers can see "seen by 7 of 12".
CREATE TABLE IF NOT EXISTS library_view (
  tenant_id        TEXT NOT NULL,
  item_id          TEXT NOT NULL,
  user_id          TEXT NOT NULL,
  first_at         TEXT NOT NULL,
  last_at          TEXT NOT NULL,
  count            INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, item_id, user_id)
);

-- Sign-in security an org admin sets (server/platform/security.ts).
CREATE TABLE IF NOT EXISTS tenant_security (
  tenant_id        TEXT PRIMARY KEY,
  idle_minutes     INTEGER,                      -- sign out after this long without use; null: never
  max_sessions     INTEGER,                      -- devices signed in at once per person; null: no limit
  ip_ranges        TEXT,                         -- JSON array of IPv4/IPv6 CIDR ranges or addresses; null/empty: any
  ip_roles         TEXT,                         -- JSON array of roles the ranges apply to
  updated_by       TEXT NOT NULL,
  updated_at       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS public_form_answer_token ON public_form_answer (token_id);
CREATE INDEX IF NOT EXISTS public_form_answer_tenant ON public_form_answer (tenant_id, created_at);

-- Customers who asked to stop messages from an organisation (by normalised phone or e-mail).
CREATE TABLE IF NOT EXISTS ntf_optout (
  tenant_id        TEXT NOT NULL,
  address          TEXT NOT NULL,
  created_at       TEXT NOT NULL,
  PRIMARY KEY (tenant_id, address)
);

-- Scheduled reports: one row per report and day (or week) sent, so each is sent once even across restarts.
-- Outgoing webhooks: each organisation's connections (secret kept here, never in metadata) and deliveries.
CREATE TABLE IF NOT EXISTS wh_endpoint (
  tenant_id        TEXT NOT NULL,
  endpoint_key     TEXT NOT NULL,
  label            TEXT NOT NULL,
  url              TEXT NOT NULL,
  secret           TEXT NOT NULL,
  active           INTEGER NOT NULL DEFAULT 1,
  created_by       TEXT NOT NULL,
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL,
  PRIMARY KEY (tenant_id, endpoint_key)
);
CREATE TABLE IF NOT EXISTS wh_delivery (
  delivery_id      TEXT PRIMARY KEY,
  tenant_id        TEXT NOT NULL,
  endpoint_key     TEXT NOT NULL,
  event            TEXT NOT NULL,
  source           TEXT NOT NULL,
  payload          TEXT NOT NULL,
  status           TEXT NOT NULL,               -- queued | sent | failed
  attempts         INTEGER NOT NULL DEFAULT 0,
  response_code    INTEGER,
  error            TEXT,
  created_at       TEXT NOT NULL,
  due_at           TEXT NOT NULL,
  sent_at          TEXT
);
CREATE INDEX IF NOT EXISTS wh_delivery_due ON wh_delivery (status, due_at);
CREATE INDEX IF NOT EXISTS wh_delivery_tenant ON wh_delivery (tenant_id, created_at);

-- Sandbox organisations (Bible §37.6): a tenant of their own, linked to the live one, with the copy they started from.
CREATE TABLE IF NOT EXISTS sandbox (
  tenant_id        TEXT PRIMARY KEY,            -- the sandbox tenant
  live_id          TEXT NOT NULL UNIQUE,        -- one sandbox per organisation
  base             TEXT NOT NULL,               -- JSON { "type:key": canonical definition } of live when copied
  created_by       TEXT NOT NULL,
  created_at       TEXT NOT NULL,
  refreshed_at     TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sandbox_user (
  live_user_id     TEXT NOT NULL,
  sandbox_id       TEXT NOT NULL,
  sandbox_user_id  TEXT NOT NULL UNIQUE,
  PRIMARY KEY (live_user_id, sandbox_id)
);

CREATE TABLE IF NOT EXISTS rpt_sent (
  tenant_id        TEXT NOT NULL,
  report_key       TEXT NOT NULL,
  slot             TEXT NOT NULL,               -- the India-time day, or the Monday of the week
  sent_at          TEXT NOT NULL,
  recipients       INTEGER NOT NULL,
  PRIMARY KEY (tenant_id, report_key, slot)
);

-- The work day (shared/people.ts): one per person per India-time date, from Start day to End day. While it is open
-- the phone sends its position; distance is counted from those fixes, then along the road (Mappls World snap).
CREATE TABLE IF NOT EXISTS work_day (
  day_id           TEXT PRIMARY KEY,
  tenant_id        TEXT NOT NULL,
  user_id          TEXT NOT NULL,
  work_date        TEXT NOT NULL,               -- YYYY-MM-DD, India time
  started_at       TEXT NOT NULL,
  ended_at         TEXT,
  ended_how        TEXT,                        -- user | auto (still open after the day ended)
  start_lat        REAL, start_lng REAL, start_acc REAL,
  end_lat          REAL, end_lng REAL,
  source           TEXT NOT NULL,               -- phone (the Android app's service) | browser (while the page is open)
  gps_m            REAL NOT NULL DEFAULT 0,     -- along the fixes that count (accurate, real steps, no jumps)
  road_m           REAL,                        -- along the road, after snapping; null until worked out
  road_status      TEXT NOT NULL DEFAULT 'open', -- open | pending | done | unavailable | too_few
  road_geometry    TEXT,                        -- JSON array of polyline6 strings
  point_count      INTEGER NOT NULL DEFAULT 0,
  kept_t           INTEGER, kept_lat REAL, kept_lng REAL,   -- the last fix that counted
  last_t           INTEGER, last_lat REAL, last_lng REAL, last_acc REAL, last_battery REAL,
  vehicle          TEXT,
  UNIQUE (tenant_id, user_id, work_date)
);
CREATE INDEX IF NOT EXISTS work_day_by_date ON work_day (tenant_id, work_date);

CREATE TABLE IF NOT EXISTS track_point (
  day_id           TEXT NOT NULL,
  t                INTEGER NOT NULL,            -- epoch ms
  lat              REAL NOT NULL,
  lng              REAL NOT NULL,
  acc              REAL,
  speed            REAL,
  counts           INTEGER NOT NULL,            -- 1 when it counted towards distance
  PRIMARY KEY (day_id, t)
) WITHOUT ROWID;

-- Location triggers: who is at which record's place, per automation. One row per visit; kept 10 minutes after
-- leaving so a short step outside does not count as a new visit.
CREATE TABLE IF NOT EXISTS geo_presence (
  tenant_id        TEXT NOT NULL,
  automation       TEXT NOT NULL,
  user_id          TEXT NOT NULL,
  record_id        TEXT NOT NULL,
  entered_t        INTEGER NOT NULL,            -- epoch ms of the first fix inside
  last_in_t        INTEGER NOT NULL,            -- epoch ms of the last fix inside
  confirmed        INTEGER NOT NULL DEFAULT 0,  -- 1 once the stay reached dwell_min
  inside           INTEGER NOT NULL DEFAULT 1,
  left_t           INTEGER,
  PRIMARY KEY (tenant_id, automation, user_id, record_id)
) WITHOUT ROWID;

-- Expense claims: travel (from the work day), daily allowance and other spends; approved by a manager, paid by HR.
CREATE TABLE IF NOT EXISTS expense_claim (
  claim_id         TEXT PRIMARY KEY,
  tenant_id        TEXT NOT NULL,
  user_id          TEXT NOT NULL,
  work_date        TEXT NOT NULL,
  kind             TEXT NOT NULL,
  amount           REAL NOT NULL,               -- what is approved and paid
  claimed_amount   REAL,                        -- what the person asked for, once an approver changed the amount
  adjusted_by      TEXT, adjusted_at TEXT, adjust_note TEXT,
  km               REAL,
  vehicle          TEXT,
  rate             REAL,
  distance_basis   TEXT,                        -- road | gps | stated
  day_id           TEXT,
  note             TEXT,
  receipt_file     TEXT,
  flags            TEXT NOT NULL DEFAULT '[]',  -- JSON: what the approver should look at
  status           TEXT NOT NULL,               -- draft | submitted | approved | rejected | paid
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL,
  submitted_at     TEXT,
  decided_by       TEXT, decided_at TEXT, decision_note TEXT,
  paid_by          TEXT, paid_at TEXT, payment_ref TEXT
);
CREATE INDEX IF NOT EXISTS expense_claim_by_user ON expense_claim (tenant_id, user_id, work_date);
CREATE INDEX IF NOT EXISTS expense_claim_by_status ON expense_claim (tenant_id, status);

-- An incentive statement once HR approves it: the month's lines are kept as they were approved.
CREATE TABLE IF NOT EXISTS incentive_statement (
  tenant_id        TEXT NOT NULL,
  user_id          TEXT NOT NULL,
  month            TEXT NOT NULL,               -- YYYY-MM
  total            REAL NOT NULL,
  lines            TEXT NOT NULL,
  status           TEXT NOT NULL,               -- approved | paid
  approved_by      TEXT NOT NULL, approved_at TEXT NOT NULL,
  paid_by          TEXT, paid_at TEXT, payment_ref TEXT,
  PRIMARY KEY (tenant_id, user_id, month)
);

CREATE TABLE IF NOT EXISTS pay_policy (
  tenant_id        TEXT PRIMARY KEY,
  policy           TEXT NOT NULL,
  changed_by       TEXT NOT NULL,
  changed_at       TEXT NOT NULL
);

-- Heatmaps and area checks (server/platform/location.ts): the account's own parameters. No row: the industry's preset.
CREATE TABLE IF NOT EXISTS location_setting (
  tenant_id        TEXT PRIMARY KEY,
  settings         TEXT NOT NULL,
  changed_by       TEXT NOT NULL,
  changed_at       TEXT NOT NULL
);
`
