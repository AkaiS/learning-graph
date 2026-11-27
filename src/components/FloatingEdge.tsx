import { BaseEdge, getStraightPath, useInternalNode } from '@xyflow/react'
import type { EdgeProps, InternalNode } from '@xyflow/react'

// A straight edge from border to border along the line between the two node
// centers, instead of from the bottom handle to the top handle. The handles are
// still there for drawing new edges.
export function FloatingEdge({ source, target, markerEnd, style, label, labelStyle, labelBgPadding }: EdgeProps) {
  const s = useInternalNode(source)
  const t = useInternalNode(target)
  if (!s || !t) { return null }

  const [sx, sy] = borderPoint(s, t)
  const [tx, ty] = borderPoint(t, s)
  const [path, labelX, labelY] = getStraightPath({ sourceX: sx, sourceY: sy, targetX: tx, targetY: ty })

  return (
    <BaseEdge
      path={path}
      markerEnd={markerEnd}
      style={style}
      label={label}
      labelX={labelX}
      labelY={labelY}
      labelStyle={labelStyle}
      labelBgPadding={labelBgPadding}
      labelBgBorderRadius={3}
    />
  )
}

// Where the line from node a's center toward node b's center leaves a's rectangle.
function borderPoint(a: InternalNode, b: InternalNode): [number, number] {
  const aw = a.measured.width ?? 150
  const ah = a.measured.height ?? 40
  const bw = b.measured.width ?? 150
  const bh = b.measured.height ?? 40
  const ax = a.internals.positionAbsolute.x + aw / 2
  const ay = a.internals.positionAbsolute.y + ah / 2
  const dx = b.internals.positionAbsolute.x + bw / 2 - ax
  const dy = b.internals.positionAbsolute.y + bh / 2 - ay
  if (dx === 0 && dy === 0) { return [ax, ay] }
  const scale = Math.min(Math.abs(aw / 2 / dx) || Infinity, Math.abs(ah / 2 / dy) || Infinity)
  return [ax + dx * scale, ay + dy * scale]
}
