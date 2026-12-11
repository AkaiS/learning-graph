import { CheckIcon, ChevronDownIcon, OrbitIcon, Settings2Icon } from 'lucide-react'
import { Popover } from 'radix-ui'
import { useState } from 'react'
import type { Domain, GraphNode } from '@/api'
import { ManageDomains } from '@/components/Domains'
import { cn } from '@/lib/utils'

// Desktop domain switcher: the first item in the map's top bar, before New concept, Add and Tidy.
export function DomainPicker({
  domains,
  activeDomainId,
  nodeCount,
  selected,
  onSelectDomain,
  onMakeDomain,
  onRemoveDomain,
}: {
  domains: Array<Domain>
  activeDomainId: string | null
  nodeCount: number
  selected: GraphNode | null
  onSelectDomain: (id: string | null) => void
  onMakeDomain: (centerId: string) => void
  onRemoveDomain: (domain: Domain) => void
}) {
  const [open, setOpen] = useState(false)
  const [manageOpen, setManageOpen] = useState(false)
  const active = domains.find((d) => d.id === activeDomainId) ?? null
  const name = active?.name ?? 'All nodes'
  const count = active ? active.memberIds.length : nodeCount

  const row = (id: string | null, label: string, n: number) => (
    <button
      type="button"
      key={id ?? 'all'}
      onClick={() => {
        setOpen(false)
        onSelectDomain(id)
      }}
      className="flex min-h-10 w-full items-center justify-between gap-2 px-3 text-left text-sm hover:bg-muted"
    >
      <span className={cn('truncate', activeDomainId === id && 'font-medium')}>
        {label} <span className="text-xs text-muted-foreground">{n}</span>
      </span>
      {activeDomainId === id && <CheckIcon className="size-4 shrink-0" />}
    </button>
  )

  const trigger = (
    <button
      type="button"
      aria-label={`Domain: ${name}`}
      className="inline-flex h-8 max-w-full min-w-0 items-center gap-1.5 rounded bg-background px-2 text-sm hover:bg-muted"
    >
      <OrbitIcon className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="min-w-0 truncate font-semibold">{name}</span>
      <span className="shrink-0 text-xs text-muted-foreground">{count}</span>
      <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground" />
    </button>
  )

  return (
    <>
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Popover.Trigger asChild>{trigger}</Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            align="start"
            sideOffset={4}
            className="z-50 max-h-80 w-64 overflow-y-auto rounded-xl border bg-popover py-1 text-popover-foreground shadow-lg"
          >
            <p className="px-3 pt-1.5 pb-1 text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
              Domain
            </p>
            {domains.map((d) => row(d.id, d.name, d.memberIds.length))}
            {row(null, 'All nodes', nodeCount)}
            <div className="mt-1 border-t pt-1">
              <button
                type="button"
                onClick={() => {
                  setOpen(false)
                  setManageOpen(true)
                }}
                className="flex min-h-10 w-full items-center gap-2 px-3 text-left text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <Settings2Icon className="size-4 shrink-0" />
                Manage domains…
              </button>
            </div>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
      <ManageDomains
        open={manageOpen}
        onOpenChange={setManageOpen}
        domains={domains}
        activeId={activeDomainId}
        selected={selected}
        onShow={onSelectDomain}
        onMakeDomain={onMakeDomain}
        onRemove={onRemoveDomain}
      />
    </>
  )
}
