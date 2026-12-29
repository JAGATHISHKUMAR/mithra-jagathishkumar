/**
 * Connectors: records from another system (a loan management system, an HR system, a CRM, an ERP such as SAP) brought into
 * MITHRA, mapped onto one record type and matched on one of its unique fields (e.g. Loan ID), so the same loan
 * sent again updates its borrower instead of making a second one.
 *
 * Ways in, all through the same mapping:
 * - Push: the other system sends JSON, XML (SOAP too), CSV or Excel to /api/v1/connect/in with the connector's key
 *   (`mck_…`, shown once). Optionally its own signature (HMAC of the body) is checked too.
 * - Pull: MITHRA calls the other system's API (GET, or POST for APIs that list with a query; JSON, XML or CSV
 *   answers), signs in with a key, a user name and password, or OAuth 2, pages through, and can ask only for what
 *   changed since the last pull. It waits and tries again when the API says to slow down (429).
 * - Files: MITHRA reads CSV, Excel or XML files from the other system's SFTP folder (host key pinned), or the
 *   admin uploads one.
 * - Test: a pasted sample, or the first page or the files waiting, is checked and nothing is saved.
 * Every run is logged. Records go through the same rules, workflows and automations as any other change.
 * Going the other way: write-back (connectorWriteback.ts) sends changes to the other system in its own format;
 * Connections send signed MITHRA events.
 *
 * Nothing here is specific to one vendor: each system names its fields differently, so the admin maps them,
 * helped by rule-based suggestions (field names and common terms), each with its reason. Ready settings for
 * leading CRMs and SAP fill the rest; secrets are kept on the server and never returned.
 */
// The parts live in server/platform/connectors/; this file is the public entry point.
export * from './connectors/model.ts'
export * from './connectors/ingest.ts'
export * from './connectors/signin.ts'
export * from './connectors/pull.ts'
export * from './connectors/sftp.ts'
export * from './connectors/mapping.ts'
export * from './connectors/admin.ts'
export * from './connectors/oauth.ts'
export * from './connectors/push.ts'
