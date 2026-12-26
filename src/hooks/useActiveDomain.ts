import { useState } from 'react'
import type { Domain, PracticeItem } from '@/api'
import type { useGraphData } from '@/hooks/useGraphData'
import { loadStoredDomain, saveStoredDomain } from '@/lib/persistence'

/**
 * Which Domain the app shows (null for "All nodes"), and the nodes, edges and practice items
 * inside it. Choosing a Domain stores it and asks the graph to tidy.
 */
export function useActiveDomain(graph: ReturnType<typeof useGraphData>) {
  const { status, nodes, edges, domains, practice } = graph
  const [activeDomainId, setActiveDomainId] = useState<string | null>(loadStoredDomain)
  const [tidyRequest, setTidyRequest] = useState<number | null>(null)

  // Once, when the domains load: with no stored Domain, or one that is gone, show the first.
  // Set while rendering, so "All nodes" is never drawn first. Not stored: the user did not choose it.
  const [restored, setRestored] = useState(false)
  if (status === 'loaded' && !restored) {
    setRestored(true)
    if (!domains.some((d) => d.id === activeDomainId)) { setActiveDomainId(domains[0]?.id ?? null) }
  }

  function chooseDomain(id: string | null) {
    setActiveDomainId(id)
    if (id) { setTidyRequest((prev) => (prev ?? 0) + 1) }
    saveStoredDomain(id)
  }

  function makeDomain(centerId: string) {
    graph.createDomain(centerId, (created) => chooseDomain(created.id))
  }

  function removeDomain(d: Domain) {
    if (!window.confirm(`Remove the domain “${d.name}”? Its nodes stay in the graph.`)) { return }
    graph.deleteDomain(d.id, (rest) => {
      if (activeDomainId === d.id) { chooseDomain(rest[0]?.id ?? null) }
    })
  }

  const domain = domains.find((d) => d.id === activeDomainId) ?? null
  const members = domain ? new Set(domain.memberIds) : null
  const shownNodes = members ? nodes.filter((n) => members.has(n.id)) : nodes
  const shownEdges = members ? edges.filter((e) => members.has(e.sourceId) && members.has(e.targetId)) : edges
  const edgeById = new Map(edges.map((e) => [e.id, e]))
  const inDomain = (i: PracticeItem) => {
    if (!members) { return true }
    if (i.targetKind === 'node') { return members.has(i.targetId) }
    const e = edgeById.get(i.targetId)
    return !!e && members.has(e.sourceId) && members.has(e.targetId)
  }
  const shownPractice = practice && members ? { ...practice, items: practice.items.filter(inDomain) } : practice

  return {
    domain,
    members,
    shownNodes,
    shownEdges,
    shownPractice,
    tidyRequest,
    chooseDomain,
    makeDomain,
    removeDomain,
  }
}
