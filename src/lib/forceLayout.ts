import { forceCenter, forceCollide, forceLink, forceManyBody, forceSimulation } from 'd3-force'
import type { SimulationNodeDatum } from 'd3-force'

export interface LayoutNode {
  id: string
  // Top-left corner and size, as React Flow stores them.
  x: number
  y: number
  width: number
  height: number
}

interface SimNode extends SimulationNodeDatum {
  id: string
  width: number
  height: number
}

// Spread nodes out: connected nodes pull toward each other, every pair pushes
// apart, and no two nodes overlap. Starts from the current positions, so the
// result keeps the rough arrangement. Returns new top-left positions.
export function forceLayout(nodes: Array<LayoutNode>, edges: Array<{ source: string; target: string }>) {
  if (nodes.length === 0) { return new Map<string, { x: number; y: number }>() }
  const sim: Array<SimNode> = nodes.map((n) => ({
    id: n.id,
    width: n.width,
    height: n.height,
    x: n.x + n.width / 2,
    y: n.y + n.height / 2,
  }))
  const cx = nodes.reduce((s, n) => s + n.x + n.width / 2, 0) / nodes.length
  const cy = nodes.reduce((s, n) => s + n.y + n.height / 2, 0) / nodes.length
  const ids = new Set(sim.map((n) => n.id))

  forceSimulation(sim)
    .force(
      'link',
      forceLink<SimNode, { source: string; target: string }>(
        edges.flatMap((e) => (ids.has(e.source) && ids.has(e.target) ? [{ ...e }] : [])),
      )
        .id((n) => n.id)
        .distance(220)
        .strength(0.4),
    )
    .force('charge', forceManyBody().strength(-900))
    .force('collide', forceCollide<SimNode>((n) => Math.hypot(n.width, n.height) / 2 + 30))
    .force('center', forceCenter(cx, cy))
    .stop()
    .tick(300)

  // The simulation sets x and y on every node; they also start set, so ?? 0 never applies.
  return new Map(sim.map((n) => [n.id, { x: (n.x ?? 0) - n.width / 2, y: (n.y ?? 0) - n.height / 2 }]))
}
