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
export function dagLayout(nodes: Array<LayoutNode>, prerequisites: Array<Pair>, together: Array<Pair>, related: Array<Pair>) {
  const ids = new Set(nodes.map((n) => n.id))
  const inGraph = (e: Pair) => ids.has(e.source) && ids.has(e.target) && e.source !== e.target
  const down = prerequisites.filter(inGraph)
  const pairs = together.filter(inGraph)

  const row = longestPathRows(nodes, down)
  // Every node has a row (longestPathRows starts them all at 0), so the default never applies.
  const rowOf = (id: string) => row.get(id) ?? 0
  // Learn-together: lift the lower node into the higher one's row, or else drop the
  // higher node into the lower one's row, when no prerequisite edge breaks.
  for (const p of pairs) {
    const [hi, lo] = rowOf(p.source) <= rowOf(p.target) ? [p.source, p.target] : [p.target, p.source]
    const target = rowOf(hi)
    const loParentsOk = down.filter((e) => e.target === lo).every((e) => rowOf(e.source) < target)
    const hiChildrenOk = down.filter((e) => e.source === hi).every((e) => rowOf(e.target) > rowOf(lo))
    if (loParentsOk) { row.set(lo, target) }
    else if (hiChildrenOk) { row.set(hi, rowOf(lo)) }
  }

  const placed = new Set([...down, ...pairs].flatMap((e) => [e.source, e.target]))
  const maxRow = Math.max(0, ...[...placed].map(rowOf))
  for (const n of nodes) { if (!placed.has(n.id)) { row.set(n.id, maxRow + 1) } }

  // Rows, starting in the current left-to-right order.
  const rows: Array<Array<string>> = []
  for (const n of [...nodes].sort((a, b) => a.x - b.x)) { (rows[rowOf(n.id)] ??= []).push(n.id) }

  const neighbours = new Map<string, Array<string>>()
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
          // index holds every node in a row, and every node is in one, so ?? 0 never applies.
          const at = ns.length ? ns.reduce((s, n) => s + (index.get(n) ?? 0), 0) / ns.length : (index.get(id) ?? 0)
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
    // Rows hold only ids of nodes, so every lookup finds one.
    const ns = ids.flatMap((id) => size.get(id) ?? [])
    const width = ns.reduce((s, n) => s + n.width, 0) + COL_GAP * (ns.length - 1)
    let x = cx - width / 2
    for (const n of ns) {
      const id = n.id
      out.set(id, { x, y: top + r * ROW_GAP - n.height / 2 })
      x += n.width + COL_GAP
    }
  })
  return out
}

// Row 0 for nodes with no prerequisite; otherwise one more than the deepest
// prerequisite. Edges in a cycle (the server breaks cycles, so this is a guard) are ignored.
function longestPathRows(nodes: Array<LayoutNode>, edges: Array<Pair>) {
  const row = new Map(nodes.map((n) => [n.id, 0]))
  const indegree = new Map(nodes.map((n) => [n.id, 0]))
  // Edges join nodes in the graph, so every lookup below finds a value and ?? 0 never applies.
  for (const e of edges) { indegree.set(e.target, (indegree.get(e.target) ?? 0) + 1) }
  const queue = nodes.flatMap((n) => (indegree.get(n.id) === 0 ? [n.id] : []))
  for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
    for (const e of edges) {
      if (e.source !== id) { continue }
      row.set(e.target, Math.max(row.get(e.target) ?? 0, (row.get(id) ?? 0) + 1))
      indegree.set(e.target, (indegree.get(e.target) ?? 0) - 1)
      if (indegree.get(e.target) === 0) { queue.push(e.target) }
    }
  }
  return row
}
