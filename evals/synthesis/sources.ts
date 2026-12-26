// The documents this suite reads. Each one is fetched once into evals/synthesis/cache/ (git-ignored),
// then saved into the current LG_DB_PATH through the app's own Wikipedia cache, page capture, or PDF upload.
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout } from 'node:timers/promises'
import { eq } from 'drizzle-orm'
import { downloadPages } from '../../scripts/extraction/pages.ts'
import { articleParagraphs, promptText } from '../../server/articleText.ts'
import { saveWikipediaSource } from '../../server/conceptSources.ts'
import { db } from '../../server/db.ts'
import { createPdfjsParser } from '../../server/pdf/index.ts'
import { capturePdfSource, defaultPdfStore } from '../../server/pdfSources.ts'
import { articles, sources, webSources } from '../../server/schema.ts'
import { captureWebSource } from '../../server/webSources.ts'
import { normalizeTitle } from '../../server/wikipedia.ts'
import type { Document } from './dataset.ts'

export interface SavedDocument {
  id: string
  title: string
  /** `sources.id`, for bindSource. */
  sourceId: string
  webSourceId: string | null
  /** The paragraphs a reader sees, with the ids a Source Passage names. */
  paragraphs: Array<{ id: string; section: string; text: string }>
}

const CACHE = join(import.meta.dirname, 'cache')
const FETCH_ATTEMPTS = 4
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

const fileOf = (doc: Document) => join(CACHE, doc.kind === 'wikipedia' ? `${doc.revision}.html` : `${doc.id}.${doc.kind === 'pdf' ? 'pdf' : 'html'}`)

/** The pinned bytes of a page or PDF. The Internet Archive answers 429 to a burst, so one at a time and with a pause. */
async function pinnedBytes(doc: Exclude<Document, { kind: 'wikipedia' }>): Promise<Buffer> {
  const file = fileOf(doc)
  for (let attempt = 1; !existsSync(file); attempt++) {
    console.error(`Fetching ${doc.id} from ${doc.archived}`)
    const response = await fetch(doc.archived, { headers: { 'User-Agent': 'learning-graph-eval/0.1' } })
    if (response.ok) { writeFileSync(file, Buffer.from(await response.arrayBuffer())) }
    else if (attempt === FETCH_ATTEMPTS) { throw new Error(`${doc.archived} answered ${response.status}`) }
    else { await setTimeout(attempt * 10_000) }
  }
  const bytes = readFileSync(file)
  if (sha256(bytes) !== doc.sha256) { throw new Error(`${file} is not the pinned file (sha256 ${sha256(bytes)}). Delete it and run again.`) }
  return bytes
}

const sourceIdOf = (webSourceId: string) => {
  const row = db.select({ id: sources.id }).from(sources).where(eq(sources.webSourceId, webSourceId)).get()
  if (!row) { throw new Error(`No Source for ${webSourceId}`) }
  return row.id
}

const readerParagraphs = (html: string) => articleParagraphs(html).map((p) => ({ id: p.id, section: p.section, text: promptText(p) }))

async function save(doc: Document): Promise<SavedDocument> {
  if (doc.kind === 'wikipedia') {
    const html = readFileSync(fileOf(doc), 'utf8')
    const title = normalizeTitle(doc.title)
    db.insert(articles)
      .values({ title, html, canonicalUrl: `https://en.wikipedia.org/wiki/${title}`, fetchedAt: new Date().toISOString(), revision: doc.revision })
      .run()
    return { id: doc.id, title: doc.title, sourceId: saveWikipediaSource(doc.title).source.id, webSourceId: null, paragraphs: readerParagraphs(html) }
  }
  const bytes = await pinnedBytes(doc)
  const { source } =
    doc.kind === 'web'
      ? await captureWebSource({ url: doc.url, html: bytes.toString('utf8') })
      : await capturePdfSource({ bytes, filename: doc.filename, title: doc.title }, { store: defaultPdfStore(), textParser: createPdfjsParser() })
  const row = db.select({ html: webSources.html }).from(webSources).where(eq(webSources.id, source.id)).get()
  return { id: doc.id, title: source.title, sourceId: sourceIdOf(source.id), webSourceId: source.id, paragraphs: readerParagraphs(row?.html ?? '') }
}

export async function saveDocuments(documents: Array<Document>): Promise<Map<string, SavedDocument>> {
  await downloadPages(documents.filter((d) => d.kind === 'wikipedia'), CACHE)
  const saved = new Map<string, SavedDocument>()
  for (const doc of documents) { saved.set(doc.id, await save(doc)) }
  return saved
}
