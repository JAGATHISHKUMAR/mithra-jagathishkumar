import { ArrowRight } from 'lucide-react'
import { Link } from 'react-router'
import { ART } from './art'
import type { UseCase } from './content'
import { LiveBlock } from './LiveBlock'

export function UseCaseCard({ useCase: u, wide = false }: { useCase: UseCase; wide?: boolean }) {
  const a = ART[u.module]
  return (
    <Link to={`/use-cases/${u.slug}`} className={`uc-card ${wide ? 'wide' : ''} ${a.deep ? 'deep' : ''}`} style={{ background: a.ground }}>
      <div className="uc-text">
        <h3 className="t-3">{u.name}</h3>
        <p>{u.headline}</p>
      </div>
      <LiveBlock module={u.module} className="uc-art" />
      <span className="go" aria-hidden><ArrowRight /></span>
    </Link>
  )
}
