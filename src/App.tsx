import { ReactFlowProvider, useReactFlow } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { useCallback, useRef, useState } from 'react'
import type { Domain, GraphNode, PracticeItem } from '@/api'
import { DomainMembership, DomainSwitcher, ManageDomains } from '@/components/Domains'
import { GraphPane } from '@/components/GraphPane'
import type { GraphView } from '@/components/GraphPane'
import { EdgePanel } from '@/components/EdgePanel'
import { FeedbackButton } from '@/components/Feedback'
import type { PassageTarget } from '@/components/Judgment'
import { NodePanel } from '@/components/NodePanel'
import { PRACTICE_KINDS, PracticePanel, TODO_KINDS } from '@/components/Practice'
import { prerequisiteCount, PrerequisitesView } from '@/components/Prerequisites'
import { ReaderPane } from '@/components/ReaderPane'
import { DesktopLayout } from '@/components/layouts/DesktopLayout'
import { PhoneLayout } from '@/components/layouts/PhoneLayout'
import type { BottomTab } from '@/components/layouts/types'
import { useGraphData } from '@/hooks/useGraphData'
import { usePhoneLayout } from '@/hooks/usePhoneLayout'
import { usePhoneScreen } from '@/hooks/usePhoneScreen'
import { readStored, writeStored } from '@/lib/storage'
import { useVisualViewport } from '@/hooks/useVisualViewport'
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

const DOMAIN_KEY = 'learning-graph.domain'


function Workspace() {
  const [activeDomainId, setActiveDomainId] = useState<string | null>(() => readStored(DOMAIN_KEY))
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null)
  const [openRequest, setOpenRequest] = useState<{
    title: string
    nonce: number
    highlight?: PassageTarget
  } | null>(null)
  const [readerTitle, setReaderTitle] = useState<string | null>(null)
  const [bottomTab, setBottomTab] = useState<BottomTab>('selection')
  const [graphView, setGraphView] = useState<GraphView>('edges')
  const [challengeOpen, setChallengeOpen] = useState(false)
  const [centerRequest, setCenterRequest] = useState<{ id: string; nonce: number } | null>(null)
  const [tidyRequest, setTidyRequest] = useState<number | null>(null)
  const [quickNoteOpen, setQuickNoteOpen] = useState(false)
  const graphRef = useRef<HTMLDivElement>(null)
  const phone = usePhoneLayout()
  const [screen, setScreen] = usePhoneScreen(phone)
  const { screenToFlowPosition } = useReactFlow()
  const effectiveQuickNoteOpen = phone && screen === 'reader' && !challengeOpen && quickNoteOpen
  const visualViewport = useVisualViewport(effectiveQuickNoteOpen)

  const fallBackToFirstDomain = useCallback((ds: Array<Domain>) => {
    setActiveDomainId((id) => (ds.some((d) => d.id === id) ? id : (ds[0]?.id ?? null)))
  }, [])
  const graph = useGraphData(fallBackToFirstDomain)
  const { nodes, edges, domains, practice, prerequisites, refreshPractice } = graph

  const chooseDomain = (id: string | null) => {
    setActiveDomainId(id)
    if (id) { setTidyRequest((prev) => (prev ?? 0) + 1) }
    writeStored(DOMAIN_KEY, id)
  }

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

  const openArticle = (title: string) => setOpenRequest({ title, nonce: Date.now() })
  const openPassage = (target: PassageTarget) => {
    setOpenRequest({ title: target.articleTitle, nonce: Date.now(), highlight: target })
    setScreen('reader')
  }

  function openNodeArticle(id: string) {
    const node = nodes.find((n) => n.id === id)
    if (!node) { return }
    selectNode(id)
    setScreen('reader')
    if (node.articleTitle) { return openArticle(node.articleTitle) }
    graph.resolveNodeArticle(node, openArticle)
  }

  function clickNode(id: string | null) {
    selectNode(id)
    const node = id ? nodes.find((n) => n.id === id) : null
    if (node?.articleTitle && node.articleTitle !== readerTitle) { openArticle(node.articleTitle) }
  }

  function deleteNodes(ids: Array<string>) {
    graph.deleteNodes(ids, () => {
      if (selectedId && ids.includes(selectedId)) { setSelectedId(null) }
    })
  }

  function confirmDeleteNode(id: string) {
    const node = nodes.find((n) => n.id === id)
    if (node && confirmNodeDelete([node.term])) { deleteNodes([id]) }
  }

  function deleteEdges(ids: Array<string>) {
    graph.deleteEdges(ids, () => {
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

  function showNode(id: string) {
    if (domain && !domain.memberIds.includes(id)) {
      chooseDomain(domains.find((d) => d.memberIds.includes(id))?.id ?? null)
    }
    selectNode(id)
    setCenterRequest((prev) => ({ id, nonce: (prev?.nonce ?? 0) + 1 }))
    setScreen('graph')
  }

  function makeDomain(centerId: string) {
    graph.createDomain(centerId, (created) => chooseDomain(created.id))
  }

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

  const tabCount = (kinds: ReadonlyArray<string>) =>
    shownPractice ? shownPractice.items.filter((i) => kinds.includes(i.kind)).length : null
  const tabCounts = { todo: tabCount(TODO_KINDS), practice: tabCount(PRACTICE_KINDS) }

  function selectBottomTab(tab: BottomTab) {
    setBottomTab(tab)
    if (tab !== 'selection') { refreshPractice() }
  }

  function openNodePanelOnPhone(id: string) {
    selectNode(id)
    selectBottomTab('selection')
    setScreen('panel')
  }

  const reader = (
    <div className="relative h-full">
      {challengeOpen && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-background/90 backdrop-blur-md">
          <p className="text-sm text-muted-foreground">The reader is hidden while you answer a challenge.</p>
        </div>
      )}
      <ReaderPane
        openRequest={openRequest}
        nodes={nodes}
        onAddNode={(term, select, articleTitle) => void addNode(term, select, articleTitle)}
        onSelectNode={showNode}
        onArticleChange={setReaderTitle}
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
        onViewChange={setGraphView}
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
                onShowPanel: () => {
                  selectBottomTab('selection')
                  setScreen('panel')
                },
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
          onScreen={(next) => {
            if (next !== 'reader') { setQuickNoteOpen(false) }
            setScreen(next)
          }}
          hideNav={effectiveQuickNoteOpen}
        />
      ) : (
        <DesktopLayout {...layout} />
      )}
    </div>
  )
}
