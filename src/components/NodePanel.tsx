import { GlobeIcon, XIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { Dispatch, ReactNode, SetStateAction } from 'react'
import type { EntryKind, GraphNode, MatchingArticle, UnderstandingCheck } from '@/api'
import type { PassageTarget } from '@/components/Judgment'
import { BoundSources } from '@/components/BoundSources'
import { EntryComposer, EntryList } from '@/components/EntryList'
import { MatchingArticles } from '@/components/MatchingArticles'
import { UnderstandingCheckBanner, UnderstoodButton } from '@/components/UnderstandingCheckBanner'
import { NodeHeader } from '@/components/NodeHeader'
import { useNodeEntries } from '@/hooks/useNodeEntries'
import { useWebSourceRef } from '@/hooks/useWebSourceRef'
import { loadDraft, loadNodePanelTabs, saveDraft as persistDraft, saveNodePanelTabs } from '@/lib/persistence'
import { cn } from '@/lib/utils'

interface Tab {
  kind: EntryKind
  label: string
  empty: string
  placeholder: (term: string) => string
  /** The chip that names the open Web Source a new entry goes to. */
  source: { label: string; title: string; dismiss: string }
}

const TABS: Array<Tab> = [
  {
    kind: 'notes',
    label: 'Notes',
    empty: 'No notes yet. Write what you understand below.',
    placeholder: (term) => `Write what you understand about ${term} in your own words…`,
    source: {
      label: 'Checked against',
      title: "New notes are checked against this page instead of the concept's Wikipedia article",
      dismiss: "Check against the concept's own article instead",
    },
  },
  {
    kind: 'questions',
    label: 'Questions',
    empty: 'No questions yet. Write down what you don’t understand yet.',
    placeholder: (term) => `Ask a question about ${term}…`,
    source: {
      label: 'Answered from',
      title: "New questions are answered from this PDF instead of the concept's Wikipedia article",
      dismiss: "Answer from the concept's own article instead",
    },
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
  openWebSourceId: string | null
  onOpenWebSource: (id: string) => void
  onOpenMatchingArticle: (nodeId: string, article: MatchingArticle) => void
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
  openWebSourceId,
  onOpenWebSource,
  onOpenMatchingArticle,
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
  const [dismissedSourceId, setDismissedSourceId] = useState<string | null>(null)
  const openWebSource = useWebSourceRef(openWebSourceId)
  const entrySource =
    openWebSource && openWebSource.id !== dismissedSourceId && (tab === 'notes' || openWebSource.isPdf) ? openWebSource : null
  const { entries, error, listRef, checks, save, remove, checkNote, answerQuestion, relink } = useNodeEntries({
    nodeId: node.id,
    activeDomainId,
    onNotesChanged,
  })

  const active = TABS.find((t) => t.kind === tab) ?? TABS[0]

  async function saveDraft() {
    if (!draft.trim()) { return }
    if (await save(tab, draft, entrySource?.id ?? null)) {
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
        <BoundSources node={node} />
        <MatchingArticles nodeId={node.id} onOpen={onOpenMatchingArticle} />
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
        onOpenWebSource={onOpenWebSource}
        onRelink={(id, ids) => void relink(id, ids)}
      />

      <EntryComposer
        draft={draft}
        placeholder={active.placeholder(node.term)}
        error={error}
        hidden={false}
        header={
          <div className="flex items-center gap-2">
          {entrySource && (
            <span
              className="inline-flex min-w-0 items-center gap-1 rounded-full border px-2 py-0.5 text-xs text-muted-foreground"
              title={active.source.title}
            >
              <GlobeIcon className="size-3 shrink-0" />
              <span className="truncate">{active.source.label}: {entrySource.title}</span>
              <button
                type="button"
                className="shrink-0 rounded-full hover:text-foreground"
                onPointerDown={(e) => e.preventDefault()}
                onClick={() => setDismissedSourceId(entrySource.id)}
                aria-label={active.source.dismiss}
              >
                <XIcon className="size-3" />
              </button>
            </span>
          )}
          <div className="ml-auto flex justify-end" role="tablist" aria-label="Entry kind">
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
          </div>
        }
        onDraftChange={setDraft}
        onSave={() => void saveDraft()}
      />
    </div>
  )
}
