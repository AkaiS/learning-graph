import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '@/api'
import type { Domain, GraphEdge, GraphNode, Judgment, Practice, Prerequisite, Source } from '@/api'
import type { LoadStatus } from '@/lib/loadStatus'
import { emitNotesChanged } from '@/lib/notesSignal'
import { emitSourcesChanged } from '@/lib/sourcesSignal'
import { errorMessage } from '../../shared/errorMessage'

function articleKeys(ns: Array<GraphNode>) {
  return new Set(ns.flatMap((n) => (n.articleTitle ? [`${n.id}:${n.articleTitle}`] : [])))
}

export function hasNewArticle(prev: Array<GraphNode>, next: Array<GraphNode>) {
  const known = articleKeys(prev)
  return [...articleKeys(next)].some((k) => !known.has(k))
}

export function useGraphData() {
  const [nodes, setNodes] = useState<Array<GraphNode>>([])
  const [edges, setEdges] = useState<Array<GraphEdge>>([])
  const [domains, setDomains] = useState<Array<Domain>>([])
  const [status, setStatus] = useState<LoadStatus>('loading')
  const [practice, setPractice] = useState<Practice | null>(null)
  const [prerequisites, setPrerequisites] = useState<Array<Prerequisite>>([])
  const [checkingUnderstandingNodes, setCheckingUnderstandingNodes] = useState<Set<string>>(() => new Set())
  const [understandingCheckErrors, setUnderstandingCheckErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)

  async function run<T>(fn: () => Promise<T>): Promise<T | null> {
    try {
      const result = await fn()
      setError(null)
      return result
    } catch (error_) {
      setError(errorMessage(error_))
      return null
    }
  }

  const refreshPractice = useCallback(() => {
    api.getPractice().then(setPractice, (error_: unknown) => setError(errorMessage(error_)))
    api.getGraph().then(
      (g) => {
        const understood = new Map(g.nodes.map((n) => [n.id, n.understoodAt]))
        setNodes((ns) => ns.map((n) => ({ ...n, understoodAt: understood.get(n.id) ?? null })))
      },
      (error_: unknown) => setError(errorMessage(error_)),
    )
  }, [])

  // Runs after a new article joins the graph; feeds the graph's Prerequisites view.
  const suggestPrerequisites = useCallback(async () => {
    try {
      setPrerequisites((await api.suggestPrerequisites()).rows)
    } catch (error_) {
      setError(errorMessage(error_))
    }
  }, [])

  // The response can be older than what is on screen: a node may have moved since the server read it.
  // Suggesting edges only fills in missing article titles, so only those are copied.
  const syncEdges = useCallback(async () => {
    const result = await api.suggestEdges()
    const titles = new Map(result.nodes.map((n) => [n.id, n.articleTitle]))
    setNodes((ns) => ns.map((n) => ({ ...n, articleTitle: n.articleTitle ?? titles.get(n.id) ?? null })))
    emitSourcesChanged()
    if (result.edges.length) { setEdges((es) => [...es, ...result.edges]) }
    return result.nodes
  }, [])

  const load = useCallback(async () => {
    try {
      const g = await api.getGraph()
      setNodes(g.nodes)
      setEdges(g.edges)
      setDomains(g.domains)
      setStatus('loaded')
      if (hasNewArticle(g.nodes, await syncEdges())) { void suggestPrerequisites() }
      refreshPractice()
      setPrerequisites(await api.listPrerequisites())
      setError(null)
    } catch (error_) {
      // The steps after the graph itself can fail too, and leave it loaded.
      setStatus((s) => (s === 'loaded' ? s : 'failed'))
      setError(errorMessage(error_))
    }
  }, [syncEdges, suggestPrerequisites, refreshPractice])

  useEffect(() => { void load() }, [load])

  function reload() {
    setStatus('loading')
    void load()
  }

  async function followNewArticles() {
    emitSourcesChanged()
    if (hasNewArticle(nodes, await syncEdges())) { void suggestPrerequisites() }
  }

  function showCreatedNode(node: GraphNode, domainId: string | null, onCreated?: (node: GraphNode) => void) {
    setNodes((ns) => [...ns, node])
    if (domainId) {
      setDomains((ds) => ds.map((d) => (d.id === domainId ? { ...d, memberIds: [...d.memberIds, node.id] } : d)))
    }
    onCreated?.(node)
    void run(followNewArticles)
    return node
  }

  function addNode(
    term: string,
    position: { x: number; y: number },
    articleTitle: string | null,
    domainId: string | null,
    onCreated?: (node: GraphNode) => void,
    autoResolveWikipedia = true,
  ): Promise<GraphNode | null> {
    return run(async () => {
      const node = await api.createNode(term.trim(), position.x, position.y, articleTitle, domainId, autoResolveWikipedia)
      return showCreatedNode(node, domainId, onCreated)
    })
  }

  function saveArticleSource(title: string): Promise<Source | null> {
    return run(async () => {
      const source = await api.saveSource(title)
      emitSourcesChanged()
      return source
    })
  }

  function addConceptFromSource(
    source: Source,
    domainId: string | null,
    onCreated: (node: GraphNode) => void,
  ): Promise<GraphNode | null> {
    return run(async () => showCreatedNode(await api.createConceptFromSource(source.id, domainId), domainId, onCreated))
  }

  async function setSourceConcepts(source: Source, nodeIds: Array<string>): Promise<void> {
    const added = nodeIds.filter((id) => !source.nodeIds.includes(id))
    const removed = source.nodeIds.filter((id) => !nodeIds.includes(id))
    const updated = await run(() =>
      Promise.all([
        ...added.map((id) => api.bindSource(id, source.id)),
        ...removed.map((id) => api.unbindSource(id, source.id)),
      ]),
    )
    if (!updated) { return }
    emitSourcesChanged()
    const oldArticles = new Map(nodes.map((n) => [n.id, n.articleTitle]))
    const relinked = updated.filter((n) => n.articleTitle !== (oldArticles.get(n.id) ?? null))
    for (const node of relinked) {
      understandingChecksInFlight.current.get(node.id)?.abort()
      replaceNode(node)
    }
    if (relinked.length > 0) {
      refreshPractice()
      void run(followNewArticles)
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

  async function deleteNodes(ids: Array<string>, onDeleted: () => void): Promise<void> {
    for (const id of ids) { understandingChecksInFlight.current.get(id)?.abort() }
    await run(async () => {
      await Promise.all(ids.map((id) => api.deleteNode(id)))
      setNodes((ns) => ns.filter((n) => !ids.includes(n.id)))
      setEdges((es) => es.filter((e) => !ids.includes(e.sourceId) && !ids.includes(e.targetId)))
      setUnderstandingCheckErrors((errs) => Object.fromEntries(Object.entries(errs).filter(([id]) => !ids.includes(id))))
      onDeleted()
      emitNotesChanged()
      emitSourcesChanged()
      setPrerequisites(await api.listPrerequisites())
      setDomains((await api.getGraph()).domains)
    })
  }

  function linkArticle(id: string, articleTitle: string | null) {
    understandingChecksInFlight.current.get(id)?.abort()
    return run(async () => {
      replaceNode(await api.updateNode(id, { articleTitle }))
      await followNewArticles()
    })
  }

  function resolveNodeArticle(node: GraphNode, onLinked: (articleTitle: string) => void) {
    void run(async () => {
      const [top] = await api.searchTitles(node.term)
      if (!top) { throw new Error(`No Wikipedia article found for "${node.term}"`) }
      replaceNode(await api.updateNode(node.id, { articleTitle: top.title }))
      onLinked(top.title)
      await followNewArticles()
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

  // Moves a node from one domain to another (either may be null for "no domain"). The two
  // requests run in order so the second response, which carries every domain, is the final state.
  function moveDomainMember(nodeId: string, from: string | null, to: string | null) {
    if (from === to) { return }
    void run(async () => {
      let next: Array<Domain> | null = null
      if (from) { next = await api.removeDomainMember(from, nodeId) }
      if (to) { next = await api.addDomainMember(to, nodeId) }
      if (next) { setDomains(next) }
    })
  }

  return {
    status,
    reload,
    nodes,
    edges,
    domains,
    practice,
    prerequisites,
    checkingUnderstandingNodes,
    understandingCheckErrors,
    error,
    addNode,
    renameNode,
    moveNode,
    moveNodes,
    deleteNodes,
    linkArticle,
    saveArticleSource,
    addConceptFromSource,
    setSourceConcepts,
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
    moveDomainMember,
    refreshPractice,
  }
}
