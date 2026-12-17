import { useEffect, useRef, useState } from 'react'
import type { PointerEvent } from 'react'
import { VERDICTS } from '@/components/Judgment'
import type { QuickNoteTarget } from '@/components/QuickNoteComposer'
import type { MobileReaderConfig } from '@/components/ReaderPane'
import { saveQuickNote } from '@/hooks/useNodeEntries'
import { saveSourceNote } from '@/hooks/useSourceNotes'
import type { NoteSource } from '@/hooks/useSourceNotes'
import { isElement } from '@/components/reader-pane/passageHighlight'
import { clearDraft, loadDraft, saveDraft } from '@/lib/persistence'
import { errorMessage } from '../../../shared/errorMessage'

const QUICK_NOTE_DRAFT_KEY = 'quickNote'

export function useQuickNote(
  mobile: MobileReaderConfig | undefined,
  composerOpen: boolean,
  activeDomainId: string | null,
  // Set while a Web Source or preview is open; Notes are then written on it.
  noteSource: NoteSource | null,
  onSourceSaved: (webSourceId: string) => void,
) {
  const [quickDraft, setQuickDraft] = useState(() => loadDraft(QUICK_NOTE_DRAFT_KEY))
  const [quickSaving, setQuickSaving] = useState(false)
  const [quickError, setQuickError] = useState<string | null>(null)
  const [quickStatus, setQuickStatus] = useState<{ text: string; nodeId?: string } | null>(null)
  const statusTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const proseTapStart = useRef<{ x: number; y: number } | null>(null)

  useEffect(() => {
    saveDraft(QUICK_NOTE_DRAFT_KEY, quickDraft)
  }, [quickDraft])

  function showQuickStatus(text: string, nodeId?: string) {
    clearTimeout(statusTimer.current)
    setQuickStatus({ text, nodeId })
    statusTimer.current = setTimeout(() => setQuickStatus(null), 3500)
  }

  useEffect(() => () => clearTimeout(statusTimer.current), [])

  async function handleSaveQuickNote(target: QuickNoteTarget, text: string) {
    if (!mobile) { return }
    setQuickSaving(true)
    setQuickError(null)
    try {
      let nodeId: string
      let createdNodeTerm: string | null = null
      if (target.kind === 'create') {
        const created = await mobile.onCreateNodeForNote(target.articleTitle)
        if (!created) { throw new Error(`Could not add “${target.articleTitle}” to the graph.`) }
        nodeId = created.id
        createdNodeTerm = created.term
      } else {
        nodeId = target.node.id
      }
      await saveQuickNote({
        nodeId,
        text,
        activeDomainId,
        onNotesChanged: mobile.onNotesChanged,
        onJudged: (judgment) => {
          showQuickStatus(`Checked · ${VERDICTS[judgment.verdict].label}`, nodeId)
        },
      })
      clearDraft(QUICK_NOTE_DRAFT_KEY)
      setQuickDraft('')
      mobile.onComposerOpenChange(false)
      showQuickStatus(createdNodeTerm ? `Added “${createdNodeTerm}” · Checking…` : 'Note saved · Checking…')
    } catch (error_) {
      setQuickError(errorMessage(error_))
    } finally {
      setQuickSaving(false)
    }
  }

  async function handleSaveSourceNote(nodeIds: Array<string>, text: string) {
    if (!mobile || !noteSource) { return }
    setQuickSaving(true)
    setQuickError(null)
    try {
      const { webSourceId } = await saveSourceNote({
        source: noteSource,
        text,
        nodeIds,
        activeDomainId,
        onNotesChanged: mobile.onNotesChanged,
        onJudged: (judgment) => showQuickStatus(`Checked · ${VERDICTS[judgment.verdict].label}`, nodeIds[0]),
      })
      clearDraft(QUICK_NOTE_DRAFT_KEY)
      setQuickDraft('')
      mobile.onComposerOpenChange(false)
      showQuickStatus(noteSource.kind === 'unsaved' ? 'Page saved · Note checking…' : 'Note saved · Checking…')
      if (noteSource.kind === 'unsaved') { onSourceSaved(webSourceId) }
    } catch (error_) {
      setQuickError(errorMessage(error_))
    } finally {
      setQuickSaving(false)
    }
  }

  function openComposer() {
    setQuickError(null)
    mobile?.onComposerOpenChange(true)
  }

  const proseTapHandlers = {
    onPointerDown: (e: PointerEvent) => {
      if (!composerOpen) { return }
      if (isElement(e.target) && e.target.closest('a, button')) { return }
      proseTapStart.current = { x: e.clientX, y: e.clientY }
    },
    onPointerUp: (e: PointerEvent) => {
      if (!composerOpen || !proseTapStart.current) { return }
      const dist = Math.hypot(e.clientX - proseTapStart.current.x, e.clientY - proseTapStart.current.y)
      proseTapStart.current = null
      if (dist < 8 && !window.getSelection()?.toString().trim()) {
        mobile?.onComposerOpenChange(false)
      }
    },
    onPointerCancel: () => {
      proseTapStart.current = null
    },
  }

  return {
    quickDraft,
    setQuickDraft,
    quickSaving,
    quickError,
    quickStatus,
    clearQuickStatus: () => setQuickStatus(null),
    handleSaveQuickNote,
    handleSaveSourceNote,
    openComposer,
    proseTapHandlers,
  }
}
