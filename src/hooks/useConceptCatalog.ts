import { createContext, use } from 'react'
import type { GraphNode } from '@/api'
import type { LoadStatus } from '@/lib/loadStatus'

/**
 * What ConceptCombobox needs from the graph: every Concept Node, the active Domain's
 * members (listed before the rest), and a way to create a learner-named Concept Node.
 * App provides it once, so Note lists anywhere can link Notes without threading props.
 */
export interface ConceptCatalog {
  nodes: Array<GraphNode>
  /** Until this is 'loaded', a concept missing from `nodes` can still exist. */
  graphStatus: LoadStatus
  reloadGraph: () => void
  activeDomainMemberIds: ReadonlySet<string>
  /** The new Concept Node joins the active Domain unless `domainId` names another, or none (null). */
  createConcept: (term: string, domainId?: string | null) => Promise<GraphNode | null>
  /** Deletes a Concept Node with its Notes and edges, without asking. */
  deleteConcept: (id: string) => Promise<void>
}

export const ConceptCatalogContext = createContext<ConceptCatalog>({
  nodes: [],
  graphStatus: 'loading',
  reloadGraph: () => {},
  activeDomainMemberIds: new Set(),
  createConcept: () => Promise.resolve(null),
  deleteConcept: () => Promise.resolve(),
})

export function useConceptCatalog(): ConceptCatalog {
  return use(ConceptCatalogContext)
}

const byTerm = (a: GraphNode, b: GraphNode) => a.term.localeCompare(b.term, undefined, { sensitivity: 'base' })

/** Linked Concept Nodes first (in link order), then active Domain members, then the rest, each A–Z. */
export function orderConcepts(catalog: Pick<ConceptCatalog, 'nodes' | 'activeDomainMemberIds'>, linked: Array<string>, filter: string) {
  const needle = filter.trim().toLowerCase()
  const matches = catalog.nodes.filter((n) => !needle || n.term.toLowerCase().includes(needle))
  const linkedSet = new Set(linked)
  const linkedNodes = linked.flatMap((id) => matches.find((n) => n.id === id) ?? [])
  const rest = matches.filter((n) => !linkedSet.has(n.id))
  const inDomain = rest.filter((n) => catalog.activeDomainMemberIds.has(n.id)).sort(byTerm)
  const others = rest.filter((n) => !catalog.activeDomainMemberIds.has(n.id)).sort(byTerm)
  const exact = !!needle && catalog.nodes.some((n) => n.term.trim().toLowerCase() === needle)
  return { nodes: [...linkedNodes, ...inDomain, ...others], canCreate: !!needle && !exact }
}
