import { BookmarkCheckIcon, BookmarkIcon, BookmarkXIcon, Loader2Icon } from 'lucide-react'
import type { ComponentProps } from 'react'
import { Button } from '@/components/ui/button'
import { SaveDestinationPopover } from '@/components/reader-pane/SaveDestinationPopover'
import type { SavePanelProps } from '@/components/reader-pane/SaveDestinationPopover'
import { FAILED_TEXT, LOADING_TEXT, destinationLabel, savedToText } from '@/components/reader-pane/useSaveSource'
import { cn } from '@/lib/utils'

/** The phone bar's save control: one tap saves to the place named under the title. After that, a tap opens the panel. */
export function SaveBookmark(panel: SavePanelProps) {
  const { destination, busy, saveToDefault } = panel.save
  if (!destination) { return null }

  function look(): ComponentProps<typeof Button> {
    switch (destination?.kind) {
      case 'saved':
        return {
          'aria-label': savedToText(destination.concepts, panel.domains),
          className: 'text-green-700 dark:text-green-400',
          children: <BookmarkCheckIcon />,
        }
      case 'unsaved':
        return {
          'aria-label': `Save to ${destinationLabel(destination)}`,
          onClick: () => void saveToDefault({ announce: true }),
          children: <BookmarkIcon />,
        }
      case 'failed':
        return { 'aria-label': FAILED_TEXT, className: 'text-destructive', children: <BookmarkXIcon /> }
      default:
        return { 'aria-label': LOADING_TEXT, disabled: true, children: <Loader2Icon className="animate-spin" /> }
    }
  }
  const { className, children, disabled, ...button } = look()

  return (
    <SaveDestinationPopover align="end" anchorOnly={destination.kind === 'unsaved'} {...panel}>
      <Button variant="ghost" size="icon" {...button} disabled={disabled || busy} className={cn('h-11', className)}>
        {busy ? <Loader2Icon className="animate-spin" /> : children}
      </Button>
    </SaveDestinationPopover>
  )
}
