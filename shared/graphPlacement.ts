// Default React Flow nodes are 150x40; leave a gap around each.
const NODE_W = 190
const NODE_H = 70

export function freeSpotNear(center: { x: number; y: number }, nodes: Array<{ x: number; y: number }>) {
  const origin = { x: center.x - 75, y: center.y - 20 }
  const free = (x: number, y: number) => nodes.every((n) => Math.abs(n.x - x) >= NODE_W || Math.abs(n.y - y) >= NODE_H)
  for (let ring = 0; ring < 20; ring++) {
    for (let dx = -ring; dx <= ring; dx++) {
      for (let dy = -ring; dy <= ring; dy++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) { continue }
        const x = origin.x + dx * NODE_W
        const y = origin.y + dy * NODE_H
        if (free(x, y)) { return { x, y } }
      }
    }
  }
  return origin
}
