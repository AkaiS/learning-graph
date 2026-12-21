import { createHash } from 'node:crypto'
import { parse } from 'node-html-parser'
import { normalize } from '../../shared/articleText.ts'
import { articleParagraphs, elementText } from '../articleText.ts'
import type { StructuredParsedPdf } from '../../shared/pdfTypes.ts'
import { sanitizeAndStructureHtml } from '../webCapture.ts'
import { pdfArticleHtml, pdfPageHtml, pdfParagraphs } from './html.ts'
import { canonicalParseHash } from './ids.ts'
import { PdfSidecarError } from './types.ts'
import type { ParsedPdf, PdfPageRange, PdfParserName, PdfWarning } from './types.ts'

export interface RawPdfPage {
  pageNumber: number
  /** Untrusted HTML; sanitized here. */
  html: string
}

export interface AssembleInput {
  parser: PdfParserName
  pdfBytes: Uint8Array
  title: string
  totalPages: number
  pageRange: PdfPageRange
  pages: Array<RawPdfPage>
  /** Untrusted HTML for the whole range, when the parser does not build it from `pages`. */
  documentHtml?: string
  warnings: Array<PdfWarning>
}

/**
 * Sanitizes both parsers' output the same way. Each page is sanitized on its own, continuing
 * the `lgp-<n>` numbering, so its ids match the same paragraphs in the document. Without
 * `documentHtml`, the document is the sanitized pages joined, so a section that crosses a page
 * break keeps its heading. A page's `charCount` counts its paragraphs as the document reads them.
 */
export function assembleParsedPdf(input: AssembleInput): ParsedPdf {
  let next = 1
  const pages = input.pages.map((page) => {
    const html = sanitizeAndStructureHtml(page.html, { allowMath: true, firstParagraphNumber: next })
    // sanitizeAndStructureHtml drops every id it did not number.
    const ids = new Set(parse(html).querySelectorAll('[id]').map((el) => el.id))
    next += ids.size
    return { pageNumber: page.pageNumber, html, ids }
  })
  const html = sanitizeAndStructureHtml(input.documentHtml ?? pages.map((p) => p.html).join('\n'), { allowMath: true })
  if (input.documentHtml !== undefined && pages.length > 0) { assertPagesMatchDocument(html, pages.map((p) => p.html)) }
  const paragraphs = articleParagraphs(html)
  return {
    title: input.title,
    html,
    contentHash: sha256(html),
    sourceHash: sha256(input.pdfBytes),
    totalPages: input.totalPages,
    pageRange: input.pageRange,
    parser: input.parser,
    warnings: input.warnings,
    pages: pages.map(({ pageNumber, html, ids }) => ({
      pageNumber,
      html,
      charCount: paragraphs.reduce((sum, p) => sum + (ids.has(p.id) ? p.text.length : 0), 0),
    })),
  }
}

export interface AssembleStructuredInput {
  parser: PdfParserName
  pdfBytes: Uint8Array
  title: string
  totalPages: number
  pageRange: PdfPageRange
  warnings: Array<PdfWarning>
  structured: StructuredParsedPdf
}

/**
 * Renders a structured parse into the reader view. The HTML is built escaped from the IR, so it
 * skips the web-page sanitizer and keeps the `pb-` block IDs. A page's `charCount` counts the judge
 * paragraphs that start on it.
 */
export function assembleStructuredPdf(input: AssembleStructuredInput): ParsedPdf {
  const ir = input.structured
  const html = pdfArticleHtml(ir)
  const paragraphs = pdfParagraphs(ir.blocks, ir.sections, ir.callouts)
  const pageOf = new Map(ir.blocks.map((b) => [b.id, b.pageStart]))
  return {
    title: input.title,
    html,
    contentHash: sha256(html),
    sourceHash: sha256(input.pdfBytes),
    totalPages: input.totalPages,
    pageRange: input.pageRange,
    parser: input.parser,
    warnings: input.warnings,
    pages: ir.pages.map(({ page }) => ({
      pageNumber: page,
      html: pdfPageHtml(ir, page),
      charCount: paragraphs.reduce((sum, p) => sum + (pageOf.get(p.id) === page ? p.text.length : 0), 0),
    })),
    structured: { ir, parseHash: canonicalParseHash(ir) },
  }
}

/** A sidecar that sends both views must number the same paragraphs, with the same text, in each. */
function assertPagesMatchDocument(documentHtml: string, pageHtml: Array<string>): void {
  const document = idsAndTexts(documentHtml)
  const pages = pageHtml.flatMap(idsAndTexts)
  if (pages.length !== document.length || pages.some((entry, i) => entry !== document[i])) {
    throw new PdfSidecarError('PDF sidecar returned page HTML whose paragraphs do not match its document HTML')
  }
}

function idsAndTexts(html: string): Array<string> {
  return parse(html).querySelectorAll('[id]').map((el) => `${el.id}\u0000${elementText(el)}`)
}

export function escapeHtml(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

export function sha256(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex')
}

/** The caller's title, else the parser's guesses in order, else the file name without `.pdf`. */
export function pdfTitle(options: { title?: string; filename?: string }, ...guesses: Array<string | null | undefined>): string {
  for (const candidate of [options.title, ...guesses, options.filename?.replace(/\.pdf$/i, '')]) {
    const title = normalize(candidate ?? '')
    if (title) { return title }
  }
  return 'Untitled PDF'
}
