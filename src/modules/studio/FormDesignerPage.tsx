import { ArrowLeft, ClipboardList, ExternalLink, ListTree } from 'lucide-react'
import { Link, useParams } from 'react-router'
import type { ObjectDef } from '../../../shared/metadata.ts'
import { ButtonLink } from '../../components/ui/Button'
import { EmptyState } from '../../components/ui/EmptyState'
import { useMetadata } from '../../services/platform/metadataContext'
import { ObjectIcon } from '../records/ObjectIcon'
import { Page, PageTitle } from '../records/PlatformNotice'
import { useDraft, working } from './draft'
import { FormBuilderTab } from './FormBuilderTab'

/** Admin → Forms → one form: the designer on a page of its own, so the form has room to breathe. */
export function FormDesignerPage() {
  const { object = '' } = useParams()
  const { snap } = useMetadata()
  const draft = useDraft()
  const w = working<ObjectDef>(snap, draft.items, 'object').find((x) => x.def.api_name === object && x.status !== 'deleting')

  if (!w)
    return (
      <Page>
        <EmptyState icon={ClipboardList} title="Form not found" as="h1">
          There is no form for “{object}”, published or in your draft. <Link className="font-medium text-brand-700 hover:underline" to="/studio/forms">Back to forms</Link>
        </EmptyState>
      </Page>
    )
  const o = w.def
  const published = !!snap?.objects[o.api_name]

  return (
    <Page wide>
      <Link to="/studio/forms" className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline">
        <ArrowLeft className="size-4" aria-hidden /> Forms
      </Link>
      <PageTitle
        icon={<ObjectIcon icon={o.icon} color={o.color} size="lg" />}
        title={`${o.label} form`}
        subtitle="Add questions, arrange them, and say when each one shows. Your field team sees it after you publish."
        actions={
          <span className="flex flex-wrap gap-2">
            <ButtonLink variant="secondary" to={`/studio/objects/${o.api_name}`}><ListTree className="size-4" aria-hidden /> Steps, checks and more</ButtonLink>
            {published && <ButtonLink variant="ghost" to={`/o/${o.api_name}/new`}><ExternalLink className="size-4" aria-hidden /> Try the live form</ButtonLink>}
          </span>
        }
      />
      <FormBuilderTab snap={snap} object={o} />
    </Page>
  )
}
