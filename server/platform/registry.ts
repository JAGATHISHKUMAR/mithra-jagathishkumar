/**
 * The Metadata Registry (Product Bible Ch.7): changesets → plan → apply → snapshot, with rollback and audit.
 * Every configuration change (Studio, API, template install, rollback) goes through this one pipeline.
 */
// The parts live in server/platform/registry/; this file is the public entry point.
export * from './registry/core.ts'
export * from './registry/changesets.ts'
export * from './registry/plan.ts'
export * from './registry/checks.ts'
export * from './registry/apply.ts'
export * from './registry/snapshots.ts'
export * from './registry/rollback.ts'
export * from './registry/audit.ts'
