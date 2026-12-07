import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '@/api'
import type { Domain, GraphEdge, GraphNode, Judgment, Practice, Prerequisite } from '@/api'
import { errorMessage } from '../../shared/errorMessage'

// "nodeId:articleTitle" for every node with an article.
function articleKeys(ns: Array<GraphNode>) {
  return new Set(ns.flatMap((n) => (n.articleTitle ? [`${n.id}:${n.articleTitle}`] : [])))
}

// True when a node in next has an article it did not have in prev.
export function hasNewArticle(prev: Array<GraphNode>, next: Array<GraphNode>) {
  const known = articleKeys(prev)
  return [...articleKeys(next)].some((k) => !known.has(k))
}

// Owns the graph as the server stores it and every call that changes it.
// onDomainsLoaded runs once the first graph load has set the domains.
export function useGraphData(onDomainsLoaded: (domains: Array<Domain>) => void) {
  const [nodes, setNodes] = useState<Array<GraphNode>>([])
  const [edges, setEdges] = useState<Array<GraphEdge>>([])
  const [domains, setDomains] = useState<Array<Domain>>([])
  const [loaded, setLoaded] = useState(false)
  const [practice, setPractice] = useState<Practice | null>(null)
  const [prerequisites, setPrerequisites] = useState<Array<Prerequisite>>([])
  const [prerequisiteBusy, setPrerequisiteBusy] = useState(false)
  const [prerequisiteError, setPrerequisiteError] = useState<string | null>(null)
  const [checkingUnderstandingNodes, setCheckingUnderstandingNodes] = useState<Set<string>>(() => new Set())
  const [understandingCheckErrors, setUnderstandingCheckErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)

  async function run<T>(fn: () => Promise<T>) {
    try {
      await fn()
      setError(null)
    } catch (error_) {
      setError(errorMessage(error_))
    }
  }

  const refreshPractice = useCallback(() => {
    api.getPractice().then(setPractice, (error_: unknown) => setError(errorMessage(error_)))
    // A failed challenge clears Marked Understood on the server.
    api.getGraph().then(
      (g) => {
        const understood = new Map(g.nodes.map((n) => [n.id, n.understoodAt]))
        setNodes((ns) => ns.map((n) => ({ ...n, understoodAt: understood.get(n.id) ?? null })))
      },
      (error_: unknown) => setError(errorMessage(error_)),
    )
  }, [])

  // Judges up to 20 node pairs, so it can run for minutes. Kept here, not in NodePanel,
  // so the result lands even if the panel is closed meanwhile. Calls can overlap
  // (the server merges them), so busy counts the calls in flight.
  const prerequisiteCalls = useRef(0)
  const suggestPrerequisites = useCallback(async () => {
    prerequisiteCalls.current++
    setPrerequisiteBusy(true)
    setPrerequisiteError(null)
    try {
      setPrerequisites((await api.suggestPrerequisites()).rows)
    } catch (error_) {
      setPrerequisiteError(errorMessage(error_))
    } finally {
      if (--prerequisiteCalls.current === 0) { setPrerequisiteBusy(false) }
    }
  }, [])

  // Asks the server for edges between nodes whose articles link to each other.
  // The server also links nodes that have no article yet, so it returns every node.
  const syncEdges = useCallback(async () => {
    const result = await api.suggestEdges()
    setNodes(result.nodes)
    if (result.edges.length) { setEdges((es) => [...es, ...result.edges]) }
    return result.nodes
  }, [])

  useEffect(() => {
    async function load() {
      const g = await api.getGraph()
      setNodes(g.nodes)
      setEdges(g.edges)
      setDomains(g.domains)
      setLoaded(true)
      onDomainsLoaded(g.domains)
      if (hasNewArticle(g.nodes, await syncEdges())) { void suggestPrerequisites() }
      refreshPractice()
      setPrerequisites(await api.listPrerequisites())
    }
    load().then(() => setError(null), (error_: unknown) => setError(errorMessage(error_)))
  }, [syncEdges, suggestPrerequisites, refreshPractice, onDomainsLoaded])

  async function addNode(
    term: string,
    position: { x: number; y: number },
    articleTitle: string | null,
    domainId: string | null,
    onCreated?: (node: GraphNode) => void,
  ): Promise<GraphNode | null> {
    try {
      const node = await api.createNode(term.trim(), position.x, position.y, articleTitle, domainId)
      setNodes((ns) => [...ns, node])
      if (domainId) {
        setDomains((ds) => ds.map((d) => (d.id === domainId ? { ...d, memberIds: [...d.memberIds, node.id] } : d)))
      }
      onCreated?.(node)
      setError(null)
      void run(async () => {
        if (hasNewArticle(nodes, await syncEdges())) { void suggestPrerequisites() }
      })
      return node
    } catch (error_) {
      setError(errorMessage(error_))
      return null
    }
  }

  function replaceNode(updated: GraphNode) {
    setNodes((ns) => ns.map((n) => (n.id === updated.id ? updated : n)))
  }

  function renameNode(id: string, term: string) {
    void run(async () => replaceNode(await api.updateNode(id, { term })))
  }

  function moveNode(id: string, x: number, y: number) {
    setNodes((ns) => ns.map((n) => (n.id === id ? { ...n, x, y } : n)))
    void run(() => api.updateNode(id, { x, y }))
  }

  function moveNodes(positions: Array<{ id: string; x: number; y: number }>) {
    const byId = new Map(positions.map((p) => [p.id, p]))
    setNodes((ns) => ns.map((n) => {
      const p = byId.get(n.id)
      return p ? { ...n, ...p, id: n.id } : n
    }))
    void run(() => Promise.all(positions.map((p) => api.updateNode(p.id, { x: p.x, y: p.y }))))
  }

  function deleteNodes(ids: Array<string>, onDeleted: () => void) {
    for (const id of ids) { understandingChecksInFlight.current.get(id)?.abort() }
    void run(async () => {
      await Promise.all(ids.map((id) => api.deleteNode(id)))
      setNodes((ns) => ns.filter((n) => !ids.includes(n.id)))
      setEdges((es) => es.filter((e) => !ids.includes(e.sourceId) && !ids.includes(e.targetId)))
      setUnderstandingCheckErrors((errs) => Object.fromEntries(Object.entries(errs).filter(([id]) => !ids.includes(id))))
      onDeleted()
      setPrerequisites(await api.listPrerequisites())
      setDomains((await api.getGraph()).domains)
    })
  }

  function linkArticle(id: string, articleTitle: string | null) {
    understandingChecksInFlight.current.get(id)?.abort()
    return run(async () => {
      replaceNode(await api.updateNode(id, { articleTitle }))
      if (hasNewArticle(nodes, await syncEdges())) { void suggestPrerequisites() }
    })
  }

  // Links the node to the top Wikipedia search result for its name.
  function resolveNodeArticle(node: GraphNode, onLinked: (articleTitle: string) => void) {
    void run(async () => {
      const [top] = await api.searchTitles(node.term)
      if (!top) { throw new Error(`No Wikipedia article found for "${node.term}"`) }
      replaceNode(await api.updateNode(node.id, { articleTitle: top.title }))
      onLinked(top.title)
      if (hasNewArticle(nodes, await syncEdges())) { void suggestPrerequisites() }
    })
  }

  function clearUnderstandingCheckError(id: string) {
    setUnderstandingCheckErrors(({ [id]: _old, ...rest }) => rest)
  }

  function markUnderstood(id: string, understood: boolean) {
    clearUnderstandingCheckError(id)
    void run(async () => {
      replaceNode(await (understood ? api.markUnderstood(id) : api.withdrawUnderstood(id)))
      refreshPractice()
    })
  }

  // Runs an Understanding Check. Kept here, not in NodePanel, so the result lands even if the
  // panel unmounts meanwhile. A call for a node that has one in flight is ignored.
  const understandingChecksInFlight = useRef(new Map<string, AbortController>())
  useEffect(() => {
    const inflight = understandingChecksInFlight.current
    return () => {
      for (const controller of inflight.values()) { controller.abort() }
      inflight.clear()
    }
  }, [])
  async function checkUnderstanding(id: string, domainId: string | null) {
    if (understandingChecksInFlight.current.has(id)) { return }
    const controller = new AbortController()
    understandingChecksInFlight.current.set(id, controller)
    clearUnderstandingCheckError(id)
    setCheckingUnderstandingNodes((prev) => new Set(prev).add(id))
    try {
      const result = await api.checkUnderstanding(id, domainId, controller.signal)
      if (controller.signal.aborted) { return }
      const check = result.gaps.length === 0 ? null : result
      setNodes((ns) => ns.map((n) => (n.id === id ? { ...n, lastUnderstandingCheck: check } : n)))
      // markUnderstood refreshes practice once Marked Understood is stored.
      if (check) { refreshPractice() }
      else { markUnderstood(id, true) }
    } catch (error_) {
      if (controller.signal.aborted) { return }
      setUnderstandingCheckErrors((errs) => ({ ...errs, [id]: errorMessage(error_) }))
    } finally {
      if (understandingChecksInFlight.current.get(id) === controller) { understandingChecksInFlight.current.delete(id) }
      setCheckingUnderstandingNodes((prev) => {
        const next = new Set(prev)
        next.delete(id)
        return next
      })
    }
  }

  function createEdge(sourceId: string, targetId: string, onCreated: (edge: GraphEdge) => void) {
    void run(async () => {
      const edge = await api.createEdge(sourceId, targetId)
      setEdges((es) => [...es, edge])
      onCreated(edge)
    })
  }

  async function patchEdge(id: string, patch: { description?: string | null; reverse?: boolean }) {
    try {
      const updated = await api.updateEdge(id, patch)
      setEdges((es) => es.map((e) => (e.id === id ? updated : e)))
      setError(null)
      return updated
    } catch (error_) {
      setError(errorMessage(error_))
      return null
    }
  }

  function deleteEdges(ids: Array<string>, onDeleted: () => void) {
    void run(async () => {
      await Promise.all(ids.map((id) => api.deleteEdge(id)))
      setEdges((es) => es.filter((e) => !ids.includes(e.id)))
      onDeleted()
    })
  }

  function setEdgeJudgment(id: string, judgment: Judgment) {
    setEdges((es) => es.map((e) => (e.id === id ? { ...e, judgment } : e)))
  }

  function createDomain(centerId: string, onCreated: (domain: Domain) => void) {
    void run(async () => {
      const created = await api.createDomain(centerId)
      setDomains((ds) => [...ds, created])
      onCreated(created)
    })
  }

  // Removes the domain only; its nodes and edges stay. onDeleted gets the domains left.
  function deleteDomain(id: string, onDeleted: (rest: Array<Domain>) => void) {
    void run(async () => {
      await api.deleteDomain(id)
      const rest = domains.filter((x) => x.id !== id)
      setDomains(rest)
      onDeleted(rest)
    })
  }

  function toggleDomainMember(domainId: string, nodeId: string, member: boolean) {
    void run(async () =>
      setDomains(await (member ? api.addDomainMember(domainId, nodeId) : api.removeDomainMember(domainId, nodeId))),
    )
  }

  function labelPrerequisite(id: string, action: 'dismiss' | 'flip') {
    void run(async () => setPrerequisites(await api.labelPrerequisite(id, action)))
  }

  return {
    loaded,
    nodes,
    edges,
    domains,
    practice,
    prerequisites,
    prerequisiteBusy,
    prerequisiteError,
    checkingUnderstandingNodes,
    understandingCheckErrors,
    error,
    addNode,
    renameNode,
    moveNode,
    moveNodes,
    deleteNodes,
    linkArticle,
    resolveNodeArticle,
    markUnderstood,
    checkUnderstanding,
    createEdge,
    patchEdge,
    deleteEdges,
    setEdgeJudgment,
    createDomain,
    deleteDomain,
    toggleDomainMember,
    refreshPractice,
    suggestPrerequisites,
    labelPrerequisite,
  }
}
