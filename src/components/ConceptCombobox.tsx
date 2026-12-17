import { Loader2Icon, PlusIcon } from 'lucide-react'
import { useState } from 'react'
import {
  Combobox,
  ComboboxChip,
  ComboboxChips,
  ComboboxChipsInput,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  useComboboxAnchor,
} from '@/components/ui/combobox'
import { orderConcepts, useConceptCatalog } from '@/hooks/useConceptCatalog'
import { usePhoneLayout } from '@/hooks/usePhoneLayout'
import { cn } from '@/lib/utils'
import { errorMessage } from '../../shared/errorMessage'

// The list item that creates a Concept Node from the typed text. Never a real node id.
const CREATE = '\0create'

interface Props {
  // The linked Concept Node ids.
  value: Array<string>
  onChange: (next: Array<string>) => void
  // The input placeholder with nothing linked.
  emptyLabel?: string
  disabled?: boolean
  className?: string
}

/**
 * Links a Note to any number of Concept Nodes, shown as removable chips. Type to filter, pick
 * to link or unlink, or create a learner-named Concept Node from the typed text. On phone the
 * input text is 16px (no iOS zoom) and rows are 44px.
 */
export function ConceptCombobox({ value, onChange, emptyLabel = 'No concept yet', disabled, className }: Props) {
  const phone = usePhoneLayout()
  const catalog = useConceptCatalog()
  const anchor = useComboboxAnchor()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const byId = new Map(catalog.nodes.map((n) => [n.id, n]))
  const { nodes, canCreate } = orderConcepts(catalog, value, query)
  const term = query.trim()
  const items = [...(canCreate ? [CREATE] : []), ...nodes.map((n) => n.id)]

  async function create() {
    if (!canCreate || creating) { return }
    setCreating(true)
    setError(null)
    try {
      const node = await catalog.createConcept(term)
      if (!node) { throw new Error(`Could not create “${term}”.`) }
      onChange([...value, node.id])
      setQuery('')
    } catch (error_) {
      setError(errorMessage(error_))
    } finally {
      setCreating(false)
    }
  }

  return (
    <Combobox
      multiple
      autoHighlight
      disabled={disabled}
      items={items}
      filteredItems={items}
      value={value}
      onValueChange={(next) => {
        if (next.includes(CREATE)) {
          void create()
        } else {
          onChange(next)
        }
      }}
      inputValue={query}
      onInputValueChange={(next) => {
        setQuery(next)
        setError(null)
      }}
      open={open}
      onOpenChange={(next, details) => {
        // Stay open after a pick, so one filter can link several Concept Nodes.
        if (!next && details.reason === 'item-press') { return }
        setOpen(next)
        if (!next) { setError(null) }
      }}
      itemToStringLabel={(id) => (id === CREATE ? `Create “${term}”` : (byId.get(id)?.term ?? ''))}
    >
      <ComboboxChips
        ref={anchor}
        className={cn('min-w-0 gap-1 shadow-none', phone ? 'min-h-11 py-1' : 'min-h-7 py-0.5 text-xs', className)}
      >
        {value.map((id) => (
          <ComboboxChip
            key={id}
            removeLabel={`Unlink ${byId.get(id)?.term ?? ''}`}
            className={cn('max-w-full min-w-0', phone && 'h-9 text-sm')}
          >
            <span className="truncate">{byId.get(id)?.term ?? '…'}</span>
          </ComboboxChip>
        ))}
        <ComboboxChipsInput
          aria-label="Search or create concept"
          placeholder={value.length ? 'Add concept…' : emptyLabel}
          className={cn('bg-transparent placeholder:text-muted-foreground', phone ? 'h-9 text-base' : 'h-6')}
        />
      </ComboboxChips>
      <ComboboxContent anchor={anchor} className={cn(phone ? 'max-h-[60dvh]' : 'max-h-[min(360px,60vh)] min-w-64')}>
        {error && <p className="px-3 pt-2 text-xs text-destructive">{error}</p>}
        <ComboboxEmpty>{term ? 'No concept matches.' : 'No concepts yet. Type a name to create one.'}</ComboboxEmpty>
        <ComboboxList>
          {(id: string) =>
            id === CREATE ? (
              <ComboboxItem key={CREATE} value={CREATE} disabled={creating} className={cn('font-medium', phone && 'min-h-11 text-base')}>
                {creating ? <Loader2Icon className="animate-spin" /> : <PlusIcon />}
                <span className="truncate">Create “{term}”</span>
              </ComboboxItem>
            ) : (
              <ComboboxItem key={id} value={id} className={cn(phone && 'min-h-11 text-base')}>
                <span className="min-w-0 flex-1 truncate">{byId.get(id)?.term}</span>
                {!value.includes(id) && catalog.activeDomainMemberIds.has(id) && (
                  <span className="size-1.5 shrink-0 rounded-full bg-blue-500" title="In the active domain" />
                )}
              </ComboboxItem>
            )
          }
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  )
}
