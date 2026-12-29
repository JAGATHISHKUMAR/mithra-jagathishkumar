import { PoweredBy } from '../components/PoweredBy'
import { ArrowRight, BadgeCheck, Camera, ClipboardList, FileSpreadsheet, GitBranch, Languages, ListChecks, MapPinned, Radio, ReceiptIndianRupee, Route as RouteIcon, UserCheck } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { Link } from 'react-router'
import { USE_CASES } from './content'
import stepAccount from './art/step-account.svg'
import stepDay from './art/step-day.svg'
import stepSetup from './art/step-setup.svg'
import stepTeam from './art/step-team.svg'
import forms from './shots/forms.webp'
import mapCustomers from './shots/map-customers.webp'
import mapDrive from './shots/map-drive.webp'
import mapReach from './shots/map-reach.webp'
import mapRoute from './shots/map-route.webp'
import mapTeam from './shots/map-team.webp'
import phoneDrive from './shots/phone-drive.webp'
import phoneMap from './shots/phone-microfinance.webp'
import workflow from './shots/workflow.webp'
import { JoinBand } from './SiteLayout'
import { Town } from './Town'
import { UseCaseCard } from './UseCaseCard'
import { usePageMeta } from './usePageMeta'

type Point = { icon: LucideIcon; title: string; text: string }

const FIELD: Point[] = [
  { icon: RouteIcon, title: 'The day on a map', text: 'Every visit, order, job or delivery as a pin on a Mappls World map, coloured by when it is due.' },
  { icon: ListChecks, title: 'A list and a week plan', text: 'The same work with the most overdue first, and a plan for the days ahead.' },
  { icon: Camera, title: 'Proof from the spot', text: 'Photos with time and place, and signatures. Photos taken without signal are kept on the phone and sent later.' },
  { icon: ReceiptIndianRupee, title: 'Claims and pay in view', text: 'Travel from the work day, other expenses with a receipt, and the month so far.' },
]
const MANAGER: Point[] = [
  { icon: Radio, title: 'Who is on duty now', text: 'A live map and attendance, only between Start day and End day.' },
  { icon: UserCheck, title: 'Work on the right person', text: 'See who is overloaded, then assign or move work.' },
  { icon: BadgeCheck, title: 'Decisions in one place', text: 'Approvals with their deadlines, and a stand-in while you are away.' },
  { icon: MapPinned, title: 'Is this a good area?', text: 'Heatmaps, and a check of any spot that ranks the customers around it.' },
]
const ADMIN: Point[] = [
  { icon: ClipboardList, title: 'Forms you can change', text: 'Drag questions, choose when each one shows, and check it in the phone preview.' },
  { icon: GitBranch, title: 'Workflows in plain steps', text: 'Who moves the work on, what it asks for, and who must approve.' },
  { icon: Languages, title: 'Your own words', text: 'Rename roles, records and steps to match how your company talks.' },
  { icon: FileSpreadsheet, title: 'Upload what you have', text: 'Bring in places, people and records from Excel or CSV. Every row is checked first.' },
]

const STEPS = [
  { art: stepAccount, title: 'Create your account', text: 'Your company, your name and your industry.' },
  { art: stepSetup, title: 'Get a working setup', text: 'Forms, workflow, rules and the field app for that industry are ready at once.' },
  { art: stepTeam, title: 'Add your people', text: 'Invite managers and the field team, and set who covers which place.' },
  { art: stepDay, title: 'Start the day', text: 'Assign the first work. It appears on their phones.' },
]

const MAPS = [
  { src: mapCustomers, title: 'Every customer, by status', text: 'Overdue, pending and done, each in its own colour.', alt: 'A map of south Bengaluru with customers as coloured pins around the branch' },
  { src: mapRoute, title: 'The best order to visit', text: 'Stops in order, on real roads, with distance and time.', alt: 'A map with a road route through numbered stops' },
  { src: mapDrive, title: 'See the way in 3D', text: 'Preview the drive turn by turn before setting off.', alt: 'A 3D street map with the route and an arrow at the next turn' },
]

function Points({ items }: { items: Point[] }) {
  return (
    <ul className="points">
      {items.map((p) => (
        <li key={p.title}>
          <p.icon aria-hidden />
          <div><h3>{p.title}</h3><p>{p.text}</p></div>
        </li>
      ))}
    </ul>
  )
}

export function HomePage() {
  usePageMeta('MITHRA: the field workforce platform', 'MITHRA runs field work for collections, distribution, service, delivery, inspection, pharma and security teams, on Mappls World maps.')
  return (
    <>
      <section className="hero">
        <Town live />
        <div className="wrap hero-copy">
          <h1 className="t-hero">Intelligence <em>on the ground</em>.</h1>
          <p className="lead">Your field team sees what to do next. Managers see how the day is going. MITHRA comes ready for seven industries, on Mappls World maps.</p>
          <div className="cta">
            <Link to="/signup" className="btn lg">Create an account <ArrowRight aria-hidden /></Link>
            <Link to="/use-cases" className="btn lg glass">See the use cases</Link>
          </div>
          <a className="powered-link" href="https://about.mappls.world/"><PoweredBy /></a>
        </div>
      </section>

      <section className="section tint" id="maps" aria-labelledby="map-title">
        <div className="wrap">
          <h2 className="t-1" id="map-title">See the whole day on the map.</h2>
          <p className="lead">Who to visit, how to get there, and how far your team can reach in 10 or 20 minutes.</p>
          <img className="screen" src={mapReach} width={1824} height={1290} loading="lazy" alt="A map of Bengaluru with the area an officer can reach in 10 and in 20 minutes shaded, and customers as pins" />
          <div className="maps">
            {MAPS.map((m) => <figure key={m.title}><img src={m.src} width={1116} height={1170} loading="lazy" alt={m.alt} /><figcaption>{m.title}<span>{m.text}</span></figcaption></figure>)}
          </div>
          <p className="map-note"><PoweredBy /> <span>Real MITHRA screens from the microfinance setup, with invented customers. Maps © Mappls.</span></p>
        </div>
      </section>

      <section className="section" id="use-cases" aria-labelledby="uc-title">
        <div className="wrap">
          <h2 className="t-1" id="uc-title">Ready for your kind of field work.</h2>
          <p className="lead">Choose your industry and MITHRA sets up its forms, workflow and rules. Change any of it later, without code.</p>
          <div className="uc-grid">
            {USE_CASES.map((u, i) => <UseCaseCard key={u.slug} useCase={u} wide={i === 0} />)}
            <Link to="/signup" className="uc-other">
              <h3 className="t-3">Something else?</h3>
              <p>Start from the closest industry, then add your own forms and steps.</p>
              <img src={stepSetup} width={312} height={250} loading="lazy" alt="" />
              <span className="go" aria-hidden><ArrowRight /></span>
            </Link>
          </div>
        </div>
      </section>

      <section className="section" id="field" aria-labelledby="field-title">
        <div className="wrap split">
          <div>
            <h2 className="t-1" id="field-title">In the field, the next stop is clear.</h2>
            <Points items={FIELD} />
          </div>
          <div className="phones mat gold">
            <img className="phone" src={phoneMap} width={780} height={1688} loading="lazy" alt="The map on a phone, with the day’s visits coloured by when they are due" />
            <img className="phone" src={phoneDrive} width={780} height={1688} loading="lazy" alt="A 3D preview of the drive to the next stop on a phone" />
          </div>
        </div>
      </section>

      <section className="section night" id="managers" aria-labelledby="mgr-title">
        <div className="wrap">
          <h2 className="t-1" id="mgr-title">Managers see the field, not a report.</h2>
          <p className="lead">What is open, what is late and who needs help, for the places each manager covers.</p>
          <img className="screen" src={mapTeam} width={1662} height={777} loading="lazy" alt="The manager’s map, with customers by status and each officer’s last reported position" />
          <Points items={MANAGER} />
        </div>
      </section>

      <section className="section" id="admins" aria-labelledby="adm-title">
        <div className="wrap">
          <h2 className="t-1" id="adm-title">Make it yours, without code.</h2>
          <p className="lead">Changes are prepared as a draft. Nothing reaches the field until you publish it.</p>
          <div className="pair">
            <figure><div className="mat peri"><img className="screen" src={forms} width={1920} height={1200} loading="lazy" alt="The form designer with a work order form" /></div><figcaption>The form designer</figcaption></figure>
            <figure><div className="mat mint"><img className="screen" src={workflow} width={1920} height={1200} loading="lazy" alt="Workflows and rules for work orders, with suggestions for field service" /></div><figcaption>Workflows and rules</figcaption></figure>
          </div>
          <Points items={ADMIN} />
        </div>
      </section>

      <section className="section tint" aria-labelledby="start-title">
        <div className="wrap">
          <h2 className="t-1" id="start-title">From sign-up to the first visit.</h2>
          <ol className="steps">
            {STEPS.map((s, i) => (
              <li key={s.title}><img src={s.art} width={312} height={250} loading="lazy" alt="" /><span className="num" aria-hidden>{i + 1}</span><h3 className="t-3">{s.title}</h3><p>{s.text}</p></li>
            ))}
          </ol>
        </div>
      </section>

      <JoinBand title="Try it with your own team." text="Pick your industry and look around with a trial account." />
    </>
  )
}
