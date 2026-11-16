import type { LayoutNode } from '@/lib/forceLayout'

const ROW_GAP = 130
const COL_GAP = 60
const ORDER_SWEEPS = 6

interface Pair {
  source: string
  target: string
}

// Rows from prerequisite edges (source is the prerequisite of target): a node's row
// is the length of the longest prerequisite chain above it, so every prerequisite
// sits above what builds on it. Learn-together pairs share a row when that keeps
// every edge pointing down. Nodes with no prerequisite edge go in a row below.
// Within a row, nodes are ordered by the average position of their neighbours
// (prerequisite edges, learn-together pairs and the user's edges), which keeps
// connected nodes close. Returns new top-left positions, centred where the nodes were.
export function dagLayout(nodes: LayoutNode[], prerequisites: Pair[], together: Pair[], related: Pair[]) {
  const ids = new Set(nodes.map((n) => n.id))
  const inGraph = (e: Pair) => ids.has(e.source) && ids.has(e.target) && e.source !== e.target
  const down = prerequisites.filter(inGraph)
  const pairs = together.filter(inGraph)

  const row = longestPathRows(nodes, down)
  // Learn-together: lift the lower node into the higher one's row, or else drop the
  // higher node into the lower one's row, when no prerequisite edge breaks.
  for (const p of pairs) {
    const [hi, lo] = row.get(p.source)! <= row.get(p.target)! ? [p.source, p.target] : [p.target, p.source]
    const target = row.get(hi)!
    const loParentsOk = down.filter((e) => e.target === lo).every((e) => row.get(e.source)! < target)
    const hiChildrenOk = down.filter((e) => e.source === hi).every((e) => row.get(e.target)! > row.get(lo)!)
    if (loParentsOk) row.set(lo, target)
    else if (hiChildrenOk) row.set(hi, row.get(lo)!)
  }

  const placed = new Set([...down, ...pairs].flatMap((e) => [e.source, e.target]))
  const maxRow = Math.max(0, ...[...placed].map((id) => row.get(id)!))
  for (const n of nodes) if (!placed.has(n.id)) row.set(n.id, maxRow + 1)

  // Rows, starting in the current left-to-right order.
  const rows: string[][] = []
  for (const n of [...nodes].sort((a, b) => a.x - b.x)) (rows[row.get(n.id)!] ??= []).push(n.id)

  const neighbours = new Map<string, string[]>()
  for (const e of [...down, ...pairs, ...related.filter(inGraph)]) {
    neighbours.set(e.source, [...(neighbours.get(e.source) ?? []), e.target])
    neighbours.set(e.target, [...(neighbours.get(e.target) ?? []), e.source])
  }
  for (let sweep = 0; sweep < ORDER_SWEEPS; sweep++) {
    const order = sweep % 2 === 0 ? rows.keys() : [...rows.keys()].reverse()
    for (const r of order) {
      const index = new Map(rows.flatMap((ids) => (ids ?? []).map((id, i) => [id, i / Math.max(1, ids.length - 1)])))
      rows[r] = (rows[r] ?? [])
        .map((id, i) => {
          const ns = (neighbours.get(id) ?? []).filter((n) => row.get(n) !== r)
          const at = ns.length ? ns.reduce((s, n) => s + index.get(n)!, 0) / ns.length : index.get(id)!
          return { id, at, i }
        })
        .sort((a, b) => a.at - b.at || a.i - b.i)
        .map((x) => x.id)
    }
  }

  const size = new Map(nodes.map((n) => [n.id, n]))
  const cx = nodes.reduce((s, n) => s + n.x + n.width / 2, 0) / nodes.length
  const cy = nodes.reduce((s, n) => s + n.y + n.height / 2, 0) / nodes.length
  const used = rows.filter((ids) => ids?.length)
  const top = cy - ((used.length - 1) * ROW_GAP) / 2
  const out = new Map<string, { x: number; y: number }>()
  used.forEach((ids, r) => {
    const width = ids.reduce((s, id) => s + size.get(id)!.width, 0) + COL_GAP * (ids.length - 1)
    let x = cx - width / 2
    for (const id of ids) {
      const n = size.get(id)!
      out.set(id, { x, y: top + r * ROW_GAP - n.height / 2 })
      x += n.width + COL_GAP
    }
  })
  return out
}

// Row 0 for nodes with no prerequisite; otherwise one more than the deepest
// prerequisite. Edges in a cycle (the server breaks cycles, so this is a guard) are ignored.
function longestPathRows(nodes: LayoutNode[], edges: Pair[]) {
  const row = new Map(nodes.map((n) => [n.id, 0]))
  const indegree = new Map(nodes.map((n) => [n.id, 0]))
  for (const e of edges) indegree.set(e.target, indegree.get(e.target)! + 1)
  const queue = nodes.filter((n) => indegree.get(n.id) === 0).map((n) => n.id)
  while (queue.length) {
    const id = queue.shift()!
    for (const e of edges) {
      if (e.source !== id) continue
      row.set(e.target, Math.max(row.get(e.target)!, row.get(id)! + 1))
      indegree.set(e.target, indegree.get(e.target)! - 1)
      if (indegree.get(e.target) === 0) queue.push(e.target)
    }
  }
  return row
}
