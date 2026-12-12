import { BookOpenIcon, LinkIcon, MoreHorizontalIcon, Trash2Icon } from 'lucide-react'
import { Popover } from 'radix-ui'
import { useState } from 'react'
import type { ReactNode } from 'react'
import type { GraphNode } from '@/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

interface Props {
  node: GraphNode
  readerTitle: string | null
  onRename: (id: string, term: string) => void
  onOpenNodeArticle: (id: string) => void
  onLinkArticle: (id: string, title: string) => void
  onRequestDelete: (id: string) => void
  domainRow: ReactNode
  // Phone ConceptSheet: show the name as a heading and rename from the settings menu, so a
  // tap on the name doesn't open the keyboard.
  nameInMenu?: boolean
}

export function NodeHeader({
  node,
  readerTitle,
  onRename,
  onOpenNodeArticle,
  onLinkArticle,
  onRequestDelete,
  domainRow,
  nameInMenu = false,
}: Props) {
  const [name, setName] = useState(node.term)

  function commitName() {
    if (name.trim() && name.trim() !== node.term) { onRename(node.id, name.trim()) }
    else { setName(node.term) }
  }

  const nameInput = (className: string) => (
    <Input
      className={className}
      value={name}
      onChange={(e) => setName(e.target.value)}
      onBlur={commitName}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      aria-label="Concept name"
    />
  )

  return (
    <div className="flex items-center gap-1">
      {nameInMenu ? (
        <h2 className="min-w-0 flex-1 truncate px-1 text-base font-semibold">{node.term}</h2>
      ) : (
        nameInput('h-8 min-w-0 flex-1 border-none px-1 text-base font-semibold shadow-none')
      )}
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
        {nameInMenu && <MenuSection title="Name">{nameInput('h-8 text-base')}</MenuSection>}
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
        <MenuSection title="Domains">{domainRow}</MenuSection>
        <Button size="sm" variant="ghost" className="text-destructive" onClick={() => onRequestDelete(node.id)}>
          <Trash2Icon /> Delete node
        </Button>
      </NodeMenu>
    </div>
  )
}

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
          // Don't focus the Name field on open: on a phone that would raise the keyboard.
          onOpenAutoFocus={(e) => e.preventDefault()}
          className="z-50 w-80 max-w-[calc(100vw-1.5rem)] space-y-3 rounded-md border bg-background p-3 shadow-lg"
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
