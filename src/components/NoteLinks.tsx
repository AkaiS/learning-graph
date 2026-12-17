import { GlobeIcon } from 'lucide-react'
import type { NodeEntry } from '@/api'
import { ConceptCombobox } from '@/components/ConceptCombobox'
import { cn } from '@/lib/utils'

// Under a Note written on a Web Source: the page it was written on, and the Concept Nodes
// it is linked to. Renders nothing for Notes written on Wikipedia.
export function NoteLinks({
  entry,
  onOpenWebSource,
  onRelink,
  className,
}: {
  entry: NodeEntry
  onOpenWebSource?: (id: string) => void
  onRelink?: (noteId: string, nodeIds: Array<string>) => void
  className?: string
}) {
  const source = entry.webSource
  if (!source) { return null }
  return (
    <div className={cn('flex flex-wrap items-center gap-1.5 text-xs', className)}>
      <button
        type="button"
        className="inline-flex max-w-full min-w-0 items-center gap-1 rounded-full border px-2 py-0.5 text-muted-foreground hover:bg-muted hover:text-foreground disabled:hover:bg-transparent"
        onClick={() => onOpenWebSource?.(source.id)}
        disabled={!onOpenWebSource}
        title={source.siteName ? `${source.title} · ${source.siteName}` : source.title}
      >
        <GlobeIcon className="size-3 shrink-0" />
        <span className="truncate">{source.title}</span>
      </button>
      {onRelink && (
        <ConceptCombobox value={entry.nodeIds} onChange={(ids) => onRelink(entry.id, ids)} emptyLabel="Link concepts…" />
      )}
    </div>
  )
}
