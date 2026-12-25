import { getDocument, PDFDateString, version as pdfjsVersion } from 'pdfjs-dist/legacy/build/pdf.mjs'
import type { PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { z } from 'zod'
import type { PdfBBox, PdfBlockFlag, PdfDocument, PdfFurniture, PdfPage } from '../../shared/pdfTypes.ts'
import { assembleStructuredPdf, pdfTitle, sha256 } from './assemble.ts'
import { resolvePageRange } from './chunk.ts'
import { groupRows, splitColumns } from './columns.ts'
import type { PageBand } from './columns.ts'
import { cleanPdfText } from './dehyphenate.ts'
import { DEFAULT_GATE_THRESHOLDS, signalWarnings } from './gate.ts'
import { buildStructuredPdf, PDF_PARSER_VERSION } from './structure.ts'
import type { PendingBlock } from './structure.ts'
import type { ParsedPdf, PdfPageRange, PdfPageSignal, PdfParseOptions, PdfParser, PdfWarning } from './types.ts'

/** One line of text, rebuilt from the text items that share its baseline. */
interface Line {
  page: number
  text: string
  x: number
  right: number
  /** Baseline, in PDF units from the bottom of the page. */
  y: number
  height: number
  /** The line still looks like text from two columns, after the page was cut at its gutter. */
  columnSplit: boolean
  /** Index of the page band (`splitColumns`) the line belongs to. */
  band: number
  inColumn: boolean
  /** [x0, y0, x1, y1] in points from the page's top-left corner. */
  bbox: PdfBBox
}

type Run = ReturnType<typeof textRun>
type PageRuns = ReturnType<typeof pageRuns>

interface PageText {
  pageNumber: number
  width: number
  height: number
  rotation: PdfPage['rotation']
  lines: Array<Line>
  columns: 1 | 2
  isolatedSymbols: number
}

const InfoString = z.unknown().optional().transform((v) => (typeof v === 'string' && v.trim() ? v.trim() : undefined))

/** The PDF's Info dictionary entries this parser reads. A missing, empty, or non-string entry is undefined. */
const PdfInfo = z.object({
  Title: InfoString,
  Author: InfoString,
  Subject: InfoString,
  Keywords: InfoString,
  Language: InfoString,
  Creator: InfoString,
  Producer: InfoString,
  CreationDate: InfoString,
  ModDate: InfoString,
  PDFFormatVersion: InfoString,
  IsEncrypted: z.unknown().optional().transform((v) => v === true),
})
type PdfInfo = z.infer<typeof PdfInfo>

interface PdfText {
  totalPages: number
  pageRange: PdfPageRange
  rangeWarning: PdfWarning | null
  info: PdfInfo
  pageLabels: Array<string> | null
  tagged: boolean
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
      const signals = text.pages.map(pageSignal)
      const structured = structuredText(text, signals, pdfBytes, options.filename ?? null)
      const warnings = signalWarnings(signals)
      if (text.rangeWarning) { warnings.unshift(text.rangeWarning) }
      return assembleStructuredPdf({
        parser: 'pdfjs',
        pdfBytes,
        title: pdfTitle(options, text.info.Title, structured.blocks.find((b) => b.kind === 'heading')?.text),
        totalPages: text.totalPages,
        pageRange: text.pageRange,
        warnings,
        structured,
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
    const pageLabels = await doc.getPageLabels().catch(() => null)
    const markInfo = await doc.getMarkInfo().catch(() => null)
    const pages: Array<PageRuns> = []
    for (let n = pageRange.start; n <= pageRange.end; n++) {
      const page = await doc.getPage(n)
      const { items } = await page.getTextContent()
      pages.push(pageRuns(n, items, page))
      page.cleanup()
    }
    const bands = splitColumns(pages)
    return {
      totalPages: doc.numPages,
      pageRange,
      rangeWarning: warning,
      info: PdfInfo.parse(typeof info === 'object' && info !== null ? info : {}),
      pageLabels,
      tagged: markInfo?.Marked === true,
      pages: pages.map((page, i) => pageText(page, bands[i])),
    }
  } finally {
    await task.destroy()
  }
}

function pageRuns(pageNumber: number, items: Array<TextContentItem>, page: PDFPageProxy) {
  const [x0, y0, x1, y1] = page.view
  const runs = items
    .flatMap((item) => (isText(item) ? [textRun(item, x0)] : []))
    .toSorted((a, b) => b.y - a.y || a.x - b.x)
  const rotation = ([0, 90, 180, 270] as const).find((r) => r === ((page.rotate % 360) + 360) % 360) ?? 0
  return { pageNumber, width: x1 - x0, height: y1 - y0, top: y1, rotation, runs }
}

function pageText({ pageNumber, width: pageWidth, height: pageHeight, top: y1, rotation, runs }: PageRuns, bands: Array<PageBand<Run>>): PageText {
  const lines = bands.flatMap((band, bandIndex) => groupRows(band.runs).flatMap((group): Array<Line> => {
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
    // A long line that starts right of center is the right-hand column of a page that was not cut.
    if (band.kind === 'full' && x > 0.45 * pageWidth && right - x > 0.3 * pageWidth) { columnSplit = true }
    const cleaned = cleanPdfText(text)
    if (!cleaned) { return [] }
    const y = sorted[0].y
    const top = y1 - y - height
    const bbox: PdfBBox = [clamp(x, pageWidth), clamp(top, pageHeight), clamp(right, pageWidth), clamp(y1 - y + 0.25 * height, pageHeight)]
    return [{ page: pageNumber, text: cleaned, x, right, y, height, columnSplit, band: bandIndex, inColumn: band.kind === 'column', bbox }]
  }))

  const isolatedSymbols = runs.filter((r) => ISOLATED_SYMBOL.test(r.text.trim())).length
  return { pageNumber, width: round(pageWidth), height: round(pageHeight), rotation, lines, columns: bands.some((b) => b.kind === 'column') ? 2 : 1, isolatedSymbols }
}

function round(n: number): number {
  return Math.round(n * 100) / 100
}

function clamp(n: number, max: number): number {
  return round(Math.min(Math.max(n, 0), max))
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

const FURNITURE_BAND = 0.12
const FURNITURE_Y_TOLERANCE = 6
const FURNITURE_NEIGHBORS = 8
const FURNITURE_MIN_REPEATS = 3

/**
 * N6: a line in the top or bottom 12% of the page is furniture when its text, digits masked,
 * repeats within 6 pt of the same height on at least 3 of the 8 nearest same-parity pages.
 */
function findFurniture(pages: ReadonlyArray<PageText>): Map<Line, PdfFurniture['role']> {
  const mask = (line: Line) => line.text.replaceAll(/\d/g, '#')
  const inBand = (line: Line, page: PageText) => line.bbox[1] < FURNITURE_BAND * page.height || line.bbox[3] > (1 - FURNITURE_BAND) * page.height
  const found = new Map<Line, PdfFurniture['role']>()
  for (const page of pages) {
    const neighbors = pages
      .filter((p) => p !== page && p.pageNumber % 2 === page.pageNumber % 2)
      .toSorted((a, b) => Math.abs(a.pageNumber - page.pageNumber) - Math.abs(b.pageNumber - page.pageNumber) || a.pageNumber - b.pageNumber)
      .slice(0, FURNITURE_NEIGHBORS)
    for (const line of page.lines) {
      if (!inBand(line, page)) { continue }
      const key = mask(line)
      const repeats = neighbors.filter((p) => p.lines.some((l) => mask(l) === key && Math.abs(l.bbox[1] - line.bbox[1]) <= FURNITURE_Y_TOLERANCE)).length
      if (repeats < FURNITURE_MIN_REPEATS) { continue }
      const role = /^(?:\d+|[ivxlcdm]+)$/i.test(line.text) ? 'page_number' : line.bbox[1] < page.height / 2 ? 'header' : 'footer'
      found.set(line, role)
    }
  }
  return found
}

interface LineBlock {
  kind: 'heading' | 'paragraph' | 'list_item'
  pageNumber: number
  lines: Array<Line>
  height: number
  /** The first line starts right of its band's body margin. */
  indented: boolean
  marker: string | null
}

const LIST_MARKER = /^(?:([•◦▪‣∙·*–-])|(\(?(?:\d{1,3}|[a-z])[.)]))\s+/u
/** A first-line indent is at least this many text heights. */
const MIN_INDENT_HEIGHTS = 0.8
const TERMINAL = /[.?!:]["'”’)\]]*$/u

/** The blocks of each band in turn, so that every column has its own margin and line spacing. */
function pageBlocks(page: PageText, lines: ReadonlyArray<Line>): Array<LineBlock> {
  const bodyHeight = median(lines.map((l) => l.height))
  return [...new Set(lines.map((l) => l.band))].flatMap((band) =>
    bandBlocks(page.pageNumber, lines.filter((l) => l.band === band), bodyHeight),
  )
}

/**
 * Splits a band's lines into headings (font clearly larger than the body), list items (a line
 * opening with a bullet or number), and paragraphs (a vertical gap wider than the usual line
 * spacing, or an indented first line).
 */
function bandBlocks(pageNumber: number, lines: ReadonlyArray<Line>, bodyHeight: number): Array<LineBlock> {
  // Under a figure with a long caption, the page's median line can be the caption's, so a column may have no line of that height.
  const atBodyHeight = lines.filter((l) => Math.abs(l.height - bodyHeight) < 0.1 * bodyHeight)
  const body = atBodyHeight.length > 0 ? atBodyHeight : lines
  const gaps = body.slice(1).flatMap((l, i) => (body[i].y > l.y ? [body[i].y - l.y] : []))
  const lineGap = gaps.length ? median(gaps) : 1.2 * bodyHeight
  const margin = median(body.map((l) => l.x))
  const indent = (line: Line) => line.x > margin + MIN_INDENT_HEIGHTS * bodyHeight

  const blocks: Array<LineBlock> = []
  for (const line of lines) {
    const heading = line.height >= 1.2 * bodyHeight && line.text.length <= 200
    const marker = heading ? null : LIST_MARKER.exec(line.text)
    const kind = heading ? 'heading' : marker ? 'list_item' : 'paragraph'
    const prev = blocks.at(-1)
    const above = prev?.lines.at(-1)
    const gap = (above?.y ?? line.y) - line.y
    // An abstract is set in from the margin on every line, so an indent also has to move in from the line above.
    const opensParagraph = indent(line) && line.x > (above?.x ?? 0) + MIN_INDENT_HEIGHTS * bodyHeight
    const continues =
      prev !== undefined &&
      !marker &&
      (prev.kind === kind || (prev.kind === 'list_item' && kind === 'paragraph')) &&
      gap > 0 &&
      gap <= 1.5 * (kind === 'heading' ? line.height * 1.2 : lineGap) &&
      Math.abs(prev.height - line.height) < 0.1 * line.height &&
      !(kind === 'paragraph' && prev.kind === 'paragraph' && opensParagraph)
    if (prev && continues) {
      prev.lines.push(line)
    } else {
      blocks.push({ kind, pageNumber, lines: [line], height: line.height, indented: indent(line), marker: marker ? (marker[1] ?? marker[2]) : null })
    }
  }
  return blocks
}

/** Builds the structured parse from the text layer: furniture out, blocks joined across page and column breaks, headings ranked by size. */
function structuredText(text: PdfText, signals: ReadonlyArray<PdfPageSignal>, pdfBytes: Uint8Array, filename: string | null) {
  const furniture = findFurniture(text.pages)
  const uncertain = new Set(signals.flatMap((s) => (s.multiColumnLineRatio > DEFAULT_GATE_THRESHOLDS.maxMultiColumnRatio ? [s.pageNumber] : [])))

  const lineBlocks: Array<LineBlock> = []
  const pages = text.pages.map((page): PdfPage => {
    const bodyLines = page.lines.filter((l) => !furniture.has(l))
    pageBlocks(page, bodyLines).forEach((block, i) => {
      // N5: a paragraph that breaks across a page or column, unended and with the next line not indented, is one block.
      const prev = lineBlocks.at(-1)
      const above = prev?.lines.at(-1)
      const crossesPage = i === 0 && above?.page === page.pageNumber - 1
      const [first] = block.lines
      const crossesColumn = above?.page === page.pageNumber && above.band !== first.band && above.inColumn && first.inColumn
      const continues =
        prev !== undefined &&
        (crossesPage || crossesColumn) &&
        (prev.kind === 'paragraph' || prev.kind === 'list_item') &&
        block.kind === 'paragraph' &&
        !block.indented &&
        Math.abs(prev.height - block.height) <= 0.5 &&
        !TERMINAL.test(above?.text ?? '.')
      if (prev && continues) { prev.lines.push(...block.lines) }
      else { lineBlocks.push(block) }
    })
    const pageFurniture = page.lines.flatMap((line): Array<PdfFurniture> => {
      const role = furniture.get(line)
      return role ? [{ role, text: line.text.replace(/\u00AD$/u, ''), bbox: line.bbox }] : []
    })
    const printed = pageFurniture.find((f) => f.role === 'page_number')?.text ?? null
    const labeled = text.pageLabels?.[page.pageNumber - 1] ?? null
    return {
      page: page.pageNumber,
      label: labeled ?? printed,
      labelSource: labeled !== null ? 'page_labels' : printed !== null ? 'printed_number' : 'none',
      width: page.width,
      height: page.height,
      rotation: page.rotation,
      textSource: bodyLines.length ? 'text_layer' : 'none',
      columns: bodyLines.length === 0 ? 0 : uncertain.has(page.pageNumber) ? 2 : page.columns,
      furniture: pageFurniture,
    }
  })

  // Larger heading text is a higher level: the largest size is level 1.
  const sizeKey = (block: LineBlock) => Math.round(block.height * 2) / 2
  const headingSizes = [...new Set(lineBlocks.flatMap((b) => (b.kind === 'heading' ? [sizeKey(b)] : [])))].toSorted((a, b) => b - a)
  const blocks = lineBlocks.map((block): PendingBlock => {
    const flags: Array<PdfBlockFlag> = block.lines.some((l) => uncertain.has(l.page)) ? ['reading_order_uncertain'] : []
    const pieces = block.lines.map((line) => ({ page: line.page, bbox: line.bbox, text: line.text, inline: [] }))
    if (block.kind === 'heading') { return { kind: 'heading', level: headingSizes.indexOf(sizeKey(block)) + 1, pieces, flags } }
    if (block.kind === 'list_item') {
      pieces[0].text = pieces[0].text.replace(LIST_MARKER, '')
      return { kind: 'list_item', marker: block.marker, ordered: /\w/u.test(block.marker ?? ''), depth: 0, pieces, flags }
    }
    return { kind: 'paragraph', pieces, flags }
  })

  const { info } = text
  const [title, titleSource] = documentTitle(info.Title ?? null, firstHeadingOf(blocks), filename)
  return buildStructuredPdf({
    parser: {
      name: 'pdfjs',
      version: PDF_PARSER_VERSION,
      textContract: 1,
      engines: [{ name: 'pdfjs-dist', version: pdfjsVersion }],
      options: { filename, ocr: 'off' },
    },
    document: {
      sourceHash: sha256(pdfBytes),
      byteLength: pdfBytes.byteLength,
      pdfVersion: info.PDFFormatVersion ?? null,
      pageCount: text.totalPages,
      title,
      titleSource,
      authors: info.Author ? [info.Author] : [],
      edition: null,
      publisher: null,
      subject: info.Subject ?? null,
      keywords: (info.Keywords ?? '').split(/[,;]/).map((k) => k.trim()).filter(Boolean),
      language: info.Language ?? null,
      license: null,
      isbn: null,
      doi: null,
      creator: info.Creator ?? null,
      producer: info.Producer ?? null,
      createdAt: pdfDate(info.CreationDate),
      modifiedAt: pdfDate(info.ModDate),
      encryption: info.IsEncrypted ? 'permissions_only' : 'none',
      tagged: text.tagged,
    },
    pages,
    blocks,
  })
}

function firstHeadingOf(blocks: ReadonlyArray<PendingBlock>): string | null {
  return blocks.find((b) => b.kind === 'heading')?.pieces.map((p) => p.text).join(' ') ?? null
}

function documentTitle(info: string | null, firstHeading: string | null, filename: string | null): [string, PdfDocument['titleSource']] {
  const candidates: Array<[string | null, PdfDocument['titleSource']]> = [[info, 'info'], [firstHeading, 'first_heading'], [filename?.replace(/\.pdf$/i, '') ?? null, 'filename']]
  for (const [candidate, source] of candidates) {
    const title = cleanPdfText(candidate ?? '').replace(/\u00AD$/u, '')
    if (title) { return [title, source] }
  }
  return ['Untitled PDF', 'filename']
}

function pdfDate(raw: string | undefined): string | null {
  return (raw && PDFDateString.toDateObject(raw)?.toISOString()) || null
}

/** The lower median, so two line gaps give the smaller one as the usual spacing. */
function median(values: Array<number>): number {
  const sorted = values.toSorted((a, b) => a - b)
  return sorted[Math.floor((sorted.length - 1) / 2)] ?? 0
}
