import { ArrowLeftRightIcon, BookOpenIcon, Trash2Icon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '@/api'
import type { GraphEdge, GraphNode, Judgment } from '@/api'
import { CheckButton, JudgmentView, useChecks } from '@/components/Judgment'
import type { PassageTarget } from '@/components/Judgment'
import { MathText } from '@/components/MathText'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { clearDraft, loadDraft, saveDraft } from '@/lib/persistence'
import { isSubmitEnter } from '@/lib/utils'

interface Props {
  edge: GraphEdge
  source: GraphNode
  target: GraphNode
  // Resolves to the saved edge, or null if saving failed.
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
  const draftKey = `edge:${edge.id}`
  const [draft, setDraft] = useState(() => initialEdgeDraft(edge.id, edge.description))
  // Reset the draft when the edge or its saved description changes (adjusting state during render).
  const [synced, setSynced] = useState({ id: edge.id, description: edge.description })
  if (synced.id !== edge.id || synced.description !== edge.description) {
    setSynced({ id: edge.id, description: edge.description })
    setDraft(synced.id !== edge.id ? initialEdgeDraft(edge.id, edge.description) : (edge.description ?? ''))
  }
  const evidenceArticle = edge.origin === 'wikipedia' ? edge.evidenceArticle : null

  const dirty = draft.trim() !== (edge.description ?? '')
  useEffect(() => {
    if (dirty && draft) { saveDraft(draftKey, draft) }
    else { clearDraft(draftKey) }
  }, [draftKey, draft, dirty])

  const checks = useChecks()
  const checkEdge = () => void checks.check(edge.id, () => api.judgeEdge(edge.id), onJudged)

  // Saving a description checks it against the sources right away.
  async function save() {
    const saved = await onDefine(draft.trim() || null)
    if (saved) { clearDraft(draftKey) }
    if (saved?.description) { void checks.check(saved.id, () => api.judgeEdge(saved.id), onJudged) }
  }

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
        <div className="ml-auto flex gap-1">
          <Button size="icon" variant="ghost" className="size-7" onClick={onReverse} title="Reverse direction">
            <ArrowLeftRightIcon />
          </Button>
          <Button
            size="icon"
            variant="ghost"
            className="size-7"
            title={edge.origin === 'wikipedia' ? 'Dismiss this suggestion' : 'Delete edge'}
            onClick={() => {
              const what = edge.origin === 'wikipedia' ? 'Dismiss this suggested edge? It will not be suggested again.' : 'Delete this edge?'
              if (window.confirm(what)) { onDelete() }
            }}
          >
            <Trash2Icon />
          </Button>
        </div>
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto p-3 text-sm">
        {evidenceArticle ? (
          <div>
            <p className="text-xs text-muted-foreground">
              Suggested because the {evidenceArticle} article links to {target.term}:
            </p>
            <blockquote className="mt-1 border-l-2 pl-2 text-xs text-muted-foreground">
              “<MathText text={edge.evidenceQuote ?? ''} />”
              <button
                type="button"
                className="mt-1 flex items-center gap-1 hover:text-foreground"
                onClick={() => onOpenPassage({ articleTitle: evidenceArticle, quote: edge.evidenceQuote ?? '' })}
              >
                <BookOpenIcon className="size-3" />
                {evidenceArticle}
              </button>
            </blockquote>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">You drew this edge.</p>
        )}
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
