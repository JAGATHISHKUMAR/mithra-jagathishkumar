import { ArrowRight, Menu, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router'
import { PoweredBy } from '../components/PoweredBy'
import { getSession } from '../services/auth/session'
import { USE_CASES } from './content'
import { Town } from './Town'

const NAV = [
  { to: '/', label: 'Overview' },
  { to: '/use-cases', label: 'Use cases' },
]

function SiteLogo() {
  return (
    <Link to="/" className="site-logo" aria-label="MITHRA, powered by Mappls World">
      <img src="/favicon.svg" alt="" width={32} height={32} />
      <span>MITHRA</span>
      <PoweredBy />
    </Link>
  )
}

/** Header, page and footer. Links into the app are plain links: the app is a separate download. */
export function SiteLayout() {
  const { pathname, hash } = useLocation()
  // The page whose menu was opened: going to another page closes it.
  const [openOn, setOpenOn] = useState<string | null>(null)
  const open = openOn === pathname
  const signedIn = !!getSession()

  useEffect(() => {
    const target = hash ? document.getElementById(hash.slice(1)) : null
    if (target) target.scrollIntoView()
    else window.scrollTo(0, 0)
  }, [pathname, hash])

  const signIn = <a href="/signin" className="btn ghost sm">{signedIn ? 'Open MITHRA' : 'Sign in'}</a>
  return (
    <div className="mw-site">
      <a href="#content" className="skip">Skip to content</a>
      <header className="site-header">
        <div className="wrap site-bar">
          <SiteLogo />
          <nav aria-label="Main" className="site-nav">
            {NAV.map((n) => <NavLink key={n.to} to={n.to} end={n.to === '/'}>{n.label}</NavLink>)}
          </nav>
          <div className="site-actions">
            <span className="wide-only">{signIn}</span>
            <Link to="/signup" className="btn sm">Create an account</Link>
            <button type="button" className="menu-btn" aria-expanded={open} aria-controls="site-menu" aria-label={open ? 'Close menu' : 'Open menu'} onClick={() => setOpenOn(open ? null : pathname)}>
              {open ? <X aria-hidden /> : <Menu aria-hidden />}
            </button>
          </div>
        </div>
        {open && (
          <nav id="site-menu" aria-label="Menu" className="site-menu wrap" onKeyDown={(e) => e.key === 'Escape' && setOpenOn(null)}>
            {NAV.map((n) => <NavLink key={n.to} to={n.to} end={n.to === '/'} onClick={() => setOpenOn(null)}>{n.label}</NavLink>)}
            <a href="/signin">{signedIn ? 'Open MITHRA' : 'Sign in'}</a>
          </nav>
        )}
      </header>
      <main id="content" tabIndex={-1}><Outlet /></main>
      <footer className="site-footer">
        <div className="wrap foot-grid">
          <div>
            <SiteLogo />
            <p>The field workforce platform.</p>
          </div>
          <nav aria-label="Use cases">
            <h2 className="foot-title">Use cases</h2>
            {USE_CASES.map((u) => <Link key={u.slug} to={`/use-cases/${u.slug}`}>{u.name}</Link>)}
          </nav>
          <nav aria-label="Sign in">
            <h2 className="foot-title">Sign in</h2>
            <a href="/field">Field app</a>
            <a href="/manage">Manager</a>
            <a href="/admin">Admin</a>
          </nav>
          <nav aria-label="Mappls World">
            <h2 className="foot-title">Mappls World</h2>
            <a href="https://about.mappls.world/">About</a>
            <a href="https://mappls.world/">Open the map</a>
            <a href="https://developers.mappls.world/">Developers</a>
          </nav>
        </div>
        <div className="wrap foot-end">Product screens on this site show invented demo records.</div>
      </footer>
    </div>
  )
}

/** The closing invitation on the overview and use case pages. */
export function JoinBand({ title, text, to = '/signup' }: { title: string; text: string; to?: string }) {
  return (
    <section className="wrap band-wrap">
      <div className="band">
        <div>
          <h2 className="t-1">{title}</h2>
          <p>{text}</p>
          <Link to={to} className="btn lg light">Create an account <ArrowRight aria-hidden /></Link>
        </div>
        <div className="band-town" aria-hidden="true"><Town /></div>
      </div>
    </section>
  )
}
