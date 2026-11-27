import { OrbitIcon, PlusIcon, Settings2Icon, XIcon } from 'lucide-react'
import { Dialog } from 'radix-ui'
import type { Domain, GraphNode } from '@/api'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

// Picks the domain the graph, To do and Practice show. null shows every node.
export function DomainSwitcher({
  domains,
  activeId,
  nodeCount,
  onChange,
}: {
  domains: Array<Domain>
  activeId: string | null
  nodeCount: number
  onChange: (id: string | null) => void
}) {
  return (
    <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
      Domain
      <select
        className="h-7 rounded-md border bg-background px-1.5 text-sm text-foreground"
        value={activeId ?? ''}
        onChange={(e) => onChange(e.target.value || null)}
      >
        {domains.map((d) => (
          <option key={d.id} value={d.id}>
            {d.name} ({d.memberIds.length})
          </option>
        ))}
        <option value="">All nodes ({nodeCount})</option>
      </select>
    </label>
  )
}

// Lists every domain with its member count. Each can be shown or removed, and the
// selected node can be made the center of a new domain. Opened from the header.
export function ManageDomains({
  domains,
  activeId,
  selected,
  onShow,
  onMakeDomain,
  onRemove,
}: {
  domains: Array<Domain>
  activeId: string | null
  selected: GraphNode | null
  onShow: (id: string) => void
  onMakeDomain: (centerId: string) => void
  onRemove: (domain: Domain) => void
}) {
  const selectedIsCenter = !!selected && domains.some((d) => d.centerId === selected.id)
  return (
    <Dialog.Root>
      <Dialog.Trigger asChild>
        <Button variant="ghost" size="icon-xs" title="Manage domains" aria-label="Manage domains">
          <Settings2Icon />
        </Button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/30" />
        <Dialog.Content className="fixed top-1/2 left-1/2 z-50 w-[28rem] max-w-[calc(100vw-2rem)] -translate-x-1/2 -translate-y-1/2 rounded-lg border bg-background p-4 shadow-lg">
          <div className="mb-3 flex items-center justify-between">
            <Dialog.Title className="text-sm font-semibold">Domains</Dialog.Title>
            <Dialog.Close className="text-muted-foreground hover:text-foreground" aria-label="Close">
              <XIcon className="size-4" />
            </Dialog.Close>
          </div>
          <Dialog.Description className="mb-3 text-xs text-muted-foreground">
            A domain is a center node and the nodes that belong to it. Removing a domain keeps its nodes.
          </Dialog.Description>
          <ul className="divide-y rounded-md border text-sm">
            {domains.length === 0 && <li className="px-3 py-2 text-xs text-muted-foreground">No domains yet.</li>}
            {domains.map((d) => (
              <li key={d.id} className="flex items-center gap-2 px-3 py-1.5">
                <OrbitIcon className="size-3.5 text-muted-foreground" />
                <span className={cn('flex-1', d.id === activeId && 'font-medium')}>
                  {d.name} <span className="text-xs text-muted-foreground">({d.memberIds.length})</span>
                </span>
                {d.id !== activeId && (
                  <Button variant="ghost" size="xs" onClick={() => onShow(d.id)}>
                    Show
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="xs"
                  className="text-muted-foreground hover:text-destructive"
                  onClick={() => onRemove(d)}
                >
                  Remove
                </Button>
              </li>
            ))}
          </ul>
          <div className="mt-3 text-xs text-muted-foreground">
            {!selected ? (
              'Select a node to make it the center of a new domain.'
            ) : selectedIsCenter ? (
              `“${selected.term}” is already a domain’s center.`
            ) : (
              <Button
                variant="outline"
                size="xs"
                onClick={() => onMakeDomain(selected.id)}
                title="Nodes whose articles are part of its series join it."
              >
                <OrbitIcon /> Make “{selected.term}” a domain
              </Button>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

// The node's domains, in the node panel's ⋯ menu: a chip per domain to join or leave,
// and the series that make it a boundary node.
export function DomainMembership({
  node,
  domains,
  onToggle,
}: {
  node: GraphNode
  domains: Array<Domain>
  onToggle: (domainId: string, member: boolean) => void
}) {
  const boundary = [...new Set(domains.flatMap((d) => d.boundary[node.id] ?? []))]
  if (domains.length === 0) { return <p className="text-xs text-muted-foreground">No domains yet.</p> }
  return (
    <div className="space-y-1 text-xs text-muted-foreground">
      <div className="flex flex-wrap gap-1">
        {domains.map((d) => {
          const member = d.memberIds.includes(node.id)
          const center = d.centerId === node.id
          return (
            <button
              type="button"
              key={d.id}
              disabled={center}
              onClick={() => onToggle(d.id, !member)}
              title={
                center ? 'This node is the domain’s center' : member ? `Remove from ${d.name}` : `Add to ${d.name}`
              }
              className={cn(
                'flex items-center gap-0.5 rounded-full border px-2 py-0.5',
                member ? 'border-foreground/40 bg-muted text-foreground' : 'border-dashed hover:text-foreground',
              )}
            >
              {center ? <OrbitIcon className="size-3" /> : !member && <PlusIcon className="size-3" />}
              {d.name}
              {member && !center && <XIcon className="size-3 opacity-60" />}
            </button>
          )
        })}
      </div>
      {boundary.length > 0 && (
        <p title="Its article’s “Part of a series on” sidebar names these subjects, not the domain’s center">
          Boundary: part of a series on {boundary.join(', ')}
        </p>
      )}
    </div>
  )
}
