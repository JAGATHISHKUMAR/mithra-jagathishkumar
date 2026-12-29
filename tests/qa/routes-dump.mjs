// Prints every route the platform API serves, as JSON: [{ method, path }]. Uses the router's own listRoutes(),
// so a new route appears in the QA suites without anyone remembering to list it. Run on an empty in-memory database.
process.env.PLATFORM_DB = ':memory:'
const { platformRouter } = await import('../../server/platform/routes.ts')

const out = []
function walk(router, prefix) {
  for (const r of router.listRoutes()) {
    const paths = Array.isArray(r.path) ? r.path : [r.path]
    for (const p of paths) {
      if (typeof p !== 'string') continue
      const here = prefix + (p === '/' ? '' : p)
      if (r.router) walk(r.router, here)
      else for (const m of r.methods ?? []) if (m !== 'HEAD' && m !== '*') out.push({ method: m, path: `/api/v1${here || '/'}` })
    }
  }
}
walk(platformRouter, '')
const seen = new Set()
const unique = out.filter((r) => !seen.has(r.method + r.path) && seen.add(r.method + r.path))
process.stdout.write(JSON.stringify(unique))
process.exit(0)
