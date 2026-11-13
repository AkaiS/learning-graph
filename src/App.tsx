import { ReactFlowProvider, useReactFlow } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, type GraphEdge, type GraphNode, type SourceAnchor } from '@/api'
import { GraphPane } from '@/components/GraphPane'
import { NodePanel } from '@/components/NodePanel'
import { ReaderPane } from '@/components/ReaderPane'
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable'

export default function App() {
  return (
    <ReactFlowProvider>
      <Workspace />
    </ReactFlowProvider>
  )
}

// Default React Flow nodes are 150x40; leave a gap around each.
const NODE_W = 190
const NODE_H = 70

function freeSpotNear(center: { x: number; y: number }, nodes: GraphNode[]) {
  const origin = { x: center.x - 75, y: center.y - 20 }
  const free = (x: number, y: number) =>
    nodes.every((n) => Math.abs(n.x - x) >= NODE_W || Math.abs(n.y - y) >= NODE_H)
  for (let ring = 0; ring < 20; ring++) {
    for (let dx = -ring; dx <= ring; dx++) {
      for (let dy = -ring; dy <= ring; dy++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue
        const x = origin.x + dx * NODE_W
        const y = origin.y + dy * NODE_H
        if (free(x, y)) return { x, y }
      }
    }
  }
  return origin
}

function Workspace() {
  const [nodes, setNodes] = useState<GraphNode[]>([])
  const [edges, setEdges] = useState<GraphEdge[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [pendingAnchor, setPendingAnchor] = useState<SourceAnchor | null>(null)
  const [openRequest, setOpenRequest] = useState<{ title: string; nonce: number } | null>(null)
  const [readerTitle, setReaderTitle] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const graphRef = useRef<HTMLDivElement>(null)
  const { screenToFlowPosition } = useReactFlow()

  const run = useCallback(async (fn: () => Promise<unknown>) => {
    try {
      await fn()
      setError(null)
    } catch (err) {
      setError((err as Error).message)
    }
  }, [])

  useEffect(() => {
    void run(async () => {
      const g = await api.getGraph()
      setNodes(g.nodes)
      setEdges(g.edges)
    })
  }, [run])

  // New nodes go at the free spot closest to the center of the visible graph.
  function addNode(term: string, select: boolean, articleTitle: string | null = null) {
    void run(async () => {
      const rect = graphRef.current?.getBoundingClientRect()
      const center = rect
        ? screenToFlowPosition({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 })
        : { x: 0, y: 0 }
      const { x, y } = freeSpotNear(center, nodes)
      const node = await api.createNode(term.trim(), x, y, articleTitle)
      setNodes((ns) => [...ns, node])
      if (select) setSelectedId(node.id)
    })
  }

  const openArticle = (title: string) => setOpenRequest({ title, nonce: Date.now() })

  function linkArticle(id: string, articleTitle: string | null) {
    return run(async () => {
      const updated = await api.updateNode(id, { articleTitle })
      setNodes((ns) => ns.map((n) => (n.id === id ? updated : n)))
    })
  }

  // Open the node's Wikipedia article. A node with no linked article is linked
  // to the top search result for its name first.
  function openNodeArticle(id: string) {
    const node = nodes.find((n) => n.id === id)
    if (!node) return
    setSelectedId(id)
    if (node.articleTitle) return openArticle(node.articleTitle)
    void run(async () => {
      const [top] = await api.searchTitles(node.term)
      if (!top) throw new Error(`No Wikipedia article found for "${node.term}"`)
      const updated = await api.updateNode(id, { articleTitle: top.title })
      setNodes((ns) => ns.map((n) => (n.id === id ? updated : n)))
      openArticle(top.title)
    })
  }

  const selected = nodes.find((n) => n.id === selectedId) ?? null

  return (
    <div className="flex h-screen flex-col bg-background text-foreground">
      <header className="flex items-center justify-between border-b px-3 py-1.5">
        <span className="text-sm font-semibold">Learning Graph</span>
        {error && <span className="text-xs text-destructive">{error}</span>}
      </header>
      <ResizablePanelGroup orientation="horizontal" className="flex-1">
        <ResizablePanel defaultSize="55" minSize="25">
          <ReaderPane
            openRequest={openRequest}
            nodes={nodes}
            onAddNode={addNode}
            onSelectNode={setSelectedId}
            onAttach={setPendingAnchor}
            onArticleChange={setReaderTitle}
          />
        </ResizablePanel>
        <ResizableHandle withHandle />
        <ResizablePanel defaultSize="45" minSize="25">
          <ResizablePanelGroup orientation="vertical">
            <ResizablePanel defaultSize="55" minSize="20">
              <div ref={graphRef} className="h-full">
                <GraphPane
                  nodes={nodes}
                  edges={edges}
                  selectedId={selectedId}
                  onSelect={setSelectedId}
                  onOpenNode={openNodeArticle}
                  onAddNode={(term) => addNode(term, true)}
                  onMoveNode={(id, x, y) => {
                    setNodes((ns) => ns.map((n) => (n.id === id ? { ...n, x, y } : n)))
                    void run(() => api.updateNode(id, { x, y }))
                  }}
                  onConnect={(sourceId, targetId) =>
                    void run(async () => {
                      const edge = await api.createEdge(sourceId, targetId)
                      setEdges((es) => [...es, edge])
                    })
                  }
                  onDeleteNodes={(ids) =>
                    void run(async () => {
                      await Promise.all(ids.map((id) => api.deleteNode(id)))
                      setNodes((ns) => ns.filter((n) => !ids.includes(n.id)))
                      setEdges((es) => es.filter((e) => !ids.includes(e.sourceId) && !ids.includes(e.targetId)))
                      if (selectedId && ids.includes(selectedId)) setSelectedId(null)
                    })
                  }
                  onDeleteEdges={(ids) =>
                    void run(async () => {
                      await Promise.all(ids.map((id) => api.deleteEdge(id)))
                      setEdges((es) => es.filter((e) => !ids.includes(e.id)))
                    })
                  }
                />
              </div>
            </ResizablePanel>
            <ResizableHandle withHandle />
            <ResizablePanel defaultSize="45" minSize="20">
              <NodePanel
                node={selected}
                pendingAnchor={pendingAnchor}
                onClearAnchor={() => setPendingAnchor(null)}
                onRename={(id, term) =>
                  void run(async () => {
                    const updated = await api.updateNode(id, { term })
                    setNodes((ns) => ns.map((n) => (n.id === id ? updated : n)))
                  })
                }
                readerTitle={readerTitle}
                onOpenArticle={openArticle}
                onOpenNodeArticle={openNodeArticle}
                onLinkArticle={(id, title) => void linkArticle(id, title)}
              />
            </ResizablePanel>
          </ResizablePanelGroup>
        </ResizablePanel>
      </ResizablePanelGroup>
    </div>
  )
}
