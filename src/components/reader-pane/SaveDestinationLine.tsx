import { ChevronDownIcon } from 'lucide-react'
import { SaveDestinationPopover } from '@/components/reader-pane/SaveDestinationPopover'
import type { SavePanelProps } from '@/components/reader-pane/SaveDestinationPopover'
import { destinationLabel, domainNames, savedToText } from '@/components/reader-pane/useSaveSource'
import { cn } from '@/lib/utils'

/** The phone reader's line under the title: "Saves to <place>", then "Saved to <place> in <domain>". */
export function SaveDestinationLine(panel: SavePanelProps) {
  const { destination } = panel.save
  if (!destination) { return null }
  const label = destinationLabel(destination)
  const saved = destination.kind === 'saved'
  const names = saved && destination.concepts.length === 1 ? domainNames(panel.domains, destination.concepts[0].id) : ''

  return (
    <div className="not-prose mb-1.5 flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-sm">
      <span className={cn('shrink-0', saved ? 'text-green-700 dark:text-green-400' : 'text-muted-foreground')}>
        {saved ? 'Saved to' : 'Saves to'}
      </span>
      <SaveDestinationPopover align="start" {...panel}>
        <button
          type="button"
          aria-label={saved ? savedToText(destination.concepts, panel.domains) : `Saves to ${label}. Choose where to save`}
          // The ::after box makes the touch target 44px tall.
          className="relative inline-flex h-8 max-w-56 min-w-0 items-center gap-1 rounded-md border px-2 font-medium outline-none after:absolute after:-inset-x-1 after:-inset-y-1.5 focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          <span className="truncate">{label}</span>
          <ChevronDownIcon className="size-4 shrink-0 text-muted-foreground" />
        </button>
      </SaveDestinationPopover>
      {names && <span className="min-w-0 truncate text-muted-foreground">in {names}</span>}
    </div>
  )
}
