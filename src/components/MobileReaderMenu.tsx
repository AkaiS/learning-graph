import { CheckIcon, ExternalLinkIcon, MoreVerticalIcon } from 'lucide-react'
import { Popover } from 'radix-ui'
import { useState } from 'react'
import type { Article, Domain } from '@/api'
import { cn } from '@/lib/utils'

export interface MobileReaderMenuProps {
  article: Article | null
  domains: Array<Domain>
  activeDomainId: string | null
  nodeCount: number
  onSelectDomain: (id: string | null) => void
}

export function MobileReaderMenu({
  article,
  domains,
  activeDomainId,
  nodeCount,
  onSelectDomain,
}: MobileReaderMenuProps) {
  const [open, setOpen] = useState(false)

  if (!article && domains.length === 0) { return null }

  function act(fn: () => void) {
    setOpen(false)
    fn()
  }

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          type="button"
          className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
          aria-label="Reader menu"
          title="Menu"
        >
          <MoreVerticalIcon className="size-5" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={4}
          className="z-50 w-60 overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-lg"
        >
          {article && (
            <div className={cn('py-1', domains.length > 0 && 'border-b')}>
              <a
                href={article.canonicalUrl}
                target="_blank"
                rel="noopener"
                onClick={() => setOpen(false)}
                className="flex min-h-11 w-full items-center gap-2 px-3 text-sm text-foreground hover:bg-muted"
              >
                <ExternalLinkIcon className="size-4 shrink-0" />
                <span>Open on Wikipedia</span>
              </a>
            </div>
          )}

          {domains.length > 0 && (
            <div className="max-h-60 overflow-y-auto py-1">
              <p className="px-3 pt-1.5 pb-1 text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
                Domain
              </p>
              {domains.map((d) => (
                <button
                  type="button"
                  key={d.id}
                  onClick={() => act(() => onSelectDomain(d.id))}
                  className="flex min-h-11 w-full items-center justify-between gap-2 px-3 text-left text-sm hover:bg-muted"
                >
                  <span className={cn('truncate', activeDomainId === d.id && 'font-medium')}>
                    {d.name} <span className="text-xs text-muted-foreground">({d.memberIds.length})</span>
                  </span>
                  {activeDomainId === d.id && <CheckIcon className="size-4 shrink-0" />}
                </button>
              ))}
              <button
                type="button"
                onClick={() => act(() => onSelectDomain(null))}
                className="flex min-h-11 w-full items-center justify-between gap-2 px-3 text-left text-sm hover:bg-muted"
              >
                <span className={cn(activeDomainId === null && 'font-medium')}>
                  All nodes <span className="text-xs text-muted-foreground">({nodeCount})</span>
                </span>
                {activeDomainId === null && <CheckIcon className="size-4 shrink-0" />}
              </button>
            </div>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
