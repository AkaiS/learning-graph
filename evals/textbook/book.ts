// The one textbook this suite reads: fetched to evals/textbook/cache/ (git-ignored), checked
// against a pinned hash, and put through the app's own PDF upload into the current LG_DB_PATH.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { eq } from 'drizzle-orm'
import { baseBlockId, ensureWebSourceIndexed } from '../../server/sourceIndex.ts'
import { capturePdfSource, defaultPdfStore } from '../../server/pdfSources.ts'
import { db } from '../../server/db.ts'
import { createPdfjsParser } from '../../server/pdf/index.ts'
import type { ParsedPdf, PdfParser } from '../../server/pdf/index.ts'
import { sourceBlocks, sourceDocs, sourceSections } from '../../server/schema.ts'

const BOOK = {
  title: 'Fields and Circuits',
  author: 'Benjamin Crowell',
  revision: 'rev. May 3, 2021',
  url: 'https://archive.org/download/fac_20220102/fac.pdf',
  sha256: '9c38aaf10c581e3a4aa7b64866df5b7c8e2f8edeea69949b8298ac172637ac4d',
}

export interface BookBlock {
  /** source_blocks.block_id without the `~2` of a later piece. */
  id: string
  ordinal: number
  page: number
  sectionId: number
  heading: string
  /** source_sections.role. Search skips `exercises` by default. */
  role: string
  text: string
}

export interface Book {
  docId: string
  /** The title the app gave the upload, which the judge's context sentence names. */
  title: string
  blocks: Array<BookBlock>
  facts: {
    sha256: string
    pages: number
    chars: number
    blocks: number
    sections: number
    parser: string
    parserVersion: string | null
    parseHash: string | null
    /** Reading the PDF into blocks. */
    parseMs: number
    /** Writing the blocks, sections, and word index to SQLite. */
    indexMs: number
  }
}

const cacheFile = join(import.meta.dirname, 'cache', 'fac.pdf')
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

async function bookBytes(): Promise<Buffer> {
  if (!existsSync(cacheFile)) {
    console.error(`Fetching ${BOOK.title} (${BOOK.author}, ${BOOK.revision}) from ${BOOK.url}`)
    const response = await fetch(BOOK.url)
    if (!response.ok) { throw new Error(`${BOOK.url} answered ${response.status}`) }
    const bytes = Buffer.from(await response.arrayBuffer())
    if (sha256(bytes) !== BOOK.sha256) { throw new Error(`${BOOK.url} is not the pinned file (sha256 ${sha256(bytes)})`) }
    mkdirSync(join(import.meta.dirname, 'cache'), { recursive: true })
    writeFileSync(cacheFile, bytes)
  }
  const bytes = readFileSync(cacheFile)
  if (sha256(bytes) !== BOOK.sha256) { throw new Error(`${cacheFile} is not the pinned file. Delete it and run again.`) }
  return bytes
}

/** Uploads the book as a learner would. No PDF_PARSER_URL is used, so the OCR parser never runs. */
export async function openBook(): Promise<Book> {
  const bytes = await bookBytes()
  const pdfjs = createPdfjsParser()
  let parsed: ParsedPdf | undefined
  let parseMs = 0
  const textParser: PdfParser = {
    ...pdfjs,
    async parse(input, options) {
      const start = performance.now()
      parsed = await pdfjs.parse(input, options)
      parseMs = performance.now() - start
      return parsed
    },
  }
  const { source } = await capturePdfSource({ bytes, filename: 'fac.pdf' }, { store: defaultPdfStore(), textParser })

  // The upload indexed the book too. Index it again on its own to time only that.
  db.delete(sourceDocs).where(eq(sourceDocs.webSourceId, source.id)).run()
  const start = performance.now()
  const docId = ensureWebSourceIndexed(source.id, parsed?.structured)
  const indexMs = performance.now() - start
  if (!docId) { throw new Error('The book was not indexed') }

  const blocks = db
    .select({
      id: sourceBlocks.blockId,
      ordinal: sourceBlocks.ordinal,
      page: sourceBlocks.pageStart,
      sectionId: sourceBlocks.sectionId,
      heading: sourceBlocks.heading,
      role: sourceSections.role,
      text: sourceBlocks.text,
    })
    .from(sourceBlocks)
    .innerJoin(sourceSections, eq(sourceSections.id, sourceBlocks.sectionId))
    .where(eq(sourceBlocks.docId, docId))
    .orderBy(sourceBlocks.ordinal)
    .all()
    .map((b) => ({ ...b, id: baseBlockId(b.id), page: b.page ?? 0 }))
  const structured = parsed?.structured
  return {
    docId,
    title: source.title,
    blocks,
    facts: {
      sha256: BOOK.sha256,
      pages: parsed?.totalPages ?? 0,
      chars: blocks.reduce((n, b) => n + b.text.length, 0),
      blocks: blocks.length,
      sections: new Set(blocks.map((b) => b.sectionId)).size,
      parser: parsed?.parser ?? '',
      parserVersion: structured?.ir.parser.version ?? null,
      parseHash: structured?.parseHash ?? null,
      parseMs,
      indexMs,
    },
  }
}
