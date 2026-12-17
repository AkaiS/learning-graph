import { createContext, use, useEffect, useState } from 'react'
import { api } from '@/api'
import type { GraphNode } from '@/api'

/**
 * What ConceptCombobox needs from the graph: every Concept Node, the active Domain's
 * members (listed before the rest), and a way to create a learner-named Concept Node.
 * App provides it once, so Note lists anywhere can link Notes without threading props.
 */
export interface ConceptCatalog {
  nodes: Array<GraphNode>
  activeDomainMemberIds: ReadonlySet<string>
  // Creates a Concept Node named `term` with no Wikipedia article (autoResolveWikipedia false).
  createConcept: (term: string) => Promise<GraphNode | null>
}

export const ConceptCatalogContext = createContext<ConceptCatalog>({
  nodes: [],
  activeDomainMemberIds: new Set(),
  createConcept: () => Promise.resolve(null),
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

/**
 * A ConceptCatalog for a root that has no graph state of its own (the browser side panel):
 * every Concept Node from GET /api/graph, reloaded when `reloadKey` changes, with no active Domain.
 */
export function useStandaloneConceptCatalog(reloadKey: number): ConceptCatalog {
  const [nodes, setNodes] = useState<Array<GraphNode>>([])
  const [noDomain] = useState<ReadonlySet<string>>(() => new Set())

  useEffect(() => {
    let live = true
    api
      .getGraph()
      .then((graph) => {
        if (live) { setNodes(graph.nodes) }
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [reloadKey])

  return {
    nodes,
    activeDomainMemberIds: noDomain,
    createConcept: async (term: string) => {
      const node = await api.createConcept(term)
      setNodes((ns) => [...ns, node])
      return node
    },
  }
}
