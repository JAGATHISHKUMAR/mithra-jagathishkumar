import { Check, Copy, Link2 } from 'lucide-react'
import { useState } from 'react'
import { Card } from '../../components/ui/Card'
import { PORTALS, portalLink, type PortalId } from '../../services/auth/portal'

/** Copy a link; where the clipboard is not allowed (plain http on a LAN), select it for the person to copy. */
function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false)
  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      window.prompt('Copy this link:', text)
    }
  }
  return (
    <button type="button" onClick={() => void copy()} aria-label={`Copy the ${label} link`} className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-brand-700 hover:bg-brand-50">
      {copied ? <Check className="size-3.5" aria-hidden /> : <Copy className="size-3.5" aria-hidden />} {copied ? 'Copied' : 'Copy'}
    </button>
  )
}

/** The sign-in links to hand out: each portal has its own address and lets in only the people it is for. */
export function SignInLinks({ portals, intro, className = '' }: { portals: PortalId[]; intro: string; className?: string }) {
  return (
    <Card className={`p-4 ${className}`}>
      <h2 className="flex items-center gap-2 text-sm font-semibold text-ink-900">
        <Link2 className="size-4 text-brand-700" aria-hidden /> Sign-in links
      </h2>
      <p className="mt-1 text-xs text-ink-500">{intro}</p>
      <ul className="mt-3 divide-y divide-line">
        {portals.map((id) => {
          const p = PORTALS[id]
          const link = portalLink(id)
          return (
            <li key={id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
              <div className="min-w-48 flex-1">
                <p className="text-sm font-medium text-ink-900">{p.title}</p>
                <p className="text-xs text-ink-500">For {p.audience}.</p>
              </div>
              <a href={link} className="break-all font-mono text-xs text-brand-700 underline-offset-2 hover:underline" target="_blank" rel="noreferrer">{link}</a>
              <CopyButton text={link} label={p.title} />
            </li>
          )
        })}
      </ul>
    </Card>
  )
}
