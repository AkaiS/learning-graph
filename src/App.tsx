import { ReactFlowProvider, useReactFlow } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { MatchingArticle } from '@/api'
import { SourcesPage } from '@/components/SourcesPage'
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
import { ReaderMenu } from '@/components/ReaderMenu'
import { ReaderPane } from '@/components/ReaderPane'
import { TutorWorkspace } from '@/components/TutorWorkspace'
import type { ReaderScrollTarget } from '@/components/ReaderPane'
import { SourceNotesPanel } from '@/components/SourceNotesPanel'
import { DesktopLayout } from '@/components/layouts/DesktopLayout'
import { PhoneLayout } from '@/components/layouts/PhoneLayout'
import { useActiveDomain } from '@/hooks/useActiveDomain'
import { useAppRouter } from '@/hooks/useAppRouter'
import { useChallenge } from '@/hooks/useChallenge'
import { ConceptCatalogContext } from '@/hooks/useConceptCatalog'
import { useGraphData } from '@/hooks/useGraphData'
import { SourceActionsContext } from '@/hooks/useSourceActions'
import type { SourceActions } from '@/hooks/useSourceActions'
import { noteSourceOf } from '@/hooks/useSourceNotes'
import { usePhoneLayout } from '@/hooks/usePhoneLayout'
import { usePhoneReaderOverlays } from '@/hooks/usePhoneReaderOverlays'
import { useTextFieldFocused } from '@/hooks/useTextFieldFocused'
import { useVisualViewport } from '@/hooks/useVisualViewport'
import { mergeRoute, readerSourceOf, showSavedPreview } from '@/lib/router'
import type { BottomTab, HistoryMode, PhoneScreen } from '@/lib/router'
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
  const { route, navKind, navigate, historyIndex, stepHistory } = useAppRouter(phone)
  const screen: PhoneScreen = phone ? route.screen : 'reader'
  const { selectedId, selectedEdgeId, bottomTab, graphView, article: readerTitle, challenge: challengeRef } = route
  const readerSource = readerSourceOf(route)
  const noteSource = noteSourceOf(readerSource)
  const sourceNotesOpen = route.sourceNotes && noteSource !== null

  // The phone domain drawer's action slot; ReaderPane portals its Note pill into it.
  const [drawerSlot, setDrawerSlot] = useState<HTMLElement | null>(null)
  const [scrollTarget, setScrollTarget] = useState<ReaderScrollTarget | null>(null)
  const [centerRequest, setCenterRequest] = useState<{ id: string; nonce: number } | null>(null)
  const [phoneEdgeAction, setPhoneEdgeAction] = useState<PhoneEdgeAction | null>(null)
  const connectFrom = phoneEdgeAction?.kind === 'connect' ? phoneEdgeAction.fromId : null
  // Desktop shows Practice in a popover from the reader's Menu, open exactly when
  // the route's tab is Practice, so Back, Forward and reload keep it in step with the URL.
  const practiceOpen = !phone && route.mode === 'workspace' && bottomTab === 'practice'
  const graphRef = useRef<HTMLDivElement>(null)
  const { screenToFlowPosition } = useReactFlow()
  const defineSheetOpen = phone && screen === 'graph' && phoneEdgeAction?.kind === 'define' && phoneEdgeAction.edgeId === selectedEdgeId
  // On phone the selected concept's ConceptSheet takes the domain drawer's place on Graph.
  const conceptSheetOpen = phone && screen === 'graph' && selectedId !== null && selectedEdgeId === null && connectFrom === null
  const keyboardOpen = useTextFieldFocused(phone)

  const graph = useGraphData()
  const { nodes, edges, domains, practice, prerequisites, refreshPractice } = graph
  const loaded = graph.status === 'loaded'
  const { domain, members, shownNodes, shownEdges, shownPractice, tidyRequest, chooseDomain, makeDomain, removeDomain } =
    useActiveDomain(graph)

  const { challengeOpen, setChallengeOpen, activeChallenge, openChallenge, closeChallenge, handleChallengeGraded } =
    useChallenge({ phone, route, nodes, edges, navigate, historyIndex, stepHistory })
  const { composerOpen, setComposerOpen, conceptField, setConceptField } = usePhoneReaderOverlays({
    screen,
    readerShown: phone && screen === 'reader' && !challengeOpen,
    article: readerSource?.kind === 'wikipedia' ? readerSource.title : null,
  })
  const conceptFieldOpen = conceptField !== 'closed'
  const visualViewport = useVisualViewport(composerOpen || conceptFieldOpen || keyboardOpen)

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

  function addNode(
    term: string,
    select: boolean,
    articleTitle: string | null = null,
    autoResolveWikipedia = true,
    domainId = domain?.id ?? null,
  ) {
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
      domainId,
      (node) => { if (onGraph(domainId)) { showCreated(node.id, select) } },
      autoResolveWikipedia,
    )
  }

  // The graph draws only the active Domain, so it can centre only on a node that joined it.
  const onGraph = (domainId: string | null) => !domain || domain.id === domainId

  function showCreated(id: string, select: boolean) {
    setCenterRequest({ id, nonce: Date.now() })
    if (select) { selectNode(id) }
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
    return graph.deleteNodes(ids, () => {
      if (selectedId && ids.includes(selectedId)) { navigate({ selectedId: null }, 'replace') }
    })
  }

  function confirmDeleteNode(id: string) {
    const node = nodes.find((n) => n.id === id)
    if (node && confirmNodeDelete([node.term])) { void deleteNodes([id]) }
  }

  function deleteEdges(ids: Array<string>) {
    graph.deleteEdges(ids, () => {
      if (selectedEdgeId && ids.includes(selectedEdgeId)) { navigate({ selectedEdgeId: null }, 'replace') }
    })
  }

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

  const selected = nodes.find((n) => n.id === selectedId) ?? null
  const selectedEdge = edges.find((e) => e.id === selectedEdgeId) ?? null
  const edgeSource = selectedEdge && nodes.find((n) => n.id === selectedEdge.sourceId)
  const edgeTarget = selectedEdge && nodes.find((n) => n.id === selectedEdge.targetId)

  // To do and Practice items are one list on both layouts.
  const practiceKinds = [...TODO_KINDS, ...PRACTICE_KINDS]
  const practiceCount = shownPractice ? shownPractice.items.filter((i) => practiceKinds.includes(i.kind)).length : null

  function navigatePhone(nextScreen: PhoneScreen, nextTab?: BottomTab) {
    if (nextScreen !== 'reader') { setComposerOpen(false) }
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
    setComposerOpen(false)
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
  const openSourcesList = () => navigate({ sourcesList: true, screen: 'reader' })
  const readerMenu = phone ? null : (
    <ReaderMenu
      onOpenSources={openSourcesList}
      onOpenTutor={() => navigate({ mode: 'tutor' })}
      practice={{
        count: practiceCount,
        open: practiceOpen,
        onOpenChange: (open) => {
          navigate({ bottomTab: open ? 'practice' : 'selection' }, 'replace')
          if (open) { refreshPractice() }
        },
        panel: practicePanelProps,
      }}
    />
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
        activeDomainId={domain?.id ?? null}
        domains={domains}
        onMoveToDomain={graph.moveDomainMember}
        onMakeDomain={makeDomain}
        onSelectNode={showNode}
        onNavigateArticle={navigateArticle}
        onCanonicalArticle={handleCanonicalArticle}
        onOpenWebSource={openWebSource}
        onPreviewSaved={handlePreviewSaved}
        onOpenSourcesList={openSourcesList}
        onPreviewUrl={previewUrl}
        verified={route.verified}
        onVerifiedChange={(verified) => navigate({ verified }, 'replace')}
        sourceNotesOpen={sourceNotesOpen}
        onToggleSourceNotes={() => navigate({ sourceNotes: !sourceNotesOpen })}
        phone={phone}
        brand={<AppBrand />}
        menu={readerMenu}
        mobile={
          phone
            ? {
                active: screen === 'reader' && !challengeOpen,
                composerOpen,
                onComposerOpenChange: setComposerOpen,
                conceptField,
                onConceptFieldChange: setConceptField,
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
        <SourcesPage
          domains={domains}
          nodes={nodes}
          onOpenWebSource={openWebSource}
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

  const domainPickerProps = {
    domains,
    activeDomainId: domain?.id ?? null,
    nodeCount: nodes.length,
    selected,
    onSelectDomain: chooseDomain,
    onMakeDomain: makeDomain,
    onRemoveDomain: removeDomain,
  }
  const domainPicker = domains.length > 0 && <DomainPicker {...domainPickerProps} />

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
        onDeleteNodes={(ids) => { void deleteNodes(ids) }}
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

  // Phone's Practice screen; desktop's sits in ReaderMenu's popover.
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
    graphStatus: graph.status,
    reloadGraph: graph.reload,
    activeDomainMemberIds: members ?? new Set<string>(),
    createConcept: (term: string, domainId?: string | null) => addNode(term, false, null, false, domainId),
    deleteConcept: (id: string) => deleteNodes([id]),
  }
  const sourceActions: SourceActions = {
    saveArticle: graph.saveArticleSource,
    open: (source) =>
      source.kind === 'wikipedia' ? navigate({ article: source.wikipediaTitle, screen: 'reader' }) : openWebSource(source.webSourceId),
    setConcepts: graph.setSourceConcepts,
    newConcept: (source, domainId = domain?.id ?? null) =>
      graph.addConceptFromSource(source, domainId, (node) => {
        if (onGraph(domainId)) { showCreated(node.id, !phone) }
        else if (!phone) { selectNode(node.id) }
      }),
  }

  return (
    <ConceptCatalogContext value={conceptCatalog}>
    <SourceActionsContext value={sourceActions}>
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
              <DomainHeaderPanel {...domainPickerProps} />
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
          hideNav={keyboardOpen || conceptFieldOpen}
          aboveNav={
            <>
              {screen === 'graph' && graphSheet}
              {screen === 'reader' && !composerOpen && sourceNotesPanel}
              {screen === 'reader' && !sourceNotesPanel && !keyboardOpen && !composerOpen && !conceptFieldOpen && (
                <DomainDrawer {...domainPickerProps} actionSlotRef={setDrawerSlot} />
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
    </SourceActionsContext>
    </ConceptCatalogContext>
  )
}
