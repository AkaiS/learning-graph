import { useEffect, useRef, useState } from 'react'
import { loadQuickNoteOpen, saveQuickNoteOpen } from '@/lib/persistence'
import type { PhoneScreen } from '@/lib/router'

/** The phone reader's concept field: closed, or open on its list of concepts or of Domains. */
export type ConceptFieldView = 'closed' | 'concepts' | 'domains'

/**
 * What takes over the bottom of the phone's reader: the Note composer or the concept field, never both.
 * App holds it, because the nav and DomainDrawer make room for them.
 */
export function usePhoneReaderOverlays({
  screen,
  readerShown,
  article,
}: {
  screen: PhoneScreen
  // The phone shows the reader, and no challenge hides it.
  readerShown: boolean
  // The Wikipedia article the reader is on.
  article: string | null
}) {
  const [composerOpen, setComposerOpen] = useState(loadQuickNoteOpen)
  const [field, setField] = useState<{ article: string; view: Exclude<ConceptFieldView, 'closed'> } | null>(null)

  useEffect(() => {
    saveQuickNoteOpen(composerOpen)
  }, [composerOpen])

  const prevScreen = useRef(screen)
  useEffect(() => {
    if (prevScreen.current === 'reader' && screen !== 'reader') {
      setComposerOpen(false)
    }
    prevScreen.current = screen
  }, [screen])

  const conceptField: ConceptFieldView = readerShown && field?.article === article ? field.view : 'closed'
  // A hidden field is over. Kept, it would open again on the way back.
  if (field && conceptField === 'closed') { setField(null) }

  return {
    composerOpen: readerShown && composerOpen,
    setComposerOpen: (open: boolean) => {
      setComposerOpen(open)
      if (open) { setField(null) }
    },
    conceptField,
    setConceptField: (view: ConceptFieldView) => {
      if (view === 'closed' || article === null) {
        setField(null)
        return
      }
      setField({ article, view })
      setComposerOpen(false)
    },
  }
}
