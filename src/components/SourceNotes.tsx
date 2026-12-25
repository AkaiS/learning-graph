import { Trash2Icon } from 'lucide-react'
import { ConceptCombobox } from '@/components/ConceptCombobox'
import { EntryComposer } from '@/components/EntryList'
import { CheckButton, JudgmentView } from '@/components/Judgment'
import type { PassageTarget } from '@/components/Judgment'
import { MathText } from '@/components/MathText'
import { Button } from '@/components/ui/button'
import { useSourceNotes } from '@/hooks/useSourceNotes'
import { cn } from '@/lib/utils'

/** The Notes on one Web Source, each with its Judgment and linked Concept Nodes, and a composer whose draft the caller holds. */
export function SourceNotes({
  webSourceId,
  draft,
  nodeIds,
  saveError,
  canSave = true,
  phone,
  onDraftChange,
  onNodeIdsChange,
  onSave,
  onNotesChanged,
  onOpenPassage,
}: {
  webSourceId: string | null
  draft: string
  nodeIds: Array<string>
  saveError: string | null
  canSave?: boolean
  phone: boolean
  onDraftChange: (draft: string) => void
  onNodeIdsChange: (nodeIds: Array<string>) => void
  onSave: () => void
  onNotesChanged: () => void
  onOpenPassage: (target: PassageTarget) => void
}) {
  const { notes, error, checks, checkNote, remove, relink } = useSourceNotes({ webSourceId, onNotesChanged })

  return (
    <>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        {error && <p className="text-xs text-destructive">{error}</p>}
        {notes.length === 0 && (
          <p className="text-sm text-muted-foreground">
            No notes on this page yet. Write what you understood, and link it to the concepts it explains.
          </p>
        )}
        {notes.map((note) => (
          <div key={note.id} className="group space-y-1.5 rounded-md border p-3 text-sm">
            <p className="whitespace-pre-wrap"><MathText text={note.text} /></p>
            <ConceptCombobox value={note.nodeIds} onChange={(ids) => relink(note.id, ids)} emptyLabel="Link concepts…" />
            {note.judgment && <JudgmentView judgment={note.judgment} currentClaim={note.text} onOpenPassage={onOpenPassage} />}
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span className="flex items-center gap-2">
                {new Date(note.createdAt).toLocaleString()}
                {(!note.judgment || checks.busy.has(note.id)) && (
                  <CheckButton busy={checks.busy.has(note.id)} error={checks.errors[note.id]} onClick={() => checkNote(note.id)} />
                )}
              </span>
              <Button
                size="icon"
                variant="ghost"
                className={cn('opacity-0 group-hover:opacity-100 pointer-coarse:opacity-100', phone ? 'size-11' : 'size-6')}
                onClick={() => remove(note.id)}
                aria-label="Delete note"
              >
                <Trash2Icon className="size-3" />
              </Button>
            </div>
          </div>
        ))}
      </div>

      <EntryComposer
        draft={draft}
        placeholder="Write what you understood from this page…"
        error={saveError}
        hidden={false}
        disabled={!canSave}
        header={
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <span className="shrink-0">Concepts</span>
            <ConceptCombobox value={nodeIds} onChange={onNodeIdsChange} />
          </div>
        }
        onDraftChange={onDraftChange}
        onSave={onSave}
      />
    </>
  )
}
