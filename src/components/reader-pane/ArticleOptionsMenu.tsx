import { EllipsisIcon, ExternalLinkIcon, RefreshCwIcon, ShieldCheckIcon } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { DropdownMenu } from 'radix-ui'
import type { Article } from '@/api'
import { Button } from '@/components/ui/button'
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

interface Origin {
  text: string
  // The exact time and the file name or address.
  title: string
}

function originOf(article: Article): Origin {
  const at = new Date(article.fetchedAt).toLocaleString()
  if (article.pdfMeta) {
    const { filename, parser } = article.pdfMeta
    return {
      text: `PDF · ${pdfPagesLabel(article.pdfMeta)} · ${parser === 'http_sidecar' ? 'OCR' : 'text layer'} · ${formatDay(article.fetchedAt)}`,
      title: `Uploaded ${at}${filename ? ` from ${filename}` : ''}`,
    }
  }
  return {
    text: `Captured from ${article.siteName || hostOf(article.canonicalUrl)} · ${formatDay(article.fetchedAt)}`,
    title: `Saved ${at} from ${article.canonicalUrl}`,
  }
}

function ItemText({ icon: Icon, label, detail }: { icon: LucideIcon; label: string; detail?: string }) {
  return (
    <>
      <Icon className="size-4 shrink-0" />
      <span className="min-w-0 wrap-anywhere">
        {label}
        {detail && <span className="block text-xs text-muted-foreground">{detail}</span>}
      </span>
    </>
  )
}

/** The ⋯ menu of the open article: where it came from, its refresh, and the sections that correct Notes cite. */
export function ArticleOptionsMenu({
  article,
  source,
  phone,
  verified,
  refreshing,
  onRefresh,
}: {
  article: Article
  source: ReaderSource
  phone: boolean
  verified: VerifiedState
  refreshing: boolean
  onRefresh: () => void
}) {
  const itemClass = cn(
    'flex cursor-default items-center gap-2.5 rounded-md px-2 py-1.5 text-sm outline-none data-[disabled]:opacity-50 data-[highlighted]:bg-muted',
    phone ? 'min-h-11' : 'min-h-9',
  )
  const link = (label: string, origin?: Origin) => (
    <DropdownMenu.Item asChild className={itemClass}>
      <a href={article.canonicalUrl} target="_blank" rel="noopener" title={origin?.title}>
        <ItemText icon={ExternalLinkIcon} label={label} detail={origin?.text} />
      </a>
    </DropdownMenu.Item>
  )

  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Article options"
          title="Article options"
          className={cn('text-muted-foreground', phone && '-mr-3 size-11')}
        >
          <EllipsisIcon />
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={4}
          collisionPadding={12}
          className="z-50 w-64 rounded-xl border bg-popover p-1.5 text-popover-foreground shadow-lg"
        >
          {source.kind === 'wikipedia' ? (
            <>
              {link('Open on Wikipedia')}
              <DropdownMenu.Item
                className={itemClass}
                disabled={refreshing}
                onSelect={onRefresh}
                title={`Fetched from Wikipedia ${new Date(article.fetchedAt).toLocaleString()}${
                  article.revision ? `, revision ${article.revision}` : ''
                }. The reader shows this version until you refresh it.`}
              >
                <ItemText icon={RefreshCwIcon} label="Refresh" detail={`Fetched ${formatDay(article.fetchedAt)}`} />
              </DropdownMenu.Item>
            </>
          ) : (
            link('Open original', source.kind === 'web' ? originOf(article) : undefined)
          )}
          {verified.count > 0 && (
            <DropdownMenu.Item className={itemClass} onSelect={verified.toggle}>
              <ItemText
                icon={ShieldCheckIcon}
                label={`${verified.on ? 'Hide' : 'Show'} verified sections`}
                detail={`${verified.count} cited by your substantiated notes${verified.scoped ? ' on one concept' : ''}`}
              />
            </DropdownMenu.Item>
          )}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}
