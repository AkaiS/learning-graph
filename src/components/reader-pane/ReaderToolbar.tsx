import { CircleDotIcon, ExternalLinkIcon, PlusIcon } from 'lucide-react'
import type { Article, GraphNode } from '@/api'
import { MobileReaderMenu } from '@/components/MobileReaderMenu'
import type { MobileReaderConfig } from '@/components/ReaderPane'
import { TitleSearch } from '@/components/TitleSearch'
import { Button } from '@/components/ui/button'

interface Props {
  article: Article | null
  articleNode: GraphNode | undefined
  loadingTitle: string | null
  mobile: MobileReaderConfig | undefined
  nodeCount: number
  onOpenArticle: (title: string) => void
  onSelectNode: (id: string) => void
  onAddArticleNode: (title: string) => void
}

export function ReaderToolbar({
  article,
  articleNode,
  loadingTitle,
  mobile,
  nodeCount,
  onOpenArticle,
  onSelectNode,
  onAddArticleNode,
}: Props) {
  const search = (
    <TitleSearch
      pill={!!mobile}
      currentTitle={loadingTitle ?? article?.title ?? ''}
      loading={loadingTitle !== null}
      onOpen={(t) => {
        if (!t.trim()) { return }
        onOpenArticle(t.trim())
      }}
    />
  )

  const action = article
    ? articleNode
      ? { inGraph: true, title: 'Select this node', onClick: () => onSelectNode(articleNode.id) }
      : { inGraph: false, title: `Add "${article.title}" as a node`, onClick: () => onAddArticleNode(article.title) }
    : null

  if (mobile) {
    return (
      <div className="flex h-12 shrink-0 items-center gap-1 border-b bg-background pr-1 pl-2">
        {search}
        {action && (
          <button
            type="button"
            onClick={action.onClick}
            title={action.title}
            className="inline-flex h-11 shrink-0 items-center px-0.5"
          >
            {action.inGraph ? (
              <span className="inline-flex h-8 items-center gap-1.5 rounded-full border bg-card px-2.5 text-xs font-medium text-foreground">
                <span className="size-1.5 rounded-full bg-blue-500" aria-hidden />
                In graph
              </span>
            ) : (
              <span className="inline-flex h-8 items-center gap-1 rounded-full bg-primary px-2.5 text-xs font-medium text-primary-foreground">
                <PlusIcon className="size-3.5" />
                Node
              </span>
            )}
          </button>
        )}
        <MobileReaderMenu
          article={article}
          domains={mobile.domains}
          activeDomainId={mobile.activeDomainId}
          nodeCount={nodeCount}
          onSelectDomain={mobile.onSelectDomain}
        />
      </div>
    )
  }

  return (
    <div className="flex items-center gap-1 border-b p-2">
      {search}
      {action && (
        <Button variant="outline" size="sm" onClick={action.onClick} title={action.title}>
          {action.inGraph ? <><CircleDotIcon /> In graph</> : <><PlusIcon /> Node</>}
        </Button>
      )}
      {article && (
        <Button variant="ghost" size="icon" asChild title="Open on Wikipedia">
          <a href={article.canonicalUrl} target="_blank" rel="noopener">
            <ExternalLinkIcon />
          </a>
        </Button>
      )}
    </div>
  )
}
