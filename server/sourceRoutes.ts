import { eq } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod/mini'
import type { Context } from 'hono'
import { errorMessage } from '../shared/errorMessage.ts'
import { bindSource, boundSources, getSource, listSources, saveWikipediaSource, unbindSource } from './conceptSources.ts'
import type { BindingChange } from './conceptSources.ts'
import { createNodeFromSource } from './createNode.ts'
import { db } from './db.ts'
import { domains } from './schema.ts'
import { prefetchSourceClaims, refreshSourceClaims } from './sourceClaims.ts'
import { getArticle } from './wikipedia.ts'

export const sourceRoutes = new Hono()

const SaveBody = z.object({ wikipediaTitle: z.string() })
const ConceptBody = z.object({ domainId: z.optional(z.nullable(z.string())) })

/** Parses the JSON body, an empty body as `{}`. Null when it is not JSON or does not fit `schema`. */
async function parseBody<T>(c: Context, schema: z.ZodMiniType<T>): Promise<T | null> {
  const text = await c.req.text()
  try {
    const parsed = schema.safeParse(text.trim() ? JSON.parse(text) : {})
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

sourceRoutes.get('/sources', (c) => c.json(listSources()))

sourceRoutes.post('/sources', async (c) => {
  const wikipediaTitle = (await parseBody(c, SaveBody))?.wikipediaTitle
  if (!wikipediaTitle?.trim()) { return c.json({ error: 'wikipediaTitle is required' }, 400) }
  try {
    const article = await getArticle(wikipediaTitle)
    if (!article) { return c.json({ error: `No Wikipedia article "${wikipediaTitle}"` }, 404) }
    const { source, created } = saveWikipediaSource(article.title)
    return c.json(source, created ? 201 : 200)
  } catch (error) {
    return c.json({ error: errorMessage(error) }, 502)
  }
})

sourceRoutes.post('/sources/:id/concept', async (c) => {
  const body = await parseBody(c, ConceptBody)
  if (!body) { return c.json({ error: 'body must be {"domainId"?: string | null}' }, 400) }
  const domainId = body.domainId ?? null
  if (domainId !== null && !db.select().from(domains).where(eq(domains.id, domainId)).get()) {
    return c.json({ error: 'domain not found' }, 404)
  }
  const source = getSource(c.req.param('id'))
  if (!source) { return c.json({ error: 'not found' }, 404) }
  const node = createNodeFromSource(source, domainId)
  prefetchSourceClaims(node.id, domainId)
  return c.json(node, 201)
})

sourceRoutes.get('/nodes/:id/sources', (c) => c.json(boundSources(c.req.param('id'))))

function changed(change: BindingChange | null) {
  if (change?.primaryChanged) { refreshSourceClaims(change.node.id) }
  return change?.node ?? null
}

sourceRoutes.put('/nodes/:id/sources/:sourceId', (c) => {
  const node = changed(bindSource(c.req.param('id'), c.req.param('sourceId')))
  return node ? c.json(node) : c.json({ error: 'not found' }, 404)
})

sourceRoutes.delete('/nodes/:id/sources/:sourceId', (c) => {
  const node = changed(unbindSource(c.req.param('id'), c.req.param('sourceId')))
  return node ? c.json(node) : c.json({ error: 'not found' }, 404)
})
