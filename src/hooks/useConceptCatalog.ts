import { createContext, use, useEffect, useState } from 'react'
import { api } from '@/api'
import type { GraphNode } from '@/api'
import { createLatest } from '@/lib/latest'
import type { LoadStatus } from '@/lib/loadStatus'
import { freeSpotNear } from '../../shared/graphPlacement'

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

/**
 * A ConceptCatalog for a root that has no graph state of its own (the browser side panel):
 * every Concept Node, reloaded when `reloadKey` changes, with no active Domain.
 */
export function useStandaloneConceptCatalog(reloadKey: number): ConceptCatalog {
  const [nodes, setNodes] = useState<Array<GraphNode>>([])
  const [graphStatus, setGraphStatus] = useState<LoadStatus>('loading')
  const [reloads, setReloads] = useState(0)
  const [noDomain] = useState<ReadonlySet<string>>(() => new Set())

  useEffect(() => {
    const latest = createLatest()
    void latest.start(api.getGraph(), {
      done: (graph) => {
        setNodes(graph.nodes)
        setGraphStatus('loaded')
      },
      failed: () => setGraphStatus('failed'),
    })
    return () => latest.cancel()
  }, [reloadKey, reloads])

  return {
    nodes,
    graphStatus,
    reloadGraph: () => {
      setGraphStatus('loading')
      setReloads((n) => n + 1)
    },
    activeDomainMemberIds: noDomain,
    createConcept: async (term: string) => {
      const center = nodes.length
        ? { x: nodes.reduce((sum, n) => sum + n.x, 0) / nodes.length, y: nodes.reduce((sum, n) => sum + n.y, 0) / nodes.length }
        : { x: 0, y: 0 }
      const spot = freeSpotNear(center, nodes)
      const node = await api.createNode(term, spot.x, spot.y, null, null, false)
      setNodes((ns) => [...ns, node])
      return node
    },
    deleteConcept: async (id: string) => {
      await api.deleteNode(id)
      setNodes((ns) => ns.filter((n) => n.id !== id))
    },
  }
}
