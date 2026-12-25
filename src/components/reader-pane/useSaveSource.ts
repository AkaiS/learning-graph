import { useRef, useState } from 'react'
import type { Domain, GraphNode, Source } from '@/api'
import type { AddedConcept } from '@/components/SourceToast'
import { useConceptCatalog } from '@/hooks/useConceptCatalog'
import { useSourceActions } from '@/hooks/useSourceActions'
import { useSources } from '@/hooks/useSources'
import { emitSourcesChanged } from '@/lib/sourcesSignal'

/** Where the reader's Wikipedia article is saved, or where one click would save it. */
export type KnownDestination =
  // `target` is the Concept Node already on the graph for the article. Null saves to Sources only.
  | { kind: 'unsaved'; target: GraphNode | null }
  | { kind: 'saved'; source: Source; concepts: Array<GraphNode> }

/** Naming a place takes the graph and the current Sources list. Until both are here, no place is known and nothing can be saved. */
export type UnknownDestination =
  | { kind: 'loading' }
  // `retry` reloads what failed.
  | { kind: 'failed'; retry: () => void }

export type SaveDestination = KnownDestination | UnknownDestination

export const LOADING_TEXT = 'Loading where this article is saved'
export const FAILED_TEXT = 'Could not load where this article is saved'

export const isKnown = (destination: SaveDestination | null): destination is KnownDestination =>
  destination?.kind === 'unsaved' || destination?.kind === 'saved'

export function destinationLabel(destination: KnownDestination): string {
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

export const isNamesake = (node: GraphNode, title: string) => node.term.trim().toLowerCase() === title.toLowerCase()

// The namesake comes first: binding an article to a concept that has none also sets `articleTitle`, whatever its term.
function conceptForArticle(nodes: Array<GraphNode>, title: string, source?: Source): GraphNode | undefined {
  return (
    nodes.find((n) => isNamesake(n, title) && (!n.articleTitle || n.articleTitle === title)) ??
    nodes.find((n) => n.articleTitle === title) ??
    nodes.find((n) => source?.nodeIds.includes(n.id))
  )
}

function boundConcepts(nodes: Array<GraphNode>, title: string, source: Source): Array<GraphNode> {
  return source.nodeIds
    .flatMap((id) => nodes.find((n) => n.id === id) ?? [])
    .toSorted((a, b) => Number(isNamesake(b, title)) - Number(isNamesake(a, title)))
}

/** Saves the reader's Wikipedia article as a Source and binds it to Concept Nodes. `title` is null for any other page. */
export function useSaveSource(title: string | null) {
  const { sources, status: sourcesStatus, settled } = useSources()
  const { nodes, graphStatus, reloadGraph, createConcept } = useConceptCatalog()
  const { saveArticle, setConcepts, newConcept } = useSourceActions()
  const [toast, setToast] = useState<AddedConcept | null>(null)
  const [saving, setSaving] = useState(false)
  // Two clicks can arrive before the render that disables the button.
  const saveRunning = useRef(false)

  function findDestination(articleTitle: string): SaveDestination {
    if (graphStatus === 'failed' || sourcesStatus === 'failed') { return { kind: 'failed', retry } }
    if (graphStatus === 'loading' || sourcesStatus === 'loading') { return { kind: 'loading' } }
    const stored = sources?.find((s) => s.kind === 'wikipedia' && s.wikipediaTitle === articleTitle)
    return stored
      ? { kind: 'saved', source: stored, concepts: boundConcepts(nodes, articleTitle, stored) }
      : { kind: 'unsaved', target: conceptForArticle(nodes, articleTitle) ?? null }
  }

  function retry() {
    if (graphStatus === 'failed') { reloadGraph() }
    if (sourcesStatus === 'failed') { emitSourcesChanged() }
  }

  const destination = title === null ? null : findDestination(title)
  const source = destination?.kind === 'saved' ? destination.source : undefined
  const articleNode = title === null ? undefined : conceptForArticle(nodes, title, source)

  // Null when nothing was saved. `attach` runs only once the Source is stored.
  async function save(attach?: (stored: Source) => Promise<void>): Promise<Source | null> {
    if (!isKnown(destination) || saveRunning.current || title === null) { return null }
    saveRunning.current = true
    setSaving(true)
    try {
      const stored = source ?? (await saveArticle(title))
      if (stored) {
        await attach?.(stored)
        // Until the list has the Source, the article still looks unsaved.
        await settled()
      }
      return stored
    } finally {
      saveRunning.current = false
      setSaving(false)
    }
  }

  const bindTo = (node: GraphNode) => (stored: Source) => setConcepts(stored, [...new Set([...stored.nodeIds, node.id])])

  const canMakeConcept = (term = title) => term !== null && isKnown(destination) && !nodes.some((n) => isNamesake(n, term))

  // Null when no concept was made. The article is saved all the same, once its own save worked.
  async function makeConcept(domainId: string | null, term = title): Promise<GraphNode | null> {
    if (term === null || !canMakeConcept(term)) { return null }
    let made: GraphNode | null = null
    await save(async (stored) => {
      if (term.toLowerCase() === title?.toLowerCase()) {
        made = await newConcept(stored, domainId)
        return
      }
      made = await createConcept(term, domainId)
      if (made) { await bindTo(made)(stored) }
    })
    return made
  }

  async function toggleConcept(node: GraphNode) {
    if (source?.nodeIds.includes(node.id)) { await setConcepts(source, source.nodeIds.filter((id) => id !== node.id)) }
    else if (source) { await bindTo(node)(source) }
    else { await save(bindTo(node)) }
  }

  return {
    title,
    destination,
    busy: saving,
    articleNode,
    canMakeConcept,
    saveToDefault: () => save(articleNode && bindTo(articleNode)),
    saveToSources: () => save(),
    makeConcept,
    toggleConcept,
    toast,
    setToast,
  }
}

export type SaveSource = ReturnType<typeof useSaveSource>
