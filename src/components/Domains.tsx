import { OrbitIcon, PlusIcon, XIcon } from 'lucide-react'
import type { Domain, GraphNode } from '@/api'
import { cn } from '@/lib/utils'

// Picks the domain the graph, To do and Practice show. null shows every node.
export function DomainSwitcher({
  domains,
  activeId,
  nodeCount,
  onChange,
}: {
  domains: Domain[]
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

// The node's domains in the node panel: a chip per domain to join or leave, the
// series that make it a boundary node, and a button to make it a domain's center
// (or, on a center, to remove its domain).
export function DomainMembership({
  node,
  domains,
  onToggle,
  onMakeDomain,
  onRemoveDomain,
}: {
  node: GraphNode
  domains: Domain[]
  onToggle: (domainId: string, member: boolean) => void
  onMakeDomain: () => void
  onRemoveDomain: (domain: Domain) => void
}) {
  const centered = domains.find((d) => d.centerId === node.id)
  const isCenter = !!centered
  const boundary = [...new Set(domains.flatMap((d) => d.boundary[node.id] ?? []))]
  return (
    <div className="flex flex-wrap items-center gap-1 px-1 pt-1 text-xs text-muted-foreground">
      <span>Domains:</span>
      {domains.map((d) => {
        const member = d.memberIds.includes(node.id)
        const center = d.centerId === node.id
        return (
          <button
            key={d.id}
            disabled={center}
            onClick={() => onToggle(d.id, !member)}
            title={center ? 'This node is the domain’s center' : member ? `Remove from ${d.name}` : `Add to ${d.name}`}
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
      {!isCenter && (
        <button
          className="flex items-center gap-0.5 rounded-full px-1.5 py-0.5 hover:text-foreground"
          onClick={onMakeDomain}
          title="Make this node the center of a new domain. Nodes whose articles are part of its series join it."
        >
          <OrbitIcon className="size-3" /> Make domain
        </button>
      )}
      {centered && (
        <button
          className="flex items-center gap-0.5 rounded-full px-1.5 py-0.5 hover:text-destructive"
          onClick={() => onRemoveDomain(centered)}
          title="Remove this domain. Its nodes stay in the graph."
        >
          <XIcon className="size-3" /> Remove domain
        </button>
      )}
      {boundary.length > 0 && (
        <span title="Its article’s “Part of a series on” sidebar names these subjects, not the domain’s center">
          · Boundary: part of a series on {boundary.join(', ')}
        </span>
      )}
    </div>
  )
}
