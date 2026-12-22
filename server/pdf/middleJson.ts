import { parse as parseHtml } from 'node-html-parser'
import { z } from 'zod'
import { normalize } from '../../shared/articleText.ts'
import type { PdfBBox, PdfFurniture, PdfInline, PdfPage, StructuredParsedPdf } from '../../shared/pdfTypes.ts'
import { cleanPdfText, cleanRun, SOFT_HYPHEN } from './dehyphenate.ts'
import type { TextPiece } from './dehyphenate.ts'
import { buildStructuredPdf, PDF_PARSER_VERSION } from './structure.ts'
import type { PendingBlock } from './structure.ts'
import { PdfSidecarError } from './types.ts'
import type { PdfPageRange } from './types.ts'

// MinerU 4.4.6 `--format middle_json` output: the `docvortex.middle` 2.0 schema in
// docvortex/schema.py (MiddleJson, PageInfo, PageBlock, InlineSpan). Block `bbox` is
// normalized [0, 1] from the top-left; `page_idx` is the 0-based physical page.

interface MiddleNode {
  type: string
  bbox?: Array<number> | null
  level?: number | null
  continues_prev?: boolean | null
  content?: string | Array<MiddleNode> | null
  styles?: Array<string> | null
  url?: string | null
}

const MiddleNode: z.ZodType<MiddleNode> = z.lazy(() =>
  z.object({
    type: z.string(),
    bbox: z.array(z.number()).length(4).nullish(),
    level: z.number().int().nullish(),
    continues_prev: z.boolean().nullish(),
    content: z.union([z.string(), z.array(MiddleNode)]).nullish(),
    styles: z.array(z.string()).nullish(),
    url: z.string().nullish(),
  }),
)

const nullishString = z.string().nullish()

export const MiddleJson = z.object({
  schema: z.literal('docvortex.middle'),
  schema_version: z.literal('2.0'),
  metadata: z.object({
    producer: z.object({ name: z.string(), version: z.string() }),
    document: z
      .object({
        title: nullishString,
        authors: z.array(z.string()).nullish(),
        subject: nullishString,
        keywords: z.array(z.string()).nullish(),
        languages: z.array(z.string()).nullish(),
        publisher: nullishString,
        created_at: nullishString,
        modified_at: nullishString,
        creator_application: nullishString,
        producer_application: nullishString,
      })
      .nullish(),
  }),
  extensions: z
    .object({
      docvortex_layout: z
        .object({ pages: z.array(z.object({ page_idx: z.number().int().nonnegative(), width_pt: z.number().positive(), height_pt: z.number().positive() })) })
        .nullish(),
    })
    .nullish(),
  pages: z.array(z.object({ page_idx: z.number().int().nonnegative(), blocks: z.array(MiddleNode) })),
})
export type MiddleJson = z.infer<typeof MiddleJson>

export interface MiddleJsonContext {
  sourceHash: string
  byteLength: number
  totalPages: number
  pageRange: PdfPageRange
  filename: string | null
}

const FURNITURE = new Map<string, PdfFurniture['role']>([['header', 'header'], ['footer', 'footer'], ['page_number', 'page_number'], ['aside_text', 'artifact']])
const STYLES = new Map<string, 'bold' | 'italic' | 'sup' | 'sub'>([['bold', 'bold'], ['italic', 'italic'], ['emphasis', 'italic'], ['superscript', 'sup'], ['subscript', 'sub']])
const TERMINAL = /[.?!]["'”’)\]]*$/u
const LIST_MARKER = /^(?:([•◦▪‣∙·*-])|(\(?(?:\d{1,3}|[a-z]|[ivx]{1,4})[.)]))\s+/u
const CAPTION_LABEL = /^(?:Figure|Fig\.|Table|Chart|Listing|Algorithm)\s+([A-Z]?\d+(?:[.-]\d+)*)/u
const FOOTNOTE_MARKER = /^(\d{1,3}|[*†‡§¶])\s+/u

/** Reads MinerU's `docvortex.middle` 2.0 JSON into the structured parse. Throws PdfSidecarError on any other shape. */
export function middleJsonToPdf(raw: unknown, ctx: MiddleJsonContext): StructuredParsedPdf {
  const parsed = MiddleJson.safeParse(raw)
  if (!parsed.success) { throw new PdfSidecarError(`PDF sidecar sent middle_json that is not docvortex.middle 2.0: ${z.prettifyError(parsed.error)}`) }
  const middle = parsed.data

  const sizes = new Map((middle.extensions?.docvortex_layout?.pages ?? []).map((p) => [p.page_idx + 1, { width: p.width_pt, height: p.height_pt }]))
  const blocksByPage = new Map(middle.pages.map((p) => [p.page_idx + 1, p.blocks]))
  for (const page of blocksByPage.keys()) {
    if (page < ctx.pageRange.start || page > ctx.pageRange.end) {
      throw new PdfSidecarError(`PDF sidecar returned page ${page} outside pages ${ctx.pageRange.start}-${ctx.pageRange.end}`)
    }
  }

  const pending: Array<PendingBlock> = []
  const pages: Array<PdfPage> = []
  const reader = createBlockReader(pending)
  let lastSize: { width: number; height: number } | undefined
  for (let page = ctx.pageRange.start; page <= ctx.pageRange.end; page++) {
    const size = sizes.get(page) ?? lastSize
    if (!size) { throw new PdfSidecarError(`PDF sidecar gave no size for page ${page}`) }
    lastSize = size
    const toPoints = (bbox: Array<number> | null | undefined): PdfBBox => {
      const [x0, y0, x1, y1] = (bbox ?? [0, 0, 1, 1]).map(unit)
      return [round(x0 * size.width), round(y0 * size.height), round(x1 * size.width), round(y1 * size.height)]
    }
    const furniture: Array<PdfFurniture> = []
    const before = pending.length
    for (const block of blocksByPage.get(page) ?? []) {
      const role = FURNITURE.get(block.type)
      if (role) {
        const text = cleanPdfText(plainText(block)).replace(/\u00AD$/u, '')
        if (text) { furniture.push({ role, text, bbox: toPoints(block.bbox) }) }
        continue
      }
      reader.read(block, page, toPoints)
    }
    const printed = furniture.find((f) => f.role === 'page_number' && f.text.length <= 12)?.text ?? null
    const hasText = pending.length > before || pending.some((b) => b.pieces.some((p) => p.page === page))
    pages.push({
      page,
      label: printed,
      labelSource: printed === null ? 'none' : 'printed_number',
      width: round(size.width),
      height: round(size.height),
      rotation: 0,
      textSource: hasText ? 'ocr' : 'none',
      columns: hasText ? 1 : 0,
      furniture,
    })
  }

  const doc = middle.metadata.document
  const metadataTitle = normalize(doc?.title ?? '')
  const firstHeading = pending.find((b) => b.kind === 'heading')?.pieces.map((p) => p.text).join(' ')
  const [title, titleSource] =
    metadataTitle && metadataTitle.toLowerCase() !== 'untitled'
      ? [metadataTitle, 'info' as const]
      : firstHeading
        ? [normalize(firstHeading.replaceAll(SOFT_HYPHEN, '')), 'first_heading' as const]
        : [normalize(ctx.filename?.replace(/\.pdf$/i, '') ?? '') || 'Untitled PDF', 'filename' as const]
  return buildStructuredPdf({
    parser: {
      name: 'mineru',
      version: PDF_PARSER_VERSION,
      textContract: 1,
      engines: [{ name: middle.metadata.producer.name, version: middle.metadata.producer.version }],
      options: { filename: ctx.filename, ocr: 'pages_without_text' },
    },
    document: {
      sourceHash: ctx.sourceHash,
      byteLength: ctx.byteLength,
      pdfVersion: null,
      pageCount: ctx.totalPages,
      title,
      titleSource,
      authors: doc?.authors ?? [],
      edition: null,
      publisher: doc?.publisher ?? null,
      subject: doc?.subject ?? null,
      keywords: doc?.keywords ?? [],
      language: doc?.languages?.[0] ?? null,
      license: null,
      isbn: null,
      doi: null,
      creator: doc?.creator_application ?? null,
      producer: doc?.producer_application ?? null,
      createdAt: doc?.created_at ?? null,
      modifiedAt: doc?.modified_at ?? null,
      encryption: 'none',
      tagged: false,
    },
    pages,
    blocks: embedDisplayEquations(pending),
  })
}

/** I5: MinerU can send a box that runs a little past the page edge. */
function unit(n: number): number {
  return Math.min(1, Math.max(0, n))
}

/** N1 and N2 for LaTeX: inline spans and block text must hold the same string (I6). */
function cleanLatex(raw: string): string {
  return normalize(cleanRun(raw).replaceAll(SOFT_HYPHEN, ''))
}

function round(n: number): number {
  return Math.round(n * 100) / 100
}

function piece(node: MiddleNode, page: number, bbox: PdfBBox): TextPiece | null {
  const { text, inline } = inlineRuns(Array.isArray(node.content) ? node.content : [{ type: 'text', content: node.content ?? '' }])
  return text ? { page, bbox, text, inline } : null
}

/** Turns MinerU blocks into pending blocks, gluing a `continues_prev` block onto the last running-text block. */
function createBlockReader(pending: Array<PendingBlock>) {
  let lastFlow: PendingBlock | null = null

  const push = (block: PendingBlock) => {
    pending.push(block)
    return block
  }

  const read = (node: MiddleNode, page: number, toPoints: (bbox: MiddleNode['bbox']) => PdfBBox, depth = 0, parentBbox?: MiddleNode['bbox']): void => {
    const bbox = toPoints(node.bbox ?? parentBbox)
    const region = { page, bbox }
    switch (node.type) {
      case 'doc_title':
      case 'paragraph_title': {
        const p = piece(node, page, bbox)
        if (p) { push({ kind: 'heading', level: node.level ?? (node.type === 'doc_title' ? 1 : 2), pieces: [p], flags: [] }) }
        lastFlow = null
        return
      }
      case 'equation': {
        const latex = cleanLatex(typeof node.content === 'string' ? node.content : plainText(node))
        push(latex ? equation(latex, page, bbox) : { kind: 'equation', latex: null, fidelity: 'image_only', label: null, pieces: [], region, flags: ['math_degraded'] })
        // Text continued after a display equation follows it; embedDisplayEquations rejoins the sentence.
        lastFlow = null
        return
      }
      case 'list':
      case 'index': {
        const children = Array.isArray(node.content) ? node.content : []
        children.forEach((child, i) => {
          if (child.type === 'list' || child.type === 'index') {
            read(child, page, toPoints, depth + 1, node.bbox)
            return
          }
          const p = piece(child, page, toPoints(child.bbox ?? node.bbox))
          if (!p) { return }
          if (i === 0 && depth === 0 && node.continues_prev && lastFlow?.kind === 'list_item') {
            lastFlow.pieces.push(p)
            return
          }
          const marker = LIST_MARKER.exec(p.text)
          if (marker) { stripPrefix(p, marker[0].length) }
          lastFlow = push({ kind: 'list_item', marker: marker ? (marker[1] ?? marker[2]) : null, ordered: !!marker?.[2], depth, pieces: [p], flags: [] })
        })
        return
      }
      case 'image':
      case 'chart':
      case 'table':
      case 'code':
        readVisual(node, page, toPoints)
        return
      case 'page_footnote': {
        const p = piece(node, page, bbox)
        if (!p) { return }
        const marker = FOOTNOTE_MARKER.exec(p.text)
        if (marker) { stripPrefix(p, marker[0].length) }
        push({ kind: 'footnote', marker: marker?.[1] ?? '', pieces: [p], flags: [] })
        return
      }
      default: {
        // text, ref_text, and any block type this adapter does not know that carries inline text.
        const p = piece(node, page, bbox)
        if (!p) { return }
        if (node.continues_prev && lastFlow) {
          lastFlow.pieces.push(p)
          return
        }
        lastFlow = push({ kind: 'paragraph', pieces: [p], flags: [] })
      }
    }
  }

  /** A visual block holds one body plus captions and footnotes; the body comes first so captions can name it. */
  const readVisual = (node: MiddleNode, page: number, toPoints: (bbox: MiddleNode['bbox']) => PdfBBox): void => {
    const children = Array.isArray(node.content) ? node.content : []
    const body = children.find((c) => c.type.endsWith('_body'))
    const bbox = toPoints(body?.bbox ?? node.bbox)
    if (node.type === 'table') {
      const rows = tableRows(typeof body?.content === 'string' ? body.content : '')
      const text = cleanPdfText(rows ? rows.map((r) => r.join(' | ')).join(' ') : plainText(body ?? node)).replace(/\u00AD$/u, '')
      push({ kind: 'table', rows, headerRows: rows && /<th[\s>]/i.test(String(body?.content)) ? 1 : 0, pieces: text ? [{ page, bbox, text, inline: [] }] : [], region: { page, bbox }, flags: rows ? [] : ['table_unstructured'] })
    } else if (node.type === 'code') {
      const raw = typeof body?.content === 'string' ? body.content : plainText(body ?? node)
      const text = cleanPdfText(raw).replace(/\u00AD$/u, '')
      if (text) { push({ kind: 'code', raw, pieces: [{ page, bbox, text, inline: [] }], flags: [] }) }
    } else {
      push({ kind: 'figure', pieces: [], region: { page, bbox }, flags: [] })
    }
    for (const child of children) {
      if (child === body) { continue }
      const p = piece(child, page, toPoints(child.bbox ?? node.bbox))
      if (!p) { continue }
      if (child.type.endsWith('_caption')) { push({ kind: 'caption', label: CAPTION_LABEL.exec(p.text)?.[1] ?? null, pieces: [p], flags: [] }) }
      else { push({ kind: 'footnote', marker: '', pieces: [p], flags: [] }) }
    }
  }

  return { read }
}

function stripPrefix(piece: TextPiece, length: number): void {
  piece.text = piece.text.slice(length)
  piece.inline = piece.inline.flatMap((s) => (s.end <= length ? [] : [{ ...s, start: Math.max(0, s.start - length), end: s.end - length }]))
}

const TAG = /\\tag\*?\{([^{}]*)\}/u

/** A display equation, with `\tag{2.7}` moved into its label. */
function equation(latex: string, page: number, bbox: PdfBBox): PendingBlock {
  const tag = TAG.exec(latex)
  const body = normalize(latex.replace(TAG, ''))
  const label = tag ? `(${normalize(tag[1])})` : null
  const text = `\\[${body}\\]`
  return {
    kind: 'equation',
    latex: body,
    fidelity: 'latex',
    label,
    pieces: [{ page, bbox, text, inline: [{ kind: 'math', start: 0, end: text.length, latex: body, latexOrigin: 'reconstructed', fidelity: 'latex', display: true, label, regions: [{ page, bbox }] }] }],
    flags: [],
  }
}

/**
 * N8: a display equation inside a sentence joins its paragraph as `\[latex\]`. It joins the
 * paragraph before it when that one does not end a sentence, and pulls in the paragraph after
 * it when that one starts lowercase. Otherwise it stays its own equation block.
 */
function embedDisplayEquations(blocks: Array<PendingBlock>): Array<PendingBlock> {
  const out: Array<PendingBlock> = []
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i]
    if (block.kind !== 'equation' || block.latex === null) {
      out.push(block)
      continue
    }
    const prev = out.at(-1)
    const next = blocks[i + 1]
    const prevOpen = prev?.kind === 'paragraph' && !TERMINAL.test(prev.pieces.at(-1)?.text ?? '.')
    const nextLower = next?.kind === 'paragraph' && /^\p{Ll}/u.test(next.pieces[0]?.text ?? '')
    if (prevOpen && prev) {
      prev.pieces.push(...block.pieces)
      if (nextLower) {
        prev.pieces.push(...next.pieces)
        i++
      }
    } else if (nextLower) {
      next.pieces.unshift(...block.pieces)
    } else {
      out.push(block)
    }
  }
  return out
}

/** Text and inline spans from MinerU's inline runs (`text`, `equation_inline`, `code_inline`, `hyperlink`), whitespace collapsed as `normalize` would. */
function inlineRuns(runs: ReadonlyArray<MiddleNode>) {
  let text = ''
  const inline: Array<PdfInline> = []
  const append = (raw: string) => {
    // A soft hyphen before more text on the same line joins nothing.
    if (text.endsWith(SOFT_HYPHEN)) {
      text = text.slice(0, -1)
      for (const span of inline) { span.end = Math.min(span.end, text.length) }
    }
    let s = cleanRun(raw).replaceAll(/\s+/g, ' ').replaceAll(/\u00AD(?!$)/gu, '')
    if (text === '' || text.endsWith(' ')) { s = s.trimStart() }
    const start = text.length
    text += s
    const end = start + s.trimEnd().length
    return { start, end }
  }
  const visit = (run: MiddleNode) => {
    const content = run.content
    if (run.type === 'equation_inline' && typeof content === 'string') {
      const latex = cleanLatex(content)
      if (!latex) { return }
      const { start, end } = append(`\\(${latex}\\)`)
      inline.push({ kind: 'math', start, end, latex, latexOrigin: 'reconstructed', fidelity: 'latex', display: false, label: null, regions: [] })
      return
    }
    if (run.type === 'hyperlink' && Array.isArray(content)) {
      const start = text.length
      content.forEach(visit)
      const end = text.trimEnd().length
      if (end > start) { inline.push({ kind: 'link', start, end, href: run.url ?? null, targetBlockId: null }) }
      return
    }
    if (typeof content !== 'string') { return }
    const { start, end } = append(content)
    if (end <= start) { return }
    if (run.type === 'code_inline') { inline.push({ kind: 'style', start, end, style: 'mono' }) }
    for (const style of new Set((run.styles ?? []).flatMap((s) => STYLES.get(s) ?? []))) { inline.push({ kind: 'style', start, end, style }) }
  }
  runs.forEach(visit)
  const trimmed = text.replace(/\s+\u00AD$/u, '').trimEnd()
  const clipped = inline.flatMap((s) => {
    const end = Math.min(s.end, trimmed.length)
    return end > s.start ? [{ ...s, end }] : []
  })
  return { text: trimmed, inline: clipped.toSorted((a, b) => a.start - b.start) }
}

/** Every string under a node, for furniture and other text that keeps no inline spans. */
function plainText(node: MiddleNode): string {
  if (typeof node.content === 'string') { return node.content }
  return (node.content ?? []).map(plainText).join(' ')
}

/** Rows of cell text from a table body MinerU gives as HTML, or null when it has no rows. */
function tableRows(html: string): Array<Array<string>> | null {
  if (!/<tr[\s>]/i.test(html)) { return null }
  const rows = parseHtml(html)
    .querySelectorAll('tr')
    .map((tr) => tr.querySelectorAll('th, td').map((cell) => cleanPdfText(cell.text).replace(/\u00AD$/u, '')))
    .filter((row) => row.length > 0)
  return rows.length ? rows : null
}
