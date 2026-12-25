import { BookOpenIcon, FileTextIcon, GlobeIcon, PencilIcon, Trash2Icon } from 'lucide-react'
import { useState } from 'react'
import type { Source, WebSourceSummary } from '@/api'
import { CoursePlaceEditor } from '@/components/CoursePlaceEditor'
import { SourceConcepts } from '@/components/SourceConcepts'
import { Button } from '@/components/ui/button'
import { useSourceActions } from '@/hooks/useSourceActions'
import { pdfPagesLabel } from '@/lib/pdfPages'
import { cn } from '@/lib/utils'

/** A Source as the Sources page lists it. `web` holds the capture and Note counts of a page or PDF. */
export interface SourceListItem {
  source: Source
  web: WebSourceSummary | null
}

const ICONS = { wikipedia: BookOpenIcon, web: GlobeIcon, pdf: FileTextIcon }
const KIND_LABELS = { wikipedia: 'Wikipedia', web: 'Web page', pdf: 'PDF' }

function hostOf(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

function originOf({ source, web }: SourceListItem): string {
  if (!web) { return KIND_LABELS[source.kind] }
  if (web.coursePlace) { return web.coursePlace.page === null ? 'Course page' : `Page ${web.coursePlace.page}` }
  return web.pdfMeta ? `PDF · ${pdfPagesLabel(web.pdfMeta)}` : web.siteName || hostOf(web.url)
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })
}

export function SourceRow({
  item,
  termOf,
  onDelete,
}: {
  item: SourceListItem
  termOf: (nodeId: string) => string | undefined
  onDelete: (web: WebSourceSummary) => void
}) {
  const { source, web } = item
  const { open, newConcept } = useSourceActions()
  const [binding, setBinding] = useState(false)
  const [editing, setEditing] = useState(false)
  const Icon = ICONS[source.kind]
  const noteOnlyIds = (web?.linkedNodeIds ?? []).filter((id) => !source.nodeIds.includes(id))
  const unlinkedOnly = !!web && web.noteCount > 0 && web.linkedNodeIds.length === 0

  const chip = (id: string, title: string, className: string) => {
    const term = termOf(id)
    return term && (
      <li key={id} title={title} className={cn('max-w-full truncate rounded-full border px-2 py-px text-[11px]', className)}>
        {term}
      </li>
    )
  }

  return (
    <li
      aria-label={source.title}
      className={cn(
        'rounded-md border hover:bg-muted/50',
        unlinkedOnly && 'border-amber-300/80 bg-amber-50/40 dark:border-amber-900/70 dark:bg-amber-950/20',
      )}
    >
      <div className="flex items-center gap-1">
        <button type="button" onClick={() => open(source)} className="min-w-0 flex-1 px-3 pt-2 pb-1 text-left">
          <div className="flex items-center gap-2">
            <Icon className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate text-sm font-medium">{source.title}</span>
            {unlinkedOnly && (
              <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-900 dark:bg-amber-950 dark:text-amber-200">
                {web.noteCount} unlinked {web.noteCount === 1 ? 'note' : 'notes'}
              </span>
            )}
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
            <span>{originOf(item)}</span>
            <span>· {formatDate(source.addedAt)}</span>
            {web && (
              <span>
                · {web.noteCount} {web.noteCount === 1 ? 'note' : 'notes'}
              </span>
            )}
          </div>
        </button>
        {web?.coursePlace && (
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => setEditing(!editing)}
            aria-label={`Edit details of ${source.title}`}
            aria-expanded={editing}
            className="opacity-60 hover:opacity-100"
          >
            <PencilIcon className="size-3.5" />
          </Button>
        )}
        {web && (
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => onDelete(web)}
            aria-label={`Delete ${source.title}`}
            className="mr-1.5 opacity-60 hover:opacity-100"
          >
            <Trash2Icon className="size-3.5" />
          </Button>
        )}
      </div>
      {editing && web?.coursePlace && (
        <div className="px-3 pt-1 pb-3">
          <CoursePlaceEditor id={web.id} place={web.coursePlace} onSaved={() => setEditing(false)} onCancel={() => setEditing(false)} />
        </div>
      )}
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 px-3 pb-1.5">
        {(source.nodeIds.length > 0 || noteOnlyIds.length > 0) && !binding && (
          <ul className="flex max-w-full flex-wrap gap-1" aria-label="Concepts">
            {source.nodeIds.map((id) => chip(id, 'Bound to this source', 'border-transparent bg-muted text-foreground'))}
            {noteOnlyIds.map((id) => chip(id, 'Has a note on this source, but is not bound to it', 'border-dashed text-muted-foreground'))}
          </ul>
        )}
        <SourceConcepts
          source={source}
          binding={binding}
          onBindingChange={setBinding}
          onNewConcept={async () => { await newConcept(source) }}
          className={binding ? 'w-full py-1' : '-ml-2'}
        />
      </div>
    </li>
  )
}
