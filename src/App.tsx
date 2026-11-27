import { ReactFlowProvider, useReactFlow } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '@/api'
import type { Domain, GraphEdge, GraphNode, Practice, PracticeItem, Prerequisite, SourceAnchor } from '@/api'
import { DomainMembership, DomainSwitcher, ManageDomains } from '@/components/Domains'
import { GraphPane } from '@/components/GraphPane'
import { EdgePanel } from '@/components/EdgePanel'
import { FeedbackButton } from '@/components/Feedback'
import type { PassageTarget } from '@/components/Judgment'
import { NodePanel } from '@/components/NodePanel'
import { PRACTICE_KINDS, PracticePanel, TODO_KINDS } from '@/components/Practice'
import { prerequisiteCount, PrerequisitesView } from '@/components/Prerequisites'
import { ReaderPane } from '@/components/ReaderPane'
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable'
import { errorMessage } from '../shared/errorMessage'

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

function freeSpotNear(center: { x: number; y: number }, nodes: Array<GraphNode>) {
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

const DOMAIN_KEY = 'learning-graph.domain'

function storedDomain(): string | null {
  try {
    return localStorage.getItem(DOMAIN_KEY)
  } catch {
    return null
  }
}

// "nodeId:articleTitle" for every node with an article.
function articleKeys(ns: Array<GraphNode>) {
  return new Set(ns.flatMap((n) => (n.articleTitle ? [`${n.id}:${n.articleTitle}`] : [])))
}

function Workspace() {
  const [nodes, setNodes] = useState<Array<GraphNode>>([])
  const [edges, setEdges] = useState<Array<GraphEdge>>([])
  const [domains, setDomains] = useState<Array<Domain>>([])
  // The domain the graph, To do and Practice show; null shows every node.
  // A stored id whose domain is gone counts as null.
  const [activeDomainId, setActiveDomainId] = useState<string | null>(storedDomain)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null)
  const [pendingAnchor, setPendingAnchor] = useState<SourceAnchor | null>(null)
  const [openRequest, setOpenRequest] = useState<{
    title: string
    nonce: number
    highlight?: PassageTarget
  } | null>(null)
  const [readerTitle, setReaderTitle] = useState<string | null>(null)
  const [practice, setPractice] = useState<Practice | null>(null)
  const [bottomTab, setBottomTab] = useState<'selection' | 'practice' | 'todo'>('selection')
  // GraphPane's view, kept here only so a feedback issue can record it.
  const [graphView, setGraphView] = useState<'edges' | 'prerequisites'>('edges')
  // A challenge is waiting for an answer: the reader is covered so the answer comes from memory.
  const [challengeOpen, setChallengeOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [prerequisites, setPrerequisites] = useState<Array<Prerequisite>>([])
  // Asks the graph to center this node. nonce makes a repeat request for the same node count.
  const [centerRequest, setCenterRequest] = useState<{ id: string; nonce: number } | null>(null)
  const [prerequisiteBusy, setPrerequisiteBusy] = useState(false)
  const [prerequisiteError, setPrerequisiteError] = useState<string | null>(null)
  const graphRef = useRef<HTMLDivElement>(null)
  const { screenToFlowPosition } = useReactFlow()

  const run = useCallback(async <T,>(fn: () => Promise<T>) => {
    try {
      await fn()
      setError(null)
    } catch (error_) {
      setError(errorMessage(error_))
    }
  }, [])

  const chooseDomain = (id: string | null) => {
    setActiveDomainId(id)
    try {
      if (id) { localStorage.setItem(DOMAIN_KEY, id) }
      else { localStorage.removeItem(DOMAIN_KEY) }
    } catch {
      // The choice just isn't remembered.
    }
  }

  const refreshPractice = useCallback(() => {
    api.getPractice().then(setPractice, (error_: unknown) => setError(errorMessage(error_)))
    // A failed challenge clears the node's understanding claim on the server.
    api.getGraph().then(
      (g) => {
        const claims = new Map(g.nodes.map((n) => [n.id, n.understandingClaimedAt]))
        setNodes((ns) => ns.map((n) => ({ ...n, understandingClaimedAt: claims.get(n.id) ?? null })))
      },
      (error_: unknown) => setError(errorMessage(error_)),
    )
  }, [])

  // Selecting a node clears the selected edge. Selecting an edge keeps the selected
  // node when the edge is one of that node's edges, so the user can step through the
  // node's edges one by one; any other edge clears the selected node. The bottom
  // panel shows the selected edge when there is one, otherwise the selected node.
  const selectNode = useCallback((id: string | null) => {
    setSelectedId(id)
    setSelectedEdgeId(null)
    if (id) { setBottomTab('selection') }
  }, [])
  const selectEdge = useCallback(
    (id: string | null) => {
      const edge = id ? edges.find((e) => e.id === id) : null
      setSelectedEdgeId(id)
      setSelectedId((node) => (edge && (edge.sourceId === node || edge.targetId === node) ? node : null))
      if (id) { setBottomTab('selection') }
    },
    [edges],
  )

  // Judges up to 20 node pairs, so it can run for minutes. Kept here, not in NodePanel,
  // so the result lands even if the panel is closed meanwhile. Calls can overlap
  // (the server merges them), so busy counts the calls in flight.
  const prerequisiteCalls = useRef(0)
  const suggestPrerequisites = useCallback(async () => {
    prerequisiteCalls.current++
    setPrerequisiteBusy(true)
    setPrerequisiteError(null)
    try {
      setPrerequisites((await api.suggestPrerequisites()).rows)
    } catch (error_) {
      setPrerequisiteError(errorMessage(error_))
    } finally {
      if (--prerequisiteCalls.current === 0) { setPrerequisiteBusy(false) }
    }
  }, [])

  // "nodeId:articleTitle" for every node with an article, as of the last check.
  // Null until the graph loads, so loading the page alone does not start a run.
  const knownArticles = useRef<Set<string> | null>(null)

  // Ask the server for edges between nodes whose articles link to each other.
  // Every change to a node's article ends with this call (the server also links
  // nodes that have none), so it is where Find prerequisites starts on its own:
  // whenever a node has an article it did not have at the last check.
  const suggestEdges = useCallback(async () => {
    const result = await api.suggestEdges()
    setNodes(result.nodes)
    if (result.edges.length) { setEdges((es) => [...es, ...result.edges]) }
    const keys = articleKeys(result.nodes)
    const known = knownArticles.current
    knownArticles.current = keys
    if (known && [...keys].some((k) => !known.has(k))) { void suggestPrerequisites() }
  }, [suggestPrerequisites])

  useEffect(() => {
    void run(async () => {
      const g = await api.getGraph()
      setNodes(g.nodes)
      setEdges(g.edges)
      setDomains(g.domains)
      setActiveDomainId((id) => (g.domains.some((d) => d.id === id) ? id : (g.domains[0]?.id ?? null)))
      knownArticles.current = articleKeys(g.nodes)
      await suggestEdges()
      refreshPractice()
      setPrerequisites(await api.listPrerequisites())
    })
  }, [run, suggestEdges, refreshPractice])

  // New nodes go at the free spot closest to the center of the visible graph.
  function addNode(term: string, select: boolean, articleTitle: string | null = null) {
    void run(async () => {
      const rect = graphRef.current?.getBoundingClientRect()
      const center = rect
        ? screenToFlowPosition({
            x: rect.left + rect.width / 2,
            y: rect.top + rect.height / 2,
          })
        : { x: 0, y: 0 }
      const { x, y } = freeSpotNear(center, nodes)
      const node = await api.createNode(term.trim(), x, y, articleTitle, domain?.id ?? null)
      setNodes((ns) => [...ns, node])
      setCenterRequest({ id: node.id, nonce: Date.now() })
      if (domain) {
        setDomains((ds) => ds.map((d) => (d.id === domain.id ? { ...d, memberIds: [...d.memberIds, node.id] } : d)))
      }
      if (select) { selectNode(node.id) }
      await suggestEdges()
    })
  }

  const openArticle = (title: string) => setOpenRequest({ title, nonce: Date.now() })
  const openPassage = (target: PassageTarget) =>
    setOpenRequest({ title: target.articleTitle, nonce: Date.now(), highlight: target })

  function linkArticle(id: string, articleTitle: string | null) {
    return run(async () => {
      const updated = await api.updateNode(id, { articleTitle })
      setNodes((ns) => ns.map((n) => (n.id === id ? updated : n)))
      await suggestEdges()
    })
  }

  // Open the node's Wikipedia article. A node with no linked article is linked
  // to the top search result for its name first.
  function openNodeArticle(id: string) {
    const node = nodes.find((n) => n.id === id)
    if (!node) { return }
    selectNode(id)
    if (node.articleTitle) { return openArticle(node.articleTitle) }
    void run(async () => {
      const [top] = await api.searchTitles(node.term)
      if (!top) { throw new Error(`No Wikipedia article found for "${node.term}"`) }
      const updated = await api.updateNode(id, { articleTitle: top.title })
      setNodes((ns) => ns.map((n) => (n.id === id ? updated : n)))
      openArticle(top.title)
      await suggestEdges()
    })
  }

  // A click on a graph node selects it and opens its article in the reader. The reader
  // stays put when the node has no article yet (a double-click looks one up) and while
  // an attached passage waits to be saved, so the passage stays on screen.
  function clickNode(id: string | null) {
    selectNode(id)
    const node = id ? nodes.find((n) => n.id === id) : null
    if (node?.articleTitle && !pendingAnchor && node.articleTitle !== readerTitle) { openArticle(node.articleTitle) }
  }

  async function patchEdge(id: string, patch: { description?: string | null; reverse?: boolean }) {
    try {
      const updated = await api.updateEdge(id, patch)
      setEdges((es) => es.map((e) => (e.id === id ? updated : e)))
      setError(null)
      return updated
    } catch (error_) {
      setError(errorMessage(error_))
      return null
    }
  }

  function deleteEdges(ids: Array<string>) {
    void run(async () => {
      await Promise.all(ids.map((id) => api.deleteEdge(id)))
      setEdges((es) => es.filter((e) => !ids.includes(e.id)))
      if (selectedEdgeId && ids.includes(selectedEdgeId)) { setSelectedEdgeId(null) }
    })
  }

  const domain = domains.find((d) => d.id === activeDomainId) ?? null
  const members = domain ? new Set(domain.memberIds) : null
  const shownNodes = members ? nodes.filter((n) => members.has(n.id)) : nodes
  const shownEdges = members ? edges.filter((e) => members.has(e.sourceId) && members.has(e.targetId)) : edges
  const edgeById = new Map(edges.map((e) => [e.id, e]))
  const inDomain = (i: PracticeItem) => {
    if (!members) { return true }
    if (i.targetKind === 'node') { return members.has(i.targetId) }
    const e = edgeById.get(i.targetId)
    return !!e && members.has(e.sourceId) && members.has(e.targetId)
  }
  const shownPractice = practice && members ? { ...practice, items: practice.items.filter(inDomain) } : practice

  // Selects the node and centers it in the graph. When the domain shown leaves it
  // out, switches to the first domain it belongs to, or to All nodes if it has none.
  function showNode(id: string) {
    if (domain && !domain.memberIds.includes(id)) {
      chooseDomain(domains.find((d) => d.memberIds.includes(id))?.id ?? null)
    }
    selectNode(id)
    setCenterRequest({ id, nonce: Date.now() })
  }

  function makeDomain(centerId: string) {
    void run(async () => {
      const created = await api.createDomain(centerId)
      setDomains((ds) => [...ds, created])
      chooseDomain(created.id)
    })
  }

  // Removes the domain only; its nodes and edges stay. The graph then shows the
  // first remaining domain, or All nodes when none is left.
  function removeDomain(d: Domain) {
    if (!window.confirm(`Remove the domain “${d.name}”? Its nodes stay in the graph.`)) { return }
    void run(async () => {
      await api.deleteDomain(d.id)
      const rest = domains.filter((x) => x.id !== d.id)
      setDomains(rest)
      if (activeDomainId === d.id) { chooseDomain(rest[0]?.id ?? null) }
    })
  }

  function toggleMember(domainId: string, nodeId: string, member: boolean) {
    void run(async () =>
      setDomains(await (member ? api.addDomainMember(domainId, nodeId) : api.removeDomainMember(domainId, nodeId))),
    )
  }

  const selected = nodes.find((n) => n.id === selectedId) ?? null
  const selectedEdge = edges.find((e) => e.id === selectedEdgeId) ?? null
  const edgeSource = selectedEdge && nodes.find((n) => n.id === selectedEdge.sourceId)
  const edgeTarget = selectedEdge && nodes.find((n) => n.id === selectedEdge.targetId)

  return (
    <div className="flex h-screen flex-col bg-background text-foreground">
      <header className="flex items-center justify-between border-b px-3 py-1.5">
        <div className="flex items-center gap-4">
          <span className="text-sm font-semibold">Learning Graph</span>
          <div className="flex items-center gap-1">
            {domains.length > 0 && (
              <DomainSwitcher
                domains={domains}
                activeId={domain?.id ?? null}
                nodeCount={nodes.length}
                onChange={chooseDomain}
              />
            )}
            <ManageDomains
              domains={domains}
              activeId={domain?.id ?? null}
              selected={selected}
              onShow={chooseDomain}
              onMakeDomain={makeDomain}
              onRemove={removeDomain}
            />
          </div>
        </div>
        <div className="flex items-center gap-3">
          {error && <span className="text-xs text-destructive">{error}</span>}
          <FeedbackButton
            getContext={() => ({
              nodeId: selected?.id ?? null,
              nodeTerm: selected?.term ?? null,
              edgeId: selectedEdge?.id ?? null,
              edgeLabel: selectedEdge ? `${edgeSource?.term ?? '?'} → ${edgeTarget?.term ?? '?'}` : null,
              readerTitle,
              domainId: domain?.id ?? null,
              domainName: domain?.name ?? null,
              graphView,
              bottomTab,
            })}
          />
        </div>
      </header>
      <ResizablePanelGroup orientation="horizontal" className="flex-1">
        <ResizablePanel defaultSize="55" minSize="25" className="relative">
          {challengeOpen && (
            <div className="absolute inset-0 z-20 flex items-center justify-center bg-background/90 backdrop-blur-md">
              <p className="text-sm text-muted-foreground">The reader is hidden while you answer a challenge.</p>
            </div>
          )}
          <ReaderPane
            openRequest={openRequest}
            nodes={nodes}
            onAddNode={addNode}
            onSelectNode={showNode}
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
                  nodes={shownNodes}
                  domain={domain}
                  centerRequest={centerRequest}
                  mastery={practice?.mastery ?? {}}
                  edges={shownEdges}
                  prerequisites={prerequisites}
                  status={practice?.nodeStatus ?? {}}
                  selectedId={selectedId}
                  selectedEdgeId={selectedEdgeId}
                  onSelect={clickNode}
                  onSelectEdge={selectEdge}
                  onOpenNode={openNodeArticle}
                  onAddNode={(term) => addNode(term, true)}
                  onMoveNode={(id, x, y) => {
                    setNodes((ns) => ns.map((n) => (n.id === id ? { ...n, x, y } : n)))
                    void run(() => api.updateNode(id, { x, y }))
                  }}
                  onMoveNodes={(positions) => {
                    const byId = new Map(positions.map((p) => [p.id, p]))
                    setNodes((ns) => ns.map((n) => {
                      const p = byId.get(n.id)
                      return p ? { ...n, ...p, id: n.id } : n
                    }))
                    void run(() => Promise.all(positions.map((p) => api.updateNode(p.id, { x: p.x, y: p.y }))))
                  }}
                  onConnect={(sourceId, targetId) =>
                    void run(async () => {
                      const edge = await api.createEdge(sourceId, targetId)
                      setEdges((es) => [...es, edge])
                      selectEdge(edge.id)
                    })
                  }
                  onDeleteNodes={(ids) =>
                    void run(async () => {
                      await Promise.all(ids.map((id) => api.deleteNode(id)))
                      setNodes((ns) => ns.filter((n) => !ids.includes(n.id)))
                      setEdges((es) => es.filter((e) => !ids.includes(e.sourceId) && !ids.includes(e.targetId)))
                      if (selectedId && ids.includes(selectedId)) { setSelectedId(null) }
                      setPrerequisites(await api.listPrerequisites())
                      setDomains((await api.getGraph()).domains)
                    })
                  }
                  onDeleteEdges={deleteEdges}
                  onViewChange={setGraphView}
                />
              </div>
            </ResizablePanel>
            <ResizableHandle withHandle />
            <ResizablePanel defaultSize="45" minSize="20">
              <div className="flex h-full flex-col">
                <div className="flex gap-1 border-b px-2 pt-1 text-xs">
                  {(['selection', 'todo', 'practice'] as const).map((tab) => (
                    <button
                      type="button"
                      key={tab}
                      className={
                        bottomTab === tab
                          ? 'border-b-2 border-foreground px-2 py-1 font-medium'
                          : 'px-2 py-1 text-muted-foreground hover:text-foreground'
                      }
                      onClick={() => {
                        setBottomTab(tab)
                        if (tab !== 'selection') { refreshPractice() }
                      }}
                    >
                      {tab === 'selection'
                        ? 'Selection'
                        : `${tab === 'todo' ? 'To do' : 'Practice'}${
                            shownPractice
                              ? ` (${shownPractice.items.filter((i) => (tab === 'todo' ? TODO_KINDS : PRACTICE_KINDS).includes(i.kind)).length})`
                              : ''
                          }`}
                    </button>
                  ))}
                </div>
                <div className="min-h-0 flex-1">
                  {bottomTab !== 'selection' ? (
                    <PracticePanel
                      key={bottomTab}
                      practice={shownPractice}
                      kinds={bottomTab === 'todo' ? TODO_KINDS : PRACTICE_KINDS}
                      onRefresh={refreshPractice}
                      onSelectNode={selectNode}
                      onSelectEdge={selectEdge}
                      onOpenPassage={openPassage}
                      onChallengeOpen={setChallengeOpen}
                    />
                  ) : selectedEdge && edgeSource && edgeTarget ? (
                    <EdgePanel
                      edge={selectedEdge}
                      source={edgeSource}
                      target={edgeTarget}
                      onDefine={(description) => patchEdge(selectedEdge.id, { description })}
                      onReverse={() => void patchEdge(selectedEdge.id, { reverse: true })}
                      onDelete={() => deleteEdges([selectedEdge.id])}
                      onOpenPassage={openPassage}
                      onJudged={(judgment) =>
                        setEdges((es) => es.map((e) => (e.id === selectedEdge.id ? { ...e, judgment } : e)))
                      }
                      onSelectNode={selectNode}
                    />
                  ) : (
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
                      onExplanationsChanged={refreshPractice}
                      onGapChecked={(id, gapCheck) => {
                        setNodes((ns) => ns.map((n) => (n.id === id ? { ...n, lastGapCheck: gapCheck } : n)))
                        refreshPractice()
                      }}
                      onClaim={(id, claimed) =>
                        void run(async () => {
                          const updated = await (claimed ? api.claimUnderstanding(id) : api.withdrawClaim(id))
                          setNodes((ns) => ns.map((n) => (n.id === id ? updated : n)))
                          refreshPractice()
                        })
                      }
                      activeDomainId={domain?.id ?? null}
                      readerTitle={readerTitle}
                      onOpenArticle={openArticle}
                      onOpenPassage={openPassage}
                      onOpenNodeArticle={openNodeArticle}
                      onLinkArticle={(id, title) => void linkArticle(id, title)}
                      domainRow={
                        selected && (
                          <DomainMembership
                            node={selected}
                            domains={domains}
                            onToggle={(domainId, member) => toggleMember(domainId, selected.id, member)}
                          />
                        )
                      }
                      extraTabs={(['prerequisites', 'leadsTo'] as const).map((tab) => ({
                        key: tab,
                        label: tab === 'leadsTo' ? 'Leads to' : 'Prerequisites',
                        count: selected ? prerequisiteCount(prerequisites, selected.id, tab) : 0,
                        view: (
                          <PrerequisitesView
                            tab={tab}
                            nodeId={selected?.id ?? ''}
                            rows={prerequisites}
                            busy={prerequisiteBusy}
                            error={prerequisiteError}
                            onSuggest={() => void suggestPrerequisites()}
                            onLabel={(id, action) =>
                              void run(async () => setPrerequisites(await api.labelPrerequisite(id, action)))
                            }
                            onSelectNode={selectNode}
                            onOpenPassage={openPassage}
                          />
                        ),
                      }))}
                    />
                  )}
                </div>
              </div>
            </ResizablePanel>
          </ResizablePanelGroup>
        </ResizablePanel>
      </ResizablePanelGroup>
    </div>
  )
}
