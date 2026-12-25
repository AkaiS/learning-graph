import type { StructuredParsedPdf } from '../../shared/pdfTypes.ts'

/** 1-based, inclusive on both ends. */
export interface PdfPageRange {
  start: number
  end: number
}

export type PdfWarningCode =
  | 'empty_page'
  | 'low_text_density'
  | 'multi_column_suspected'
  | 'math_garble_suspected'
  | 'sidecar_fallback'
  | 'sidecar_warning'
  | 'truncated_range'

export interface PdfWarning {
  code: PdfWarningCode
  message: string
  pages?: Array<number>
}

/** What the text layer of one page looks like, measured before any HTML is built. */
export interface PdfPageSignal {
  pageNumber: number
  charCount: number
  wordCount: number
  lineCount: number
  avgCharsPerLine: number
  /** Share of characters that are U+FFFD, private-use, control, or `(cid:N)` artifacts. */
  garbleRatio: number
  /** Share of lines that still look split into two columns after the page was cut at its gutter. */
  multiColumnLineRatio: number
  hasMathGlyphs: boolean
}

export interface GateThresholds {
  minMedianCharsPerPage: number
  maxEmptyPageRatio: number
  maxGarbleRatio: number
  maxMultiColumnRatio: number
  maxMathGlyphPageRatio: number
}

export type GateReason =
  | 'no_pages_or_text'
  | 'low_text_density'
  | 'empty_pages'
  | 'garbled_text'
  | 'multi_column'
  | 'math_heavy'

export type GateDecision =
  | { route: 'text_layer'; reasons: []; signals: Array<PdfPageSignal> }
  | { route: 'ocr_sidecar'; reasons: [GateReason, ...Array<GateReason>]; signals: Array<PdfPageSignal> }

export interface ParsedPdfPage {
  pageNumber: number
  /** HTML whose block ids match the same paragraphs in `ParsedPdf.html`. */
  html: string
  charCount: number
}

export type PdfParserName = 'pdfjs' | 'http_sidecar'

export interface ParsedPdf {
  title: string
  html: string
  /** sha256 of `html`. */
  contentHash: string
  /** sha256 of the PDF bytes, the same key `createPdfStore` files them under. */
  sourceHash: string
  totalPages: number
  pageRange: PdfPageRange
  parser: PdfParserName
  warnings: Array<PdfWarning>
  pages: Array<ParsedPdfPage>
  /** The structured parse `html` was rendered from, with its canonical hash. Absent on legacy Markdown parses. */
  structured?: { ir: StructuredParsedPdf; parseHash: string }
}

export interface PdfParseOptions {
  title?: string
  filename?: string
  pageRange?: PdfPageRange
}

/** The OCR sidecar is unset, unreachable, or answered with an error (`status` is its HTTP status). */
export class PdfSidecarError extends Error {
  readonly status: number | null

  constructor(message: string, status: number | null = null, options?: ErrorOptions) {
    super(message, options)
    this.status = status
  }
}

export interface PdfParser {
  readonly name: PdfParserName
  parse(pdfBytes: Uint8Array, options?: PdfParseOptions): Promise<ParsedPdf>
}
