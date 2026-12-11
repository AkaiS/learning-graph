import { CheckIcon, ChevronUpIcon, OrbitIcon, Settings2Icon } from 'lucide-react'
import { useRef, useState } from 'react'
import type { Domain, GraphNode } from '@/api'
import { ManageDomains } from '@/components/Domains'
import { cn } from '@/lib/utils'

const SWIPE_PX = 24

// Phone bottom drawer. The peek row shows the active domain and an action
// slot the reader fills with its Add/Note pill. Tapping or swiping up the peek row opens the domain list.
// `attached` drops the grab handle and rounded top: a ConceptSheet or EdgeDefineSheet sits on
// top of it, and the two read as one drawer.
export function DomainDrawer({
  domains,
  activeDomainId,
  nodeCount,
  selected,
  onSelectDomain,
  onMakeDomain,
  onRemoveDomain,
  actionSlotRef,
  attached = false,
}: {
  domains: Array<Domain>
  activeDomainId: string | null
  nodeCount: number
  selected: GraphNode | null
  onSelectDomain: (id: string | null) => void
  onMakeDomain: (centerId: string) => void
  onRemoveDomain: (domain: Domain) => void
  actionSlotRef: (el: HTMLDivElement | null) => void
  attached?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [manageOpen, setManageOpen] = useState(false)
  const dragStartY = useRef<number | null>(null)
  const swiped = useRef(false)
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
      className={cn(
        'flex min-h-12 w-full items-center gap-3 rounded-lg px-3 text-left',
        activeDomainId === id ? 'bg-muted' : 'hover:bg-muted/60',
      )}
    >
      <OrbitIcon className="size-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1">
        <span className={cn('block truncate text-sm', activeDomainId === id && 'font-semibold')}>{label}</span>
        <span className="block text-xs text-muted-foreground">{n} concepts</span>
      </span>
      {activeDomainId === id && <CheckIcon className="size-4 shrink-0" />}
    </button>
  )

  return (
    <div className={cn('relative shrink-0', attached ? 'h-12' : 'h-15')}>
      {open && (
        <div className="fixed inset-0 z-30 bg-black/25" onClick={() => setOpen(false)} aria-hidden />
      )}
      <div
        role="region"
        aria-label="Domain"
        className={cn(
          'absolute inset-x-0 bottom-0 z-40 border-t',
          attached ? 'bg-card' : 'rounded-t-2xl bg-background shadow-[0_-4px_16px_rgb(0_0_0/0.08)]',
          attached && open && 'rounded-t-2xl bg-background shadow-[0_-4px_16px_rgb(0_0_0/0.08)]',
        )}
      >
        <div
          className="touch-none"
          onPointerDown={(e) => {
            dragStartY.current = e.clientY
            swiped.current = false
          }}
          onPointerUp={(e) => {
            if (dragStartY.current === null) { return }
            const dy = e.clientY - dragStartY.current
            dragStartY.current = null
            if (Math.abs(dy) < SWIPE_PX) { return }
            swiped.current = true
            setOpen(dy < 0)
          }}
        >
          {!attached && (
            <div className="flex h-3 items-end justify-center" aria-hidden>
              <span className="h-1 w-9 rounded-full bg-muted-foreground/30" />
            </div>
          )}
          <div className="flex h-12 items-center gap-2 pr-3">
            <button
              type="button"
              aria-expanded={open}
              aria-label={`Domain: ${name}. ${open ? 'Hide' : 'Show'} domains`}
              onClick={() => {
                if (swiped.current) { return }
                setOpen((o) => !o)
              }}
              className="flex h-full min-w-0 flex-1 items-center gap-2 pl-4 text-left"
            >
              <OrbitIcon className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 truncate text-sm font-semibold">{name}</span>
              <span className="shrink-0 text-xs text-muted-foreground">· {count}</span>
              <ChevronUpIcon
                className={cn('size-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')}
              />
            </button>
            <div ref={actionSlotRef} className={cn('shrink-0', open && 'invisible')} />
          </div>
        </div>
        <div
          className={cn(
            'grid transition-[grid-template-rows] duration-300 ease-out motion-reduce:transition-none',
            open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]',
          )}
        >
          <div className="min-h-0 overflow-hidden" inert={!open}>
            <div className="max-h-[55dvh] overflow-y-auto border-t px-2 pt-2 pb-3">
              <p className="px-3 pb-1 text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
                Domains
              </p>
              {domains.map((d) => row(d.id, d.name, d.memberIds.length))}
              {row(null, 'All nodes', nodeCount)}
              <button
                type="button"
                onClick={() => {
                  setOpen(false)
                  setManageOpen(true)
                }}
                className="mt-1 flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-left text-sm text-muted-foreground hover:bg-muted/60"
              >
                <Settings2Icon className="size-4 shrink-0" />
                Manage domains…
              </button>
            </div>
          </div>
        </div>
      </div>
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
    </div>
  )
}
