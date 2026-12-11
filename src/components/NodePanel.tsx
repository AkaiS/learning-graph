import { useEffect, useState } from 'react'
import type { Dispatch, ReactNode, SetStateAction } from 'react'
import type { EntryKind, GraphNode, UnderstandingCheck } from '@/api'
import type { PassageTarget } from '@/components/Judgment'
import { EntryComposer, EntryList } from '@/components/node-panel/EntryList'
import { UnderstandingCheckBanner, UnderstoodButton } from '@/components/node-panel/UnderstandingCheckBanner'
import { NodeHeader } from '@/components/node-panel/NodeHeader'
import { useNodeEntries } from '@/components/node-panel/useNodeEntries'
import { loadDraft, loadNodePanelTabs, saveDraft as persistDraft, saveNodePanelTabs } from '@/lib/persistence'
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

interface Props {
  node: GraphNode | null
  onRename: (id: string, term: string) => void
  onMarkUnderstood: (id: string, understood: boolean) => void
  checkingUnderstanding: boolean
  understandingCheckError: string | null
  onCheckUnderstanding: (id: string, domainId: string | null) => Promise<void>
  onNotesChanged: () => void
  activeDomainId: string | null
  readerTitle: string | null
  onOpenPassage: (target: PassageTarget) => void
  onOpenNodeArticle: (id: string) => void
  onLinkArticle: (id: string, title: string) => void
  onRequestDelete: (id: string) => void
  domainRow: ReactNode
}

const NODE_PANEL_DRAFT_KEY = 'nodePanel'

export function NodePanel(props: Props) {
  const { node } = props
  const [tab, setTab] = useState<EntryKind>(() => loadNodePanelTabs().tab)
  const [draft, setDraft] = useState(() => loadDraft(NODE_PANEL_DRAFT_KEY))

  useEffect(() => {
    saveNodePanelTabs({ tab })
  }, [tab])

  useEffect(() => {
    persistDraft(NODE_PANEL_DRAFT_KEY, draft)
  }, [draft])

  if (!node) {
    return (
      <div className="flex h-full flex-col p-4 text-sm text-muted-foreground">
        <p>Select a node in the graph, or add one, to write notes and questions for it.</p>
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
      draft={draft}
      setDraft={setDraft}
    />
  )
}

function SelectedNodePanel({
  node,
  onRename,
  onMarkUnderstood,
  onNotesChanged,
  activeDomainId,
  readerTitle,
  onOpenPassage,
  onOpenNodeArticle,
  onLinkArticle,
  onRequestDelete,
  domainRow,
  tab,
  setTab,
  draft,
  setDraft,
  checkingUnderstanding,
  understandingCheckError,
  onCheckUnderstanding,
}: Omit<Props, 'node'> & {
  node: GraphNode
  tab: EntryKind
  setTab: Dispatch<SetStateAction<EntryKind>>
  draft: string
  setDraft: Dispatch<SetStateAction<string>>
}) {
  const [dismissedCheck, setDismissedCheck] = useState<UnderstandingCheck | null>(null)
  const understandingCheck = node.lastUnderstandingCheck === dismissedCheck ? null : node.lastUnderstandingCheck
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

  const active = TABS.find((t) => t.kind === tab) ?? TABS[0]

  async function saveDraft() {
    if (!draft.trim()) { return }
    if (await save(tab, draft)) {
      setDraft('')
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

  const notes = entries.notes.length
  const questions = entries.questions.length

  return (
    <div className="flex h-full flex-col">
      <div className="border-b px-2 pt-1.5 pb-2">
        <NodeHeader
          node={node}
          readerTitle={readerTitle}
          onRename={onRename}
          onOpenNodeArticle={onOpenNodeArticle}
          onLinkArticle={onLinkArticle}
          onRequestDelete={onRequestDelete}
          domainRow={domainRow}
          nameInMenu
        />
        <div className="mt-0.5 flex min-h-6 items-center gap-2 px-1 text-xs text-muted-foreground">
          <span className="flex-1">
            {notes} {notes === 1 ? 'note' : 'notes'} · {questions} {questions === 1 ? 'question' : 'questions'}
          </span>
          {/* There is nothing to check before the first note, so the button waits for one. */}
          {(notes > 0 || node.understoodAt) && (
            <UnderstoodButton
              understoodAt={node.understoodAt}
              hasNotes={notes > 0}
              checking={checkingUnderstanding}
              onCheck={startCheck}
              onWithdraw={() => onMarkUnderstood(node.id, false)}
            />
          )}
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

      <EntryList
        ref={listRef}
        kind={tab}
        items={entries[tab]}
        empty={active.empty}
        hidden={false}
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
        error={error}
        hidden={false}
        header={
          <div className="flex justify-end" role="tablist" aria-label="Entry kind">
            <div className="inline-flex rounded-full bg-muted p-0.5">
              {TABS.map((t) => (
                <button
                  type="button"
                  key={t.kind}
                  role="tab"
                  aria-selected={tab === t.kind}
                  onPointerDown={(e) => e.preventDefault()}
                  onClick={() => setTab(t.kind)}
                  className={cn(
                    'h-6 rounded-full px-3 text-xs',
                    tab === t.kind
                      ? 'bg-background font-medium text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {t.label} <span className="opacity-60">{entries[t.kind].length}</span>
                </button>
              ))}
            </div>
          </div>
        }
        onDraftChange={setDraft}
        onSave={() => void saveDraft()}
      />
    </div>
  )
}
