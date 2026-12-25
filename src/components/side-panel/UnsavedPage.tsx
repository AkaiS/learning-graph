import { Loader2Icon, PlusIcon, RefreshCwIcon } from 'lucide-react'
import { CoursePlaceForm } from '@/components/CoursePlaceForm'
import { Button } from '@/components/ui/button'
import type { PlaceField } from '@/lib/coursePlaceFields'
import { sessionTitle } from '@/lib/pageSessions'
import type { PageSession } from '@/lib/pageSessions'

interface Props {
  session: PageSession
  /** Whether the browser tab shows this page, so it can be read. */
  open: boolean
  canRead: boolean
  onRead: () => void
  /** Asks Chrome for access to the page's site. */
  onAllowSite: () => void
  onEdit: (field: PlaceField, text: string) => void
  onSave: () => void
}

/** A page that is not a Web Source yet: how it was read, its Course Place to correct, and "Save page". */
export function UnsavedPage({ session, open, canRead, onRead, onAllowSite, onEdit, onSave }: Props) {
  const { page, read, fields, saving } = session
  const reading = read.status === 'reading'

  if (!page && !reading && open && !canRead) {
    return (
      <div className="space-y-2">
        <Button size="sm" onClick={onAllowSite}>Read this page</Button>
        <p className="text-xs text-muted-foreground">Chrome will ask to let Learning Graph read this site, and no other.</p>
      </div>
    )
  }

  return (
    <div className="space-y-2">
      {read.status === 'failed' && <p role="alert" className="text-xs text-destructive">{read.message}</p>}
      {!page && !open && <p className="text-sm text-muted-foreground">This page was not read. Go back to it to save it with your note.</p>}
      {page && (
        <>
          {fields && <CoursePlaceForm fields={fields} disabled={saving} onEdit={onEdit} />}
          <p className="text-xs text-muted-foreground">
            Will be saved as <span className="font-medium text-foreground" data-testid="resulting-title">{sessionTitle(session)}</span>
          </p>
        </>
      )}
      <div role="status" className="flex flex-wrap items-center gap-1.5">
        {page && (
          <Button size="sm" onClick={onSave} disabled={saving || reading}>
            {saving ? <Loader2Icon className="animate-spin" /> : <PlusIcon />} {saving ? 'Saving…' : 'Save page'}
          </Button>
        )}
        {reading && (
          <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <Loader2Icon className="size-4 animate-spin" /> Reading this page…
          </span>
        )}
        {!reading && open && (page || read.status === 'failed') && (
          <Button size="sm" variant="outline" onClick={onRead} disabled={saving}>
            <RefreshCwIcon /> Read again
          </Button>
        )}
      </div>
    </div>
  )
}
