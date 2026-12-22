import { FileTextIcon, GlobeIcon, Loader2Icon, Trash2Icon, XIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '@/api'
import type { Domain, GraphNode, WebSourceSummary } from '@/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { PdfUploadButton } from '@/components/PdfUploadButton'
import { evictWebSourceRef } from '@/hooks/useWebSourceRef'
import { emitNotesChanged, subscribeNotesChanged } from '@/lib/notesSignal'
import { pdfPagesLabel } from '@/lib/pdfPages'
import { cn } from '@/lib/utils'
import { errorMessage } from '../../shared/errorMessage'

function hostOf(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

function originOf(s: WebSourceSummary): string {
  return s.pdfMeta ? `PDF · ${pdfPagesLabel(s.pdfMeta)}` : s.siteName || hostOf(s.url)
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })
}

function priorityOf(s: WebSourceSummary): number {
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

export function WebSourcesPage({
  domains,
  nodes,
  onOpen,
  onDeleted,
  onClose,
}: {
  domains: Array<Domain>
  nodes: Array<GraphNode>
  onOpen: (id: string) => void
  onDeleted?: (id: string) => void
  onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const [scope, setScope] = useState<FilterScope>('all')
  const [sources, setSources] = useState<Array<WebSourceSummary> | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [tick, setTick] = useState(0)

  useEffect(() => subscribeNotesChanged(() => setTick((n) => n + 1)), [])

  useEffect(() => {
    let cancelled = false
    api
      .listWebSources()
      .then((rows) => {
        if (!cancelled) {
          setSources(rows)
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
      onDeleted?.(source.id)
    } catch (error_) {
      setError(errorMessage(error_))
    }
  }

  const nodeById = new Map(nodes.map((n) => [n.id, n]))
  const activeDomain = domains.find((d) => d.id === scope) ?? null
  const domainMembers = activeDomain ? new Set(activeDomain.memberIds) : null
  const needle = query.trim().toLowerCase()

  const visible = (sources ?? [])
    .filter((s) => {
      if (scope === 'unlinked' && s.linkedNodeIds.length > 0) { return false }
      if (domainMembers && !s.linkedNodeIds.some((id) => domainMembers.has(id))) { return false }
      if (!needle) { return true }
      if (
        s.title.toLowerCase().includes(needle) ||
        (s.siteName ?? '').toLowerCase().includes(needle) ||
        s.url.toLowerCase().includes(needle)
      ) {
        return true
      }
      return s.linkedNodeIds.some((id) => nodeById.get(id)?.term.toLowerCase().includes(needle))
    })
    .toSorted((a, b) => priorityOf(a) - priorityOf(b) || b.capturedAt.localeCompare(a.capturedAt))

  return (
    <div className="absolute inset-0 z-20 flex flex-col bg-background">
      <div className="flex items-center gap-2 border-b px-4 py-2.5">
        <GlobeIcon className="size-4 text-muted-foreground" />
        <h2 className="flex-1 text-sm font-semibold">Saved articles</h2>
        <PdfUploadButton onUploaded={onOpen} onError={setError} />
        <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label="Close saved articles">
          <XIcon className="size-4" />
        </Button>
      </div>

      <div className="space-y-2 border-b px-4 py-2">
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Filter by title, site, or concept…"
          aria-label="Filter saved articles"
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
        {error && <p className="px-1 pb-2 text-xs text-destructive">{error}</p>}
        {sources === null && !error && (
          <p className="flex items-center gap-1.5 px-1 text-sm text-muted-foreground">
            <Loader2Icon className="size-3.5 animate-spin" /> Loading saved articles…
          </p>
        )}
        {sources !== null && visible.length === 0 && (
          <div className="space-y-3 p-2 text-sm text-muted-foreground">
            <p>
              {needle || scope !== 'all'
                ? 'No saved articles match this filter.'
                : 'No saved articles yet. Paste a link in the search bar, capture a page from your browser, or upload a PDF.'}
            </p>
          </div>
        )}
        {sources !== null && visible.length > 0 && (
          <ul className="space-y-1.5">
            {visible.map((s) => {
              const unlinkedOnly = s.noteCount > 0 && s.linkedNodeIds.length === 0
              const linkedTerms = s.linkedNodeIds.flatMap((id) => nodeById.get(id)?.term ?? [])
              return (
                <li
                  key={s.id}
                  className={cn(
                    'group flex items-center gap-1 rounded-md border hover:bg-muted/50',
                    unlinkedOnly && 'border-amber-300/80 bg-amber-50/40 dark:border-amber-900/70 dark:bg-amber-950/20',
                  )}
                >
                  <button type="button" onClick={() => onOpen(s.id)} className="min-w-0 flex-1 px-3 py-2 text-left">
                    <div className="flex items-center gap-2">
                      {s.pdfMeta && <FileTextIcon className="size-3.5 shrink-0 text-muted-foreground" aria-label="PDF" />}
                      <span className="min-w-0 flex-1 truncate text-sm font-medium">{s.title}</span>
                      {unlinkedOnly && (
                        <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-900 dark:bg-amber-950 dark:text-amber-200">
                          {s.noteCount} unlinked {s.noteCount === 1 ? 'note' : 'notes'}
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                      <span>{originOf(s)}</span>
                      <span>· {formatDate(s.capturedAt)}</span>
                      <span>
                        · {s.noteCount} {s.noteCount === 1 ? 'note' : 'notes'}
                      </span>
                    </div>
                    {linkedTerms.length > 0 && (
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {linkedTerms.map((term) => (
                          <span key={term} className="rounded-full bg-muted px-2 py-px text-[11px] text-foreground">
                            {term}
                          </span>
                        ))}
                      </div>
                    )}
                  </button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => void handleDelete(s)}
                    aria-label={`Delete ${s.title}`}
                    className="mr-1.5 opacity-60 hover:opacity-100"
                  >
                    <Trash2Icon className="size-3.5" />
                  </Button>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </div>
  )
}
