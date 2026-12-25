import { ArrowUpIcon, ChevronDownIcon, Loader2Icon, PencilLineIcon, PlusIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { GraphNode } from '@/api'
import { ConceptCombobox } from '@/components/ConceptCombobox'
import { loadQuickNoteTarget, saveQuickNoteTarget } from '@/lib/persistence'
import { cn } from '@/lib/utils'

// The floating reader pill. While the article is not in the graph it is the "+ Add" action;
// once it is (or a draft exists), it opens the note composer.
// The phone domain drawer's action: "Add" puts the article in the graph; once it is there,
// "Note" (or "Draft" with an unsaved draft) opens the quick note composer.
export function WhisperPill({
  hasDraft,
  saved,
  onClick,
}: {
  hasDraft: boolean
  saved: boolean
  onClick: () => void
}) {
  const saving = !saved && !hasDraft
  const Icon = saving ? PlusIcon : PencilLineIcon
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={saving ? 'Save source' : hasDraft ? 'Resume draft note' : 'Add note'}
      className={cn(
        'inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-xs font-medium',
        saving ? 'border-transparent bg-primary text-primary-foreground' : 'bg-card text-foreground',
      )}
    >
      <Icon className="size-4 shrink-0" />
      <span>{saving ? 'Save source' : hasDraft ? 'Draft' : 'Note'}</span>
      {hasDraft && <span className="size-2 rounded-full bg-amber-500" aria-hidden />}
    </button>
  )
}

export type QuickNoteTarget =
  | { kind: 'existing'; node: GraphNode }
  | { kind: 'create'; articleTitle: string }

interface ComposerProps {
  articleTitle: string
  articleNode: GraphNode | undefined
  // Set while a concept for the article can exist without the page knowing it: the composer then makes no new one.
  unknownNode: { kind: 'loading' } | { kind: 'failed'; retry: () => void } | null
  selectedNode: GraphNode | null
  draft: string
  onDraftChange: (draft: string) => void
  saving: boolean
  error: string | null
  onDismiss: () => void
  onSave: (target: QuickNoteTarget, text: string) => Promise<void>
  onSaveToSource?: (nodeIds: Array<string>, text: string) => Promise<void>
}

// Keyboard-docked compact mobile Note composer with full 44×44px Dismiss/Save targets
// and 16px input text (prevents iOS Safari auto-zoom on focus).
export function QuickNoteComposer({
  articleTitle,
  articleNode,
  unknownNode,
  selectedNode,
  draft,
  onDraftChange,
  saving,
  error,
  onDismiss,
  onSave,
  onSaveToSource,
}: ComposerProps) {
  const [targetChoice, setTargetChoice] = useState<'article' | 'selected'>(loadQuickNoteTarget)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [sourceNodeIds, setSourceNodeIds] = useState<Array<string>>([])

  useEffect(() => {
    saveQuickNoteTarget(targetChoice)
  }, [targetChoice])
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const swipeStartY = useRef<number | null>(null)

  const otherSelected = selectedNode && selectedNode.id !== articleNode?.id ? selectedNode : null
  const useSelected = targetChoice === 'selected' && otherSelected !== null

  const resolvedTarget: QuickNoteTarget = useSelected
    ? { kind: 'existing', node: otherSelected }
    : articleNode
      ? { kind: 'existing', node: articleNode }
      : { kind: 'create', articleTitle }

  const blocked = !onSaveToSource && resolvedTarget.kind === 'create' ? unknownNode : null

  const targetName = resolvedTarget.kind === 'existing' ? resolvedTarget.node.term : resolvedTarget.articleTitle
  const canSwitchTarget = !onSaveToSource && otherSelected !== null

  useEffect(() => {
    textareaRef.current?.focus({ preventScroll: true })
  }, [])

  useEffect(() => {
    const el = textareaRef.current
    if (!el) { return }
    el.style.height = 'auto'
    el.style.height = `${Math.min(112, Math.max(44, el.scrollHeight))}px`
  }, [draft])

  async function submit() {
    const text = draft.trim()
    if (!text || saving || blocked) { return }
    if (onSaveToSource) { await onSaveToSource(sourceNodeIds, text) }
    else { await onSave(resolvedTarget, text) }
  }

  return (
    <div className="z-30 flex shrink-0 flex-col border-t bg-card pb-[env(safe-area-inset-bottom)]">
      <div
        className="flex min-h-10 touch-pan-x items-center justify-between gap-2 border-b border-border/60 px-2"
        onPointerDown={(e) => {
          swipeStartY.current = e.clientY
        }}
        onPointerUp={(e) => {
          if (swipeStartY.current !== null && e.clientY - swipeStartY.current > 28) {
            onDismiss()
          }
          swipeStartY.current = null
        }}
        onPointerCancel={() => {
          swipeStartY.current = null
        }}
      >
        {onSaveToSource ? (
          <div className="flex min-h-9 min-w-0 items-center gap-1.5 px-1 text-xs text-muted-foreground">
            <span className="shrink-0">Note on this page</span>
            <ConceptCombobox value={sourceNodeIds} onChange={setSourceNodeIds} />
          </div>
        ) : (
        <button
          type="button"
          disabled={!canSwitchTarget}
          onClick={() => canSwitchTarget && setPickerOpen((o) => !o)}
          className={cn(
            'inline-flex min-h-9 min-w-0 items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground',
            canSwitchTarget && 'hover:bg-muted',
          )}
        >
          <span
            className={cn(
              'size-2 shrink-0 rounded-full',
              resolvedTarget.kind === 'existing' ? 'bg-blue-500' : 'border border-dashed border-muted-foreground',
            )}
          />
          <span className="shrink-0">{resolvedTarget.kind === 'create' && !blocked ? 'Create & note' : 'Note on'}</span>
          <span className="truncate font-semibold text-foreground">{targetName}</span>
          {blocked?.kind === 'loading' && <Loader2Icon aria-label="Loading concepts" className="size-3.5 shrink-0 animate-spin" />}
          {canSwitchTarget && <ChevronDownIcon className="size-3.5 shrink-0 opacity-70" />}
        </button>
        )}
      </div>

      {canSwitchTarget && otherSelected && (pickerOpen || !articleNode) && (
        <div className="flex flex-wrap gap-1.5 border-b border-border/60 bg-muted/40 px-3 py-1.5">
          <button
            type="button"
            aria-pressed={!useSelected}
            onClick={() => {
              setTargetChoice('article')
              setPickerOpen(false)
            }}
            className={cn(
              'min-h-8 rounded-full border px-2.5 text-xs font-medium',
              !useSelected
                ? 'border-transparent bg-primary text-primary-foreground'
                : 'bg-background text-muted-foreground',
            )}
          >
            {articleNode ? articleNode.term : `+ Create “${articleTitle}”`}
          </button>
          <button
            type="button"
            aria-pressed={useSelected}
            onClick={() => {
              setTargetChoice('selected')
              setPickerOpen(false)
            }}
            className={cn(
              'min-h-8 rounded-full border px-2.5 text-xs font-medium',
              useSelected
                ? 'border-transparent bg-primary text-primary-foreground'
                : 'bg-background text-muted-foreground',
            )}
          >
            Attach to: {otherSelected.term}
          </button>
        </div>
      )}

      {error && <p className="px-3 pt-1.5 text-xs text-destructive">{error}</p>}
      {blocked?.kind === 'failed' && (
        <div role="alert" className="flex items-center gap-2 pr-1.5 pl-3 text-xs text-destructive">
          <span className="min-w-0 flex-1">Could not load the concepts, so this note cannot be saved yet.</span>
          <button type="button" onClick={blocked.retry} className="min-h-11 shrink-0 px-2 font-semibold underline">
            Retry
          </button>
        </div>
      )}

      <div className="flex items-end gap-1 p-1.5">
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Hide note composer"
          title="Hide composer"
          className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ChevronDownIcon className="size-5" />
        </button>

        <textarea
          ref={textareaRef}
          rows={1}
          value={draft}
          onChange={(e) => onDraftChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault()
              void submit()
            } else if (e.key === 'Escape') {
              onDismiss()
            }
          }}
          placeholder={
            onSaveToSource
              ? 'Write what you understood from this page…'
              : `Write what you understand about ${targetName} in your own words…`
          }
          className="max-h-28 min-h-11 min-w-0 flex-1 resize-none rounded-[22px] border border-input bg-background px-3.5 py-2.5 text-base leading-snug outline-none placeholder:text-muted-foreground focus-visible:border-ring"
        />

        <button
          type="button"
          disabled={!draft.trim() || saving || blocked !== null}
          onClick={() => void submit()}
          aria-label={!onSaveToSource && resolvedTarget.kind === 'create' && !blocked ? 'Create node and save note' : 'Save note'}
          className="inline-flex size-11 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground hover:bg-primary/90 disabled:pointer-events-none disabled:opacity-35"
        >
          {saving ? <Loader2Icon className="size-4 animate-spin" /> : <ArrowUpIcon className="size-5" />}
        </button>
      </div>
    </div>
  )
}
