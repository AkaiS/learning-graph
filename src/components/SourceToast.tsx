import { CheckIcon, ChevronDownIcon, PlusIcon } from 'lucide-react'
import { Popover } from 'radix-ui'
import { useEffect, useEffectEvent, useState } from 'react'
import type { Domain, Source } from '@/api'
import { SourceConcepts } from '@/components/SourceConcepts'
import { useConceptCatalog } from '@/hooks/useConceptCatalog'
import { cn } from '@/lib/utils'

const TOAST_MS = 6000

export interface AddedConcept {
  nodeId: string
  term: string
  domainId: string | null
  // True once the concept was made the center of its own new domain from this toast.
  ownDomain?: boolean
}

// Ends the toast after TOAST_MS. The clock stops while `paused` and restarts whenever `restartKey` changes.
function useToastTimer(paused: boolean, restartKey: string, onDone: () => void) {
  const finish = useEffectEvent(onDone)
  useEffect(() => {
    if (paused) { return }
    const timer = setTimeout(() => finish(), TOAST_MS)
    return () => clearTimeout(timer)
  }, [paused, restartKey])
}

// Shown after the reader saves its article as a Source: bind it to concepts, or make a concept from it.
export function SavedToast({ source, onNewConcept, onDone }: { source: Source; onNewConcept: () => Promise<void>; onDone: () => void }) {
  const [binding, setBinding] = useState(false)
  const { nodes } = useConceptCatalog()
  const bound = nodes.filter((n) => source.nodeIds.includes(n.id)).map((n) => n.term)
  useToastTimer(binding, bound.join('\n'), onDone)

  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        'absolute bottom-3 left-3 z-20 max-w-[calc(100%-1.5rem)] border bg-popover text-xs text-popover-foreground shadow-md',
        binding ? 'w-96 space-y-1.5 rounded-xl p-2' : 'flex flex-wrap items-center gap-x-1 rounded-2xl py-1 pr-1 pl-3',
      )}
    >
      <p className={cn('min-w-0 truncate', binding ? 'px-1' : 'max-w-56')}>
        {bound.length > 0 ? 'Bound to ' : 'Saved '}
        <span className="font-semibold">{bound.length > 0 ? bound.join(', ') : source.title}</span>
      </p>
      <SourceConcepts source={source} binding={binding} onBindingChange={setBinding} onNewConcept={onNewConcept} />
    </div>
  )
}

// Shown after "New concept": names the domain the concept joined and lets the user move it to another
// domain, or make it a domain of its own.
export function AddedToast({
  added,
  domains,
  onMove,
  onMakeDomain,
  onView,
  onDone,
}: {
  added: AddedConcept
  domains: Array<Domain>
  onMove: (to: string | null) => void
  onMakeDomain: () => void
  onView: () => void
  onDone: () => void
}) {
  const [pickerOpen, setPickerOpen] = useState(false)
  const name = domains.find((d) => d.id === added.domainId)?.name ?? null

  useToastTimer(pickerOpen, `${added.nodeId}:${added.domainId}:${added.ownDomain}`, onDone)

  const row = (id: string | null, label: string) => (
    <button
      type="button"
      key={id ?? 'none'}
      onClick={() => {
        setPickerOpen(false)
        onMove(id)
      }}
      className="flex min-h-11 w-full items-center justify-between gap-2 px-3 text-left text-sm hover:bg-muted"
    >
      <span className={cn('truncate', added.domainId === id && 'font-medium')}>{label}</span>
      {added.domainId === id && <CheckIcon className="size-4 shrink-0" />}
    </button>
  )

  return (
    <div
      role="status"
      aria-live="polite"
      className="absolute bottom-3 left-3 z-20 flex max-w-[calc(100%-1.5rem)] items-center gap-1 rounded-full border bg-popover py-1 pr-1 pl-3 text-xs text-popover-foreground shadow-md"
    >
      <button type="button" onClick={onView} className="min-h-8 min-w-0 truncate text-left" title="View this concept">
        {added.ownDomain ? (
          <>
            New domain <span className="font-semibold">{added.term}</span>
          </>
        ) : (
          <>
            Added to <span className="font-semibold">{name ?? 'graph'}</span>
          </>
        )}
      </button>
      {!added.ownDomain && (
        <Popover.Root open={pickerOpen} onOpenChange={setPickerOpen}>
          <Popover.Trigger asChild>
            <button
              type="button"
              className="inline-flex min-h-8 shrink-0 items-center gap-0.5 rounded-full px-2 font-semibold text-blue-600 hover:bg-muted dark:text-blue-400"
            >
              Change
              <ChevronDownIcon className="size-3.5" />
            </button>
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content
              side="top"
              align="start"
              sideOffset={6}
              className="z-50 max-h-80 w-72 max-w-[calc(100vw-1.5rem)] overflow-y-auto rounded-xl border bg-popover py-1 text-popover-foreground shadow-lg"
            >
              <p className="px-3 pt-1.5 pb-1 text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
                Put “{added.term}” in
              </p>
              {domains.map((d) => row(d.id, d.name))}
              {row(null, 'No domain')}
              <div className="mt-1 border-t pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setPickerOpen(false)
                    onMakeDomain()
                  }}
                  className="flex min-h-11 w-full items-center gap-2 px-3 text-left text-sm hover:bg-muted"
                >
                  <PlusIcon className="size-4 shrink-0 text-muted-foreground" />
                  <span className="truncate">
                    New domain from <span className="font-medium">{added.term}</span>
                  </span>
                </button>
              </div>
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      )}
    </div>
  )
}
