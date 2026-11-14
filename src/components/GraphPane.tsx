import {
  Background,
  Controls,
  MarkerType,
  Panel,
  ReactFlow,
  applyEdgeChanges,
  applyNodeChanges,
  useReactFlow,
  type Connection,
  type Edge,
  type EdgeChange,
  type Node,
  type NodeChange,
} from '@xyflow/react'
import { SparklesIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { GraphEdge, GraphNode, Mastery } from '@/api'
import { FloatingEdge } from '@/components/FloatingEdge'
import { StageBadge } from '@/components/Practice'
import { forceLayout } from '@/lib/forceLayout'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

interface Props {
  nodes: GraphNode[]
  edges: GraphEdge[]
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
  onDeleteNodes: (ids: string[]) => void
  onDeleteEdges: (ids: string[]) => void
}

const edgeTypes = { floating: FloatingEdge }

export function GraphPane(props: Props) {
  const { nodes, edges, mastery, selectedId, selectedEdgeId } = props
  const [rfNodes, setRfNodes] = useState<Node[]>([])
  const [rfEdges, setRfEdges] = useState<Edge[]>([])
  const [term, setTerm] = useState('')
  const { getNodes, fitView } = useReactFlow()

  function tidy() {
    const laid = forceLayout(
      getNodes().map((n) => ({
        id: n.id,
        x: n.position.x,
        y: n.position.y,
        width: n.measured?.width ?? 150,
        height: n.measured?.height ?? 40,
      })),
      edges.map((e) => ({ source: e.sourceId, target: e.targetId })),
    )
    props.onMoveNodes([...laid].map(([id, p]) => ({ id, ...p })))
    requestAnimationFrame(() => void fitView({ duration: 400, padding: 0.2 }))
  }

  useEffect(() => {
    setRfNodes(
      nodes.map((n) => ({
        id: n.id,
        position: { x: n.x, y: n.y },
        data: {
          term: n.term,
          label: mastery[n.id] ? (
            <div className="flex flex-col items-center gap-0.5">
              <span>{n.term}</span>
              <StageBadge mastery={mastery[n.id]} />
            </div>
          ) : (
            n.term
          ),
        },
        selected: n.id === selectedId,
      })),
    )
  }, [nodes, mastery, selectedId])

  // Undefined edges are dashed and grey; defined edges are solid and show the user's description.
  useEffect(() => {
    setRfEdges(
      edges.map((e) => {
        const defined = !!e.description
        const color = defined ? 'var(--foreground)' : 'var(--muted-foreground)'
        return {
          id: e.id,
          type: 'floating',
          source: e.sourceId,
          target: e.targetId,
          selected: e.id === selectedEdgeId,
          label: defined ? truncate(e.description!, 40) : undefined,
          labelStyle: { fontSize: 11 },
          labelBgPadding: [4, 2] as [number, number],
          markerEnd: { type: MarkerType.ArrowClosed, color },
          style: {
            stroke: color,
            strokeWidth: e.id === selectedEdgeId ? 2.5 : defined ? 1.5 : 1.25,
            strokeDasharray: defined ? undefined : '6 4',
          },
          interactionWidth: 16,
        }
      }),
    )
  }, [edges, selectedEdgeId])

  return (
    <ReactFlow
      nodes={rfNodes}
      edges={rfEdges}
      onNodesChange={(changes: NodeChange[]) => setRfNodes((ns) => applyNodeChanges(changes, ns))}
      onEdgesChange={(changes: EdgeChange[]) => setRfEdges((es) => applyEdgeChanges(changes, es))}
      onNodeClick={(_, node) => props.onSelect(node.id)}
      onEdgeClick={(_, edge) => props.onSelectEdge(edge.id)}
      onNodeDoubleClick={(_, node) => props.onOpenNode(node.id)}
      zoomOnDoubleClick={false}
      onPaneClick={() => props.onSelect(null)}
      onNodeDragStop={(_, node) => props.onMoveNode(node.id, node.position.x, node.position.y)}
      onConnect={(c: Connection) => props.onConnect(c.source, c.target)}
      deleteKeyCode={['Backspace', 'Delete']}
      onBeforeDelete={async ({ nodes: doomed }) => {
        if (doomed.length === 0) return true
        const names = doomed.map((n) => `"${String(n.data.term)}"`).join(', ')
        return window.confirm(`Delete ${names}? Its explanations and edges are deleted too.`)
      }}
      onNodesDelete={(ns) => props.onDeleteNodes(ns.map((n) => n.id))}
      onEdgesDelete={(es) => props.onDeleteEdges(es.map((e) => e.id))}
      edgeTypes={edgeTypes}
      fitView
      proOptions={{ hideAttribution: true }}
    >
      <Background />
      <Controls showInteractive={false} />
      <Panel position="top-left">
        <form
          className="flex gap-2 rounded-md border bg-background p-1 shadow-sm"
          onSubmit={(e) => {
            e.preventDefault()
            if (!term.trim()) return
            props.onAddNode(term)
            setTerm('')
          }}
        >
          <Input
            className="h-8 w-48"
            value={term}
            onChange={(e) => setTerm(e.target.value)}
            placeholder="New concept"
          />
          <Button size="sm" type="submit">
            Add
          </Button>
          <Button
            size="sm"
            variant="outline"
            type="button"
            onClick={tidy}
            disabled={nodes.length < 2}
            title="Spread nodes out: connected nodes pull together, the rest push apart"
          >
            <SparklesIcon /> Tidy
          </Button>
        </form>
      </Panel>
    </ReactFlow>
  )
}

function truncate(s: string, n: number) {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s
}
