// The phone concept drawer's write mode: one note or question at a time. Swipe left and
// right (or use the arrows) through every entry, oldest first. The composer's leading
// button switches between writing a note and asking a question.
import {
  ArrowUpIcon,
  BookOpenIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CircleHelpIcon,
  Loader2Icon,
  PencilLineIcon,
  RefreshCwIcon,
  ScaleIcon,
  Trash2Icon,
} from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { EntryKind, GraphNode, NodeEntry, SourcePassage } from '@/api'
import { VERDICTS } from '@/components/Judgment'
import type { PassageTarget } from '@/components/Judgment'
import { MathText } from '@/components/MathText'
import type { useNodeEntries } from '@/components/node-panel/useNodeEntries'
import { Button } from '@/components/ui/button'
import { clearDraft, conceptDraftKey, loadDraft, saveDraft } from '@/lib/persistence'
import { cn } from '@/lib/utils'

interface Item {
  kind: EntryKind
  entry: NodeEntry
}

type Entries = ReturnType<typeof useNodeEntries>

interface Props {
  node: GraphNode
  initialKind: EntryKind
  onBack: () => void
  onOpenPassage: (target: PassageTarget) => void
  nodeEntries: Entries
}

const LABEL: Record<EntryKind, string> = { notes: 'Note', questions: 'Question' }

function allItems(entries: Entries['entries']): Array<Item> {
  return [
    ...entries.notes.map((entry) => ({ kind: 'notes' as const, entry })),
    ...entries.questions.map((entry) => ({ kind: 'questions' as const, entry })),
  ].sort((a, b) => a.entry.createdAt.localeCompare(b.entry.createdAt))
}

// What the status chip on an entry says.
type Status = { label: string; className: string }

function statusOf(item: Item, busy: Set<string>): Status {
  const { kind, entry } = item
  if (kind === 'notes') {
    if (busy.has(entry.id)) { return { label: 'Checking…', className: 'bg-muted text-muted-foreground' } }
    if (!entry.judgment) { return { label: 'Not checked', className: 'bg-muted text-muted-foreground' } }
    const v = VERDICTS[entry.judgment.verdict]
    return { label: v.label, className: v.className }
  }
  if (busy.has(entry.id)) { return { label: 'Answering…', className: 'bg-muted text-muted-foreground' } }
  if (!entry.answer) { return { label: 'No answer yet', className: 'bg-muted text-muted-foreground' } }
  if (!entry.answer.text) {
    return { label: 'Not in the article', className: 'bg-muted text-muted-foreground' }
  }
  return { label: 'Answered', className: 'bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-200' }
}

function StatusChip({ status }: { status: Status }) {
  return <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-xs font-medium', status.className)}>{status.label}</span>
}

function PassageCard({ passage, onOpen }: { passage: SourcePassage; onOpen: (t: PassageTarget) => void }) {
  return (
    <div className="rounded-xl border bg-background">
      <p className="px-3 pt-2.5 text-sm leading-relaxed text-muted-foreground">
        “<MathText text={passage.quote} />”
      </p>
      <button
        type="button"
        onClick={() => onOpen(passage)}
        className="flex min-h-11 w-full items-center gap-2 px-3 text-left text-sm active:bg-muted"
      >
        <BookOpenIcon className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate">
          {passage.articleTitle} › {passage.sectionTitle}
        </span>
        <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
      </button>
    </div>
  )
}

// One note or question, expanded: its text, then the verdict or answer with sources.
function EntryDetail({
  item,
  nodeEntries,
  onOpenPassage,
}: {
  item: Item
  nodeEntries: Entries
  onOpenPassage: (t: PassageTarget) => void
}) {
  const { kind, entry } = item
  const { busy, errors } = nodeEntries.checks
  const status = statusOf(item, busy)
  const working = busy.has(entry.id)
  const passages = kind === 'notes' ? (entry.judgment?.sourcePassages ?? []) : (entry.answer?.sourcePassages ?? [])
  return (
    <article className="space-y-3">
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        {kind === 'notes' ? <PencilLineIcon className="size-3.5" /> : <CircleHelpIcon className="size-3.5" />}
        <span>
          {LABEL[kind]} · {new Date(entry.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
        </span>
      </div>
      <p className="text-[17px] leading-relaxed whitespace-pre-wrap">
        <MathText text={entry.text} />
      </p>

      <section className="space-y-2 rounded-2xl bg-muted/50 p-3">
        <div className="flex items-center gap-2">
          <span className="flex-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">
            {kind === 'notes' ? 'Check' : 'Answer'}
          </span>
          {working ? <Loader2Icon className="size-4 animate-spin text-muted-foreground" /> : <StatusChip status={status} />}
        </div>
        {kind === 'questions' && entry.answer?.text && (
          <p className="text-[15px] leading-relaxed">
            <MathText text={entry.answer.text} />
          </p>
        )}
        {kind === 'notes' && entry.judgment && entry.judgment.claim !== entry.text && (
          <p className="text-sm text-muted-foreground">Checked an earlier version of this text.</p>
        )}
        {passages.map((p, i) => (
          <PassageCard key={i} passage={p} onOpen={onOpenPassage} />
        ))}
        {errors[entry.id] && <p className="text-sm text-destructive">{errors[entry.id]}</p>}
      </section>

      <div className="flex gap-1.5">
        <Button
          variant="outline"
          className="h-11 flex-1 rounded-full"
          disabled={working}
          onClick={() => (kind === 'notes' ? nodeEntries.checkNote(entry.id) : nodeEntries.answerQuestion(entry.id))}
        >
          {kind === 'notes' ? <ScaleIcon /> : <RefreshCwIcon />}
          {kind === 'notes' ? (entry.judgment ? 'Check again' : 'Check') : entry.answer ? 'Re-answer' : 'Answer'}
        </Button>
        <Button
          variant="outline"
          size="icon"
          className="size-11 rounded-full text-destructive"
          onClick={() => void nodeEntries.remove(kind, entry.id)}
          aria-label={`Delete ${LABEL[kind].toLowerCase()}`}
        >
          <Trash2Icon />
        </Button>
      </div>
    </article>
  )
}

// Text box with the Note/Question switch folded in as its leading button.
function Composer({
  node,
  kind,
  onKind,
  onSaved,
  nodeEntries,
}: {
  node: GraphNode
  kind: EntryKind
  onKind: (kind: EntryKind) => void
  onSaved: (kind: EntryKind) => void
  nodeEntries: Entries
}) {
  const [drafts, setDrafts] = useState(() => ({
    notes: loadDraft(conceptDraftKey(node.id, 'notes')),
    questions: loadDraft(conceptDraftKey(node.id, 'questions')),
  }))
  const [saving, setSaving] = useState(false)
  const ref = useRef<HTMLTextAreaElement>(null)
  const draft = drafts[kind]
  const draftKey = conceptDraftKey(node.id, kind)

  useEffect(() => {
    if (draft.trim()) { saveDraft(draftKey, draft) } else { clearDraft(draftKey) }
  }, [draftKey, draft])

  useEffect(() => {
    const el = ref.current
    if (!el) { return }
    el.style.height = 'auto'
    el.style.height = `${Math.min(140, Math.max(44, el.scrollHeight))}px`
  }, [draft])

  async function submit() {
    if (!draft.trim() || saving) { return }
    setSaving(true)
    try {
      if (await nodeEntries.save(kind, draft.trim())) {
        setDrafts((d) => ({ ...d, [kind]: '' }))
        onSaved(kind)
      }
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="border-t bg-card">
      {nodeEntries.error && <p className="px-3 pt-2 text-sm text-destructive">{nodeEntries.error}</p>}
      <div className="flex items-end gap-1.5 p-2">
        <button
          type="button"
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => onKind(kind === 'notes' ? 'questions' : 'notes')}
          aria-label={kind === 'notes' ? 'Writing a note. Switch to a question' : 'Asking a question. Switch to a note'}
          className="inline-flex h-11 shrink-0 items-center gap-1 rounded-full border bg-background px-3 text-sm font-medium"
        >
          {kind === 'notes' ? <PencilLineIcon className="size-4" /> : <CircleHelpIcon className="size-4" />}
          {kind === 'notes' ? 'Note' : 'Ask'}
          <ChevronDownIcon className="size-3.5 text-muted-foreground" />
        </button>
        <textarea
          ref={ref}
          rows={1}
          value={draft}
          onChange={(e) => {
            const value = e.target.value
            setDrafts((d) => ({ ...d, [kind]: value }))
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault()
              void submit()
            }
          }}
          placeholder={kind === 'notes' ? 'Write a note…' : 'Ask a question…'}
          className="min-w-0 flex-1 resize-none rounded-3xl border border-input bg-background px-4 py-2.5 text-base leading-snug outline-none placeholder:text-muted-foreground focus-visible:border-ring"
        />
        <button
          type="button"
          disabled={!draft.trim() || saving}
          onClick={() => void submit()}
          aria-label={kind === 'notes' ? 'Save note' : 'Ask question'}
          className="inline-flex size-11 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground disabled:opacity-35"
        >
          {saving ? <Loader2Icon className="size-4 animate-spin" /> : <ArrowUpIcon className="size-5" />}
        </button>
      </div>
    </div>
  )
}

function Header({
  title,
  subtitle,
  left,
  right,
}: {
  title: string
  subtitle: ReactNode
  left?: ReactNode
  right: ReactNode
}) {
  return (
    <div className="flex items-center gap-0.5 border-b px-1.5 pb-1.5">
      {left}
      <div className={cn('min-w-0 flex-1', left ? 'px-1' : 'px-2.5')}>
        <p className="truncate text-base leading-tight font-semibold">{title}</p>
        <p className="truncate text-[13px] text-muted-foreground">{subtitle}</p>
      </div>
      {right}
    </div>
  )
}

function IconButton({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <Button size="icon" variant="ghost" className="size-11 shrink-0 [&_svg]:size-5" onClick={onClick} disabled={disabled} aria-label={label} title={label}>
      {children}
    </Button>
  )
}

function EmptyState({ kind }: { kind: EntryKind }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 px-8 text-center text-sm text-muted-foreground">
      {kind === 'notes' ? <PencilLineIcon className="size-6" /> : <CircleHelpIcon className="size-6" />}
      {kind === 'notes' ? 'Write what you understand. Each note is checked against the article.' : 'Ask anything. The answer comes from the article.'}
    </div>
  )
}

// Which entry is showing, and the composer's kind.
function useWritingState(initialKind: EntryKind, nodeEntries: Entries) {
  const items = allItems(nodeEntries.entries)
  const [kind, setKind] = useState<EntryKind>(initialKind)
  // null follows the newest entry of `kind`: on open, and after each save.
  const [selectedId, setSelectedId] = useState<string | null>(null)

  const latestOfKind = [...items].reverse().find((i) => i.kind === kind) ?? items.at(-1) ?? null
  const selected = items.find((i) => i.entry.id === selectedId) ?? latestOfKind

  return {
    items,
    kind,
    setKind,
    selected,
    select: (item: Item) => {
      setSelectedId(item.entry.id)
      setKind(item.kind)
    },
    onSaved: (k: EntryKind) => {
      setKind(k)
      setSelectedId(null)
    },
  }
}

export function EntryPager({ node, initialKind, onBack, onOpenPassage, nodeEntries }: Props) {
  const s = useWritingState(initialKind, nodeEntries)
  const track = useRef<HTMLDivElement>(null)
  const index = s.selected ? s.items.findIndex((i) => i.entry.id === s.selected?.entry.id) : -1
  // The page the user's own swipe last landed on. A selection that came from swiping must
  // not scroll the track again: doing that mid-gesture cancels the browser's snap and
  // leaves the track resting between two entries.
  const swipedTo = useRef(-1)
  const settleTimer = useRef<number | undefined>(undefined)

  // Move the track only when the selection changed some other way: the side index, the
  // arrows, a save, or first open.
  useLayoutEffect(() => {
    const el = track.current
    if (!el || index < 0 || swipedTo.current === index) { return }
    swipedTo.current = index
    el.scrollTo({ left: index * el.clientWidth, behavior: 'instant' })
  }, [index])

  useEffect(() => () => window.clearTimeout(settleTimer.current), [])

  function settle() {
    const el = track.current
    if (!el) { return }
    const page = Math.round(el.scrollLeft / el.clientWidth)
    // Safety net: if the swipe came to rest off a page boundary, finish the move.
    if (Math.abs(el.scrollLeft - page * el.clientWidth) > 1) {
      el.scrollTo({ left: page * el.clientWidth, behavior: 'smooth' })
    }
  }

  function onScroll() {
    const el = track.current
    if (!el) { return }
    const page = Math.round(el.scrollLeft / el.clientWidth)
    const item = s.items[page]
    if (item && page !== swipedTo.current) {
      swipedTo.current = page
      s.select(item)
    }
    // No scrollend in every browser yet, so settle 150ms after the last scroll event.
    window.clearTimeout(settleTimer.current)
    settleTimer.current = window.setTimeout(settle, 150)
  }

  function go(delta: number) {
    const el = track.current
    if (!el || !s.items[index + delta]) { return }
    el.scrollTo({ left: (index + delta) * el.clientWidth, behavior: 'smooth' })
  }

  return (
    <>
      <Header
        title={node.term}
        subtitle={
          s.selected ? (
            <>
              {LABEL[s.selected.kind]} · {index + 1} of {s.items.length}
            </>
          ) : (
            'Nothing written yet'
          )
        }
        right={
          <>
            <IconButton label="Previous" onClick={() => go(-1)} disabled={index <= 0}><ChevronLeftIcon /></IconButton>
            <IconButton label="Next" onClick={() => go(1)} disabled={index >= s.items.length - 1}><ChevronRightIcon /></IconButton>
            <IconButton label="Back to concept" onClick={onBack}><ChevronDownIcon /></IconButton>
          </>
        }
      />
      {s.items.length === 0 ? (
        <div className="min-h-0 flex-1"><EmptyState kind={s.kind} /></div>
      ) : (
        <div
          ref={track}
          onScroll={onScroll}
          className="flex min-h-0 flex-1 snap-x snap-mandatory overflow-x-auto overscroll-x-contain [scrollbar-width:none]"
        >
          {s.items.map((item) => (
            // snap-always: one swipe moves one entry, however fast the flick.
            <div key={item.entry.id} className="w-full shrink-0 snap-center snap-always overflow-y-auto p-4">
              <EntryDetail item={item} nodeEntries={nodeEntries} onOpenPassage={onOpenPassage} />
            </div>
          ))}
        </div>
      )}
      {s.items.length > 1 && (
        <div className="flex justify-center gap-1 py-1.5" aria-hidden>
          {s.items.map((item, i) => (
            <span
              key={item.entry.id}
              className={cn(
                'h-1.5 rounded-full transition-all',
                i === index ? 'w-4 bg-foreground' : 'w-1.5',
                i !== index && (item.kind === 'questions' ? 'bg-sky-300' : 'bg-muted-foreground/30'),
              )}
            />
          ))}
        </div>
      )}
      <Composer node={node} kind={s.kind} onKind={s.setKind} onSaved={s.onSaved} nodeEntries={nodeEntries} />
    </>
  )
}
