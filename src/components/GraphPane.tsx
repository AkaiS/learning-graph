import {
  Background,
  Controls,
  MarkerType,
  Panel,
  ReactFlow,
  applyEdgeChanges,
  applyNodeChanges,
  type Connection,
  type Edge,
  type EdgeChange,
  type Node,
  type NodeChange,
} from '@xyflow/react'
import { useEffect, useState } from 'react'
import type { GraphEdge, GraphNode } from '@/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

interface Props {
  nodes: GraphNode[]
  edges: GraphEdge[]
  selectedId: string | null
  onSelect: (id: string | null) => void
  onOpenNode: (id: string) => void
  onAddNode: (term: string) => void
  onMoveNode: (id: string, x: number, y: number) => void
  onConnect: (sourceId: string, targetId: string) => void
  onDeleteNodes: (ids: string[]) => void
  onDeleteEdges: (ids: string[]) => void
}

export function GraphPane(props: Props) {
  const { nodes, edges, selectedId } = props
  const [rfNodes, setRfNodes] = useState<Node[]>([])
  const [rfEdges, setRfEdges] = useState<Edge[]>([])
  const [term, setTerm] = useState('')

  useEffect(() => {
    setRfNodes(
      nodes.map((n) => ({
        id: n.id,
        position: { x: n.x, y: n.y },
        data: { label: n.term },
        selected: n.id === selectedId,
      })),
    )
  }, [nodes, selectedId])

  useEffect(() => {
    setRfEdges((prev) => {
      const selected = new Set(prev.filter((e) => e.selected).map((e) => e.id))
      return edges.map((e) => ({
        id: e.id,
        source: e.sourceId,
        target: e.targetId,
        markerEnd: { type: MarkerType.ArrowClosed },
        selected: selected.has(e.id),
      }))
    })
  }, [edges])

  return (
    <ReactFlow
      nodes={rfNodes}
      edges={rfEdges}
      onNodesChange={(changes: NodeChange[]) => setRfNodes((ns) => applyNodeChanges(changes, ns))}
      onEdgesChange={(changes: EdgeChange[]) => setRfEdges((es) => applyEdgeChanges(changes, es))}
      onNodeClick={(_, node) => props.onSelect(node.id)}
      onNodeDoubleClick={(_, node) => props.onOpenNode(node.id)}
      zoomOnDoubleClick={false}
      onPaneClick={() => props.onSelect(null)}
      onNodeDragStop={(_, node) => props.onMoveNode(node.id, node.position.x, node.position.y)}
      onConnect={(c: Connection) => props.onConnect(c.source, c.target)}
      deleteKeyCode={['Backspace', 'Delete']}
      onBeforeDelete={async ({ nodes: doomed }) => {
        if (doomed.length === 0) return true
        const names = doomed.map((n) => `"${String(n.data.label)}"`).join(', ')
        return window.confirm(`Delete ${names}? Its explanations and edges are deleted too.`)
      }}
      onNodesDelete={(ns) => props.onDeleteNodes(ns.map((n) => n.id))}
      onEdgesDelete={(es) => props.onDeleteEdges(es.map((e) => e.id))}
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
        </form>
      </Panel>
    </ReactFlow>
  )
}
