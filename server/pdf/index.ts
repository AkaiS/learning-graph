export { DEFAULT_MAX_CHUNK_CHARS, planPageRanges, resolvePageRange, validatePageRange } from './chunk.ts'
export { createRoutedPdfParser, DEFAULT_GATE_THRESHOLDS, evaluatePdfGate, signalWarnings } from './gate.ts'
export type { RoutedPdfParserOptions } from './gate.ts'
export { createHttpSidecarParser } from './httpSidecarParser.ts'
export type { HttpSidecarParserOptions } from './httpSidecarParser.ts'
export { pdfArticleHtml, pdfPageHtml, pdfParagraphs, pdfSectionLabel } from './html.ts'
export { canonicalParseHash, pdfMatchKey, PDF_ID_PATTERN } from './ids.ts'
export { markdownToHtml } from './markdown.ts'
export { middleJsonToPdf } from './middleJson.ts'
export { createPdfjsParser, probePdf } from './pdfjsParser.ts'
export { createPdfStore } from './store.ts'
export { PDF_PARSER_VERSION } from './structure.ts'
export type { PdfStore, StoredPdf } from './store.ts'
export { PdfSidecarError } from './types.ts'
export type {
  GateDecision,
  GateReason,
  GateThresholds,
  ParsedPdf,
  ParsedPdfPage,
  PdfPageRange,
  PdfPageSignal,
  PdfParseOptions,
  PdfParser,
  PdfParserName,
  PdfWarning,
  PdfWarningCode,
} from './types.ts'
