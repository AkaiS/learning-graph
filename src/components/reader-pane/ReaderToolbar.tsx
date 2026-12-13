import { CircleDotIcon, ExternalLinkIcon, PlusIcon } from 'lucide-react'
import type { Article, GraphNode } from '@/api'
import { TitleSearch } from '@/components/TitleSearch'
import { Button } from '@/components/ui/button'

interface Props {
  article: Article | null
  articleNode: GraphNode | undefined
  loadingTitle: string | null
  phone: boolean
  // The app brand, shown before the search field (mark only when the row is narrow).
  brand: React.ReactNode
  // Extra controls at the end of the desktop search row.
  topBarExtra: React.ReactNode
  adding: boolean
  onOpenArticle: (title: string) => void
  onSelectNode: (id: string) => void
  onAddArticle: (title: string) => void
}

export function ReaderToolbar({
  article,
  articleNode,
  loadingTitle,
  phone,
  brand,
  topBarExtra,
  adding,
  onOpenArticle,
  onSelectNode,
  onAddArticle,
}: Props) {
  const search = (
    <TitleSearch
      pill={phone}
      currentTitle={loadingTitle ?? article?.title ?? ''}
      loading={loadingTitle !== null}
      onOpen={(t) => {
        if (!t.trim()) { return }
        onOpenArticle(t.trim())
      }}
    />
  )

  if (phone) {
    return (
      <div className="@container flex h-12 shrink-0 items-center gap-1 border-b bg-background px-2">
        {brand}
        {search}
      </div>
    )
  }

  return (
    <div className="@container flex items-center gap-1 border-b p-2">
      {brand}
      {search}
      {article &&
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
        <Button variant="ghost" size="icon" asChild title="Open on Wikipedia">
          <a href={article.canonicalUrl} target="_blank" rel="noopener">
            <ExternalLinkIcon />
          </a>
        </Button>
      )}
      {topBarExtra}
    </div>
  )
}
