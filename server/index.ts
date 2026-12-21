import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { serve } from '@hono/node-server'
import { and, asc, eq, or } from 'drizzle-orm'
import { trace } from '@opentelemetry/api'
import { Hono } from 'hono'
import { routePath } from 'hono/route'
import { errorMessage } from '../shared/errorMessage.ts'
import { freeSpotNear } from '../shared/graphPlacement.ts'
import type { GraphEdge } from '../shared/types.ts'
import { agentLimiter, isAbortError } from './agentLimiter.ts'
import { articleLinks, displayTitle } from './articleLinks.ts'
import { db, dbPath } from './db.ts'
import { deleteNode } from './deleteNode.ts'
import { deleteJudgments, JudgmentTargetGoneError, latestJudgment, nodeHasNotes, runJudge, toQuestionEntry } from './entries.ts'
import { addMember, createDomain, deleteDomain, listDomains, removeMember } from './domains.ts'
import { answerIndexedQuestion, answerQuestion } from './answer.ts'
import { checkNodeUnderstanding, invalidateNode, prefetchSourceClaims } from './sourceClaims.ts'
import { loadSources } from './judge.ts'
import { noteRoutes } from './noteRoutes.ts'
import { labelPrerequisite, listPrerequisites, schedulePrerequisites, settleGraph } from './prerequisite.ts'
import { practiceRoutes } from './practice.ts'
import { allowedHostsFromEnv, loadCaptureToken, requestGuard } from './requestGuard.ts'
import { articleOpens, edges, nodes, questions } from './schema.ts'
import { nodeArticle, resolveNodeArticles } from './sources.ts'
import { webSourceRoutes } from './webSourceRoutes.ts'
import { getArticle, resolveRedirects, searchTitles, WikipediaRateLimitError } from './wikipedia.ts'

const app = new Hono().basePath('/api')
const now = () => new Date().toISOString()

// The node:http server span is named "GET" or "POST". Rename it to the matched Hono route, e.g. "PATCH /api/nodes/:id".
app.use(async (c, next) => {
  await next()
  const route = routePath(c, -1)
  trace.getActiveSpan()?.setAttribute('http.route', route).updateName(`${c.req.method} ${route}`)
})

const captureToken = loadCaptureToken(path.dirname(dbPath))
app.use(requestGuard({ token: captureToken, allowedHosts: allowedHostsFromEnv() }))

app.get('/graph', (c) =>
  c.json({
    nodes: db.select().from(nodes).all(),
    edges: db.select().from(edges).where(eq(edges.dismissed, false)).all().map(toEdge),
    domains: listDomains(),
  }),
)

app.post('/domains', async (c) => {
  const { centerId } = await c.req.json<{ centerId?: string }>()
  const domain = centerId ? createDomain(centerId) : null
  return domain ? c.json(domain, 201) : c.json({ error: 'No such node, or it is already a domain center' }, 400)
})

app.delete('/domains/:id', (c) => {
  deleteDomain(c.req.param('id'))
  return c.body(null, 204)
})

app.put('/domains/:id/members/:nodeId', (c) => {
  addMember(c.req.param('id'), c.req.param('nodeId'))
  return c.json(listDomains())
})

app.delete('/domains/:id/members/:nodeId', (c) => {
  if (!removeMember(c.req.param('id'), c.req.param('nodeId'))) {
    return c.json({ error: 'A domain’s center cannot leave it' }, 400)
  }
  return c.json(listDomains())
})

app.post('/nodes', async (c) => {
  const body = await c.req.json<{
    term?: string
    articleTitle?: string | null
    x?: number
    y?: number
    domainId?: string | null
    autoResolveWikipedia?: boolean
  }>()
  const term = body.term?.trim()
  if (!term) { return c.json({ error: 'term is required' }, 400) }
  const spot = typeof body.x === 'number' && typeof body.y === 'number' ? { x: body.x, y: body.y } : placeNewNode()
  const row = {
    id: randomUUID(),
    term,
    articleTitle: body.articleTitle?.trim() || null,
    ...spot,
    createdAt: now(),
    understoodAt: null,
    lastUnderstandingCheck: null,
    autoResolveWikipedia: body.autoResolveWikipedia !== false,
  }
  db.insert(nodes).values(row).run()
  if (body.domainId) { addMember(body.domainId, row.id) }
  if (row.articleTitle) { prefetchSourceClaims(row.id, body.domainId ?? null) }
  return c.json(row, 201)
})

function placeNewNode() {
  const all = db.select({ x: nodes.x, y: nodes.y }).from(nodes).all()
  const center = all.length === 0
    ? { x: 0, y: 0 }
    : { x: all.reduce((sum, n) => sum + n.x, 0) / all.length, y: all.reduce((sum, n) => sum + n.y, 0) / all.length }
  return freeSpotNear(center, all)
}

app.patch('/nodes/:id', async (c) => {
  const body = await c.req.json<{ term?: string; articleTitle?: string | null; x?: number; y?: number }>()
  const set: Partial<typeof nodes.$inferInsert> = {}
  if (body.term?.trim()) { set.term = body.term.trim() }
  if (body.articleTitle !== undefined) {
    set.articleTitle = body.articleTitle?.trim() || null
    set.lastUnderstandingCheck = null
    if (set.articleTitle) { set.autoResolveWikipedia = true }
  }
  if (typeof body.x === 'number') { set.x = body.x }
  if (typeof body.y === 'number') { set.y = body.y }
  if (Object.keys(set).length === 0) { return c.json({ error: 'nothing to update' }, 400) }
  const row = db.update(nodes).set(set).where(eq(nodes.id, c.req.param('id'))).returning().get()
  if (row && body.articleTitle !== undefined) {
    invalidateNode(row.id)
    if (row.articleTitle) { prefetchSourceClaims(row.id, null) }
  }
  return row ? c.json(row) : c.json({ error: 'not found' }, 404)
})

app.put('/nodes/:id/understood', (c) => {
  const id = c.req.param('id')
  if (!nodeHasNotes(id)) { return c.json({ error: 'Write a note before marking this node understood' }, 400) }
  const row = db
    .update(nodes)
    .set({ understoodAt: now(), lastUnderstandingCheck: null })
    .where(eq(nodes.id, id))
    .returning()
    .get()
  return row ? c.json(row) : c.json({ error: 'not found' }, 404)
})

app.delete('/nodes/:id/understood', (c) => {
  const row = db
    .update(nodes)
    .set({ understoodAt: null })
    .where(eq(nodes.id, c.req.param('id')))
    .returning()
    .get()
  return row ? c.json(row) : c.json({ error: 'not found' }, 404)
})

app.post('/nodes/:id/check-understanding', async (c) => {
  const id = c.req.param('id')
  const body = await c.req.json<{ domainId?: string | null }>().catch(() => ({ domainId: null }))
  try {
    const result = await checkNodeUnderstanding(id, body.domainId ?? null, { signal: c.req.raw.signal })
    db.update(nodes)
      .set({ lastUnderstandingCheck: result.gaps.length > 0 ? result : null })
      .where(eq(nodes.id, id))
      .run()
    return c.json(result)
  } catch (error) {
    if (isAbortError(error)) {
      return new Response(JSON.stringify({ error: errorMessage(error) }), {
        status: 499,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    const msg = errorMessage(error)
    const status = msg === 'Node not found' ? 404 : msg.startsWith('Write a note') ? 400 : 502
    return c.json({ error: msg }, status)
  }
})

app.delete('/nodes/:id', (c) => {
  const id = c.req.param('id')
  db.transaction(() => {
    deleteNode(id)
    settleGraph()
  })
  invalidateNode(id)
  return c.body(null, 204)
})

function toEdge(row: typeof edges.$inferSelect): GraphEdge {
  const { dismissed: _dismissed, ...edge } = row
  return {
    ...edge,
    origin: edge.origin === 'wikipedia' ? 'wikipedia' : 'user',
    judgment: latestJudgment('edge', edge.id),
  }
}

function edgeBetween(a: string, b: string) {
  return db
    .select()
    .from(edges)
    .where(
      or(
        and(eq(edges.sourceId, a), eq(edges.targetId, b)),
        and(eq(edges.sourceId, b), eq(edges.targetId, a)),
      ),
    )
    .get()
}

app.post('/edges', async (c) => {
  const body = await c.req.json<{ sourceId?: string; targetId?: string }>()
  if (!body.sourceId || !body.targetId || body.sourceId === body.targetId) {
    return c.json({ error: 'sourceId and targetId must be two different nodes' }, 400)
  }
  const existing = edgeBetween(body.sourceId, body.targetId)
  if (existing && !existing.dismissed) { return c.json({ error: 'These nodes are already connected' }, 409) }
  if (existing) {
    const row = db
      .update(edges)
      .set({ dismissed: false, sourceId: body.sourceId, targetId: body.targetId })
      .where(eq(edges.id, existing.id))
      .returning()
      .get()
    return c.json(toEdge(row), 201)
  }
  const row = db
    .insert(edges)
    .values({ id: randomUUID(), sourceId: body.sourceId, targetId: body.targetId, origin: 'user', createdAt: now() })
    .returning()
    .get()
  return c.json(toEdge(row), 201)
})

app.patch('/edges/:id', async (c) => {
  const body = await c.req.json<{ description?: string | null; reverse?: boolean }>()
  const current = db.select().from(edges).where(eq(edges.id, c.req.param('id'))).get()
  if (!current) { return c.json({ error: 'not found' }, 404) }
  const set: Partial<typeof edges.$inferInsert> = {}
  if (body.description !== undefined) { set.description = body.description?.trim() || null }
  if (body.reverse) { Object.assign(set, { sourceId: current.targetId, targetId: current.sourceId }) }
  if (Object.keys(set).length === 0) { return c.json({ error: 'nothing to update' }, 400) }
  const row = db.update(edges).set(set).where(eq(edges.id, current.id)).returning().get()
  return c.json(toEdge(row))
})

app.delete('/edges/:id', (c) => {
  const id = c.req.param('id')
  const row = db.select().from(edges).where(eq(edges.id, id)).get()
  if (row?.origin === 'wikipedia') { db.update(edges).set({ dismissed: true }).where(eq(edges.id, id)).run() }
  else { db.delete(edges).where(eq(edges.id, id)).run() }
  deleteJudgments('edge', [id])
  return c.body(null, 204)
})

app.post('/edges/:id/judge', async (c) => {
  const edge = db.select().from(edges).where(eq(edges.id, c.req.param('id'))).get()
  if (!edge) { return c.json({ error: 'not found' }, 404) }
  if (!edge.description) { return c.json({ error: 'Define the edge before checking it' }, 400) }
  const source = db.select().from(nodes).where(eq(nodes.id, edge.sourceId)).get()
  const target = db.select().from(nodes).where(eq(nodes.id, edge.targetId)).get()
  if (!source || !target) { return c.json({ error: 'Edge endpoint not found' }, 404) }
  try {
    const titles = [await nodeArticle(source), await nodeArticle(target), edge.evidenceArticle]
    const context = `The statement describes how "${source.term}" relates to "${target.term}" (an arrow from ${source.term} to ${target.term}).`
    const sources = await loadSources(
      titles.filter((t): t is string => !!t),
      [edge.description, `${source.term} ${target.term}`],
    )
    return c.json(await runJudge('edge', edge.id, edge.description, context, sources))
  } catch (error) {
    if (error instanceof JudgmentTargetGoneError) { return c.json({ error: error.message }, 404) }
    return c.json({ error: errorMessage(error) }, 502)
  }
})

app.post('/questions/:id/answer', async (c) => {
  const entry = db.select().from(questions).where(eq(questions.id, c.req.param('id'))).get()
  if (!entry) { return c.json({ error: 'not found' }, 404) }
  const node = db.select().from(nodes).where(eq(nodes.id, entry.nodeId)).get()
  if (!node) { return c.json({ error: 'Node not found' }, 404) }
  try {
    const title = entry.sourceDocId ? null : await nodeArticle(node)
    const result = entry.sourceDocId
      ? await answerIndexedQuestion(entry.text, node.term, entry.sourceDocId, entry.sourceSectionId ?? undefined)
      : await answerQuestion(entry.text, node.term, title ? [title] : [])
    const row = db
      .update(questions)
      .set({ answer: result.text, answerSourcePassages: result.sourcePassages, answeredAt: now() })
      .where(eq(questions.id, entry.id))
      .returning()
      .get()
    return c.json(toQuestionEntry(row).answer)
  } catch (error) {
    return c.json({ error: errorMessage(error) }, 502)
  }
})

app.post('/prerequisites/suggest', async (c) => {
  try {
    return c.json(await schedulePrerequisites())
  } catch (error) {
    return c.json({ error: errorMessage(error) }, 502)
  }
})

app.get('/prerequisites', (c) => c.json(listPrerequisites()))

app.patch('/prerequisites/:id', async (c) => {
  const { action } = await c.req.json<{ action?: string }>()
  if (action !== 'dismiss' && action !== 'flip') { return c.json({ error: 'action must be dismiss or flip' }, 400) }
  if (!labelPrerequisite(c.req.param('id'), action)) { return c.json({ error: 'not found' }, 404) }
  return c.json(listPrerequisites())
})

app.post('/edges/suggest', async (c) => {
  const all = db.select().from(nodes).all()
  await resolveNodeArticles(all)
  const byTitle = new Map<string, { id: string; articleTitle: string }>()
  for (const n of all) {
    if (n.articleTitle) { byTitle.set(displayTitle(n.articleTitle), { id: n.id, articleTitle: n.articleTitle }) }
  }
  const created: Array<GraphEdge> = []
  for (const source of byTitle.values()) {
    let article
    try {
      article = await getArticle(source.articleTitle)
    } catch {
      continue
    }
    if (!article) { continue }
    const links = articleLinks(article.html)
    const resolved = await resolveRedirects(links.filter((l) => l.redirect).map((l) => l.target))
      .catch(() => new Map<string, string>())
    for (const link of links) {
      const target = byTitle.get(link.redirect ? (resolved.get(link.target) ?? link.target) : link.target)
      if (!target || target.id === source.id || edgeBetween(source.id, target.id)) { continue }
      const row = db
        .insert(edges)
        .values({
          id: randomUUID(),
          sourceId: source.id,
          targetId: target.id,
          origin: 'wikipedia',
          evidenceArticle: article.title,
          evidenceQuote: link.quote,
          createdAt: now(),
        })
        .returning()
        .get()
      created.push(toEdge(row))
    }
  }
  return c.json({ edges: created, nodes: db.select().from(nodes).all() })
})

app.get('/nodes/:id/questions', (c) => {
  const rows = db
    .select()
    .from(questions)
    .where(eq(questions.nodeId, c.req.param('id')))
    .orderBy(asc(questions.createdAt))
    .all()
  return c.json(rows.map(toQuestionEntry))
})

app.post('/nodes/:id/questions', async (c) => {
  const body = await c.req.json<{ text?: string }>()
  const text = body.text?.trim()
  if (!text) { return c.json({ error: 'text is required' }, 400) }
  const row = db
    .insert(questions)
    .values({ id: randomUUID(), nodeId: c.req.param('id'), text, createdAt: now() })
    .returning()
    .get()
  return c.json(toQuestionEntry(row), 201)
})

app.delete('/questions/:id', (c) => {
  db.delete(questions).where(eq(questions.id, c.req.param('id'))).run()
  return c.body(null, 204)
})

app.route('/', noteRoutes)
app.route('/', webSourceRoutes)

app.get('/search', async (c) => {
  const q = c.req.query('q')?.trim()
  if (!q) { return c.json([]) }
  try {
    return c.json(await searchTitles(q))
  } catch (error) {
    if (error instanceof WikipediaRateLimitError) { return c.json({ error: error.message }, 429) }
    return c.json({ error: errorMessage(error) }, 502)
  }
})

app.get('/articles/:title', async (c) => {
  try {
    const article = await getArticle(c.req.param('title'), { refresh: c.req.query('refresh') === '1' })
    if (!article) { return c.json({ error: 'No Wikipedia article with that title' }, 404) }
    const at = now()
    db.insert(articleOpens)
      .values({ title: article.title, firstOpenedAt: at, lastOpenedAt: at })
      .onConflictDoUpdate({ target: articleOpens.title, set: { lastOpenedAt: at } })
      .run()
    return c.json(article)
  } catch (error) {
    return c.json({ error: errorMessage(error) }, 502)
  }
})

app.route('/', practiceRoutes)

const port = Number(process.env.API_PORT ?? 3001)
// oxlint-disable-next-line no-console -- startup message telling the developer where the API is listening
const server = serve({ fetch: app.fetch, port, hostname: process.env.API_HOST ?? '127.0.0.1' }, () => console.log(`API listening on http://localhost:${port}`))

function shutdown(signal: string) {
  agentLimiter.abortAll(`Server shutting down (${signal})`)
  server.close(() => process.exit(0))
  setTimeout(() => process.exit(0), 3000).unref()
}

process.on('SIGINT', () => shutdown('SIGINT'))
process.on('SIGTERM', () => shutdown('SIGTERM'))
