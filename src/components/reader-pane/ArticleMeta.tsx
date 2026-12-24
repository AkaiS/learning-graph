import { ExternalLinkIcon, Loader2Icon, MessageSquareTextIcon, RefreshCwIcon, SaveIcon } from 'lucide-react'
import type { Article } from '@/api'
import { VerifiedToggle } from '@/components/VerifiedToggle'
import type { VerifiedState } from '@/components/VerifiedToggle'
import { pdfPagesLabel } from '@/lib/pdfPages'
import type { ReaderSource } from '@/lib/router'
import { cn } from '@/lib/utils'

function formatDay(iso: string): string {
  const d = new Date(iso)
  return d.toDateString() === new Date().toDateString()
    ? `today ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
    : d.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })
}

function hostOf(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

// The negative margin lines the text up with the lines above and below; the padding is for the hover shape.
const linkButton = '-mx-1 flex items-center gap-1 rounded px-1 hover:bg-muted hover:text-foreground disabled:opacity-50'

export function ArticleMeta({
  article,
  source,
  phone,
  verified,
  refreshing,
  refreshNote,
  onRefresh,
  saving,
  onSave,
  notesOpen,
  onToggleNotes,
}: {
  article: Article
  source: ReaderSource
  phone: boolean
  verified: VerifiedState
  refreshing: boolean
  refreshNote: string | null
  onRefresh: () => void
  saving: boolean
  onSave: () => void
  notesOpen: boolean
  onToggleNotes: () => void
}) {
  const web = source.kind !== 'wikipedia'
  return (
    <div className="not-prose mb-6 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground">
      {source.kind === 'wikipedia' && (
        <>
          <span
            title={`Fetched from Wikipedia ${new Date(article.fetchedAt).toLocaleString()}${
              article.revision ? `, revision ${article.revision}` : ''
            }. The reader shows this version until you refresh it.`}
          >
            Fetched · {formatDay(article.fetchedAt)}
          </span>
          <button type="button" className={linkButton} onClick={onRefresh} disabled={refreshing} title="Fetch the current version from Wikipedia">
            <RefreshCwIcon className={refreshing ? 'size-3 animate-spin' : 'size-3'} />
            {refreshing ? 'Refreshing…' : 'Refresh'}
          </button>
        </>
      )}
      {source.kind === 'web' && article.pdfMeta && (
        <span title={`Uploaded ${new Date(article.fetchedAt).toLocaleString()}${article.pdfMeta.filename ? ` from ${article.pdfMeta.filename}` : ''}`}>
          PDF · {pdfPagesLabel(article.pdfMeta)} · {article.pdfMeta.parser === 'http_sidecar' ? 'OCR' : 'text layer'} · {formatDay(article.fetchedAt)}
        </span>
      )}
      {source.kind === 'web' && !article.pdfMeta && (
        <span title={`Saved ${new Date(article.fetchedAt).toLocaleString()} from ${article.canonicalUrl}`}>
          Captured from {article.siteName || hostOf(article.canonicalUrl)} · {formatDay(article.fetchedAt)}
        </span>
      )}
      {source.kind === 'preview' && (
        <>
          <span>Not saved</span>
          <button type="button" className={cn(linkButton, 'font-medium text-foreground')} onClick={onSave} disabled={saving} title="Save this page as a Web Source">
            {saving ? <Loader2Icon className="size-3 animate-spin" /> : <SaveIcon className="size-3" />}
            {saving ? 'Saving…' : 'Save'}
          </button>
        </>
      )}
      <a className={linkButton} href={article.canonicalUrl} target="_blank" rel="noopener">
        <ExternalLinkIcon className="size-3" /> {web ? 'Open original' : 'Open on Wikipedia'}
      </a>
      {!phone && <VerifiedToggle verified={verified} phone={false} />}
      {refreshNote && <span>· {refreshNote}</span>}
      {source.kind === 'web' && article.pdfMeta && article.pdfMeta.warnings.length > 0 && (
        <span className="w-full text-amber-700 dark:text-amber-400" title={article.pdfMeta.warnings.join('\n')}>
          {article.pdfMeta.warnings[0]}
          {article.pdfMeta.warnings.length > 1 && ` (+${article.pdfMeta.warnings.length - 1} more)`}
        </span>
      )}
      {phone && (
        <span className="flex w-full items-center gap-1.5 pt-1 empty:hidden">
          <VerifiedToggle verified={verified} phone />
          {web && (
            <button
              type="button"
              aria-pressed={notesOpen}
              onClick={onToggleNotes}
              className={cn(
                'inline-flex min-h-11 items-center gap-1 rounded-full border px-3 text-xs font-medium',
                notesOpen ? 'bg-secondary text-foreground' : 'text-muted-foreground',
              )}
            >
              <MessageSquareTextIcon className="size-3.5" /> Notes on this page
            </button>
          )}
        </span>
      )}
    </div>
  )
}
