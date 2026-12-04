import { ArrowLeftIcon, ArrowRightIcon, CheckIcon, ExternalLinkIcon, MoreVerticalIcon } from 'lucide-react'
import { Popover } from 'radix-ui'
import { useState } from 'react'
import type { Article, Domain } from '@/api'
import { cn } from '@/lib/utils'

export interface MobileReaderMenuProps {
  article: Article | null
  canBack: boolean
  canForward: boolean
  loading: boolean
  onBack: () => void
  onForward: () => void
  domains: Array<Domain>
  activeDomainId: string | null
  nodeCount: number
  onSelectDomain: (id: string | null) => void
}

// Chrome-style ⋮ overflow menu for the single mobile Reader top bar:
// hosts history navigation, Wikipedia link, and Domain selection.
export function MobileReaderMenu({
  article,
  canBack,
  canForward,
  loading,
  onBack,
  onForward,
  domains,
  activeDomainId,
  nodeCount,
  onSelectDomain,
}: MobileReaderMenuProps) {
  const [open, setOpen] = useState(false)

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
          <div className="grid grid-cols-3 border-b p-1">
            <button
              type="button"
              disabled={!canBack || loading}
              onClick={() => act(onBack)}
              className="flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-lg text-[10px] text-foreground hover:bg-muted disabled:opacity-35"
            >
              <ArrowLeftIcon className="size-4" />
              <span>Back</span>
            </button>
            <button
              type="button"
              disabled={!canForward || loading}
              onClick={() => act(onForward)}
              className="flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-lg text-[10px] text-foreground hover:bg-muted disabled:opacity-35"
            >
              <ArrowRightIcon className="size-4" />
              <span>Forward</span>
            </button>
            {article ? (
              <a
                href={article.canonicalUrl}
                target="_blank"
                rel="noopener"
                onClick={() => setOpen(false)}
                className="flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-lg text-[10px] text-foreground hover:bg-muted"
              >
                <ExternalLinkIcon className="size-4" />
                <span>Wikipedia</span>
              </a>
            ) : (
              <span className="flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-lg text-[10px] text-muted-foreground opacity-35">
                <ExternalLinkIcon className="size-4" />
                <span>Wikipedia</span>
              </span>
            )}
          </div>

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
