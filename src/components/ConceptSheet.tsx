import {
  ArrowUpIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronUpIcon,
  CircleHelpIcon,
  Loader2Icon,
  PencilLineIcon,
  SplineIcon,
  XIcon,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { EntryKind, GraphNode, NodeEntry, UnderstandingCheck } from '@/api'
import { VERDICTS, useChecks } from '@/components/Judgment'
import type { PassageTarget } from '@/components/Judgment'
import { MathText } from '@/components/MathText'
import { EntryList } from '@/components/node-panel/EntryList'
import { NodeHeader } from '@/components/node-panel/NodeHeader'
import { UnderstandingCheckBanner, UnderstoodButton } from '@/components/node-panel/UnderstandingCheckBanner'
import { useNodeEntries } from '@/components/node-panel/useNodeEntries'
import { Button } from '@/components/ui/button'
import { clearDraft, conceptDraftKey, loadDraft, saveDraft } from '@/lib/persistence'
import { cn } from '@/lib/utils'

const KINDS: Array<{ kind: EntryKind; label: string; placeholder: (term: string) => string }> = [
  { kind: 'notes', label: 'Notes', placeholder: (term) => `Write what you understand about ${term}…` },
  { kind: 'questions', label: 'Questions', placeholder: (term) => `Ask a question about ${term}…` },
]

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

// The phone drawer for the selected concept on the Graph screen. It sits above the domain
// drawer's peek row and replaces the old Selection screen. It opens on an overview (article,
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

function Writing({
  node,
  kind,
  onKind,
  expanded,
  onExpand,
  onBack,
  onOpenPassage,
  entries,
  error,
  listRef,
  save,
  remove,
  checkNote,
  answerQuestion,
}: {
  node: GraphNode
  kind: EntryKind
  onKind: (kind: EntryKind) => void
  expanded: boolean
  onExpand: (expanded: boolean) => void
  onBack: () => void
  onOpenPassage: (target: PassageTarget) => void
} & ReturnType<typeof useNodeEntries>) {
  const draftKey = conceptDraftKey(node.id, kind)
  const [drafts, setDrafts] = useState(() => ({
    notes: loadDraft(conceptDraftKey(node.id, 'notes')),
    questions: loadDraft(conceptDraftKey(node.id, 'questions')),
  }))
  const draft = drafts[kind]
  const [saving, setSaving] = useState(false)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const checks = useChecks()
  const items = entries[kind]
  const latest = items.at(-1)
  const label = kind === 'notes' ? 'note' : 'question'

  useEffect(() => {
    if (draft.trim()) { saveDraft(draftKey, draft) } else { clearDraft(draftKey) }
  }, [draftKey, draft])

  // Focus once on entering writing. Switching Notes / Questions leaves focus alone, so the
  // keyboard (and the bottom bar hidden for it) doesn't change under the tap.
  useEffect(() => {
    textareaRef.current?.focus({ preventScroll: true })
  }, [])

  useEffect(() => {
    const el = textareaRef.current
    if (!el) { return }
    el.style.height = 'auto'
    el.style.height = `${Math.min(160, Math.max(64, el.scrollHeight))}px`
  }, [draft])

  async function submit() {
    if (!draft.trim() || saving) { return }
    setSaving(true)
    try {
      if (await save(kind, draft.trim())) { setDrafts((d) => ({ ...d, [kind]: '' })) }
    } finally {
      setSaving(false)
    }
  }

  const latestStatus = latest
    ? checks.busy.has(latest.id)
      ? { text: kind === 'notes' ? 'Checking…' : 'Answering…', className: 'text-muted-foreground' }
      : kind === 'notes' && latest.judgment
        ? { text: VERDICTS[latest.judgment.verdict].label, className: VERDICTS[latest.judgment.verdict].className }
        : kind === 'questions' && latest.answer
          ? { text: 'Answered', className: 'bg-muted text-foreground' }
          : null
    : null

  return (
    <>
      <div className="flex items-center gap-1 px-1.5 pb-1.5">
        <Button size="icon" variant="ghost" className="size-9 shrink-0" onClick={onBack} aria-label="Back to concept">
          <ChevronLeftIcon />
        </Button>
        <p className="min-w-0 flex-1 truncate text-sm font-semibold">{node.term}</p>
        {items.length > 0 && (
          <button
            type="button"
            onClick={() => onExpand(!expanded)}
            aria-expanded={expanded}
            className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-md px-2 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            {expanded ? `Hide ${label}s` : items.length === 1 ? `1 ${label}` : `All ${items.length} ${label}s`}
            {expanded ? <ChevronDownIcon className="size-3.5" /> : <ChevronUpIcon className="size-3.5" />}
          </button>
        )}
      </div>

      {expanded ? (
        <EntryList
          ref={listRef}
          kind={kind}
          items={items}
          empty={`No ${label}s yet.`}
          hidden={false}
          busy={checks.busy}
          errors={checks.errors}
          onOpenPassage={onOpenPassage}
          onCheck={checkNote}
          onAnswer={answerQuestion}
          onRemove={(id) => void remove(kind, id)}
        />
      ) : latest ? (
        <button
          type="button"
          onClick={() => onExpand(true)}
          className="mx-3 flex items-start gap-2 rounded-md border px-2.5 py-2 text-left text-sm hover:bg-muted/50"
        >
          <span className="line-clamp-2 min-w-0 flex-1 text-muted-foreground">
            <MathText text={latest.text} />
          </span>
          {latestStatus && (
            <span className={cn('shrink-0 rounded px-1.5 py-0.5 text-xs font-medium', latestStatus.className)}>
              {latestStatus.text}
            </span>
          )}
        </button>
      ) : null}

      {error && <p className="px-3 pt-1 text-xs text-destructive">{error}</p>}

      <div className="flex justify-end px-3 pt-2" role="tablist" aria-label="Entry kind">
        <div className="inline-flex rounded-full bg-muted p-0.5">
          {KINDS.map((k) => (
            <button
              type="button"
              key={k.kind}
              role="tab"
              aria-selected={kind === k.kind}
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => onKind(k.kind)}
              className={cn(
                'min-h-7 rounded-full px-3 text-xs',
                kind === k.kind ? 'bg-background font-medium text-foreground shadow-sm' : 'text-muted-foreground',
              )}
            >
              {k.label} <span className="opacity-60">{entries[k.kind].length}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="flex items-end gap-1.5 p-1.5 pl-3">
        <textarea
          ref={textareaRef}
          value={draft}
          onChange={(e) => {
            const value = e.target.value
            setDrafts((d) => ({ ...d, [kind]: value }))
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault()
              void submit()
            } else if (e.key === 'Escape') {
              onBack()
            }
          }}
          placeholder={KINDS.find((k) => k.kind === kind)?.placeholder(node.term)}
          className="min-w-0 flex-1 resize-none rounded-2xl border border-input bg-background px-3.5 py-2.5 text-base leading-snug outline-none placeholder:text-muted-foreground focus-visible:border-ring"
        />
        <button
          type="button"
          disabled={!draft.trim() || saving}
          onClick={() => void submit()}
          aria-label={kind === 'notes' ? 'Save note' : 'Save question'}
          className="inline-flex size-11 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground hover:bg-primary/90 disabled:pointer-events-none disabled:opacity-35"
        >
          {saving ? <Loader2Icon className="size-4 animate-spin" /> : <ArrowUpIcon className="size-5" />}
        </button>
      </div>
    </>
  )
}
