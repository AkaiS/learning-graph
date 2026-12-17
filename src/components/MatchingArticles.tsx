import { BookOpenIcon, ChevronRightIcon, GlobeIcon, ShieldCheckIcon } from 'lucide-react'
import type { MatchingArticle } from '@/api'
import { useNodeArticles } from '@/hooks/useNodeArticles'
import { cn } from '@/lib/utils'

// "Articles (N)": the Wikipedia articles and Web Sources a Concept Node's Notes were
// written on. Open by default once a Web Source is among them. Opening one shows the
// sections that this concept's correct Notes cite.
export function MatchingArticles({
  nodeId,
  phone = false,
  onOpen,
}: {
  nodeId: string
  phone?: boolean
  onOpen: (nodeId: string, article: MatchingArticle) => void
}) {
  const articles = useNodeArticles(nodeId)
  if (!articles || articles.length === 0) { return null }
  const hasWeb = articles.some((a) => a.kind === 'web')
  return (
    // Keyed so a Web Source arriving later opens the list instead of keeping the first state.
    <details key={hasWeb ? 'web' : 'wiki'} open={hasWeb} className="group px-1 text-xs">
      <summary
        className={cn(
          'flex cursor-pointer list-none items-center gap-1 text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden',
          phone ? 'min-h-11' : 'min-h-6',
        )}
      >
        <ChevronRightIcon className="size-3.5 transition-transform group-open:rotate-90" />
        Articles ({articles.length})
      </summary>
      <ul className="mt-1 space-y-0.5">
        {articles.map((a) => (
          <li key={a.webSourceId ?? `w:${a.title}`}>
            <button
              type="button"
              onClick={() => onOpen(nodeId, a)}
              className={cn(
                'flex w-full min-w-0 items-center gap-1.5 rounded px-1.5 text-left hover:bg-muted',
                phone ? 'min-h-11' : 'min-h-7',
              )}
              title={a.siteName ? `${a.title} · ${a.siteName}` : a.title}
            >
              {a.kind === 'web' ? <GlobeIcon className="size-3.5 shrink-0" /> : <BookOpenIcon className="size-3.5 shrink-0" />}
              <span className="min-w-0 flex-1 truncate">{a.title}</span>
              {a.verifiedNoteCount > 0 && (
                <span className="flex shrink-0 items-center gap-0.5 text-green-700 dark:text-green-400" title="Correct notes on this article">
                  <ShieldCheckIcon className="size-3" />
                  {a.verifiedNoteCount}
                </span>
              )}
              <span className="shrink-0 text-muted-foreground">
                {a.noteCount} {a.noteCount === 1 ? 'note' : 'notes'}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </details>
  )
}
