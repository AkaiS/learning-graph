import { Hono } from 'hono'
import type { Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { errorMessage } from '../shared/errorMessage.ts'
import { noteJoinedNode, noteLeftNode, toNoteEntries, toNoteEntry } from './entries.ts'
import { NoArticleError } from './webCapture.ts'
import { WebFetchError } from './webFetch.ts'
import {
  captureWebSource,
  captureWebSourceNote,
  deleteWebSource,
  getWebSource,
  listWebSources,
  lookupWebSource,
  matchingArticles,
  previewWebSource,
  verifiedPassages,
  WebSourceConflictError,
  WebSourceInputError,
  WebSourceNotFoundError,
  webSourceNotes,
} from './webSources.ts'

export const webSourceRoutes = new Hono()

function failure(c: Context, error: unknown) {
  if (error instanceof WebSourceInputError) {
    return c.json({ error: error.message, wikipediaTitle: error.wikipediaTitle }, 400)
  }
  if (error instanceof WebSourceNotFoundError) { return c.json({ error: error.message }, 404) }
  if (error instanceof WebSourceConflictError) { return c.json({ error: error.message }, 409) }
  if (error instanceof NoArticleError) { return c.json({ error: error.message }, 422) }
  if (error instanceof WebFetchError) { return c.json({ error: error.message }, 502) }
  return c.json({ error: errorMessage(error) }, 502)
}

async function urlOf(c: Context): Promise<string> {
  const { url } = await c.req.json<{ url?: unknown }>()
  if (typeof url !== 'string' || !url.trim()) { throw new WebSourceInputError('url is required') }
  return url
}

// URLs travel in POST bodies so they stay out of request spans and server logs.
webSourceRoutes.post('/web-sources/lookup', async (c) => {
  try {
    return c.json({ source: lookupWebSource(await urlOf(c)) })
  } catch (error) {
    return failure(c, error)
  }
})

webSourceRoutes.post('/web-sources/preview', async (c) => {
  try {
    return c.json(await previewWebSource(await urlOf(c)))
  } catch (error) {
    return failure(c, error)
  }
})

webSourceRoutes.post('/web-sources', bodyLimit({ maxSize: 12 * 1024 * 1024 }), async (c) => {
  const body = await c.req.json<{ url?: unknown; html?: unknown; title?: unknown; previewId?: unknown }>()
  if (typeof body.url !== 'string' || !body.url.trim()) { return c.json({ error: 'url is required' }, 400) }
  try {
    const result = await captureWebSource({
      url: body.url,
      html: typeof body.html === 'string' && body.html ? body.html : undefined,
      title: typeof body.title === 'string' ? body.title : undefined,
      previewId: typeof body.previewId === 'string' ? body.previewId : undefined,
    })
    return c.json(result, result.created ? 201 : 200)
  } catch (error) {
    return failure(c, error)
  }
})

// Saves the Web Source and the Note on it together, so a refused Note never leaves a saved Web Source behind.
webSourceRoutes.post('/web-sources/capture-note', async (c) => {
  const body = await c.req.json<{ url?: unknown; previewId?: unknown; text?: unknown; nodeIds?: unknown; domainId?: unknown }>()
  if (typeof body.url !== 'string' || !body.url.trim()) { return c.json({ error: 'url is required' }, 400) }
  if (typeof body.text !== 'string' || !body.text.trim()) { return c.json({ error: 'text is required' }, 400) }
  const nodeIds = body.nodeIds ?? []
  if (!Array.isArray(nodeIds) || !nodeIds.every((id): id is string => typeof id === 'string' && id.length > 0)) {
    return c.json({ error: 'nodeIds must be a list of concept ids' }, 400)
  }
  try {
    const { source, note } = await captureWebSourceNote({
      url: body.url,
      previewId: typeof body.previewId === 'string' ? body.previewId : undefined,
      text: body.text,
      nodeIds,
    })
    const domainId = typeof body.domainId === 'string' ? body.domainId : null
    for (const nodeId of new Set(nodeIds)) { noteJoinedNode(nodeId, domainId) }
    return c.json({ source, note: toNoteEntry(note) }, 201)
  } catch (error) {
    return failure(c, error)
  }
})

webSourceRoutes.get('/web-sources', (c) => c.json(listWebSources(c.req.query('q'))))

webSourceRoutes.get('/web-sources/:id', (c) => {
  const article = getWebSource(c.req.param('id'))
  return article ? c.json(article) : c.json({ error: 'not found' }, 404)
})

webSourceRoutes.get('/web-sources/:id/notes', (c) => c.json(toNoteEntries(webSourceNotes(c.req.param('id')))))

webSourceRoutes.delete('/web-sources/:id', (c) => {
  const result = deleteWebSource(c.req.param('id'), c.req.query('withNotes') === '1')
  if (result.status === 'not_found') { return c.json({ error: 'not found' }, 404) }
  if (result.status === 'has_notes') {
    return c.json({ error: 'This web source has notes. Delete them with it?', noteCount: result.noteCount }, 409)
  }
  for (const nodeId of result.nodeIds) { noteLeftNode(nodeId) }
  return c.body(null, 204)
})

webSourceRoutes.get('/nodes/:id/articles', (c) => c.json(matchingArticles(c.req.param('id'))))

webSourceRoutes.get('/verified-passages', (c) =>
  c.json(
    verifiedPassages({
      article: c.req.query('article') || undefined,
      webSourceId: c.req.query('webSource') || undefined,
      nodeId: c.req.query('nodeId') || undefined,
    }),
  ),
)
