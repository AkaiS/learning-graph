import { CheckIcon, ChevronDownIcon, OrbitIcon, Settings2Icon } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { Domain, GraphNode } from '@/api'
import { ManageDomains } from '@/components/Domains'
import { cn } from '@/lib/utils'

// Phone top-bar domain switcher on the Graph and Practice screens, in place of article search.
// The list drops as a full-width panel under the top bar and dims the screen below it.
// Render it inside a `relative` header so the panel hangs from it.
export function DomainHeaderPanel({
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

  useEffect(() => {
    if (!open) { return }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setOpen(false) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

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
    <>
      <button
        type="button"
        aria-expanded={open}
        aria-label={`Domain: ${name}`}
        onClick={() => setOpen((o) => !o)}
        className="inline-flex h-9 min-w-0 flex-1 items-center gap-1.5 rounded-full bg-muted/60 px-3.5 text-base"
      >
        <OrbitIcon className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 truncate font-semibold">{name}</span>
        <span className="shrink-0 text-xs text-muted-foreground">{count}</span>
        <ChevronDownIcon
          className={cn('ml-auto size-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')}
        />
      </button>
      {open && (
        // 100% is the header's height, so the backdrop ends at the bottom of the screen.
        <div className="absolute inset-x-0 top-full z-40 h-[calc(100dvh-100%)]">
          <div className="absolute inset-0 bg-black/25 animate-in fade-in" onClick={() => setOpen(false)} aria-hidden />
          <div
            role="dialog"
            aria-label="Domains"
            className="relative max-h-[75dvh] overflow-y-auto rounded-b-2xl border-b bg-background px-2 pt-2 pb-3 shadow-[0_8px_16px_rgb(0_0_0/0.08)] animate-in slide-in-from-top-2 fade-in"
          >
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
      )}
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
