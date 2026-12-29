import { ArrowRight, ArrowUpCircle, CheckCircle2, Clock, FlaskConical, Loader2, Lock, PackageOpen } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { useToast } from '../../components/ui/useToast'
import { papi } from '../../services/platform/api'
import { useMetadata } from '../../services/platform/metadataContext'
import { Page, PageTitle, PlatformErrorNotice } from '../records/PlatformNotice'

type Template = {
  id: string
  label: string
  industry: string
  pattern?: string
  description: string
  counts: { objects: number; fields: number; validation_rules: number; forms: number; list_views: number; workflows?: number; automations?: number; apps: number }
  sample_records: number
  installed: boolean
  /** Installed, but this version of the module changes some of its parts. */
  update_available?: boolean
  has_records: boolean
  /** Part of this organisation's subscription; only these can be installed. */
  in_plan?: boolean
}
/** account: the module MITHRA set up the account with, while no industry is installed. */
type Industry = { installed: string[]; pending: string[]; account?: string | null }

/**
 * The organisation's industry (one per organisation): the admin chooses the module that matches its field work,
 * then builds anything else with its own forms and logic. The server refuses a second industry.
 */
export function TemplatesPage() {
  const { snap, refresh } = useMetadata()
  const [templates, setTemplates] = useState<Template[] | null>(null)
  const [industry, setIndustry] = useState<Industry>({ installed: [], pending: [] })
  const [error, setError] = useState<unknown>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const navigate = useNavigate()
  const toast = useToast()

  useEffect(() => {
    const ctrl = new AbortController()
    papi<{ templates: Template[]; industry?: Industry }>('/templates', { signal: ctrl.signal }).then(
      (r) => {
        setTemplates([...r.templates].sort((a, b) => Number(b.in_plan !== false) - Number(a.in_plan !== false)))
        setIndustry(r.industry ?? { installed: r.templates.filter((t) => t.installed).map((t) => t.id), pending: [] })
        setError(null)
      },
      (e) => !ctrl.signal.aborted && setError(e),
    )
    return () => ctrl.abort()
  }, [attempt, snap?.seq])

  const install = async (t: Template) => {
    setBusy(`install:${t.id}`)
    setError(null)
    try {
      const r = await papi<{ changeset_id: string }>(`/templates/${t.id}/install`, { method: 'POST' })
      navigate(`/studio/changesets/${r.changeset_id}`)
    } catch (e) {
      setError(e)
    } finally {
      setBusy(null)
    }
  }

  const sample = async (t: Template) => {
    setBusy(`sample:${t.id}`)
    setError(null)
    try {
      const r = await papi<{ created: number; reused?: number }>(`/templates/${t.id}/sample-data`, { method: 'POST' })
      toast.show(`${r.created} synthetic sample records added${r.reused ? ` (its work is assigned to the ${r.reused} team members already there)` : ''}.`)
      await refresh()
      setAttempt((a) => a + 1)
    } catch (e) {
      setError(e)
    } finally {
      setBusy(null)
    }
  }

  const mine = templates?.filter((t) => industry.installed.includes(t.id)) ?? []
  const waiting = templates?.filter((t) => industry.pending.includes(t.id)) ?? []
  const chosen = mine.length > 0 || waiting.length > 0
  const others = (templates?.filter((t) => !industry.installed.includes(t.id) && !industry.pending.includes(t.id)) ?? []).sort((a, b) => Number(b.id === industry.account) - Number(a.id === industry.account))

  return (
    <Page wide>
      <PageTitle
        title={chosen ? 'Your industry' : 'Choose your industry'}
        subtitle={
          chosen
            ? 'Its forms, workflow and rules are yours to change. Add anything else with your own forms.'
            : 'Pick the one that matches your field work. You review everything before it goes live.'
        }
      />
      {error ? <div className="mb-4"><PlatformErrorNotice error={error} onRetry={() => setAttempt((a) => a + 1)} /></div> : null}
      {!templates && !error && <p role="status" className="flex items-center gap-2 text-sm text-ink-500"><Loader2 className="size-4 animate-spin" aria-hidden /> Loading industries…</p>}

      {waiting.map((t) => (
        <Card key={t.id} className="mb-4 flex flex-wrap items-center gap-3 border-amber-200 bg-amber-50 p-4">
          <Clock className="size-5 text-amber-800" aria-hidden />
          <p className="flex-1 text-sm text-amber-900"><span className="font-semibold">{t.label}</span> is your industry in the draft and waits to be published.</p>
          <Link to="/studio/changesets" className="text-sm font-semibold text-amber-900 underline underline-offset-2">Review and publish</Link>
        </Card>
      ))}

      {mine.length > 1 && <p className="mb-4 rounded-lg bg-canvas px-3 py-2 text-sm text-ink-700">This organisation installed {mine.length} industries before the one-industry rule. They keep working; no more can be added.</p>}

      {mine.length > 0 && (
        <div className="mb-6 grid gap-4 lg:grid-cols-2">
          {mine.map((t) => (
            <TemplateCard key={t.id} t={t} busy={busy} onInstall={install} onSample={sample} mine />
          ))}
          <Card className="flex flex-col justify-center gap-3 p-5">
            <h2 className="font-semibold">Make it yours</h2>
            <p className="text-sm text-ink-700">Add your own forms for anything your industry does not cover, then the steps, checks and automations behind them.</p>
            <div className="flex flex-wrap gap-2">
              <Link to="/studio/forms" className="inline-flex items-center gap-1 rounded-lg bg-brand-600 px-3 py-2 text-sm font-semibold text-white hover:bg-brand-700">Forms <ArrowRight className="size-4" aria-hidden /></Link>
              <Link to="/studio/logic" className="inline-flex items-center gap-1 rounded-lg border border-line px-3 py-2 text-sm font-semibold text-ink-900 hover:bg-canvas">Workflows & rules <ArrowRight className="size-4" aria-hidden /></Link>
            </div>
          </Card>
        </div>
      )}

      {chosen ? (
        others.length > 0 && (
          <details className="rounded-card border border-line bg-surface p-4">
            <summary className="cursor-pointer text-sm font-medium text-ink-900">Other industries ({others.length})</summary>
            <p className="mt-2 flex items-center gap-1.5 text-sm text-ink-500"><Lock className="size-4" aria-hidden /> An organisation works in one industry. To change it, ask your MITHRA contact.</p>
            <ul className="mt-3 grid gap-2 sm:grid-cols-2">
              {others.map((t) => (
                <li key={t.id} className="rounded-lg bg-canvas px-3 py-2 text-sm"><span className="font-medium text-ink-900">{t.label}</span> <span className="text-ink-500">· {t.industry}</span></li>
              ))}
            </ul>
          </details>
        )
      ) : (
        <>
        {templates && <p className="mb-4 text-sm text-ink-700">Your subscription includes {templates.filter((t) => t.in_plan !== false).length} of these{templates.filter((t) => t.in_plan !== false).length > 1 ? '; choose the one your organisation works in' : ''}.</p>}
        <div className="grid gap-4 lg:grid-cols-2">
          {others.map((t) => (
            <TemplateCard key={t.id} t={t} busy={busy} onInstall={install} onSample={sample} recommended={t.id === industry.account} />
          ))}
        </div>
        </>
      )}
    </Page>
  )
}

function TemplateCard({ t, busy, onInstall, onSample, mine = false, recommended = false }: { t: Template; busy: string | null; onInstall: (t: Template) => void; onSample: (t: Template) => void; mine?: boolean; recommended?: boolean }) {
  return (
    <Card className={`flex flex-col p-5 ${t.in_plan === false ? 'bg-canvas' : ''} ${mine || recommended ? 'ring-2 ring-brand-500' : ''}`}>
      {recommended && <p className="mb-3 -mt-1 text-xs font-semibold text-brand-700">Recommended: MITHRA set up your account for this module</p>}
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="grid size-11 place-items-center rounded-2xl bg-brand-50 text-brand-700"><PackageOpen className="size-5" aria-hidden /></span>
          <div>
            <h2 className="font-semibold">{t.label}</h2>
            <p className="text-xs text-ink-500">{t.industry}</p>
            {t.pattern && <p className="mt-1 inline-block rounded-full bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-700">{t.pattern}</p>}
          </div>
        </div>
        {t.installed && (t.update_available
          ? <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800 ring-1 ring-inset ring-amber-200"><ArrowUpCircle className="size-3.5" aria-hidden /> Update available</span>
          : <span className="inline-flex items-center gap-1 rounded-full bg-green-50 px-2 py-0.5 text-xs font-medium text-green-800 ring-1 ring-inset ring-green-200"><CheckCircle2 className="size-3.5" aria-hidden /> Your industry</span>)}
      </div>
      <p className="mt-3 text-sm text-ink-700">{t.description}</p>
      <p className="mt-3 text-xs text-ink-500">
        {t.counts.forms} forms{t.counts.workflows ? ` · ${t.counts.workflows} workflow${t.counts.workflows === 1 ? '' : 's'}` : ''} · {t.counts.validation_rules + (t.counts.automations ?? 0)} rules · {t.counts.apps} app
      </p>
      {t.in_plan === false ? (
        <p className="mt-auto flex items-center gap-1.5 pt-4 text-sm text-ink-500"><Lock className="size-4" aria-hidden /> Not in your subscription. Ask MITHRA to add this module.</p>
      ) : (
        <div className="mt-auto flex flex-wrap gap-2 pt-4">
          <Button onClick={() => onInstall(t)} disabled={!!busy} variant={t.installed && !t.update_available ? 'secondary' : 'primary'}>
            {busy === `install:${t.id}` && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {!t.installed ? 'Choose this industry…' : t.update_available ? 'Update (review changes)' : 'Reinstall (review changes)'}
          </Button>
          {t.installed && !t.has_records && (
            <Button variant="secondary" onClick={() => onSample(t)} disabled={!!busy}>
              {busy === `sample:${t.id}` ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <FlaskConical className="size-4" aria-hidden />}
              Add {t.sample_records} sample records (synthetic)
            </Button>
          )}
        </div>
      )}
      {t.installed && t.has_records && <p className="mt-2 text-xs text-ink-500">Its objects have records, so sample data is not offered.</p>}
    </Card>
  )
}
