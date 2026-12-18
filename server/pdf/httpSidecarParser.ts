import { z } from 'zod'
import { assembleParsedPdf, pdfTitle } from './assemble.ts'
import { resolvePageRange, validatePageRange } from './chunk.ts'
import { markdownToHtml } from './markdown.ts'
import { PdfSidecarError } from './types.ts'
import type { ParsedPdf, PdfParseOptions, PdfParser, PdfWarning } from './types.ts'

const SidecarResponse = z.object({
  title: z.string().nullish(),
  html: z.string().nullish(),
  markdown: z.string().nullish(),
  total_pages: z.number().int().positive(),
  pages: z
    .array(z.object({ page_number: z.number().int().positive(), html: z.string().nullish(), markdown: z.string().nullish() }))
    .nullish(),
  warnings: z.array(z.string()).nullish(),
})

export interface HttpSidecarParserOptions {
  /** e.g. `http://127.0.0.1:8765` (`PDF_PARSER_URL`). */
  baseUrl: string
  timeoutMs?: number
  fetchImpl?: typeof fetch
}

/**
 * Sends the PDF to a local parsing service (services/pdf-parser) and sanitizes what it returns.
 * The service answers with HTML or Markdown, for the whole range, page by page, or both.
 */
export function createHttpSidecarParser({ baseUrl, timeoutMs = 120_000, fetchImpl = fetch }: HttpSidecarParserOptions): PdfParser {
  const url = `${baseUrl.replace(/\/$/, '')}/parse`
  return {
    name: 'http_sidecar',
    async parse(pdfBytes: Uint8Array, options: PdfParseOptions = {}): Promise<ParsedPdf> {
      if (options.pageRange) { validatePageRange(options.pageRange) }
      const form = new FormData()
      form.append('file', new Blob([pdfBytes.slice()], { type: 'application/pdf' }), options.filename ?? 'document.pdf')
      if (options.pageRange) {
        form.append('start_page', String(options.pageRange.start))
        form.append('end_page', String(options.pageRange.end))
      }
      if (options.filename) { form.append('filename', options.filename) }

      let response: Response
      try {
        response = await fetchImpl(url, { method: 'POST', body: form, signal: AbortSignal.timeout(timeoutMs) })
      } catch (error) {
        throw new PdfSidecarError(`PDF sidecar at ${url} did not answer: ${error instanceof Error ? error.message : String(error)}`, null, { cause: error })
      }
      if (!response.ok) {
        const detail = (await response.text().catch(() => '')).slice(0, 500)
        throw new PdfSidecarError(`PDF sidecar returned ${response.status}: ${detail}`, response.status)
      }
      const parsed = SidecarResponse.safeParse(await response.json().catch(() => null))
      if (!parsed.success) { throw new PdfSidecarError(`PDF sidecar sent an unexpected response: ${z.prettifyError(parsed.error)}`) }
      const body = parsed.data

      const { pageRange, warning } = resolvePageRange(options.pageRange, body.total_pages)
      const warnings: Array<PdfWarning> = [
        ...(warning ? [warning] : []),
        ...(body.warnings ?? []).map((message): PdfWarning => ({ code: 'sidecar_warning', message })),
      ]
      const pages = (body.pages ?? [])
        .map((page) => ({ pageNumber: page.page_number, html: page.html ?? markdownToHtml(page.markdown ?? '') }))
        .toSorted((a, b) => a.pageNumber - b.pageNumber)
      pages.forEach(({ pageNumber }, i) => {
        if (pageNumber < pageRange.start || pageNumber > pageRange.end || pageNumber === pages[i - 1]?.pageNumber) {
          throw new PdfSidecarError(`PDF sidecar returned page ${pageNumber} twice or outside pages ${pageRange.start}-${pageRange.end}`)
        }
      })
      const documentHtml = body.html ?? (typeof body.markdown === 'string' ? markdownToHtml(body.markdown) : undefined)
      if (documentHtml === undefined && pages.length === 0) {
        throw new PdfSidecarError('PDF sidecar returned no html, markdown, or pages')
      }
      return assembleParsedPdf({
        parser: 'http_sidecar',
        pdfBytes,
        title: pdfTitle(options, body.title),
        totalPages: body.total_pages,
        pageRange,
        pages,
        documentHtml,
        warnings,
      })
    },
  }
}
