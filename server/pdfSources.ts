import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import type { PdfParserChoice, PdfSourceMeta, WebSourceCapture } from '../shared/types.ts'
import { toSafePdfUrl } from '../shared/webUrl.ts'
import { db, dbPath } from './db.ts'
import { createHttpSidecarParser, createPdfjsParser, createPdfStore, createRoutedPdfParser, probePdf, validatePageRange } from './pdf/index.ts'
import type { ParsedPdf, PdfPageRange, PdfParseOptions, PdfParser, PdfStore, PdfWarning } from './pdf/index.ts'
import { notes, pdfBlockGeometry, webSources } from './schema.ts'
import { ensureWebSourceIndexed } from './sourceIndex.ts'
import { summaryColumns, summaryOf, WebSourceInputError } from './webSources.ts'

export interface PdfSourceDeps {
  store: PdfStore
  textParser: PdfParser
  ocrParser?: PdfParser
}

export interface PdfUploadInput {
  bytes: Uint8Array
  filename?: string
  title?: string
  pageRange?: PdfPageRange
  parser?: PdfParserChoice
}

/** Raw PDFs sit next to the SQLite file, as `<db dir>/pdfs/<sha256>.pdf`. */
export function defaultPdfStore(): PdfStore {
  return createPdfStore(path.join(path.dirname(dbPath), 'pdfs'))
}

function defaultPdfSourceDeps(): PdfSourceDeps {
  const sidecarUrl = process.env.PDF_PARSER_URL
  return {
    store: defaultPdfStore(),
    textParser: createPdfjsParser(),
    ocrParser: sidecarUrl ? createHttpSidecarParser({ baseUrl: sidecarUrl }) : undefined,
  }
}

function chooseParser(choice: PdfParserChoice, deps: PdfSourceDeps): Pick<PdfParser, 'parse'> {
  if (choice === 'pdfjs') { return deps.textParser }
  if (choice === 'http_sidecar') {
    if (!deps.ocrParser) { throw new WebSourceInputError('The OCR parser is not configured. Set PDF_PARSER_URL.') }
    return deps.ocrParser
  }
  return createRoutedPdfParser({ textParser: deps.textParser, ocrParser: deps.ocrParser, probe: probePdf, allowFallbackToText: true })
}

// pdfjs names its errors instead of subclassing ones it exports.
const UNREADABLE_PDF_ERRORS = new Set(['InvalidPDFException', 'FormatError'])

async function parsePdf(parser: Pick<PdfParser, 'parse'>, bytes: Uint8Array, options: PdfParseOptions): Promise<ParsedPdf> {
  try {
    return await parser.parse(bytes, options)
  } catch (error) {
    if (error instanceof RangeError) { throw new WebSourceInputError(error.message) }
    if (error instanceof Error && error.name === 'PasswordException') { throw new WebSourceInputError('This PDF is password-protected') }
    if (error instanceof Error && UNREADABLE_PDF_ERRORS.has(error.name)) { throw new WebSourceInputError(`This file is not a readable PDF: ${error.message}`) }
    throw error
  }
}

function hasPdfHeader(bytes: Uint8Array): boolean {
  return Buffer.from(bytes.subarray(0, 1024)).includes('%PDF-')
}

function cleanFilename(raw: string | undefined): string | null {
  const name = raw?.split(/[\\/]/).pop()?.replaceAll(/\p{Cc}/gu, '').trim().slice(0, 200)
  return name || null
}

function warningText(w: PdfWarning): string {
  return w.pages?.length ? `${w.message} Pages ${w.pages.join(', ')}.` : w.message
}

/**
 * Saves an uploaded PDF as a Web Source, or returns the one already saved for the same bytes and
 * page range. The raw PDF goes into the PDF store before the row is written, so no row names a
 * missing file. Like `captureWebSource`, a Web Source with Notes keeps its html forever.
 */
export async function capturePdfSource(input: PdfUploadInput, deps: PdfSourceDeps = defaultPdfSourceDeps()): Promise<WebSourceCapture> {
  if (input.bytes.length === 0) { throw new WebSourceInputError('The file is empty') }
  if (!hasPdfHeader(input.bytes)) { throw new WebSourceInputError('The file is not a PDF') }
  if (input.pageRange) {
    try {
      validatePageRange(input.pageRange)
    } catch (error) {
      throw new WebSourceInputError(error instanceof Error ? error.message : String(error))
    }
  }
  const bytes = new Uint8Array(input.bytes)
  const filename = cleanFilename(input.filename)
  const parsed = await parsePdf(chooseParser(input.parser ?? 'auto', deps), bytes, {
    title: input.title?.trim() || undefined,
    filename: filename ?? undefined,
    pageRange: input.pageRange,
  })
  const { start, end } = parsed.pageRange
  const stored = await deps.store.put(bytes)
  const urlKey = start === 1 && end === parsed.totalPages ? `pdf:${stored.hash}` : `pdf:${stored.hash}:${start}-${end}`
  const pdfMeta: PdfSourceMeta = {
    totalPages: parsed.totalPages,
    pageRange: { start, end },
    parser: parsed.parser,
    filename,
    warnings: parsed.warnings.map(warningText),
    ...(parsed.structured && {
      parserVersion: parsed.structured.ir.parser.version,
      parseHash: parsed.structured.parseHash,
      engines: parsed.structured.ir.parser.engines,
      outlineSource: parsed.structured.ir.document.outlineSource,
    }),
  }
  const columns = { title: parsed.title, html: parsed.html, contentHash: parsed.contentHash, pdfMeta, capturedAt: new Date().toISOString() }
  let capture: WebSourceCapture
  try {
    capture = db.transaction((tx): WebSourceCapture => {
      const existing = tx.select(summaryColumns).from(webSources).where(eq(webSources.urlKey, urlKey)).get()
      if (!existing) {
        const row = tx
          .insert(webSources)
          .values({
            id: randomUUID(),
            urlKey,
            url: toSafePdfUrl(stored.hash),
            siteName: 'PDF',
            byline: null,
            captureMethod: 'pdf_upload',
            pdfHash: stored.hash,
            ...columns,
          })
          .returning(summaryColumns)
          .get()
        replaceGeometry(tx, row.id, parsed)
        return { source: summaryOf(row), created: true, pageChanged: false }
      }
      const pageChanged = parsed.contentHash !== existing.contentHash
      // A new parser version replaces the row; a parse that differs only in the upload's file name does not.
      const reparsed = pageChanged || existing.pdfMeta?.parser !== parsed.parser || existing.pdfMeta?.parserVersion !== pdfMeta.parserVersion
      const hasNotes = !!tx.select({ id: notes.id }).from(notes).where(eq(notes.webSourceId, existing.id)).get()
      if (!reparsed || hasNotes) { return { source: summaryOf(existing), created: false, pageChanged } }
      const row = tx.update(webSources).set(columns).where(eq(webSources.id, existing.id)).returning(summaryColumns).get()
      replaceGeometry(tx, row.id, parsed)
      return { source: summaryOf(row), created: false, pageChanged }
    })
  } catch (error) {
    if (stored.created) { await cleanupOrphanPdf(stored.hash, deps.store) }
    throw error
  }
  // After the commit, so a failed index never orphans the stored PDF. Does nothing when the index is current.
  ensureWebSourceIndexed(capture.source.id, parsed.structured)
  return capture
}

type DbTx = Parameters<Parameters<typeof db.transaction>[0]>[0]

const GEOMETRY_ROWS_PER_INSERT = 500

/** Swaps a Web Source's block geometry for the new parse's. A legacy parse has none. */
function replaceGeometry(tx: DbTx, webSourceId: string, parsed: ParsedPdf): void {
  tx.delete(pdfBlockGeometry).where(eq(pdfBlockGeometry.webSourceId, webSourceId)).run()
  const rows = (parsed.structured?.ir.blocks ?? []).map((block) => ({
    webSourceId,
    blockId: block.id,
    linesJson: block.lines,
    regionsJson: block.regions,
    inlineJson: block.inline,
  }))
  for (let i = 0; i < rows.length; i += GEOMETRY_ROWS_PER_INSERT) {
    tx.insert(pdfBlockGeometry).values(rows.slice(i, i + GEOMETRY_ROWS_PER_INSERT)).run()
  }
}

/** The raw PDF of a Web Source made by `capturePdfSource`, or null for a web page or a missing file. */
export async function getPdfFile(id: string, store: PdfStore = defaultPdfStore()): Promise<{ bytes: Uint8Array; filename: string } | null> {
  const row = db
    .select({ title: webSources.title, pdfHash: webSources.pdfHash, pdfMeta: webSources.pdfMeta })
    .from(webSources)
    .where(eq(webSources.id, id))
    .get()
  if (!row?.pdfHash) { return null }
  const bytes = await store.get(row.pdfHash)
  return bytes ? { bytes, filename: row.pdfMeta?.filename ?? `${row.title || 'document'}.pdf` } : null
}

/** Deletes the raw PDF once no Web Source names it. One PDF backs every page range saved from it. */
export async function cleanupOrphanPdf(pdfHash: string, store: PdfStore = defaultPdfStore()): Promise<void> {
  if (db.select({ id: webSources.id }).from(webSources).where(eq(webSources.pdfHash, pdfHash)).get()) { return }
  await store.delete(pdfHash)
}
