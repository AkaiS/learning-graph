import { CheckIcon, PlusIcon } from 'lucide-react'
import { useRef, useState } from 'react'
import type { KeyboardEvent, ReactNode, RefObject } from 'react'
import { createPortal } from 'react-dom'
import type { Domain, GraphNode } from '@/api'
import type { ConceptFieldControl } from '@/components/reader-pane/useConceptField'
import { useRoomUnderRow } from '@/components/reader-pane/useRoomUnderRow'
import { FAILED_TEXT, domainNames, isKnown, isNamesake } from '@/components/reader-pane/useSaveSource'
import type { SaveSource } from '@/components/reader-pane/useSaveSource'
import { orderConcepts, useConceptCatalog } from '@/hooks/useConceptCatalog'
import { cn } from '@/lib/utils'

// A pick rebuilds the list, so the second tap of a double tap would land on another row, or undo the first.
const DOUBLE_TAP_MS = 350
const LIST_GAP = 4
const LIST_MARGIN = 8

export interface ConceptPickerProps {
  field: ConceptFieldControl
  save: SaveSource
  domains: Array<Domain>
  activeDomainId: string | null
  scrollRef: RefObject<HTMLElement | null>
  onShowInGraph: (nodeId: string) => void
}

/**
 * The open concept field: the input in place of the line, the list under it, and the Domain bar at the bottom.
 * It lives while the field is open, so the typed text and the chosen Domain end with it.
 */
export function ConceptPicker({ field, save, domains, activeDomainId, scrollRef, onShowInGraph }: ConceptPickerProps) {
  const catalog = useConceptCatalog()
  const { destination, busy } = save
  const rowRef = useRef<HTMLDivElement>(null)
  const lastPickAt = useRef(-Infinity)
  const room = useRoomUnderRow(rowRef, scrollRef)
  const [query, setQuery] = useState('')
  const [newDomainId, setNewDomainId] = useState(activeDomainId)
  // These stay on top. No row moves while it is toggled.
  const [pinnedIds, setPinnedIds] = useState(() => (destination?.kind === 'saved' ? destination.concepts.map((n) => n.id) : []))

  // Made since the field opened. They can have no Notes yet, so taking one off again deletes it.
  const [madeIds, setMadeIds] = useState<Array<string>>([])

  const typed = query.trim()
  const boundIds = destination?.kind === 'saved' ? destination.source.nodeIds : []
  const { nodes } = orderConcepts(catalog, pinnedIds, query)
  const newTerm = typed || save.title
  const offersNew = newTerm !== null && save.canMakeConcept(newTerm)
  const choosingDomain = field.view === 'domains'

  const pin = (id: string) => setPinnedIds((ids) => [id, ...ids.filter((other) => other !== id)])

  function pick(at: number, action: () => void) {
    if (busy || at - lastPickAt.current < DOUBLE_TAP_MS) { return }
    lastPickAt.current = at
    field.inputRef.current?.focus({ preventScroll: true })
    action()
  }

  function toggle(node: GraphNode) {
    const bound = boundIds.includes(node.id)
    if (typed && !bound) { pin(node.id) }
    setQuery('')
    void (bound && madeIds.includes(node.id) ? save.deleteConcept(node) : save.toggleConcept(node))
  }

  async function makeConcept(term: string) {
    const node = await save.makeConcept(newDomainId, term)
    if (!node) { return }
    pin(node.id)
    setMadeIds((ids) => [...ids, node.id])
    setQuery((now) => (now.trim() === term ? '' : now))
  }

  function onInputKeyDown(e: KeyboardEvent) {
    if (e.key !== 'Enter' || e.nativeEvent.isComposing) { return }
    e.preventDefault()
    if (!typed || !isKnown(destination)) { return }
    const node = nodes.find((n) => isNamesake(n, typed)) ?? nodes.at(0)
    pick(e.timeStamp, () => {
      if (!node) { void makeConcept(typed) }
      else if (boundIds.includes(node.id)) { setQuery('') }
      else { toggle(node) }
    })
  }

  const newRow = offersNew && (
    <li key="new">
      <Row icon={<PlusIcon className="size-4 text-green-700 dark:text-green-400" />} onClick={(at) => pick(at, () => void makeConcept(newTerm))}>
        New “{newTerm}”
      </Row>
    </li>
  )

  return (
    <div
      className="not-prose"
      onKeyDown={(e) => {
        if (e.key !== 'Escape') { return }
        e.stopPropagation()
        field.closeFromKeyboard()
      }}
    >
      <div aria-hidden data-concept-field-backdrop className="fixed inset-0 z-10" onClick={field.close} />
      <div ref={rowRef} className="relative z-20 flex items-stretch gap-2">
        <input
          ref={field.inputRef}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onInputKeyDown}
          onFocus={() => { if (choosingDomain) { field.showConcepts() } }}
          placeholder="Type a concept"
          aria-label="Type a concept"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          className="h-11 min-w-0 flex-1 border-b-2 border-foreground bg-background text-base outline-none placeholder:text-muted-foreground"
        />
        <button type="button" onClick={field.close} className="-mr-2 min-h-11 shrink-0 bg-background px-2 text-[15px] font-semibold">
          Done
        </button>
        <div
          // Each list starts at its top.
          key={field.view}
          className="absolute -inset-x-3 top-full overflow-y-auto overscroll-contain rounded-xl border bg-popover p-1 text-popover-foreground shadow-lg"
          style={{ marginTop: LIST_GAP, maxHeight: Math.max(0, room - LIST_GAP - LIST_MARGIN) }}
          // The input keeps its focus, and the keyboard stays open.
          onMouseDown={(e) => { if (!choosingDomain) { e.preventDefault() } }}
        >
          {destination?.kind === 'failed' && <div className="px-2"><LoadError retry={destination.retry} /></div>}
          {isKnown(destination) && !choosingDomain && (
            <ul aria-label="Concepts" className={cn(busy && 'opacity-50')}>
              {!typed && newRow}
              {nodes.map((n) => {
                const bound = boundIds.includes(n.id)
                const names = domainNames(domains, n.id)
                return (
                  <li key={n.id} className="flex items-center">
                    <Row icon={bound && <Check />} pressed={bound} onClick={(at) => pick(at, () => toggle(n))}>
                      {n.term}
                      {names && <span className="block text-xs text-muted-foreground">{names}</span>}
                    </Row>
                    {bound && (
                      <button
                        type="button"
                        aria-label={`Show in graph: ${n.term}`}
                        onClick={() => {
                          field.close()
                          onShowInGraph(n.id)
                        }}
                        className="min-h-11 shrink-0 rounded-md px-2 text-xs text-muted-foreground"
                      >
                        Show in graph
                      </button>
                    )}
                  </li>
                )
              })}
              {typed && newRow}
            </ul>
          )}
          {choosingDomain && (
            <ul ref={field.domainListRef} tabIndex={-1} aria-label="New concepts go in" className="outline-none">
              <li aria-hidden className="px-3 pt-2 pb-1 text-[13px] text-muted-foreground">New concepts go in</li>
              {[...domains, { id: null, name: 'No domain' }].map((d) => (
                <li key={d.id}>
                  <Row
                    icon={d.id === newDomainId && <Check />}
                    pressed={d.id === newDomainId}
                    onClick={() => {
                      setNewDomainId(d.id)
                      field.showConcepts()
                    }}
                  >
                    {d.name}
                  </Row>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      {field.barSlot && domains.length > 0 && (isKnown(destination) || choosingDomain) && createPortal(
        <button
          type="button"
          onClick={choosingDomain ? field.showConcepts : field.showDomains}
          className="flex min-h-13 w-full items-center gap-3 border-t bg-background px-3.5 pt-1.5 pb-[calc(env(safe-area-inset-bottom)+0.375rem)] text-left"
        >
          <span className="min-w-0 flex-1 wrap-anywhere">
            <span className="block text-xs text-muted-foreground">New concepts go in</span>
            <span className="block text-[15px] leading-tight font-semibold">
              {domains.find((d) => d.id === newDomainId)?.name ?? 'No domain'}
            </span>
          </span>
          <span className="shrink-0 text-[13px] text-muted-foreground">{choosingDomain ? 'Close' : 'Change'}</span>
        </button>,
        field.barSlot,
      )}
    </div>
  )
}

const Check = () => <CheckIcon className="size-4 text-green-700 dark:text-green-400" />

function Row({
  icon,
  pressed,
  onClick,
  children,
}: {
  icon: ReactNode
  pressed?: boolean
  // Gets the time of the click.
  onClick: (at: number) => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={(e) => onClick(e.timeStamp)}
      className="flex min-h-11 w-full min-w-0 items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-[15px] leading-tight outline-none focus-visible:ring-2 focus-visible:ring-ring/50 active:bg-muted"
    >
      <span className="size-4 shrink-0">{icon}</span>
      <span className="min-w-0 wrap-anywhere">{children}</span>
    </button>
  )
}

/** Stands where the phone names the place, when the place could not be loaded. */
export function LoadError({ retry }: { retry: () => void }) {
  return (
    <div role="alert" className="flex min-h-11 items-center gap-2 text-sm leading-tight text-destructive">
      <span className="min-w-0 flex-1">{FAILED_TEXT}</span>
      <button type="button" onClick={retry} className="min-h-11 shrink-0 px-2 font-semibold underline">
        Retry
      </button>
    </div>
  )
}
