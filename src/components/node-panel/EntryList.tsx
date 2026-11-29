import { BookOpenIcon, Trash2Icon, XIcon } from 'lucide-react'
import type { Ref } from 'react'
import type { EntryKind, NodeEntry, SourceAnchor } from '@/api'
import { CheckButton, JudgmentView, PassageQuote } from '@/components/Judgment'
import type { PassageTarget } from '@/components/Judgment'
import { MathText } from '@/components/MathText'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'

// The open tab's notes or questions.
export function EntryList({
  ref,
  kind,
  items,
  empty,
  hidden,
  busy,
  errors,
  onOpenPassage,
  onCheck,
  onAnswer,
  onRemove,
}: {
  ref: Ref<HTMLDivElement>
  kind: EntryKind
  items: Array<NodeEntry>
  // Shown when items is empty.
  empty: string
  hidden: boolean
  // Entry ids with a judge or answer call in flight, and the errors of failed ones.
  busy: Set<string>
  errors: Record<string, string>
  onOpenPassage: (target: PassageTarget) => void
  onCheck: (id: string) => void
  onAnswer: (id: string) => void
  onRemove: (id: string) => void
}) {
  return (
    <div ref={ref} className={cn('flex-1 space-y-3 overflow-y-auto p-3', hidden && 'hidden')}>
      {items.length === 0 && (
        <p className="text-sm text-muted-foreground">{empty}</p>
      )}
      {items.map((x) => (
        <div key={x.id} data-entry-id={x.id} className="group rounded-md border p-3 text-sm">
          <p className="whitespace-pre-wrap"><MathText text={x.text} /></p>
          {x.anchor && (
            <blockquote className="mt-2 border-l-2 pl-2 text-xs text-muted-foreground">
              “<MathText text={x.anchor.quote} />”
              <button
                type="button"
                className="mt-1 flex items-center gap-1 hover:text-foreground"
                onClick={() => x.anchor && onOpenPassage({ articleTitle: x.anchor.articleTitle, quote: x.anchor.quote })}
              >
                <BookOpenIcon className="size-3" />
                {x.anchor.articleTitle} › {x.anchor.sectionTitle}
              </button>
            </blockquote>
          )}
          {x.judgment && <JudgmentView judgment={x.judgment} currentClaim={x.text} onOpenPassage={onOpenPassage} />}
          {x.answer && (
            <div className="mt-2 space-y-1.5 rounded-md bg-muted/50 p-2">
              <p className={cn(!x.answer.text && 'text-muted-foreground italic')}>
                {x.answer.text ? <MathText text={x.answer.text} /> : 'The article doesn’t answer this.'}
              </p>
              {x.answer.passages.map((p, i) => (
                <PassageQuote key={i} passage={p} onOpen={onOpenPassage} />
              ))}
            </div>
          )}
          {kind === 'questions' && busy.has(x.id) && (
            <p className="mt-2 text-xs text-muted-foreground">Answering…</p>
          )}
          {kind === 'questions' && errors[x.id] && (
            <p className="mt-2 text-xs text-destructive">{errors[x.id]}</p>
          )}
          <div className="mt-2 flex items-center justify-between text-xs text-muted-foreground">
            <span className="flex items-center gap-2">
              {new Date(x.createdAt).toLocaleString()}
              {kind === 'questions' && !busy.has(x.id) && (
                <Button size="sm" variant="ghost" className="h-6 px-1.5 text-xs" onClick={() => onAnswer(x.id)}>
                  {x.answer ? 'Re-answer' : 'Answer'}
                </Button>
              )}
              {/* Notes can't be edited, so a stored Note Verdict never goes stale: offer Check only when none exists. */}
              {kind === 'explanations' && (!x.judgment || busy.has(x.id)) && (
                <CheckButton
                  busy={busy.has(x.id)}
                  error={errors[x.id]}
                  onClick={() => onCheck(x.id)}
                />
              )}
            </span>
            <Button
              size="icon"
              variant="ghost"
              className="size-6 opacity-0 group-hover:opacity-100"
              onClick={() => onRemove(x.id)}
              aria-label="Delete"
            >
              <Trash2Icon className="size-3" />
            </Button>
          </div>
        </div>
      ))}
    </div>
  )
}

// The draft box under the list, with the passage the next entry will quote.
export function EntryComposer({
  draft,
  placeholder,
  pendingAnchor,
  error,
  hidden,
  onDraftChange,
  onSave,
  onClearAnchor,
}: {
  draft: string
  placeholder: string
  pendingAnchor: SourceAnchor | null
  error: string | null
  hidden: boolean
  onDraftChange: (draft: string) => void
  onSave: () => void
  onClearAnchor: () => void
}) {
  return (
    <div className={cn('space-y-2 border-t p-2', hidden && 'hidden')}>
      {pendingAnchor && <AnchorChip anchor={pendingAnchor} onClear={onClearAnchor} />}
      {error && <p className="text-xs text-destructive">{error}</p>}
      <Textarea
        value={draft}
        onChange={(e) => onDraftChange(e.target.value)}
        onKeyDown={(e) => {
          // Enter saves; Shift+Enter adds a line break. Skip while an IME is composing.
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault()
            onSave()
          }
        }}
        placeholder={placeholder}
        className="max-h-60 min-h-20"
      />
      <div className="flex items-center justify-between">
        <span className="text-xs text-muted-foreground">Enter to save · Shift+Enter for a new line</span>
        <Button size="sm" onClick={onSave} disabled={!draft.trim()}>
          Save
        </Button>
      </div>
    </div>
  )
}

export function AnchorChip({ anchor, onClear }: { anchor: SourceAnchor; onClear: () => void }) {
  return (
    <div className="flex items-start gap-2 rounded-md bg-muted p-2 text-xs">
      <div className="flex-1">
        <div className="font-medium">
          Attached: {anchor.articleTitle} › {anchor.sectionTitle}
        </div>
        <div className="line-clamp-2 text-muted-foreground">“<MathText text={anchor.quote} />”</div>
      </div>
      <button type="button" onClick={onClear} aria-label="Remove attached passage">
        <XIcon className="size-3" />
      </button>
    </div>
  )
}
