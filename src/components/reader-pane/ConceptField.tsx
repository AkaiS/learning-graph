import { CheckIcon, Loader2Icon } from 'lucide-react'
import type { ComponentProps, ReactNode } from 'react'
import { ConceptPicker, LoadError } from '@/components/reader-pane/ConceptPicker'
import type { ConceptPickerProps } from '@/components/reader-pane/ConceptPicker'
import { LOADING_TEXT, savedToText } from '@/components/reader-pane/useSaveSource'

/** The phone's line under the title: where the article is saved. A tap turns it into the field that changes the place. */
export function ConceptField({ menu, ...props }: ConceptPickerProps & { menu: ReactNode }) {
  const { field, save, domains } = props
  const { destination } = save
  if (!destination) { return null }
  if (field.view !== 'closed') { return <ConceptPicker {...props} /> }

  const opens = { ref: field.lineRef, onClick: field.showConcepts }
  function line() {
    switch (destination?.kind) {
      case 'failed':
        return <LoadError retry={destination.retry} />
      case 'saved':
        return destination.concepts.length > 0 ? (
          <Line {...opens} aria-label={savedToText(destination.concepts, domains)}>
            <Saved />
            <span className="truncate font-semibold">{destination.concepts.map((n) => n.term).join(', ')}</span>
          </Line>
        ) : (
          <Line {...opens} aria-label="Saved. Add a concept">
            <Saved />
            <span className="text-green-700 dark:text-green-400">Saved</span>
            <span className="truncate text-muted-foreground">Add a concept…</span>
          </Line>
        )
      case 'unsaved':
        return (
          <Line {...opens}>
            <span className="truncate text-muted-foreground">
              {destination.target ? (
                <>Saves to <span className="font-medium text-foreground">{destination.target.term}</span></>
              ) : (
                'Add to a concept…'
              )}
            </span>
          </Line>
        )
      default:
        return (
          <Line disabled aria-label={LOADING_TEXT}>
            <Loader2Icon className="size-4 shrink-0 animate-spin" /> Loading…
          </Line>
        )
    }
  }

  return (
    <div className="not-prose flex items-center gap-2 text-[15px]">
      <div className="min-w-0 flex-1 border-b">{line()}</div>
      {menu}
    </div>
  )
}

function Line(props: ComponentProps<'button'>) {
  return (
    <button
      {...props}
      type="button"
      className="flex min-h-11 w-full min-w-0 items-center gap-1.5 rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:text-muted-foreground"
    />
  )
}

function Saved() {
  return <CheckIcon aria-hidden className="size-4 shrink-0 text-green-700 dark:text-green-400" />
}
