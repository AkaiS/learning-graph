import http from 'node:http'
import https from 'node:https'
import { z } from 'zod'
import { assembleParsedPdf, assembleStructuredPdf, pdfTitle, sha256 } from './assemble.ts'
import { resolvePageRange, validatePageRange } from './chunk.ts'
import { markdownToHtml } from './markdown.ts'
import { middleJsonToPdf } from './middleJson.ts'
import { PdfSidecarError } from './types.ts'
import type { ParsedPdf, PdfParseOptions, PdfParser, PdfWarning } from './types.ts'

async function postMultipart(urlString: string, form: FormData, timeoutMs: number): Promise<Response> {
  const target = new URL(urlString)
  if (target.protocol !== 'http:' && target.protocol !== 'https:') {
    throw new TypeError(`Unsupported sidecar protocol: ${target.protocol}`)
  }
  const encoded = new Response(form)
  const contentType = encoded.headers.get('content-type')
  const body = Buffer.from(await encoded.arrayBuffer())
  const transport = target.protocol === 'https:' ? https : http

  const requestHeaders: http.OutgoingHttpHeaders = { 'content-length': String(body.length) }
  if (contentType) { requestHeaders['content-type'] = contentType }

  return new Promise((resolve, reject) => {
    const req = transport.request(
      target,
      {
        method: 'POST',
        headers: requestHeaders,
        signal: AbortSignal.timeout(timeoutMs),
        timeout: 0,
      },
      (res) => {
        const chunks: Array<Buffer> = []
        res.on('data', (chunk: Buffer) => chunks.push(chunk))
        res.on('end', () => {
          const headers = new Headers()
          for (const [k, v] of Object.entries(res.headers)) {
            if (typeof v === 'string') { headers.append(k, v) }
            else if (Array.isArray(v)) {
              for (const item of v) { headers.append(k, item) }
            }
          }
          resolve(new Response(Buffer.concat(chunks), { status: res.statusCode ?? 500, headers }))
        })
        res.on('error', reject)
      },
    )
    req.setTimeout(0)
    req.on('error', reject)
    req.end(body)
  })
}

const SidecarResponse = z.object({
  title: z.string().nullish(),
  html: z.string().nullish(),
  markdown: z.string().nullish(),
  /** MinerU's `docvortex.middle` 2.0 document; `middleJsonToPdf` checks its shape. */
  middle_json: z.unknown().nullish(),
  total_pages: z.number().int().positive(),
  pages: z
    .array(z.object({ page_number: z.number().int().positive(), html: z.string().nullish(), markdown: z.string().nullish() }))
    .nullish(),
  warnings: z.array(z.string()).nullish(),
})

/** The sidecar's own `PDF_PARSER_TIMEOUT_SECONDS` default, so the client never gives up on a parse the sidecar is still running. */
export const DEFAULT_SIDECAR_TIMEOUT_MS = 1_800_000

export interface HttpSidecarParserOptions {
  /** e.g. `http://127.0.0.1:8765` (`PDF_PARSER_URL`). */
  baseUrl: string
  /** Defaults to `PDF_PARSER_TIMEOUT_MS`, else DEFAULT_SIDECAR_TIMEOUT_MS. */
  timeoutMs?: number
  fetchImpl?: typeof fetch
}

/**
 * Sends the PDF to a local parsing service (services/pdf-parser). It asks for MinerU's middle JSON
 * and builds the structured parse from it. A service that answers with HTML or Markdown instead,
 * for the whole range, page by page, or both, gets the legacy sanitized parse.
 */
export function createHttpSidecarParser({ baseUrl, timeoutMs = Number(process.env.PDF_PARSER_TIMEOUT_MS) || DEFAULT_SIDECAR_TIMEOUT_MS, fetchImpl }: HttpSidecarParserOptions): PdfParser {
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
      form.append('format', 'middle_json')

      let response: Response
      try {
        // Default uses node:http(s) with socket timeout disabled so undici's 300s headersTimeout
        // never aborts a long-running textbook OCR job before timeoutMs.
        response = fetchImpl
          ? await fetchImpl(url, { method: 'POST', body: form, signal: AbortSignal.timeout(timeoutMs) })
          : await postMultipart(url, form, timeoutMs)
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
      if (body.middle_json !== undefined && body.middle_json !== null) {
        const structured = middleJsonToPdf(body.middle_json, {
          sourceHash: sha256(pdfBytes),
          byteLength: pdfBytes.byteLength,
          totalPages: body.total_pages,
          pageRange,
          filename: options.filename ?? null,
        })
        return assembleStructuredPdf({
          parser: 'http_sidecar',
          pdfBytes,
          title: pdfTitle(options, body.title, structured.document.title),
          totalPages: body.total_pages,
          pageRange,
          warnings,
          structured,
        })
      }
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
