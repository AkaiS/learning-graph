import { useState } from 'react'
import type { Source } from '@/api'
import type { AddedConcept } from '@/components/SourceToast'
import { useSourceActions } from '@/hooks/useSourceActions'
import { useSources } from '@/hooks/useSources'

type SourceToastState = { kind: 'saved'; source: Source } | ({ kind: 'added' } & AddedConcept)

interface Options {
  // The Wikipedia article in the reader.
  title: string | null
  activeDomainId: string | null
  onSaved: () => void
}

// Saves the reader's article as a Source. The toast then offers to bind it or make a concept from it,
// and after "New concept" it names the domain the concept joined.
export function useSaveSource({ title, activeDomainId, onSaved }: Options) {
  const { sources } = useSources()
  const { saveArticle, newConcept } = useSourceActions()
  const [toast, setToast] = useState<SourceToastState | null>(null)
  const [saving, setSaving] = useState(false)
  const savedSource = sources?.find((s) => s.kind === 'wikipedia' && s.wikipediaTitle === title)
  const toastSource = toast?.kind === 'saved' ? (sources?.find((s) => s.id === toast.source.id) ?? toast.source) : undefined

  function showSaved(source: Source) {
    onSaved()
    setToast({ kind: 'saved', source })
  }

  async function saveSource(articleTitle: string) {
    if (saving) { return }
    setSaving(true)
    const source = await saveArticle(articleTitle)
    setSaving(false)
    if (source) { showSaved(source) }
  }

  async function makeConcept(source: Source) {
    const node = await newConcept(source)
    if (node) { setToast({ kind: 'added', nodeId: node.id, term: node.term, domainId: activeDomainId }) }
  }

  return { savedSource, toast, toastSource, setToast, saving, saveSource, showSaved, makeConcept }
}
