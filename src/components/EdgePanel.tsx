import { ArrowLeftRightIcon, ArrowUpIcon, ChevronDownIcon, Loader2Icon, PencilLineIcon, Trash2Icon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api } from '@/api'
import type { GraphEdge, GraphNode, Judgment } from '@/api'
import { CheckButton, JudgmentView, useChecks } from '@/components/Judgment'
import type { PassageTarget } from '@/components/Judgment'
import { MathText } from '@/components/MathText'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { clearDraft, loadDraft, saveDraft } from '@/lib/persistence'
import { cn, isSubmitEnter } from '@/lib/utils'

interface Props {
  edge: GraphEdge
  source: GraphNode
  target: GraphNode
  onDefine: (description: string | null) => Promise<GraphEdge | null>
  onReverse: () => void
  onDelete: () => void
  onOpenPassage: (target: PassageTarget) => void
  onJudged: (judgment: Judgment) => void
  onSelectNode: (id: string) => void
}

function initialEdgeDraft(id: string, description: string | null): string {
  return loadDraft(`edge:${id}`) || (description ?? '')
}

// The edge's definition draft, shared by EdgePanel and the phone EdgeDefineSheet: both
// read and write the same `edge:<id>` draft, and saving a definition runs the check.
function useEdgeDefinition(
  edge: GraphEdge,
  onDefine: (description: string | null) => Promise<GraphEdge | null>,
  onJudged: (judgment: Judgment) => void,
) {
  const draftKey = `edge:${edge.id}`
  const [draft, setDraft] = useState(() => initialEdgeDraft(edge.id, edge.description))
  const [synced, setSynced] = useState({ id: edge.id, description: edge.description })
  if (synced.id !== edge.id || synced.description !== edge.description) {
    setSynced({ id: edge.id, description: edge.description })
    setDraft(synced.id !== edge.id ? initialEdgeDraft(edge.id, edge.description) : (edge.description ?? ''))
  }
  const dirty = draft.trim() !== (edge.description ?? '')
  useEffect(() => {
    if (dirty && draft) { saveDraft(draftKey, draft) }
    else { clearDraft(draftKey) }
  }, [draftKey, draft, dirty])

  const checks = useChecks()
  const checkEdge = () => void checks.check(edge.id, () => api.judgeEdge(edge.id), onJudged)

  async function save() {
    const saved = await onDefine(draft.trim() || null)
    if (saved) { clearDraft(draftKey) }
    if (saved?.description) { void checks.check(saved.id, () => api.judgeEdge(saved.id), onJudged) }
    return saved
  }

  return { draft, setDraft, dirty, save, checks, checkEdge }
}

export function EdgePanel({
  edge,
  source,
  target,
  onDefine,
  onReverse,
  onDelete,
  onOpenPassage,
  onJudged,
  onSelectNode,
}: Props) {
  const { draft, setDraft, dirty, save, checks, checkEdge } = useEdgeDefinition(edge, onDefine, onJudged)

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-1 border-b p-2 text-base font-semibold">
        <button type="button" className="hover:underline" onClick={() => onSelectNode(source.id)}>
          {source.term}
        </button>
        <span className="text-muted-foreground">→</span>
        <button type="button" className="hover:underline" onClick={() => onSelectNode(target.id)}>
          {target.term}
        </button>
        <span
          className={
            edge.description
              ? 'ml-2 rounded bg-muted px-1.5 py-0.5 text-xs font-normal'
              : 'ml-2 rounded border border-dashed px-1.5 py-0.5 text-xs font-normal text-muted-foreground'
          }
        >
          {edge.description ? 'Defined' : 'Not defined yet'}
        </span>
        <EdgeActions edge={edge} onReverse={onReverse} onDelete={onDelete} className="size-7" />
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto p-3 text-sm">
        {/* Nothing about a suggested edge's source is shown: the learner defines it unprompted. */}
        {edge.origin !== 'wikipedia' && <p className="text-xs text-muted-foreground">You drew this edge.</p>}
        {edge.description && (
          <div className="rounded-md border p-3">
            <p className="whitespace-pre-wrap"><MathText text={edge.description} /></p>
            {edge.judgment && (
              <JudgmentView judgment={edge.judgment} currentClaim={edge.description} onOpenPassage={onOpenPassage} />
            )}
            <div className="mt-2">
              <CheckButton busy={checks.busy.has(edge.id)} error={checks.errors[edge.id]} onClick={checkEdge} />
            </div>
          </div>
        )}
      </div>

      <div className="space-y-2 border-t p-2">
        <Textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (isSubmitEnter(e)) {
              e.preventDefault()
              if (dirty) { void save() }
            }
          }}
          placeholder={`How does ${source.term} relate to ${target.term}?`}
          className="max-h-60 min-h-20"
        />
        <div className="flex items-center justify-between">
          <span className="text-xs text-muted-foreground pointer-coarse:invisible">Enter to save · Shift+Enter for a new line</span>
          <Button size="sm" onClick={() => void save()} disabled={!dirty}>
            Save
          </Button>
        </div>
      </div>
    </div>
  )
}

function EdgeActions({
  edge,
  onReverse,
  onDelete,
  className,
}: {
  edge: GraphEdge
  onReverse: () => void
  onDelete: () => void
  className: string
}) {
  const suggested = edge.origin === 'wikipedia'
  return (
    <div className="ml-auto flex shrink-0 gap-1">
      <Button size="icon" variant="ghost" className={className} onClick={onReverse} title="Reverse direction" aria-label="Reverse direction">
        <ArrowLeftRightIcon />
      </Button>
      <Button
        size="icon"
        variant="ghost"
        className={className}
        title={suggested ? 'Dismiss this suggestion' : 'Delete edge'}
        aria-label={suggested ? 'Dismiss this suggestion' : 'Delete edge'}
        onClick={() => {
          const what = suggested ? 'Dismiss this suggested edge? It will not be suggested again.' : 'Delete this edge?'
          if (window.confirm(what)) { onDelete() }
        }}
      >
        <Trash2Icon />
      </Button>
    </div>
  )
}

// The phone Graph screen's Define/Edit button in the selection toolbar while an edge is selected.
export function EdgeDefineButton({ edgeId, defined, onClick }: { edgeId: string; defined: boolean; onClick: () => void }) {
  const hasDraft = !!loadDraft(`edge:${edgeId}`)
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={defined ? 'Edit definition' : 'Define connection'}
      className={cn(
        'inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-xs font-medium',
        defined ? 'bg-card text-foreground' : 'border-transparent bg-primary text-primary-foreground',
      )}
    >
      <PencilLineIcon className="size-4 shrink-0" />
      <span>{defined ? 'Edit' : 'Define'}</span>
      {hasDraft && <span className="size-2 rounded-full bg-amber-500" aria-hidden />}
    </button>
  )
}

interface SheetProps {
  edge: GraphEdge
  source: GraphNode
  target: GraphNode
  onDefine: (description: string | null) => Promise<GraphEdge | null>
  onJudged: (judgment: Judgment) => void
  onOpenPassage: (target: PassageTarget) => void
  onReverse: () => void
  onDelete: () => void
  onDismiss: () => void
}

// The phone define sheet, docked at the bottom of the Graph screen like QuickNoteComposer,
// so the graph stays in view. It stays open after saving to show the check. It is the only
// edge view on phone; the Selection screen shows EdgePanel on desktop only.
export function EdgeDefineSheet({
  edge,
  source,
  target,
  onDefine,
  onJudged,
  onOpenPassage,
  onReverse,
  onDelete,
  onDismiss,
}: SheetProps) {
  const { draft, setDraft, dirty, save, checks, checkEdge } = useEdgeDefinition(edge, onDefine, onJudged)
  const [saving, setSaving] = useState(false)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const swipeStartY = useRef<number | null>(null)

  useEffect(() => {
    textareaRef.current?.focus({ preventScroll: true })
  }, [edge.id])

  async function submit() {
    if (!dirty || saving) { return }
    setSaving(true)
    try { await save() } finally { setSaving(false) }
  }

  return (
    <div className="z-30 flex max-h-[70%] shrink-0 flex-col rounded-t-2xl border-t bg-card shadow-[0_-8px_24px_-12px_rgb(0_0_0/0.25)]">
      <div
        className="touch-pan-x px-3 pt-1.5 pb-2"
        onPointerDown={(e) => { swipeStartY.current = e.clientY }}
        onPointerUp={(e) => {
          if (swipeStartY.current !== null && e.clientY - swipeStartY.current > 28) { onDismiss() }
          swipeStartY.current = null
        }}
        onPointerCancel={() => { swipeStartY.current = null }}
      >
        <div className="mx-auto mb-1.5 h-1 w-9 rounded-full bg-muted-foreground/30" aria-hidden />
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <p className="text-xs text-muted-foreground">{edge.description ? 'Edit the connection' : 'Define the connection'}</p>
            <p className="truncate text-sm font-semibold">
              {source.term} <span className="font-normal text-muted-foreground">→</span> {target.term}
            </p>
          </div>
          <EdgeActions edge={edge} onReverse={onReverse} onDelete={onDelete} className="size-9" />
        </div>
      </div>

      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 text-sm empty:hidden">
        {edge.description && !dirty && (checks.busy.has(edge.id) || checks.errors[edge.id] || edge.judgment) && (
          <div className="rounded-md border p-2.5">
            {edge.judgment && (
              <JudgmentView judgment={edge.judgment} currentClaim={edge.description} onOpenPassage={onOpenPassage} />
            )}
            {(checks.busy.has(edge.id) || checks.errors[edge.id]) && (
              <CheckButton busy={checks.busy.has(edge.id)} error={checks.errors[edge.id]} onClick={checkEdge} />
            )}
          </div>
        )}
      </div>

      <div className="flex items-end gap-1 p-1.5">
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Hide define sheet"
          className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <ChevronDownIcon className="size-5" />
        </button>
        <Textarea
          ref={textareaRef}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault()
              void submit()
            } else if (e.key === 'Escape') {
              onDismiss()
            }
          }}
          placeholder={`How does ${source.term} relate to ${target.term}?`}
          className="max-h-[30vh] min-h-22 min-w-0 flex-1 resize-none rounded-2xl px-3.5 py-2.5 text-base leading-snug"
        />
        <button
          type="button"
          disabled={!dirty || saving}
          onClick={() => void submit()}
          aria-label="Save definition"
          className="inline-flex size-11 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground hover:bg-primary/90 disabled:pointer-events-none disabled:opacity-35"
        >
          {saving ? <Loader2Icon className="size-4 animate-spin" /> : <ArrowUpIcon className="size-5" />}
        </button>
      </div>
    </div>
  )
}
