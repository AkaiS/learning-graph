import { useLayoutEffect, useRef, useState } from 'react'
import type { Dispatch, ReactNode, RefObject, SetStateAction } from 'react'
import { api } from '@/api'
import type { EntryKind, GapCheck, GraphNode, SourceAnchor } from '@/api'
import { useChecks } from '@/components/Judgment'
import type { PassageTarget } from '@/components/Judgment'
import { AnchorChip, EntryComposer, EntryList } from '@/components/node-panel/EntryList'
import { ClaimButton, GapCheckBanner } from '@/components/node-panel/GapCheckBanner'
import { NodeHeader } from '@/components/node-panel/NodeHeader'
import { useNodeEntries } from '@/components/node-panel/useNodeEntries'
import type { SetEntries } from '@/components/node-panel/useNodeEntries'
import { cn } from '@/lib/utils'
import { errorMessage } from '../../shared/errorMessage'

const TABS: Array<{ kind: EntryKind; label: string; empty: string; placeholder: (term: string) => string }> = [
  {
    kind: 'explanations',
    label: 'Notes',
    empty: 'No notes yet. Write what you understand below.',
    placeholder: (term) => `Write what you understand about ${term} in your own words…`,
  },
  {
    kind: 'questions',
    label: 'Questions',
    empty: 'No questions yet. Write down what you don’t understand yet.',
    placeholder: (term) => `Ask a question about ${term}…`,
  },
]

const tabClass = (on: boolean) =>
  cn(
    'rounded-md px-2.5 py-1 text-sm whitespace-nowrap text-muted-foreground hover:text-foreground',
    on && 'bg-muted font-medium text-foreground',
  )

interface Props {
  node: GraphNode | null
  pendingAnchor: SourceAnchor | null
  onClearAnchor: () => void
  onRename: (id: string, term: string) => void
  // Sets (true) or withdraws (false) the node's understanding claim.
  onClaim: (id: string, claimed: boolean) => void
  // A gap check completed for a node (null clears any stored gaps).
  onGapChecked: (id: string, gapCheck: GapCheck | null) => void
  // A note was saved, judged or deleted: the node's NodeStatus may have changed.
  onExplanationsChanged: () => void
  // Active domain id for scoping the completeness check at claim time.
  activeDomainId: string | null
  // Title of the article open in the reader, if any.
  readerTitle: string | null
  onOpenArticle: (title: string) => void
  onOpenPassage: (target: PassageTarget) => void
  onOpenNodeArticle: (id: string) => void
  onLinkArticle: (id: string, title: string) => void
  // Tabs after Explanations and Questions (Prerequisites, Leads to): content and the number shown.
  extraTabs: Array<{ key: string; label: string; count: number; view: ReactNode }>
  // Shown in the ⋯ menu: the node's domains.
  domainRow: ReactNode
}

// How a gap check that finishes reaches the mounted SelectedNodePanel's banner.
interface GapSink {
  nodeId: string
  showResult: (gapCheck: GapCheck | null) => void
  showError: (message: string) => void
}

// Holds the state that stays when the user selects another node: the open tab, the
// draft, judge and answer calls, and gap checks. SelectedNodePanel holds the rest.
export function NodePanel(props: Props) {
  const { node, pendingAnchor, onClearAnchor, onClaim, onGapChecked, activeDomainId } = props
  const [tab, setTab] = useState<EntryKind>('explanations')
  // Key of the open extra tab, or null when an entry tab is open.
  const [extraTab, setExtraTab] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const checks = useChecks()
  // Ids of the nodes with a gap check in flight.
  const [checkingNodes, setCheckingNodes] = useState<Set<string>>(() => new Set())
  // A gap check or judge call can finish after the user switched nodes and back. Its
  // result goes to the SelectedNodePanel mounted at that time, through these refs.
  const shownGapsRef = useRef<GapSink | null>(null)
  const shownEntriesRef = useRef<SetEntries | null>(null)

  if (!node) {
    return (
      <div className="flex h-full flex-col p-4 text-sm text-muted-foreground">
        <p>Select a node in the graph, or add one, to write notes and questions for it.</p>
        {pendingAnchor && <AnchorChip anchor={pendingAnchor} onClear={onClearAnchor} />}
      </div>
    )
  }

  async function checkGaps(targetId: string) {
    setCheckingNodes((prev) => new Set(prev).add(targetId))
    try {
      const result = await api.checkGaps(targetId, activeDomainId)
      const gapCheck = result.gaps.length === 0 ? null : result
      onGapChecked(targetId, gapCheck)
      if (!gapCheck) { onClaim(targetId, true) }
      if (shownGapsRef.current?.nodeId === targetId) { shownGapsRef.current.showResult(gapCheck) }
    } catch (error_) {
      if (shownGapsRef.current?.nodeId === targetId) { shownGapsRef.current.showError(errorMessage(error_)) }
    } finally {
      setCheckingNodes((prev) => {
        if (!prev.has(targetId)) { return prev }
        const next = new Set(prev)
        next.delete(targetId)
        return next
      })
    }
  }

  return (
    <SelectedNodePanel
      key={node.id}
      {...props}
      node={node}
      tab={tab}
      setTab={setTab}
      extraTab={extraTab}
      setExtraTab={setExtraTab}
      draft={draft}
      setDraft={setDraft}
      checks={checks}
      checkingGaps={checkingNodes.has(node.id)}
      onCheckGaps={checkGaps}
      shownGapsRef={shownGapsRef}
      shownEntriesRef={shownEntriesRef}
    />
  )
}

// Mounted once per node (keyed by node.id), so its state starts fresh for each node.
function SelectedNodePanel({
  node,
  pendingAnchor,
  onClearAnchor,
  onRename,
  onClaim,
  onExplanationsChanged,
  activeDomainId,
  readerTitle,
  onOpenArticle,
  onOpenPassage,
  onOpenNodeArticle,
  onLinkArticle,
  extraTabs,
  domainRow,
  tab,
  setTab,
  extraTab,
  setExtraTab,
  draft,
  setDraft,
  checks,
  checkingGaps,
  onCheckGaps,
  shownGapsRef,
  shownEntriesRef,
}: Omit<Props, 'node' | 'onGapChecked'> & {
  node: GraphNode
  tab: EntryKind
  setTab: Dispatch<SetStateAction<EntryKind>>
  extraTab: string | null
  setExtraTab: Dispatch<SetStateAction<string | null>>
  draft: string
  setDraft: Dispatch<SetStateAction<string>>
  checks: ReturnType<typeof useChecks>
  checkingGaps: boolean
  onCheckGaps: (nodeId: string) => Promise<void>
  shownGapsRef: RefObject<GapSink | null>
  shownEntriesRef: RefObject<SetEntries | null>
}) {
  const openExtra = extraTabs.find((t) => t.key === extraTab)
  const [gapCheck, setGapCheck] = useState<GapCheck | null>(node.lastGapCheck ?? null)
  const [gapError, setGapError] = useState<string | null>(null)
  const [revealedHints, setRevealedHints] = useState<Set<string>>(() => new Set())
  const { entries, error, listRef, save, remove, checkExplanation, answerQuestion } = useNodeEntries({
    nodeId: node.id,
    activeDomainId,
    checks,
    onExplanationsChanged,
    shownEntriesRef,
  })

  useLayoutEffect(() => {
    shownGapsRef.current = {
      nodeId: node.id,
      showResult: (result) => {
        setRevealedHints(new Set())
        setGapCheck(result)
      },
      showError: setGapError,
    }
    return () => {
      shownGapsRef.current = null
    }
  }, [shownGapsRef, node.id])

  // tab is always one of TABS' kinds, so the fallback never applies.
  const active = TABS.find((t) => t.kind === tab) ?? TABS[0]

  // Other articles this node's explanations and questions quote from.
  const cited = [
    ...new Set(
      [...entries.explanations, ...entries.questions].flatMap((x) => {
        const t = x.anchor?.articleTitle
        return t && t !== node.articleTitle ? [t] : []
      }),
    ),
  ]

  async function saveDraft() {
    if (!draft.trim()) { return }
    if (await save(tab, draft, pendingAnchor)) {
      setDraft('')
      onClearAnchor()
    }
  }

  function startClaim() {
    if (checkingGaps) { return }
    setGapError(null)
    void onCheckGaps(node.id)
  }

  function claimAnyway() {
    setGapCheck(null)
    setGapError(null)
    onClaim(node.id, true)
  }

  function toggleHint(componentId: string) {
    setRevealedHints((prev) => {
      const next = new Set(prev)
      if (next.has(componentId)) { next.delete(componentId) }
      else { next.add(componentId) }
      return next
    })
  }

  return (
    <div className="flex h-full flex-col">
      <div className="border-b px-2 pt-1.5 pb-1">
        <NodeHeader
          node={node}
          cited={cited}
          readerTitle={readerTitle}
          onRename={onRename}
          onOpenArticle={onOpenArticle}
          onOpenNodeArticle={onOpenNodeArticle}
          onLinkArticle={onLinkArticle}
          domainRow={domainRow}
        />
        <div role="tablist" className="mt-1 flex flex-wrap items-center gap-1">
          {TABS.map((t) => (
            <button
              type="button"
              key={t.kind}
              role="tab"
              aria-selected={!openExtra && tab === t.kind}
              onClick={() => {
                setTab(t.kind)
                setExtraTab(null)
              }}
              className={tabClass(!openExtra && tab === t.kind)}
            >
              {t.label} <span className="text-xs opacity-60">{entries[t.kind].length}</span>
            </button>
          ))}
          {extraTabs.map((t) => (
            <button
              type="button"
              key={t.key}
              role="tab"
              aria-selected={openExtra?.key === t.key}
              onClick={() => setExtraTab(t.key)}
              className={tabClass(openExtra?.key === t.key)}
            >
              {t.label} <span className="text-xs opacity-60">{t.count}</span>
            </button>
          ))}
          <div className="ml-auto shrink-0">
            <ClaimButton
              claimedAt={node.understandingClaimedAt}
              hasNotes={entries.explanations.length > 0}
              checking={checkingGaps}
              onClaim={startClaim}
              onWithdraw={() => onClaim(node.id, false)}
            />
          </div>
        </div>
        {!node.understandingClaimedAt && (
          <GapCheckBanner
            gapError={gapError}
            gapCheck={gapCheck}
            revealedHints={revealedHints}
            checking={checkingGaps}
            onToggleHint={toggleHint}
            onOpenPassage={onOpenPassage}
            onClaimAnyway={claimAnyway}
            onRecheck={startClaim}
            onDismiss={() => setGapCheck(null)}
          />
        )}
      </div>

      {openExtra && <div className="flex-1 overflow-y-auto p-3">{openExtra.view}</div>}
      <EntryList
        ref={listRef}
        kind={tab}
        items={entries[tab]}
        empty={active.empty}
        hidden={!!openExtra}
        busy={checks.busy}
        errors={checks.errors}
        onOpenPassage={onOpenPassage}
        onCheck={checkExplanation}
        onAnswer={answerQuestion}
        onRemove={(id) => void remove(tab, id)}
      />

      <EntryComposer
        draft={draft}
        placeholder={active.placeholder(node.term)}
        pendingAnchor={pendingAnchor}
        error={error}
        hidden={!!openExtra}
        onDraftChange={setDraft}
        onSave={() => void saveDraft()}
        onClearAnchor={onClearAnchor}
      />
    </div>
  )
}
