import { BookmarkCheckIcon, BookmarkIcon, ChevronDownIcon, Loader2Icon } from 'lucide-react'
import { useRef } from 'react'
import { Button } from '@/components/ui/button'
import { SaveDestinationPopover, SaveLoadError } from '@/components/reader-pane/SaveDestinationPopover'
import type { SavePanelProps } from '@/components/reader-pane/SaveDestinationPopover'
import { LOADING_TEXT, destinationLabel, savedToText } from '@/components/reader-pane/useSaveSource'

const LABEL = 'max-w-32 truncate @[40rem]:max-w-48'

/** The desktop bar's save control: "Save to <place>" with an arrow, then one quiet button that names the place. */
export function SaveButton(panel: SavePanelProps) {
  const { destination, busy, saveToDefault } = panel.save
  const triggerRef = useRef<HTMLButtonElement>(null)
  if (!destination) { return null }

  function trigger() {
    switch (destination?.kind) {
      case 'failed':
        return <SaveLoadError role="alert" phone={false} retry={destination.retry} className="max-w-60 text-xs leading-tight" />
      case 'saved': {
        const savedTo = savedToText(destination.concepts, panel.domains)
        return (
          <Button
            ref={triggerRef}
            variant="ghost"
            size="sm"
            aria-label={savedTo}
            title={savedTo}
            className="text-green-700 hover:text-green-800 dark:text-green-400 dark:hover:text-green-300"
          >
            <BookmarkCheckIcon />
            <span className={LABEL}>{destinationLabel(destination)}</span>
            <ChevronDownIcon />
          </Button>
        )
      }
      case 'unsaved':
        return (
          <Button
            ref={triggerRef}
            size="sm"
            aria-label="Choose where to save"
            title="Choose where to save"
            className="rounded-l-none border-l border-primary-foreground/25 has-[>svg]:px-1.5"
          >
            <ChevronDownIcon />
          </Button>
        )
      default:
        return (
          <Button ref={triggerRef} variant="ghost" size="sm" disabled aria-label={LOADING_TEXT} title={LOADING_TEXT}>
            <Loader2Icon className="animate-spin" />
            Loading…
          </Button>
        )
    }
  }

  return (
    <div className="flex shrink-0">
      {destination.kind === 'unsaved' && (
        <Button
          size="sm"
          className="rounded-r-none"
          disabled={busy}
          title={`Save to ${destinationLabel(destination)}`}
          onClick={() => {
            // Saving removes this button and keeps the other one, which then names the place.
            triggerRef.current?.focus()
            void saveToDefault()
          }}
        >
          {busy ? <Loader2Icon className="animate-spin" /> : <BookmarkIcon />}
          <span className={LABEL}>
            <span className="font-normal opacity-70">Save to</span> {destinationLabel(destination)}
          </span>
        </Button>
      )}
      <SaveDestinationPopover align="end" anchorOnly={destination.kind === 'failed'} {...panel}>
        {trigger()}
      </SaveDestinationPopover>
    </div>
  )
}
