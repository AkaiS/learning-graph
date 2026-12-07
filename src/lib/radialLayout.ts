import type { LayoutNode } from '@/lib/forceLayout'

const RING_GAP = 190
const NODE_GAP = 40

interface Pair {
  source: string
  target: string
}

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
  for (const n of nodes) { if (n.id !== centerId) { (rings[ring.get(n.id) ?? outer] ??= []).push(n) } }

  const angle = new Map([[centerId, 0]])
  const currentAngle = (n: LayoutNode) => Math.atan2(n.y + n.height / 2 - cy, n.x + n.width / 2 - cx)
  out.set(centerId, { x: center.x, y: center.y })
  let radius = 0
  for (let r = 1; r < rings.length; r++) {
    const members = rings[r]
    if (!members?.length) { continue }
    const wanted = (n: LayoutNode) => {
      const inner = (neighbours.get(n.id) ?? []).flatMap((m) => {
        const a = angle.get(m)
        return a !== undefined && (ring.get(m) ?? outer) < r ? [a] : []
      })
      if (r === 1 || inner.length === 0) { return currentAngle(n) }
      const sx = inner.reduce((s, a) => s + Math.cos(a), 0)
      const sy = inner.reduce((s, a) => s + Math.sin(a), 0)
      return Math.atan2(sy, sx)
    }
    const ordered = members.map((n) => ({ n, at: wanted(n) })).sort((a, b) => a.at - b.at)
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
