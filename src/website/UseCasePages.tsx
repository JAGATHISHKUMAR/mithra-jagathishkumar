import { ArrowRight, Check } from 'lucide-react'
import { Link, NavLink, useParams } from 'react-router'
import { ART } from './art'
import { USE_CASES, useCaseBySlug, type UseCase } from './content'
import { Flow } from './Flow'
import { LiveBlock } from './LiveBlock'
import { MotionButton } from './MotionButton'
import { mapShot } from './shots'
import { JoinBand } from './SiteLayout'
import { UseCaseCard } from './UseCaseCard'
import { usePageMeta } from './usePageMeta'

export function UseCasesPage() {
  usePageMeta('Use cases · MITHRA', 'How collections, distribution, service, delivery, inspection, pharma and security teams use MITHRA.')
  return (
    <>
      <section className="wrap pagehead">
        <h1 className="t-1">Seven kinds of field work, one platform.</h1>
        <p className="lead">Each industry comes with its own records, workflow, approvals and rules. Open one to see what is inside.</p>
        <MotionButton />
      </section>
      <section className="wrap list-wrap" aria-label="Industries">
        <div className="uc-grid">{USE_CASES.map((u, i) => <UseCaseCard key={u.slug} useCase={u} wide={i === 0 || i === 6} />)}</div>
      </section>
      <JoinBand title="Found yours?" text="Create an account and MITHRA sets it up for you." />
    </>
  )
}

export function UseCasePage() {
  const u = useCaseBySlug(useParams().slug)
  return u ? <UseCaseDetail key={u.slug} u={u} /> : <NotFoundPage />
}

function UseCaseDetail({ u }: { u: UseCase }) {
  usePageMeta(`${u.name} · MITHRA`, u.lead)
  const a = ART[u.module]
  const shot = mapShot(u.module)
  const start = `/signup?industry=${u.module}`
  return (
    <>
      <nav className="wrap subnav" aria-label="Industries">
        {USE_CASES.map((x) => <NavLink key={x.slug} to={`/use-cases/${x.slug}`}>{x.short}</NavLink>)}
      </nav>
      <section className={`uc-head ${a.deep ? 'deep' : ''}`} style={{ background: a.ground }}>
        <div className="wrap split">
        <div>
          <p className="who">{u.who}</p>
          <h1 className="t-1">{u.headline}</h1>
          <p className="lead">{u.lead}</p>
          <div className="cta"><Link to={start} className={`btn lg ${a.deep ? 'light' : ''}`}>Start with this setup <ArrowRight aria-hidden /></Link></div>
        </div>
        <div className={`uc-stage ${!shot ? 'solo' : a.flip ? 'flip' : ''}`}>
          <LiveBlock module={u.module} className="uc-block" />
          <MotionButton />
          {shot && <div className="phone-crop"><img className="phone" src={shot} alt={`${u.name}: the day’s work on a Mappls World map, on a phone`} /></div>}
        </div>
        </div>
      </section>
      <section className="section tint" aria-labelledby="flow-title">
        <div className="wrap">
          <h2 className="t-2" id="flow-title">{u.flowTitle}</h2>
          <Flow steps={u.flow} />
          <p className="flow-note">{u.flowNote}</p>
        </div>
      </section>
      <section className="section wrap cols" aria-label="What is included">
        <div>
          <h2 className="t-2">What you keep track of</h2>
          <dl className="facts">{u.records.map((r) => <div key={r.title}><dt>{r.title}</dt><dd>{r.text}</dd></div>)}</dl>
        </div>
        <div>
          <h2 className="t-2">What MITHRA watches for you</h2>
          <ul className="points tight">{u.rules.map((r) => <li key={r.title}><Check aria-hidden /><div><h3>{r.title}</h3><p>{r.text}</p></div></li>)}</ul>
        </div>
      </section>
      <JoinBand title="Every limit, step and name can be changed." text="Start with this setup, then fit it to your company." to={start} />
    </>
  )
}

export function NotFoundPage() {
  usePageMeta('Page not found · MITHRA', 'This page does not exist.')
  return (
    <section className="wrap pagehead">
      <h1 className="t-1">This page does not exist.</h1>
      <p className="lead">The address may have changed. All industries are on the use cases page.</p>
      <div className="cta"><Link to="/use-cases" className="btn lg">See the use cases</Link></div>
    </section>
  )
}
