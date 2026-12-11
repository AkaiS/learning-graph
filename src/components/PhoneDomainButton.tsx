import { CheckIcon, ChevronDownIcon, PlusIcon } from 'lucide-react'
import { Popover } from 'radix-ui'
import { useState } from 'react'
import type { ReactNode } from 'react'
import type { Domain } from '@/api'
import { cn } from '@/lib/utils'

export interface PhoneDomainProps {
  domains: Array<Domain>
  activeDomainId: string | null
  nodeCount: number
  onSelectDomain: (id: string | null) => void
}

// The article the reader shows, and what the button does with it. Only the reader passes this.
export interface PhoneDomainArticle {
  title: string
  inGraph: boolean
  inDomain: boolean
  onAdd: () => void
  onSelect: () => void
}

function activeName({ domains, activeDomainId }: Pick<PhoneDomainProps, 'domains' | 'activeDomainId'>): string {
  return domains.find((d) => d.id === activeDomainId)?.name ?? 'All nodes'
}

function DomainPicker({ trigger, ...props }: PhoneDomainProps & { trigger: ReactNode }) {
  const [open, setOpen] = useState(false)
  const { domains, activeDomainId, nodeCount, onSelectDomain } = props
  const row = (id: string | null, label: string, count: number) => (
    <button
      type="button"
      key={id ?? 'all'}
      onClick={() => {
        setOpen(false)
        onSelectDomain(id)
      }}
      className="flex min-h-11 w-full items-center justify-between gap-2 px-3 text-left text-sm hover:bg-muted"
    >
      <span className={cn('truncate', activeDomainId === id && 'font-medium')}>
        {label} <span className="text-xs text-muted-foreground">({count})</span>
      </span>
      {activeDomainId === id && <CheckIcon className="size-4 shrink-0" />}
    </button>
  )
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>{trigger}</Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={4}
          className="z-50 max-h-72 w-64 overflow-y-auto rounded-xl border bg-popover py-1 text-popover-foreground shadow-lg"
        >
          <p className="px-3 pt-1.5 pb-1 text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
            Domain
          </p>
          {domains.map((d) => row(d.id, d.name, d.memberIds.length))}
          {row(null, 'All nodes', nodeCount)}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}

// The domain pill in every phone top bar. On the reader it also adds the open article to the
// active domain ("+ Linear map"); on the graph and panel screens it only names and switches the domain.
export function PhoneDomainButton({ article, ...props }: PhoneDomainProps & { article?: PhoneDomainArticle | null }) {
  const name = activeName(props)
  const hasDomains = props.domains.length > 0
  const adding = article && !article.inGraph
  if (!article && !hasDomains) { return null }

  const picker = (main: boolean) => (
    <DomainPicker
      {...props}
      trigger={
        <button
          type="button"
          aria-label={`Domain: ${name}`}
          className={cn(
            'inline-flex items-center',
            main
              ? 'min-w-0 gap-1 pr-2 pl-3'
              : cn('border-l pr-2 pl-1', adding ? 'border-primary-foreground/25' : 'border-border'),
          )}
        >
          {main && <span className="max-w-[140px] truncate">{name}</span>}
          <ChevronDownIcon className={cn('size-3.5 shrink-0', main && 'text-muted-foreground')} />
        </button>
      }
    />
  )

  return (
    <div
      className={cn(
        'my-1.5 inline-flex h-8 min-w-0 shrink items-stretch overflow-hidden rounded-full text-xs font-medium',
        adding ? 'bg-primary text-primary-foreground' : 'border bg-card text-foreground',
      )}
    >
      {article ? (
        <>
          <button
            type="button"
            onClick={article.inGraph ? article.onSelect : article.onAdd}
            title={article.inGraph ? 'Select this node' : `Add "${article.title}" to ${name}`}
            className="inline-flex min-w-0 items-center gap-1 pr-1.5 pl-2.5"
          >
            {article.inGraph ? (
              <span className="size-1.5 shrink-0 rounded-full bg-blue-500" aria-hidden />
            ) : (
              <PlusIcon className="size-3.5 shrink-0" />
            )}
            <span className="max-w-[110px] truncate">
              {article.inGraph ? `In ${article.inDomain ? name : 'graph'}` : props.activeDomainId ? name : 'Node'}
            </span>
          </button>
          {hasDomains && picker(false)}
        </>
      ) : (
        picker(true)
      )}
    </div>
  )
}
