import { BookOpenIcon, LinkIcon, MoreHorizontalIcon, Trash2Icon, XIcon } from 'lucide-react'
import { Dialog, Popover } from 'radix-ui'
import { useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { GraphNode } from '@/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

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
  // Phone ConceptSheet: the name is the tap target that opens the article, and every
  // control is at least 44px tall.
  phone?: boolean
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
  phone = false,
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
      {phone ? (
        <h2 className="min-w-0 flex-1">
          <button
            type="button"
            className="flex min-h-11 max-w-full items-center gap-1.5 rounded-md px-1 text-left text-lg font-semibold active:bg-muted"
            onClick={() => onOpenNodeArticle(node.id)}
            aria-label={node.articleTitle ? `${node.term}. Open “${node.articleTitle}” in the reader` : `${node.term}. Find its Wikipedia article`}
          >
            <span className="truncate">{node.term}</span>
            <BookOpenIcon className="size-4 shrink-0 text-muted-foreground" />
          </button>
        </h2>
      ) : nameInMenu ? (
        <h2 className="min-w-0 flex-1 truncate px-1 text-base font-semibold">{node.term}</h2>
      ) : (
        nameInput('h-8 min-w-0 flex-1 border-none px-1 text-base font-semibold shadow-none')
      )}
      {!phone && <Button
        size="sm"
        variant="ghost"
        className="h-6 max-w-[45%] min-w-0 px-1.5 text-xs text-muted-foreground"
        onClick={() => onOpenNodeArticle(node.id)}
        title={node.articleTitle ? `Open “${node.articleTitle}” in the reader` : 'Look up and open the Wikipedia article'}
      >
        <BookOpenIcon className="size-3" />
        <span className="truncate">{node.articleTitle ?? 'Find Wikipedia article'}</span>
      </Button>}
      <NodeMenu phone={phone} title={node.term}>
        {(close) => (<>
        {(nameInMenu || phone) && <MenuSection title="Name">{nameInput(phone ? 'h-11 text-base' : 'h-8 text-base')}</MenuSection>}
        {/* Shown only when the reader is on another article this node could switch to. */}
        {readerTitle && readerTitle !== node.articleTitle && (
          <MenuSection title="Article">
            <Button
              size="sm"
              variant="outline"
              className={phone ? 'h-11 max-w-full px-3 text-sm' : 'h-6 max-w-full px-1.5 text-xs'}
              onClick={() => onLinkArticle(node.id, readerTitle)}
              title={`Make "${readerTitle}" this node's article`}
            >
              <LinkIcon className="size-3" /> <span className="truncate">Use “{readerTitle}”</span>
            </Button>
          </MenuSection>
        )}
        <MenuSection title="Domains">{domainRow}</MenuSection>
        <Button
          size="sm"
          variant="ghost"
          className={cn('text-destructive', phone && 'h-11 w-full justify-start text-sm')}
          onClick={() => {
            close()
            onRequestDelete(node.id)
          }}
        >
          <Trash2Icon /> Delete node
        </Button>
        </>)}
      </NodeMenu>
    </div>
  )
}

function NodeMenu({
  children,
  phone,
  title,
}: {
  children: (close: () => void) => ReactNode
  phone: boolean
  title: string
}) {
  const [open, setOpen] = useState(false)
  const close = () => setOpen(false)
  const trigger = (
    <Button
      size={phone ? 'icon' : 'icon-xs'}
      variant="ghost"
      className={cn('text-muted-foreground', phone && 'size-11 [&_svg]:size-5')}
      aria-label="Node settings"
      title="Node settings"
    >
      <MoreHorizontalIcon />
    </Button>
  )

  if (phone) {
    return (
      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Trigger asChild>{trigger}</Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-black/30 animate-in fade-in" />
          <Dialog.Content
            // Don't focus the Name field on open: that would raise the keyboard.
            onOpenAutoFocus={(e) => e.preventDefault()}
            className="fixed inset-x-0 bottom-0 z-50 flex max-h-[85dvh] flex-col rounded-t-2xl border-t bg-background pb-[env(safe-area-inset-bottom)] shadow-[0_-8px_24px_-12px_rgb(0_0_0/0.25)] animate-in slide-in-from-bottom"
          >
            <SwipeDownHandle onSwipeDown={close} />
            <div className="flex items-center gap-1 pr-1.5 pl-4">
              <Dialog.Title className="min-w-0 flex-1 truncate text-base font-semibold">{title}</Dialog.Title>
              <Dialog.Close asChild>
                <Button size="icon" variant="ghost" className="size-11 shrink-0 [&_svg]:size-5" aria-label="Close settings">
                  <XIcon />
                </Button>
              </Dialog.Close>
            </div>
            <Dialog.Description className="sr-only">Rename, domains, and delete for this concept.</Dialog.Description>
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 pt-1 pb-4">{children(close)}</div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    )
  }

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>{trigger}</Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={4}
          onOpenAutoFocus={(e) => e.preventDefault()}
          className="z-50 w-80 max-w-[calc(100vw-1.5rem)] space-y-3 rounded-md border bg-background p-3 shadow-lg"
        >
          {children(close)}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}

// The grab bar at the top of a phone sheet. Dragging down past 28px closes the sheet.
function SwipeDownHandle({ onSwipeDown }: { onSwipeDown: () => void }) {
  const startY = useRef<number | null>(null)
  return (
    <div
      className="touch-none px-3 pt-1.5 pb-1"
      onPointerDown={(e) => { startY.current = e.clientY }}
      onPointerUp={(e) => {
        const start = startY.current
        startY.current = null
        if (start !== null && e.clientY - start > 28) { onSwipeDown() }
      }}
      onPointerCancel={() => { startY.current = null }}
    >
      <div className="mx-auto h-1 w-9 rounded-full bg-muted-foreground/30" aria-hidden />
    </div>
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
