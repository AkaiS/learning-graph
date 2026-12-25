import { CheckIcon, CircleDotIcon, LibraryIcon, Loader2Icon, PlusIcon } from 'lucide-react'
import { Popover } from 'radix-ui'
import { useRef, useState } from 'react'
import type { ComponentProps, ReactElement } from 'react'
import type { Domain } from '@/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { FAILED_TEXT, LOADING_TEXT, domainNames, isKnown } from '@/components/reader-pane/useSaveSource'
import type { KnownDestination, SaveSource } from '@/components/reader-pane/useSaveSource'
import { orderConcepts, useConceptCatalog } from '@/hooks/useConceptCatalog'
import { cn } from '@/lib/utils'

export interface SavePanelProps {
  save: SaveSource
  domains: Array<Domain>
  activeDomainId: string | null
  phone: boolean
  onShowInGraph: (nodeId: string) => void
}

const NO_DOMAIN = ''

const rowClass = (phone: boolean) =>
  cn(
    'flex w-full min-w-0 items-center gap-2.5 rounded-md px-2 py-1 text-left text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-50',
    phone ? 'min-h-11' : 'min-h-9',
  )

/** Stands where a save control names the place, when the place could not be loaded. */
export function SaveLoadError({ retry, phone, className, ...props }: ComponentProps<'div'> & { retry: () => void; phone: boolean }) {
  return (
    <div {...props} className={cn('flex min-w-0 items-center gap-2', className)}>
      <span className="min-w-0 text-destructive">{FAILED_TEXT}</span>
      <Button variant="outline" size="sm" className={cn(phone && 'h-11')} onClick={retry}>
        Retry
      </Button>
    </div>
  )
}

/**
 * The panel that chooses where the article is saved. `children` is the button that opens it, or with `anchorOnly`
 * an element the panel only stays next to: a panel that is open stays open when the place stops being known.
 */
export function SaveDestinationPopover({
  align,
  anchorOnly = false,
  children,
  ...panel
}: SavePanelProps & { align: 'start' | 'end'; anchorOnly?: boolean; children: ReactElement }) {
  const [open, setOpen] = useState(false)
  const contentRef = useRef<HTMLDivElement>(null)
  const { destination } = panel.save
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      {anchorOnly ? (
        <Popover.Anchor asChild>{children}</Popover.Anchor>
      ) : (
        // The first click of a double click can save, which puts this button under the second.
        <Popover.Trigger asChild onClick={(e) => { if (e.detail > 1) { e.preventDefault() } }}>
          {children}
        </Popover.Trigger>
      )}
      <Popover.Portal>
        <Popover.Content
          ref={contentRef}
          align={align}
          sideOffset={6}
          collisionPadding={16}
          aria-label="Where this source is saved"
          // Focus the panel itself: its first field would open the keyboard on a phone.
          onOpenAutoFocus={(e) => {
            e.preventDefault()
            contentRef.current?.focus()
          }}
          className={cn(
            'z-50 flex max-h-[min(28rem,var(--radix-popover-content-available-height))] flex-col rounded-xl border bg-popover p-1.5 text-popover-foreground shadow-lg outline-none',
            panel.phone ? 'w-[calc(100vw-2rem)] max-w-96' : 'w-80',
          )}
        >
          {isKnown(destination) && <SaveDestinationPanel {...panel} destination={destination} onClose={() => setOpen(false)} />}
          {destination?.kind === 'loading' && (
            <p className="flex items-center gap-2 px-2 py-1.5 text-sm text-muted-foreground">
              <Loader2Icon className="size-4 shrink-0 animate-spin" /> {LOADING_TEXT}…
            </p>
          )}
          {destination?.kind === 'failed' && (
            <SaveLoadError
              phone={panel.phone}
              className="justify-between px-2 py-1 text-sm"
              retry={() => {
                // Retry goes away while the reload runs, so the panel takes its focus.
                contentRef.current?.focus()
                destination.retry()
              }}
            />
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}

function SaveDestinationPanel({
  save,
  destination,
  domains,
  activeDomainId,
  phone,
  onShowInGraph,
  onClose,
}: SavePanelProps & { destination: KnownDestination; onClose: () => void }) {
  const catalog = useConceptCatalog()
  const [query, setQuery] = useState('')
  const [newDomainId, setNewDomainId] = useState(activeDomainId)
  const { busy } = save
  const saved = destination.kind === 'saved'
  const boundIds = saved ? destination.source.nodeIds : []
  // The concepts bound when the panel opened stay on top, so no row moves while it is being toggled.
  const [pinnedIds] = useState(() => (saved ? destination.concepts.map((n) => n.id) : []))
  const { nodes } = orderConcepts(catalog, pinnedIds, query)

  function pick(action: Promise<unknown>) {
    void action
    onClose()
  }

  return (
    <>
      <p className="px-2 pt-1 pb-1.5 text-xs text-muted-foreground">
        {!saved ? 'Save to' : boundIds.length > 0 ? 'Saved to' : 'Saved to Sources. Not attached to a concept.'}
      </p>
      {!saved && (
        <button type="button" disabled={busy} className={rowClass(phone)} onClick={() => pick(save.saveToSources())}>
          <LibraryIcon className="size-4 shrink-0" />
          <span className="min-w-0">
            <span className="block">Sources only</span>
            <span className="block text-xs text-muted-foreground">Attach a concept later</span>
          </span>
        </button>
      )}
      {save.canMakeConcept && (
        <div>
          <button type="button" disabled={busy} className={rowClass(phone)} onClick={() => pick(save.makeConcept(newDomainId))}>
            <PlusIcon className="size-4 shrink-0" />
            <span className="truncate">New concept “{save.title}”</span>
          </button>
          {domains.length > 0 && (
            <label className="flex items-center gap-1.5 pr-2 pb-1.5 pl-[2.125rem] text-xs text-muted-foreground">
              in
              <select
                aria-label="Domain for the new concept"
                value={newDomainId ?? NO_DOMAIN}
                onChange={(e) => setNewDomainId(e.target.value === NO_DOMAIN ? null : e.target.value)}
                className={cn(
                  'min-w-0 rounded-md border bg-popover px-1.5 text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
                  phone ? 'h-11 flex-1 text-base' : 'h-7 max-w-full text-xs',
                )}
              >
                {domains.map((d) => (
                  <option key={d.id} value={d.id}>{d.name}</option>
                ))}
                <option value={NO_DOMAIN}>No domain</option>
              </select>
            </label>
          )}
        </div>
      )}
      <div className={cn('pb-1', (!saved || save.canMakeConcept) && 'mt-1 border-t pt-2')}>
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Find a concept"
          aria-label="Find a concept"
          className={phone ? 'h-11 text-base' : 'h-8'}
        />
      </div>
      <ul aria-label="Concepts" className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {nodes.map((n) => {
          const bound = boundIds.includes(n.id)
          const names = domainNames(domains, n.id)
          return (
            <li key={n.id} className="flex items-center">
              <button
                type="button"
                disabled={busy}
                aria-pressed={saved ? bound : undefined}
                className={rowClass(phone)}
                onClick={() => {
                  if (saved) { void save.toggleConcept(n) } else { pick(save.toggleConcept(n)) }
                }}
              >
                {bound ? (
                  <CheckIcon className="size-4 shrink-0 text-green-700 dark:text-green-400" />
                ) : (
                  <CircleDotIcon className="size-4 shrink-0 text-muted-foreground" />
                )}
                <span className="min-w-0">
                  <span className="block truncate">{n.term}</span>
                  {names && <span className="block truncate text-xs text-muted-foreground">{names}</span>}
                </span>
              </button>
              {bound && (
                <button
                  type="button"
                  aria-label={`Show in graph: ${n.term}`}
                  onClick={() => {
                    onClose()
                    onShowInGraph(n.id)
                  }}
                  className={cn(
                    'shrink-0 rounded-md px-2 text-xs text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50',
                    phone ? 'min-h-11' : 'min-h-8',
                  )}
                >
                  Show in graph
                </button>
              )}
            </li>
          )
        })}
        {nodes.length === 0 && (
          <li className="px-2 py-2 text-sm text-muted-foreground">{query.trim() ? 'No concept matches.' : 'No concepts yet.'}</li>
        )}
      </ul>
    </>
  )
}
