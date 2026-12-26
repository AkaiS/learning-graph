import { BookmarkCheckIcon, BookmarkIcon, BookmarkXIcon, Loader2Icon } from 'lucide-react'
import type { ComponentProps } from 'react'
import type { Domain } from '@/api'
import { Button } from '@/components/ui/button'
import { FAILED_TEXT, LOADING_TEXT, destinationLabel, savedToText } from '@/components/reader-pane/useSaveSource'
import type { SaveSource } from '@/components/reader-pane/useSaveSource'
import { cn } from '@/lib/utils'

/** The phone bar's save control: one tap saves to the place named under the title. After that, a tap opens the concept field. */
export function SaveBookmark({ save, domains, onOpenField }: { save: SaveSource; domains: Array<Domain>; onOpenField: () => void }) {
  const { destination, busy, saveToDefault } = save
  if (!destination) { return null }

  function look(): ComponentProps<typeof Button> {
    switch (destination?.kind) {
      case 'saved':
        return {
          'aria-label': savedToText(destination.concepts, domains),
          onClick: onOpenField,
          className: 'text-green-700 dark:text-green-400',
          children: <BookmarkCheckIcon />,
        }
      case 'unsaved':
        return {
          'aria-label': `Save to ${destinationLabel(destination)}`,
          onClick: () => void saveToDefault(),
          children: <BookmarkIcon />,
        }
      case 'failed':
        return {
          'aria-label': `${FAILED_TEXT}. Retry`,
          onClick: destination.retry,
          className: 'text-destructive',
          children: <BookmarkXIcon />,
        }
      default:
        return { 'aria-label': LOADING_TEXT, disabled: true, children: <Loader2Icon className="animate-spin" /> }
    }
  }
  const { className, children, disabled, ...button } = look()

  return (
    <Button variant="ghost" size="icon" {...button} disabled={disabled || busy} className={cn('h-11', className)}>
      {busy ? <Loader2Icon className="animate-spin" /> : children}
    </Button>
  )
}
