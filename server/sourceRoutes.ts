import { Hono } from 'hono'
import { errorMessage } from '../shared/errorMessage.ts'
import { bindSource, boundSources, getSource, listSources, saveWikipediaSource, unbindSource } from './conceptSources.ts'
import type { BindingChange } from './conceptSources.ts'
import { createNodeFromSource } from './createNode.ts'
import { prefetchSourceClaims, refreshSourceClaims } from './sourceClaims.ts'
import { getArticle } from './wikipedia.ts'

export const sourceRoutes = new Hono()

sourceRoutes.get('/sources', (c) => c.json(listSources()))

sourceRoutes.post('/sources', async (c) => {
  const { wikipediaTitle } = await c.req.json<{ wikipediaTitle?: unknown }>()
  if (typeof wikipediaTitle !== 'string' || !wikipediaTitle.trim()) { return c.json({ error: 'wikipediaTitle is required' }, 400) }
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
  const { domainId } = await c.req.json<{ domainId?: string | null }>().catch(() => ({ domainId: null }))
  const source = getSource(c.req.param('id'))
  if (!source) { return c.json({ error: 'not found' }, 404) }
  const node = createNodeFromSource(source, domainId ?? null)
  prefetchSourceClaims(node.id, domainId ?? null)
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
