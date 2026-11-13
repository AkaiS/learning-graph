import { randomUUID } from 'node:crypto'
import { serve } from '@hono/node-server'
import { and, asc, eq, or } from 'drizzle-orm'
import { Hono } from 'hono'
import type { EntryKind, GraphEdge, NodeEntry, SourceAnchor } from '../shared/types.ts'
import { articleLinks, displayTitle } from './articleLinks.ts'
import { db } from './db.ts'
import { edges, explanations, nodes, questions } from './schema.ts'
import { getArticle, searchTitles } from './wikipedia.ts'

const app = new Hono().basePath('/api')
const now = () => new Date().toISOString()

app.get('/graph', (c) =>
  c.json({
    nodes: db.select().from(nodes).all(),
    edges: db.select().from(edges).where(eq(edges.dismissed, false)).all().map(toEdge),
  }),
)

app.post('/nodes', async (c) => {
  const body = await c.req.json<{ term?: string; articleTitle?: string | null; x?: number; y?: number }>()
  const term = body.term?.trim()
  if (!term) return c.json({ error: 'term is required' }, 400)
  const row = {
    id: randomUUID(),
    term,
    articleTitle: body.articleTitle?.trim() || null,
    x: body.x ?? 0,
    y: body.y ?? 0,
    createdAt: now(),
  }
  db.insert(nodes).values(row).run()
  return c.json(row, 201)
})

app.patch('/nodes/:id', async (c) => {
  const body = await c.req.json<{ term?: string; articleTitle?: string | null; x?: number; y?: number }>()
  const set: Partial<typeof nodes.$inferInsert> = {}
  if (body.term?.trim()) set.term = body.term.trim()
  if (body.articleTitle !== undefined) set.articleTitle = body.articleTitle?.trim() || null
  if (typeof body.x === 'number') set.x = body.x
  if (typeof body.y === 'number') set.y = body.y
  if (Object.keys(set).length === 0) return c.json({ error: 'nothing to update' }, 400)
  const row = db.update(nodes).set(set).where(eq(nodes.id, c.req.param('id'))).returning().get()
  return row ? c.json(row) : c.json({ error: 'not found' }, 404)
})

app.delete('/nodes/:id', (c) => {
  db.delete(nodes).where(eq(nodes.id, c.req.param('id'))).run()
  return c.body(null, 204)
})

function toEdge(row: typeof edges.$inferSelect): GraphEdge {
  const { dismissed: _dismissed, ...edge } = row
  return { ...edge, origin: edge.origin === 'wikipedia' ? 'wikipedia' : 'user' }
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
  if (existing && !existing.dismissed) return c.json({ error: 'These nodes are already connected' }, 409)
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
  if (!current) return c.json({ error: 'not found' }, 404)
  const set: Partial<typeof edges.$inferInsert> = {}
  if (body.description !== undefined) set.description = body.description?.trim() || null
  if (body.reverse) Object.assign(set, { sourceId: current.targetId, targetId: current.sourceId })
  if (Object.keys(set).length === 0) return c.json({ error: 'nothing to update' }, 400)
  const row = db.update(edges).set(set).where(eq(edges.id, current.id)).returning().get()
  return c.json(toEdge(row))
})

// Deleting a suggested edge dismisses it, so the next suggestion pass skips it.
app.delete('/edges/:id', (c) => {
  const id = c.req.param('id')
  const row = db.select().from(edges).where(eq(edges.id, id)).get()
  if (row?.origin === 'wikipedia') db.update(edges).set({ dismissed: true }).where(eq(edges.id, id)).run()
  else db.delete(edges).where(eq(edges.id, id)).run()
  return c.body(null, 204)
})

// Suggest an undefined edge A -> B wherever A's article links to B's article
// from a body paragraph. Nodes with no article are linked to the top search
// result for their name first. Returns the edges it created.
app.post('/edges/suggest', async (c) => {
  const all = db.select().from(nodes).all()
  for (const n of all.filter((n) => !n.articleTitle)) {
    try {
      const [top] = await searchTitles(n.term)
      if (!top) continue
      n.articleTitle = top.title
      db.update(nodes).set({ articleTitle: top.title }).where(eq(nodes.id, n.id)).run()
    } catch {
      /* search unavailable; try again on the next pass */
    }
  }
  const byTitle = new Map(all.filter((n) => n.articleTitle).map((n) => [displayTitle(n.articleTitle!), n]))
  const created: GraphEdge[] = []
  for (const source of byTitle.values()) {
    let article
    try {
      article = await getArticle(source.articleTitle!)
    } catch {
      continue
    }
    if (!article) continue
    for (const link of articleLinks(article.html)) {
      const target = byTitle.get(link.target)
      if (!target || target.id === source.id || edgeBetween(source.id, target.id)) continue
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

function toEntry(row: typeof explanations.$inferSelect): NodeEntry {
  const anchor: SourceAnchor | null =
    row.anchorQuote && row.anchorArticleTitle
      ? {
          articleTitle: row.anchorArticleTitle,
          sectionTitle: row.anchorSectionTitle ?? '',
          quote: row.anchorQuote,
        }
      : null
  return { id: row.id, nodeId: row.nodeId, text: row.text, anchor, createdAt: row.createdAt }
}

// Explanations and questions share the same routes:
//   GET/POST /nodes/:id/explanations, DELETE /explanations/:id (and the same for questions)
for (const [kind, table] of Object.entries(entryTables) as Array<[EntryKind, typeof explanations]>) {
  app.get(`/nodes/:id/${kind}`, (c) => {
    const rows = db
      .select()
      .from(table)
      .where(eq(table.nodeId, c.req.param('id')))
      .orderBy(asc(table.createdAt))
      .all()
    return c.json(rows.map(toEntry))
  })

  app.post(`/nodes/:id/${kind}`, async (c) => {
    const body = await c.req.json<{ text?: string; anchor?: SourceAnchor | null }>()
    const text = body.text?.trim()
    if (!text) return c.json({ error: 'text is required' }, 400)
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
    return c.json(toEntry(row), 201)
  })

  app.delete(`/${kind}/:id`, (c) => {
    db.delete(table).where(eq(table.id, c.req.param('id'))).run()
    return c.body(null, 204)
  })
}

app.get('/search', async (c) => {
  const q = c.req.query('q')?.trim()
  if (!q) return c.json([])
  try {
    return c.json(await searchTitles(q))
  } catch (err) {
    return c.json({ error: (err as Error).message }, 502)
  }
})

app.get('/articles/:title', async (c) => {
  try {
    const article = await getArticle(c.req.param('title'), { refresh: c.req.query('refresh') === '1' })
    return article ? c.json(article) : c.json({ error: 'No Wikipedia article with that title' }, 404)
  } catch (err) {
    return c.json({ error: (err as Error).message }, 502)
  }
})

const port = Number(process.env.API_PORT ?? 3001)
serve({ fetch: app.fetch, port }, () => console.log(`API listening on http://localhost:${port}`))
