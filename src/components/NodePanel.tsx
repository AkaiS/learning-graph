import { useState } from 'react'
import type { Dispatch, ReactNode, SetStateAction } from 'react'
import type { EntryKind, GraphNode, SourceAnchor, UnderstandingCheck } from '@/api'
import type { PassageTarget } from '@/components/Judgment'
import { AnchorChip, EntryComposer, EntryList } from '@/components/node-panel/EntryList'
import { UnderstandingCheckBanner, UnderstoodButton } from '@/components/node-panel/UnderstandingCheckBanner'
import { NodeHeader } from '@/components/node-panel/NodeHeader'
import { useNodeEntries } from '@/components/node-panel/useNodeEntries'
import { cn } from '@/lib/utils'

const TABS: Array<{ kind: EntryKind; label: string; empty: string; placeholder: (term: string) => string }> = [
  {
    kind: 'notes',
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
  // Marks (true) or withdraws (false) Marked Understood on the node.
  onMarkUnderstood: (id: string, understood: boolean) => void
  // True while the selected node has an Understanding Check in flight.
  checkingUnderstanding: boolean
  // The selected node's last failed Understanding Check.
  understandingCheckError: string | null
  // Runs an Understanding Check; with no gaps it marks the node understood.
  onCheckUnderstanding: (id: string, domainId: string | null) => Promise<void>
  // A note was saved, judged or deleted: the node's NodeStatus may have changed.
  onNotesChanged: () => void
  // Active domain id for scoping the Understanding Check.
  activeDomainId: string | null
  // Title of the article open in the reader, if any.
  readerTitle: string | null
  onOpenArticle: (title: string) => void
  onOpenPassage: (target: PassageTarget) => void
  onOpenNodeArticle: (id: string) => void
  onLinkArticle: (id: string, title: string) => void
  // Tabs after Notes and Questions (Prerequisites, Leads to): content and the number shown.
  extraTabs: Array<{ key: string; label: string; count: number; view: ReactNode }>
  // Shown in the ⋯ menu: the node's domains.
  domainRow: ReactNode
}

// Holds the state that stays when the user selects another node: the open tab and the
// draft. SelectedNodePanel holds the rest.
export function NodePanel(props: Props) {
  const { node, pendingAnchor, onClearAnchor } = props
  const [tab, setTab] = useState<EntryKind>('notes')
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
  onMarkUnderstood,
  onNotesChanged,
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
  checkingUnderstanding,
  understandingCheckError,
  onCheckUnderstanding,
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
  // A resolved Understanding Check replaces node.lastUnderstandingCheck, so it shows even after a dismiss.
  const [dismissedCheck, setDismissedCheck] = useState<UnderstandingCheck | null>(null)
  const understandingCheck = node.lastUnderstandingCheck === dismissedCheck ? null : node.lastUnderstandingCheck
  // sourceClaimIds whose hint is shown, for the Understanding Check they were revealed on.
  const [hints, setHints] = useState<{ forCheck: UnderstandingCheck | null; ids: Set<string> }>({
    forCheck: null,
    ids: new Set(),
  })
  const revealedHints = hints.forCheck === node.lastUnderstandingCheck ? hints.ids : new Set<string>()
  const { entries, error, listRef, checks, save, remove, checkNote, answerQuestion } = useNodeEntries({
    nodeId: node.id,
    activeDomainId,
    onNotesChanged,
  })

  // tab is always one of TABS' kinds, so the fallback never applies.
  const active = TABS.find((t) => t.kind === tab) ?? TABS[0]

  // Other articles this node's notes and questions quote from.
  const cited = [
    ...new Set(
      [...entries.notes, ...entries.questions].flatMap((x) => {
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

  function startCheck() {
    void onCheckUnderstanding(node.id, activeDomainId)
  }

  function markUnderstoodAnyway() {
    setDismissedCheck(node.lastUnderstandingCheck)
    onMarkUnderstood(node.id, true)
  }

  function toggleHint(sourceClaimId: string) {
    const ids = new Set(revealedHints)
    if (ids.has(sourceClaimId)) { ids.delete(sourceClaimId) }
    else { ids.add(sourceClaimId) }
    setHints({ forCheck: node.lastUnderstandingCheck, ids })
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
            <UnderstoodButton
              understoodAt={node.understoodAt}
              hasNotes={entries.notes.length > 0}
              checking={checkingUnderstanding}
              onCheck={startCheck}
              onWithdraw={() => onMarkUnderstood(node.id, false)}
            />
          </div>
        </div>
        {!node.understoodAt && (
          <UnderstandingCheckBanner
            checkError={understandingCheckError}
            understandingCheck={understandingCheck}
            revealedHints={revealedHints}
            checking={checkingUnderstanding}
            onToggleHint={toggleHint}
            onOpenPassage={onOpenPassage}
            onMarkUnderstoodAnyway={markUnderstoodAnyway}
            onRecheck={startCheck}
            onDismiss={() => setDismissedCheck(node.lastUnderstandingCheck)}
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
        onCheck={checkNote}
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
