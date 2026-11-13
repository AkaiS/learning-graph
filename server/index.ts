import { randomUUID } from 'node:crypto'
import { serve } from '@hono/node-server'
import { asc, eq } from 'drizzle-orm'
import { Hono } from 'hono'
import type { EntryKind, NodeEntry, SourceAnchor } from '../shared/types.ts'
import { db } from './db.ts'
import { edges, explanations, nodes, questions } from './schema.ts'
import { getArticle, searchTitles } from './wikipedia.ts'

const app = new Hono().basePath('/api')
const now = () => new Date().toISOString()

app.get('/graph', (c) =>
  c.json({
    nodes: db.select().from(nodes).all(),
    edges: db.select().from(edges).all(),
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

app.post('/edges', async (c) => {
  const body = await c.req.json<{ sourceId?: string; targetId?: string }>()
  if (!body.sourceId || !body.targetId || body.sourceId === body.targetId) {
    return c.json({ error: 'sourceId and targetId must be two different nodes' }, 400)
  }
  const row = { id: randomUUID(), sourceId: body.sourceId, targetId: body.targetId, createdAt: now() }
  db.insert(edges).values(row).run()
  return c.json(row, 201)
})

app.delete('/edges/:id', (c) => {
  db.delete(edges).where(eq(edges.id, c.req.param('id'))).run()
  return c.body(null, 204)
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
    const article = await getArticle(c.req.param('title'))
    return article ? c.json(article) : c.json({ error: 'No Wikipedia article with that title' }, 404)
  } catch (err) {
    return c.json({ error: (err as Error).message }, 502)
  }
})

const port = Number(process.env.API_PORT ?? 3001)
serve({ fetch: app.fetch, port }, () => console.log(`API listening on http://localhost:${port}`))
