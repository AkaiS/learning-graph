import { GlobeIcon, XIcon } from 'lucide-react'
import { useState } from 'react'
import type { PassageTarget } from '@/components/Judgment'
import { SourceNotes } from '@/components/SourceNotes'
import { Button } from '@/components/ui/button'
import { saveSourceNote } from '@/hooks/useSourceNotes'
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
  onPreviewSaved: (previewUrl: string, webSourceId: string) => void
  onClose: () => void
}

/**
 * "Notes on this page": every Note written on the open Web Source, each with its Judgment and
 * linked Concept Nodes, and a composer for a new one. Desktop shows it in the side panel, and the
 * phone shows it as a sheet above the tab bar.
 */
export function SourceNotesPanel({ source, activeDomainId, phone, onNotesChanged, onOpenPassage, onPreviewSaved, onClose }: Props) {
  const webSourceId = source.kind === 'web' ? source.id : null
  const ref = useWebSourceRef(webSourceId)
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
      if (source.kind === 'unsaved') { onPreviewSaved(source.previewUrl, savedId) }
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
        <Button size="icon" variant="ghost" className={phone ? 'size-11' : 'size-8'} onClick={onClose} aria-label="Close notes on this page">
          <XIcon />
        </Button>
      </div>

      <SourceNotes
        webSourceId={webSourceId}
        draft={draft}
        nodeIds={nodeIds}
        saveError={saveError}
        phone={phone}
        onDraftChange={setDraft}
        onNodeIdsChange={setNodeIds}
        onSave={() => void save()}
        onNotesChanged={onNotesChanged}
        onOpenPassage={onOpenPassage}
      />
    </div>
  )
}
