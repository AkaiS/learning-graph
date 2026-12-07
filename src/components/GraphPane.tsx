import { Background, Controls, MarkerType, Panel, ReactFlow, useReactFlow, useViewportStore } from '@xyflow/react'
import type { Connection, Edge, Node } from '@xyflow/react'
import { PlusIcon, SparklesIcon } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { EdgeChangeset, NodeChangeset } from '@xyflow/react'
import type { Domain, GraphEdge, GraphNode, Mastery, NodeStatus, Prerequisite } from '@/api'
import { FloatingEdge } from '@/components/FloatingEdge'
import { StageBadge } from '@/components/Practice'
import { dagLayout } from '@/lib/dagLayout'
import { forceLayout } from '@/lib/forceLayout'
import { loadGraphViewport, saveGraphViewport, subscribePageHide, viewportKey } from '@/lib/persistence'
import { radialLayout } from '@/lib/radialLayout'
import type { GraphView } from '@/lib/router'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn, confirmNodeDelete } from '@/lib/utils'

interface Props {
  // The domain's members (or every node when domain is null) and the edges between them.
  nodes: Array<GraphNode>
  // The domain shown. Its center is marked, its boundary nodes name their other
  // series, and Tidy arranges the nodes in rings around the center.
  domain: Domain | null
  // Center this node at the current zoom once it is drawn (after a domain switch, say).
  centerRequest: { id: string; nonce: number } | null
  // Tidy once every node is drawn and measured in the 'edges' view (after a domain switch).
  tidyRequest: number | null
  edges: Array<GraphEdge>
  // Prerequisite edges. Confirmed ones set the layout's rows and are drawn as faint
  // arrows where the user has no edge between the pair.
  prerequisites: Array<Prerequisite>
  // NodeStatus by node id, shown as the node's colors.
  status: Record<string, NodeStatus>
  // MasteryStage by node or edge id. Nodes show it as a badge under the name.
  mastery: Record<string, Mastery>
  selectedId: string | null
  selectedEdgeId: string | null
  onSelect: (id: string | null) => void
  onSelectEdge: (id: string) => void
  onOpenNode: (id: string) => void
  onAddNode: (term: string) => void
  onMoveNode: (id: string, x: number, y: number) => void
  onMoveNodes: (positions: Array<{ id: string; x: number; y: number }>) => void
  onConnect: (sourceId: string, targetId: string) => void
  onDeleteNodes: (ids: Array<string>) => void
  onDeleteEdges: (ids: Array<string>) => void
  // 'edges': the user's edges at the saved positions. 'prerequisites': confirmed
  // prerequisite edges and learn-together pairs, laid out in rows by dagLayout.
  // The rows are computed, not saved, so switching back restores the saved positions.
  view: GraphView
  onViewChange: (view: GraphView) => void
  phone?: { onShowPanel: () => void }
}

export type { GraphView }

const MIN_ZOOM = 0.2
const PHONE_MIN_ZOOM = 0.05

const edgeTypes = { floating: FloatingEdge }
const DELETE_KEYS = ['Backspace', 'Delete']

// The selected node's edges in the 'edges' view: the blue of the node-focus ring in index.css.
const INCIDENT_EDGE_COLOR = 'rgb(59 130 246)'
// The selected edge: a darker blue, drawn thicker and with a halo (see the edge effect below).
const SELECTED_EDGE_COLOR = 'rgb(29 78 216)'

// React Flow 13 reads a numeric fitView padding as pixels. These percentages per side
// match the old numeric paddings (p becomes p / (2 * (1 + p))): 0.1 is the old default.
const FIT_VIEW_PADDING = '4.55%'

const pair = (p: Prerequisite) => ({ source: p.prerequisiteId, target: p.dependentId })

export function GraphPane(props: Props) {
  const { nodes, edges, domain, prerequisites, status, mastery, selectedId, selectedEdgeId, view } = props
  const [rfNodes, setRfNodes] = useState<Array<Node>>([])
  const [rfEdges, setRfEdges] = useState<Array<Edge>>([])
  const [term, setTerm] = useState('')
  const { phone } = props
  const [addRowOpen, setAddRowOpen] = useState(false)
  const [connectFrom, setConnectFrom] = useState<string | null>(null)
  const { getNodes, getNode, getViewport, setCenter, setViewport, fitView } = useReactFlow()
  const paneWidth = useViewportStore((s) => s.width)
  const paneHeight = useViewportStore((s) => s.height)
  const currentVpKey = viewportKey(domain?.id ?? null, view)
  const [initialViewport] = useState(() => loadGraphViewport(currentVpKey))
  const restoredInitialVp = useRef(false)

  // The node at the other end of the selected edge from the selected node. It gets
  // the node-edge-partner outline in index.css.
  const selectedEdge = selectedEdgeId ? edges.find((e) => e.id === selectedEdgeId) : undefined
  const partnerId =
    view === 'edges' && selectedId && selectedEdge
      ? selectedEdge.sourceId === selectedId
        ? selectedEdge.targetId
        : selectedEdge.sourceId
      : null
  const fittedView = useRef(view)

  const confirmed = prerequisites.filter((p) => p.status === 'confirmed')
  const together = prerequisites.filter((p) => p.verdict === 'mutual' && p.status === 'rejected')
  const prerequisiteKey = [
    ...confirmed.map((p) => `${p.prerequisiteId}>${p.dependentId}`),
    ...together.map((p) => p.id),
  ]
    .sort()
    .join(',')

  // Rearranges and saves the positions (the 'edges' view only): rings around the
  // center when a domain is shown, otherwise the force layout.
  function tidy() {
    const current = getNodes().map((n) => ({
      id: n.id,
      x: n.position.x,
      y: n.position.y,
      width: n.measured?.width ?? 150,
      height: n.measured?.height ?? 40,
    }))
    const pairs = edges.map((e) => ({ source: e.sourceId, target: e.targetId }))
    const laid =
      domain && nodes.some((n) => n.id === domain.centerId)
        ? radialLayout(current, pairs, domain.centerId)
        : forceLayout(current, pairs)
    props.onMoveNodes([...laid].map(([id, p]) => ({ id, ...p })))
    requestAnimationFrame(() => void fitView({ duration: 400, padding: '8.33%' }))
  }

  useEffect(() => {
    let positions = new Map(nodes.map((n) => [n.id, { x: n.x, y: n.y }]))
    if (view === 'prerequisites') {
      const measured = new Map(getNodes().map((n) => [n.id, n.measured]))
      positions = dagLayout(
        nodes.map((n) => ({
          id: n.id,
          x: n.x,
          y: n.y,
          width: measured.get(n.id)?.width ?? 150,
          height: measured.get(n.id)?.height ?? 40,
        })),
        confirmed.map(pair),
        together.map(pair),
        edges.map((e) => ({ source: e.sourceId, target: e.targetId })),
      )
    }
    // oxlint-disable-next-line react/set-state-in-effect -- React Flow owns rfNodes (drags and measurements change them), so props are copied in when they change
    setRfNodes((previous) => {
      const before = new Map(previous.map((n) => [n.id, n]))
      return nodes.map((n) => {
        // Both maps hold every node, so the fallback never applies.
        const position = positions.get(n.id) ?? { x: n.x, y: n.y }
        const className = cn(
          STATUS[status[n.id] ?? 'unexplained'].node,
          n.id === domain?.centerId && '!border-2 !font-semibold !text-base',
          n.id === selectedId && 'node-focus',
          n.id === partnerId && 'node-edge-partner',
        )
        const boundary = domain?.boundary[n.id]
        // Every input of the node object. A node whose key is unchanged keeps its object,
        // so React Flow re-renders only the nodes a change touches (a tap: old and new focus, partner).
        const key = JSON.stringify([n.term, position.x, position.y, className, boundary ?? null, mastery[n.id] ?? null])
        const old = before.get(n.id)
        if (old && old.data.key === key) { return old }
        return {
          id: n.id,
          // React Flow hides a node until it is measured, and it measures again only when the size changes.
          measured: old?.measured,
          position,
          data: {
            key,
            term: n.term,
            label:
              mastery[n.id] || boundary ? (
                <div className="flex flex-col items-center gap-0.5">
                  <span>{n.term}</span>
                  {boundary && <span className="text-[10px] leading-tight opacity-70">↔ {boundary.join(', ')}</span>}
                  {mastery[n.id] && <StageBadge mastery={mastery[n.id]} />}
                </div>
              ) : (
                n.term
              ),
          },
          className,
          selected: n.id === selectedId,
        }
      })
    })
    // Fit once the switched view's positions are in place.
    if (fittedView.current !== view) {
      fittedView.current = view
      setTimeout(() => void fitView({ duration: 300, padding: '6.52%' }), 50)
    }
    // confirmed, together and edges are read through prerequisiteKey and edges.length.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodes, domain, mastery, status, selectedId, partnerId, view, prerequisiteKey, edges.length])

  const centered = useRef<number | null>(null)
  useEffect(() => {
    const request = props.centerRequest
    if (!request || centered.current === request.nonce) { return }
    if (!rfNodes.some((n) => n.id === request.id)) { return }
    const id = requestAnimationFrame(() => {
      const n = getNode(request.id)
      if (!n) { return }
      centered.current = request.nonce
      const w = n.measured?.width ?? 150
      const h = n.measured?.height ?? 40
      void setCenter(n.position.x + w / 2, n.position.y + h / 2, { zoom: getViewport().zoom, duration: 400 })
    })
    return () => cancelAnimationFrame(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.centerRequest, rfNodes])

  const tidied = useRef<number | null>(null)
  useEffect(() => {
    const request = props.tidyRequest
    if (request === null || tidied.current === request || view !== 'edges') { return }
    const ids = new Set(nodes.map((n) => n.id))
    if (rfNodes.length !== ids.size || !rfNodes.every((n) => ids.has(n.id) && n.measured)) { return }
    tidied.current = request
    tidy()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.tidyRequest, rfNodes, view])

  useEffect(() => {
    if (restoredInitialVp.current || !initialViewport || rfNodes.length === 0) { return }
    restoredInitialVp.current = true
    void setViewport(initialViewport, { duration: 0 })
  }, [initialViewport, rfNodes.length, setViewport])

  useEffect(() => {
    return subscribePageHide(() => {
      if (rfNodes.length > 0) {
        saveGraphViewport(currentVpKey, getViewport())
      }
    })
  }, [currentVpKey, getViewport, rfNodes.length])

  // When the selected node is outside the visible area (it was picked from To do or
  // a prerequisite list), pan to it at the current zoom.
  const prevSelectedId = useRef<string | null>(selectedId)
  useEffect(() => {
    const changed = prevSelectedId.current !== selectedId
    prevSelectedId.current = selectedId
    if (!selectedId || !changed) { return }
    const id = requestAnimationFrame(() => {
      const n = getNode(selectedId)
      if (!n) { return }
      const { x, y, zoom } = getViewport()
      const w = n.measured?.width ?? 150
      const h = n.measured?.height ?? 40
      const left = n.position.x * zoom + x
      const top = n.position.y * zoom + y
      const inView = left >= 0 && top >= 0 && left + w * zoom <= paneWidth && top + h * zoom <= paneHeight
      if (!inView) { void setCenter(n.position.x + w / 2, n.position.y + h / 2, { zoom, duration: 400 }) }
    })
    return () => cancelAnimationFrame(id)
    // Only a change of selection pans; the pane size is read as it is then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId])

  // 'edges' view: undefined edges are dashed and grey; defined edges are solid and
  // show the user's description. 'prerequisites' view: an arrow from each
  // prerequisite to what builds on it, and a dashed line for learn-together pairs.
  // With a node selected in the 'edges' view, its edges are blue and drawn on top;
  // the other edges fade, lose their labels and get a narrower click area, so the
  // selected node's edges are the ones a click lands on.
  useEffect(() => {
    if (view === 'prerequisites') {
      const fixed = { type: 'floating', selectable: false, deletable: false, focusable: false, interactionWidth: 0 }
      // oxlint-disable-next-line react/set-state-in-effect -- React Flow owns rfEdges (selection changes them), so props are copied in when they change
      setRfEdges([
        ...confirmed.map((p) => ({
          ...fixed,
          id: `prerequisite:${p.id}`,
          source: p.prerequisiteId,
          target: p.dependentId,
          markerEnd: { type: MarkerType.ArrowClosed, color: 'var(--foreground)' },
          style: { stroke: 'var(--foreground)', strokeWidth: 1.25 },
        })),
        ...together.map((p) => ({
          ...fixed,
          id: `prerequisite:${p.id}`,
          source: p.prerequisiteId,
          target: p.dependentId,
          style: { stroke: 'var(--muted-foreground)', strokeWidth: 1.25, strokeDasharray: '4 4' },
        })),
      ])
      return
    }
    setRfEdges((previous) => {
      const before = new Map(previous.map((e) => [e.id, e]))
      return edges.map((e) => {
        const defined = !!e.description
        const chosen = e.id === selectedEdgeId
        const incident = !!selectedId && (e.sourceId === selectedId || e.targetId === selectedId)
        // The fade of the other edges is the data-focus rule in index.css, so an edge
        // object changes only when its own role changes (a tap: the incident edges).
        const key = `${e.sourceId}>${e.targetId}|${e.description ?? ''}|${chosen ? 'c' : incident ? 'i' : ''}|${phone ? 'p' : ''}`
        const old = before.get(e.id)
        if (old && old.data?.key === key) { return old }
        const color = chosen
          ? SELECTED_EDGE_COLOR
          : incident
            ? INCIDENT_EDGE_COLOR
            : defined
            ? 'var(--foreground)'
            : 'var(--muted-foreground)'
        return {
          id: e.id,
          data: { key },
          className: chosen || incident ? 'edge-lit' : undefined,
          type: 'floating',
          source: e.sourceId,
          target: e.targetId,
          selected: chosen,
          zIndex: chosen ? 6 : incident ? 5 : 0,
          label: e.description ? truncate(e.description, 40) : undefined,
          labelStyle: { fontSize: 11 },
          labelBgPadding: [4, 2] as [number, number],
          markerEnd: { type: MarkerType.ArrowClosed, color },
          style: {
            stroke: color,
            strokeWidth: chosen ? 3.5 : incident ? 2 : defined ? 1.5 : 1.25,
            strokeDasharray: defined ? undefined : '6 4',
            filter: chosen ? `drop-shadow(0 0 4px ${INCIDENT_EDGE_COLOR})` : undefined,
          },
          interactionWidth: 16 * (phone ? 2 : 1),
        }
      })
    })
    // confirmed and together are read through prerequisiteKey.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [edges, prerequisiteKey, selectedEdgeId, selectedId, view, !!phone])

  function addTerm(e: React.FormEvent) {
    e.preventDefault()
    if (!term.trim()) { return }
    props.onAddNode(term)
    setTerm('')
    setAddRowOpen(false)
  }

  function clickNode(id: string) {
    if (!connectFrom) { return props.onSelect(id) }
    if (id !== connectFrom) { props.onConnect(connectFrom, id) }
    setConnectFrom(null)
  }

  const tidyButton = view === 'edges' && (
    <Button
      size="sm"
      variant="outline"
      type="button"
      onClick={tidy}
      disabled={nodes.length < 2}
      title={
        domain
          ? `Arrange in rings around ${domain.name}: each ring is one more edge away from it`
          : 'Spread nodes out: connected nodes pull together, the rest push apart'
      }
    >
      <SparklesIcon /> Tidy
    </Button>
  )

  // React Flow passes these handlers into every memoized node and edge wrapper, so a new
  // function each render would re-render all of them. They read the latest props through a ref.
  const latest = useRef({ props, clickNode, currentVpKey, hasNodes: rfNodes.length > 0 })
  useLayoutEffect(() => {
    latest.current = { props, clickNode, currentVpKey, hasNodes: rfNodes.length > 0 }
  })
  // index.css sizes the node-focus ring and the partner outline by --focus-scale (1 / zoom, at
  // least 1). It is set on those two nodes only, outside React: set on the root, every zoom
  // frame would restyle all nodes and edges.
  const flowRef = useRef<HTMLDivElement>(null)
  const focusIds = useRef<Array<string>>([])
  function scaleFocus(zoom: number) {
    const scale = String(Math.max(1, 1 / zoom))
    for (const id of focusIds.current) {
      flowRef.current
        ?.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(id)}"]`)
        ?.style.setProperty('--focus-scale', scale)
    }
  }
  // Runs a frame later, once React Flow has drawn the change: a new or redrawn node element
  // has no inline value yet.
  useEffect(() => {
    focusIds.current = [selectedId, partnerId].filter((id): id is string => !!id)
    const frame = requestAnimationFrame(() => scaleFocus(getViewport().zoom))
    return () => cancelAnimationFrame(frame)
  }, [rfNodes, selectedId, partnerId, getViewport])
  const [handlers] = useState(() => ({
    onNodesChange: (changes: NodeChangeset) => setRfNodes((ns) => changes.applyTo(ns)),
    onEdgesChange: (changes: EdgeChangeset) => setRfEdges((es) => changes.applyTo(es)),
    onNodeClick: (_: unknown, node: Node) => latest.current.clickNode(node.id),
    onEdgeClick: (_: unknown, edge: Edge) => {
      if (!edge.id.startsWith('prerequisite:')) { latest.current.props.onSelectEdge(edge.id) }
    },
    onNodeDoubleClick: (_: unknown, node: Node) => latest.current.props.onOpenNode(node.id),
    onPaneClick: () => {
      setConnectFrom(null)
      latest.current.props.onSelect(null)
    },
    onNodeDragStop: (_: unknown, node: Node) => latest.current.props.onMoveNode(node.id, node.position.x, node.position.y),
    onMoveEnd: (_: unknown, viewport: { x: number; y: number; zoom: number }) => {
      if (latest.current.hasNodes) {
        saveGraphViewport(latest.current.currentVpKey, viewport)
      }
    },
    onConnect: (c: Connection) => latest.current.props.onConnect(c.source, c.target),
    onBeforeDelete: async ({ nodes: doomed }: { nodes: Array<Node> }) =>
      doomed.length === 0 || confirmNodeDelete(doomed.map((n) => String(n.data.term))),
    onNodesDelete: (ns: Array<Node>) => latest.current.props.onDeleteNodes(ns.map((n) => n.id)),
    onEdgesDelete: (es: Array<Edge>) => latest.current.props.onDeleteEdges(es.map((e) => e.id)),
    onMove: (_: unknown, viewport: { zoom: number }) => scaleFocus(viewport.zoom),
  }))

  const flow = (
    <ReactFlow
      nodes={rfNodes}
      edges={rfEdges}
      onNodesChange={handlers.onNodesChange}
      onEdgesChange={handlers.onEdgesChange}
      onNodeClick={handlers.onNodeClick}
      onEdgeClick={handlers.onEdgeClick}
      onNodeDoubleClick={handlers.onNodeDoubleClick}
      zoomOnDoubleClick={false}
      onPaneClick={handlers.onPaneClick}
      nodesDraggable={!phone && view === 'edges'}
      nodesConnectable={!phone && view === 'edges'}
      onNodeDragStop={handlers.onNodeDragStop}
      onMoveEnd={handlers.onMoveEnd}
      onConnect={handlers.onConnect}
      deleteKeyCode={view === 'edges' ? DELETE_KEYS : null}
      onBeforeDelete={handlers.onBeforeDelete}
      onNodesDelete={handlers.onNodesDelete}
      onEdgesDelete={handlers.onEdgesDelete}
      edgeTypes={edgeTypes}
      fitView={!initialViewport}
      fitViewOptions={{ padding: FIT_VIEW_PADDING }}
      // React Flow 13 follows the system color scheme, raises selected edges, and treats
      // a pane drag under 1px as a click by default. These keep the React Flow 12 behavior:
      // the app has no dark mode and orders edges itself (the edge effect below).
      forceColorMode="light"
      elevateEdgesOnSelect={false}
      paneDragThreshold={0}
      minZoom={phone ? PHONE_MIN_ZOOM : MIN_ZOOM}
      ref={flowRef}
      onMove={handlers.onMove}
      data-focus={view === 'edges' && selectedId ? 'node' : undefined}
      data-phone={phone ? '' : undefined}
      proOptions={{ hideAttribution: true }}
    >
      <Background />
      <Controls showInteractive={false} />
      <Panel position="top-left">
        {phone ? (
          <div className="flex gap-1 rounded-md border bg-background p-1 shadow-sm">
            <Button
              size="icon-sm"
              variant={addRowOpen ? 'secondary' : 'outline'}
              aria-label="Add a concept"
              aria-expanded={addRowOpen}
              onClick={() => setAddRowOpen((open) => !open)}
            >
              <PlusIcon />
            </Button>
            {tidyButton}
          </div>
        ) : (
          <form className="flex gap-2 rounded-md border bg-background p-1 shadow-sm" onSubmit={addTerm}>
            <Input
              className="h-8 w-48"
              value={term}
              onChange={(e) => setTerm(e.target.value)}
              placeholder="New concept"
            />
            <Button size="sm" type="submit">
              Add
            </Button>
            {tidyButton}
          </form>
        )}
      </Panel>
      {!phone && <Panel position="bottom-right">
        <div className="flex flex-wrap gap-2 rounded-md border bg-background px-2 py-1 text-[11px] shadow-sm">
          {Object.entries(STATUS).map(([k, s]) => (
            <span key={k} className="flex items-center gap-1" title={s.hint}>
              <span className={cn('inline-block size-2.5 rounded-sm border', s.swatch)} />
              {s.label}
            </span>
          ))}
        </div>
      </Panel>}
      <Panel position="top-right">
        <div role="tablist" className="flex gap-0.5 rounded-md border bg-background p-0.5 text-sm shadow-sm">
          {(
            [
              ['edges', 'My edges', 'Your edges, where you placed the nodes'],
              [
                'prerequisites',
                'Prerequisites',
                'Prerequisites above what builds on them; dashed lines are learned together',
              ],
            ] as const
          ).map(([key, label, hint]) => (
            <button
              type="button"
              key={key}
              role="tab"
              aria-selected={view === key}
              title={hint}
              onClick={() => {
                setConnectFrom(null)
                props.onViewChange(key)
              }}
              className={cn(
                'rounded px-2.5 py-1 text-muted-foreground hover:text-foreground',
                view === key && 'bg-muted font-medium text-foreground',
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </Panel>
    </ReactFlow>
  )
  if (!phone) { return flow }

  const termOf = (id: string) => nodes.find((n) => n.id === id)?.term ?? '?'
  const selectedNode = selectedId ? nodes.find((n) => n.id === selectedId) : undefined
  const bar = connectFrom ? (
    <>
      <span className="min-w-0 flex-1 text-sm">Tap the node “{termOf(connectFrom)}” points at</span>
      <Button size="sm" variant="outline" onClick={() => setConnectFrom(null)}>
        Cancel
      </Button>
    </>
  ) : selectedEdge ? (
    <>
      <span className="min-w-0 flex-1 truncate text-sm font-medium">
        {termOf(selectedEdge.sourceId)} → {termOf(selectedEdge.targetId)}
      </span>
      <Button size="sm" onClick={phone.onShowPanel}>
        Define
      </Button>
    </>
  ) : selectedNode ? (
    <>
      <span className="min-w-0 flex-1 truncate text-sm">
        <span className="font-medium">{selectedNode.term}</span>
        <span className="text-muted-foreground"> · {STATUS[status[selectedNode.id] ?? 'unexplained'].label}</span>
      </span>
      <Button size="sm" variant="outline" onClick={() => props.onOpenNode(selectedNode.id)}>
        Read
      </Button>
      <Button size="sm" variant="outline" onClick={phone.onShowPanel}>
        Notes
      </Button>
      {view === 'edges' && (
        <Button size="sm" variant="outline" onClick={() => setConnectFrom(selectedNode.id)}>
          Connect
        </Button>
      )}
    </>
  ) : null

  return (
    <div className="flex h-full flex-col">
      {addRowOpen && (
        <form className="flex gap-2 border-b p-2" onSubmit={addTerm}>
          <Input
            autoFocus
            className="h-9 min-w-0 flex-1"
            value={term}
            onChange={(e) => setTerm(e.target.value)}
            placeholder="New concept"
          />
          <Button type="submit">Add</Button>
        </form>
      )}
      <div className="min-h-0 flex-1">{flow}</div>
      {bar && (
        <div role="toolbar" aria-label="Selection" className="flex items-center gap-1.5 border-t bg-background px-3 py-2">
          {bar}
        </div>
      )}
    </div>
  )
}

// Node colors by NodeStatus. Understood uses the same green as a Correct verdict.
const STATUS: Record<NodeStatus, { label: string; hint: string; node: string; swatch: string }> = {
  unexplained: {
    label: 'No notes',
    hint: 'You haven’t written a note yet',
    node: '!border-dashed !border-muted-foreground/60 !text-muted-foreground',
    swatch: 'border-dashed border-muted-foreground/60',
  },
  explained: {
    label: 'Has notes',
    hint: 'You’ve written notes. Click “Check understanding” when you’re ready',
    node: '',
    swatch: 'border-foreground bg-background',
  },
  needs_work: {
    label: 'Gaps found',
    hint: 'Your last understanding check found uncovered parts. Fill them in or mark understood anyway',
    node: '!border-amber-500 !bg-amber-100 !text-amber-950 dark:!bg-amber-950 dark:!text-amber-100',
    swatch: 'border-amber-500 bg-amber-100',
  },
  understood: {
    label: 'Understood',
    hint: 'You marked this understood. Practice tests your understanding',
    node: '!border-green-600 !bg-green-100 !text-green-950 dark:!bg-green-950 dark:!text-green-100',
    swatch: 'border-green-600 bg-green-100',
  },
}

function truncate(s: string, n: number) {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s
}
