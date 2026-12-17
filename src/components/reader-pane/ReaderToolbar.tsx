import { CircleDotIcon, ExternalLinkIcon, LibraryIcon, MessageSquareTextIcon, PlusIcon } from 'lucide-react'
import type { Article, GraphNode } from '@/api'
import { TitleSearch } from '@/components/TitleSearch'
import { VerifiedToggle } from '@/components/VerifiedToggle'
import type { VerifiedState } from '@/components/VerifiedToggle'
import { Button } from '@/components/ui/button'
import type { ReaderSource } from '@/lib/router'

interface Props {
  article: Article | null
  source: ReaderSource | null
  articleNode: GraphNode | undefined
  loadingTitle: string | null
  phone: boolean
  // The app brand, shown before the search field (mark only when the row is narrow).
  brand: React.ReactNode
  // Extra controls at the end of the desktop search row.
  topBarExtra: React.ReactNode
  adding: boolean
  verified: VerifiedState
  notesOpen: boolean
  onToggleNotes: () => void
  onOpenArticle: (title: string) => void
  onPreviewUrl: (url: string) => void
  onOpenWebSource: (id: string) => void
  onOpenSourcesList: () => void
  onSelectNode: (id: string) => void
  onAddArticle: (title: string) => void
}

export function ReaderToolbar({
  article,
  source,
  articleNode,
  loadingTitle,
  phone,
  brand,
  topBarExtra,
  adding,
  verified,
  notesOpen,
  onToggleNotes,
  onOpenArticle,
  onPreviewUrl,
  onOpenWebSource,
  onOpenSourcesList,
  onSelectNode,
  onAddArticle,
}: Props) {
  const web = source !== null && source.kind !== 'wikipedia'
  const search = (
    <TitleSearch
      pill={phone}
      currentTitle={loadingTitle ?? article?.title ?? ''}
      loading={loadingTitle !== null}
      onOpen={(t) => {
        if (!t.trim()) { return }
        onOpenArticle(t.trim())
      }}
      onPreviewUrl={onPreviewUrl}
      onOpenWebSource={onOpenWebSource}
    />
  )

  if (phone) {
    return (
      <div className="@container flex h-12 shrink-0 items-center gap-1 border-b bg-background px-2">
        {brand}
        {search}
        <Button variant="ghost" size="icon" onClick={onOpenSourcesList} aria-label="Saved articles" title="Saved articles">
          <LibraryIcon />
        </Button>
      </div>
    )
  }

  return (
    <div className="@container flex items-center gap-1 border-b p-2">
      {brand}
      {search}
      <Button variant="ghost" size="sm" onClick={onOpenSourcesList} title="Saved articles">
        <LibraryIcon /> Articles
      </Button>
      {article && <VerifiedToggle verified={verified} phone={false} />}
      {article && web && (
        <Button
          variant={notesOpen ? 'secondary' : 'outline'}
          size="sm"
          aria-pressed={notesOpen}
          onClick={onToggleNotes}
          title="Notes written on this page"
        >
          <MessageSquareTextIcon /> Notes
        </Button>
      )}
      {article &&
        !web &&
        (articleNode ? (
          <Button variant="outline" size="sm" onClick={() => onSelectNode(articleNode.id)} title="Select this node">
            <CircleDotIcon /> In graph
          </Button>
        ) : (
          <Button
            variant="outline"
            size="sm"
            disabled={adding}
            onClick={() => onAddArticle(article.title)}
            title={`Add "${article.title}" as a node`}
          >
            <PlusIcon /> Node
          </Button>
        ))}
      {article && (
        <Button variant="ghost" size="icon" asChild title={web ? 'Open the original page' : 'Open on Wikipedia'}>
          <a href={article.canonicalUrl} target="_blank" rel="noopener">
            <ExternalLinkIcon />
          </a>
        </Button>
      )}
      {topBarExtra}
    </div>
  )
}
