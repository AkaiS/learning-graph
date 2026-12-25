import { Loader2Icon, MessageSquareTextIcon, SaveIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import type { Article } from '@/api'
import { VerifiedToggle } from '@/components/VerifiedToggle'
import type { VerifiedState } from '@/components/VerifiedToggle'
import type { ReaderSource } from '@/lib/router'
import { cn } from '@/lib/utils'

/** What the reader must see about the open article without opening its menu. Nothing when all is as usual. */
export function ArticleMeta({
  article,
  source,
  phone,
  verified,
  refreshing,
  refreshNote,
  saving,
  onSave,
  notes,
  menu,
}: {
  article: Article
  source: ReaderSource
  phone: boolean
  verified: VerifiedState
  refreshing: boolean
  refreshNote: string | null
  saving: boolean
  onSave: () => void
  // Phone only: the button of a page that has its own Notes.
  notes: { open: boolean; onToggle: () => void } | null
  // The article's ⋯ menu, when no line above this one holds it.
  menu: ReactNode
}) {
  const showVerified = verified.on && verified.count > 0
  const warnings = (source.kind === 'web' && article.pdfMeta?.warnings) || []
  if (source.kind !== 'preview' && !showVerified && !refreshing && !refreshNote && warnings.length === 0 && !notes && !menu) { return null }

  return (
    <div className="not-prose flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground">
      {source.kind === 'preview' && (
        <>
          <span>Not saved</span>
          <button
            type="button"
            // The negative margin lines the text up with the lines above and below; the padding is for the hover shape.
            className="-mx-1 flex items-center gap-1 rounded px-1 font-medium text-foreground hover:bg-muted disabled:opacity-50"
            onClick={onSave}
            disabled={saving}
            title="Save this page as a Web Source"
          >
            {saving ? <Loader2Icon className="size-3 animate-spin" /> : <SaveIcon className="size-3" />}
            {saving ? 'Saving…' : 'Save'}
          </button>
        </>
      )}
      {showVerified && <VerifiedToggle verified={verified} phone={phone} />}
      {refreshing && (
        <span role="status" className="flex items-center gap-1">
          <Loader2Icon className="size-3 animate-spin" /> Refreshing…
        </span>
      )}
      {refreshNote && <span role="status">{refreshNote}</span>}
      {notes && (
        <button
          type="button"
          aria-pressed={notes.open}
          onClick={notes.onToggle}
          className={cn(
            'inline-flex min-h-11 items-center gap-1 rounded-full border px-3 font-medium',
            notes.open && 'bg-secondary text-foreground',
          )}
        >
          <MessageSquareTextIcon className="size-3.5" /> Notes on this page
        </button>
      )}
      {menu && <span className="ml-auto">{menu}</span>}
      {warnings.length > 0 && (
        <span className="w-full text-amber-700 dark:text-amber-400" title={warnings.join('\n')}>
          {warnings[0]}
          {warnings.length > 1 && ` (+${warnings.length - 1} more)`}
        </span>
      )}
    </div>
  )
}
