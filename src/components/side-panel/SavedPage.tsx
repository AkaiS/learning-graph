import { ExternalLinkIcon, PencilIcon } from 'lucide-react'
import { useState } from 'react'
import type { WebSourceSummary } from '@/api'
import { CoursePlaceEditor } from '@/components/CoursePlaceEditor'
import { Button } from '@/components/ui/button'
import { VerifiedToggle } from '@/components/VerifiedToggle'
import { unitLabel } from '@/lib/courseOutline'
import type { useLiveQuotes } from './useLiveQuotes'

/** A page that is a Web Source: its Course Place, and its verified quotes on the live page. */
export function SavedPage({
  source,
  quotes: { verified, live, error },
  open,
  onOpenApp,
  onCorrected,
}: {
  source: WebSourceSummary
  quotes: ReturnType<typeof useLiveQuotes>
  /** Whether the browser tab shows this page, so its quotes can be painted. */
  open: boolean
  onOpenApp: (path: string) => void
  onCorrected: (source: WebSourceSummary) => void
}) {
  const [editing, setEditing] = useState(false)
  const place = source.coursePlace
  const rows = place
    ? [
        ['Course', place.course],
        ['Chapter', unitLabel(place.chapter)],
        ['Lesson', unitLabel(place.lesson)],
        ['Page', String(place.page ?? '')],
      ].filter(([, text]) => text)
    : []
  const path = `/?src=${encodeURIComponent(source.id)}`

  if (place && editing) {
    return (
      <CoursePlaceEditor
        id={source.id}
        place={place}
        onSaved={(saved) => {
          setEditing(false)
          onCorrected(saved)
        }}
        onCancel={() => setEditing(false)}
      />
    )
  }

  return (
    <div className="space-y-2">
      {rows.length > 0 && (
        <dl aria-label="Place in the course" className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 text-xs">
          {rows.map(([name, text]) => (
            <div key={name} className="contents">
              <dt className="text-muted-foreground">{name}</dt>
              <dd className="min-w-0 break-words">{text}</dd>
            </div>
          ))}
        </dl>
      )}
      <div className="flex flex-wrap items-center gap-1.5">
        <Button size="sm" variant="outline" onClick={() => onOpenApp(`${path}#read`)}>
          <ExternalLinkIcon /> Open in Learning Graph
        </Button>
        {place && (
          <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
            <PencilIcon /> Edit details
          </Button>
        )}
        {open && <VerifiedToggle verified={verified} phone={false} className="h-8" />}
      </div>
      {open && live && live.found < live.total && (
        <p className="text-xs text-muted-foreground">
          {live.found} of {live.total} found on the live page ·{' '}
          <button
            type="button"
            className="font-medium text-foreground underline-offset-2 hover:underline"
            onClick={() => onOpenApp(`${path}&verified=all#read`)}
          >
            Open the saved copy
          </button>
        </p>
      )}
      {open && error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </div>
  )
}
