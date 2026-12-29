/** Which page an address belongs to. Everything not listed here is the app (or its sign-in). */
export type PageKind = { name: 'optout'; token: string } | { name: 'public-form'; id: string } | { name: 'website' } | { name: 'app' }

export function pageKind(pathname: string): PageKind {
  // A customer's link to stop messages: its own page, outside sign-in and the app.
  const optout = /^\/optout\/([^/]+)\/?$/.exec(pathname)
  if (optout) return { name: 'optout', token: decodeURIComponent(optout[1]) }
  // A public form anyone may answer: its own page too, no sign-in.
  const form = /^\/f\/(pf_[A-Za-z0-9_-]+)\/?$/.exec(pathname)
  if (form) return { name: 'public-form', id: form[1] }
  // The public website: the front page and its other pages. /welcome is its old address.
  if (/^\/(|welcome|signup|use-cases(\/[^/]+)?)\/?$/.test(pathname)) return { name: 'website' }
  return { name: 'app' }
}
