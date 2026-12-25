import { useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { MobileReaderConfig } from '@/components/ReaderPane'

/** Opens, switches and closes the phone's concept field. App holds the view, see usePhoneReaderOverlays. */
export function useConceptField(mobile: MobileReaderConfig | undefined) {
  const inputRef = useRef<HTMLInputElement>(null)
  const lineRef = useRef<HTMLButtonElement>(null)
  const domainListRef = useRef<HTMLUListElement>(null)
  // Below the article, where the Domain bar goes.
  const [barSlot, setBarSlot] = useState<HTMLElement | null>(null)

  // iOS opens the keyboard only for a focus inside the tap handler, so the render that brings the input runs there too.
  function show(view: MobileReaderConfig['conceptField'], focused: { current: HTMLElement | null }) {
    flushSync(() => mobile?.onConceptFieldChange(view))
    focused.current?.focus({ preventScroll: true })
  }

  return {
    view: mobile?.conceptField ?? 'closed',
    inputRef,
    lineRef,
    domainListRef,
    barSlot,
    setBarSlot,
    showConcepts: () => show('concepts', inputRef),
    // The focus leaves the input, so the keyboard hides.
    showDomains: () => show('domains', domainListRef),
    close: () => mobile?.onConceptFieldChange('closed'),
    closeFromKeyboard: () => show('closed', lineRef),
  }
}

export type ConceptFieldControl = ReturnType<typeof useConceptField>
