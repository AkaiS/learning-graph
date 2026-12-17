import { GlobeIcon, Trash2Icon, XIcon } from 'lucide-react'
import { useState } from 'react'
import { ConceptCombobox } from '@/components/ConceptCombobox'
import { EntryComposer } from '@/components/EntryList'
import { CheckButton, JudgmentView } from '@/components/Judgment'
import type { PassageTarget } from '@/components/Judgment'
import { MathText } from '@/components/MathText'
import { Button } from '@/components/ui/button'
import { saveSourceNote, useSourceNotes } from '@/hooks/useSourceNotes'
import type { NoteSource } from '@/hooks/useSourceNotes'
import { useWebSourceRef } from '@/hooks/useWebSourceRef'
import { cn } from '@/lib/utils'
import { errorMessage } from '../../shared/errorMessage'

interface Props {
  source: NoteSource
  activeDomainId: string | null
  phone: boolean
  onNotesChanged: () => void
  onOpenPassage: (target: PassageTarget) => void
  // An unsaved page became a saved Web Source because a Note was written on it.
  onSaved: (webSourceId: string) => void
  // Absent where the panel cannot be closed (the browser side panel).
  onClose?: () => void
}

/**
 * "Notes on this page": every Note written on the open Web Source, each with its Judgment and
 * linked Concept Nodes, and a composer for a new one. Desktop shows it in the side panel, the
 * phone as a sheet above the tab bar, and the browser extension's side panel below its tab header.
 */
export function SourceNotesPanel({ source, activeDomainId, phone, onNotesChanged, onOpenPassage, onSaved, onClose }: Props) {
  const webSourceId = source.kind === 'web' ? source.id : null
  const ref = useWebSourceRef(webSourceId)
  const { notes, error, checks, checkNote, remove, relink } = useSourceNotes({ webSourceId, onNotesChanged })
  const [draft, setDraft] = useState('')
  const [nodeIds, setNodeIds] = useState<Array<string>>([])
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  async function save() {
    const text = draft.trim()
    if (!text || saving) { return }
    setSaving(true)
    setSaveError(null)
    try {
      const { webSourceId: savedId } = await saveSourceNote({ source, text, nodeIds, activeDomainId, onNotesChanged })
      setDraft('')
      setNodeIds([])
      if (source.kind === 'unsaved') { onSaved(savedId) }
    } catch (error_) {
      setSaveError(errorMessage(error_))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div
      className={cn(
        'flex flex-col bg-card',
        phone ? 'z-30 max-h-[75%] shrink-0 rounded-t-2xl border-t shadow-[0_-8px_24px_-12px_rgb(0_0_0/0.25)]' : 'h-full',
      )}
    >
      <div className="flex items-center gap-2 border-b px-3 py-1.5">
        <GlobeIcon className="size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">Notes on this page</p>
          <p className="truncate text-xs text-muted-foreground">
            {source.kind === 'unsaved' ? 'Not saved yet. Your first note saves the page.' : (ref?.title ?? 'Saved page')}
          </p>
        </div>
        {onClose && (
          <Button size="icon" variant="ghost" className={phone ? 'size-11' : 'size-8'} onClick={onClose} aria-label="Close notes on this page">
            <XIcon />
          </Button>
        )}
      </div>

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
        header={
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <span className="shrink-0">Concepts</span>
            <ConceptCombobox value={nodeIds} onChange={setNodeIds} />
          </div>
        }
        onDraftChange={setDraft}
        onSave={() => void save()}
      />
    </div>
  )
}
