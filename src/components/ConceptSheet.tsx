import { CircleHelpIcon, PencilLineIcon, SplineIcon, XIcon } from 'lucide-react'
import { useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { EntryKind, GraphNode, NodeEntry, UnderstandingCheck } from '@/api'
import type { PassageTarget } from '@/components/Judgment'
import { NodeHeader } from '@/components/NodeHeader'
import { UnderstandingCheckBanner, UnderstoodButton } from '@/components/UnderstandingCheckBanner'
import { Writing } from '@/components/concept-sheet/Writing'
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
  // Present only in the My edges view, where drawing an edge is possible.
  onConnect?: () => void
  onClose: () => void
}

// The phone drawer for the selected concept on the Graph screen. It sits above the tab bar
// and replaces the old Selection screen. It opens on an overview (article,
// note and question counts, understanding check); prerequisites are in the graph's
// Prerequisites view. "Write a note" / "Ask a question" switch it to writing, with Notes /
// Questions tabs above the text box. Writing opens half-height with the latest entry;
// swiping up lists every entry.
export function ConceptSheet(props: Props) {
  const { node, activeDomainId, onNotesChanged } = props
  const [mode, setMode] = useState<'overview' | 'write'>('overview')
  const [kind, setKind] = useState<EntryKind>('notes')
  const [expanded, setExpanded] = useState(false)
  const swipeStartY = useRef<number | null>(null)
  const nodeEntries = useNodeEntries({ nodeId: node.id, activeDomainId, onNotesChanged })

  function startWriting(next: EntryKind) {
    setKind(next)
    setExpanded(false)
    setMode('write')
  }

  function back() {
    if (mode === 'write') { setMode('overview') } else { props.onClose() }
  }

  return (
    <div
      className={cn(
        'z-30 flex shrink-0 flex-col rounded-t-2xl border-t bg-card shadow-[0_-8px_24px_-12px_rgb(0_0_0/0.25)]',
        expanded ? 'h-[85%]' : 'max-h-[75%]',
      )}
    >
      <div
        className="touch-none px-3 pt-1.5"
        onPointerDown={(e) => { swipeStartY.current = e.clientY }}
        onPointerUp={(e) => {
          const start = swipeStartY.current
          swipeStartY.current = null
          if (start === null) { return }
          const dy = e.clientY - start
          if (dy < -24) { if (mode === 'write') { setExpanded(true) } }
          else if (dy > 28) {
            if (expanded) { setExpanded(false) } else { back() }
          }
        }}
        onPointerCancel={() => { swipeStartY.current = null }}
      >
        <div className="mx-auto mb-1 h-1 w-9 rounded-full bg-muted-foreground/30" aria-hidden />
      </div>
      {mode === 'overview' ? (
        <Overview {...props} entries={nodeEntries.entries} onWrite={startWriting} />
      ) : (
        <Writing
          node={node}
          kind={kind}
          onKind={setKind}
          expanded={expanded}
          onExpand={setExpanded}
          onBack={() => setMode('overview')}
          onOpenPassage={props.onOpenPassage}
          {...nodeEntries}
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
            nameInMenu
          />
        </div>
        <Button size="icon" variant="ghost" className="size-8 shrink-0" onClick={onClose} aria-label="Close concept">
          <XIcon />
        </Button>
      </div>

      <div className="flex items-center gap-2 px-3 pt-1 text-xs text-muted-foreground">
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
        <div className="px-3">
          <UnderstandingCheckBanner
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
            onDismiss={() => setDismissedCheck(node.lastUnderstandingCheck)}
          />
        </div>
      )}

      <div className="flex gap-1.5 p-3">
        <Button className="h-10 flex-1 rounded-full" onClick={() => onWrite('notes')}>
          <PencilLineIcon /> Write a note
        </Button>
        <Button variant="outline" className="h-10 flex-1 rounded-full" onClick={() => onWrite('questions')}>
          <CircleHelpIcon /> Ask a question
        </Button>
        {onConnect && (
          <Button variant="outline" size="icon" className="size-10 rounded-full" onClick={onConnect} aria-label="Connect to another concept" title="Connect to another concept">
            <SplineIcon />
          </Button>
        )}
      </div>
    </>
  )
}
