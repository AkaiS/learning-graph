import { BookOpenIcon, LinkIcon, MoreHorizontalIcon } from 'lucide-react'
import { Popover } from 'radix-ui'
import { useState } from 'react'
import type { ReactNode } from 'react'
import type { GraphNode } from '@/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

interface Props {
  node: GraphNode
  // Other articles this node's explanations and questions quote from.
  cited: Array<string>
  readerTitle: string | null
  onRename: (id: string, term: string) => void
  onOpenArticle: (title: string) => void
  onOpenNodeArticle: (id: string) => void
  onLinkArticle: (id: string, title: string) => void
  domainRow: ReactNode
}

// The node panel's name line: concept name, Wikipedia article and the ⋯ menu.
export function NodeHeader({
  node,
  cited,
  readerTitle,
  onRename,
  onOpenArticle,
  onOpenNodeArticle,
  onLinkArticle,
  domainRow,
}: Props) {
  const [name, setName] = useState(node.term)

  function commitName() {
    if (name.trim() && name.trim() !== node.term) { onRename(node.id, name.trim()) }
    else { setName(node.term) }
  }

  return (
    <div className="flex items-center gap-1">
      <Input
        className="h-8 min-w-0 flex-1 border-none px-1 text-base font-semibold shadow-none"
        value={name}
        onChange={(e) => setName(e.target.value)}
        onBlur={commitName}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        aria-label="Concept name"
      />
      <Button
        size="sm"
        variant="ghost"
        className="h-6 max-w-[45%] min-w-0 px-1.5 text-xs text-muted-foreground"
        onClick={() => onOpenNodeArticle(node.id)}
        title={node.articleTitle ? `Open “${node.articleTitle}” in the reader` : 'Look up and open the Wikipedia article'}
      >
        <BookOpenIcon className="size-3" />
        <span className="truncate">{node.articleTitle ?? 'Find Wikipedia article'}</span>
      </Button>
      <NodeMenu>
        <MenuSection title="Article">
          {readerTitle && readerTitle !== node.articleTitle ? (
            <Button
              size="sm"
              variant="outline"
              className="h-6 max-w-full px-1.5 text-xs"
              onClick={() => onLinkArticle(node.id, readerTitle)}
              title={`Make "${readerTitle}" this node's article`}
            >
              <LinkIcon className="size-3" /> <span className="truncate">Use “{readerTitle}”</span>
            </Button>
          ) : (
            <p className="text-xs text-muted-foreground">
              Open another article in the reader to make it this node’s article.
            </p>
          )}
        </MenuSection>
        {cited.length > 0 && (
          <MenuSection title="Also cited">
            <div className="flex flex-wrap gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
              {cited.map((t) => (
                <button
                  type="button"
                  key={t}
                  className="underline-offset-2 hover:text-foreground hover:underline"
                  onClick={() => onOpenArticle(t)}
                >
                  {t}
                </button>
              ))}
            </div>
          </MenuSection>
        )}
        <MenuSection title="Domains">{domainRow}</MenuSection>
      </NodeMenu>
    </div>
  )
}

// The ⋯ menu at the end of the node panel's name line: rarely used node settings.
function NodeMenu({ children }: { children: ReactNode }) {
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <Button size="icon-xs" variant="ghost" className="text-muted-foreground" aria-label="Node settings" title="Node settings">
          <MoreHorizontalIcon />
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={4}
          className="z-50 w-80 space-y-3 rounded-md border bg-background p-3 shadow-lg"
        >
          {children}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}

function MenuSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <p className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">{title}</p>
      {children}
    </div>
  )
}
