import { ReactFlowProvider, useReactFlow } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { MessageSquareIcon } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Domain, MatchingArticle, PracticeItem } from '@/api'
import { WebSourcesPage } from '@/components/WebSourcesPage'
import { DomainMembership } from '@/components/Domains'
import { AppBrand } from '@/components/AppBrand'
import { DomainDrawer } from '@/components/DomainDrawer'
import { DomainHeaderPanel } from '@/components/DomainHeaderPanel'
import { DomainPicker } from '@/components/DomainPicker'
import { TitleSearch } from '@/components/TitleSearch'
import { GraphPane } from '@/components/GraphPane'
import { EdgeDefineSheet, EdgePanel } from '@/components/EdgePanel'
import { ConceptSheet } from '@/components/ConceptSheet'
import type { PassageTarget } from '@/components/Judgment'
import { NodePanel } from '@/components/NodePanel'
import { PRACTICE_KINDS, PracticePanel, TODO_KINDS } from '@/components/Practice'
import { PracticeButton } from '@/components/PracticeButton'
import type { ChallengeTarget } from '@/components/Practice'
import { ReaderPane } from '@/components/ReaderPane'
import { TutorWorkspace } from '@/components/TutorWorkspace'
import { Button } from '@/components/ui/button'
import type { ReaderScrollTarget } from '@/components/ReaderPane'
import { SourceNotesPanel } from '@/components/SourceNotesPanel'
import { DesktopLayout } from '@/components/layouts/DesktopLayout'
import { PhoneLayout } from '@/components/layouts/PhoneLayout'
import { useAppRouter } from '@/hooks/useAppRouter'
import { ConceptCatalogContext } from '@/hooks/useConceptCatalog'
import { useGraphData } from '@/hooks/useGraphData'
import { noteSourceOf } from '@/hooks/useSourceNotes'
import { usePhoneLayout } from '@/hooks/usePhoneLayout'
import { useTextFieldFocused } from '@/hooks/useTextFieldFocused'
import { useVisualViewport } from '@/hooks/useVisualViewport'
import { loadQuickNoteOpen, loadStoredDomain, saveQuickNoteOpen, saveStoredDomain } from '@/lib/persistence'
import { mergeRoute, readerSourceOf, showSavedPreview } from '@/lib/router'
import type { BottomTab, ChallengeRef, HistoryMode, PhoneScreen } from '@/lib/router'
import { confirmNodeDelete } from '@/lib/utils'
import { freeSpotNear } from '../shared/graphPlacement'

export default function App() {
  return (
    <ReactFlowProvider>
      <Workspace />
    </ReactFlowProvider>
  )
}

// One value, so a node tap cannot finish a connection while EdgeDefineSheet hides its banner.
type PhoneEdgeAction =
  // An edge is being drawn from this node (GraphPane's "Tap the node … points at").
  | { kind: 'connect'; fromId: string }
  // This edge's EdgeDefineSheet is open on the Graph screen.
  | { kind: 'define'; edgeId: string }

function Workspace() {
  const phone = usePhoneLayout()
  const { route, navKind, navigate, stepHistory } = useAppRouter(phone)
  const screen: PhoneScreen = phone ? route.screen : 'reader'
  const { selectedId, selectedEdgeId, bottomTab, graphView, article: readerTitle, challenge: challengeRef } = route
  const readerSource = readerSourceOf(route)
  const noteSource = noteSourceOf(readerSource)
  const sourceNotesOpen = route.sourceNotes && noteSource !== null

  const [activeDomainId, setActiveDomainId] = useState<string | null>(loadStoredDomain)
  // The phone domain drawer's action slot; ReaderPane portals its Add/Note pill into it.
  const [drawerSlot, setDrawerSlot] = useState<HTMLElement | null>(null)
  const [scrollTarget, setScrollTarget] = useState<ReaderScrollTarget | null>(null)
  const [challengeOpen, setChallengeOpen] = useState(false)
  const [centerRequest, setCenterRequest] = useState<{ id: string; nonce: number } | null>(null)
  const [tidyRequest, setTidyRequest] = useState<number | null>(null)
  const [quickNoteOpen, setQuickNoteOpen] = useState(loadQuickNoteOpen)
  const [phoneEdgeAction, setPhoneEdgeAction] = useState<PhoneEdgeAction | null>(null)
  const connectFrom = phoneEdgeAction?.kind === 'connect' ? phoneEdgeAction.fromId : null
  // Desktop shows Practice in a popover from the reader's search row, open exactly when
  // the route's tab is Practice, so Back, Forward and reload keep it in step with the URL.
  const practiceOpen = !phone && route.mode === 'workspace' && bottomTab === 'practice'
  const pushedChallengeRef = useRef(false)
  const graphRef = useRef<HTMLDivElement>(null)
  const { screenToFlowPosition } = useReactFlow()
  const effectiveQuickNoteOpen = phone && screen === 'reader' && !challengeOpen && quickNoteOpen
  const defineSheetOpen = phone && screen === 'graph' && phoneEdgeAction?.kind === 'define' && phoneEdgeAction.edgeId === selectedEdgeId
  // On phone the selected concept's ConceptSheet takes the domain drawer's place on Graph.
  const conceptSheetOpen = phone && screen === 'graph' && selectedId !== null && selectedEdgeId === null && connectFrom === null
  const keyboardOpen = useTextFieldFocused(phone)
  const visualViewport = useVisualViewport(effectiveQuickNoteOpen || keyboardOpen)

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

  function addNode(term: string, select: boolean, articleTitle: string | null = null, autoResolveWikipedia = true) {
    const rect = graphRef.current?.getBoundingClientRect()
    const center = rect
      ? screenToFlowPosition({
          x: rect.left + rect.width / 2,
          y: rect.top + rect.height / 2,
        })
      : { x: 0, y: 0 }
    return graph.addNode(
      term,
      freeSpotNear(center, nodes),
      articleTitle,
      domain?.id ?? null,
      (node) => {
        setCenterRequest({ id: node.id, nonce: Date.now() })
        if (select) { selectNode(node.id) }
      },
      autoResolveWikipedia,
    )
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
    setScrollTarget({ nonce: Date.now(), title: target.articleTitle, highlight: target, webSourceId: target.webSourceId })
    navigate(target.webSourceId ? { webSource: target.webSourceId, screen: 'reader' } : { article: target.articleTitle, screen: 'reader' })
  }

  function openWebSource(id: string) {
    navigate({ webSource: id, screen: 'reader' })
  }

  function handlePreviewSaved(previewUrl: string, webSourceId: string) {
    navigate((prev) => showSavedPreview(prev, previewUrl, webSourceId), 'replace')
  }

  function previewUrl(url: string) {
    navigate({ preview: url, screen: 'reader' })
  }

  function openMatchingArticle(nodeId: string, a: MatchingArticle) {
    const passage = a.firstVerifiedPassage
    const verified = a.verifiedNoteCount > 0 ? nodeId : null
    if (passage) {
      setScrollTarget({ nonce: Date.now(), title: a.title, highlight: passage, webSourceId: a.webSourceId ?? undefined })
    }
    navigate(
      a.kind === 'web' && a.webSourceId
        ? { webSource: a.webSourceId, verified, screen: 'reader' }
        : { article: a.title, verified, screen: 'reader' },
    )
  }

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
    if (node?.articleTitle && node.articleTitle !== readerTitle && !noteSource) {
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

  // To do and Practice items are one list on both layouts.
  const practiceKinds = [...TODO_KINDS, ...PRACTICE_KINDS]
  const practiceCount = shownPractice ? shownPractice.items.filter((i) => practiceKinds.includes(i.kind)).length : null

  function navigatePhone(nextScreen: PhoneScreen, nextTab?: BottomTab) {
    if (nextScreen !== 'reader') { setQuickNoteOpen(false) }
    if (nextScreen === 'panel') {
      navigate({ screen: 'panel', bottomTab: nextTab ?? 'practice' })
      refreshPractice()
      return
    }
    navigate({ screen: nextScreen })
  }

  // Phone has no full edge view: opening an edge (e.g. from To do) shows it on the Graph
  // screen with its EdgeDefineSheet open.
  function defineEdgeOnPhone(id: string) {
    setPhoneEdgeAction({ kind: 'define', edgeId: id })
    navigate((prev) => mergeRoute(prev, { selectedEdgeId: id, selectedId: null, screen: 'graph' }))
  }

  // Phone has no Selection screen: a concept opens on the Graph screen in its ConceptSheet.
  function openNodePanelOnPhone(id: string) {
    setQuickNoteOpen(false)
    showNode(id)
  }

  const practicePanelProps = {
    practice: shownPractice,
    kinds: practiceKinds,
    activeChallenge,
    onOpenChallenge: openChallenge,
    onCloseChallenge: closeChallenge,
    onChallengeGraded: handleChallengeGraded,
    onRefresh: refreshPractice,
    onSelectNode: selectNode,
    onSelectEdge: selectEdge,
    onOpenPassage: openPassage,
    onChallengeOpen: setChallengeOpen,
  }
  const readerActions = phone ? null : (
    <>
      <Button variant="outline" size="sm" onClick={() => navigate({ mode: 'tutor' })}>
        <MessageSquareIcon /> Tutor
      </Button>
      <PracticeButton
        count={practiceCount}
        open={practiceOpen}
        onOpenChange={(open) => {
          navigate({ bottomTab: open ? 'practice' : 'selection' }, 'replace')
          if (open) { refreshPractice() }
        }}
        panel={practicePanelProps}
      />
    </>
  )

  const reader = (
    <div className="relative h-full">
      {challengeOpen && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-background/90 backdrop-blur-md">
          <p className="text-sm text-muted-foreground">The reader is hidden while you answer a challenge.</p>
        </div>
      )}
      <ReaderPane
        source={readerSource}
        navKind={navKind}
        scrollTarget={scrollTarget}
        nodes={nodes}
        onAddArticleNode={(title) => addNode(title, true, title)}
        activeDomainId={domain?.id ?? null}
        domains={domains}
        onMoveToDomain={graph.moveDomainMember}
        onMakeDomain={makeDomain}
        onSelectNode={showNode}
        onNavigateArticle={navigateArticle}
        onCanonicalArticle={handleCanonicalArticle}
        onOpenWebSource={openWebSource}
        onPreviewSaved={handlePreviewSaved}
        onOpenSourcesList={() => navigate({ sourcesList: true, screen: 'reader' })}
        onPreviewUrl={previewUrl}
        verified={route.verified}
        onVerifiedChange={(verified) => navigate({ verified }, 'replace')}
        sourceNotesOpen={sourceNotesOpen}
        onToggleSourceNotes={() => navigate({ sourceNotes: !sourceNotesOpen })}
        phone={phone}
        brand={<AppBrand />}
        topBarExtra={readerActions}
        mobile={
          phone
            ? {
                active: screen === 'reader' && !challengeOpen,
                composerOpen: effectiveQuickNoteOpen,
                onComposerOpenChange: setQuickNoteOpen,
                selectedNode: selected,
                onSelectDomain: chooseDomain,
                onNotesChanged: refreshPractice,
                onViewNodePanel: openNodePanelOnPhone,
                onCreateNodeForNote: (title) => addNode(title, false, title),
                graphError: graph.error,
                actionSlot: drawerSlot,
              }
            : undefined
        }
      />
      {route.sourcesList && (
        <WebSourcesPage
          domains={domains}
          nodes={nodes}
          onOpen={openWebSource}
          onDeleted={(id) => {
            if (route.webSource === id) { navigate({ webSource: null, sourceNotes: false }, 'replace') }
            refreshPractice()
          }}
          onClose={() => navigate({ sourcesList: false })}
        />
      )}
    </div>
  )

  const sourceNotesPanel = sourceNotesOpen && noteSource && (
    <SourceNotesPanel
      key={noteSource.kind === 'web' ? noteSource.id : noteSource.key}
      source={noteSource}
      activeDomainId={domain?.id ?? null}
      phone={phone}
      onNotesChanged={refreshPractice}
      onOpenPassage={openPassage}
      onPreviewSaved={handlePreviewSaved}
      onClose={() => navigate({ sourceNotes: false })}
    />
  )

  const domainPicker = domains.length > 0 && (
    <DomainPicker
      domains={domains}
      activeDomainId={domain?.id ?? null}
      nodeCount={nodes.length}
      selected={selected}
      onSelectDomain={chooseDomain}
      onMakeDomain={makeDomain}
      onRemoveDomain={removeDomain}
    />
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
        domainPicker={phone ? undefined : domainPicker}
        phone={
          phone
            ? {
                onDefineEdge: () => { if (selectedEdgeId) { setPhoneEdgeAction({ kind: 'define', edgeId: selectedEdgeId }) } },
                sheetOpen: defineSheetOpen,
                connectFrom,
                onConnectFromChange: (id) =>
                  setPhoneEdgeAction((prev) => {
                    if (id) { return { kind: 'connect', fromId: id } }
                    return prev?.kind === 'connect' ? null : prev
                  }),
              }
            : undefined
        }
      />
    </div>
  )

  const domainRow = selected && (
    <DomainMembership
      node={selected}
      domains={domains}
      onToggle={(domainId, member) => graph.toggleDomainMember(domainId, selected.id, member)}
      phone={phone}
    />
  )

  // What sits above the tab bar on the phone Graph screen.
  const graphSheet =
    conceptSheetOpen && selected ? (
      <ConceptSheet
        key={selected.id}
        node={selected}
        activeDomainId={domain?.id ?? null}
        readerTitle={readerTitle}
        checkingUnderstanding={graph.checkingUnderstandingNodes.has(selected.id)}
        understandingCheckError={graph.understandingCheckErrors[selected.id] ?? null}
        domainRow={domainRow}
        onRename={graph.renameNode}
        onOpenNodeArticle={openNodeArticle}
        onLinkArticle={(id, title) => void graph.linkArticle(id, title)}
        onRequestDelete={confirmDeleteNode}
        onCheckUnderstanding={graph.checkUnderstanding}
        onMarkUnderstood={graph.markUnderstood}
        onOpenPassage={openPassage}
        onNotesChanged={refreshPractice}
        onOpenWebSource={openWebSource}
        onOpenMatchingArticle={openMatchingArticle}
        onConnect={graphView === 'edges' ? () => setPhoneEdgeAction({ kind: 'connect', fromId: selected.id }) : undefined}
        onClose={() => navigate({ selectedId: null })}
        writing={route.writing}
        entryId={route.entryId}
        onWritingChange={(writing, entryId = null) => navigate({ writing, entryId })}
      />
    ) : defineSheetOpen && selectedEdge && edgeSource && edgeTarget ? (
      <EdgeDefineSheet
        edge={selectedEdge}
        source={edgeSource}
        target={edgeTarget}
        onDefine={(description) => graph.patchEdge(selectedEdge.id, { description })}
        onJudged={(judgment) => graph.setEdgeJudgment(selectedEdge.id, judgment)}
        onOpenPassage={openPassage}
        onReverse={() => void graph.patchEdge(selectedEdge.id, { reverse: true })}
        onDelete={() => deleteEdges([selectedEdge.id])}
        onDismiss={() => setPhoneEdgeAction(null)}
      />
    ) : null

  // Phone's Practice screen; desktop's sits in PracticeButton's popover.
  const panel = phone ? (
      <PracticePanel
        {...practicePanelProps}
        onSelectNode={showNode}
        onSelectEdge={defineEdgeOnPhone}
      />
    ) : sourceNotesPanel ? (
      sourceNotesPanel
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
        domainRow={domainRow}
        openWebSourceId={route.webSource}
        onOpenWebSource={openWebSource}
        onOpenMatchingArticle={openMatchingArticle}
      />
    )

  const layout = {
    reader,
    graph: graphPane,
    panel,
    challengeOpen,
    practiceCount,
  }

  // Desktop has no app header: the brand sits in the reader's search row and the domain on the map.
  const showPhoneHeader = phone && screen !== 'reader'

  const conceptCatalog = {
    nodes,
    activeDomainMemberIds: members ?? new Set<string>(),
    createConcept: (term: string) => addNode(term, false, null, false),
  }

  return (
    <ConceptCatalogContext value={conceptCatalog}>
    <div
      className="flex h-dvh flex-col bg-background text-foreground"
      style={
        visualViewport
          ? { height: `${visualViewport.height}px`, transform: `translateY(${visualViewport.offsetTop}px)` }
          : undefined
      }
    >
      {showPhoneHeader && (
        <header className="relative z-30 shrink-0 border-b bg-background">
          <div className="@container flex h-12 items-center gap-1 px-2">
            <AppBrand />
            {domains.length > 0 ? (
              <DomainHeaderPanel
                domains={domains}
                activeDomainId={domain?.id ?? null}
                nodeCount={nodes.length}
                selected={selected}
                onSelectDomain={chooseDomain}
                onMakeDomain={makeDomain}
                onRemoveDomain={removeDomain}
              />
            ) : (
              <TitleSearch
                pill
                currentTitle={readerTitle ?? ''}
                onOpen={(t) => {
                  if (!t.trim()) { return }
                  navigate({ article: t.trim(), screen: 'reader' })
                }}
                onPreviewUrl={previewUrl}
                onOpenWebSource={openWebSource}
              />
            )}
          </div>
          {graph.error && <p className="border-t bg-destructive/10 px-3 py-1 text-xs text-destructive">{graph.error}</p>}
        </header>
      )}
      {!phone && graph.error && (
        <p className="border-b bg-destructive/10 px-3 py-1 text-xs text-destructive">{graph.error}</p>
      )}
      {phone ? (
        <PhoneLayout
          {...layout}
          screen={screen}
          onNavigate={navigatePhone}
          hideNav={keyboardOpen}
          aboveNav={
            <>
              {screen === 'graph' && graphSheet}
              {screen === 'reader' && !effectiveQuickNoteOpen && sourceNotesPanel}
              {screen === 'reader' && !sourceNotesPanel && !keyboardOpen && !effectiveQuickNoteOpen && (
                <DomainDrawer
                  domains={domains}
                  activeDomainId={domain?.id ?? null}
                  nodeCount={nodes.length}
                  selected={selected}
                  onSelectDomain={chooseDomain}
                  onMakeDomain={makeDomain}
                  onRemoveDomain={removeDomain}
                  actionSlotRef={setDrawerSlot}
                />
              )}
            </>
          }
        />
      ) : route.mode === 'tutor' ? (
        <TutorWorkspace
          nodes={nodes}
          onOpenGraph={() => navigate({ mode: 'workspace', bottomTab: 'selection' })}
          onOpenPractice={() => {
            navigate({ mode: 'workspace', bottomTab: 'practice' })
            refreshPractice()
          }}
        />
      ) : (
        <DesktopLayout {...layout} />
      )}
    </div>
    </ConceptCatalogContext>
  )
}
