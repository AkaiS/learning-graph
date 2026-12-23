import {
  BookOpenIcon,
  ChevronRightIcon,
  LightbulbIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  CircleHelpIcon,
  Loader2Icon,
  PencilLineIcon,
  SplineIcon,
  XIcon,
} from 'lucide-react'
import { useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { EntryKind, GraphNode, MatchingArticle, NodeEntry, UnderstandingCheck } from '@/api'
import { BoundSources } from '@/components/BoundSources'
import type { PassageTarget } from '@/components/Judgment'
import { MatchingArticles } from '@/components/MatchingArticles'
import { NodeHeader } from '@/components/NodeHeader'
import { UnderstoodButton } from '@/components/UnderstandingCheckBanner'
import { EntryPager } from '@/components/concept-sheet/EntryPager'
import { useNodeEntries } from '@/hooks/useNodeEntries'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

interface Props {
  node: GraphNode
  activeDomainId: string | null
  readerTitle: string | null
  checkingUnderstanding: boolean
  understandingCheckError: string | null
  domainRow: ReactNode
  onRename: (id: string, term: string) => void
  onOpenNodeArticle: (id: string) => void
  onLinkArticle: (id: string, title: string) => void
  onRequestDelete: (id: string) => void
  onCheckUnderstanding: (id: string, domainId: string | null) => Promise<void>
  onMarkUnderstood: (id: string, understood: boolean) => void
  onOpenPassage: (target: PassageTarget) => void
  onNotesChanged: () => void
  onOpenWebSource: (id: string) => void
  onOpenMatchingArticle: (nodeId: string, article: MatchingArticle) => void
  // Present only in the My edges view, where drawing an edge is possible.
  onConnect?: () => void
  onClose: () => void
  // Which pager is open and which entry it shows, from the `write` and `entry` URL params.
  // null writing shows the overview; null entryId follows the newest entry.
  writing: EntryKind | null
  entryId: string | null
  onWritingChange: (writing: EntryKind | null, entryId?: string | null) => void
}

// The phone drawer for the selected concept on the Graph screen. It sits above the tab bar
// and replaces the old Selection screen. It opens on an overview (article,
// note and question counts, understanding check); prerequisites are in the graph's
// Prerequisites view. "Write a note" / "Ask a question" switch it to writing (EntryPager),
// which holds the drawer at 85% height so it doesn't resize between entries.
export function ConceptSheet(props: Props) {
  const { node, activeDomainId, onNotesChanged, writing, onWritingChange } = props
  const swipeStartY = useRef<number | null>(null)
  const nodeEntries = useNodeEntries({ nodeId: node.id, activeDomainId, onNotesChanged })

  function back() {
    if (writing) { onWritingChange(null) } else { props.onClose() }
  }

  return (
    <div
      className={cn(
        'z-30 flex shrink-0 flex-col rounded-t-2xl border-t bg-card shadow-[0_-8px_24px_-12px_rgb(0_0_0/0.25)]',
        writing ? 'h-[85%]' : 'max-h-[75%]',
      )}
    >
      <div
        className="touch-none px-3 pt-1.5"
        onPointerDown={(e) => { swipeStartY.current = e.clientY }}
        onPointerUp={(e) => {
          const start = swipeStartY.current
          swipeStartY.current = null
          if (start === null) { return }
          if (e.clientY - start > 28) { back() }
        }}
        onPointerCancel={() => { swipeStartY.current = null }}
      >
        <div className="mx-auto mb-1 h-1 w-9 rounded-full bg-muted-foreground/30" aria-hidden />
      </div>
      {writing === null ? (
        <Overview {...props} entries={nodeEntries.entries} onWrite={onWritingChange} />
      ) : (
        <EntryPager
          node={node}
          kind={writing}
          entryId={props.entryId}
          onPlaceChange={onWritingChange}
          onBack={() => onWritingChange(null)}
          onOpenPassage={props.onOpenPassage}
          onOpenWebSource={props.onOpenWebSource}
          nodeEntries={nodeEntries}
        />
      )}
    </div>
  )
}

function Overview({
  node,
  entries,
  onWrite,
  activeDomainId,
  readerTitle,
  checkingUnderstanding,
  understandingCheckError,
  domainRow,
  onRename,
  onOpenNodeArticle,
  onLinkArticle,
  onRequestDelete,
  onCheckUnderstanding,
  onMarkUnderstood,
  onOpenPassage,
  onOpenMatchingArticle,
  onConnect,
  onClose,
}: Props & {
  entries: Record<EntryKind, Array<NodeEntry>>
  onWrite: (kind: EntryKind) => void
}) {
  const [dismissedCheck, setDismissedCheck] = useState<UnderstandingCheck | null>(null)
  const [hints, setHints] = useState<{ forCheck: UnderstandingCheck | null; ids: Set<string> }>({
    forCheck: null,
    ids: new Set(),
  })
  const understandingCheck = node.lastUnderstandingCheck === dismissedCheck ? null : node.lastUnderstandingCheck
  const revealedHints = hints.forCheck === node.lastUnderstandingCheck ? hints.ids : new Set<string>()
  const startCheck = () => void onCheckUnderstanding(node.id, activeDomainId)
  const notes = entries.notes.length
  const questions = entries.questions.length
  const showCheck =
    !node.understoodAt && (!!understandingCheckError || (understandingCheck?.gaps.length ?? 0) > 0)

  function toggleHint(id: string) {
    const ids = new Set(revealedHints)
    if (ids.has(id)) { ids.delete(id) } else { ids.add(id) }
    setHints({ forCheck: node.lastUnderstandingCheck, ids })
  }

  return (
    <>
      <div className="flex items-start gap-1 px-2">
        <div className="min-w-0 flex-1">
          <NodeHeader
            key={node.id}
            node={node}
            readerTitle={readerTitle}
            onRename={onRename}
            onOpenNodeArticle={onOpenNodeArticle}
            onLinkArticle={onLinkArticle}
            onRequestDelete={onRequestDelete}
            domainRow={domainRow}
            phone
          />
        </div>
        <Button size="icon" variant="ghost" className="size-11 shrink-0 [&_svg]:size-5" onClick={onClose} aria-label="Close concept">
          <XIcon />
        </Button>
      </div>

      <p className="px-3 text-[13px] text-muted-foreground">
        {notes} {notes === 1 ? 'note' : 'notes'} · {questions} {questions === 1 ? 'question' : 'questions'}
      </p>
      <div className="px-2">
        <BoundSources node={node} phone />
        <MatchingArticles nodeId={node.id} phone onOpen={onOpenMatchingArticle} />
      </div>
      {showCheck ? (
        <div className="px-3 pt-2">
          <PhoneUnderstandingCheck
            checkError={understandingCheckError}
            understandingCheck={understandingCheck}
            revealedHints={revealedHints}
            checking={checkingUnderstanding}
            onToggleHint={toggleHint}
            onOpenPassage={onOpenPassage}
            onMarkUnderstoodAnyway={() => {
              setDismissedCheck(node.lastUnderstandingCheck)
              onMarkUnderstood(node.id, true)
            }}
            onRecheck={startCheck}
          />
        </div>
      ) : (
        // There is nothing to check before the first note, so the button waits for one.
        (notes > 0 || node.understoodAt) && (
          <div className="px-3 pt-2">
            <UnderstoodButton
              understoodAt={node.understoodAt}
              hasNotes={notes > 0}
              checking={checkingUnderstanding}
              onCheck={startCheck}
              onWithdraw={() => onMarkUnderstood(node.id, false)}
              phone
            />
          </div>
        )
      )}

      <div className="flex gap-1.5 p-3">
        <Button className="h-11 flex-1 rounded-full" onClick={() => onWrite('notes')}>
          <PencilLineIcon /> Write a note
        </Button>
        <Button variant="outline" className="h-11 flex-1 rounded-full" onClick={() => onWrite('questions')}>
          <CircleHelpIcon /> Ask a question
        </Button>
        {onConnect && (
          <Button variant="outline" size="icon" className="size-11 rounded-full" onClick={onConnect} aria-label="Connect to another concept" title="Connect to another concept">
            <SplineIcon />
          </Button>
        )}
      </div>
    </>
  )
}

// The phone version of UnderstandingCheckBanner: one 48px row that opens a list of the
// uncovered Source Passages, one full-width row each, with 44px actions underneath.
function PhoneUnderstandingCheck({
  checkError,
  understandingCheck,
  revealedHints,
  checking,
  onToggleHint,
  onOpenPassage,
  onMarkUnderstoodAnyway,
  onRecheck,
}: {
  checkError: string | null
  understandingCheck: UnderstandingCheck | null
  revealedHints: Set<string>
  checking: boolean
  onToggleHint: (sourceClaimId: string) => void
  onOpenPassage: (target: PassageTarget) => void
  onMarkUnderstoodAnyway: () => void
  onRecheck: () => void
}) {
  const [open, setOpen] = useState(false)
  const gaps = understandingCheck?.gaps ?? []

  if (checkError && gaps.length === 0) {
    return (
      <div className="space-y-2 rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
        <p>{checkError}</p>
        <div className="flex gap-1.5">
          <Button variant="outline" className="h-11 flex-1 rounded-full text-foreground" onClick={onMarkUnderstoodAnyway}>
            Mark understood anyway
          </Button>
          <Button variant="outline" className="h-11 flex-1 rounded-full text-foreground" disabled={checking} onClick={onRecheck}>
            {checking && <Loader2Icon className="animate-spin" />} Re-check
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className="overflow-hidden rounded-xl border bg-amber-50/70 dark:bg-amber-950/30">
      <button
        type="button"
        className="flex min-h-12 w-full items-center gap-2 px-3 text-left text-sm active:bg-amber-100/80 dark:active:bg-amber-900/40"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
      >
        <span className="flex-1 font-medium">
          {gaps.length === 1 ? '1 part not covered yet' : `${gaps.length} parts not covered yet`}
        </span>
        <span className="flex items-center gap-0.5 text-muted-foreground">
          {open ? 'Hide' : 'Review'}
          {open ? <ChevronUpIcon className="size-4" /> : <ChevronDownIcon className="size-4" />}
        </span>
      </button>
      {open && (
        <div className="space-y-2 border-t border-amber-200/80 p-2 dark:border-amber-800/50">
          <ul className="divide-y overflow-hidden rounded-lg border bg-background">
            {gaps.map((g, idx) => {
              const hint = g.status === 'partial' ? g.hint : null
              const hintOpen = !!hint && revealedHints.has(g.sourceClaimId)
              return (
                <li key={g.sourceClaimId}>
                  <div className="flex items-center">
                    <button
                      type="button"
                      className="flex min-h-12 min-w-0 flex-1 items-center gap-2.5 px-3 text-left text-sm active:bg-muted"
                      onClick={() => onOpenPassage(g.sourcePassage)}
                    >
                      <BookOpenIcon className="size-4 shrink-0 text-muted-foreground" />
                      <span className="min-w-0 flex-1 truncate">
                        {idx + 1}. {g.sourcePassage.sectionTitle}
                      </span>
                      {g.status === 'partial' && (
                        <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">partial</span>
                      )}
                      {!hint && <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />}
                    </button>
                    {hint && (
                      <Button
                        variant="ghost"
                        size="icon"
                        className={cn(
                          'mr-0.5 size-11 shrink-0 text-muted-foreground',
                          hintOpen && 'bg-amber-100/80 text-foreground dark:bg-amber-900/40',
                        )}
                        onClick={() => onToggleHint(g.sourceClaimId)}
                        aria-expanded={hintOpen}
                        aria-label={hintOpen ? 'Hide hint' : 'Show hint'}
                      >
                        <LightbulbIcon className="size-5" />
                      </Button>
                    )}
                  </div>
                  {hintOpen && <p className="px-3 pb-3 pl-9.5 text-sm text-muted-foreground">{hint}</p>}
                </li>
              )
            })}
          </ul>
          <div className="flex gap-1.5">
            <Button variant="outline" className="h-11 flex-1 rounded-full" onClick={onMarkUnderstoodAnyway}>
              Mark understood anyway
            </Button>
            <Button variant="outline" className="h-11 rounded-full px-4" disabled={checking} onClick={onRecheck}>
              {checking && <Loader2Icon className="animate-spin" />} Re-check
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
