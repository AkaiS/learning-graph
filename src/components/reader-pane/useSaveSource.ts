import { useRef, useState } from 'react'
import type { Domain, GraphNode, Source } from '@/api'
import type { AddedConcept } from '@/components/SourceToast'
import { useConceptCatalog } from '@/hooks/useConceptCatalog'
import { useSourceActions } from '@/hooks/useSourceActions'
import { useSources } from '@/hooks/useSources'

/** Where the reader's Wikipedia article is saved, or where one click would save it. */
export type SaveDestination =
  // `target` is the Concept Node already on the graph for the article. Null saves to Sources only.
  | { kind: 'unsaved'; target: GraphNode | null }
  | { kind: 'saved'; source: Source; concepts: Array<GraphNode> }

type SaveToast = { kind: 'saved'; source: Source } | ({ kind: 'added' } & AddedConcept)

export function destinationLabel(destination: SaveDestination): string {
  if (destination.kind === 'unsaved') { return destination.target?.term ?? 'Sources' }
  const [first, ...others] = destination.concepts
  if (!first) { return 'Sources' }
  return others.length > 0 ? `${first.term} +${others.length}` : first.term
}

export function domainNames(domains: Array<Domain>, nodeId: string): string {
  return domains.flatMap((d) => (d.memberIds.includes(nodeId) ? [d.name] : [])).join(', ')
}

/** Every bound concept with its Domains, for example "Saved to Vector field (Electromagnetism), Curl". */
export function savedToText(concepts: Array<GraphNode>, domains: Array<Domain>): string {
  const places = concepts.map((n) => {
    const names = domainNames(domains, n.id)
    return names ? `${n.term} (${names})` : n.term
  })
  return `Saved to ${places.join(', ') || 'Sources'}`
}

const isNamesake = (node: GraphNode, title: string) => node.term.trim().toLowerCase() === title.toLowerCase()

function conceptForArticle(nodes: Array<GraphNode>, title: string, source: Source | undefined): GraphNode | undefined {
  return (
    nodes.find((n) => n.articleTitle === title) ??
    nodes.find((n) => source?.nodeIds.includes(n.id)) ??
    nodes.find((n) => !n.articleTitle && isNamesake(n, title))
  )
}

function boundConcepts(nodes: Array<GraphNode>, title: string, source: Source): Array<GraphNode> {
  return source.nodeIds
    .flatMap((id) => nodes.find((n) => n.id === id) ?? [])
    .toSorted((a, b) => Number(isNamesake(b, title)) - Number(isNamesake(a, title)))
}

/** Saves the reader's Wikipedia article as a Source and binds it to Concept Nodes. `title` is null for any other page. */
export function useSaveSource(title: string | null) {
  const { sources, error: sourcesError } = useSources()
  const { nodes } = useConceptCatalog()
  const { saveArticle, setConcepts, newConcept } = useSourceActions()
  const [toast, setToast] = useState<SaveToast | null>(null)
  const [saving, setSaving] = useState(false)
  // Two clicks can arrive before the render that disables the button.
  const saveRunning = useRef(false)

  const source = sources?.find((s) => s.kind === 'wikipedia' && s.wikipediaTitle === title)
  const articleNode = title === null ? undefined : conceptForArticle(nodes, title, source)
  const destination: SaveDestination | null =
    title === null
      ? null
      : source
        ? { kind: 'saved', source, concepts: boundConcepts(nodes, title, source) }
        : { kind: 'unsaved', target: articleNode ?? null }
  // Until the list loads, an article that is already saved looks unsaved.
  const busy = saving || (sources === null && sourcesError === null)

  // Null when nothing was saved. `attach` runs only once the Source is stored.
  async function save(attach?: (stored: Source) => Promise<void>): Promise<Source | null> {
    if (busy || saveRunning.current || title === null) { return null }
    saveRunning.current = true
    setSaving(true)
    try {
      const stored = source ?? (await saveArticle(title))
      if (stored) { await attach?.(stored) }
      return stored
    } finally {
      saveRunning.current = false
      setSaving(false)
    }
  }

  const bindTo = (node: GraphNode) => (stored: Source) => setConcepts(stored, [...new Set([...stored.nodeIds, node.id])])

  async function saveToDefault({ announce = false } = {}) {
    const stored = await save(articleNode && bindTo(articleNode))
    if (stored && announce) { setToast({ kind: 'saved', source: stored }) }
  }

  async function makeConcept(domainId: string | null) {
    await save(async (stored) => {
      const node = await newConcept(stored, domainId)
      if (node) { setToast({ kind: 'added', nodeId: node.id, term: node.term, domainId }) }
    })
  }

  async function toggleConcept(node: GraphNode) {
    if (source?.nodeIds.includes(node.id)) { await setConcepts(source, source.nodeIds.filter((id) => id !== node.id)) }
    else if (source) { await bindTo(node)(source) }
    else { await save(bindTo(node)) }
  }

  return {
    title,
    destination,
    busy,
    articleNode,
    canMakeConcept: title !== null && !nodes.some((n) => isNamesake(n, title)),
    saveToDefault,
    saveToSources: () => save(),
    makeConcept,
    toggleConcept,
    // The "saved" toast belongs to the article it saved, and shows what is bound to it now.
    toast: toast?.kind !== 'saved' ? toast : source?.id === toast.source.id ? { ...toast, source } : null,
    setToast,
  }
}

export type SaveSource = ReturnType<typeof useSaveSource>
