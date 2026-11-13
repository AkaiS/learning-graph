import { forceCenter, forceCollide, forceLink, forceManyBody, forceSimulation, type SimulationNodeDatum } from 'd3-force'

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
export function forceLayout(nodes: LayoutNode[], edges: Array<{ source: string; target: string }>) {
  if (nodes.length === 0) return new Map<string, { x: number; y: number }>()
  const sim: SimNode[] = nodes.map((n) => ({
    id: n.id,
    width: n.width,
    height: n.height,
    x: n.x + n.width / 2,
    y: n.y + n.height / 2,
  }))
  const cx = sim.reduce((s, n) => s + n.x!, 0) / sim.length
  const cy = sim.reduce((s, n) => s + n.y!, 0) / sim.length
  const ids = new Set(sim.map((n) => n.id))

  forceSimulation(sim)
    .force(
      'link',
      forceLink(edges.filter((e) => ids.has(e.source) && ids.has(e.target)).map((e) => ({ ...e })))
        .id((n) => (n as SimNode).id)
        .distance(220)
        .strength(0.4),
    )
    .force('charge', forceManyBody().strength(-900))
    .force('collide', forceCollide<SimNode>((n) => Math.hypot(n.width, n.height) / 2 + 30))
    .force('center', forceCenter(cx, cy))
    .stop()
    .tick(300)

  return new Map(sim.map((n) => [n.id, { x: n.x! - n.width / 2, y: n.y! - n.height / 2 }]))
}
