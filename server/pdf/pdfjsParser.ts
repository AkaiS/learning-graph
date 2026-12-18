import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import type { PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { normalize } from '../../shared/articleText.ts'
import { assembleParsedPdf, escapeHtml, pdfTitle } from './assemble.ts'
import { resolvePageRange } from './chunk.ts'
import { signalWarnings } from './gate.ts'
import type { ParsedPdf, PdfPageRange, PdfPageSignal, PdfParseOptions, PdfParser, PdfWarning } from './types.ts'

/** One line of text, rebuilt from the text items that share its baseline. */
interface Line {
  text: string
  x: number
  right: number
  /** Baseline, in PDF units from the bottom of the page. */
  y: number
  height: number
  columnSplit: boolean
}

interface PageText {
  pageNumber: number
  lines: Array<Line>
  isolatedSymbols: number
}

interface PdfText {
  totalPages: number
  pageRange: PdfPageRange
  rangeWarning: PdfWarning | null
  metadataTitle: string | null
  pages: Array<PageText>
}

type TextContentItem = Awaited<ReturnType<PDFPageProxy['getTextContent']>>['items'][number]
type TextItem = Extract<TextContentItem, { str: string }>

// Line text is already normalized, so \p{Cc} never matches a tab or newline here.
const GARBLE = /[\uFFFD\uE000-\uF8FF\p{Cc}]|\(cid:\d+\)/gu
const MATH_GLYPH = /[\u2200-\u22FF\u27C0-\u27EF\u2980-\u29FF\u2A00-\u2AFF\u{1D400}-\u{1D7FF}]/gu
const ISOLATED_SYMBOL = /^[\p{L}\p{Sm}]$/u
const MIN_MATH_GLYPHS = 3
const MIN_ISOLATED_SYMBOLS = 8

export async function probePdf(
  pdfBytes: Uint8Array,
  pageRange?: PdfPageRange,
): Promise<{ totalPages: number; pageRange: PdfPageRange; signals: Array<PdfPageSignal> }> {
  const text = await readPdfText(pdfBytes, pageRange)
  return { totalPages: text.totalPages, pageRange: text.pageRange, signals: text.pages.map(pageSignal) }
}

export function createPdfjsParser(): PdfParser {
  return {
    name: 'pdfjs',
    async parse(pdfBytes: Uint8Array, options: PdfParseOptions = {}): Promise<ParsedPdf> {
      const text = await readPdfText(pdfBytes, options.pageRange)
      const pages = text.pages.map((page) => ({ pageNumber: page.pageNumber, blocks: pageBlocks(page.lines) }))
      const firstHeading = pages.flatMap((p) => p.blocks).find((b) => b.kind === 'heading')?.text
      const warnings = signalWarnings(text.pages.map(pageSignal))
      if (text.rangeWarning) { warnings.unshift(text.rangeWarning) }
      return assembleParsedPdf({
        parser: 'pdfjs',
        pdfBytes,
        title: pdfTitle(options, text.metadataTitle, firstHeading),
        totalPages: text.totalPages,
        pageRange: text.pageRange,
        pages: pages.map((p) => ({ pageNumber: p.pageNumber, html: blocksHtml(p.blocks) })),
        warnings,
      })
    },
  }
}

async function readPdfText(pdfBytes: Uint8Array, requested: PdfPageRange | undefined): Promise<PdfText> {
  // A plain Uint8Array copy: pdfjs rejects a Buffer, and transfers the buffer it is given, which would empty the caller's bytes.
  const task = getDocument({ data: new Uint8Array(pdfBytes), useWorkerFetch: false, useSystemFonts: true, verbosity: 0 })
  try {
    const doc = await task.promise
    const { pageRange, warning } = resolvePageRange(requested, doc.numPages)
    const { info } = await doc.getMetadata()
    const title = typeof info === 'object' && info !== null && 'Title' in info && typeof info.Title === 'string' ? info.Title : null
    const pages: Array<PageText> = []
    for (let n = pageRange.start; n <= pageRange.end; n++) {
      const page = await doc.getPage(n)
      const { items } = await page.getTextContent()
      const [x0, , x1] = page.view
      pages.push(pageText(n, items, x0, x1 - x0))
      page.cleanup()
    }
    return { totalPages: doc.numPages, pageRange, rangeWarning: warning, metadataTitle: title, pages }
  } finally {
    await task.destroy()
  }
}

/** `x0` is the left edge of the page's box; run and line `x` are measured from it. */
function pageText(pageNumber: number, items: Array<TextContentItem>, x0: number, pageWidth: number): PageText {
  const runs = items
    .flatMap((item) => (isText(item) ? [textRun(item, x0)] : []))
    .toSorted((a, b) => b.y - a.y || a.x - b.x)

  const grouped: Array<typeof runs> = []
  for (const run of runs) {
    const line = grouped.at(-1)
    const tolerance = line ? Math.max(1, 0.5 * Math.min(line[0].height, run.height)) : 0
    if (line && Math.abs(line[0].y - run.y) <= tolerance) { line.push(run) }
    else { grouped.push([run]) }
  }

  const lines = grouped.flatMap((group): Array<Line> => {
    const sorted = group.toSorted((a, b) => a.x - b.x)
    const height = Math.max(...sorted.map((r) => r.height))
    let text = ''
    let columnSplit = false
    sorted.forEach((run, i) => {
      const prev = sorted[i - 1]
      if (prev) {
        const gapStart = prev.x + prev.width
        const gap = run.x - gapStart
        const mid = (gapStart + run.x) / 2
        if (gap >= Math.max(1.5 * height, 0.025 * pageWidth) && mid > 0.3 * pageWidth && mid < 0.7 * pageWidth) { columnSplit = true }
        if (gap > 0.15 * height && !/\s$/.test(prev.text) && !/^\s/.test(run.text)) { text += ' ' }
      }
      text += run.text
    })
    const x = sorted[0].x
    const right = Math.max(...sorted.map((r) => r.x + r.width))
    // A long line that starts right of center is the right-hand column of a two-column page.
    if (x > 0.45 * pageWidth && right - x > 0.3 * pageWidth) { columnSplit = true }
    const normalized = normalize(text)
    return normalized ? [{ text: normalized, x, right, y: sorted[0].y, height, columnSplit }] : []
  })

  const isolatedSymbols = runs.filter((r) => ISOLATED_SYMBOL.test(r.text.trim())).length
  return { pageNumber, lines, isolatedSymbols }
}

function isText(item: TextContentItem): item is TextItem {
  return 'str' in item && item.str.trim() !== ''
}

function textRun({ str, transform, width, height }: TextItem, x0: number) {
  const [, , c, d, x, y] = transform.map(Number)
  return { text: str, x: x - x0, y, width, height: height || Math.hypot(c, d) || 1 }
}

function pageSignal(page: PageText): PdfPageSignal {
  const text = page.lines.map((l) => l.text).join(' ')
  const charCount = page.lines.reduce((sum, l) => sum + l.text.length, 0)
  const lineCount = page.lines.length
  const garbled = (text.match(GARBLE) ?? []).reduce((sum, m) => sum + m.length, 0)
  const mathGlyphs = text.match(MATH_GLYPH)?.length ?? 0
  return {
    pageNumber: page.pageNumber,
    charCount,
    wordCount: text.split(/\s+/).filter(Boolean).length,
    lineCount,
    avgCharsPerLine: lineCount ? charCount / lineCount : 0,
    garbleRatio: charCount ? garbled / charCount : 0,
    multiColumnLineRatio: lineCount ? page.lines.filter((l) => l.columnSplit).length / lineCount : 0,
    hasMathGlyphs: mathGlyphs >= MIN_MATH_GLYPHS || page.isolatedSymbols >= MIN_ISOLATED_SYMBOLS,
  }
}

interface Block {
  kind: 'heading' | 'paragraph'
  text: string
  height: number
  last: Line
}

/**
 * Splits a page's lines into headings (font clearly larger than the body) and paragraphs
 * (a vertical gap wider than the usual line spacing, or an indented first line).
 */
function pageBlocks(lines: Array<Line>): Array<Block> {
  if (lines.length === 0) { return [] }
  const bodyHeight = median(lines.map((l) => l.height))
  const body = lines.filter((l) => Math.abs(l.height - bodyHeight) < 0.1 * bodyHeight)
  const gaps = body.slice(1).flatMap((l, i) => (body[i].y > l.y ? [body[i].y - l.y] : []))
  const lineGap = gaps.length ? median(gaps) : 1.2 * bodyHeight
  const margin = median(body.map((l) => l.x))

  const blocks: Array<Block> = []
  for (const line of lines) {
    const kind = line.height >= 1.2 * bodyHeight && line.text.length <= 200 ? 'heading' : 'paragraph'
    const prev = blocks.at(-1)
    const gap = prev ? prev.last.y - line.y : 0
    const continues =
      prev?.kind === kind &&
      gap > 0 &&
      gap <= 1.5 * (kind === 'heading' ? line.height * 1.2 : lineGap) &&
      Math.abs(prev.height - line.height) < 0.1 * line.height &&
      !(kind === 'paragraph' && line.x > margin + 1.5 * bodyHeight)
    if (prev && continues) {
      prev.text = joinLines(prev.text, line.text)
      prev.last = line
    } else {
      blocks.push({ kind, text: line.text, height: line.height, last: line })
    }
  }
  return blocks
}

function joinLines(before: string, after: string): string {
  if (before.endsWith('\u00AD')) { return before.slice(0, -1) + after }
  if (/[a-z]-$/.test(before) && /^[a-z]/.test(after)) { return before.slice(0, -1) + after }
  return `${before} ${after}`
}

function blocksHtml(blocks: Array<Block>): string {
  return blocks.map((b) => (b.kind === 'heading' ? `<h2>${escapeHtml(b.text)}</h2>` : `<p>${escapeHtml(b.text)}</p>`)).join('\n')
}

/** The lower median, so two line gaps give the smaller one as the usual spacing. */
function median(values: Array<number>): number {
  const sorted = values.toSorted((a, b) => a - b)
  return sorted[Math.floor((sorted.length - 1) / 2)] ?? 0
}
