import { ReactFlowProvider, useReactFlow } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Domain, GraphNode, PracticeItem } from '@/api'
import { DomainMembership, DomainSwitcher, ManageDomains } from '@/components/Domains'
import { GraphPane } from '@/components/GraphPane'
import { EdgePanel } from '@/components/EdgePanel'
import { FeedbackButton } from '@/components/Feedback'
import type { PassageTarget } from '@/components/Judgment'
import { NodePanel } from '@/components/NodePanel'
import { PRACTICE_KINDS, PracticePanel, TODO_KINDS } from '@/components/Practice'
import type { ChallengeTarget } from '@/components/Practice'
import { prerequisiteCount, PrerequisitesView } from '@/components/Prerequisites'
import { ReaderPane } from '@/components/ReaderPane'
import type { ReaderScrollTarget } from '@/components/ReaderPane'
import { DesktopLayout } from '@/components/layouts/DesktopLayout'
import { PhoneLayout } from '@/components/layouts/PhoneLayout'
import type { BottomTab } from '@/components/layouts/types'
import { useAppRouter } from '@/hooks/useAppRouter'
import { useGraphData } from '@/hooks/useGraphData'
import { usePhoneLayout } from '@/hooks/usePhoneLayout'
import { useVisualViewport } from '@/hooks/useVisualViewport'
import { loadQuickNoteOpen, loadStoredDomain, saveQuickNoteOpen, saveStoredDomain } from '@/lib/persistence'
import { mergeRoute } from '@/lib/router'
import type { ChallengeRef, HistoryMode, PhoneScreen } from '@/lib/router'
import { confirmNodeDelete } from '@/lib/utils'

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

function Workspace() {
  const phone = usePhoneLayout()
  const { route, navId, navKind, navSeq, navigate, stepHistory } = useAppRouter(phone)
  const screen: PhoneScreen = phone ? route.screen : 'reader'
  const { selectedId, selectedEdgeId, bottomTab, graphView, article: readerTitle, challenge: challengeRef } = route

  // The domain the graph, To do and Practice show; null shows every node.
  // A stored id whose domain is gone counts as null.
  const [activeDomainId, setActiveDomainId] = useState<string | null>(loadStoredDomain)
  const [scrollTarget, setScrollTarget] = useState<ReaderScrollTarget | null>(null)
  // A challenge is waiting for an answer: the reader is covered so the answer comes from memory.
  const [challengeOpen, setChallengeOpen] = useState(false)
  // Asks the graph to center this node. nonce makes a repeat request for the same node count.
  const [centerRequest, setCenterRequest] = useState<{ id: string; nonce: number } | null>(null)
  // Asks the graph to tidy once the switched-to domain's nodes are drawn.
  const [tidyRequest, setTidyRequest] = useState<number | null>(null)
  const [quickNoteOpen, setQuickNoteOpen] = useState(loadQuickNoteOpen)
  const pushedChallengeRef = useRef(false)
  const graphRef = useRef<HTMLDivElement>(null)
  const { screenToFlowPosition } = useReactFlow()
  const effectiveQuickNoteOpen = phone && screen === 'reader' && !challengeOpen && quickNoteOpen
  const visualViewport = useVisualViewport(effectiveQuickNoteOpen)

  useEffect(() => {
    saveQuickNoteOpen(quickNoteOpen)
  }, [quickNoteOpen])

  const prevScreen = useRef(screen)
  useEffect(() => {
    if (prevScreen.current === 'reader' && screen !== 'reader') {
      setQuickNoteOpen(false)
    }
    prevScreen.current = screen
  }, [screen])

  const fallBackToFirstDomain = useCallback((ds: Array<Domain>) => {
    setActiveDomainId((id) => (ds.some((d) => d.id === id) ? id : (ds[0]?.id ?? null)))
  }, [])
  const graph = useGraphData(fallBackToFirstDomain)
  const { loaded, nodes, edges, domains, practice, prerequisites, refreshPractice } = graph

  useEffect(() => {
    if (!loaded) { return }
    const missingNode = selectedId !== null && !nodes.some((n) => n.id === selectedId)
    const missingEdge = selectedEdgeId !== null && !edges.some((e) => e.id === selectedEdgeId)
    const missingChallenge =
      challengeRef !== null &&
      (challengeRef.targetKind === 'node'
        ? !nodes.some((n) => n.id === challengeRef.targetId)
        : !edges.some((e) => e.id === challengeRef.targetId))
    if (missingNode || missingEdge || missingChallenge) {
      navigate(
        {
          selectedId: missingNode ? null : selectedId,
          selectedEdgeId: missingEdge ? null : selectedEdgeId,
          challenge: missingChallenge ? null : challengeRef,
        },
        'replace',
      )
    }
  }, [loaded, nodes, edges, selectedId, selectedEdgeId, challengeRef, navigate])

  const chooseDomain = (id: string | null) => {
    setActiveDomainId(id)
    if (id) { setTidyRequest((prev) => (prev ?? 0) + 1) }
    saveStoredDomain(id)
  }

  // Selecting a node clears the selected edge. Selecting an edge keeps the selected
  // node when the edge is one of that node's edges, so the user can step through the
  // node's edges one by one; any other edge clears the selected node. The bottom
  // panel shows the selected edge when there is one, otherwise the selected node.
  const selectNode = useCallback(
    (id: string | null) => {
      navigate((prev) =>
        mergeRoute(prev, {
          selectedId: id,
          selectedEdgeId: null,
          bottomTab: id ? 'selection' : prev.bottomTab,
        }),
      )
    },
    [navigate],
  )
  const selectEdge = useCallback(
    (id: string | null) => {
      const edge = id ? edges.find((e) => e.id === id) : null
      navigate((prev) =>
        mergeRoute(prev, {
          selectedEdgeId: id,
          selectedId: edge && (edge.sourceId === prev.selectedId || edge.targetId === prev.selectedId) ? prev.selectedId : null,
          bottomTab: id ? 'selection' : prev.bottomTab,
        }),
      )
    },
    [edges, navigate],
  )

  // New nodes go at the free spot closest to the center of the visible graph.
  function addNode(term: string, select: boolean, articleTitle: string | null = null) {
    const rect = graphRef.current?.getBoundingClientRect()
    const center = rect
      ? screenToFlowPosition({
          x: rect.left + rect.width / 2,
          y: rect.top + rect.height / 2,
        })
      : { x: 0, y: 0 }
    return graph.addNode(term, freeSpotNear(center, nodes), articleTitle, domain?.id ?? null, (node) => {
      setCenterRequest({ id: node.id, nonce: Date.now() })
      if (select) { selectNode(node.id) }
    })
  }

  const navigateArticle = useCallback(
    (title: string, opts?: { fragment?: string; mode?: HistoryMode }) => {
      if (opts?.fragment) {
        setScrollTarget({ nonce: Date.now(), title, fragment: opts.fragment })
      }
      navigate({ article: title }, opts?.mode ?? 'auto')
    },
    [navigate],
  )

  const handleCanonicalArticle = useCallback(
    (title: string) => {
      navigate({ article: title }, 'replace')
    },
    [navigate],
  )

  const openPassage = (target: PassageTarget) => {
    setScrollTarget({ nonce: Date.now(), title: target.articleTitle, highlight: target })
    navigate({ article: target.articleTitle, screen: 'reader' })
  }

  // Open the node's Wikipedia article. A node with no linked article is linked
  // to the top search result for its name first.
  function openNodeArticle(id: string) {
    const node = nodes.find((n) => n.id === id)
    if (!node) { return }
    if (node.articleTitle) {
      navigate({
        selectedId: id,
        selectedEdgeId: null,
        bottomTab: 'selection',
        screen: 'reader',
        article: node.articleTitle,
      })
      return
    }
    navigate({
      selectedId: id,
      selectedEdgeId: null,
      bottomTab: 'selection',
      screen: 'reader',
    })
    graph.resolveNodeArticle(node, (title) => navigate({ article: title }, 'replace'))
  }

  function clickNode(id: string | null) {
    if (phone) {
      selectNode(id)
      return
    }
    const node = id ? nodes.find((n) => n.id === id) : null
    if (node?.articleTitle && node.articleTitle !== readerTitle) {
      navigate({
        selectedId: id,
        selectedEdgeId: null,
        bottomTab: 'selection',
        article: node.articleTitle,
      })
    } else {
      selectNode(id)
    }
  }

  function deleteNodes(ids: Array<string>) {
    graph.deleteNodes(ids, () => {
      if (selectedId && ids.includes(selectedId)) { navigate({ selectedId: null }, 'replace') }
    })
  }

  function confirmDeleteNode(id: string) {
    const node = nodes.find((n) => n.id === id)
    if (node && confirmNodeDelete([node.term])) { deleteNodes([id]) }
  }

  function deleteEdges(ids: Array<string>) {
    graph.deleteEdges(ids, () => {
      if (selectedEdgeId && ids.includes(selectedEdgeId)) { navigate({ selectedEdgeId: null }, 'replace') }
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
    navigate({
      selectedId: id,
      selectedEdgeId: null,
      bottomTab: 'selection',
      screen: 'graph',
    })
    setCenterRequest((prev) => ({ id, nonce: (prev?.nonce ?? 0) + 1 }))
  }

  function makeDomain(centerId: string) {
    graph.createDomain(centerId, (created) => chooseDomain(created.id))
  }

  // Removes the domain only; its nodes and edges stay. The graph then shows the
  // first remaining domain, or All nodes when none is left.
  function removeDomain(d: Domain) {
    if (!window.confirm(`Remove the domain “${d.name}”? Its nodes stay in the graph.`)) { return }
    graph.deleteDomain(d.id, (rest) => {
      if (activeDomainId === d.id) { chooseDomain(rest[0]?.id ?? null) }
    })
  }

  const selected = nodes.find((n) => n.id === selectedId) ?? null
  const selectedEdge = edges.find((e) => e.id === selectedEdgeId) ?? null
  const edgeSource = selectedEdge && nodes.find((n) => n.id === selectedEdge.sourceId)
  const edgeTarget = selectedEdge && nodes.find((n) => n.id === selectedEdge.targetId)

  const activeChallenge: ChallengeTarget | null = (() => {
    if (bottomTab !== 'practice' || !challengeRef) { return null }
    if (challengeRef.targetKind === 'node') {
      const node = nodes.find((n) => n.id === challengeRef.targetId)
      return node ? { ...challengeRef, title: node.term } : null
    }
    const edge = edges.find((e) => e.id === challengeRef.targetId)
    if (!edge) { return null }
    const src = nodes.find((n) => n.id === edge.sourceId)
    const tgt = nodes.find((n) => n.id === edge.targetId)
    if (!src || !tgt) { return null }
    return { ...challengeRef, title: `${src.term} → ${tgt.term}` }
  })()

  const openChallenge = useCallback(
    (ref: ChallengeRef) => {
      const res = navigate({ bottomTab: 'practice', challenge: ref })
      pushedChallengeRef.current = res.mode === 'push'
    },
    [navigate],
  )

  const closeChallenge = useCallback(() => {
    if (phone && pushedChallengeRef.current) {
      pushedChallengeRef.current = false
      stepHistory(-1)
      return
    }
    pushedChallengeRef.current = false
    navigate({ challenge: null }, 'replace')
  }, [phone, navigate, stepHistory])

  const handleChallengeGraded = useCallback(() => {
    pushedChallengeRef.current = false
    navigate({ challenge: null }, 'replace')
  }, [navigate])

  const tabCount = (kinds: ReadonlyArray<string>) =>
    shownPractice ? shownPractice.items.filter((i) => kinds.includes(i.kind)).length : null
  const tabCounts = { todo: tabCount(TODO_KINDS), practice: tabCount(PRACTICE_KINDS) }

  function selectBottomTab(tab: BottomTab) {
    navigate({ bottomTab: tab })
    if (tab !== 'selection') { refreshPractice() }
  }

  function navigatePhone(nextScreen: PhoneScreen, nextTab?: BottomTab) {
    if (nextScreen !== 'reader') { setQuickNoteOpen(false) }
    if (nextScreen === 'panel' && nextTab) {
      navigate({ screen: 'panel', bottomTab: nextTab })
      if (nextTab !== 'selection') { refreshPractice() }
      return
    }
    navigate({ screen: nextScreen })
  }

  function openNodePanelOnPhone(id: string) {
    setQuickNoteOpen(false)
    navigate({
      selectedId: id,
      selectedEdgeId: null,
      bottomTab: 'selection',
      screen: 'panel',
    })
  }

  const reader = (
    <div className="relative h-full">
      {challengeOpen && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-background/90 backdrop-blur-md">
          <p className="text-sm text-muted-foreground">The reader is hidden while you answer a challenge.</p>
        </div>
      )}
      <ReaderPane
        articleTitle={readerTitle}
        navId={navId}
        navKind={navKind}
        navSeq={navSeq}
        scrollTarget={scrollTarget}
        nodes={nodes}
        onAddNode={(term, select, articleTitle) => void addNode(term, select, articleTitle)}
        onSelectNode={showNode}
        onNavigateArticle={navigateArticle}
        onCanonicalArticle={handleCanonicalArticle}
        onStepBrowserHistory={stepHistory}
        phone={phone}
        mobile={
          phone
            ? {
                active: screen === 'reader' && !challengeOpen,
                composerOpen: effectiveQuickNoteOpen,
                onComposerOpenChange: setQuickNoteOpen,
                selectedNode: selected,
                activeDomainId: domain?.id ?? null,
                domains,
                onSelectDomain: chooseDomain,
                onNotesChanged: refreshPractice,
                onViewNodePanel: openNodePanelOnPhone,
                onCreateNodeForNote: (title) => addNode(title, false, title),
                graphError: graph.error,
              }
            : undefined
        }
      />
    </div>
  )

  const graphPane = (
    <div ref={graphRef} className="h-full">
      <GraphPane
        nodes={shownNodes}
        domain={domain}
        centerRequest={centerRequest}
        tidyRequest={tidyRequest}
        mastery={practice?.mastery ?? {}}
        edges={shownEdges}
        prerequisites={prerequisites}
        status={practice?.nodeStatus ?? {}}
        selectedId={selectedId}
        selectedEdgeId={selectedEdgeId}
        view={graphView}
        onViewChange={(view) => navigate({ graphView: view })}
        onSelect={clickNode}
        onSelectEdge={selectEdge}
        onOpenNode={openNodeArticle}
        onAddNode={(term) => { void addNode(term, true) }}
        onMoveNode={graph.moveNode}
        onMoveNodes={graph.moveNodes}
        onConnect={(sourceId, targetId) => graph.createEdge(sourceId, targetId, (edge) => selectEdge(edge.id))}
        onDeleteNodes={deleteNodes}
        onDeleteEdges={deleteEdges}
        phone={
          phone
            ? {
                onShowPanel: () => navigate({ screen: 'panel', bottomTab: 'selection' }),
              }
            : undefined
        }
      />
    </div>
  )

  const panel =
    bottomTab !== 'selection' ? (
      <PracticePanel
        key={bottomTab}
        practice={shownPractice}
        kinds={bottomTab === 'todo' ? TODO_KINDS : PRACTICE_KINDS}
        activeChallenge={activeChallenge}
        onOpenChallenge={openChallenge}
        onCloseChallenge={closeChallenge}
        onChallengeGraded={handleChallengeGraded}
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
        onDefine={(description) => graph.patchEdge(selectedEdge.id, { description })}
        onReverse={() => void graph.patchEdge(selectedEdge.id, { reverse: true })}
        onDelete={() => deleteEdges([selectedEdge.id])}
        onOpenPassage={openPassage}
        onJudged={(judgment) => graph.setEdgeJudgment(selectedEdge.id, judgment)}
        onSelectNode={selectNode}
      />
    ) : (
      <NodePanel
        node={selected}
        onRename={graph.renameNode}
        onNotesChanged={refreshPractice}
        checkingUnderstanding={!!selected && graph.checkingUnderstandingNodes.has(selected.id)}
        understandingCheckError={(selected && graph.understandingCheckErrors[selected.id]) ?? null}
        onCheckUnderstanding={graph.checkUnderstanding}
        onMarkUnderstood={graph.markUnderstood}
        activeDomainId={domain?.id ?? null}
        readerTitle={readerTitle}
        onOpenPassage={openPassage}
        onOpenNodeArticle={openNodeArticle}
        onLinkArticle={(id, title) => void graph.linkArticle(id, title)}
        onRequestDelete={confirmDeleteNode}
        domainRow={
          selected && (
            <DomainMembership
              node={selected}
              domains={domains}
              onToggle={(domainId, member) => graph.toggleDomainMember(domainId, selected.id, member)}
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
              busy={graph.prerequisiteBusy}
              error={graph.prerequisiteError}
              onSuggest={() => void graph.suggestPrerequisites()}
              onLabel={graph.labelPrerequisite}
              onSelectNode={selectNode}
              onOpenPassage={openPassage}
            />
          ),
        }))}
      />
    )

  const layout = {
    reader,
    graph: graphPane,
    panel,
    challengeOpen,
    bottomTab,
    tabCounts,
    onBottomTab: selectBottomTab,
  }

  const showAppHeader = !(phone && screen === 'reader')

  return (
    <div
      className="flex h-dvh flex-col bg-background text-foreground"
      style={
        visualViewport
          ? { height: `${visualViewport.height}px`, transform: `translateY(${visualViewport.offsetTop}px)` }
          : undefined
      }
    >
      {showAppHeader && (
        <header className="flex items-center justify-between border-b px-3 py-1.5">
          <div className="flex items-center gap-4">
            {!phone && <span className="text-sm font-semibold">Learning Graph</span>}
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
            {graph.error && <span className="text-xs text-destructive">{graph.error}</span>}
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
      )}
      {phone ? (
        <PhoneLayout
          {...layout}
          screen={screen}
          onNavigate={navigatePhone}
          hideNav={effectiveQuickNoteOpen}
        />
      ) : (
        <DesktopLayout {...layout} />
      )}
    </div>
  )
}
