import { LibraryIcon, Loader2Icon, XIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '@/api'
import type { Domain, GraphNode, WebSourceSummary } from '@/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { PdfUploadButton } from '@/components/PdfUploadButton'
import { CourseSources } from '@/components/sources-page/CourseSources'
import { SourceRow } from '@/components/sources-page/SourceRow'
import type { SourceListItem } from '@/components/sources-page/SourceRow'
import { useSources } from '@/hooks/useSources'
import { evictWebSourceRef } from '@/hooks/useWebSourceRef'
import { groupByCourse, unitLabel } from '@/lib/courseOutline'
import { emitNotesChanged, subscribeNotesChanged } from '@/lib/notesSignal'
import { emitSourcesChanged } from '@/lib/sourcesSignal'
import { cn } from '@/lib/utils'
import { errorMessage } from '../../shared/errorMessage'

function priorityOf({ web: s }: SourceListItem): number {
  if (!s) { return 2 }
  if (s.noteCount > 0 && s.linkedNodeIds.length === 0) { return 0 }
  if (s.unlinkedNoteCount > 0) { return 1 }
  return 2
}

function pill(active: boolean): string {
  return cn(
    'rounded-full border px-2.5 py-0.5 text-xs font-medium transition-colors',
    active ? 'border-foreground bg-foreground text-background' : 'bg-background text-muted-foreground hover:bg-muted hover:text-foreground',
  )
}

type FilterScope = 'all' | 'unlinked' | string

/** The Concept Nodes the Source is bound to, and those linked to a Note on it. */
const conceptIds = ({ source, web }: SourceListItem) => [...source.nodeIds, ...(web?.linkedNodeIds ?? [])]

function matchesText({ source, web }: SourceListItem, needle: string): boolean {
  const place = web?.coursePlace
  const course = place ? [place.course, `chapter ${unitLabel(place.chapter)}`, `lesson ${unitLabel(place.lesson)}`] : []
  return [source.title, web?.siteName ?? '', web?.url ?? '', ...course].some((text) => text.toLowerCase().includes(needle))
}

export function SourcesPage({
  domains,
  nodes,
  onOpenWebSource,
  onDeleted,
  onClose,
}: {
  domains: Array<Domain>
  nodes: Array<GraphNode>
  onOpenWebSource: (id: string) => void
  onDeleted?: (id: string) => void
  onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const [scope, setScope] = useState<FilterScope>('all')
  const { sources, error: sourcesError } = useSources()
  const [webSources, setWebSources] = useState<Array<WebSourceSummary> | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [tick, setTick] = useState(0)

  useEffect(() => subscribeNotesChanged(() => setTick((n) => n + 1)), [])

  useEffect(() => {
    let cancelled = false
    api
      .listWebSources()
      .then((rows) => {
        if (!cancelled) {
          setWebSources(rows)
          setError(null)
        }
      })
      .catch((error_: unknown) => {
        if (!cancelled) { setError(errorMessage(error_)) }
      })
    return () => {
      cancelled = true
    }
  }, [tick])

  async function handleDelete(source: WebSourceSummary) {
    if (source.noteCount > 0 && !window.confirm(`Delete "${source.title}" and its ${source.noteCount} note(s)?`)) {
      return
    }
    try {
      await api.deleteWebSource(source.id, source.noteCount > 0)
      evictWebSourceRef(source.id)
      emitNotesChanged()
      emitSourcesChanged()
      onDeleted?.(source.id)
    } catch (error_) {
      setError(errorMessage(error_))
    }
  }

  const nodeById = new Map(nodes.map((n) => [n.id, n]))
  const activeDomain = domains.find((d) => d.id === scope) ?? null
  const domainMembers = activeDomain ? new Set(activeDomain.memberIds) : null
  const needle = query.trim().toLowerCase()

  const webById = new Map((webSources ?? []).map((w) => [w.id, w]))
  const items = sources && webSources
    ? sources.map((source): SourceListItem => ({ source, web: source.kind === 'wikipedia' ? null : (webById.get(source.webSourceId) ?? null) }))
    : null
  const shownError = error ?? sourcesError
  const visible = (items ?? [])
    .filter((item) => {
      const ids = conceptIds(item)
      if (scope === 'unlinked' && ids.length > 0) { return false }
      if (domainMembers && !ids.some((id) => domainMembers.has(id))) { return false }
      if (!needle || matchesText(item, needle)) { return true }
      return ids.some((id) => nodeById.get(id)?.term.toLowerCase().includes(needle))
    })
    .toSorted((a, b) => priorityOf(a) - priorityOf(b))
  const { courses, others } = groupByCourse(visible, ({ web }) => web?.coursePlace ?? null)
  const row = (item: SourceListItem) => (
    <SourceRow key={item.source.id} item={item} termOf={(id) => nodeById.get(id)?.term} onDelete={(web) => void handleDelete(web)} />
  )

  return (
    <div className="absolute inset-0 z-20 flex flex-col bg-background">
      <div className="flex items-center gap-2 border-b px-4 py-2.5">
        <LibraryIcon className="size-4 text-muted-foreground" />
        <h2 className="flex-1 text-sm font-semibold">Sources</h2>
        <PdfUploadButton onUploaded={onOpenWebSource} onError={setError} />
        <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label="Close sources">
          <XIcon className="size-4" />
        </Button>
      </div>

      <div className="space-y-2 border-b px-4 py-2">
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Filter by title, course, site, or concept…"
          aria-label="Filter sources"
        />
        <div className="flex flex-wrap items-center gap-1.5">
          <button type="button" className={pill(scope === 'all')} onClick={() => setScope('all')}>
            All
          </button>
          <button type="button" className={pill(scope === 'unlinked')} onClick={() => setScope('unlinked')}>
            No concept yet
          </button>
          {domains.map((d) => (
            <button key={d.id} type="button" className={pill(scope === d.id)} onClick={() => setScope(d.id)}>
              {d.name}
            </button>
          ))}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {shownError && <p className="px-1 pb-2 text-xs text-destructive">{shownError}</p>}
        {items === null && !shownError && (
          <p className="flex items-center gap-1.5 px-1 text-sm text-muted-foreground">
            <Loader2Icon className="size-3.5 animate-spin" /> Loading sources…
          </p>
        )}
        {items !== null && visible.length === 0 && (
          <div className="space-y-3 p-2 text-sm text-muted-foreground">
            <p>
              {needle || scope !== 'all'
                ? 'No sources match this filter.'
                : 'No sources yet. Save a Wikipedia article from the reader, paste a link in the search bar, save a page from Chrome’s side panel, or upload a PDF.'}
            </p>
          </div>
        )}
        {items !== null && visible.length > 0 && (
          <div className="space-y-3">
            {courses.map((group) => <CourseSources key={group.key} group={group}>{row}</CourseSources>)}
            {others.length > 0 && <ul aria-label="Other sources" className="space-y-1.5">{others.map(row)}</ul>}
          </div>
        )}
      </div>
    </div>
  )
}
