import { PdfSidecarError } from './types.ts'
import type {
  GateDecision,
  GateReason,
  GateThresholds,
  ParsedPdf,
  PdfPageRange,
  PdfPageSignal,
  PdfParseOptions,
  PdfParser,
  PdfWarning,
} from './types.ts'

/**
 * `maxMathGlyphPageRatio` is calibrated on the pdf-v1 papers: seven have math on at most 56% of
 * their pages and read well from the text layer, and the three math-heavy ones start at 85%.
 * The other values are initial and not calibrated.
 */
export const DEFAULT_GATE_THRESHOLDS: GateThresholds = {
  minMedianCharsPerPage: 120,
  maxEmptyPageRatio: 0.25,
  maxGarbleRatio: 0.02,
  maxMultiColumnRatio: 0.35,
  maxMathGlyphPageRatio: 0.7,
}

/**
 * Decides whether the PDF's own text layer is good enough to read, or whether the pages
 * need the OCR sidecar: scanned pages, garbled fonts, columns the parser could not split, and heavy math
 * all come out of the text layer wrong.
 */
export function evaluatePdfGate(
  signals: Array<PdfPageSignal>,
  thresholds: GateThresholds = DEFAULT_GATE_THRESHOLDS,
): GateDecision {
  const totalChars = signals.reduce((sum, s) => sum + s.charCount, 0)
  if (signals.length === 0 || totalChars === 0) {
    return { route: 'ocr_sidecar', reasons: ['no_pages_or_text'], signals }
  }

  const reasons: Array<GateReason> = []
  if (median(signals.map((s) => s.charCount)) < thresholds.minMedianCharsPerPage) { reasons.push('low_text_density') }
  if (share(signals, (s) => s.charCount === 0) > thresholds.maxEmptyPageRatio) { reasons.push('empty_pages') }
  if (weighted(signals, (s) => s.garbleRatio, (s) => s.charCount) > thresholds.maxGarbleRatio) { reasons.push('garbled_text') }
  if (weighted(signals, (s) => s.multiColumnLineRatio, (s) => s.lineCount) > thresholds.maxMultiColumnRatio) { reasons.push('multi_column') }
  if (share(signals, (s) => s.hasMathGlyphs) > thresholds.maxMathGlyphPageRatio) { reasons.push('math_heavy') }

  const [first, ...rest] = reasons
  return first ? { route: 'ocr_sidecar', reasons: [first, ...rest], signals } : { route: 'text_layer', reasons: [], signals }
}

/** Per-page problems worth showing the reader even when the text layer was used. */
export function signalWarnings(
  signals: Array<PdfPageSignal>,
  thresholds: GateThresholds = DEFAULT_GATE_THRESHOLDS,
): Array<PdfWarning> {
  const checks: Array<[PdfWarning['code'], string, (s: PdfPageSignal) => boolean]> = [
    ['empty_page', 'These pages have no text layer; they may be scanned images.', (s) => s.charCount === 0],
    ['low_text_density', 'These pages have little extractable text.', (s) => s.charCount > 0 && s.charCount < thresholds.minMedianCharsPerPage],
    ['multi_column_suspected', 'These pages look like they have columns the parser could not split; reading order may be wrong.', (s) => s.multiColumnLineRatio > thresholds.maxMultiColumnRatio],
    ['math_garble_suspected', 'These pages have math or garbled glyphs that the text layer cannot reproduce.', (s) => s.hasMathGlyphs || s.garbleRatio > thresholds.maxGarbleRatio],
  ]
  const warnings: Array<PdfWarning> = []
  for (const [code, message, flagged] of checks) {
    const pages = signals.flatMap((s) => (flagged(s) ? [s.pageNumber] : []))
    if (pages.length > 0) { warnings.push({ code, message, pages }) }
  }
  return warnings
}

export interface RoutedPdfParserOptions {
  textParser: PdfParser
  ocrParser?: PdfParser
  probe: (pdfBytes: Uint8Array, pageRange?: PdfPageRange) => Promise<{ signals: Array<PdfPageSignal> }>
  thresholds?: GateThresholds
  /** Parse from the text layer, with a `sidecar_fallback` warning, when the OCR sidecar is unset or fails. */
  allowFallbackToText?: boolean
}

export function createRoutedPdfParser(options: RoutedPdfParserOptions): Pick<PdfParser, 'parse'> {
  const { textParser, ocrParser, probe, thresholds, allowFallbackToText = false } = options
  return {
    async parse(pdfBytes: Uint8Array, parseOptions?: PdfParseOptions): Promise<ParsedPdf> {
      const { signals } = await probe(pdfBytes, parseOptions?.pageRange)
      const gate = evaluatePdfGate(signals, thresholds)
      if (gate.route === 'text_layer') { return textParser.parse(pdfBytes, parseOptions) }

      const fallBack = async (error: unknown): Promise<ParsedPdf> => {
        if (!allowFallbackToText) { throw error }
        const parsed = await textParser.parse(pdfBytes, parseOptions)
        const reason = error instanceof Error ? error.message : String(error)
        parsed.warnings.unshift({
          code: 'sidecar_fallback',
          message: `The PDF needed the OCR sidecar (${gate.reasons.join(', ')}), but ${reason}. Showing its text layer instead.`,
        })
        return parsed
      }
      if (!ocrParser) { return fallBack(new PdfSidecarError('no OCR sidecar is configured (set PDF_PARSER_URL)')) }
      try {
        return await ocrParser.parse(pdfBytes, parseOptions)
      } catch (error) {
        return fallBack(error)
      }
    },
  }
}

function median(values: Array<number>): number {
  const sorted = values.toSorted((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

function share(signals: Array<PdfPageSignal>, flagged: (s: PdfPageSignal) => boolean): number {
  return signals.filter(flagged).length / signals.length
}

function weighted(
  signals: Array<PdfPageSignal>,
  value: (s: PdfPageSignal) => number,
  weight: (s: PdfPageSignal) => number,
): number {
  const total = signals.reduce((sum, s) => sum + weight(s), 0)
  return total === 0 ? 0 : signals.reduce((sum, s) => sum + value(s) * weight(s), 0) / total
}
