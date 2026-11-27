import type { LayoutNode } from '@/lib/forceLayout'

const RING_GAP = 190
const NODE_GAP = 40

interface Pair {
  source: string
  target: string
}

// Rings around the center node: a node's ring is the number of edges on the
// shortest path from the center (edge direction ignored). Nodes with no path go in
// a ring outside the rest. Ring 1 keeps the nodes' current order around the center;
// each later ring is ordered by the angles of its neighbours one ring in, so
// connected nodes sit near each other. Returns new top-left positions; the center stays put.
export function radialLayout(nodes: Array<LayoutNode>, edges: Array<Pair>, centerId: string) {
  const out = new Map<string, { x: number; y: number }>()
  const center = nodes.find((n) => n.id === centerId)
  if (!center) { return out }
  const cx = center.x + center.width / 2
  const cy = center.y + center.height / 2
  const ids = new Set(nodes.map((n) => n.id))
  const neighbours = new Map<string, Array<string>>()
  for (const e of edges) {
    if (!ids.has(e.source) || !ids.has(e.target) || e.source === e.target) { continue }
    neighbours.set(e.source, [...(neighbours.get(e.source) ?? []), e.target])
    neighbours.set(e.target, [...(neighbours.get(e.target) ?? []), e.source])
  }

  const ring = new Map([[centerId, 0]])
  const queue = [centerId]
  for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
    // Queued ids always have a ring, so ?? 0 never applies.
    const next = (ring.get(id) ?? 0) + 1
    for (const n of neighbours.get(id) ?? []) {
      if (ring.has(n)) { continue }
      ring.set(n, next)
      queue.push(n)
    }
  }
  const outer = Math.max(0, ...ring.values()) + 1
  for (const n of nodes) { if (!ring.has(n.id)) { ring.set(n.id, outer) } }

  const rings: Array<Array<LayoutNode>> = []
  // Every node has a ring by now, so ?? outer never applies.
  for (const n of nodes) { if (n.id !== centerId) { (rings[ring.get(n.id) ?? outer] ??= []).push(n) } }

  const angle = new Map([[centerId, 0]])
  const currentAngle = (n: LayoutNode) => Math.atan2(n.y + n.height / 2 - cy, n.x + n.width / 2 - cx)
  out.set(centerId, { x: center.x, y: center.y })
  let radius = 0
  for (let r = 1; r < rings.length; r++) {
    const members = rings[r]
    if (!members?.length) { continue }
    const wanted = (n: LayoutNode) => {
      // Neighbours are nodes, which all have a ring; angle.has is the real filter.
      const inner = (neighbours.get(n.id) ?? []).flatMap((m) => {
        const a = angle.get(m)
        return a !== undefined && (ring.get(m) ?? outer) < r ? [a] : []
      })
      if (r === 1 || inner.length === 0) { return currentAngle(n) }
      // Mean of the inner neighbours' angles, as a direction.
      const sx = inner.reduce((s, a) => s + Math.cos(a), 0)
      const sy = inner.reduce((s, a) => s + Math.sin(a), 0)
      return Math.atan2(sy, sx)
    }
    const ordered = members.map((n) => ({ n, at: wanted(n) })).sort((a, b) => a.at - b.at)
    // Large enough that the ring's nodes fit around it without overlapping.
    const circumference = members.reduce((s, n) => s + Math.hypot(n.width, n.height) + NODE_GAP, 0)
    radius = Math.max(radius + RING_GAP, circumference / (2 * Math.PI))
    const start = ordered[0].at
    ordered.forEach(({ n }, i) => {
      const a = start + (i * 2 * Math.PI) / ordered.length
      angle.set(n.id, a)
      out.set(n.id, { x: cx + radius * Math.cos(a) - n.width / 2, y: cy + radius * Math.sin(a) - n.height / 2 })
    })
  }
  return out
}
