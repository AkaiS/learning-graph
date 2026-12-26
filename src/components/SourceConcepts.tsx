import { LinkIcon, PlusIcon } from 'lucide-react'
import { useState } from 'react'
import type { Source } from '@/api'
import { ConceptCombobox } from '@/components/ConceptCombobox'
import { Button } from '@/components/ui/button'
import { useConceptCatalog } from '@/hooks/useConceptCatalog'
import { usePhoneLayout } from '@/hooks/usePhoneLayout'
import { useSourceActions } from '@/hooks/useSourceActions'
import { cn } from '@/lib/utils'

/**
 * "Bind to concept…" and "New concept" for one Source. Binding swaps the buttons for a ConceptCombobox.
 * "New concept" is left out once a Concept Node named after the Source is bound to it.
 */
export function SourceConcepts({
  source,
  binding,
  onBindingChange,
  onNewConcept,
  className,
}: {
  source: Source
  binding: boolean
  onBindingChange: (binding: boolean) => void
  onNewConcept: () => Promise<void>
  className?: string
}) {
  const phone = usePhoneLayout()
  const { nodes } = useConceptCatalog()
  const { setConcepts } = useSourceActions()
  const [creating, setCreating] = useState(false)
  const hasNamesake = nodes.some((n) => source.nodeIds.includes(n.id) && n.term === source.title)
  const size = phone ? 'h-11 px-3 text-sm' : 'h-7 px-2 text-xs'

  async function create() {
    setCreating(true)
    try {
      await onNewConcept()
    } finally {
      setCreating(false)
    }
  }

  if (binding) {
    return (
      <div className={cn('flex items-start gap-1.5', className)}>
        <ConceptCombobox
          value={source.nodeIds}
          onChange={(nodeIds) => void setConcepts(source, nodeIds)}
          emptyLabel="Bind to concept…"
          className="flex-1"
        />
        <Button variant="ghost" className={size} onClick={() => onBindingChange(false)}>
          Done
        </Button>
      </div>
    )
  }
  return (
    <div className={cn('flex flex-wrap items-center gap-1', className)}>
      <Button variant="ghost" className={size} onClick={() => onBindingChange(true)}>
        <LinkIcon className="size-3.5" /> Bind to concept…
      </Button>
      {!hasNamesake && (
        <Button variant="ghost" className={size} disabled={creating} onClick={() => void create()}>
          <PlusIcon className="size-3.5" /> New concept
        </Button>
      )}
    </div>
  )
}
