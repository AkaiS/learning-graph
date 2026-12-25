import { Hono } from 'hono'
import type { Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { errorMessage } from '../shared/errorMessage.ts'
import { CoursePlace, PdfParserChoice } from '../shared/types.ts'
import { noteJoinedNode, noteLeftNode, toNoteEntries, toNoteEntry } from './entries.ts'
import { capturePdfSource, cleanupOrphanPdf, getPdfFile } from './pdfSources.ts'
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
  setCoursePlace,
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

const MAX_PAGE_BYTES = 12 * 1024 * 1024

function urlOf(body: { url?: unknown }): string {
  if (typeof body.url !== 'string' || !body.url.trim()) { throw new WebSourceInputError('url is required') }
  return body.url
}

const textOf = (value: unknown): string | undefined => (typeof value === 'string' && value ? value : undefined)

function coursePlaceOf(body: { coursePlace?: unknown }): CoursePlace | undefined {
  if (body.coursePlace === undefined || body.coursePlace === null) { return undefined }
  const place = CoursePlace.safeParse(body.coursePlace)
  if (!place.success) { throw new WebSourceInputError('coursePlace is not a valid Course Place') }
  return place.data
}

webSourceRoutes.post('/web-sources/lookup', async (c) => {
  try {
    return c.json({ source: lookupWebSource(urlOf(await c.req.json<{ url?: unknown }>())) })
  } catch (error) {
    return failure(c, error)
  }
})

webSourceRoutes.post('/web-sources/preview', bodyLimit({ maxSize: MAX_PAGE_BYTES }), async (c) => {
  try {
    const body = await c.req.json<{ url?: unknown; html?: unknown; title?: unknown }>()
    return c.json(await previewWebSource({ url: urlOf(body), html: textOf(body.html), title: textOf(body.title) }))
  } catch (error) {
    return failure(c, error)
  }
})

webSourceRoutes.post('/web-sources', bodyLimit({ maxSize: MAX_PAGE_BYTES }), async (c) => {
  try {
    const body = await c.req.json<{ url?: unknown; html?: unknown; title?: unknown; previewId?: unknown; coursePlace?: unknown }>()
    const result = await captureWebSource({
      url: urlOf(body),
      html: textOf(body.html),
      title: textOf(body.title),
      previewId: textOf(body.previewId),
      coursePlace: coursePlaceOf(body),
    })
    return c.json(result, result.created ? 201 : 200)
  } catch (error) {
    return failure(c, error)
  }
})

webSourceRoutes.post('/web-sources/pdf', bodyLimit({ maxSize: 50 * 1024 * 1024 }), async (c) => {
  const form = await c.req.formData().catch(() => null)
  const file = form?.get('file')
  if (!form || !file || typeof file === 'string') { return c.json({ error: 'file is required' }, 400) }
  const field = (name: string) => {
    const value = form.get(name)
    return typeof value === 'string' && value.trim() ? value.trim() : undefined
  }
  const [startPage, endPage] = [field('startPage'), field('endPage')]
  if ((startPage === undefined) !== (endPage === undefined)) { return c.json({ error: 'startPage and endPage go together' }, 400) }
  const parser = PdfParserChoice.safeParse(field('parser') ?? 'auto')
  if (!parser.success) { return c.json({ error: 'parser must be auto, pdfjs, or http_sidecar' }, 400) }
  try {
    const result = await capturePdfSource({
      bytes: new Uint8Array(await file.arrayBuffer()),
      filename: file.name,
      title: field('title'),
      pageRange: startPage && endPage ? { start: Number(startPage), end: Number(endPage) } : undefined,
      parser: parser.data,
    })
    return c.json(result, result.created ? 201 : 200)
  } catch (error) {
    return failure(c, error)
  }
})

webSourceRoutes.post('/web-sources/capture-note', async (c) => {
  const body = await c.req.json<{ url?: unknown; previewId?: unknown; text?: unknown; nodeIds?: unknown; domainId?: unknown; coursePlace?: unknown }>()
  if (typeof body.url !== 'string' || !body.url.trim()) { return c.json({ error: 'url is required' }, 400) }
  if (typeof body.text !== 'string' || !body.text.trim()) { return c.json({ error: 'text is required' }, 400) }
  const nodeIds = body.nodeIds ?? []
  if (!Array.isArray(nodeIds) || !nodeIds.every((id): id is string => typeof id === 'string' && id.length > 0)) {
    return c.json({ error: 'nodeIds must be a list of concept ids' }, 400)
  }
  try {
    const { source, note } = await captureWebSourceNote({
      url: body.url,
      previewId: textOf(body.previewId),
      coursePlace: coursePlaceOf(body),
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

/** A `Content-Disposition` filename: printable ASCII in `filename`, the exact name in `filename*`. */
function contentDisposition(filename: string): string {
  return `inline; filename="${filename.replaceAll(/[^\u0020-\u007E]|["\\]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(filename).replaceAll(/['()*]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`)}`
}

webSourceRoutes.get('/web-sources/:id/pdf', async (c) => {
  const file = await getPdfFile(c.req.param('id'))
  if (!file) { return c.json({ error: 'not found' }, 404) }
  return new Response(file.bytes.slice(), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': contentDisposition(file.filename),
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, max-age=3600',
    },
  })
})

webSourceRoutes.put('/web-sources/:id/course-place', async (c) => {
  try {
    const coursePlace = coursePlaceOf(await c.req.json<{ coursePlace?: unknown }>())
    if (!coursePlace) { throw new WebSourceInputError('coursePlace is required') }
    return c.json(setCoursePlace(c.req.param('id'), coursePlace))
  } catch (error) {
    return failure(c, error)
  }
})

webSourceRoutes.get('/web-sources/:id/notes', (c) => c.json(toNoteEntries(webSourceNotes(c.req.param('id')))))

webSourceRoutes.delete('/web-sources/:id', async (c) => {
  const result = deleteWebSource(c.req.param('id'), c.req.query('withNotes') === '1')
  if (result.status === 'not_found') { return c.json({ error: 'not found' }, 404) }
  if (result.status === 'has_notes') {
    return c.json({ error: 'This web source has notes. Delete them with it?', noteCount: result.noteCount }, 409)
  }
  for (const nodeId of result.nodeIds) { noteLeftNode(nodeId) }
  if (result.deletedPdfHash) { await cleanupOrphanPdf(result.deletedPdfHash) }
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
