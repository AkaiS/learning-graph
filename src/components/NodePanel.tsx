import { useState } from 'react'
import type { Dispatch, ReactNode, SetStateAction } from 'react'
import type { EntryKind, GapCheck, GraphNode, SourceAnchor } from '@/api'
import type { PassageTarget } from '@/components/Judgment'
import { AnchorChip, EntryComposer, EntryList } from '@/components/node-panel/EntryList'
import { ClaimButton, GapCheckBanner } from '@/components/node-panel/GapCheckBanner'
import { NodeHeader } from '@/components/node-panel/NodeHeader'
import { useNodeEntries } from '@/components/node-panel/useNodeEntries'
import { cn } from '@/lib/utils'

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
  // True while the selected node has a gap check in flight.
  checkingGaps: boolean
  // The selected node's last failed gap check.
  gapError: string | null
  // Runs the gap check that comes before a claim; with no gaps it claims.
  onCheckGaps: (id: string, domainId: string | null) => Promise<void>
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

// Holds the state that stays when the user selects another node: the open tab and the
// draft. SelectedNodePanel holds the rest.
export function NodePanel(props: Props) {
  const { node, pendingAnchor, onClearAnchor } = props
  const [tab, setTab] = useState<EntryKind>('explanations')
  // Key of the open extra tab, or null when an entry tab is open.
  const [extraTab, setExtraTab] = useState<string | null>(null)
  const [draft, setDraft] = useState('')

  if (!node) {
    return (
      <div className="flex h-full flex-col p-4 text-sm text-muted-foreground">
        <p>Select a node in the graph, or add one, to write notes and questions for it.</p>
        {pendingAnchor && <AnchorChip anchor={pendingAnchor} onClear={onClearAnchor} />}
      </div>
    )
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
  checkingGaps,
  gapError,
  onCheckGaps,
}: Omit<Props, 'node'> & {
  node: GraphNode
  tab: EntryKind
  setTab: Dispatch<SetStateAction<EntryKind>>
  extraTab: string | null
  setExtraTab: Dispatch<SetStateAction<string | null>>
  draft: string
  setDraft: Dispatch<SetStateAction<string>>
}) {
  const openExtra = extraTabs.find((t) => t.key === extraTab)
  // A resolved gap check replaces node.lastGapCheck, so it shows even after a dismiss.
  const [dismissedGapCheck, setDismissedGapCheck] = useState<GapCheck | null>(null)
  const gapCheck = node.lastGapCheck === dismissedGapCheck ? null : node.lastGapCheck
  // componentIds whose hint is shown, for the gap check they were revealed on.
  const [hints, setHints] = useState<{ forCheck: GapCheck | null; ids: Set<string> }>({
    forCheck: null,
    ids: new Set(),
  })
  const revealedHints = hints.forCheck === node.lastGapCheck ? hints.ids : new Set<string>()
  const { entries, error, listRef, checks, save, remove, checkExplanation, answerQuestion } = useNodeEntries({
    nodeId: node.id,
    activeDomainId,
    onExplanationsChanged,
  })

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
    void onCheckGaps(node.id, activeDomainId)
  }

  function claimAnyway() {
    setDismissedGapCheck(node.lastGapCheck)
    onClaim(node.id, true)
  }

  function toggleHint(componentId: string) {
    const ids = new Set(revealedHints)
    if (ids.has(componentId)) { ids.delete(componentId) }
    else { ids.add(componentId) }
    setHints({ forCheck: node.lastGapCheck, ids })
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
            onDismiss={() => setDismissedGapCheck(node.lastGapCheck)}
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
