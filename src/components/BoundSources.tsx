import { BookOpenIcon, ChevronRightIcon, FileTextIcon, GlobeIcon, UnlinkIcon } from 'lucide-react'
import type { GraphNode } from '@/api'
import { Button } from '@/components/ui/button'
import { useSourceActions } from '@/hooks/useSourceActions'
import { useSources } from '@/hooks/useSources'
import { cn } from '@/lib/utils'

const ICONS = { wikipedia: BookOpenIcon, web: GlobeIcon, pdf: FileTextIcon }

/** A Concept Node's Bound Sources. The primary is the article that Notes and Source Claims are checked against. */
export function BoundSources({ node, phone = false }: { node: GraphNode; phone?: boolean }) {
  const { sources, error } = useSources(node.id)
  const { open, setConcepts } = useSourceActions()
  if (error) { return <p className="px-1 text-xs text-destructive">{error}</p> }
  if (!sources || sources.length === 0) { return null }
  return (
    <details className="group px-1 text-xs">
      <summary
        className={cn(
          'flex cursor-pointer list-none items-center gap-1 text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden',
          phone ? 'min-h-11' : 'min-h-6',
        )}
      >
        <ChevronRightIcon className="size-3.5 transition-transform group-open:rotate-90" />
        Sources ({sources.length})
      </summary>
      <ul className="mt-1 space-y-0.5" aria-label="Bound sources">
        {sources.map((s) => {
          const Icon = ICONS[s.kind]
          return (
            <li key={s.id} className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => open(s)}
                className={cn('flex min-w-0 flex-1 items-center gap-1.5 rounded px-1.5 text-left hover:bg-muted', phone ? 'min-h-11' : 'min-h-7')}
                title={s.title}
              >
                <Icon className="size-3.5 shrink-0" />
                <span className="min-w-0 flex-1 truncate">{s.title}</span>
                {s.kind === 'wikipedia' && s.wikipediaTitle === node.articleTitle && (
                  <span className="shrink-0 rounded-full bg-muted px-2 py-px text-[11px]" title="Notes and source claims are checked against this article">
                    Primary
                  </span>
                )}
              </button>
              <Button
                variant="ghost"
                size={phone ? 'icon' : 'icon-xs'}
                className={cn('shrink-0 text-muted-foreground', phone && 'size-11')}
                onClick={() => void setConcepts(s, s.nodeIds.filter((id) => id !== node.id))}
                aria-label={`Unbind ${s.title}`}
                title="Unbind this source"
              >
                <UnlinkIcon className="size-3.5" />
              </Button>
            </li>
          )
        })}
      </ul>
    </details>
  )
}
