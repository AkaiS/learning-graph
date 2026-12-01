import { randomUUID } from 'node:crypto'
import { serve } from '@hono/node-server'
import { and, asc, desc, eq, or } from 'drizzle-orm'
import { trace } from '@opentelemetry/api'
import { Hono } from 'hono'
import { routePath } from 'hono/route'
import { errorMessage } from '../shared/errorMessage.ts'
import type { EntryKind, FeedbackContext, FeedbackIssue, GraphEdge, Judgment, NodeEntry, QuestionAnswer, SourceAnchor } from '../shared/types.ts'
import { agentLimiter, isAbortError } from './agentLimiter.ts'
import { articleLinks, displayTitle } from './articleLinks.ts'
import { db } from './db.ts'
import { addMember, createDomain, deleteDomain, listDomains, removeMember } from './domains.ts'
import { answerQuestion } from './answer.ts'
import { checkNodeGaps, invalidateCoverage, invalidateNode, prefetchComponents, prefetchGapCheck } from './components.ts'
import { judge } from './judge.ts'
import { cancelNodePrerequisites, labelPrerequisite, listPrerequisites, schedulePrerequisites, settleGraph } from './prerequisite.ts'
import { practiceRoutes } from './practice.ts'
import { articleOpens, edges, explanations, feedback, judgments, nodes, questions } from './schema.ts'
import { nodeArticle } from './sources.ts'
import { getArticle, resolveRedirects, searchTitles, WikipediaRateLimitError } from './wikipedia.ts'

const app = new Hono().basePath('/api')
const now = () => new Date().toISOString()

// The node:http server span is named "GET" or "POST". Rename it to the matched Hono route, e.g. "PATCH /api/nodes/:id".
app.use(async (c, next) => {
  await next()
  const route = routePath(c, -1)
  trace.getActiveSpan()?.setAttribute('http.route', route).updateName(`${c.req.method} ${route}`)
})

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
  }>()
  const term = body.term?.trim()
  if (!term) { return c.json({ error: 'term is required' }, 400) }
  const row = {
    id: randomUUID(),
    term,
    articleTitle: body.articleTitle?.trim() || null,
    x: body.x ?? 0,
    y: body.y ?? 0,
    createdAt: now(),
    understandingClaimedAt: null,
    lastGapCheck: null,
  }
  db.insert(nodes).values(row).run()
  // A node added while a domain is shown joins that domain.
  if (body.domainId) { addMember(body.domainId, row.id) }
  if (row.articleTitle) { prefetchComponents(row.id, body.domainId ?? null) }
  return c.json(row, 201)
})

app.patch('/nodes/:id', async (c) => {
  const body = await c.req.json<{ term?: string; articleTitle?: string | null; x?: number; y?: number }>()
  const set: Partial<typeof nodes.$inferInsert> = {}
  if (body.term?.trim()) { set.term = body.term.trim() }
  if (body.articleTitle !== undefined) {
    set.articleTitle = body.articleTitle?.trim() || null
    set.lastGapCheck = null
  }
  if (typeof body.x === 'number') { set.x = body.x }
  if (typeof body.y === 'number') { set.y = body.y }
  if (Object.keys(set).length === 0) { return c.json({ error: 'nothing to update' }, 400) }
  const row = db.update(nodes).set(set).where(eq(nodes.id, c.req.param('id'))).returning().get()
  if (row && body.articleTitle !== undefined) {
    invalidateNode(row.id)
    if (row.articleTitle) { prefetchComponents(row.id, null) }
  }
  return row ? c.json(row) : c.json({ error: 'not found' }, 404)
})

// Understanding claim. A claim needs at least one note. Practice clears it when a challenge on the node fails.
app.put('/nodes/:id/claim', (c) => {
  const id = c.req.param('id')
  const own = db.select({ id: explanations.id }).from(explanations).where(eq(explanations.nodeId, id)).get()
  if (!own) { return c.json({ error: 'Write a note before claiming you understand this node' }, 400) }
  const row = db
    .update(nodes)
    .set({ understandingClaimedAt: now(), lastGapCheck: null })
    .where(eq(nodes.id, id))
    .returning()
    .get()
  return row ? c.json(row) : c.json({ error: 'not found' }, 404)
})

app.delete('/nodes/:id/claim', (c) => {
  const row = db
    .update(nodes)
    .set({ understandingClaimedAt: null })
    .where(eq(nodes.id, c.req.param('id')))
    .returning()
    .get()
  return row ? c.json(row) : c.json({ error: 'not found' }, 404)
})

// Soft completeness check before claiming understanding (docs/plans/concept-components.md).
// Returns untouched/partial passage pointers (no spoilers).
app.post('/nodes/:id/check-gaps', async (c) => {
  const id = c.req.param('id')
  const body = await c.req.json<{ domainId?: string | null }>().catch(() => ({ domainId: null }))
  try {
    const result = await checkNodeGaps(id, body.domainId ?? null, { signal: c.req.raw.signal })
    db.update(nodes)
      .set({ lastGapCheck: result.gaps.length > 0 ? result : null })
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
  db.delete(nodes).where(eq(nodes.id, c.req.param('id'))).run()
  // Its prerequisite rows are deleted with it; edges implied through it may now be the only path.
  settleGraph()
  invalidateNode(id)
  cancelNodePrerequisites(id)
  return c.body(null, 204)
})

type TargetKind = 'explanation' | 'edge'

function latestJudgment(kind: TargetKind, targetId: string): Judgment | null {
  const row = db
    .select()
    .from(judgments)
    .where(and(eq(judgments.targetKind, kind), eq(judgments.targetId, targetId)))
    .orderBy(desc(judgments.createdAt))
    .get()
  return row
    ? {
        id: row.id,
        verdict: row.verdict,
        passages: row.passages,
        claim: row.claim,
        createdAt: row.createdAt,
      }
    : null
}

function deleteJudgments(kind: TargetKind, targetId: string) {
  db.delete(judgments)
    .where(and(eq(judgments.targetKind, kind), eq(judgments.targetId, targetId)))
    .run()
}

async function runJudge(kind: TargetKind, targetId: string, claim: string, context: string, titles: Array<string>) {
  const result = await judge(claim, context, titles)
  db.insert(judgments)
    .values({
      id: randomUUID(),
      targetKind: kind,
      targetId,
      claim,
      verdict: result.verdict,
      passages: result.passages,
      sources: result.sources,
      model: result.model,
      createdAt: now(),
    })
    .run()
  return latestJudgment(kind, targetId)
}

function toEdge(row: typeof edges.$inferSelect): GraphEdge {
  const { dismissed: _dismissed, ...edge } = row
  return {
    ...edge,
    origin: edge.origin === 'wikipedia' ? 'wikipedia' : 'user',
    judgment: latestJudgment('edge', edge.id),
  }
}

// Any edge between a and b, in either direction, dismissed or not.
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
    // Redrawing a dismissed suggestion brings it back in the drawn direction.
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

// Deleting a suggested edge dismisses it, so the next suggestion pass skips it.
app.delete('/edges/:id', (c) => {
  const id = c.req.param('id')
  const row = db.select().from(edges).where(eq(edges.id, id)).get()
  if (row?.origin === 'wikipedia') { db.update(edges).set({ dismissed: true }).where(eq(edges.id, id)).run() }
  else { db.delete(edges).where(eq(edges.id, id)).run() }
  deleteJudgments('edge', id)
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
    return c.json(await runJudge('edge', edge.id, edge.description, context, titles.filter((t): t is string => !!t)))
  } catch (error) {
    return c.json({ error: errorMessage(error) }, 502)
  }
})

app.post('/explanations/:id/judge', async (c) => {
  const entry = db.select().from(explanations).where(eq(explanations.id, c.req.param('id'))).get()
  if (!entry) { return c.json({ error: 'not found' }, 404) }
  const node = db.select().from(nodes).where(eq(nodes.id, entry.nodeId)).get()
  if (!node) { return c.json({ error: 'Node not found' }, 404) }
  try {
    const titles = [await nodeArticle(node), entry.anchorArticleTitle]
    const context = `The statement is the learner's explanation of the concept "${node.term}".`
    return c.json(await runJudge('explanation', entry.id, entry.text, context, titles.filter((t): t is string => !!t)))
  } catch (error) {
    return c.json({ error: errorMessage(error) }, 502)
  }
})

// Answers a question in at most two sentences from the node's article (and the
// article the question quotes, if any). Replaces any earlier answer.
app.post('/questions/:id/answer', async (c) => {
  const entry = db.select().from(questions).where(eq(questions.id, c.req.param('id'))).get()
  if (!entry) { return c.json({ error: 'not found' }, 404) }
  const node = db.select().from(nodes).where(eq(nodes.id, entry.nodeId)).get()
  if (!node) { return c.json({ error: 'Node not found' }, 404) }
  try {
    const titles = [await nodeArticle(node), entry.anchorArticleTitle].filter((t): t is string => !!t)
    const result = await answerQuestion(entry.text, node.term, titles)
    const row = db
      .update(questions)
      .set({ answer: result.text, answerPassages: result.passages, answeredAt: now() })
      .where(eq(questions.id, entry.id))
      .returning()
      .get()
    return c.json(toEntry('questions', row).answer)
  } catch (error) {
    return c.json({ error: errorMessage(error) }, 502)
  }
})

// Prerequisite edges (docs/plans/prerequisite-edges.md). suggest judges up to 20
// pairs per run, so it can take a few minutes.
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

// Suggest an undefined edge A -> B wherever A's article links to B's article
// from a body paragraph. Nodes with no article are linked to the top search
// result for their name first. Returns the edges it created.
app.post('/edges/suggest', async (c) => {
  const all = db.select().from(nodes).all()
  for (const n of all.filter((n) => !n.articleTitle)) {
    try {
      const [top] = await searchTitles(n.term)
      if (!top) { continue }
      n.articleTitle = top.title
      db.update(nodes).set({ articleTitle: top.title }).where(eq(nodes.id, n.id)).run()
    } catch {
      /* search unavailable; try again on the next pass */
    }
  }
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
    // Body links often go through redirects ("Displacement (vector)" for "Displacement (geometry)").
    let resolved = new Map<string, string>()
    try {
      resolved = await resolveRedirects(links.filter((l) => l.redirect).map((l) => l.target))
    } catch {
      /* lookup unavailable; redirect links are matched on the next pass */
    }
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

const entryTables = { explanations, questions } as const

function toEntry(kind: EntryKind, row: typeof explanations.$inferSelect | typeof questions.$inferSelect): NodeEntry {
  const anchor: SourceAnchor | null =
    row.anchorQuote && row.anchorArticleTitle
      ? {
          articleTitle: row.anchorArticleTitle,
          sectionTitle: row.anchorSectionTitle ?? '',
          quote: row.anchorQuote,
        }
      : null
  const judgment = kind === 'explanations' ? latestJudgment('explanation', row.id) : null
  const answer: QuestionAnswer | null =
    'answeredAt' in row && row.answeredAt
      ? { text: row.answer, passages: row.answerPassages ?? [], answeredAt: row.answeredAt }
      : null
  return { id: row.id, nodeId: row.nodeId, text: row.text, anchor, judgment, answer, createdAt: row.createdAt }
}

// Explanations and questions share the same routes:
//   GET/POST /nodes/:id/explanations, DELETE /explanations/:id (and the same for questions)
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- questions has every explanations column the routes below use; typing both as explanations keeps drizzle's generics on one table type
for (const [kind, table] of Object.entries(entryTables) as Array<[EntryKind, typeof explanations]>) {
  app.get(`/nodes/:id/${kind}`, (c) => {
    const nodeId = c.req.param('id')
    const rows = db
      .select()
      .from(table)
      .where(eq(table.nodeId, nodeId))
      .orderBy(asc(table.createdAt))
      .all()
    if (kind === 'explanations') {
      prefetchComponents(nodeId, c.req.query('domainId') || null)
    }
    return c.json(rows.map((r) => toEntry(kind, r)))
  })

  app.post(`/nodes/:id/${kind}`, async (c) => {
    const body = await c.req.json<{ text?: string; anchor?: SourceAnchor | null; domainId?: string | null }>()
    const text = body.text?.trim()
    if (!text) { return c.json({ error: 'text is required' }, 400) }
    const row = db
      .insert(table)
      .values({
        id: randomUUID(),
        nodeId: c.req.param('id'),
        text,
        anchorArticleTitle: body.anchor?.articleTitle ?? null,
        anchorSectionTitle: body.anchor?.sectionTitle ?? null,
        anchorQuote: body.anchor?.quote ?? null,
        createdAt: now(),
      })
      .returning()
      .get()
    if (kind === 'explanations') {
      invalidateCoverage(row.nodeId)
      prefetchGapCheck(row.nodeId, body.domainId ?? null)
    }
    return c.json(toEntry(kind, row), 201)
  })

  app.delete(`/${kind}/:id`, (c) => {
    const id = c.req.param('id')
    const existing = kind === 'explanations' ? db.select({ nodeId: table.nodeId }).from(table).where(eq(table.id, id)).get() : null
    db.delete(table).where(eq(table.id, id)).run()
    if (kind === 'explanations') {
      deleteJudgments('explanation', id)
      if (existing) {
        invalidateCoverage(existing.nodeId)
        const remaining = db
          .select({ id: table.id })
          .from(table)
          .where(eq(table.nodeId, existing.nodeId))
          .get()
        if (!remaining) {
          db.update(nodes).set({ lastGapCheck: null }).where(eq(nodes.id, existing.nodeId)).run()
        }
      }
    }
    return c.body(null, 204)
  })
}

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
    // Only the reader calls this route, so it records which articles the user has opened.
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

// Issues the user saves from the Feedback button. Agents read them later; the app does not act on them.
app.get('/feedback', (c) =>
  c.json(db.select().from(feedback).orderBy(desc(feedback.createdAt)).all() as Array<FeedbackIssue>),
)

app.post('/feedback', async (c) => {
  const { text, context } = await c.req.json<{ text?: string; context?: Partial<FeedbackContext> }>()
  if (!text?.trim()) { return c.json({ error: 'Describe the issue first' }, 400) }
  const ctx = context ?? {}
  const row = {
    id: randomUUID(),
    text: text.trim(),
    nodeId: ctx.nodeId ?? null,
    nodeTerm: ctx.nodeTerm ?? null,
    edgeId: ctx.edgeId ?? null,
    edgeLabel: ctx.edgeLabel ?? null,
    readerTitle: ctx.readerTitle ?? null,
    domainId: ctx.domainId ?? null,
    domainName: ctx.domainName ?? null,
    graphView: ctx.graphView ?? null,
    bottomTab: ctx.bottomTab ?? null,
    createdAt: now(),
  }
  db.insert(feedback).values(row).run()
  return c.json(row, 201)
})

app.route('/', practiceRoutes)

const port = Number(process.env.API_PORT ?? 3001)
// oxlint-disable-next-line no-console -- startup message telling the developer where the API is listening
const server = serve({ fetch: app.fetch, port }, () => console.log(`API listening on http://localhost:${port}`))

function shutdown(signal: string) {
  agentLimiter.abortAll(`Server shutting down (${signal})`)
  server.close(() => process.exit(0))
  setTimeout(() => process.exit(0), 3000).unref()
}

process.on('SIGINT', () => shutdown('SIGINT'))
process.on('SIGTERM', () => shutdown('SIGTERM'))
